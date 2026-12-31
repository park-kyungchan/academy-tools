/**
 * What the service reads for one approval: everything of our own store anew, each thing once for both drafts of the same press, and nothing
 * kept for the next. The races are those of the attack on an earlier way that remembered too much (W16).
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OPENED, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { seed } from "../../contract/invented/play.ts";
import { scratch } from "../../contract/job/scratch.ts";
import { recordKey, storeRef as ref } from "../../contract/keys.ts";
import { jobAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import type { OpAnswers } from "../jobs.ts";
import { serviceSettings } from "../settings.ts";
import { startService } from "../service.ts";
import type { Store } from "../store.ts";
import { MemoryOnt } from "./house.ts";

const LOGIN = "teacher@tailnet.invalid";
const ORIGIN = "https://gang-a.invalid";
const DECIDED = { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false };

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function seededMemory(withRecord = true) {
  const m = memoryStore();
  seed(m);
  m.batch({ request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  if (withRecord) {
    const rk = recordKey(PUPILS.vega.key, TODAY);
    const r = m.batch({
      request_id: "seed-rec-atk",
      actions: [{
        request_id: "1",
        action_type: "write_record",
        parameters: {
          this: ref("lesson_record", rk),
          student: ref("student", PUPILS.vega.key),
          lesson_on: TODAY,
          progress: "- Prime factors, step 2",
          homework: "- until 2027-01-18: step 2",
          lesson_memo: "",
          attendance: "Y",
          previous_homework: "4",
          daily_test: "0",
          version: 1,
          written_at: timeAt(0),
        },
      }],
    }, timeAt(0));
    if (!r.ok) throw new Error("seed lesson_record failed");
  }
  return m;
}

const dailyOps: OpAnswers = {
  async ask(c) {
    if (c.op === "dailyrecord.get") {
      return {
        is: "ok",
        data: {
          records: [{
            lessonDate: TODAY,
            recordStatus: "observed",
            reportState: "not_created",
            fields: [
              { field: "progress", value: "- Prime factors, step 2" },
              { field: "homework", value: "- until 2027-01-18: step 2" },
              { field: "attendance", value: "Y" },
            ],
          }],
        },
      };
    }
    if (c.op === "dailyrecord.draft") {
      return { is: "ok", data: { composed: { progress: [] }, diff: [], suggestions: [], refusals: [], validators: { errors: 0, warnings: 0, violations: [] } } };
    }
    if (c.op === "dailyrecord.check") {
      return { is: "ok", data: { errors: 0, warnings: 0, violations: [] } };
    }
    return { is: "refused", code: "read_failed" };
  },
  async others() { return {}; },
};

async function openApproveHarness(mutateOnRead: number, progress: string, slowMs = 0) {
  const dir = scratch("approve-reads");
  dirs.push(dir);
  const m = seededMemory(true);
  const rk = recordKey(PUPILS.vega.key, TODAY);
  const runnerDir = join(dir, "runner");
  mkdirSync(runnerDir, { recursive: true });
  writeFileSync(join(runnerDir, "journal"), `${JSON.stringify({ at: timeAt(0), is: "new" })}\n${JSON.stringify({ at: timeAt(10), is: "restored", since: "", restore: "" })}\n`);
  const settings = serviceSettings.parse({
    socket: join(dir, "s"), store: join(dir, "none"), state: join(dir, "state"),
    origin: ORIGIN, logins: { [LOGIN]: TEACHER }, effects: "on", journal: join(runnerDir, "journal"),
  });
  const reads: string[] = [];
  const inner = new MemoryOnt(m, () => new Date(timeAt(1)), () => Promise.resolve());
  let recReads = 0;
  let mutated = false;
  let armed = false;
  const batches: string[] = [], slow = (): Promise<void> => armed && slowMs > 0 ? Bun.sleep(slowMs) : Promise.resolve();
  const store: Store = {
    batch: async (b) => { await slow(); if (armed) batches.push(b.request_id); return inner.batch(b); },
    applied: (t) => inner.applied(t),
    any: (t) => inner.any(t),
    naming: (t, mem, to) => inner.naming(t, mem, to),
    lastSeq: () => inner.lastSeq(),
    was: (t, k, r) => inner.was(t, k, r),
    fn: async (n, p) => { if (armed) reads.push(`fn ${n} ${JSON.stringify(p)}`); await slow(); return inner.fn(n, p); },
    async get(type, key) {
      await slow();
      if (armed) reads.push(`get ${type} ${key}`);
      const val = await inner.get(type, key);
      if (armed && type === "lesson_record" && key === rk) {
        recReads++;
        if (recReads === mutateOnRead && !mutated) {
          mutated = true;
          m.batch({
            request_id: `mid-mut-${mutateOnRead}`,
            actions: [{
              request_id: "1",
              action_type: "write_record",
              parameters: {
                this: ref("lesson_record", rk), student: ref("student", PUPILS.vega.key), lesson_on: TODAY,
                progress, homework: "- until 2027-01-18: step 2", lesson_memo: "", attendance: "Y",
                version: 2, written_at: timeAt(2),
              },
            }],
          }, timeAt(2));
        }
      }
      return val;
    },
  };
  const svc = await startService(settings, { store, ops: dailyOps, now: () => new Date(timeAt(1)), beatMs: 60_000 });
  await Bun.sleep(40);
  const headers = { "tailscale-user-login": LOGIN, origin: ORIGIN, "content-type": "application/json" };
  const post = async (path: string, body: unknown) => {
    const r = await fetch(`http://gang-a${path}`, { unix: settings.socket, method: "POST", headers, body: JSON.stringify(body) } as RequestInit);
    return JSON.parse(await r.text());
  };
  const view = jobAnswer.parse(await post("/api/job/daily_record", {
    input: { student: PUPILS.vega.key, day: TODAY },
    edits: { progress: "- Prime factors, step 2", homework: "- until 2027-01-18: step 2", lessonMemo: "", attendance: "Y" },
    size: "pc",
  }));
  armed = true;
  return { view, post, reads, batches, all: (type: string) => m.keys(type), close: () => svc.stop() };
}

const approve = (h: Awaited<ReturnType<typeof openApproveHarness>>, tap: string, more: object = {}): Promise<unknown> =>
  h.post("/api/press", pressSchema.parse({ ...h.view.press, pages_shown: h.view.view.pages.length, saw: h.view.saw, tap, at: timeAt(1), device: "pc", decided: DECIDED, ...more }));

for (const [name, more] of [["with the record in what he saw", {}], ["without it", { saw: {} }]] as const) test(`a record that changes after the draft was read is asked about, ${name}`, async () => {
  const h = await openApproveHarness(1, "CHANGED AFTER THE DRAFT");
  try { expect(await approve(h, "tap-reads-1", more)).toMatchObject({ is: "question", code: "text_not_shown", choices: ["look"] }); } finally { await h.close(); }
}, 20_000);

test("a record that changes after the last look at it is not approved either: the engine compares", async () => {
  const h = await openApproveHarness(2, "CHANGED AFTER THE LAST LOOK");
  try { expect(await approve(h, "tap-reads-2")).not.toMatchObject({ is: "kept" }); } finally { await h.close(); }
}, 20_000);

test("the same text under a later revision is the text he saw", async () => {
  const h = await openApproveHarness(1, "- Prime factors, step 2");
  try { expect(await approve(h, "tap-reads-3")).toMatchObject({ is: "kept" }); } finally { await h.close(); }
}, 20_000);

test("one approval asks for no function twice; the next approval asks for all of them again", async () => {
  const h = await openApproveHarness(-1, "");
  try {
    expect(await approve(h, "tap-reads-4")).toMatchObject({ is: "kept" });
    const first = h.reads.splice(0).filter((r) => r.startsWith("fn sql_"));
    const drafts = first.filter((r) => /sql_(decisions_of_day|tests_of_day|day_told|reminders_due)/.test(r));
    expect(drafts.length).toBeGreaterThan(0);
    expect(drafts.length).toBe(new Set(drafts).size);
    await approve(h, "tap-reads-5");
    for (const r of new Set(drafts)) expect(h.reads).toContain(r);
  } finally { await h.close(); }
}, 20_000);

test("he presses again while a slow approval still runs: it is written once and one thing goes out", async () => {
  const h = await openApproveHarness(-1, "", 150);
  try {
    const first = approve(h, "tap-slow-1");
    await Bun.sleep(100);
    // The same press sent again (a page that got no answer), and a second press of his own on the same button.
    const [a, again, second] = await Promise.all([first, approve(h, "tap-slow-1"), approve(h, "tap-slow-2")]);
    expect(a).toMatchObject({ is: "kept" });
    expect(again).toMatchObject({ is: "kept", tap: "tap-slow-1" });
    expect(second).toMatchObject({ is: "question", code: "slot_taken" });
    expect(h.batches.filter((x) => x.startsWith("tap-slow-1"))).toHaveLength(1);
    expect(h.all("effect").filter((k) => k.includes("tap-slow"))).toEqual(["e-tap-slow-1"]);
  } finally { await h.close(); }
}, 40_000);
