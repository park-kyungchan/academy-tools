/** R95: homework_check gathers evidence beside the draft without blocking or altering it. */
import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bytesIn } from "../../contract/bounds.ts";
import { canonical } from "../../contract/canonical.ts";
import { HOMEWORK, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { seed } from "../../contract/invented/play.ts";
import { gather, type Sources } from "../../contract/job/gather.ts";
import { drawn } from "../../contract/job/drawn.ts";
import homeworkCheckKind from "../../contract/job/kinds/homework-check.ts";
import { scratch } from "../../contract/job/scratch.ts";
import { storeRef } from "../../contract/keys.ts";
import { BOUNDS, jobAnswer, type JobAnswer } from "../../contract/messages/api.ts";
import type { Evidence, EvidenceReading } from "../../contract/rules/evidence.ts";
import { Jobs, nobodyAnswers } from "../jobs.ts";
import type { ResultsAnswer } from "../../runner/ask.ts";
import { OntStore, StoreAway } from "../store.ts";
import { House, memory, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });

async function setup(rows: readonly EvidenceReading[] = [], answer?: (student: string) => ResultsAnswer) {
  const h = new House((self) => { const b = memory(self.clock); seed(b.play); return b; });
  houses.push(h);
  if (rows.length) {
    mkdirSync(h.settings.state, { recursive: true, mode: 0o700 });
    writeFileSync(join(h.settings.state, "results.json"), JSON.stringify(rows));
  }
  await h.open({ draft: undefined, there: undefined, ...(answer ? { ops: { ...nobodyAnswers, results: (q) => Promise.resolve(answer(q.student)) } } : {}) });
  const view = async (edits: object = {}): Promise<JobAnswer> =>
    jobAnswer.parse(await (await h.ask("/api/job/homework_check", { body: { input: { student: PUPILS.vega.key, homework: HOMEWORK.vega, day: TODAY }, edits } })).json());
  const readFromRunner = async (student: string): Promise<void> => {
    await h.ask("/api/read", { body: { student, again: true } });
    await until("runner answer stored", async () => {
      const r = (await h.board()).results.find((x) => x.student === student);
      return r?.ended !== undefined && r.asked === undefined && r.begun === undefined;
    });
  };
  return { h, view, readFromRunner };
}

test("R95 service returns beside.evidence with as_of and copy from runner answer, and never alters draft, digest or press", async () => {
  const at = "2027-01-11T09:00:00Z";
  const { h, view, readFromRunner } = await setup([], (student): ResultsAnswer => ({
    at,
    differs: [],
    kept: 0,
    tests: 0,
    ...(student === PUPILS.vega.key ? { copy: true as const } : {}),
  }));
  await readFromRunner(PUPILS.vega.key);
  const v = await view();
  const ev = v.beside?.["evidence"] as Evidence;
  expect(v.code).toBeUndefined();
  expect(v.press).toBeDefined();
  expect(ev.as_of).toBe(at);
  expect(ev.copy).toBe(true);
  expect(ev.whole).toBe(true);
  expect(ev.given_on).toBe("2027-01-06");
  expect(ev.units.map((u) => u.key)).toEqual(["ZZ01|12|2"]);
  const input = { student: PUPILS.vega.key, homework: HOMEWORK.vega, day: TODAY };
  const noEvidence: Sources = {
    writeFile: () => {},
    object: (type, key) => h.behind.store.get(type, key),
    fn: (name, args) => h.behind.store.fn(name, args),
    ask: () => Promise.resolve({ is: "refused", code: "not_used" }),
  };
  const g = await gather(homeworkCheckKind, input, {}, "/tmp", noEvidence);
  expect(g.is).toBe("facts");
  if (g.is === "facts") {
    expect("evidence" in g.facts).toBe(false);
    const facts = homeworkCheckKind.facts.parse(g.facts);
    const d = homeworkCheckKind.derive(input, facts, {});
    expect(canonical(d.content)).toBe(canonical(v.content));
    expect(v.digest).toBe(drawn(homeworkCheckKind, input, facts, {}).digest);
    const { sees: _sees, ...bare } = homeworkCheckKind.press(input, d, facts);
    expect(canonical(v.press)).toBe(canonical(bare));
  }
});

test("R95 service treats runner answer part: true as whole: false without failed", async () => {
  const at = "2027-01-11T09:00:00Z";
  const { view, readFromRunner } = await setup([], (student): ResultsAnswer => ({
    at,
    differs: [],
    kept: 0,
    tests: 0,
    ...(student === PUPILS.vega.key ? { part: true as const } : {}),
  }));
  await readFromRunner(PUPILS.vega.key);
  const v = await view();
  const ev = v.beside?.["evidence"] as Evidence;
  expect(v.code).toBeUndefined();
  expect(v.press).toBeDefined();
  expect(ev.as_of).toBe(at);
  expect(ev.whole).toBe(false);
  expect(ev.failed).toBeUndefined();
  expect("copy" in ev).toBe(false);
});

test("R95 service preserves whole: false when search returns a continuation", async () => {
  const { h, view } = await setup([{ student: PUPILS.vega.key, at: "2027-01-11T05:02:00Z" }]);
  const orig = h.behind.store.namingWhole!.bind(h.behind.store);
  h.behind.store.namingWhole = async (type, member, to, limit) => ({ ...(await orig(type, member, to, limit)), whole: type !== "attempt_item" });
  const v = await view();
  const ev = v.beside?.["evidence"] as Evidence;
  expect(ev.whole).toBe(false);
  expect(ev.failed).toBeUndefined();
  expect("copy" in ev).toBe(false);
  expect(v.press).toBeDefined();
});

test("R95 service opens and keeps press working when evidence search fails", async () => {
  const { h, view } = await setup([{ student: PUPILS.vega.key, at: "2027-01-11T04:00:00Z" }]);
  h.behind.store.namingWhole = () => Promise.reject(new StoreAway("store_busy", true));
  const v = await view();
  const ev = v.beside?.["evidence"] as Evidence;
  expect(v.code).toBeUndefined();
  expect(v.press).toBeDefined();
  expect(ev.whole).toBe(false);
  expect(ev.failed).toBe("store_busy");
  expect(ev.as_of).toBe("2027-01-11T04:00:00Z");
});

test("R95 A: 400 sittings through homework_check keep the newest, set whole false, and emit no code", async () => {
  const { h, view } = await setup([{ student: PUPILS.vega.key, at: "2027-01-11T05:02:00Z" }]);
  const days = ["2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"];
  for (let start = 0; start < 400; start += 40) {
    const actions = [];
    for (let i = start; i < start + 40; i++) {
      const undated = i < 20;
      const day = i >= 300 ? TODAY : days[i % days.length]!;
      actions.push({
        request_id: String(i - start + 1),
        action_type: "record_sitting",
        parameters: {
          this: storeRef("sitting", `lms:92000000${String(i).padStart(4, "0")}`),
          student: storeRef("student", PUPILS.vega.key),
          label: `Sitting ${i}`,
          kind: "section",
          source: "lms",
          section: storeRef("book_unit", "ZZ01|12|2"),
          date_state: undated ? "unknown" : "known",
          ...(undated ? {} : { taken_on: day }),
          read_at: "2027-01-08T00:00:00Z",
          try_state: "first",
          items_total: 10,
          items_wrong: 0,
          grading: "graded",
        },
      });
    }
    expect(h.behind.play.batch({ request_id: `r95-a-${start}`, actions }, "2027-01-11T05:00:00Z").ok).toBe(true);
  }
  const v = await view();
  const ev = v.beside?.["evidence"] as Evidence;
  expect(v.code).toBeUndefined();
  expect(v.press).toBeDefined();
  expect(ev.whole).toBe(false);
  expect(bytesIn(canonical(v.beside))).toBeLessThanOrEqual(BOUNDS.beside);
  expect(ev.sittings.length).toBeGreaterThan(0);
  expect(ev.sittings.length).toBeLessThan(400);
  const kept = new Set(ev.sittings.map((s) => s.key));
  expect(kept.has("lms:920000000399")).toBe(true);
  expect(ev.sittings.every((s) => s.day === TODAY)).toBe(true);
  for (const u of ev.units) {
    for (const k of u.sittings) expect(kept.has(k)).toBe(true);
    for (const k of u.on_the_day) expect(kept.has(k)).toBe(true);
  }
  for (const k of ev.named ?? []) expect(kept.has(k)).toBe(true);
});

test("R95 (i): a failed reading after a partial one from the copy leaves the partial one standing: nothing is said to be absent, and it is still a copy", async () => {
  const at = "2027-01-11T09:00:00Z";
  let says: ResultsAnswer = { at, differs: [], kept: 0, tests: 0, part: true, copy: true };
  const { h, view } = await setup([], () => says);
  const seen = async (): Promise<Evidence> => (await view()).beside?.["evidence"] as Evidence;
  const reads = async (done: (r: EvidenceReading) => boolean): Promise<void> => {
    await h.ask("/api/read", { body: { student: PUPILS.vega.key, again: true } });
    await until("read", async () => (await h.board()).results.some((x) => x.student === PUPILS.vega.key && x.asked === undefined && x.begun === undefined && done(x)));
  };
  await reads((r) => r.part === true);
  const partial = await seen();
  expect([partial.whole, partial.copy, partial.as_of, partial.failed]).toEqual([false, true, at, undefined]);
  says = { at: "2027-01-11T09:10:00Z", code: "lms_refused", differs: [], kept: 0, tests: 0 };
  await reads((r) => r.code === "lms_refused");
  const after = await seen();
  expect([after.whole, after.copy, after.as_of, after.failed]).toEqual([false, true, at, "lms_refused"]);
});

test("R95 B: evidence search exceeding timeout returns killed_or_timed_out and drops late rejection", async () => {
  const { h } = await setup();
  let rejectLate!: (e: Error) => void;
  h.behind.store.namingWhole = () => new Promise((_, reject) => { rejectLate = reject; });
  const jobs = new Jobs({
    store: h.behind.store,
    ops: nobodyAnswers,
    now: () => h.clock().getTime(),
    dir: join(h.dir, "timeout-views"),
    results: () => ({ student: PUPILS.vega.key, at: "2027-01-11T04:00:00Z" }),
    evidenceTimeoutMs: 25,
  });
  let unhandled = false;
  const onUnhandled = (): void => { unhandled = true; };
  process.on("unhandledRejection", onUnhandled);
  try {
    const v = await jobs.view("homework_check", { input: { student: PUPILS.vega.key, homework: HOMEWORK.vega, day: TODAY }, edits: {}, size: "pc" });
    const ev = v!.beside?.["evidence"] as Evidence;
    expect(v!.code).toBeUndefined();
    expect(v!.press).toBeDefined();
    expect(ev.whole).toBe(false);
    expect(ev.failed).toBe("killed_or_timed_out");
    expect(ev.as_of).toBe("2027-01-11T04:00:00Z");
    rejectLate(new Error("late failure"));
    await Bun.sleep(10);
    expect(unhandled).toBe(false);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("R95 C: invalid stored evidence object falls back to evidenceFailed without breaking the check", async () => {
  const { h, view } = await setup([{ student: PUPILS.vega.key, at: "2027-01-11T04:00:00Z" }]);
  h.behind.store.namingWhole = (type) => Promise.resolve({
    objects: type === "sitting" ? [{ key: "s".repeat(700), revision: "r1", props: { student: storeRef("student", PUPILS.vega.key), date_state: "known", taken_on: TODAY, items_total: 1, items_wrong: 0 } }] : [],
    whole: true,
  });
  const v = await view();
  const ev = v.beside?.["evidence"] as Evidence;
  expect(v.code).toBeUndefined();
  expect(v.press).toBeDefined();
  expect(ev.whole).toBe(false);
  expect(ev.failed).toBe("read_failed");
});

test("R95 D: today comes from the service clock in Seoul, not a past input.day", async () => {
  const { h } = await setup([{ student: PUPILS.vega.key, at: "2027-01-11T05:02:00Z" }]);
  expect(h.behind.play.batch({
    request_id: "r95-d-today",
    actions: [{
      request_id: "1",
      action_type: "record_sitting",
      parameters: {
        this: storeRef("sitting", "lms:920000009001"),
        student: storeRef("student", PUPILS.vega.key),
        label: "Worked today",
        kind: "section",
        source: "lms",
        section: storeRef("book_unit", "ZZ01|12|2"),
        date_state: "known",
        taken_on: TODAY,
        read_at: "2027-01-11T05:00:00Z",
        try_state: "first",
        items_total: 5,
        items_wrong: 0,
        grading: "graded",
      },
    }],
  }, "2027-01-11T05:00:00Z").ok).toBe(true);
  const v = jobAnswer.parse(await (await h.ask("/api/job/homework_check", { body: { input: { student: PUPILS.vega.key, homework: HOMEWORK.vega, day: "2027-01-08" }, edits: {} } })).json());
  const ev = v.beside?.["evidence"] as Evidence;
  expect(ev.sittings.map((s) => s.key)).toContain("lms:920000009001");
  expect(ev.units[0]?.sittings).toContain("lms:920000009001");
});

test("R95 F: homework belonging to another pupil makes no search and returns no evidence", async () => {
  const { h } = await setup([{ student: PUPILS.vega.key, at: "2027-01-11T05:02:00Z" }]);
  let calls = 0;
  h.behind.store.namingWhole = () => { calls++; return Promise.resolve({ objects: [], whole: true }); };
  const v = jobAnswer.parse(await (await h.ask("/api/job/homework_check", { body: { input: { student: PUPILS.vega.key, homework: HOMEWORK.altair, day: TODAY }, edits: {} } })).json());
  expect(calls).toBe(0);
  expect(v.beside).toBeUndefined();
  expect(v.code).toBeUndefined();
  expect(v.press).toBeDefined();
});

test("R95 G: OntStore.namingWhole follows continuations and stops at PAGES", async () => {
  const dir = scratch("ont-paging");
  try {
    const ont = join(dir, "ont");
    writeFileSync(ont, [
      "#!/bin/sh",
      "req=$(cat)",
      "n=0",
      `[ -f "${dir}/n" ] && n=$(cat "${dir}/n")`,
      "n=$((n + 1))",
      `printf '%s' "$n" > "${dir}/n"`,
      `printf '%s\\n' "$req" >> "${dir}/reqs"`,
      `mode=$(cat "${dir}/mode")`,
      'if [ "$mode" = "two" ] && [ "$n" -eq 2 ]; then',
      `  printf '{"status":"ok","result":{"objects":[{"id":{"native_key":"k%s"},"head":{"revision":"r1","fields":{"label":{"kind":"value","value":"s%s"}}}}]}}' "$n" "$n"`,
      "else",
      `  printf '{"status":"ok","result":{"objects":[{"id":{"native_key":"k%s"},"head":{"revision":"r1","fields":{"label":{"kind":"value","value":"s%s"}}}}],"continuation":"c%s"}}' "$n" "$n" "$((n + 1))"`,
      "fi",
    ].join("\n") + "\n");
    chmodSync(ont, 0o700);
    const store = new OntStore({ ont, dir });
    writeFileSync(join(dir, "mode"), "two");
    const two = await store.namingWhole("sitting", "student", storeRef("student", PUPILS.vega.key), 1);
    expect(two.whole).toBe(true);
    expect(two.objects.map((o) => o.key)).toEqual(["k1", "k2"]);
    const reqsTwo = readFileSync(join(dir, "reqs"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(reqsTwo).toHaveLength(2);
    expect(reqsTwo[0]!["continuation"]).toBeUndefined();
    expect(reqsTwo[1]!["continuation"]).toBe("c2");

    writeFileSync(join(dir, "n"), "0");
    writeFileSync(join(dir, "reqs"), "");
    writeFileSync(join(dir, "mode"), "endless");
    const many = await store.namingWhole("sitting", "student", storeRef("student", PUPILS.vega.key), 1);
    expect(many.whole).toBe(false);
    expect(many.objects).toHaveLength(10);
    expect(readFileSync(join(dir, "reqs"), "utf8").trim().split("\n")).toHaveLength(10);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
