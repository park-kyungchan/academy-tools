/**
 * Tests for `marks` (R35, R81, R82, R83, R90 of jobs.md; Q35, Q81 to Q83).
 * Uses the real `Jobs` service against a seeded MemoryStore with the invented class, plus `bench()` for the screen face.
 */
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXAM, itemKey, ITEM_TYPES, OPENED, PUPILS, SITTINGS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { answerKey, storeRef as ref } from "../../../contract/keys.ts";
import type { Call } from "../../../contract/job/kind.ts";
import { jobOf } from "../../../contract/job/registry.ts";
import type { Press } from "../../../contract/messages/press.ts";
import type { Outcome } from "../../../contract/ops/table.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { answerTo, fromPress } from "../../../contract/store/from-press.ts";
import type { MemoryStore } from "../../../contract/store/memory.ts";
import { Jobs, type OpAnswers } from "../../../service/jobs.ts";
import type { Store } from "../../../service/store.ts";
import { waitingFor } from "../../frame.ts";
import marksFace, { RESTS_MS, takeBack } from "../../jobs/marks.ts";
import { bench, text, until, wait, type Bench } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const VEGA = PUPILS.vega.key;
const RIGEL = PUPILS.rigel.key;
const MIRA = PUPILS.mira.key;

const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function wrapStore(mem: MemoryStore): Store {
  return {
    get: (type: string, key: string) => Promise.resolve(mem.get(type, key)),
    fn: (name: string, args: Record<string, unknown>) => Promise.resolve(mem.fn(name, args)),
  } as unknown as Store;
}

class FakeOps implements OpAnswers {
  readonly calls: Call[] = [];
  readonly answersByKey = new Map<string, string | null>();
  refuseAnswers = false;
  ask(c: Call): Promise<Outcome | null> {
    this.calls.push(c);
    if (c.op === "item.answers") {
      if (this.refuseAnswers) return Promise.resolve({ is: "refused", code: "academy_transport_failed" });
      const items = (c.input["items"] as string[]) ?? [];
      const answers = [];
      const notFoundLabels = [];
      for (const k of items) {
        if (!this.answersByKey.has(k)) notFoundLabels.push(k);
        else answers.push({ label: k, lectureKey: k, outerLectureKey: k, answerLiteral: this.answersByKey.get(k) ?? null });
      }
      return Promise.resolve({ is: "ok", data: { answers, notFoundLabels } });
    }
    return Promise.resolve(null);
  }
  others(): Promise<Record<string, unknown>> { return Promise.resolve({}); }
}

function makeService(mem = memoryStore(), ops = new FakeOps()) {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-marks-test-"));
  tempDirs.push(dir);
  let nowMs = Date.parse("2027-01-11T09:30:00Z");
  const jobs = new Jobs({ store: wrapStore(mem), ops, now: () => nowMs, dir });
  const apply = (p: Press) => {
    const made = fromPress(p, {
      teacher: TEACHER,
      now: new Date(nowMs).toISOString().replace(/\.\d+Z$/, "Z"),
      find: (t, k) => mem.get(t, k),
      was: (t, k, r) => mem.was(t, k, r),
      ask: (fn, args) => mem.fn(fn, args),
      shown: () => null,
      there: () => null,
      ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
      draft: () => null,
    });
    if (!made.ok) return { is: "refused" as const, tap: p.tap, code: made.code };
    const res = mem.batch(made.batch, new Date(nowMs).toISOString().replace(/\.\d+Z$/, "Z"));
    if (!res.ok) return { is: "refused" as const, tap: p.tap, code: res.code };
    jobs.changed(p);
    nowMs += 1000;
    return answerTo(p.tap, res, 1);
  };
  return { mem, ops, jobs, dir, apply, now: () => new Date(nowMs).toISOString().replace(/\.\d+Z$/, "Z") };
}

/** Seed a multi-paper printed sheet (5, 4, 6 items) plus a DailyTest from the same print for Vega. */
function seedSheet(mem: MemoryStore) {
  const at = timeAt(0);
  const opened = mem.batch({ request_id: "seed-opened-marks", actions: OPENED.actions as never }, at);
  if (!opened.ok) throw new Error(`OPENED failed: ${opened.code}`);
  const items = Array.from({ length: 15 }, (_, i) => ref("item", itemKey(i + 2)));
  const dailyItems = Array.from({ length: 4 }, (_, i) => ref("item", itemKey(17 + i)));
  const makeClinic = (key: string, title: string, slice: unknown[], madeOn: string, firstNo: number, tap: string, types: unknown[] = []) => [
    {
      request_id: `${tap}-d`,
      action_type: "choose_clinic",
      parameters: {
        this: ref("lesson_decision", `d-${tap}`),
        teacher: ref("teacher", TEACHER),
        device: "terminal",
        tapped_at: at,
        proposal_by: "nobody",
        seen: [],
        options: ["take"],
        choice: "similar_items",
        expected: "marks on paper",
        check_on: "2027-02-01",
        blind: false,
        on_paper_first: false,
        paper: ref("paper", key),
        student: ref("student", VEGA),
        kind: "similar_items",
        occasion: "book_or_lesson",
        title,
        sources: [],
        items: slice,
        types,
        dropped: [],
        made_on: madeOn,
      },
    },
    {
      request_id: `${tap}-m`,
      action_type: "move_paper",
      parameters: { this: ref("paper", key), state: "printed", first_no: firstNo },
    },
  ];
  const actions = [
    ...makeClinic("c-sheet-1", "Clinic One", items.slice(0, 5), "2027-01-06", 1, "s1"),
    ...makeClinic("c-sheet-2", "Clinic Two", items.slice(5, 9), "2027-01-06", 6, "s2"),
    ...makeClinic("c-sheet-3", "Clinic Three", items.slice(9, 15), "2027-01-06", 10, "s3"),
    {
      request_id: "s-dt-reg",
      action_type: "register_paper",
      parameters: {
        this: ref("paper", "c-daily-1"),
        title: "DailyTest One",
        student: ref("student", VEGA),
        section: ref("book_unit", "ZZ01|11"),
        level: "basic",
        lms_paper_no: "950000000101",
        made_on: "2027-01-09",
        teacher: ref("teacher", TEACHER),
        device: "terminal",
        tapped_at: at,
      },
    },
    {
      request_id: "s-dt-fill",
      action_type: "fill_paper",
      parameters: { this: ref("paper", "c-daily-1"), items: dailyItems, dropped: [] },
    },
    {
      request_id: "s-dt-mv",
      action_type: "move_paper",
      parameters: { this: ref("paper", "c-daily-1"), state: "printed", first_no: 1 },
    },
    // Confirm a print effect holding all three clinics + the DailyTest so sql_papers_open links them to one sheet.
    {
      request_id: "s-pr-req",
      action_type: "request_effect",
      parameters: {
        this: ref("effect", "e-print-sheet"),
        kind: "print",
        job: "print",
        subject: VEGA,
        student: ref("student", VEGA),
        thing: "c-sheet-1",
        papers: [ref("paper", "c-sheet-1"), ref("paper", "c-sheet-2"), ref("paper", "c-sheet-3"), ref("paper", "c-daily-1")],
        day: "2027-01-06",
        recipient: "printer:bench",
        digest: "a".repeat(64),
        base: "",
        content: "{}",
        uses: [],
        sheets_total: 4,
        teacher: ref("teacher", TEACHER),
        device: "terminal",
        tapped_at: at,
      },
    },
    { request_id: "s-pr-turn", action_type: "take_turn", parameters: { effect: ref("effect", "e-print-sheet") } },
    { request_id: "s-pr-beg", action_type: "begin_effect", parameters: { effect: ref("effect", "e-print-sheet"), digest: "a".repeat(64), base: "", plan_dir: "/tmp/p" } },
    { request_id: "s-pr-ok", action_type: "confirm_effect", parameters: { effect: ref("effect", "e-print-sheet"), readback: "{}", sheets_out: 4 } },
    // Also a clinic whose items were never read (blind paper, count 0).
    ...makeClinic("c-blind-1", "Unread Clinic", [], "2027-01-04", 0, "b1", [ref("item_type", ITEM_TYPES[0].key)]),
  ];
  const res = mem.batch({ request_id: "seed-marks-sheet", actions: actions as never }, at);
  if (!res.ok) throw new Error(`seedSheet failed: ${res.code} ${JSON.stringify(res)}`);
}

function seedExamPrinted(mem: MemoryStore) {
  const at = timeAt(0);
  const res = mem.batch({
    request_id: "seed-exam-printed",
    actions: [
      {
        request_id: "ex-sl3",
        action_type: "set_exam_slot",
        parameters: {
          this: ref("exam_slot", `${EXAM}|3`),
          paper: ref("paper", EXAM),
          number: 3,
          candidates: [ref("item", itemKey(23)), ref("item", itemKey(26))],
          item: ref("item", itemKey(23)),
          meant_to_catch: "Reads the unit wrong",
          expected_percent: 65,
        },
      },
      {
        request_id: "ex-ch",
        action_type: "choose_exam_items",
        parameters: {
          this: ref("lesson_decision", "d-ex-ch"),
          teacher: ref("teacher", TEACHER),
          device: "terminal",
          tapped_at: at,
          proposal_by: "nobody",
          seen: [],
          options: ["take"],
          choice: "3",
          expected: "check common errors",
          check_on: "2027-02-01",
          blind: false,
          on_paper_first: false,
          paper: ref("paper", EXAM),
          items: [ref("item", itemKey(21)), ref("item", itemKey(22)), ref("item", itemKey(23))],
        },
      },
      {
        request_id: "ex-pr",
        action_type: "move_paper",
        parameters: { this: ref("paper", EXAM), state: "printed", first_no: 1 },
      },
    ] as never,
  }, at);
  if (!res.ok) throw new Error(`seedExamPrinted failed: ${res.code} ${JSON.stringify(res)}`);
}

/** Connect a Bench directly to the real `Jobs` service so tests never rely on hand-written rows. */
async function serviceBench(o: { size?: "pc" | "phone"; setup?: (mem: MemoryStore, ops: FakeOps) => void } = {}) {
  const svc = makeService();
  o.setup?.(svc.mem, svc.ops);
  const marksJob = jobOf("marks")!;
  const b = await bench({ faces: [marksFace], kinds: [marksJob], ...(o.size ? { size: o.size } : {}) });
  // Route job calls through the real `Jobs` service.
  b.page.job = async (kind, ask) => {
    if (kind !== "marks") return b.page.jobView(kind);
    const ans = await svc.jobs.view("marks", ask ?? { input: {}, edits: {}, size: b.desk.kind }, TEACHER);
    if (!ans) throw new Error("no marks job");
    return { view: ans.view, example: false, answer: ans };
  };
  // Route presses through the real `fromPress` + `MemoryStore`.
  const origAnswer = b.page.answer.bind(b.page);
  b.page.answer = (p) => {
    if (p.do === "mark_paper" || p.do === "mark_answers" || (p.do === "leave_out" && (p.what === "paper" || p.what === "exam_marks"))) {
      b.sent.push(p);
    const res = svc.apply(p);
    if (res.is !== "kept") console.log("TEST APPLY NON-KEPT:", p.do, res);
    return res;
    }
    return origAnswer(p);
  };
  return { ...b, svc };
}

type T = Awaited<ReturnType<Awaited<ReturnType<typeof serviceBench>>["tool"]>>;
const keyOf = (t: T, id: string) => t.drawn().find((n) => n.props["data-press"] === id);
/** What has gone out; what still rests its six seconds on the device goes now. */
const went = (b: Bench): number => { b.desk.flushMoments(); return b.sent.length; };
/** The pen in his hand, then the number: one written answer. */
const written = (t: T, sitting: string, n: number, pen: "right" | "wrong" | "blank"): void => { t.press(`pen:${pen}`); t.press(`wa:${answerKey(sitting, n)}`); };
/** He takes the sheet of this pupil and pricks its numbers. */
const examSheet = (t: T, who: string, numbers: Partial<Record<"wrong" | "blank" | "star", readonly number[]>> = {}, exam: string = EXAM): void => {
  t.press(`top:${exam}|${who}`);
  for (const [pen, of] of Object.entries(numbers)) { t.press(`pen:${pen}`); for (const n of of!) t.press(`n:${exam}|${who}|${n}`); }
};
const pricked = (t: T, who: string, n: number, exam: string = EXAM): unknown => keyOf(t, `n:${exam}|${who}|${n}`)?.props["aria-pressed"];

test("Q35 printed papers show oldest first with age, keep wrong/blank/all-right, leave_out, and never fire All right from typing", async () => {
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => t.job.ready && t.job.answer !== undefined);

  // Oldest first: Unread Clinic (7 days, 2027-01-04) before Clinic sheet (5 days, 2027-01-06) before DailyTest (2 days, 2027-01-09).
  const pageText = t.says();
  expect(pageText).toContain("To be marked");
  expect(pageText.indexOf("Unread Clinic")).toBeLessThan(pageText.indexOf("Clinic One"));
  expect(pageText.indexOf("Clinic One")).toBeLessThan(pageText.indexOf("DailyTest One"));
  // first_no: 0 is unset, never shown as number 0.
  expect(pageText).not.toMatch(/\b0\u2013/);

  // Unread Clinic has count 0, so keep is off until he types how many items.
  expect(t.off("keep:c-blind-1")).toBeDefined();
  expect(text(t.drawn().find((n) => n.props["data-press"] === "keep:c-blind-1"))).toContain("How many items?");
  t.drawn().find((n) => n.props["data-field"] === "count:c-blind-1")!.props.input!("3");
  expect(t.off("keep:c-blind-1")).toBeUndefined();

  // "All right" is never lit beforehand.
  t.press("top:c-daily-1");
  const allRightBtn = t.drawn().find((n) => n.props["data-press"] === "keep:c-daily-1")!;
  expect(String(allRightBtn.props.class)).not.toContain("lit");
  expect(allRightBtn.children).toBeDefined();
  t.press("top:c-blind-1");

  // Typing digits / B / Space / Backspace marks numbers but never sends "All right".
  const padKeys = t.drawn().find((n) => n.props["data-keys"] === "pad")!.props.keys!;
  padKeys("1", "");
  padKeys(" ", "");
  padKeys("Backspace", "");
  padKeys("2", "");
  padKeys("B", "");
  expect(b.sent).toEqual([]);

  // Keep Unread Clinic with item 2 blank (kept as a number without item key).
  await until(() => t.job.ready);
  t.press("keep:c-blind-1");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({
    do: "mark_paper",
    papers: ["c-blind-1"],
    items_total: 3,
    wrong: [{ number: 2, blank: true }],
  });
  expect((b.sent[0] as { wrong: { item?: string }[] }).wrong[0]!.item).toBeUndefined();

  // "All right" on DailyTest One is one press.
  await until(() => t.job.ready);
  t.press("top:c-daily-1");
  t.press("keep:c-daily-1");
  await until(() => went(b) === 2);
  expect(b.sent[1]).toMatchObject({
    do: "mark_paper",
    papers: ["c-daily-1"],
    items_total: 4,
    wrong: [],
  });

  // "Will not be done" asks once and ends a paper via leave_out.
  await until(() => t.job.ready);
  t.press("top:sheet:e-print-sheet");
  t.press("leave-paper:c-sheet-3");
  t.press("leave-paper-yes:c-sheet-3");
  await until(() => went(b) === 3);
  expect(b.sent[2]).toMatchObject({
    do: "leave_out",
    what: "paper",
    object: "c-sheet-3",
    student: VEGA,
    in_force: true,
  });
  expect(b.svc.mem.get("paper", "c-sheet-3")?.props["state"]).toBe("waived");
  b.desk.close();
});

test("Q35 a marked paper can be corrected in the same open drawer and keeps the old marks readable", async () => {
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  t.press("n:c-daily-1|2");
  await until(() => t.job.ready);
  t.press("keep:c-daily-1");
  await until(() => went(b) === 1);
  expect(b.svc.mem.get("paper", "c-daily-1")?.props["state"]).toBe("marked");

  // The next open paper lies there now; the marked one keeps its edge in the pile, and one press brings it up again.
  t.press("top:c-daily-1");
  // Still in the same open drawer: wait for reread, old mark is readable, and changing it asks correction reason.
  await until(() => t.job.ready && t.job.held("paper:c-daily-1") === "" && t.says().includes("Saved: Wrong 2"), `ready=${t.job.ready} line=${b.desk.outbox.line} held=${t.job.held("paper:c-daily-1")} says=${t.says().slice(0, 120)} said=${JSON.stringify([...b.desk.said.values()].map((s) => [s.how, s.answer]))}`);
  t.press("n:c-daily-1|2"); // toggle off
  t.press("n:c-daily-1|3"); // mark 3 wrong
  await until(() => t.job.ready);
  t.press("keep:c-daily-1");
  await wait(10);
  // Required correction slip holds the press until he chooses a reason!
  expect(b.desk.why?.is).toBe("correction");
  expect(b.sent.length).toBe(1);
  b.desk.because("typo");
  await until(() => went(b) === 2);
  expect(b.sent[1]).toMatchObject({
    do: "mark_paper",
    papers: ["c-daily-1"],
    correction: "typo",
    wrong: [{ number: 3, blank: false }],
  });
  expect(Object.keys((b.sent[1] as { saw: Record<string, string> }).saw).some((k) => k.startsWith("sitting:"))).toBe(true);
  // Correct a second time in the same open drawer after reread.
  await until(() => t.job.ready && t.job.held("paper:c-daily-1") === "" && t.says().includes("Saved: Wrong 3"));
  t.press("n:c-daily-1|3"); // toggle off -> all right
  await until(() => t.job.ready);
  t.press("keep:c-daily-1");
  await wait(10);
  expect(b.desk.why?.is).toBe("correction");
  b.desk.because("changed_mind");
  await until(() => went(b) === 3);
  expect(b.sent[2]).toMatchObject({ do: "mark_paper", papers: ["c-daily-1"], correction: "changed_mind", wrong: [] });
  b.desk.close();
}, 15_000);

function dumpMemoryStore(mem: MemoryStore): string {
  const types = Object.keys(mem.schema.object_types);
  const all = types.flatMap((t) => mem.keys(t).map((k) => ({ type: t, obj: mem.get(t, k) })));
  return JSON.stringify(all);
}

test("Q35 nothing is pressed before the draft is read, and later-day rows do not hang out", async () => {
  const futureRow = { part: "paper" as const, student: VEGA, key: "c-future", revision: "r1", about: "", label: "Later", state: "printed", kind: "similar_items", day: "2027-01-20", n: 1, text: "", early: 0, copied: 0, was: "" };
  const dueRow = { ...futureRow, key: "c-due", day: TODAY };
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) });
  const vega = b.desk.pupils().find((p) => p.key === VEGA)!;
  expect(marksFace.input(vega, futureRow, TODAY)).toBeNull();
  expect(marksFace.input(vega, dueRow, TODAY)).toEqual({ student: VEGA, day: TODAY, paper: "c-due" });
  expect(waitingFor(b.desk, marksFace, { ...vega, rest: [futureRow] })).toEqual([]);

  // Open the tool while the first draft has not returned yet: nothing can be pressed or sent.
  let releaseDraft!: () => void;
  const gate = new Promise<void>((r) => { releaseDraft = r; });
  const origJob = b.page.job.bind(b.page);
  b.page.job = async (kind, ask) => { await gate; return origJob(kind, ask); };
  const openPromise = b.desk.openJob("marks", VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await wait(10);
  const pendingJob = b.desk.sheet?.is === "job" ? b.desk.sheet.job : undefined;
  expect(pendingJob).toBeDefined();
  expect(pendingJob!.answer).toBeUndefined();
  const { all: allNodes, drawer: drawerView, layoutOf: makeLayout } = await (async () => ({
    all: (await import("./open.ts")).all,
    drawer: (await import("../../views/rest.ts")).drawer,
    layoutOf: (await import("../../layout.ts")).layoutOf,
  }))();
  const pendingNodes = allNodes(drawerView(b.desk, makeLayout({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 })));
  for (const btn of pendingNodes.filter((n) => n.tag === "button" && n.props["data-press"] && n.props["data-press"] !== "close")) {
    btn.props.press?.();
  }
  await wait(10);
  expect(b.sent).toEqual([]);
  releaseDraft();
  await openPromise;
  b.desk.close();
});

test("Q90 papers of one sheet stand as one run 1..15, DailyTest stands apart at 1, and item keys follow sheet offset", async () => {
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => t.job.ready && t.job.answer !== undefined);

  t.press("top:sheet:e-print-sheet");
  // Sheet has 5 + 4 + 6 = 15 items across c-sheet-1 (1..5), c-sheet-2 (6..9), c-sheet-3 (10..15).
  expect(t.says()).toContain("1\u20135");
  expect(t.says()).toContain("6\u20139");
  expect(t.says()).toContain("10\u201315");
  // DailyTest from the same print starts at 1 in its own run.
  t.press("top:c-daily-1");
  expect(t.drawn().some((n) => n.props["data-press"] === "n:c-daily-1|1")).toBe(true);
  t.press("top:sheet:e-print-sheet");
  expect(t.drawn().some((n) => n.props["data-press"] === "n:sheet:e-print-sheet|10")).toBe(true);

  // Mark number 10 (first item of c-sheet-3 -> itemKey(11)) and number 2 (second item of c-sheet-1 -> itemKey(3)).
  t.press("n:sheet:e-print-sheet|2");
  t.press("n:sheet:e-print-sheet|10");
  await until(() => t.job.ready);
  t.press("keep:sheet:e-print-sheet");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({
    do: "mark_paper",
    papers: ["c-sheet-1", "c-sheet-2", "c-sheet-3"],
    items_total: 15,
    wrong: [
      { number: 2, blank: false, item: itemKey(3) },
      { number: 10, blank: false, item: itemKey(11) },
    ],
  });
  b.desk.close();
});

test.each(["pc", "phone"] as const)("Q81 Answers show in a table on %s, missing says so, stored nowhere, and gone when closed", async (size) => {
  const SECRET = "SECRET-ANS-9876";
  const b = await serviceBench({
    size,
    setup: (mem, ops) => {
      seedSheet(mem);
      ops.answersByKey.set(itemKey(17), SECRET);
      ops.answersByKey.set(itemKey(18), "42");
      ops.answersByKey.set(itemKey(19), null);
      // itemKey(20) intentionally omitted -> notFoundLabels
    },
  });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  expect(t.says()).not.toContain(SECRET);
  expect(t.job.answer!.screen_only).toBeUndefined();

  // One press shows the answer table.
  t.press("answers:c-daily-1");
  await until(() => t.job.ready && t.says().includes(SECRET));
  expect(t.job.answer!.screen_only).toBe(true);
  expect(t.says()).toContain("42");
  expect(t.says()).toContain("No answer on the LMS");
  // No answer string in edits, typed, digest, outbox, sent, or device!
  expect(JSON.stringify(t.job.edits)).not.toContain(SECRET);
  expect(JSON.stringify([...t.job.typed.entries()])).not.toContain(SECRET);
  expect(t.job.answer!.digest).toBe("");
  expect(JSON.stringify(b.sent)).not.toContain(SECRET);
  expect(JSON.stringify(await b.device.taps.all())).not.toContain(SECRET);
  const memDump = dumpMemoryStore(b.svc.mem);
  expect(memDump.length).toBeGreaterThan(100);
  expect(memDump).not.toContain(SECRET);
  // No file in service state dir contains the answer.
  const files = (d: string): string[] => existsSync(d) ? readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)])) : [];
  for (const f of files(b.svc.dir)) expect(readFileSync(f, "utf8")).not.toContain(SECRET);

  // Closing the drawer clears the answers and Face.screenOnly drops answers_for so reopening asks nothing of the LMS.
  const callsBeforeClose = b.svc.ops.calls.filter((c) => c.op === "item.answers").length;
  expect(callsBeforeClose).toBeGreaterThan(0);
  b.desk.show(null);
  expect(t.job.shown).toBeNull();
  expect(t.job.edits["answers_for"]).toBeUndefined();
  await b.desk.openJob("marks", VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  expect(t.says()).not.toContain(SECRET);
  expect(t.job.edits["answers_for"]).toBeUndefined();
  expect(b.svc.ops.calls.filter((c) => c.op === "item.answers").length).toBe(callsBeforeClose);
  b.desk.close();
});

test("Q81 refused answers read shows message without leaking or crashing", async () => {
  const b = await serviceBench({
    setup: (mem, ops) => {
      seedSheet(mem);
      ops.refuseAnswers = true;
    },
  });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  t.press("answers:c-daily-1");
  await until(() => t.job.ready && t.says().includes("Answers could not be read now."));
  expect(b.sent).toEqual([]);
  b.desk.close();
});

test("Q82 written answers warn LMS counts them as right, compute final points only when per-item points exist, and keep all together", async () => {
  const b = await serviceBench({
    setup: (mem) => {
      const at = timeAt(0);
      mem.batch({
        request_id: "seed-written",
        actions: [
          {
            request_id: "w-sit",
            action_type: "record_sitting",
            parameters: {
              this: ref("sitting", "lms:920000000001"),
              student: ref("student", RIGEL),
              label: "DailyTest Written",
              kind: "daily_test",
              source: "lms",
              lms_paper_no: "950000000201",
              date_state: "known",
              taken_on: TODAY,
              read_at: at,
              try_state: "first",
              items_total: 10,
              items_wrong: 0,
              grading: "ungraded",
              lms_points: "100",
            },
          },
          {
            request_id: "w-a1",
            action_type: "read_answer",
            parameters: {
              this: ref("attempt_item", answerKey("lms:920000000001", 8)),
              student: ref("student", RIGEL),
              sitting: ref("sitting", "lms:920000000001"),
              number: 8,
              label: "8",
              result: "unread",
              try_state: "first",
              help: "alone",
              grading: "ungraded",
              opened_on: TODAY,
              points: "15",
            },
          },
          {
            request_id: "w-a2",
            action_type: "read_answer",
            parameters: {
              this: ref("attempt_item", answerKey("lms:920000000001", 9)),
              student: ref("student", RIGEL),
              sitting: ref("sitting", "lms:920000000001"),
              number: 9,
              label: "9",
              result: "unread",
              try_state: "first",
              help: "alone",
              grading: "ungraded",
              opened_on: TODAY,
              points: "10",
            },
          },
        ] as never,
      }, at);
    },
  });
  const t = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: "lms:920000000001" });
  await until(() => t.job.ready && t.job.answer !== undefined);

  // Warning shown and LMS 100 is NOT shown as his score.
  expect(t.says()).toContain("Until you mark these, the LMS counts them as right");
  expect(t.says()).not.toContain("100");
  // Cannot keep while answers remain unmarked.
  expect(t.off("written:keep")).toBeDefined();

  // Mark 8 wrong (-15) and 9 right (0) -> auto final points = 85!
  written(t, "lms:920000000001", 8, "wrong");
  written(t, "lms:920000000001", 9, "right");
  await until(() => t.job.ready);
  expect(t.drawn().find((n) => n.props["data-field"] === "final_points")?.props["value"]).toBe("85");
  t.press("written:keep");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({
    do: "mark_answers",
    sitting: "lms:920000000001",
    final_points: "85",
    answers: [
      { attempt_item: answerKey("lms:920000000001", 8), result: "wrong" },
      { attempt_item: answerKey("lms:920000000001", 9), result: "right" },
    ],
  });
  b.desk.close();
});

test("Q82 without per-item points, final points stays empty for him to type", async () => {
  const b = await serviceBench();
  const t = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: SITTINGS.rigel });
  await until(() => t.job.ready && t.job.answer !== undefined);
  written(t, SITTINGS.rigel, 7, "wrong");
  await until(() => t.job.ready);
  expect(t.drawn().find((n) => n.props["data-field"] === "final_points")?.props["value"]).toBe("");
  t.drawn().find((n) => n.props["data-field"] === "final_points")!.props.input!("72");
  await until(() => t.job.ready);
  t.press("written:keep");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ do: "mark_answers", sitting: SITTINGS.rigel, final_points: "72" });
  b.desk.close();
});

test("Q82 correcting a sitting with final points asks for final points when cleared (points_missing)", async () => {
  const b = await serviceBench({
    setup: (mem) => {
      const at = timeAt(0);
      mem.batch({
        request_id: "seed-written-pts",
        actions: [
          {
            request_id: "wp-sit",
            action_type: "record_sitting",
            parameters: {
              this: ref("sitting", "lms:920000000002"),
              student: ref("student", RIGEL),
              label: "DailyTest Graded",
              kind: "daily_test",
              source: "lms",
              lms_paper_no: "950000000202",
              date_state: "known",
              taken_on: TODAY,
              read_at: at,
              try_state: "first",
              items_total: 10,
              items_wrong: 0,
              grading: "ungraded",
              final_points: "90",
            },
          },
          {
            request_id: "wp-a1",
            action_type: "read_answer",
            parameters: {
              this: ref("attempt_item", answerKey("lms:920000000002", 5)),
              student: ref("student", RIGEL),
              sitting: ref("sitting", "lms:920000000002"),
              number: 5,
              label: "5",
              result: "unread",
              try_state: "first",
              help: "alone",
              grading: "ungraded",
              opened_on: TODAY,
            },
          },
        ] as never,
      }, at);
    },
  });
  const t = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: "lms:920000000002" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  written(t, "lms:920000000002", 5, "wrong");
  await until(() => t.job.ready);
  expect(t.off("written:keep")).toBeDefined();
  expect(t.says()).toContain("This test already has final points");
  t.drawn().find((n) => n.props["data-field"] === "final_points")!.props.input!("80");
  await until(() => t.job.ready);
  expect(t.off("written:keep")).toBeUndefined();
  t.press("written:keep");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ do: "mark_answers", sitting: "lms:920000000002", final_points: "80" });
  b.desk.close();
});

test("Q82 pre-fills marks from an earlier paper-marked sitting of the same DailyTest number (R35)", async () => {
  const b = await serviceBench({
    setup: (mem) => {
      const at = timeAt(0);
      mem.batch({
        request_id: "seed-prefill",
        actions: [
          {
            request_id: "pf-paper-sit",
            action_type: "record_sitting",
            parameters: {
              this: ref("sitting", "own:paper-dt-1"),
              student: ref("student", RIGEL),
              label: "DailyTest 301 (paper)",
              kind: "daily_test",
              source: "paper",
              lms_paper_no: "950000000301",
              date_state: "known",
              taken_on: TODAY,
              read_at: at,
              try_state: "first",
              items_total: 10,
              items_wrong: 1,
              grading: "graded",
              teacher: ref("teacher", TEACHER),
              device: "terminal",
              tapped_at: at,
            },
          },
          {
            request_id: "pf-paper-ans",
            action_type: "record_answer",
            parameters: {
              this: ref("attempt_item", answerKey("own:paper-dt-1", 4)),
              student: ref("student", RIGEL),
              sitting: ref("sitting", "own:paper-dt-1"),
              number: 4,
              label: "4",
              result: "wrong",
              try_state: "first",
              help: "alone",
              grading: "graded",
              opened_on: TODAY,
            },
          },
          {
            request_id: "pf-lms-sit",
            action_type: "record_sitting",
            parameters: {
              this: ref("sitting", "lms:920000000301"),
              student: ref("student", RIGEL),
              label: "DailyTest 301 (LMS)",
              kind: "daily_test",
              source: "lms",
              lms_paper_no: "950000000301",
              date_state: "known",
              taken_on: TODAY,
              read_at: at,
              try_state: "later",
              items_total: 10,
              items_wrong: 0,
              grading: "ungraded",
            },
          },
          {
            request_id: "pf-lms-a4",
            action_type: "read_answer",
            parameters: {
              this: ref("attempt_item", answerKey("lms:920000000301", 4)),
              student: ref("student", RIGEL),
              sitting: ref("sitting", "lms:920000000301"),
              number: 4,
              label: "4",
              result: "unread",
              try_state: "later",
              help: "alone",
              grading: "ungraded",
              opened_on: TODAY,
            },
          },
          {
            request_id: "pf-lms-a5",
            action_type: "read_answer",
            parameters: {
              this: ref("attempt_item", answerKey("lms:920000000301", 5)),
              student: ref("student", RIGEL),
              sitting: ref("sitting", "lms:920000000301"),
              number: 5,
              label: "5",
              result: "unread",
              try_state: "later",
              help: "alone",
              grading: "ungraded",
              opened_on: TODAY,
            },
          },
        ] as never,
      }, at);
    },
  });
  const t = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: "lms:920000000301" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  expect(t.says()).toContain("Pre-filled from your paper marks");
  // Item 4 pre-filled wrong, item 5 pre-filled right; teacher only presses Keep!
  expect(keyOf(t, `wa:${answerKey("lms:920000000301", 4)}`)?.props["aria-label"]).toBe("Item 4, Wrong");
  expect(keyOf(t, `wa:${answerKey("lms:920000000301", 5)}`)?.props["aria-label"]).toBe("Item 5, Right");
  expect(t.off("written:keep")).toBeUndefined();
  t.press("written:keep");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({
    do: "mark_answers",
    sitting: "lms:920000000301",
    answers: [
      { attempt_item: answerKey("lms:920000000301", 4), result: "wrong" },
      { attempt_item: answerKey("lms:920000000301", 5), result: "right" },
    ],
  });
  b.desk.close();
});

test("Q83 exam marks row by row, Did not sit it, ignores number 0 right row, hides type keys, gathers common unsolved", async () => {
  const b = await serviceBench({ setup: (mem) => seedExamPrinted(mem) });
  const origPress = b.page.press.bind(b.page);
  b.page.press = async (p) => { try { return await origPress(p); } catch (e) { console.log("PRESS ERR:", e); throw e; } };
  const t = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => t.job.ready && t.job.answer !== undefined);

  // Three pupils of EXAM: Mira, Rigel, Vega (alphabetical from sql_exam_pupils).
  expect(t.says()).toContain("Mira");
  expect(t.says()).toContain("Rigel");
  expect(t.says()).toContain("Vega");
  // Item type keys never appear on screen.
  for (const it of ITEM_TYPES) expect(t.says()).not.toContain(it.key);

  // Pupil 1 (Mira): mark wrong 1, blank 2, unsolved 1 and 2.
  examSheet(t, MIRA, { wrong: [1] });
  examSheet(t, MIRA, { blank: [2] });
  examSheet(t, MIRA, { star: [1, 2] });
  await until(() => t.job.ready);
  t.press(`exam-next:${MIRA}`);
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({
    do: "mark_paper",
    papers: [EXAM],
    student: MIRA,
    items_total: 3,
    wrong: [
      { number: 1, blank: false, unsolved: true, item: itemKey(21) },
      { number: 2, blank: true, unsolved: true, item: itemKey(22) },
    ],
  });
  // Exam is NOT marked after the first pupil.
  expect(b.svc.mem.get("paper", EXAM)?.props["state"]).toBe("printed");

  // Pupil 2 (Rigel): none wrong -> produces number 0 right row in sql_exam_marks, MUST never be shown as item 0.
  await until(() => t.job.ready && t.job.held(`paper:${EXAM}`) === "", `ready=${t.job.ready} line=${b.desk.outbox.line} dev=${b.desk.device.online()} held=${t.job.held(`paper:${EXAM}`)} said=${JSON.stringify([...b.desk.said.values()].map((s) => [s.how, s.answer]))}`);
  await until(() => t.press(`exam-next:${RIGEL}`) === "");
  await until(() => went(b) === 2);
  expect(b.sent[1]).toMatchObject({ do: "mark_paper", papers: [EXAM], student: RIGEL, items_total: 3, wrong: [] });
  await until(() => t.job.ready && t.job.held(`paper:${EXAM}`) === "");
  expect(t.says()).not.toContain("Item 0");
  expect(b.svc.mem.get("paper", EXAM)?.props["state"]).toBe("printed");

  // Pupil 3 (Vega): mark 1 unsolved -> now 1 is common (Mira + Vega) and shown under its type label!
  examSheet(t, VEGA, { wrong: [1] });
  examSheet(t, VEGA, { star: [1] });
  await until(() => t.job.ready);
  t.press(`exam-next:${VEGA}`);
  await until(() => went(b) === 3);
  // Now all 3 pupils have marks -> exam is marked!
  expect(b.svc.mem.get("paper", EXAM)?.props["state"]).toBe("marked");
  await until(() => t.job.ready && t.job.held(`paper:${EXAM}`) === "");
  expect(t.says()).toContain("Unsolved by several pupils");
  expect(t.says()).toContain("Item 1");
  expect(t.says()).toContain("Mira");
  expect(t.says()).toContain("Vega");
  for (const it of ITEM_TYPES) expect(t.says()).not.toContain(it.key);
  b.desk.close();
});

test("Q83 Did not sit it records leave_out exam_marks and marks exam once none is left", async () => {
  const b = await serviceBench({ setup: (mem) => seedExamPrinted(mem) });
  const origPress = b.page.press.bind(b.page);
  b.page.press = async (p) => { try { return await origPress(p); } catch (e) { console.log("PRESS ERR:", e); throw e; } };
  const t = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => t.job.ready && t.job.answer !== undefined);
  t.press(`exam-absent:${MIRA}`);
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ do: "leave_out", what: "exam_marks", object: `${EXAM}|${MIRA}`, student: MIRA, in_force: true });
  expect(b.svc.mem.get("paper", EXAM)?.props["state"]).toBe("printed");
  await until(() => t.job.ready && t.job.held(`left_out:exam_marks|${EXAM}|${MIRA}`) === "", `ready=${t.job.ready} why=${t.job.why} held=${t.job.held(`left_out:exam_marks|${EXAM}|${MIRA}`)} code=${t.job.answer?.code}`);
  t.press(`exam-absent:${RIGEL}`);
  await until(() => went(b) === 2);
  await until(() => t.press(`exam-next:${VEGA}`) === "");
  await until(() => went(b) === 3);
  expect(b.svc.mem.get("paper", EXAM)?.props["state"]).toBe("marked");
  b.desk.close();
});

// ---- Order marks-2 tests ------------------------------------------------------------------------------------

test("marks-2 #1 view gives no foot presses ([]); every key in papers, written and exam modes keeps only what it names", async () => {
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  expect(t.job.answer!.view.presses).toEqual([]);
  const paperBtns = t.drawn().filter((n) => n.tag === "button" && n.props["data-press"]).map((n) => String(n.props["data-press"]));
  expect(paperBtns.some((id) => id.startsWith("does:"))).toBe(false);
  // Press every key on the papers page (close excluded) and inspect what the store holds.
  t.press("n:c-daily-1|1");
  await until(() => t.job.ready);
  t.press("answers:c-daily-1");
  await until(() => t.job.ready);
  t.press("answers:c-daily-1");
  await until(() => t.job.ready);
  t.press("keep:c-daily-1");
  await until(() => went(b) === 1);
  expect(b.svc.mem.get("paper", "c-daily-1")?.props["state"]).toBe("marked");
  b.desk.close();

  const bw = await serviceBench();
  const tw = await bw.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: SITTINGS.rigel });
  await until(() => tw.job.ready && tw.job.answer !== undefined);
  expect(tw.job.answer!.view.presses).toEqual([]);
  expect(tw.drawn().some((n) => String(n.props["data-press"] ?? "").startsWith("does:"))).toBe(false);
  written(tw, SITTINGS.rigel, 7, "wrong");
  await until(() => tw.job.ready);
  tw.press("written:keep");
  await until(() => went(bw) === 1);
  expect(bw.svc.mem.get("sitting", SITTINGS.rigel)?.props["grading"]).toBe("graded");
  bw.desk.close();

  const be = await serviceBench({ setup: (mem) => seedExamPrinted(mem) });
  const te = await be.tool("class", { day: TODAY, exam: EXAM });
  await until(() => te.job.ready && te.job.answer !== undefined);
  expect(te.job.answer!.view.presses).toEqual([]);
  expect(te.drawn().some((n) => String(n.props["data-press"] ?? "").startsWith("does:"))).toBe(false);
  te.press(`exam-next:${MIRA}`);
  await until(() => went(be) === 1);
  expect((be.svc.mem.fn("sql_sittings_of_paper", { paper: EXAM, student: MIRA }) as unknown[]).length).toBe(1);
  expect((be.svc.mem.fn("sql_sittings_of_paper", { paper: EXAM, student: RIGEL }) as unknown[]).length).toBe(0);
  be.desk.close();
});

test("marks-2 #2 keeping one run or exam pupil keeps what he typed for another run or pupil", async () => {
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => t.job.ready && t.job.answer !== undefined);
  t.press("top:sheet:e-print-sheet");
  t.press("n:sheet:e-print-sheet|2");
  t.press("top:c-daily-1");
  t.press("n:c-daily-1|3");
  await until(() => t.job.ready);
  t.press("keep:c-daily-1");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ do: "mark_paper", papers: ["c-daily-1"], wrong: [{ number: 3, blank: false }] });
  await until(() => t.job.ready && t.job.held("paper:c-daily-1") === "");
  // Trigger render so settled pruner runs: other run stays, kept run was cleared.
  t.press("top:sheet:e-print-sheet");
  expect(t.drawn().find((n) => n.props["data-press"] === "n:sheet:e-print-sheet|2")?.props["aria-pressed"]).toBe("true");
  expect((t.job.edits["marks"] as Record<string, unknown> | undefined)?.["sheet:e-print-sheet"]).toEqual({ "2": "wrong" });
  expect((t.job.edits["marks"] as Record<string, unknown> | undefined)?.["c-daily-1"]).toBeUndefined();
  b.desk.close();

  const be = await serviceBench({ setup: (mem) => seedExamPrinted(mem) });
  const te = await be.tool("class", { day: TODAY, exam: EXAM });
  await until(() => te.job.ready && te.job.answer !== undefined);
  examSheet(te, MIRA, { wrong: [1] });
  examSheet(te, RIGEL, { wrong: [2] });
  await until(() => te.job.ready);
  examSheet(te, MIRA);
  te.press(`exam-next:${MIRA}`);
  await until(() => went(be) === 1);
  expect(be.sent[0]).toMatchObject({ do: "mark_paper", student: MIRA, wrong: [{ number: 1, blank: false, item: itemKey(21) }] });
  await until(() => te.job.ready && te.job.held(`paper:${EXAM}`) === "");
  examSheet(te, RIGEL);
  expect(pricked(te, RIGEL, 2)).toBe("true");
  examSheet(te, MIRA);
  expect(pricked(te, MIRA, 1)).toBe("true");
  expect((te.job.edits["exam_rows"] as Record<string, unknown> | undefined)?.[`${EXAM}|${MIRA}`]).toBeUndefined();
  expect((te.job.edits["exam_rows"] as Record<string, unknown> | undefined)?.[`${EXAM}|${RIGEL}`]).toMatchObject({ wrong: "2" });
  be.desk.close();
});

test("marks-2 #3 correcting a paper whose sheet starts at 16 shows old marks under printed numbers, and untouched it cannot be sent", async () => {
  const b = await serviceBench({
    setup: (mem) => {
      const at = timeAt(0);
      const opened = mem.batch({ request_id: "seed-open-16", actions: OPENED.actions as never }, at);
      if (!opened.ok) throw new Error(opened.code);
      const items = Array.from({ length: 5 }, (_, i) => ref("item", itemKey(2 + i)));
      const res = mem.batch({
        request_id: "seed-p16",
        actions: [
          {
            request_id: "p16-d",
            action_type: "choose_clinic",
            parameters: {
              this: ref("lesson_decision", "d-p16"),
              teacher: ref("teacher", TEACHER),
              device: "terminal",
              tapped_at: at,
              proposal_by: "nobody",
              seen: [],
              options: ["take"],
              choice: "similar_items",
              expected: "marks on paper",
              check_on: "2027-02-01",
              blind: false,
              on_paper_first: false,
              paper: ref("paper", "c-start-16"),
              student: ref("student", VEGA),
              kind: "similar_items",
              occasion: "book_or_lesson",
              title: "Sheet From 16",
              sources: [],
              items,
              types: [],
              dropped: [],
              made_on: TODAY,
            },
          },
          { request_id: "p16-m", action_type: "move_paper", parameters: { this: ref("paper", "c-start-16"), state: "printed", first_no: 16 } },
        ] as never,
      }, at);
      if (!res.ok) throw new Error(res.code);
    },
  });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-start-16" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  expect(t.says()).toContain("16\u201320");
  t.press("n:c-start-16|17");
  t.press("n:c-start-16|19");
  await until(() => t.job.ready);
  t.press("keep:c-start-16");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ do: "mark_paper", papers: ["c-start-16"], items_total: 5, wrong: [{ number: 17, blank: false, item: itemKey(3) }, { number: 19, blank: false, item: itemKey(5) }] });

  // Wait for reread: old marks MUST be lit under printed numbers 17 and 19!
  await until(() => t.job.ready && t.job.held("paper:c-start-16") === "" && t.says().includes("Saved: Wrong 17, 19"));
  expect(t.drawn().find((n) => n.props["data-press"] === "n:c-start-16|17")?.props["aria-pressed"]).toBe("true");
  expect(t.drawn().find((n) => n.props["data-press"] === "n:c-start-16|19")?.props["aria-pressed"]).toBe("true");
  expect(t.drawn().find((n) => n.props["data-press"] === "n:c-start-16|16")?.props["aria-pressed"]).toBe("false");

  // Untouched there is nothing to keep: the key says that it is saved, and sends nothing.
  expect(t.off("keep:c-start-16")).toBeDefined();
  t.press("keep:c-start-16");
  await wait(20);
  expect(b.desk.why).toBeNull();
  expect(b.sent.length).toBe(1);
  // Changed and changed back it is untouched again.
  t.press("n:c-start-16|18");
  expect(t.off("keep:c-start-16")).toBeUndefined();
  t.press("n:c-start-16|18");
  expect(t.off("keep:c-start-16")).toBeDefined();
  b.desk.close();
});

test.each(["pc", "phone"] as const)("marks-2 #4 Marked today lists paper, written test and exam row newest first on %s, persists across close and reload, and opens to correct", async (size) => {
  const b = await serviceBench({
    size,
    setup: (mem) => {
      seedSheet(mem);
      seedExamPrinted(mem);
    },
  });
  // 1) Mark a paper (t+0)
  const t1 = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t1.job.ready && t1.job.answer !== undefined);
  t1.press("n:c-daily-1|2");
  await until(() => t1.job.ready);
  t1.press("keep:c-daily-1");
  await until(() => went(b) === 1);
  await until(() => t1.job.ready && t1.job.held("paper:c-daily-1") === "");

  // 2) Mark an exam row for Vega (t+60s)
  b.clock.ms += 60_000;
  const te = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => te.job.ready && te.job.answer !== undefined);
  examSheet(te, VEGA, { wrong: [1] });
  await until(() => te.job.ready);
  te.press(`exam-next:${VEGA}`);
  await until(() => went(b) === 2);
  await until(() => te.job.ready && te.job.held(`paper:${EXAM}`) === "");

  // 3) Mark a written LMS test for Rigel (t+120s)
  b.clock.ms += 60_000;
  const tw = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: SITTINGS.rigel });
  await until(() => tw.job.ready && tw.job.answer !== undefined);
  written(tw, SITTINGS.rigel, 7, "wrong");
  await until(() => tw.job.ready);
  tw.drawn().find((n) => n.props["data-field"] === "final_points")!.props.input!("80");
  await until(() => tw.job.ready);
  tw.press("written:keep");
  await until(() => went(b) === 3);
  await until(() => tw.job.ready && tw.job.held(`sitting:${SITTINGS.rigel}`) === "");

  // Close drawer, reopen on Vega: "Marked today" is there, newest first (exam before DailyTest One).
  b.desk.show(null);
  const t2 = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => t2.job.ready && t2.job.answer !== undefined);
  const listText = t2.says();
  expect(listText).toContain("Marked today");
  expect(listText).toContain("DailyTest One");
  const examSit = b.svc.mem.fn("sql_sittings_of_paper", { paper: EXAM, student: VEGA })[0] as { key: string };
  const dailySit = b.svc.mem.fn("sql_sittings_of_paper", { paper: "c-daily-1", student: VEGA })[0] as { key: string };
  const buttons = t2.drawn().filter((n) => String(n.props["data-press"] ?? "").startsWith("marked-today:")).map((n) => String(n.props["data-press"]));
  expect(buttons).toEqual([`marked-today:${examSit.key}`, `marked-today:${dailySit.key}`]);

  // Also check written test appears in Rigel's "Marked today" and opens to correct with reason.
  const trw = await b.tool(RIGEL, { student: RIGEL, day: TODAY });
  await until(() => trw.job.ready && trw.job.answer !== undefined);
  expect(trw.says()).toContain("Marked today");
  expect(trw.drawn().some((n) => n.props["data-press"] === `marked-today:${SITTINGS.rigel}`)).toBe(true);
  trw.press(`marked-today:${SITTINGS.rigel}`);
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.ready && (b.desk.sheet.job.input as { sitting?: string }).sitting === SITTINGS.rigel);
  const openedW = b.desk.sheet!.is === "job" ? b.desk.sheet!.job : undefined;
  expect(openedW?.edits).toEqual({});

  // Simulate reload with a fresh Desk over the same store.
  b.desk.close();
  const marksJob = jobOf("marks")!;
  const b2 = await bench({ faces: [marksFace], kinds: [marksJob], size });
  b2.page.job = async (kind, ask) => {
    if (kind !== "marks") return b2.page.jobView(kind);
    const ans = await b.svc.jobs.view("marks", ask ?? { input: {}, edits: {}, size: b2.desk.kind }, TEACHER);
    if (!ans) throw new Error("no marks job");
    return { view: ans.view, example: false, answer: ans };
  };
  const tr = await b2.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => tr.job.ready && tr.job.answer !== undefined);
  expect(tr.says()).toContain("Marked today");
  // Check Korean label too.
  b2.desk.settings = { ...b2.desk.settings, language: "ko" };
  expect(tr.says()).toContain("오늘 채점한 것");
  b2.desk.settings = { ...b2.desk.settings, language: "en" };
  tr.press(`marked-today:${dailySit.key}`);
  await until(() => b2.desk.sheet?.is === "job" && b2.desk.sheet.job.ready && (b2.desk.sheet.job.input as { paper?: string }).paper === "c-daily-1");
  const opened = b2.desk.sheet!.is === "job" ? b2.desk.sheet!.job : undefined;
  expect(opened).toBeDefined();
  b2.desk.close();
});

test("marks-2 #5 exam has Answers key, and >64 answers or non-digit keys say Not read instead of No answer on the LMS", async () => {
  const EXAM_SECRET = "EXAM-SECRET-4411";
  const b = await serviceBench({
    setup: (mem, ops) => {
      seedExamPrinted(mem);
      ops.answersByKey.set(itemKey(21), EXAM_SECRET);
      ops.answersByKey.set(itemKey(22), "7");
      ops.answersByKey.set(itemKey(23), null);
    },
  });
  const te = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => te.job.ready && te.job.answer !== undefined);
  te.press(`answers:${EXAM}`);
  await until(() => te.job.ready && te.says().includes(EXAM_SECRET));
  expect(te.says()).toContain("7");
  expect(te.says()).toContain("No answer on the LMS");
  // Close and reopen: no table, no new item.answers call.
  const calls = b.svc.ops.calls.filter((c) => c.op === "item.answers").length;
  b.desk.show(null);
  await b.desk.openJob("marks", "class", { day: TODAY, exam: EXAM });
  await until(() => te.job.ready && te.job.answer !== undefined);
  expect(te.says()).not.toContain(EXAM_SECRET);
  expect(b.svc.ops.calls.filter((c) => c.op === "item.answers").length).toBe(calls);
  b.desk.close();

  // >64 answers + non-digit key -> Not read, never No answer on the LMS.
  const marksJob = jobOf("marks")!;
  const items = [
    ...Array.from({ length: 65 }, (_, i) => String(910000000001 + i)),
    "not-digits-key",
  ];
  const d = marksJob.derive(
    marksJob.input.parse({ student: VEGA, day: TODAY, paper: "p-big" }),
    marksJob.facts.parse({
      paper: { key: "p-big", revision: "r1", props: { kind: "similar_items", state: "printed", title: "Big Paper", items, made_on: TODAY } },
      item_answers_0: { answers: items.slice(0, 32).map((k) => ({ label: k, answerLiteral: "ok" })), notFoundLabels: [] },
      item_answers_1: { answers: items.slice(32, 64).map((k) => ({ label: k, answerLiteral: "ok" })), notFoundLabels: [] },
    }),
    marksJob.edits.parse({ mode: "papers", answers_for: "p-big" }),
  ) as { content: { answers_table: { entries: { number: number; status: string; answer: string | null }[] } | null } };
  expect(d.content.answers_table?.entries[64]).toEqual({ number: 65, answer: null, status: "not_read" });
  expect(d.content.answers_table?.entries[65]).toEqual({ number: 66, answer: null, status: "not_read" });

  // Verify the rendered screen says "Not read" / "읽지 못했습니다" and never "No answer on the LMS" for >64 or non-digit keys.
  const bNonDigit = await serviceBench({
    setup: (mem) => {
      const at = timeAt(0);
      const opened = mem.batch({ request_id: "seed-open-nd", actions: OPENED.actions as never }, at);
      if (!opened.ok) throw new Error(opened.code);
      const res = mem.batch({
        request_id: "seed-nd",
        actions: [
          {
            request_id: "nd-item",
            action_type: "record_item",
            parameters: {
              this: ref("item", "item-alpha"),
              outer_key: "item-alpha",
              label: "Item Alpha",
              unit: ref("book_unit", "ZZ01|11"),
              item_type: ref("item_type", ITEM_TYPES[0].key),
              difficulty: 2,
              written: false,
            },
          },
          {
            request_id: "nd-d",
            action_type: "choose_clinic",
            parameters: {
              this: ref("lesson_decision", "d-nd"),
              teacher: ref("teacher", TEACHER),
              device: "terminal",
              tapped_at: at,
              proposal_by: "nobody",
              seen: [],
              options: ["take"],
              choice: "similar_items",
              expected: "marks on paper",
              check_on: "2027-02-01",
              blind: false,
              on_paper_first: false,
              paper: ref("paper", "c-nd-1"),
              student: ref("student", VEGA),
              kind: "similar_items",
              occasion: "book_or_lesson",
              title: "NonDigit Paper",
              sources: [],
              items: [ref("item", "item-alpha")],
              types: [],
              dropped: [],
              made_on: TODAY,
            },
          },
          { request_id: "nd-m", action_type: "move_paper", parameters: { this: ref("paper", "c-nd-1"), state: "printed", first_no: 1 } },
        ] as never,
      }, at);
      if (!res.ok) throw new Error(`${res.code}: ${JSON.stringify(res)}`);
    },
  });
  try {
    const tn = await bNonDigit.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-nd-1" });
    await until(() => tn.job.ready && tn.job.answer !== undefined);
    tn.press("answers:c-nd-1");
    await until(() => tn.job.ready && tn.says().includes("Not read"));
    expect(tn.says()).not.toContain("No answer on the LMS");
    bNonDigit.desk.settings = { ...bNonDigit.desk.settings, language: "ko" };
    expect(tn.says()).toContain("읽지 못했습니다");
    expect(bNonDigit.svc.ops.calls.filter((c) => c.op === "item.answers").length).toBe(0);
  } finally {
    bNonDigit.desk.close();
  }
});

test("marks-2 #6 a press while a change is on its way to the draft is not lost: it goes once, with the points as he left them", async () => {
  const b = await serviceBench();
  const t = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: SITTINGS.rigel });
  await until(() => t.job.ready && t.job.answer !== undefined);
  written(t, SITTINGS.rigel, 7, "wrong");
  await until(() => t.job.ready);
  t.drawn().find((n) => n.props["data-field"] === "final_points")!.props.input!("80");
  await until(() => t.job.ready);
  expect(t.off("written:keep")).toBeUndefined();
  // Another change, and the press before the draft has come back: nothing goes with the old points, and nothing is lost.
  t.drawn().find((n) => n.props["data-field"] === "final_points")!.props.input!("82");
  expect(t.job.ready).toBe(false);
  expect(t.press("written:keep")).toBe("");
  expect(b.sent).toEqual([]);
  expect(t.says()).toContain("Being saved");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ do: "mark_answers", sitting: SITTINGS.rigel, final_points: "82", answers: expect.arrayContaining([{ attempt_item: answerKey(SITTINGS.rigel, 7), result: "wrong" }]) });
  await wait(120);
  expect(b.sent.length).toBe(1);
  b.desk.close();
});

test("marks-2 #7 taking back unsolved on an exam row sends unsolved: false and updates the store", async () => {
  const b = await serviceBench({ setup: (mem) => seedExamPrinted(mem) });
  const t = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => t.job.ready && t.job.answer !== undefined);
  examSheet(t, MIRA, { wrong: [1] });
  examSheet(t, MIRA, { star: [1] });
  await until(() => t.job.ready);
  t.press(`exam-next:${MIRA}`);
  await until(() => went(b) === 1);
  const sitKey = (b.svc.mem.fn("sql_sittings_of_paper", { paper: EXAM, student: MIRA })[0] as { key: string }).key;
  expect(b.svc.mem.get("attempt_item", answerKey(sitKey, 1))?.props["unsolved"]).toBe(true);

  await until(() => t.job.ready && t.job.held(`paper:${EXAM}`) === "");
  // Clear unsolved while keeping 1 in wrong: the star once more on the same number.
  examSheet(t, MIRA, { star: [1] });
  await until(() => t.job.ready);
  t.press(`exam-next:${MIRA}`);
  await wait(10);
  expect(b.desk.why?.is).toBe("correction");
  b.desk.because("new_fact");
  await until(() => went(b) === 2);
  expect(b.sent[1]).toMatchObject({ do: "mark_paper", student: MIRA, wrong: [{ number: 1, blank: false, unsolved: false, item: itemKey(21) }] });
  expect(b.svc.mem.get("attempt_item", answerKey(sitKey, 1))?.props["unsolved"]).toBe(false);
  b.desk.close();
});

test("marks-2 #8 exam without known item count has a field for it and keeps nothing before it is filled", async () => {
  const b = await serviceBench({
    setup: (mem) => {
      const at = timeAt(0);
      const res = mem.batch({
        request_id: "seed-exam-empty",
        actions: [
          {
            request_id: "ee-begin",
            action_type: "draft_exam",
            parameters: {
              this: ref("paper", "e-no-items"),
              title: "Blank Count Exam",
              grade: "G5",
              items: [],
              types: [],
              dropped: [],
              pupils: [ref("student", MIRA)],
              made_on: TODAY,
              teacher: ref("teacher", TEACHER),
              device: "terminal",
              tapped_at: at,
            },
          },
          { request_id: "ee-mv", action_type: "move_paper", parameters: { this: ref("paper", "e-no-items"), state: "printed", first_no: 1 } },
        ] as never,
      }, at);
      if (!res.ok) throw new Error(res.code);
    },
  });
  const t = await b.tool("class", { day: TODAY, exam: "e-no-items" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  expect(t.off(`exam-next:${MIRA}`)).toBeDefined();
  t.press(`exam-next:${MIRA}`);
  expect(b.sent).toEqual([]);
  const countField = t.drawn().find((n) => n.props["data-field"] === "count:e-no-items");
  expect(countField).toBeDefined();
  countField!.props.input!("4");
  await until(() => t.job.ready);
  expect(t.off(`exam-next:${MIRA}`)).toBeUndefined();
  t.press(`exam-next:${MIRA}`);
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ do: "mark_paper", papers: ["e-no-items"], student: MIRA, items_total: 4, wrong: [] });
  b.desk.close();
});

test("marks-2 #9 Not this time names the paper it leaves out and face has no leave of its own", async () => {
  expect(marksFace.leave).toBeUndefined();
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  const leaveBtn = t.drawn().find((n) => n.props["data-press"] === "leave-paper:c-daily-1");
  expect(leaveBtn).toBeDefined();
  expect(text(leaveBtn)).toContain("Not this time");
  // The title stands on the sheet itself, and in the question that follows.
  expect(String(leaveBtn?.props["aria-label"])).toContain("DailyTest One");
  t.press("leave-paper:c-daily-1");
  expect(t.says()).toContain("Leave out: DailyTest One?");
  b.desk.close();
});

test("marks-2 #10 waits hangs the tool out also for a paper that went to Drive", () => {
  const mem = memoryStore();
  const at = timeAt(0);
  const opened = mem.batch({ request_id: "seed-open-m210", actions: OPENED.actions as never }, at);
  if (!opened.ok) throw new Error(opened.code);
  const res = mem.batch({
    request_id: "seed-m210-drive",
    actions: [
      {
        request_id: "m210-d",
        action_type: "choose_clinic",
        parameters: {
          this: ref("lesson_decision", "d-m210"),
          teacher: ref("teacher", TEACHER),
          device: "terminal",
          tapped_at: at,
          proposal_by: "nobody",
          seen: [],
          options: ["take"],
          choice: "similar_items",
          expected: "marks on paper",
          check_on: "2027-02-01",
          blind: false,
          on_paper_first: false,
          paper: ref("paper", "c-drv-1"),
          student: ref("student", VEGA),
          kind: "similar_items",
          occasion: "book_or_lesson",
          title: "Drive Clinic",
          sources: [],
          items: [ref("item", itemKey(2))],
          types: [],
          dropped: [],
          made_on: TODAY,
        },
      },
      { request_id: "m210-m", action_type: "move_paper", parameters: { this: ref("paper", "c-drv-1"), drive_file: "drive-file-1" } },
    ] as never,
  }, at);
  if (!res.ok) throw new Error(res.code);
  const rows = mem.fn("sql_board", { students: [VEGA], today: TODAY, recent: TODAY }) as { part: string; key: string; state: string; was: string }[];
  const driveRow = rows.find((r) => r.part === "paper" && r.key === "c-drv-1")!;
  expect(driveRow.was).toBe("on_drive");
  expect(marksFace.waits(driveRow as never, TODAY)).toBe(true);
  expect(marksFace.input({ key: VEGA } as never, driveRow as never, TODAY)).toEqual({ student: VEGA, day: TODAY, paper: "c-drv-1" });
});

// ---- Order marks-3 tests ------------------------------------------------------------------------------------

function seedSecondExam(mem: MemoryStore, key = "c-exam-2", title = "Exam Two") {
  const at = timeAt(0);
  const res = mem.batch({
    request_id: `seed-${key}`,
    actions: [
      {
        request_id: `${key}-b`,
        action_type: "draft_exam",
        parameters: {
          this: ref("paper", key),
          title,
          grade: "G5",
          items: [ref("item", itemKey(21)), ref("item", itemKey(22)), ref("item", itemKey(23))],
          types: [],
          dropped: [],
          pupils: [ref("student", MIRA), ref("student", RIGEL), ref("student", VEGA)],
          made_on: TODAY,
          teacher: ref("teacher", TEACHER),
          device: "terminal",
          tapped_at: at,
        },
      },
      { request_id: `${key}-m`, action_type: "move_paper", parameters: { this: ref("paper", key), state: "printed", first_no: 1 } },
    ] as never,
  }, at);
  if (!res.ok) throw new Error(`${key} failed: ${res.code}`);
}

test("marks-3 #1/#6 switching between two exams keeps typed numbers per exam and pupil, and tab wins over input.exam", async () => {
  const b = await serviceBench({
    setup: (mem) => {
      seedExamPrinted(mem);
      seedSecondExam(mem, "c-exam-2", "Exam Two");
    },
  });
  const t = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => t.job.ready && t.job.answer !== undefined);

  // Type wrong=1 for Mira in Exam A (not kept yet).
  examSheet(t, MIRA, { wrong: [1] });
  await until(() => t.job.ready);
  expect(pricked(t, MIRA, 1)).toBe("true");

  // Press tab for Exam Two: it MUST win over input.exam (EXAM)!
  t.press("exam-pick:c-exam-2");
  await until(() => t.job.ready && t.says().includes("Exam Two") && (t.job.answer?.content as { exam?: { key?: string } } | undefined)?.exam?.key === "c-exam-2");

  // In Exam Two, Mira's row MUST be empty, not "1" from Exam A.
  examSheet(t, MIRA, {}, "c-exam-2");
  expect(pricked(t, MIRA, 1, "c-exam-2")).toBe("false");
  // Type wrong=2 for Mira in Exam Two and press Next pupil: keeps 2 for Exam Two, leaves Exam A's 1 intact.
  examSheet(t, MIRA, { wrong: [2] }, "c-exam-2");
  await until(() => t.job.ready);
  t.press(`exam-next:${MIRA}`);
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ do: "mark_paper", papers: ["c-exam-2"], student: MIRA, wrong: [{ number: 2, blank: false, item: itemKey(22) }] });
  await until(() => t.job.ready && t.job.held("paper:c-exam-2") === "");

  // Switch back to Exam A: Mira's unsaved "1" is still there!
  t.press(`exam-pick:${EXAM}`);
  await until(() => t.job.ready && (t.job.answer?.content as { exam?: { key?: string } } | undefined)?.exam?.key === EXAM);
  examSheet(t, MIRA);
  expect(pricked(t, MIRA, 1)).toBe("true");
  b.desk.close();
});

test("marks-3 #2 Did not sit it disables numbers and Next pupil, creates no empty test, and He did sit it takes it back", async () => {
  const b = await serviceBench({ setup: (mem) => seedExamPrinted(mem) });
  const t = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => t.job.ready && t.job.answer !== undefined);

  t.press(`exam-absent:${MIRA}`);
  await until(() => went(b) === 1);
  await until(() => t.job.ready && t.job.held(`left_out:exam_marks|${EXAM}|${MIRA}`) === "");
  examSheet(t, MIRA);
  expect(t.says()).toContain("He did sit it");

  // The numbers are off on his sheet, and the key keeps nothing: it only leads on to the next one.
  expect(t.off(`n:${EXAM}|${MIRA}|1`)).toBeDefined();
  expect(t.off(`exam-next:${MIRA}`)).toBe("not there");
  t.press(`next:${EXAM}|${RIGEL}`);
  examSheet(t, MIRA);
  await wait(20);
  expect(b.sent.length).toBe(1);
  expect((b.svc.mem.fn("sql_sittings_of_paper", { paper: EXAM, student: MIRA }) as unknown[]).length).toBe(0);

  // "He did sit it" / "응시했음" takes it back first.
  b.desk.settings = { ...b.desk.settings, language: "ko" };
  expect(text(t.drawn().find((n) => n.props["data-press"] === `exam-absent:${MIRA}`))).toContain("응시했음");
  b.desk.settings = { ...b.desk.settings, language: "en" };
  t.press(`exam-absent:${MIRA}`);
  await until(() => went(b) === 2);
  expect(b.sent[1]).toMatchObject({ do: "leave_out", what: "exam_marks", object: `${EXAM}|${MIRA}`, student: MIRA, in_force: false });
  await until(() => t.job.ready && t.job.held(`left_out:exam_marks|${EXAM}|${MIRA}`) === "" && t.off(`exam-next:${MIRA}`) === undefined);
  expect(t.off(`n:${EXAM}|${MIRA}|1`)).toBeUndefined();
  b.desk.close();
});

test("marks-3 #3 Marked today Correct opens Right/Wrong for LMS sitting with a paper, and pad for paper-marked sitting", async () => {
  const b = await serviceBench({
    setup: (mem) => {
      const at = timeAt(0);
      mem.batch({
        request_id: "seed-lms-with-paper",
        actions: [
          {
            request_id: "lp-reg",
            action_type: "register_paper",
            parameters: {
              this: ref("paper", "c-dt-lms"),
              title: "DailyTest LMS Paper",
              student: ref("student", RIGEL),
              section: ref("book_unit", "ZZ01|11"),
              level: "basic",
              lms_paper_no: "950000000401",
              made_on: TODAY,
              teacher: ref("teacher", TEACHER),
              device: "terminal",
              tapped_at: at,
            },
          },
          {
            request_id: "lp-sit",
            action_type: "record_sitting",
            parameters: {
              this: ref("sitting", "lms:920000000401"),
              student: ref("student", RIGEL),
              label: "DailyTest LMS Paper",
              kind: "daily_test",
              source: "lms",
              paper: ref("paper", "c-dt-lms"),
              lms_paper_no: "950000000401",
              date_state: "known",
              taken_on: TODAY,
              read_at: at,
              try_state: "first",
              items_total: 10,
              items_wrong: 0,
              grading: "ungraded",
              lms_points: "100",
            },
          },
          {
            request_id: "lp-ans",
            action_type: "read_answer",
            parameters: {
              this: ref("attempt_item", answerKey("lms:920000000401", 6)),
              student: ref("student", RIGEL),
              sitting: ref("sitting", "lms:920000000401"),
              number: 6,
              label: "6",
              result: "unread",
              try_state: "first",
              help: "alone",
              grading: "ungraded",
              opened_on: TODAY,
              points: "10",
            },
          },
        ] as never,
      }, at);
    },
  });

  // Mark the LMS sitting that has a paper.
  const t1 = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: "lms:920000000401" });
  await until(() => t1.job.ready && t1.job.answer !== undefined);
  written(t1, "lms:920000000401", 6, "wrong");
  await until(() => t1.job.ready);
  t1.press("written:keep");
  await until(() => went(b) === 1);
  await until(() => t1.job.ready && t1.job.held("sitting:lms:920000000401") === "");

  // sql_papers_marked_on carries source === "lms".
  const mtRows = b.svc.mem.fn("sql_papers_marked_on", { students: [RIGEL], day: TODAY }) as { sitting: string; source?: string; paper: string }[];
  expect(mtRows.find((r) => r.sitting === "lms:920000000401")).toMatchObject({ paper: "c-dt-lms", source: "lms" });

  // Close drawer, reopen on Rigel, click Correct on Marked today -> MUST open Right/Wrong + final_points!
  b.desk.show(null);
  const t2 = await b.tool(RIGEL, { student: RIGEL, day: TODAY });
  await until(() => t2.job.ready && t2.job.answer !== undefined);
  t2.press("marked-today:lms:920000000401");
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.ready && (b.desk.sheet.job.input as { sitting?: string }).sitting === "lms:920000000401");
  const reopened = b.desk.sheet!.is === "job" ? b.desk.sheet!.job : undefined;
  expect((reopened?.input as { sitting?: string }).sitting).toBe("lms:920000000401");
  expect((reopened?.input as { paper?: string }).paper).toBeUndefined();
  const t2s = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: "lms:920000000401" });
  await until(() => t2s.job.ready && t2s.job.answer !== undefined);
  expect(t2s.drawn().some((n) => n.props["data-field"] === "final_points")).toBe(true);

  // Paper-marked sitting with a paper carries source === "paper" and opens the pad.
  const at2 = timeAt(0);
  b.svc.mem.batch({
    request_id: "seed-paper-marked-src",
    actions: [
      {
        request_id: "pm-reg",
        action_type: "register_paper",
        parameters: {
          this: ref("paper", "c-dt-paper"),
          title: "DailyTest Paper Marked",
          student: ref("student", RIGEL),
          section: ref("book_unit", "ZZ01|11"),
          level: "advanced",
          lms_paper_no: "950000000402",
          made_on: TODAY,
          teacher: ref("teacher", TEACHER),
          device: "terminal",
          tapped_at: at2,
        },
      },
      { request_id: "pm-mv", action_type: "move_paper", parameters: { this: ref("paper", "c-dt-paper"), state: "printed", first_no: 1 } },
    ] as never,
  }, at2);
  const tp1 = await b.tool(RIGEL, { student: RIGEL, day: TODAY, paper: "c-dt-paper" });
  await until(() => tp1.job.ready && tp1.job.answer !== undefined);
  tp1.drawn().find((n) => n.props["data-field"] === "count:c-dt-paper")!.props.input!("3");
  await until(() => tp1.job.ready);
  tp1.press("keep:c-dt-paper");
  await until(() => went(b) === 2);
  const pSit = (b.svc.mem.fn("sql_sittings_of_paper", { paper: "c-dt-paper", student: RIGEL })[0] as { key: string }).key;
  const mtPaper = (b.svc.mem.fn("sql_papers_marked_on", { students: [RIGEL], day: TODAY }) as { sitting: string; source?: string; paper: string }[]).find((r) => r.sitting === pSit);
  expect(mtPaper).toMatchObject({ paper: "c-dt-paper", source: "paper" });
  b.desk.show(null);
  const tp2 = await b.tool(RIGEL, { student: RIGEL, day: TODAY });
  await until(() => tp2.job.ready && tp2.job.answer !== undefined);
  tp2.press(`marked-today:${pSit}`);
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.ready && (b.desk.sheet.job.input as { paper?: string }).paper === "c-dt-paper");
  expect((b.desk.sheet!.is === "job" ? (b.desk.sheet!.job.input as { sitting?: string }).sitting : undefined)).toBeUndefined();
  b.desk.close();
});

test("marks-3 #4 answers of one paper stand in its table only; other pads say nothing about answers", async () => {
  const b = await serviceBench({
    setup: (mem, ops) => {
      seedSheet(mem);
      ops.answersByKey.set(itemKey(17), "ANS-17");
    },
  });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => t.job.ready && t.job.answer !== undefined);
  t.press("top:c-daily-1");
  t.press("answers:c-daily-1");
  await until(() => t.job.ready && t.says().includes("ANS-17"));

  // Check pad buttons on BOTH the other sheet run and DailyTest: none say "No answer on the LMS" or show answers.
  const onTop = (): ReturnType<T["drawn"]> => t.drawn().filter((n) => String(n.props["data-press"] ?? "").startsWith("n:"));
  const daily = onTop();
  t.press("top:sheet:e-print-sheet");
  // The answers of the paper that lay on top before do not stand under this one.
  expect(t.says()).not.toContain("ANS-17");
  expect(onTop().length).toBeGreaterThan(0);
  const padButtons = [...daily, ...onTop()];
  expect(padButtons.length).toBeGreaterThan(0);
  for (const btn of padButtons) {
    expect(String(btn.props["aria-label"] ?? "")).not.toContain("No answer on the LMS");
    expect(text(btn)).not.toContain("ANS-17");
    expect(text(btn)).not.toContain("\u2013");
  }
  b.desk.close();
});

test("marks-3 #5 Marked 1 of 3 counts only marked pupils and shows absent count beside it", async () => {
  const b = await serviceBench({ setup: (mem) => seedExamPrinted(mem) });
  const t = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => t.job.ready && t.job.answer !== undefined);

  t.press(`exam-next:${MIRA}`);
  await until(() => went(b) === 1);
  await until(() => t.job.ready && t.job.held(`paper:${EXAM}`) === "");
  t.press(`exam-absent:${RIGEL}`);
  await until(() => went(b) === 2);
  await until(() => t.job.ready && t.job.held(`left_out:exam_marks|${EXAM}|${RIGEL}`) === "");

  const statusText = text(t.drawn().find((n) => n.props["class"] === "marks-status"));
  expect(statusText).toContain("Marked 1 of 3 pupils");
  expect(statusText).toContain("1 did not sit it");
  b.desk.close();
});

test("marks-3 #7 paper on Drive comes from real sql_board (drive_file or confirmed drive effect of any day), never from effect row key", () => {
  const mem = memoryStore();
  const at = timeAt(0);
  const opened = mem.batch({ request_id: "seed-open-drv", actions: OPENED.actions as never }, at);
  if (!opened.ok) throw new Error(opened.code);
  const makeClinic = (key: string, title: string, tap: string, itemNo: number) => ({
    request_id: `${tap}-d`,
    action_type: "choose_clinic",
    parameters: {
      this: ref("lesson_decision", `d-${tap}`),
      teacher: ref("teacher", TEACHER),
      device: "terminal",
      tapped_at: at,
      proposal_by: "nobody",
      seen: [],
      options: ["take"],
      choice: "similar_items",
      expected: "marks on paper",
      check_on: "2027-02-01",
      blind: false,
      on_paper_first: false,
      paper: ref("paper", key),
      student: ref("student", VEGA),
      kind: "similar_items",
      occasion: "book_or_lesson",
      title,
      sources: [],
      items: [ref("item", itemKey(itemNo))],
      types: [],
      dropped: [],
      made_on: "2027-01-05",
    },
  });
  const res = mem.batch({
    request_id: "seed-drv-board",
    actions: [
      makeClinic("c-drv-file", "Drive File Clinic", "df1", 2),
      { request_id: "df1-m", action_type: "move_paper", parameters: { this: ref("paper", "c-drv-file"), drive_file: "drive-id-1" } },
      makeClinic("c-drv-eff", "Drive Effect Clinic", "df2", 3),
      {
        request_id: "df2-req",
        action_type: "request_effect",
        parameters: {
          this: ref("effect", "e-drv-old"),
          kind: "drive",
          job: "print",
          subject: VEGA,
          student: ref("student", VEGA),
          thing: "c-drv-eff",
          papers: [ref("paper", "c-drv-eff")],
          day: "2027-01-05",
          recipient: "drive:vega",
          digest: "b".repeat(64),
          base: "",
          content: "{}",
          uses: [],
          sheets_total: 1,
          teacher: ref("teacher", TEACHER),
          device: "terminal",
          tapped_at: at,
        },
      },
      { request_id: "df2-turn", action_type: "take_turn", parameters: { effect: ref("effect", "e-drv-old") } },
      { request_id: "df2-beg", action_type: "begin_effect", parameters: { effect: ref("effect", "e-drv-old"), digest: "b".repeat(64), base: "", plan_dir: "/tmp/p" } },
      { request_id: "df2-ok", action_type: "confirm_effect", parameters: { effect: ref("effect", "e-drv-old"), readback: "{}" } },
      makeClinic("c-not-out", "Plain Chosen Clinic", "df3", 4),
    ] as never,
  }, at);
  if (!res.ok) throw new Error(`${res.code}: ${JSON.stringify(res)}`);

  const rows = mem.fn("sql_board", { students: [VEGA], today: TODAY, recent: TODAY }) as { part: string; key: string; state: string; kind: string; was: string }[];
  const waiting = rows.filter((r) => marksFace.waits(r as never, TODAY));
  expect(waiting.filter((r) => r.part === "paper").map((r) => r.key).sort()).toEqual(["c-drv-eff", "c-drv-file"]);
  expect(waiting.some((r) => r.part === "effect")).toBe(false);
  expect(rows.find((r) => r.part === "paper" && r.key === "c-not-out")?.was).toBe("");
  expect(rows.find((r) => r.part === "paper" && r.key === "c-drv-file")?.was).toBe("on_drive");
  expect(rows.find((r) => r.part === "paper" && r.key === "c-drv-eff")?.was).toBe("on_drive");

  // Once left out, it disappears from sql_board and stops hanging out.
  mem.batch({
    request_id: "df1-waive",
    actions: [{ request_id: "w1", action_type: "waive_paper", parameters: { this: ref("paper", "c-drv-file") } }] as never,
  }, at);
  const after = mem.fn("sql_board", { students: [VEGA], today: TODAY, recent: TODAY }) as { part: string; key: string; state: string; kind: string; was: string }[];
  expect(after.filter((r) => marksFace.waits(r as never, TODAY)).map((r) => r.key)).toEqual(["c-drv-eff"]);
});

test("marks-3 #8 Not this time asks once before leaving out, and Marked today shows left out today (Take back for exam only)", async () => {
  const b = await serviceBench({
    setup: (mem) => {
      seedSheet(mem);
      seedExamPrinted(mem);
    },
  });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t.job.ready && t.job.answer !== undefined);

  // First tap asks once; nothing sent yet!
  t.press("leave-paper:c-daily-1");
  await wait(10);
  expect(b.sent).toEqual([]);
  expect(t.says()).toContain("Leave out: DailyTest One?");
  expect(text(t.drawn().find((n) => n.props["data-press"] === "leave-paper-yes:c-daily-1"))).toContain("Leave out");
  expect(text(t.drawn().find((n) => n.props["data-press"] === "leave-paper-no:c-daily-1"))).toContain("Never mind");

  // Never mind sends nothing and closes the question.
  t.press("leave-paper-no:c-daily-1");
  await wait(10);
  expect(b.sent).toEqual([]);
  expect(t.says()).not.toContain("Leave out: DailyTest One?");

  // Confirm Leave out waives the paper.
  t.press("leave-paper:c-daily-1");
  t.press("leave-paper-yes:c-daily-1");
  await until(() => went(b) === 1);
  expect(b.svc.mem.get("paper", "c-daily-1")?.props["state"]).toBe("waived");
  await until(() => t.job.ready && t.job.held("paper:c-daily-1") === "");

  // In Marked today, the left-out paper is named and has NO Take back button (from-press refuses paper in_force: false).
  expect(t.says()).toContain("Marked today");
  expect(t.says()).toContain("DailyTest One");
  expect(t.drawn().some((n) => String(n.props["data-press"] ?? "").startsWith("take-back:paper|"))).toBe(false);

  // Exam mark left out today stands in Marked today WITH Take back, and Take back sets in_force: false in the store.
  const te = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => te.job.ready && te.job.answer !== undefined);
  te.press(`exam-absent:${MIRA}`);
  await until(() => went(b) === 2);
  await until(() => te.job.ready && te.job.held(`left_out:exam_marks|${EXAM}|${MIRA}`) === "");
  const takeBackBtn = te.drawn().find((n) => n.props["data-press"] === `take-back:exam_marks|${EXAM}|${MIRA}`);
  expect(takeBackBtn).toBeDefined();
  expect(text(takeBackBtn)).toContain("Take back");
  te.press(`take-back:exam_marks|${EXAM}|${MIRA}`);
  await until(() => went(b) === 3);
  expect(b.sent[2]).toMatchObject({ do: "leave_out", what: "exam_marks", object: `${EXAM}|${MIRA}`, in_force: false });
  expect(b.svc.mem.get("left_out", `exam_marks|${EXAM}|${MIRA}`)?.props["in_force"]).toBe(false);
  b.desk.close();
});

test("marks-3 #9 correction after closing the drawer really changes the store, once by pad and once by Right/Wrong", async () => {
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) });

  // 1) Pad: mark 2 wrong, close drawer, reopen via Marked today, change to 3 wrong -> store really changes.
  const t1 = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t1.job.ready && t1.job.answer !== undefined);
  t1.press("n:c-daily-1|2");
  await until(() => t1.job.ready);
  t1.press("keep:c-daily-1");
  await until(() => went(b) === 1);
  await until(() => t1.job.ready && t1.job.held("paper:c-daily-1") === "");
  const pSit = (b.svc.mem.fn("sql_sittings_of_paper", { paper: "c-daily-1", student: VEGA })[0] as { key: string }).key;
  expect(b.svc.mem.get("attempt_item", answerKey(pSit, 2))?.props["result"]).toBe("wrong");

  b.desk.show(null);
  const t2 = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => t2.job.ready && t2.job.answer !== undefined);
  t2.press(`marked-today:${pSit}`);
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.ready && (b.desk.sheet.job.input as { paper?: string }).paper === "c-daily-1");
  const t2p = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t2p.job.ready && t2p.job.answer !== undefined);
  t2p.press("n:c-daily-1|2");
  t2p.press("n:c-daily-1|3");
  await until(() => t2p.job.ready);
  t2p.press("keep:c-daily-1");
  await wait(10);
  expect(b.desk.why?.is).toBe("correction");
  b.desk.because("new_fact");
  await until(() => went(b) === 2);
  expect(b.svc.mem.get("attempt_item", answerKey(pSit, 2))?.props["result"]).toBe("right");
  expect(b.svc.mem.get("attempt_item", answerKey(pSit, 3))?.props["result"]).toBe("wrong");

  // 2) Right/Wrong: mark written item 7 wrong, close drawer, reopen via Marked today, change to right -> store really changes.
  b.desk.show(null);
  const tw1 = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: SITTINGS.rigel });
  await until(() => tw1.job.ready && tw1.job.answer !== undefined);
  written(tw1, SITTINGS.rigel, 7, "wrong");
  await until(() => tw1.job.ready);
  tw1.drawn().find((n) => n.props["data-field"] === "final_points")!.props.input!("80");
  await until(() => tw1.job.ready);
  tw1.press("written:keep");
  await until(() => went(b) === 3);
  await until(() => tw1.job.ready && tw1.job.held(`sitting:${SITTINGS.rigel}`) === "");
  expect(b.svc.mem.get("attempt_item", answerKey(SITTINGS.rigel, 7))?.props["result"]).toBe("wrong");

  b.desk.show(null);
  const tw2 = await b.tool(RIGEL, { student: RIGEL, day: TODAY });
  await until(() => tw2.job.ready && tw2.job.answer !== undefined);
  tw2.press(`marked-today:${SITTINGS.rigel}`);
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.ready && (b.desk.sheet.job.input as { sitting?: string }).sitting === SITTINGS.rigel);
  const tw2s = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: SITTINGS.rigel });
  await until(() => tw2s.job.ready && tw2s.job.answer !== undefined);
  written(tw2s, SITTINGS.rigel, 7, "right");
  await until(() => tw2s.job.ready);
  tw2s.drawn().find((n) => n.props["data-field"] === "final_points")!.props.input!("90");
  await until(() => tw2s.job.ready);
  expect(tw2s.press("written:keep")).toBe("");
  await wait(10);
  expect(b.desk.why?.is).toBe("correction");
  b.desk.because("changed_mind");
  await until(() => went(b) === 4);
  expect(b.svc.mem.get("attempt_item", answerKey(SITTINGS.rigel, 7))?.props["result"]).toBe("right");
  expect(b.svc.mem.get("sitting", SITTINGS.rigel)?.props["items_wrong"]).toBe(1);
  b.desk.close();
});

test("marks-3 #10 a press while the draft is on its way goes once, with the marks as he sees them, for pad and exam too", async () => {
  const bp = await serviceBench({ setup: (mem) => seedSheet(mem) });
  const tp = await bp.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => tp.job.ready && tp.job.answer !== undefined);
  tp.press("n:c-daily-1|1");
  expect(tp.job.ready).toBe(false);
  expect(tp.press("keep:c-daily-1")).toBe("");
  expect(bp.sent).toEqual([]);
  await until(() => went(bp) === 1);
  expect(bp.sent[0]).toMatchObject({ do: "mark_paper", papers: ["c-daily-1"], wrong: [{ number: 1, blank: false }] });
  await wait(120);
  expect(bp.sent.length).toBe(1);
  bp.desk.close();

  const be = await serviceBench({ setup: (mem) => seedExamPrinted(mem) });
  const te = await be.tool("class", { day: TODAY, exam: EXAM });
  await until(() => te.job.ready && te.job.answer !== undefined);
  examSheet(te, MIRA, { wrong: [1] });
  expect(te.job.ready).toBe(false);
  expect(te.press(`exam-next:${MIRA}`)).toBe("");
  // The next pupil lies there already: what he pricks now is of this one, and the press of the former is not touched by it.
  examSheet(te, RIGEL, { wrong: [3] });
  te.press(`exam-next:${RIGEL}`);
  await until(() => went(be) === 2);
  expect(be.sent[0]).toMatchObject({ student: MIRA, wrong: [{ number: 1, blank: false }] });
  expect(be.sent[1]).toMatchObject({ student: RIGEL, wrong: [{ number: 3, blank: false }] });
  be.desk.close();
}, 15_000);

test("marks-3 #11 invented class serves marks paper, written and exam flows with new revisions and reaches kept", async () => {
  const b = await bench({ faces: [marksFace], kinds: [jobOf("marks")!] });

  // 1) Printed paper all right
  const tp = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => tp.job.ready && tp.job.answer !== undefined);
  expect(tp.press("keep:c-daily-1")).toBe("");
  await until(() => went(b) > 0 && tp.job.said?.how === "kept" && tp.job.held("paper:c-daily-1") === "");

  // 2) Written test
  const tw = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: SITTINGS.rigel });
  await until(() => tw.job.ready && tw.job.answer !== undefined);
  written(tw, SITTINGS.rigel, 7, "wrong");
  await until(() => tw.job.ready);
  tw.drawn().find((n) => n.props["data-field"] === "final_points")!.props.input!("80");
  await until(() => tw.job.ready);
  expect(tw.press("written:keep")).toBe("");
  await until(() => went(b) > 0 && tw.job.said?.how === "kept" && tw.job.held(`sitting:${SITTINGS.rigel}`) === "");

  // 3) Exam row
  const te = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => te.job.ready && te.job.answer !== undefined);
  examSheet(te, VEGA, { wrong: [1] });
  await until(() => te.job.ready);
  expect(te.press(`exam-next:${VEGA}`)).toBe("");
  await until(() => went(b) > 0 && te.job.said?.how === "kept" && te.job.held(`paper:${EXAM}`) === "");

  // Every press returned non-empty revisions.
  for (const p of b.sent) {
    const said = [...b.desk.said.values()].find((s) => s.press.tap === p.tap);
    expect(said?.how).toBe("kept");
    expect(said?.answer?.is === "kept" ? Object.keys(said.answer.revisions).length : 0).toBeGreaterThan(0);
  }
  b.desk.close();
});

// ---- The face: what the hand does (the faults of the evaluation) --------------------------------------------------

const typed = (t: T, ...keys: string[]): void => { for (const k of keys) t.drawn().find((n) => n.props["data-keys"] === "pad")!.props.keys!(k, ""); };
const vegaDaily = async () => {
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) }), t = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" });
  await until(() => t.job.ready && t.job.answer !== undefined);
  return { b, t };
};
const examOf = async () => {
  const b = await serviceBench({ setup: (mem) => seedExamPrinted(mem) }), t = await b.tool("class", { day: TODAY, exam: EXAM });
  await until(() => t.job.ready && t.job.answer !== undefined);
  return { b, t };
};

test("fault 1: the figure that he typed last counts before anything is saved, brought up or marked with another pen", async () => {
  const { b, t } = await vegaDaily();
  typed(t, "3");
  t.press("keep:c-daily-1");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ papers: ["c-daily-1"], wrong: [{ number: 3, blank: false }] });
  b.desk.close();

  const e = await examOf();
  typed(e.t, "2");
  // He turns to another pupil before the figure is ended: it is still of the pupil on whose sheet he typed it.
  examSheet(e.t, VEGA);
  typed(e.t, "1");
  e.t.press("pen:blank");
  expect([pricked(e.t, VEGA, 1), pricked(e.t, VEGA, 2)]).toEqual(["true", "false"]);
  examSheet(e.t, MIRA);
  expect([pricked(e.t, MIRA, 1), pricked(e.t, MIRA, 2)]).toEqual(["false", "true"]);
  e.b.desk.close();
}, 15_000);

test("fault 2: a sheet that he has not touched is stored only by a key that says all right and names the pupil; the way on stores nothing", async () => {
  const { b, t } = await examOf();
  const main = (): string => text(t.drawn().find((n) => String(n.props.class ?? "").includes("marks-main")));
  expect(main()).toContain("All right");
  expect(main()).toContain("Mira");
  t.press(`exam-next:${MIRA}`);
  await until(() => went(b) === 1);
  await until(() => t.job.ready && t.job.held(`paper:${EXAM}`) === "");
  // Back on the stored sheet the key leads on, and that is no judgement on anybody.
  examSheet(t, MIRA);
  expect(main()).toContain("Next sheet");
  t.press(`next:${EXAM}|${RIGEL}`);
  t.press(`top:${EXAM}|${VEGA}`);
  await wait(80);
  expect(b.sent.length).toBe(1);
  b.desk.close();
}, 15_000);

test("fault 3: one sheet lies on top, and its key, its head and its numbers are of the same pupil at every moment", async () => {
  const { b, t } = await examOf();
  const agree = (who: string): void => {
    const d = t.drawn(), name = text(d.find((n) => n.tag === "h3" && n.props.class === "whose")), key = d.find((n) => String(n.props.class ?? "").includes("marks-main"))!;
    expect(text(key)).toContain(name);
    expect(d.filter((n) => String(n.props["data-press"] ?? "").startsWith("n:")).every((n) => String(n.props["data-press"]).startsWith(`n:${EXAM}|${who}|`))).toBe(true);
    expect(String(key.props["data-press"])).toBe(`exam-next:${who}`);
  };
  agree(MIRA);
  t.press(`exam-next:${MIRA}`);
  agree(RIGEL);
  await until(() => went(b) === 1 && t.job.ready && t.job.held(`paper:${EXAM}`) === "");
  // Neither the answer nor the draft that is read anew turns the sheet over.
  agree(RIGEL);
  examSheet(t, VEGA);
  agree(VEGA);
  b.desk.close();
}, 15_000);

const backKey = (t: T): string => String(keyOf(t, "marks:back")?.props["aria-label"]);

test("fault 4: the sheet that he laid down last comes back whole by one press or by Ctrl+Z for six seconds, and then only by a correction", async () => {
  const { b, t } = await vegaDaily();
  const sheet = (): unknown[] => [keyOf(t, "n:c-daily-1|2")?.props["aria-pressed"], keyOf(t, "keep:c-daily-1") !== undefined, b.sent.length, b.desk.outbox.waiting.length];
  t.press("n:c-daily-1|2");
  for (const back of [() => { t.press("marks:back"); }, () => { b.desk.takeBack(); }, () => { expect(takeBack(t.job)).toBe(true); }]) {
    // Also a sheet that comes back lies still first.
    await until(() => t.press("keep:c-daily-1") === "");
    expect(b.desk.outbox.waiting.length).toBe(1);
    expect(backKey(t)).toContain("Take back");
    back();
    expect(sheet()).toEqual(["true", true, 0, 0]);
  }
  // The six seconds are over: what is stored offers a correction, never a way back that is none.
  await until(() => t.press("keep:c-daily-1") === "");
  await until(() => went(b) === 1);
  await until(() => t.job.ready && t.job.held("paper:c-daily-1") === "");
  expect(backKey(t)).toContain("Correct");
  expect(backKey(t)).not.toContain("Take back");
  expect(takeBack(t.job)).toBe(false);
  expect(b.sent.length).toBe(1);
  b.desk.close();
}, 15_000);

test("fault 4: a sheet of an exam goes out at once when the next pupil's is laid down; the way back is of the last one only, and the page says so", async () => {
  const { b, t } = await examOf();
  t.press(`n:${EXAM}|${MIRA}|1`); t.press(`exam-next:${MIRA}`);
  expect([b.sent.length, b.desk.outbox.waiting.length]).toEqual([0, 1]);
  await until(() => t.press(`n:${EXAM}|${RIGEL}|2`) === "");
  t.press(`exam-next:${RIGEL}`);
  // Nobody has flushed anything: Mira's went because Rigel's was laid down, and Rigel's still rests here.
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ student: MIRA, wrong: [{ number: 1, blank: false }] });
  expect(t.says()).toContain("Rigel 리겔: Marked, goes out in a moment");
  expect(backKey(t)).toContain("Rigel");
  expect(backKey(t)).toContain("Take back");
  b.desk.takeBack();
  expect(text(t.drawn().find((n) => n.tag === "h3" && n.props.class === "whose"))).toContain("Rigel");
  expect(pricked(t, RIGEL, 2)).toBe("true");
  // Once more, and nothing of Mira's comes back with it: hers is stored, and says that a change asks why.
  expect(backKey(t)).toContain("Mira");
  await until(() => t.job.ready && t.job.held(`paper:${EXAM}`) === "");
  expect(backKey(t)).toContain("Correct");
  b.desk.takeBack();
  examSheet(t, MIRA);
  expect(t.says()).toContain("Saved: Wrong 1. A change asks why.");
  expect([pricked(t, MIRA, 1), b.sent.length, b.desk.outbox.waiting.length]).toEqual(["true", 1, 0]);
  b.desk.close();
}, 15_000);

test("second round 2: the slip that asks why bears the pupil's name and colour, and no sheet is laid down before it is answered", async () => {
  const { b, t } = await examOf();
  t.press(`n:${EXAM}|${MIRA}|1`); t.press(`exam-next:${MIRA}`);
  await until(() => went(b) === 1);
  await until(() => t.job.ready && t.job.held(`paper:${EXAM}`) === "");
  examSheet(t, MIRA, { wrong: [2] });
  t.press(`exam-next:${MIRA}`);
  await until(() => b.desk.why?.required === true);
  // Another pupil's sheet lies on top meanwhile: the slip still says whose marks it asks about.
  examSheet(t, RIGEL, { wrong: [3] });
  const slip = t.drawn().find((n) => n.props["key"] === "slip" || String(n.props.class ?? "").startsWith("slip "))!;
  expect(text(slip)).toContain("Mira");
  expect(String(slip.props["aria-label"])).toStartWith("Mira");
  expect(slip.props.css?.["--who"]).toContain(MIRA);
  expect(t.off(`exam-next:${RIGEL}`)).toContain("Say why, then it is kept");
  t.press(`exam-next:${RIGEL}`);
  expect(b.desk.outbox.waiting.length).toBe(1);
  // The edge in the foot takes the correction back whole, as long as it waits for its reason; then he presses once more.
  expect(backKey(t)).toContain("Take back");
  t.press("marks:back");
  expect([b.desk.why, b.desk.outbox.waiting.length, pricked(t, MIRA, 2)]).toEqual([null, 0, "true"]);
  await until(() => t.press(`exam-next:${MIRA}`) === "");
  await until(() => b.desk.why?.required === true);
  examSheet(t, RIGEL);
  t.press("why:typo");
  await until(() => went(b) === 2);
  expect(b.sent[1]).toMatchObject({ student: MIRA, correction: "typo", wrong: [{ number: 1, blank: false }, { number: 2, blank: false }] });
  await until(() => t.press(`exam-next:${RIGEL}`) === "");
  await until(() => went(b) === 3);
  expect(b.sent[2]).toMatchObject({ student: RIGEL, wrong: [{ number: 3, blank: false }] });
  b.desk.close();
}, 15_000);

test("second round 5: the numbers and the key of the next sheet rest together, for finger and keyboard, and it is seen", async () => {
  const { b, t } = await examOf();
  t.press(`exam-next:${MIRA}`);
  const at = Date.now(), one = `n:${EXAM}|${RIGEL}|1`, raw = (): void => keyOf(t, one)!.props.press!(), sheet = (): string => String(t.drawn().find((n) => String(n.props.class ?? "").startsWith("marks-sheet"))?.props.class);
  raw(); typed(t, "1");
  expect([pricked(t, RIGEL, 1), keyOf(t, one)?.props["aria-disabled"], keyOf(t, `exam-next:${RIGEL}`)?.props["aria-disabled"]]).toEqual(["false", "true", "true"]);
  expect(sheet()).toContain("rests");
  await until(() => keyOf(t, one)?.props["aria-disabled"] === undefined);
  expect(Date.now() - at).toBeGreaterThanOrEqual(RESTS_MS - 20);
  expect(sheet()).not.toContain("rests");
  expect(t.off(`exam-next:${RIGEL}`)).toBeUndefined();
  raw();
  expect(pricked(t, RIGEL, 1)).toBe("true");
  // A sheet that he takes himself is there at once.
  examSheet(t, VEGA, { wrong: [2] });
  expect(pricked(t, VEGA, 2)).toBe("true");
  b.desk.close();
}, 15_000);

test("second round 4: a title is cut in its middle, on edge, head and key, and its end stands whole", async () => {
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) }), t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => t.job.ready && t.job.answer !== undefined);
  const cuts = t.drawn().filter((n) => n.props.class === "marks-cut").map((n) => text(n.children[1]));
  expect(cuts.length).toBeGreaterThanOrEqual(3);
  for (const end of cuts) expect(["One", "Clinic", "Three", "Two"].some((x) => end.endsWith(x))).toBe(true);
  b.desk.close();
}, 15_000);

test("Q82 a graded answer that he changes is a correction also while another has no grade yet; giving the missing grades alone is none", async () => {
  const b = await bench({ faces: [marksFace], kinds: [jobOf("marks")!] }), t = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: SITTINGS.rigel });
  await until(() => t.job.ready && t.job.answer !== undefined);
  const now = (): unknown[] => { const w = (t.job.answer?.content as { written: { has_ungraded: boolean; is_correction: boolean } }).written; return [w.has_ungraded, w.is_correction]; };
  expect(now()).toEqual([true, false]);
  written(t, SITTINGS.rigel, 7, "wrong");
  await until(() => t.job.ready);
  expect(now()[1]).toBe(false);
  written(t, SITTINGS.rigel, 3, "right");
  await until(() => t.job.ready);
  expect(now()[1]).toBe(true);
  b.desk.close();
}, 15_000);

test("fault 5: a written answer that was marked before asks for the reason, also while others are still unmarked, and names the change", async () => {
  const b = await bench({ faces: [marksFace], kinds: [jobOf("marks")!] }), t = await b.tool(RIGEL, { student: RIGEL, day: TODAY, sitting: SITTINGS.rigel });
  await until(() => t.job.ready && t.job.answer !== undefined);
  expect(keyOf(t, `wa:${answerKey(SITTINGS.rigel, 3)}`)?.props["aria-label"]).toBe("Item 3, Wrong");
  written(t, SITTINGS.rigel, 3, "right");
  t.drawn().find((n) => n.props["data-field"] === "final_points")!.props.input!("90");
  await until(() => t.job.ready);
  expect(text(keyOf(t, "written:rest"))).toContain("All right");
  t.press("written:rest");
  await until(() => b.desk.why !== null);
  expect(b.desk.why).toMatchObject({ is: "correction", was: "Item 3 Wrong", now: "Item 3 Right" });
  expect(b.sent).toEqual([]);
  b.desk.because("typo");
  await until(() => went(b) === 1);
  expect(b.sent[0]).toMatchObject({ do: "mark_answers", correction: "typo", answers: expect.arrayContaining([{ attempt_item: answerKey(SITTINGS.rigel, 3), result: "right" }, { attempt_item: answerKey(SITTINGS.rigel, 7), result: "right" }]) });
  b.desk.close();
}, 15_000);

test("fault 7: every pupil's sheet that he lays down fast one after the other goes, once and in order", async () => {
  const { b, t } = await examOf();
  for (const [who, n] of [[MIRA, 1], [RIGEL, 2], [VEGA, 3]] as const) { examSheet(t, who, { wrong: [n] }); expect(t.press(`exam-next:${who}`)).toBe(""); }
  await until(() => went(b) === 3);
  expect(b.sent.map((p) => [(p as { student?: string }).student, (p as { wrong: { number: number }[] }).wrong.map((x) => x.number)])).toEqual([[MIRA, [1]], [RIGEL, [2]], [VEGA, [3]]]);
  await wait(120);
  expect(b.sent.length).toBe(3);
  b.desk.close();
}, 15_000);

test("fault 7: without the line the sheets of two pupils of one exam both lie in what the device keeps, and go in order when it is back", async () => {
  const { b, t } = await examOf();
  b.page.setLine({ away: true });
  await until(() => !b.desk.outbox.line);
  for (const [who, n] of [[MIRA, 1], [RIGEL, 2]] as const) { examSheet(t, who, { wrong: [n] }); expect(t.press(`exam-next:${who}`)).toBe(""); }
  await until(() => b.desk.outbox.waiting.length === 2);
  expect(b.sent).toEqual([]);
  b.page.setLine({ away: false });
  await until(() => went(b) === 2, "", 8000);
  expect(b.sent.map((p) => (p as { student?: string }).student)).toEqual([MIRA, RIGEL]);
  b.desk.close();
}, 15_000);

test("fault 7: a refused press leaves the marks on the sheet and says so on its edge", async () => {
  const { b, t } = await examOf();
  b.page.answer = (p) => ({ is: "refused", tap: p.tap, code: "conflict" });
  t.press(`n:${EXAM}|${MIRA}|2`);
  t.press(`exam-next:${MIRA}`);
  await until(() => { b.desk.flushMoments(); return t.says().includes("Not saved"); });
  t.press("marks:back");
  expect(pricked(t, MIRA, 2)).toBe("true");
  expect(t.off(`exam-next:${MIRA}`)).toBeUndefined();
  b.desk.close();
}, 15_000);

test("a sheet that another device marked meanwhile, and whose press was not taken, is never drawn as stored: its key leads to what stands there", async () => {
  const b = await serviceBench({ setup: (mem) => seedSheet(mem) }), t = await b.tool(VEGA, { student: VEGA, day: TODAY }), ID = "c-daily-1";
  await until(() => t.job.ready && t.job.answer !== undefined);
  const sheet = (): string => String(t.drawn().find((n) => n.props.key === `sheet:${ID}`)?.props.class), cell = (n: number): string => String(keyOf(t, `n:${ID}|${n}`)?.props.class);
  t.press(`top:${ID}`); t.press(`n:${ID}|2`);
  t.press(`keep:${ID}`); await until(() => b.desk.outbox.waiting.length === 1);
  // The phone marks number 3 before this press goes out.
  const his = b.desk.outbox.waiting[0] as Extract<Press, { do: "mark_paper" }>, res = b.svc.apply({ ...his, tap: "tap-of-the-phone", device: "phone", wrong: [{ number: 3, blank: false }] } as Press);
  expect(res.is).toBe("kept");
  await t.job.ask(); t.press(`top:${ID}`);
  // It rests here still: light, for nobody has kept it.
  expect([sheet().includes("is-stored"), cell(2).split(" ").includes("ink")]).toEqual([false, false]);
  went(b);
  await until(() => ["question", "refused"].includes(String(b.desk.said.get(his.tap)?.how)), "not taken");
  await t.job.ask(); t.press(`top:${ID}`);
  expect([sheet().includes("is-stored"), cell(2).split(" ").includes("ink")]).toEqual([false, false]);
  expect(mainKey(t)).toContain("Correct");
  expect(t.press(`correct:${ID}`)).toBe("");
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job !== t.job, "the paper as it stands");
  expect(b.desk.sheet).toMatchObject({ is: "job", job: { input: { paper: ID, student: VEGA } } });
  b.desk.close();
}, 15_000);

test("fault 8: the state in the foot says what is in his hand and what is stored", async () => {
  const { b, t } = await vegaDaily();
  const state = (): string => text(t.drawn().find((n) => String(n.props.class ?? "").split(" ").includes("state")));
  expect(state()).toContain("Press only the wrong numbers");
  t.press("n:c-daily-1|2");
  await until(() => t.job.ready);
  expect(state()).toContain("Wrong 2: not saved yet");
  t.press("keep:c-daily-1");
  t.press("top:c-daily-1");
  await until(() => went(b) === 1 && t.job.ready && t.job.held("paper:c-daily-1") === "");
  expect(state()).toContain("Saved: Wrong 2");
  b.desk.close();
}, 15_000);

// ---- R23: the points of a DailyTest on paper ------------------------------------------------------------------------
const field = (t: T) => t.drawn().find((n) => n.props["data-field"] === "paper_points:c-daily-1");
const mainKey = (t: T): string => text(t.drawn().find((n) => String(n.props.class ?? "").includes("marks-main")));
const again = async (b: Bench) => { b.desk.show(null); const t = await b.tool(VEGA, { student: VEGA, day: TODAY, paper: "c-daily-1" }); await until(() => t.job.ready && t.job.answer !== undefined); return t; };
const storedPoints = (b: Awaited<ReturnType<typeof serviceBench>>): string => (b.svc.mem.fn("sql_sittings_of_paper", { paper: "c-daily-1", student: VEGA })[0] as { points: string }).points;

test("R23 the share right stands on the pad and costs no press and no line; nobody sends it", async () => {
  const { b, t } = await vegaDaily();
  expect([field(t)?.props["placeholder"], field(t)?.props["value"], keyOf(t, "points:share")]).toEqual(["100", "", undefined]);
  t.press("n:c-daily-1|2");
  await until(() => t.job.ready);
  expect([field(t)?.props["placeholder"], mainKey(t)]).toEqual(["75", expect.stringContaining("Save 1 wrong")]);
  t.press("keep:c-daily-1");
  await until(() => went(b) === 1);
  expect(Object.hasOwn(b.sent[0]!, "final_points")).toBe(false);
  expect(storedPoints(b)).toBe("");
  b.desk.close();
}, 15_000);

test("R23 he types other points: they are told apart, go with the sheet, survive a changed mark with a word, and one press gives the share back", async () => {
  const { b, t } = await vegaDaily();
  t.press("n:c-daily-1|2");
  field(t)!.props.input!("85");
  await until(() => t.job.ready);
  expect(t.drawn().some((n) => text(n) === "Your own points")).toBe(true);
  expect(mainKey(t)).toContain("85 pts");
  // Taken back before anything is sent, and typed again.
  t.press("points:share");
  expect([field(t)?.props["value"], keyOf(t, "points:share")]).toEqual(["", undefined]);
  for (const [bad, said] of [["185", "Above 100"], ["8.", "0 or more"]] as const) { field(t)!.props.input!(bad); expect([mainKey(t), keyOf(t, "keep:c-daily-1")?.props["aria-disabled"]]).toEqual([expect.stringContaining(said), "true"]); }
  field(t)!.props.input!("85");
  await until(() => t.job.ready);
  t.press("keep:c-daily-1");
  await until(() => went(b) === 1);
  expect([b.sent[0], storedPoints(b)]).toEqual([expect.objectContaining({ do: "mark_paper", final_points: "85" }), "85"]);

  const t2 = await again(b);
  expect([field(t2)?.props["value"], field(t2)?.props["placeholder"]]).toEqual(["85", "75"]);
  t2.press("n:c-daily-1|3");
  await until(() => t2.job.ready);
  // His points stand, and he is told that they do, on the sheet and on the key.
  expect(t2.drawn().some((n) => text(n) === "Your 85 points stay")).toBe(true);
  expect(mainKey(t2)).toContain("85 pts");
  t2.press("keep:c-daily-1");
  await until(() => b.desk.why?.is === "correction");
  expect([b.desk.why!.was, b.desk.why!.now]).toEqual(["Wrong 2 · 85 pts", "Wrong 2, 3 · 85 pts"]);
  b.desk.because("typo");
  await until(() => went(b) === 2);
  expect([b.sent[1], storedPoints(b)]).toEqual([expect.objectContaining({ final_points: "85", correction: "typo" }), "85"]);

  const t3 = await again(b);
  t3.press("points:share");
  await until(() => t3.job.ready);
  t3.press("keep:c-daily-1");
  await until(() => b.desk.why?.is === "correction");
  expect([b.desk.why!.was, b.desk.why!.now]).toEqual(["Wrong 2, 3 · 85 pts", "Wrong 2, 3 · By the marks: 50 pts"]);
  b.desk.because("typo");
  await until(() => went(b) === 3);
  expect([b.sent[2], storedPoints(b)]).toEqual([expect.objectContaining({ final_points: "" }), ""]);
  b.desk.close();
}, 20_000);

test("R23 an exam, a clinic and a sheet of several papers have no field for points", async () => {
  const { b, t } = await examOf();
  expect(t.drawn().some((n) => String(n.props["data-field"] ?? "").startsWith("paper_points"))).toBe(false);
  b.desk.close();
  const s = await serviceBench({ setup: (mem) => seedSheet(mem) }), p = await s.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => p.job.ready && p.job.answer !== undefined);
  for (const n of p.drawn().filter((x) => String(x.props["data-press"] ?? "").startsWith("top:"))) {
    const id = String(n.props["data-press"]).slice(4);
    p.press("top:" + id);
    expect([id, p.drawn().some((x) => String(x.props["data-field"] ?? "").startsWith("paper_points"))]).toEqual([id, id === "c-daily-1"]);
  }
  s.desk.close();
}, 15_000);
