/**
 * Tests for `lesson_steps` (R77 to R80, R92 of jobs.md), Q77 to Q79 and order lesson-steps-2 (points 1-15).
 * Runs through the real contract job, the real `Jobs` service over the seeded invented class store,
 * and the real `bench()` screen harness; reads back kept state from the real store.
 */
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { PUPILS, STUCK, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { complete, NOTHING_READ } from "../../../contract/invented/play.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { paperKey, storeRef, stuckKey } from "../../../contract/keys.ts";
import { draftOf } from "../../../contract/job/drawn.ts";
import lessonSteps from "../../../contract/job/kinds/lesson-steps.ts";
import { isUnbuilt } from "../../../contract/job/unbuilt.ts";
import { jobAsk, type JobAnswer } from "../../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../../contract/messages/press.ts";
import { answerTo, fromPress, whatStandsThere } from "../../../contract/store/from-press.ts";
import type { MemoryStore } from "../../../contract/store/memory.ts";
import { Jobs, nobodyAnswers, type OpAnswers } from "../../../service/jobs.ts";
import type { Store } from "../../../service/store.ts";
import type { BoardRow } from "../../../contract/schema/functions.ts";
import type { Pupil } from "../../model.ts";
import { freshStore } from "../../invented/make.ts";
import face from "../../jobs/lesson-steps.ts";
import { withdrawal } from "../../jobs/model/lesson-steps.ts";
import { bench, text, until, wait } from "./open.ts";

const ALTAIR = PUPILS.altair.key;
const VEGA = PUPILS.vega.key;
const STORE_PRESSES = new Set<Press["do"]>(["keep_step", "note_stuck", "ask_stuck", "close_stuck", "take_test", "leave_out"]);

/** Wraps the real seeded MemoryStore as a service `Store`. */
function storeOf(mem: MemoryStore): Store {
  return {
    get: (t, k) => Promise.resolve(mem.get(t, k)),
    fn: (name, args) => Promise.resolve(mem.fn(name, args)),
    batch: () => { throw new Error("a view writes nothing"); },
    applied: () => Promise.resolve(false),
    lastSeq: () => Promise.resolve(0),
    was: () => Promise.resolve(null),
    any: () => Promise.resolve(false),
    naming: () => Promise.resolve([]),
  };
}

function makeJobs(
  mem: MemoryStore,
  ops: OpAnswers = nobodyAnswers,
  ready?: (kind: string, input: Record<string, unknown>) => void,
): { jobs: Jobs; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-lesson-steps-"));
  return {
    jobs: new Jobs({
      store: storeOf(mem),
      ops,
      dir,
      now: Date.now,
      ...(ready ? { ready: (k, i) => ready(k, i) } : {}),
    }),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function applyPress(mem: MemoryStore, raw: Record<string, unknown>, at = timeAt(1)) {
  const p = pressSchema.parse({ saw: {}, at, device: "pc", ...raw });
  const filled = complete({ by: "teacher", min: 1, why: "", gives: { is: "kept" }, press: p, sees: [] }, (id) => {
    const i = id.indexOf(":");
    return mem.get(id.slice(0, i), id.slice(i + 1))?.revision ?? "";
  });
  const made = fromPress(filled, {
    teacher: TEACHER,
    now: at,
    find: (t, k) => mem.get(t, k),
    ...NOTHING_READ,
    ask: (fn, args) => mem.fn(fn, args),
    ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
    draft: () => null,
  });
  if (!made.ok) return { ok: false as const, code: made.code };
  const ans = mem.batch(made.batch, at);
  return ans.ok ? { ok: true as const, ans } : { ok: false as const, code: ans.failed[0] ?? ans.code };
}

/** Presses `id`, and lets the moment of six seconds in which it can be taken back run out. */
const pressAndLet = (b: { desk: { flushMoments: () => void } }, t: { press: (id: string) => string }, id: string): string => { const why = t.press(id); b.desk.flushMoments(); return why; };
/** The words of the node with this key. */
const wordsAt = (t: { drawn: () => { props: Record<string, unknown> }[] }, key: string): string => text(t.drawn().find((n) => n.props["key"] === key)).replace(/\s+/g, " ");
const hasPress = (t: { drawn: () => { props: Record<string, unknown> }[] }, id: string): boolean => t.drawn().some((n) => n.props["data-press"] === id);

/** A real `bench()` whose `job()` calls go through `Jobs` and whose lesson-steps presses go through the real `MemoryStore`. */
async function realBench(mem: MemoryStore, ops: OpAnswers = nobodyAnswers, size: "pc" | "phone" = "pc") {
  let seq = 1;
  const b = await bench({ faces: [face], kinds: [lessonSteps], size });
  const { jobs, cleanup } = makeJobs(mem, ops, (kind, input) => {
    b.desk.hear({ is: "job", seq: ++seq, kind: kind as "lesson_steps", input });
  });
  b.page.job = async (kind, ask) => {
    const ans = await jobs.view(kind, jobAsk.parse(ask ?? { input: {}, edits: {}, size }));
    if (!ans) throw new Error(`no job ${kind}`);
    return { view: ans.view, example: false, answer: ans };
  };
  const origAnswer = b.page.answer.bind(b.page);
  b.page.answer = (p: Press) => {
    if (STORE_PRESSES.has(p.do)) {
      b.sent.push(pressSchema.parse(p));
      const ctx = {
        teacher: TEACHER,
        now: p.at,
        find: (t: string, k: string) => mem.get(t, k),
        ...NOTHING_READ,
        ask: (fn: string, args: Readonly<Record<string, unknown>>) => mem.fn(fn, args),
        ruleOf: (k: string) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
        draft: () => null,
      };
      const made = fromPress(p, ctx);
      if (!made.ok) return { is: "refused", tap: p.tap, code: made.code };
      const res = mem.batch(made.batch, p.at);
      const a = answerTo(p.tap, res, ++seq);
      return a.is === "question" ? answerTo(p.tap, res, seq, whatStandsThere(p, ctx, null)) : a;
    }
    return origAnswer(p);
  };
  return { ...b, jobs, cleanup };
}

function paperSetOps(papers: Record<string, { title: string; subTitle?: string; set: { paperNo: string; paperCode?: string; items: number }[]; notFound?: string[] }>): OpAnswers {
  return {
    others: () => Promise.resolve({}),
    ask: (c) => {
      if (c.op === "paper.set") {
        const key = String(c.input["paper"] ?? "");
        const hit = papers[key];
        if (!hit) return Promise.resolve({ is: "refused", code: "paper_missing" });
        return Promise.resolve({ is: "ok", data: { paperNo: key, kind: "server_dt_zt", subTitle: "", notFound: [], ...hit } });
      }
      return Promise.resolve(null);
    },
  };
}

test("lesson_steps is built and no longer a stub", () => {
  expect(isUnbuilt(lessonSteps)).toBe(false);
  expect(lessonSteps.id).toBe("lesson_steps");
  expect(lessonSteps.effects).toEqual([]);
});

test("Q77 glance shows chapter small units with today first, unknown steps as open, page 0 as unknown, and due stuck concepts on top", async () => {
  const mem = freshStore();
  mem.batch({
    request_id: "seed-trap-1",
    actions: [{
      request_id: "1",
      action_type: "record_unit",
      parameters: {
        this: storeRef("book_unit", "ZZ01|12"),
        edition: storeRef("book_edition", "ZZ01"),
        parent: storeRef("book_unit", "ZZ01|10"),
        level: "small",
        title: "Common divisors",
        printed_no: "2",
        position: 5,
        page: 0,
        paper_no: "999888777",
      },
    }],
  }, timeAt(0));

  const { jobs, cleanup } = makeJobs(mem);
  try {
    const ans = (await jobs.view("lesson_steps", jobAsk.parse({ input: { student: ALTAIR, day: TODAY }, edits: {} }))) as JobAnswer;
    expect(ans.code).toBeUndefined();
    const content = ans.content as {
      units: { key: string; title: string; when?: string; page: number | null; preview: string; blank_test: string; basic: { state: string; number: string }; advanced: { state: string; number: string } }[];
      stuck_due: { key: string; concept: string; level: string; unit: string; unit_title: string }[];
      next_lesson: string;
    };

    // Point 15: today's unit (Common divisors, ZZ01|12) is FIRST, behind (Prime factors, ZZ01|11) comes after.
    expect(content.units.map((u) => u.title)).toEqual(["Common divisors", "Prime factors"]);
    expect(content.units.map((u) => u.when)).toEqual(["today", "behind"]);
    for (const u of content.units) {
      expect(u.preview).toBe("open");
      expect(u.blank_test).toBe("open");
    }
    const commonDiv = content.units.find((u) => u.key === "ZZ01|12")!;
    expect(commonDiv.page).toBeNull();
    expect(commonDiv.basic.number).toBe("");
    expect(commonDiv.advanced.number).toBe("");
    expect(commonDiv.basic.state).toBe("needs_number");
    expect(commonDiv.advanced.state).toBe("needs_number");

    expect(content.stuck_due).toHaveLength(1);
    expect(content.stuck_due[0]).toMatchObject({
      key: STUCK,
      concept: "Why both sides may be divided by the same number",
      level: "spoken_only",
      unit: "ZZ01|21",
      unit_title: "Linear equations",
    });

    const allBlocks = ans.view.pages.flatMap((p) => p.blocks);
    expect(allBlocks[0]?.word).toBe("lesson_steps.due_stuck");
    const flat = JSON.stringify(allBlocks);
    expect(flat).not.toContain("999888777");
    expect(flat).not.toContain("spoken_only");
    expect(flat).not.toContain("ZZ01|");
    expect(flat).not.toContain("p.0");
    expect(content.next_lesson).toBe("2027-01-18");
  } finally {
    cleanup();
  }
});

test("Point 15: today's unit lies open with its four steps; the stair stands in the order of the book, and a press opens another unit", async () => {
  const mem = freshStore();
  const added = mem.batch({
    request_id: "seed-p15",
    actions: [
      { request_id: "1", action_type: "record_unit", parameters: { this: storeRef("book_unit", "ZZ01|13"), edition: storeRef("book_edition", "ZZ01"), parent: storeRef("book_unit", "ZZ01|10"), level: "small", title: "Multiples", printed_no: "3", position: 6 } },
      { request_id: "2", action_type: "record_unit", parameters: { this: storeRef("book_unit", "ZZ01|14"), edition: storeRef("book_edition", "ZZ01"), parent: storeRef("book_unit", "ZZ01|10"), level: "small", title: "Word problems", printed_no: "4", position: 7 } },
    ],
  }, timeAt(0));
  expect(added.ok).toBe(true);
  const rev = mem.get("student_book", `${VEGA}|ZZ01`)?.revision ?? "";
  const moved = applyPress(mem, {
    do: "choose_next",
    tap: "tap-p15-next",
    saw: { [`student_book:${VEGA}|ZZ01`]: rev },
    student_book: `${VEGA}|ZZ01`,
    unit: "ZZ01|13",
    for_on: TODAY,
    decided: { proposal_by: "nobody", seen: [], options: ["Multiples"], blind: false, on_paper_first: false, expected: "Multiples next", check_on: "2027-01-18" },
  });
  expect(moved.ok).toBe(true);

  const b = await realBench(mem);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    const content = t.job.answer?.content as { units: { key: string; title: string; when?: string }[] };
    expect(content.units.map((u) => u.key)).toEqual(["ZZ01|13", "ZZ01|11", "ZZ01|12", "ZZ01|14"]);
    expect(content.units.map((u) => u.when)).toEqual(["today", "behind", "behind", "ahead"]);
    const steps = t.drawn().filter((n) => String(n.props["data-press"]).startsWith("stair:"));
    expect(steps.map((n) => n.props["data-press"])).toEqual(["stair:ZZ01|11", "stair:ZZ01|12", "stair:ZZ01|13", "stair:ZZ01|14"]);
    expect(steps.map((n) => n.props["aria-pressed"])).toEqual(["false", "false", "true", "false"]);
    expect(String(steps[2]!.props["aria-label"])).toContain("Today");
    expect(wordsAt(t, "unit:ZZ01|13")).toContain("Multiples");
    for (const id of ["step:ZZ01|13:preview:done", "step:ZZ01|13:blank_test:done", "number:ZZ01|13:basic", "number:ZZ01|13:advanced", "stuck:new"]) expect(hasPress(t, id)).toBe(true);
    expect(t.press("stair:ZZ01|14")).toBe("");
    expect(wordsAt(t, "unit:ZZ01|14")).toContain("Word problems");
    expect(hasPress(t, "step:ZZ01|14:preview:done")).toBe(true);
  } finally {
    b.cleanup();
  }
});

test("Point 1 (R92): step and stuck keys are off with held word while in flight; job.give '' records nothing and clears nothing", async () => {
  const mem = freshStore();
  const b = await realBench(mem);
  try {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const realPress = b.page.press.bind(b.page);
    b.page.press = async (p) => {
      if (p.do === "keep_step" || p.do === "ask_stuck" || p.do === "close_stuck") await gate;
      return realPress(p);
    };

    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    // Press preview done — clock stands still! Under R92, keep_step is not a judgement/approval:
    // it does not block its own keys, while approvals on the same step object wait until kept and read.
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await wait(10);
    expect(t.job.held(`step:${ALTAIR}|ZZ01|12|preview`)).toBe("");
    expect(t.job.heldForApproval(`step:${ALTAIR}|ZZ01|12|preview`)).toBe("being_kept");
    expect(t.off("step:ZZ01|12:preview:done")).toBeUndefined();
    // What he pressed is seen at once on the plate itself, and that nobody has stored it yet.
    expect(wordsAt(t, "step:ZZ01|12:preview")).toContain("Seen");
    expect(wordsAt(t, "step:ZZ01|12:preview")).toContain("being saved");
    // Different step (blank_test) stays enabled!
    expect(t.off("step:ZZ01|12:blank_test:done")).toBeUndefined();

    // Stuck concept: a reason typed before, then ask_stuck while held.
    t.job.typed.set(`stuck_reason:${STUCK}`, "Keep this reason");
    expect(pressAndLet(b, t, `stuck:ask:${STUCK}:partly`)).toBe("");
    await wait(10);
    // No key of this stuck concept takes a press while it is on its way!
    expect(t.off(`stuck:wrote:${STUCK}`)).toBeDefined();
    expect(t.off(`stuck:ask:${STUCK}:nothing`)).toBeDefined();
    expect(t.off(`stuck:ask:${STUCK}:partly`)).toBeDefined();
    expect(t.off(`stuck:ask:${STUCK}:spoken_only`)).toBeDefined();
    expect(t.off(`stuck:close:${STUCK}`)).toBeDefined();
    expect(t.off(`stuck:confirm_close:${STUCK}`)).toBeDefined();
    // Reason typed was NOT deleted by blocked press!
    expect(t.job.typed.get(`stuck_reason:${STUCK}`)).toBe("Keep this reason");

    release();
    await until(() => t.job.held(`stuck_point:${STUCK}`) === "" && t.job.held(`step:${ALTAIR}|ZZ01|12|preview`) === "", "holds released");
    const steps = mem.fn("sql_steps", { student: ALTAIR, edition: "ZZ01" }) as { unit: string; step: string; done: number }[];
    expect(steps.find((s) => s.unit === "ZZ01|12" && s.step === "preview")?.done).toBe(1);
    const stuck = mem.fn("sql_stuck_points", { student: ALTAIR }) as { key: string; level: string }[];
    expect(stuck.find((s) => s.key === STUCK)?.level).toBe("partly");
  } finally {
    b.cleanup();
  }
});

test("Point 2: Wrote it, once kept, can be opened again via Still stuck where it stood, creating a new open note_stuck; store refuses closing a closed one", async () => {
  const mem = freshStore();
  const b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    // Close Altair's stuck concept with "Wrote it" — goes to real store!
    expect(pressAndLet(b, t, `stuck:wrote:${STUCK}`)).toBe("");
    await until(() => b.sent.length === 1 && t.job.held(`stuck_point:${STUCK}`) === "" && t.job.ready, "closed and re-read", 10000);

    const afterClose = mem.fn("sql_stuck_points", { student: ALTAIR }) as { key: string; open: number; ended_how: string; ended_on: string; concept: string; unit: string; level: string }[];
    const closedRow = afterClose.find((s) => s.key === STUCK)!;
    expect(closedRow.open).toBe(0);
    expect(closedRow.ended_how).toBe("wrote_it");
    expect(closedRow.ended_on).toBe(TODAY);

    // Real store refuses close_stuck on an already-closed stuck point!
    expect(applyPress(mem, { do: "close_stuck", tap: "tap-close-again", stuck_point: STUCK, end: "wrote_it", on: TODAY })).toEqual({ ok: false, code: "not_open" });

    // It stays in its place, says how it ended, and has the "Still stuck" key!
    expect(wordsAt(t, `stuck:${STUCK}`)).toContain("Wrote it");
    expect(t.says()).toContain("Why both sides may be divided by the same number");
    expect(t.off(`stuck:reopen:${STUCK}`)).toBeUndefined();
    expect(text(t.drawn().find((n) => n.props["data-press"] === `stuck:reopen:${STUCK}`))).toContain("Still stuck");

    // Press "Still stuck" -> creates a NEW note_stuck with same text, unit, level!
    expect(t.press(`stuck:reopen:${STUCK}`)).toBe("");
    await until(() => b.sent.length === 2 && t.job.ready, "reopened", 10000);
    expect(b.sent[1]).toMatchObject({
      do: "note_stuck",
      student: ALTAIR,
      concept: closedRow.concept,
      unit: closedRow.unit,
      level: closedRow.level,
      on: TODAY,
    });
    const afterReopen = mem.fn("sql_stuck_points", { student: ALTAIR }) as { key: string; open: number; concept: string; unit: string; level: string }[];
    const reopened = afterReopen.find((s) => s.open === 1 && s.concept === closedRow.concept)!;
    expect(reopened).toBeDefined();
    expect(reopened.key).not.toBe(STUCK);
    expect(reopened.unit).toBe(closedRow.unit);
    expect(reopened.level).toBe(closedRow.level);
  } finally {
    b.cleanup();
  }
});

test("Point 3: Both is on only when both missing papers have a read number; presses go sequentially; refusal of first stops second", async () => {
  const mem = freshStore();
  const ops = paperSetOps({
    "881234": { title: "Divisors Basic", set: [{ paperNo: "881234", paperCode: "S1", items: 10 }, { paperNo: "881235", paperCode: "S2", items: 12 }] },
  });
  const b = await realBench(mem, ops);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(t.press("number:ZZ01|12:basic")).toBe("");
    // Type basic and check via paper.set (which also reads 881235 nearby).
    t.job.typed.set("paper:ZZ01|12:basic", "881234");
    b.desk.touch();
    // Only basic typed, advanced missing -> Both is OFF, Basic is OFF until read.
    expect(t.off("daily:ZZ01|12:both")).toBeDefined();
    expect(t.press("find_twin:ZZ01|12:basic")).toBe("");
    await until(() => t.job.ready && t.says().includes("Divisors Basic"), "paper.set read");
    // Now basic is read, advanced is still empty -> Basic is ON, Both is OFF!
    expect(t.off("daily:ZZ01|12:basic")).toBeUndefined();
    expect(t.off("daily:ZZ01|12:both")).toBeDefined();

    // Type advanced 881235 (already in paper.set result!) -> Both is ON!
    t.job.typed.set("paper:ZZ01|12:advanced", "881235");
    b.desk.touch();
    expect(t.off("daily:ZZ01|12:both")).toBeUndefined();

    // Back at the step the coupling takes both with one press.
    expect(t.press("numbers:close")).toBe("");
    expect(t.off("daily:ZZ01|12:both")).toBeUndefined();

    // Hold first press answer to prove second does NOT go out until kept of first!
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => { releaseFirst = r; });
    const started: Press[] = [];
    const origPress = b.page.press.bind(b.page);
    b.page.press = async (p) => {
      if (p.do === "take_test") started.push(p);
      if (p.do === "take_test" && p.level === "basic") await gate;
      return origPress(p);
    };
    expect(t.press("daily:ZZ01|12:both")).toBe("");
    await wait(20);
    expect(started).toHaveLength(1);
    expect((started[0] as Extract<Press, { do: "take_test" }>).level).toBe("basic");
    expect(b.sent).toHaveLength(0);

    releaseFirst();
    await until(() => b.sent.length === 2, "second sent after kept of first", 10000);
    expect((b.sent[1] as Extract<Press, { do: "take_test" }>).level).toBe("advanced");
    const dts = mem.fn("sql_daily_tests", { student: VEGA, edition: "ZZ01" }) as { what: string; unit: string; level: string; number: string }[];
    expect(dts.filter((r) => r.what === "paper" && r.unit === "ZZ01|12").map((r) => [r.level, r.number]).sort()).toEqual([
      ["advanced", "881235"],
      ["basic", "881234"],
    ]);
  } finally {
    b.cleanup();
  }
});

test("Point 3: refusal of first press in Both stops second and says so", async () => {
  const mem = freshStore();
  mem.batch({
    request_id: "seed-dt-p3-ref",
    actions: [{ request_id: "1", action_type: "note_daily_papers", parameters: { this: storeRef("book_unit", "ZZ01|12"), daily_basic: "950000000401", daily_advanced: "950000000402" } }],
  }, timeAt(0));
  const b = await realBench(mem);
  try {
    const origAnswer = b.page.answer.bind(b.page);
    b.page.answer = (p: Press) => {
      if (p.do === "take_test" && p.level === "basic") {
        b.sent.push(pressSchema.parse(p));
        return { is: "refused", tap: p.tap, code: "paper_missing" };
      }
      return origAnswer(p);
    };
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(t.press("daily:ZZ01|12:both")).toBe("");
    await until(() => b.sent.length === 1 && t.says().toLowerCase().includes("advanced was not sent"), "first refused stopped second", 10000);
    await wait(30);
    expect(b.sent).toHaveLength(1);
    expect(mem.fn("sql_daily_tests", { student: VEGA, edition: "ZZ01" })).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ what: "paper", unit: "ZZ01|12" })]),
    );
  } finally {
    b.cleanup();
  }
});

test("Point 4 & 6: typed number needs Check nearby papers (paper.set), shows title/items beside key; no line allows register after second press repeating number; Another number always shown when stored", async () => {
  const mem = freshStore();
  mem.batch({
    request_id: "seed-dt-p4",
    actions: [{ request_id: "1", action_type: "note_daily_papers", parameters: { this: storeRef("book_unit", "ZZ01|11"), daily_basic: "950000000501" } }],
  }, timeAt(0));
  let setCalls = 0;
  const ops: OpAnswers = {
    others: () => Promise.resolve({}),
    ask: (c) => {
      if (c.op === "paper.set") {
        setCalls++;
        const key = String(c.input["paper"] ?? "");
        if (key === "881234") {
          return Promise.resolve({ is: "ok", data: { paperNo: "881234", kind: "server_dt_zt", title: "Synthetic DT Title", subTitle: "1-2 Common", set: [{ paperNo: "881234", paperCode: "S1", items: 10 }], notFound: [] } });
        }
        if (key === "777009") {
          return Promise.resolve({ is: "refused", code: "paper_missing" });
        }
        // Without `away: true` so gather hands { refused: "academy_transport_failed" } directly to lesson_steps
        // without triggering the pre-existing retry loop in service/jobs.ts:160-175.
        return Promise.resolve({ is: "refused", code: "academy_transport_failed" });
      }
      return Promise.resolve(null);
    },
  };
  const b = await realBench(mem, ops);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    // Stored number on ZZ01|11 basic still offers "Another number"!
    expect(t.press("stair:ZZ01|11")).toBe("");
    expect(t.press("numbers:ZZ01|11")).toBe("");
    expect(t.drawn().find((n) => n.props["data-press"] === "another:ZZ01|11:basic")).toBeDefined();

    expect(t.press("numbers:close")).toBe("");
    expect(t.press("stair:ZZ01|12")).toBe("");
    expect(t.press("number:ZZ01|12:basic")).toBe("");

    // Point 6: typing a number in empty ZZ01|12 basic draws "Check nearby papers" button!
    t.job.typed.set("paper:ZZ01|12:basic", "881234");
    b.desk.touch();
    expect(t.off("find_twin:ZZ01|12:basic")).toBeUndefined();
    // Register is OFF before reading!
    expect(t.off("daily:ZZ01|12:basic")).toBeDefined();
    expect(t.press("find_twin:ZZ01|12:basic")).toBe("");
    await until(() => setCalls === 1 && t.job.ready, "paper.set finished", 10000);
    // Title and item count stand beside the Register key!
    const slotNode = t.drawn().find((n) => n.props["key"] === "slot:ZZ01|12:basic");
    expect(text(slotNode)).toContain("Synthetic DT Title");
    expect(text(slotNode)).toContain("10 items");
    expect(t.off("daily:ZZ01|12:basic")).toBeUndefined();

    // When LMS answers paper_missing (line IS up), Register MUST stay OFF (no 2-press bypass)!
    t.job.typed.set("paper:ZZ01|12:advanced", "777009");
    b.desk.touch();
    expect(t.press("find_twin:ZZ01|12:advanced")).toBe("");
    await until(() => setCalls === 2 && t.job.ready, "paper.set paper_missing", 10000);
    expect(t.off("daily:ZZ01|12:advanced")).toBeDefined();
    expect(t.press("daily:ZZ01|12:advanced")).not.toBe("");
    expect(b.sent).toHaveLength(0);

    // When paper.set cannot reach LMS (no line to LMS), typed number needs TWO presses repeating the number!
    t.job.typed.set("paper:ZZ01|12:advanced", "777001");
    b.desk.touch();
    expect(t.press("find_twin:ZZ01|12:advanced")).toBe("");
    await until(() => setCalls === 3 && t.job.ready, "paper.set failed", 10000);
    // First press arms confirmation repeating 777001 — sends NOTHING!
    expect(t.press("daily:ZZ01|12:advanced")).toBe("");
    expect(b.sent).toHaveLength(0);
    expect(t.says()).toContain("777001");
    // Second press repeating 777001 sends take_test!
    expect(t.press("daily:ZZ01|12:advanced")).toBe("");
    await until(() => b.sent.length === 1, "take_test sent on second press", 10000);
    expect(b.sent[0]).toMatchObject({ do: "take_test", level: "advanced", number: "777001" });

    // Also when the transport itself returns no content + academy_transport_failed on lookup,
    // the drawer must NOT go blank: it clears the lookup once and allows 2-press confirmation.
    const realJob = b.page.job.bind(b.page);
    b.page.job = async (kind, ask) => {
      const lookup = (ask?.edits as { lookup?: { by?: string; paper?: string } } | undefined)?.lookup;
      if (lookup?.by === "set" && lookup.paper === "777002") {
        return {
          view: { title: "lesson_steps", pages: [{ blocks: [] }], presses: [] },
          example: false,
          answer: { job: "lesson_steps", view: { title: "lesson_steps", pages: [{ blocks: [] }], presses: [] }, digest: "", base: "", content: {}, recipient: "", code: "academy_transport_failed" },
        };
      }
      return realJob(kind, ask);
    };
    t.job.typed.set("paper:ZZ01|12:basic", "777002");
    b.desk.touch();
    expect(t.press("find_twin:ZZ01|12:basic")).toBe("");
    await until(() => { t.drawn(); return !t.job.edits["lookup"] && t.job.ready; }, "empty transport failure cleared", 10000);
    expect(t.drawn().find((n) => n.props["key"] === "slot:ZZ01|12:basic")).toBeDefined();
    expect(t.off("daily:ZZ01|12:basic")).toBeUndefined();
    expect(t.press("daily:ZZ01|12:basic")).toBe("");
    expect(t.says()).toContain("777002");
    expect(b.sent).toHaveLength(1);
    expect(t.press("daily:ZZ01|12:basic")).toBe("");
    await until(() => b.sent.length === 2, "take_test sent after empty transport failure", 10000);
    expect(b.sent[1]).toMatchObject({ do: "take_test", level: "basic", number: "777002" });
  } finally {
    b.cleanup();
  }
});

test("Point 5: offline or refused note_stuck and close_stuck stand in drawer with state and text; form emptied only by kept or waiting", async () => {
  const mem = freshStore();
  const b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    // 1. Offline note_stuck: stands as not sent, with his text; form emptied!
    b.page.setLine({ away: true });
    b.desk.outbox.line = false;
    expect(t.press("stuck:new")).toBe("");
    t.job.typed.set("stuck_concept", "Offline stuck idea");
    expect(t.press("stuck:level:nothing")).toBe("");
    await wait(15);
    expect(t.says()).toContain("Not sent yet");
    expect(t.says()).toContain("Offline stuck idea");
    expect(t.job.typed.get("stuck_concept") ?? "").toBe("");

    // 2. Refused note_stuck: stands with reason and his text; form NOT emptied!
    b.page.setLine({ away: false });
    b.desk.outbox.line = true;
    const origAnswer = b.page.answer.bind(b.page);
    let refuseStuck = true;
    b.page.answer = (p: Press) => {
      if (refuseStuck && (p.do === "note_stuck" || p.do === "close_stuck")) {
        return { is: "refused", tap: p.tap, code: "any_other" };
      }
      return origAnswer(p);
    };
    expect(t.press("stuck:new")).toBe("");
    t.job.typed.set("stuck_concept", "Refused stuck idea");
    expect(t.press("stuck:level:partly")).toBe("");
    await until(() => t.says().includes("Not saved") && t.job.typed.get("stuck_concept") === "Refused stuck idea", "refused note_stuck shown", 10000);
    expect(t.says()).toContain("Refused stuck idea");
    expect(t.job.typed.get("stuck_concept")).toBe("Refused stuck idea");

    expect(t.press("stuck:cancel_new")).toBe("");

    // 3. Refused close_stuck: stands with reason and his close reason text; form NOT emptied!
    expect(t.press(`stuck:close:${STUCK}`)).toBe("");
    t.job.typed.set(`stuck_reason:${STUCK}`, "Refused close reason");
    expect(pressAndLet(b, t, `stuck:confirm_close:${STUCK}`)).toBe("");
    await until(() => t.job.typed.get(`stuck_reason:${STUCK}`) === "Refused close reason" && t.says().includes("Refused close reason"), "refused close_stuck kept");
    refuseStuck = false;
  } finally {
    b.cleanup();
  }
});

test("Point 7: stuck ask_unit includes every small unit from present on, never chapters, and narrows by typing", async () => {
  const mem = freshStore();
  // Add a middle unit and 8 more small units after ZZ01|12 so there are > 4 small units from present on.
  const actions = [
    { request_id: "m1", action_type: "record_unit", parameters: { this: storeRef("book_unit", "ZZ01|M1"), edition: storeRef("book_edition", "ZZ01"), parent: storeRef("book_unit", "ZZ01|20"), level: "middle", title: "Middle Chapter", printed_no: "M1", position: 15 } },
    ...Array.from({ length: 8 }, (_, idx) => ({
      request_id: `s${idx}`,
      action_type: "record_unit",
      parameters: {
        this: storeRef("book_unit", `ZZ01|3${idx}`),
        edition: storeRef("book_edition", "ZZ01"),
        parent: storeRef("book_unit", "ZZ01|20"),
        level: "small",
        title: `Future topic ${idx + 1}`,
        printed_no: `${idx + 2}`,
        position: 20 + idx,
      },
    })),
  ];
  mem.batch({ request_id: "seed-p7", actions }, timeAt(0));

  const b = await realBench(mem);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    const allUnits = (t.job.answer?.content as { all_units: { key: string; title: string }[] }).all_units;
    // Never includes large/middle chapters or earlier small unit ZZ01|11!
    expect(allUnits.map((u) => u.key)).not.toContain("ZZ01|10");
    expect(allUnits.map((u) => u.key)).not.toContain("ZZ01|20");
    expect(allUnits.map((u) => u.key)).not.toContain("ZZ01|M1");
    expect(allUnits.map((u) => u.key)).not.toContain("ZZ01|11");
    // Includes ALL 10 small units from present (ZZ01|12) on!
    expect(allUnits.map((u) => u.key)).toContain("ZZ01|12");
    expect(allUnits.map((u) => u.key)).toContain("ZZ01|37");
    expect(allUnits).toHaveLength(10);

    expect(t.press("stuck:new")).toBe("");
    // Narrow by typing "Future topic 8" — finds ZZ01|37 without a wall of keys!
    expect(t.drawn().find((n) => n.props["data-field"] === "stuck_ask_unit_filter")).toBeDefined();
    t.job.typed.set("stuck_ask_unit_filter", "Future topic 8");
    b.desk.touch();
    expect(t.press("stuck:ask_unit:ZZ01|37")).toBe("");
    expect(t.job.typed.get("stuck_ask_unit")).toBe("ZZ01|37");
  } finally {
    b.cleanup();
  }
});

test("Point 8: after a new draft the draft speaks; saw is always k.revision, never desk.revisionOf", async () => {
  const mem = freshStore();
  const b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    const draftStuck = (t.job.answer?.content as { stuck_due: { key: string; revision: string }[] }).stuck_due[0]!;
    // Simulate a newer board event moving revisionOf ahead of the draft he saw!
    b.desk.sawNow([{ object: `stuck_point:${STUCK}`, revision: "newer-page-rev-999" }]);
    expect(b.desk.revisionOf(`stuck_point:${STUCK}`)).toBe("newer-page-rev-999");

    // Pressing ask_stuck MUST send draftStuck.revision (k.revision), NOT "newer-page-rev-999"!
    expect(pressAndLet(b, t, `stuck:ask:${STUCK}:partly`)).toBe("");
    await until(() => b.sent.length === 1 && t.job.ready, "ask_stuck sent", 10000);
    expect(b.sent[0]!.saw[`stuck_point:${STUCK}`]).toBe(draftStuck.revision);
    expect(b.sent[0]!.saw[`stuck_point:${STUCK}`]).not.toBe("newer-page-rev-999");

    // Preview done kept on draft D1, then a NEW draft D2 arrives saying preview is open -> D2 speaks!
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await until(() => b.sent.length === 2 && t.job.held(`step:${ALTAIR}|ZZ01|12|preview`) === "", "step kept", 10000);
    const fakeNewShown = structuredClone(t.job.shown!);
    const pvUnit = (fakeNewShown.answer!.content as { units: { key: string; preview: string }[] }).units.find((u) => u.key === "ZZ01|12")!;
    pvUnit.preview = "open";
    t.job.shown = fakeNewShown;
    const stepRow = t.drawn().find((n) => n.props["key"] === "step:ZZ01|12:preview");
    expect(text(stepRow)).toContain("Left");
    expect(text(stepRow)).not.toContain("Seen");
  } finally {
    b.cleanup();
  }
});

test("Point 9: an unmarked test says it is to be marked; a paper only chosen says Chosen, never printed", async () => {
  const mem = freshStore();
  mem.batch({
    request_id: "seed-p9",
    actions: [
      { request_id: "0", action_type: "note_daily_papers", parameters: { this: storeRef("book_unit", "ZZ01|11"), daily_basic: "950000000601" } },
      { request_id: "1", action_type: "record_sitting", parameters: { this: storeRef("sitting", "lms:950000000901"), student: storeRef("student", VEGA), label: "Prime factors DT", kind: "daily_test", source: "lms", section: storeRef("book_unit", "ZZ01|11"), lms_paper_no: "950000000601", date_state: "known", taken_on: TODAY, read_at: timeAt(0), try_state: "first", items_total: 10, items_wrong: 0, grading: "ungraded" } },
      { request_id: "2", action_type: "register_paper", parameters: { this: storeRef("paper", "p-unprinted-1"), title: "Common divisors DailyTest 기본", student: storeRef("student", VEGA), section: storeRef("book_unit", "ZZ01|12"), level: "basic", lms_paper_no: "950000000602", made_on: TODAY, teacher: storeRef("teacher", TEACHER), device: "pc", tapped_at: timeAt(0) } },
    ],
  }, timeAt(0));
  const b = await realBench(mem);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(wordsAt(t, "daily:ZZ01|12:basic")).toContain("Chosen");
    expect(wordsAt(t, "daily:ZZ01|12:basic")).not.toContain("Printed");
    expect(t.press("stair:ZZ01|11")).toBe("");
    expect(wordsAt(t, "daily:ZZ01|11:basic")).toContain("To be marked");
    expect(wordsAt(t, "daily:ZZ01|11:basic")).not.toMatch(/Marked|Chosen|Printed/);
  } finally {
    b.cleanup();
  }
});

test("Point 10 & 13: unit Print prints only its own papers; nothing offers to print the paper of another unit", async () => {
  const mem = freshStore();
  mem.batch({
    request_id: "seed-p10-p13",
    actions: [
      // Older unprinted paper on ZZ01|11 (another unit!)
      { request_id: "1", action_type: "register_paper", parameters: { this: storeRef("paper", "p-older-11"), title: "Prime factors DailyTest 기본", student: storeRef("student", VEGA), section: storeRef("book_unit", "ZZ01|11"), level: "basic", lms_paper_no: "950000000701", made_on: "2027-01-04", teacher: storeRef("teacher", TEACHER), device: "pc", tapped_at: timeAt(0) } },
      // Stored number on ZZ01|12 basic
      { request_id: "2", action_type: "note_daily_papers", parameters: { this: storeRef("book_unit", "ZZ01|12"), daily_basic: "950000000702" } },
    ],
  }, timeAt(0));
  const b = await realBench(mem);
  try {
    const openedPrints: unknown[] = [];
    const origOpen = b.desk.openJob.bind(b.desk);
    b.desk.openJob = (kind, subject, input) => {
      if (kind === "print") { openedPrints.push(input); return Promise.resolve(null); }
      return origOpen(kind, subject, input);
    };

    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    // The older paper belongs only at ZZ01|11: neither the foot nor today's unit offers it.
    expect(face.next?.(t.job) ?? null).toBeNull();
    expect(t.drawn().filter((n) => String(n.props["data-press"]).startsWith("print:"))).toEqual([]);

    // Register ZZ01|12 basic in this drawer!
    expect(t.press("daily:ZZ01|12:basic")).toBe("");
    await until(() => b.sent.length === 1 && t.job.ready, "registered basic", 10000);
    const newPaper = paperKey(b.sent[0]!.tap);

    // The key between the plates names what it prints, and nothing else in the drawer speaks of printing.
    expect(face.next?.(t.job) ?? null).toBeNull();
    expect(wordsAt(t, "print:ZZ01|12")).toContain("Print Basic");
    // Unit print on ZZ01|12 prints ONLY ZZ01|12's paper!
    expect(t.press("print:ZZ01|12")).toBe("");
    expect(openedPrints[0]).toMatchObject({ papers: [newPaper] });
    // Unit print on ZZ01|11 prints ONLY ZZ01|11's paper!
    expect(t.press("stair:ZZ01|11")).toBe("");
    expect(wordsAt(t, "daily:ZZ01|11:basic")).toContain("Chosen");
    expect(t.press("print:ZZ01|11")).toBe("");
    expect(openedPrints[1]).toMatchObject({ papers: ["p-older-11"] });
  } finally {
    b.cleanup();
  }
});

test("Point 11: when no lesson days are known, says day not known with no invented tomorrow; he picks it", async () => {
  const mem = freshStore();
  // End Vega's enrollment so sql_days_ahead returns [].
  mem.batch({
    request_id: "seed-p11",
    actions: [{ request_id: "1", action_type: "end_enrollment", parameters: { this: storeRef("enrollment", `${VEGA}|${TEACHER}|2026-09-07`), until_on: "2027-01-10" } }],
  }, timeAt(0));
  const b = await realBench(mem);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    const content = t.job.answer?.content as { next_lesson: string };
    expect(content.next_lesson).toBe("");
    expect(t.says()).not.toContain("2027-01-12");

    expect(t.press("stuck:new")).toBe("");
    expect(t.says()).toContain("day not known");
    t.job.typed.set("stuck_concept", "Needs explicit ask day");
    b.desk.touch();
    // Level keys are OFF until he picks a day!
    expect(t.off("stuck:level:partly")).toBeDefined();
    t.job.typed.set("stuck_ask_on", "2027-01-25");
    b.desk.touch();
    expect(t.press("stuck:level:partly")).toBe("");
    await until(() => b.sent.length === 1, "note_stuck sent with picked day", 10000);
    expect(b.sent[0]).toMatchObject({ do: "note_stuck", ask_on: "2027-01-25" });
  } finally {
    b.cleanup();
  }
});

test("Point 12: Search saved list searches by the title of the section and shows what it searched for", async () => {
  const mem = freshStore();
  const seenUnits: string[] = [];
  const ops: OpAnswers = {
    others: () => Promise.resolve({}),
    ask: (c) => {
      if (c.op === "paper.search") {
        seenUnits.push(String(c.input["unit"] ?? ""));
        return Promise.resolve({ is: "ok", data: { matches: [], totalCachedPapers: 0, totalMatched: 0, truncated: false } });
      }
      return Promise.resolve(null);
    },
  };
  const b = await realBench(mem, ops);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(t.press("numbers:ZZ01|12")).toBe("");
    expect(t.press("search:ZZ01|12")).toBe("");
    await until(() => seenUnits.length === 1 && t.job.ready, "search finished");
    // Searches by title "Common divisors", NOT printed_no "2"!
    expect(seenUnits).toEqual(["Common divisors"]);
    expect(t.says()).toContain("Searched for: Common divisors");
  } finally {
    b.cleanup();
  }
});

test("Point 14: same number typed for basic and advanced says so and leaves no key that would keep it; finished unit with number has no sending key or missing-number sentence", async () => {
  const mem = freshStore();
  mem.batch({
    request_id: "seed-p14",
    actions: [
      { request_id: "1", action_type: "note_daily_papers", parameters: { this: storeRef("book_unit", "ZZ01|11"), daily_basic: "950000000801", daily_advanced: "950000000802" } },
      { request_id: "2", action_type: "record_sitting", parameters: { this: storeRef("sitting", "lms:950000000811"), student: storeRef("student", VEGA), label: "Prime factors Basic", kind: "daily_test", source: "lms", section: storeRef("book_unit", "ZZ01|11"), lms_paper_no: "950000000801", date_state: "known", taken_on: "2027-01-06", read_at: timeAt(0), try_state: "first", items_total: 10, items_wrong: 1, grading: "graded" } },
      { request_id: "3", action_type: "record_sitting", parameters: { this: storeRef("sitting", "lms:950000000812"), student: storeRef("student", VEGA), label: "Prime factors Adv", kind: "daily_test", source: "lms", section: storeRef("book_unit", "ZZ01|11"), lms_paper_no: "950000000802", date_state: "known", taken_on: "2027-01-06", read_at: timeAt(0), try_state: "first", items_total: 10, items_wrong: 2, grading: "graded" } },
    ],
  }, timeAt(0));
  const b = await realBench(mem, paperSetOps({ "950000000333": { title: "One paper", set: [{ paperNo: "950000000333", items: 10 }] } }));
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(t.press("stair:ZZ01|11")).toBe("");
    // Finished unit ZZ01|11 has NO sending key and NO missing-number sentence!
    const u11 = t.drawn().find((n) => n.props["key"] === "unit:ZZ01|11");
    expect(text(u11)).toContain("Prime factors");
    expect(text(u11)).not.toContain("No number yet");
    expect(text(u11)).not.toContain("no number");
    expect(t.drawn().find((n) => n.props["data-press"] === "daily:ZZ01|11:basic")).toBeUndefined();
    expect(t.drawn().find((n) => n.props["data-press"] === "daily:ZZ01|11:advanced")).toBeUndefined();
    expect(t.drawn().find((n) => n.props["data-press"] === "daily:ZZ01|11:both")).toBeUndefined();
    expect(hasPress(t, "search:ZZ01|11")).toBe(false);
    expect(hasPress(t, "numbers:ZZ01|11")).toBe(false);

    // Same number typed for basic & advanced on ZZ01|12, and read: ALL keys that would keep it are off or gone!
    expect(t.press("stair:ZZ01|12")).toBe("");
    expect(t.press("numbers:ZZ01|12")).toBe("");
    t.job.typed.set("paper:ZZ01|12:basic", "950000000333");
    t.job.typed.set("paper:ZZ01|12:advanced", "950000000333");
    b.desk.touch();
    expect(t.says()).toContain("Basic and advanced cannot share one number");
    expect(t.press("find_twin:ZZ01|12:basic")).toBe("");
    await until(() => t.job.ready && t.says().includes("One paper"), "paper.set read");
    expect(t.off("daily:ZZ01|12:basic")).toContain("Basic and advanced cannot share one number");
    expect(t.off("daily:ZZ01|12:advanced")).toContain("Basic and advanced cannot share one number");
    expect(t.off("daily:ZZ01|12:both")).toBeDefined();
    expect(t.press("numbers:close")).toBe("");
    expect(t.off("daily:ZZ01|12:both")).toContain("Basic and advanced cannot share one number");
    expect(b.sent).toHaveLength(0);
  } finally {
    b.cleanup();
  }
});

// ---- The stair (faults 1, 6, 7, 8 and 9 of the evaluation) ---------------------------------------------------------

const storedStep = (mem: MemoryStore, student: string, unit: string, step: string) => (mem.fn("sql_steps", { student, edition: "ZZ01" }) as { unit: string; step: string; on_day: string; done: number }[]).find((s) => s.unit === unit && s.step === step);
const kept = (b: { sent: Press[] }, t: { job: { ready: boolean } }, n: number): Promise<void> => until(() => b.sent.length === n && t.job.ready, `press ${n} kept`).then(() => wait(10));

test("Fault 1: a second press on a plate takes his press back, and the step is open again in the store, not 'not done'", async () => {
  const mem = freshStore(), b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await kept(b, t, 1);
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "preview")?.done).toBe(1);
    // The same finger twice within a moment is no second thought.
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await wait(10);
    expect(b.sent).toHaveLength(1);
    b.clock.ms += 1000;
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await kept(b, t, 2);
    expect(b.sent[1]).toMatchObject({ do: "keep_step", takes_back: `s-${b.sent[0]!.tap}` });
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "preview")).toBeUndefined();
    expect(wordsAt(t, "step:ZZ01|12:preview")).toContain("Left");
    // Ctrl+Z does the same for the last press of this opening.
    b.clock.ms += 1000;
    expect(t.press("step:ZZ01|12:blank_test:done")).toBe("");
    await kept(b, t, 3);
    b.desk.takeBack();
    await kept(b, t, 4);
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "blank_test")).toBeUndefined();
    // "Not done" is a third state, and it too goes back to open.
    b.clock.ms += 1000;
    expect(t.press("step:ZZ01|12:preview:not_done")).toBe("");
    await kept(b, t, 5);
    expect(wordsAt(t, "step:ZZ01|12:preview")).toContain("Not today");
    b.clock.ms += 1000;
    expect(t.press("step:ZZ01|12:preview:not_done")).toBe("");
    await kept(b, t, 6);
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "preview")).toBeUndefined();
  } finally {
    b.cleanup();
  }
});

test("Fault 1: a press taken back while it is still on its way goes out after it, and both arrive in their order", async () => {
  const mem = freshStore(), b = await realBench(mem);
  try {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; }), press = b.page.press.bind(b.page);
    b.page.press = async (p) => { await gate; return press(p); };
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await wait(10);
    b.clock.ms += 1000;
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await wait(10);
    expect(wordsAt(t, "step:ZZ01|12:preview")).toContain("Left");
    release();
    await kept(b, t, 2);
    expect(b.sent.map((p) => ("takes_back" in p ? p.takes_back : undefined) ?? "")).toEqual(["", `s-${b.sent[0]!.tap}`]);
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "preview")).toBeUndefined();
    expect(wordsAt(t, "step:ZZ01|12:preview")).toContain("Left");
  } finally {
    b.cleanup();
  }
});

test("The shelf: a concept kept for a unit hangs out once the pupil stands there, also when its day is far; else only when its day has come", () => {
  const row = (part: string, x: object): BoardRow => ({ part, student: ALTAIR, key: part, revision: "r1", about: "", label: "", state: "", kind: "", day: "", n: 0, text: "", early: 0, copied: 0, was: "", ...x }) as BoardRow;
  const opens = (day: string, askUnit: string, at: string): boolean => {
    const r = row("stuck", { state: "partly", day, text: askUnit });
    return face.waits(r, TODAY) && face.input({ key: ALTAIR, rest: [r], units: ["ZZ01|12", "ZZ01|21"].map((key) => ({ key, today: key === at })) } as unknown as Pupil, r, TODAY) !== null;
  };
  expect(opens("2027-03-01", "ZZ01|21", "ZZ01|21")).toBe(true);
  expect(opens("2027-03-01", "ZZ01|21", "ZZ01|12")).toBe(false);
  expect(opens("2027-03-01", "", "ZZ01|21")).toBe(false);
  expect(opens(TODAY, "", "ZZ01|12")).toBe(true);
});

test("A refused paper says beside the plates why, and stays wanted", async () => {
  const mem = freshStore();
  mem.batch({ request_id: "seed-ref", actions: [{ request_id: "1", action_type: "note_daily_papers", parameters: { this: storeRef("book_unit", "ZZ01|12"), daily_basic: "950000000702" } }] }, timeAt(0));
  const b = await realBench(mem);
  try {
    const answer = b.page.answer.bind(b.page);
    b.page.answer = (p: Press) => (p.do === "take_test" ? { is: "refused", tap: p.tap, code: "paper_missing" } : answer(p));
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(t.press("daily:ZZ01|12:basic")).toBe("");
    await until(() => wordsAt(t, "unit:ZZ01|12").includes(b.desk.word("paper_missing")), "the reason beside the plates");
    expect(t.off("daily:ZZ01|12:basic")).toBeUndefined();
  } finally {
    b.cleanup();
  }
});

test("Fault 1: a mark of an earlier day is changed only by a second press, and taking that back brings the old day again", async () => {
  const mem = freshStore();
  expect(applyPress(mem, { do: "keep_step", tap: "tap-old-preview", student: ALTAIR, unit: "ZZ01|12", step: "preview", done: true, on: "2026-12-11" }).ok).toBe(true);
  const b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    expect(wordsAt(t, "step:ZZ01|12:preview")).toContain("12/11");
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await wait(10);
    expect(b.sent).toHaveLength(0);
    expect(wordsAt(t, "step:ZZ01|12:preview")).toContain("Again: not done");
    b.clock.ms += 1000;
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await kept(b, t, 1);
    expect(b.sent[0]).toMatchObject({ do: "keep_step", done: false, on: TODAY });
    b.clock.ms += 1000;
    expect(t.press("step:ZZ01|12:preview:not_done")).toBe("");
    await kept(b, t, 2);
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "preview")).toMatchObject({ done: 1, on_day: "2026-12-11" });
    expect(wordsAt(t, "step:ZZ01|12:preview")).toContain("12/11");
  } finally {
    b.cleanup();
  }
});

test("Fault 1: a paper that was chosen and not printed goes back with one press, and can be chosen again", async () => {
  const mem = freshStore();
  mem.batch({ request_id: "seed-back", actions: [{ request_id: "1", action_type: "note_daily_papers", parameters: { this: storeRef("book_unit", "ZZ01|12"), daily_basic: "950000000702" } }] }, timeAt(0));
  const b = await realBench(mem);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(t.press("daily:ZZ01|12:basic")).toBe("");
    await kept(b, t, 1);
    expect(wordsAt(t, "daily:ZZ01|12:basic")).toContain("Chosen");
    b.clock.ms += 1000;
    expect(t.press("put_back:ZZ01|12:basic")).toBe("");
    await kept(b, t, 2);
    expect(b.sent[1]).toMatchObject({ do: "leave_out", what: "paper", object: paperKey(b.sent[0]!.tap) });
    expect(wordsAt(t, "daily:ZZ01|12:basic")).toContain("Left");
    expect(t.off("daily:ZZ01|12:basic")).toBeUndefined();
  } finally {
    b.cleanup();
  }
});

test("Fault 9: without a line his press stands on the plate at once, marked as not sent, and can be taken back there", async () => {
  const mem = freshStore(), b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    b.page.setLine({ away: true });
    b.desk.outbox.line = false;
    expect(t.press("step:ZZ01|12:blank_test:done")).toBe("");
    await wait(10);
    expect(wordsAt(t, "step:ZZ01|12:blank_test")).toContain("Done");
    expect(wordsAt(t, "step:ZZ01|12:blank_test")).toContain("Not sent yet");
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "blank_test")).toBeUndefined();
    b.clock.ms += 1000;
    expect(t.press("step:ZZ01|12:blank_test:done")).toBe("");
    await wait(10);
    expect(wordsAt(t, "step:ZZ01|12:blank_test")).toContain("Left");
  } finally {
    b.cleanup();
  }
});

test("Fault 7: an answer on a stuck concept can be taken back within its moment; once asked today, a concept tied to today's unit is not due again today", async () => {
  const mem = freshStore();
  expect(applyPress(mem, { do: "note_stuck", tap: "tap-tied", student: ALTAIR, concept: "Tied to this unit", level: "nothing", unit: "ZZ01|11", ask_unit: "ZZ01|12", on: "2026-12-07", ask_on: "2027-01-04" }).ok).toBe(true);
  const tied = stuckKey("tap-tied"), b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    const open = (): void => { if (!hasPress(t, `stuck:ask:${tied}:partly`)) expect(t.press(`stuck:open:${tied}`)).toBe(""); };
    expect(wordsAt(t, `stuck:${tied}`)).toContain("Last time");
    open();
    expect(t.press(`stuck:ask:${tied}:partly`)).toBe("");
    // Said at once as today's word, and not sent.
    expect(wordsAt(t, `stuck:${tied}`)).toContain("Today");
    expect(b.sent).toHaveLength(0);
    // Ctrl+Z takes it back whole: nothing goes out.
    b.desk.takeBack();
    b.desk.flushMoments();
    await wait(10);
    expect(b.sent).toHaveLength(0);
    expect(wordsAt(t, `stuck:${tied}`)).toContain("Last time");
    open();
    expect(pressAndLet(b, t, `stuck:ask:${tied}:partly`)).toBe("");
    await kept(b, t, 1);
    expect(hasPress(t, `stuck:ask:${tied}:partly`)).toBe(false);
    expect(hasPress(t, `stuck:wrote:${tied}`)).toBe(false);
    // Neither on another device today, which knows nothing of the press of this one.
    const other = await realBench(mem);
    try {
      const again = await other.tool(ALTAIR, { student: ALTAIR, day: TODAY });
      expect(again.says()).toContain("Stuck last time");
      expect(hasPress(again, `stuck:wrote:${tied}`)).toBe(false);
      expect(wordsAt(again, "today")).not.toContain("Tied to this unit");
    } finally {
      other.cleanup();
    }
  } finally {
    b.cleanup();
  }
});

test("Fault 8: a new concept belongs to the unit where he pressed, is seen there at once, and its line and three levels stand in one view", async () => {
  const mem = freshStore(), b = await realBench(mem);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(t.press("stair:ZZ01|11")).toBe("");
    expect(t.press("stuck:new")).toBe("");
    expect(t.drawn().some((n) => n.props["data-field"] === "stuck_concept")).toBe(true);
    for (const l of ["spoken_only", "partly", "nothing"]) expect(t.off(`stuck:level:${l}`)).toBeDefined();
    t.job.typed.set("stuck_concept", "Why 1 is no prime");
    b.desk.touch();
    expect(t.press("stuck:level:partly")).toBe("");
    await kept(b, t, 1);
    expect(b.sent[0]).toMatchObject({ do: "note_stuck", unit: "ZZ01|11", level: "partly", concept: "Why 1 is no prime", on: TODAY });
    expect(wordsAt(t, "unit:ZZ01|11")).toContain("Why 1 is no prime");
    expect(t.says()).not.toContain("Stuck last time");
  } finally {
    b.cleanup();
  }
});

test("Fault 6: a plate is up only while a press on it is wanted, and one that takes no press says so", async () => {
  const mem = freshStore(), b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    const lies = (): string => String(t.drawn().find((n) => n.props["key"] === "step:ZZ01|12:preview")!.props["class"]);
    expect(lies()).toContain(" up");
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await kept(b, t, 1);
    expect(lies()).toContain(" down");
    b.page.setLine({ away: true });
    b.desk.outbox.line = false;
    const papers = t.drawn().filter((n) => /^(daily|number):ZZ01\|12:(basic|advanced)$/.test(String(n.props["data-press"])));
    expect(papers).toHaveLength(2);
    for (const n of papers) expect(n.props["aria-disabled"]).toBe("true");
  } finally {
    b.cleanup();
  }
});

// ---- The second reader (round 2): what is done, where he stands, and what goes back -----------------------------------------------

const labelOf = (t: { drawn: () => { props: Record<string, unknown> }[] }, id: string): string => String(t.drawn().find((n) => n.props["data-press"] === id)?.props["aria-label"] ?? "");
const classAt = (t: { drawn: () => { props: Record<string, unknown> }[] }, key: string): string[] => String(t.drawn().find((n) => n.props["key"] === key)?.props["class"] ?? "").split(" ");
/** The line in the foot, where the ball lies. */
const footSays = (t: { drawn: () => { props: Record<string, unknown> }[] }): string => text(t.drawn().find((n) => n.props["key"] === "says" && n.props["class"] === "state")).replace(/\s+/g, " ");
const stuckRows = (mem: MemoryStore, student: string) => mem.fn("sql_stuck_points", { student }) as { key: string; open: number; concept: string; level: string; unit: string; ended_how: string; end_reason: string; ask_on: string }[];

test("Round 2, 1: chosen, printed, sat and marked lie at four depths; only a marked paper is flat, and the others count as left", async () => {
  const b = await realBench(freshStore());
  try {
    let state = "registered";
    const job = b.page.job.bind(b.page);
    b.page.job = async (kind, ask) => {
      const r = await job(kind, ask), u = (r.answer?.content as unknown as { units: { key: string; basic: object; advanced: object }[] }).units.find((x) => x.key === "ZZ01|12")!;
      u.basic = { ...u.basic, state, paper: "p-b", number: "950000000702" }; u.advanced = { ...u.advanced, state, paper: "p-a", number: "950000000703" };
      return r;
    };
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY }), forms: string[] = [];
    for (const [s, word, left] of [["registered", "Chosen", 4], ["out", "Printed", 4], ["ungraded", "To be marked", 4], ["scored", "Marked", 2]] as const) {
      state = s;
      await t.job.ask();
      const cls = classAt(t, "daily:ZZ01|12:basic");
      expect(cls.includes("down")).toBe(s === "scored");
      expect(cls).not.toContain("up");
      expect(wordsAt(t, "daily:ZZ01|12:basic")).toContain(word);
      expect(labelOf(t, "stair:ZZ01|12")).toContain(`${left} left`);
      forms.push(cls.filter((x) => !["ls-cell", "of-paper"].includes(x)).join(" "));
    }
    expect(new Set(forms).size).toBe(4);
  } finally {
    b.cleanup();
  }
});

test("Round 2, 2: the tool opens at the unit of today's lesson; where he looked last is one press away, and half a line stays with its unit", async () => {
  const b = await realBench(freshStore());
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(t.press("stair:ZZ01|11")).toBe("");
    expect(hasPress(t, "step:ZZ01|11:preview:done")).toBe(true);
    b.desk.show(null);
    const again = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(again.job).toBe(t.job);
    expect(hasPress(again, "step:ZZ01|12:preview:done")).toBe(true);
    expect(hasPress(again, "step:ZZ01|11:preview:done")).toBe(false);
    expect(labelOf(again, "stair:ZZ01|11")).toContain(b.desk.word("lesson_steps.was_here"));
    expect(again.press("stair:ZZ01|11")).toBe("");
    expect(again.press("stuck:new")).toBe("");
    again.job.typed.set("stuck_concept", "Half a line");
    b.desk.show(null);
    const third = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect(third.press("stuck:level:partly")).toBe("");
    await kept(b, third, 1);
    expect(b.sent[0]).toMatchObject({ do: "note_stuck", concept: "Half a line", unit: "ZZ01|11" });
    expect(hasPress(third, "step:ZZ01|12:preview:done")).toBe(true);
  } finally {
    b.cleanup();
  }
});

test("Round 2, 3: Ctrl+Z takes back the newest thing he did here, whatever kind it was, and the foot names it", async () => {
  const mem = freshStore(), b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await kept(b, t, 1);
    expect(footSays(t)).toContain(`${b.desk.word("preview")} Seen`);
    expect(footSays(t)).toContain(b.desk.word("kept"));
    b.clock.ms += 1000;
    expect(pressAndLet(b, t, `stuck:wrote:${STUCK}`)).toBe("");
    await kept(b, t, 2);
    expect(footSays(t)).toContain("Wrote it");
    expect(footSays(t)).toContain("Why both sides");
    // "Wrote it" is stored: the concept comes back, still to be asked today; the preview stays seen.
    b.clock.ms += 1000;
    b.desk.takeBack();
    await kept(b, t, 3);
    expect(b.sent[2]).toMatchObject({ do: "note_stuck", concept: "Why both sides may be divided by the same number", ask_on: TODAY });
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "preview")?.done).toBe(1);
    expect(stuckRows(mem, ALTAIR).filter((k) => k.open === 1)).toHaveLength(1);
    expect(hasPress(t, `stuck:wrote:${stuckKey(b.sent[2]!.tap)}`)).toBe(true);
    // The next one takes back the thing before it.
    b.clock.ms += 1000;
    b.desk.takeBack();
    await kept(b, t, 4);
    expect(b.sent[3]).toMatchObject({ do: "keep_step", takes_back: `s-${b.sent[0]!.tap}` });
    // And then there is nothing of his left, which is said.
    b.desk.takeBack();
    await wait(10);
    expect(b.sent).toHaveLength(4);
    expect(t.job.stopped).toBe("nothing_to_take_back");
  } finally {
    b.cleanup();
  }
});

test("Round 2, 3: a step pressed after an answer that still waits in its moment goes back first, and the answer stays", async () => {
  const mem = freshStore(), b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    expect(t.press(`stuck:wrote:${STUCK}`)).toBe("");
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await kept(b, t, 1);
    b.clock.ms += 1000;
    b.desk.takeBack();
    await kept(b, t, 2);
    expect(b.sent.map((p) => p.do)).toEqual(["keep_step", "keep_step"]);
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "preview")).toBeUndefined();
    b.desk.takeBack();
    b.desk.flushMoments();
    await wait(10);
    expect(b.sent).toHaveLength(2);
    expect(hasPress(t, `stuck:wrote:${STUCK}`)).toBe(true);
    expect(footSays(t)).toContain("Taken back");
  } finally {
    b.cleanup();
  }
});

test("Round 2, 3: a new concept, an answer and a chosen paper go back too, each by what the contract has for it", async () => {
  const mem = freshStore();
  mem.batch({ request_id: "seed-r2", actions: [{ request_id: "1", action_type: "note_daily_papers", parameters: { this: storeRef("book_unit", "ZZ01|12"), daily_basic: "950000000702", daily_advanced: "950000000703" } }] }, timeAt(0));
  const b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY }), old = stuckRows(mem, ALTAIR).find((k) => k.key === STUCK)!;
    expect(t.press("step:ZZ01|12:preview:done")).toBe("");
    await kept(b, t, 1);
    expect(t.press("stuck:new")).toBe("");
    t.job.typed.set("stuck_concept", "By mistake");
    b.desk.touch();
    expect(t.press("stuck:level:partly")).toBe("");
    await kept(b, t, 2);
    b.clock.ms += 1000;
    b.desk.takeBack();
    await kept(b, t, 3);
    const mine = stuckKey(b.sent[1]!.tap);
    expect(stuckRows(mem, ALTAIR).find((k) => k.key === mine)?.open ?? 0).toBe(0);
    expect(t.drawn().some((n) => n.props["key"] === `stuck:${mine}`)).toBe(false);
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "preview")?.done).toBe(1);
    // An answer that is stored: level and day stand as before, and he is asked today again.
    b.clock.ms += 1000;
    expect(pressAndLet(b, t, `stuck:ask:${STUCK}:nothing`)).toBe("");
    await kept(b, t, 4);
    b.clock.ms += 1000;
    b.desk.takeBack();
    await kept(b, t, 5);
    expect(stuckRows(mem, ALTAIR).find((k) => k.key === STUCK)).toMatchObject({ level: old.level, ask_on: old.ask_on, open: 1 });
    expect(hasPress(t, `stuck:wrote:${STUCK}`)).toBe(true);
    // Both papers were one press, and go back with one.
    b.clock.ms += 1000;
    expect(t.press("daily:ZZ01|12:both")).toBe("");
    await kept(b, t, 7);
    expect(footSays(t)).toContain("both Chosen");
    b.clock.ms += 1000;
    b.desk.takeBack();
    await kept(b, t, 9);
    expect(b.sent.slice(7).map((p) => p.do)).toEqual(["leave_out", "leave_out"]);
    for (const l of ["basic", "advanced"]) expect(t.off(`daily:ZZ01|12:${l}`)).toBeUndefined();
    expect(storedStep(mem, ALTAIR, "ZZ01|12", "preview")?.done).toBe(1);
  } finally {
    b.cleanup();
  }
});

test("Round 2, 4: after a wrong 'Wrote it', 'Still stuck' turns that line, and nothing can store the concept twice, on another device either", async () => {
  const mem = freshStore(), b = await realBench(mem);
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    expect(pressAndLet(b, t, `stuck:wrote:${STUCK}`)).toBe("");
    await kept(b, t, 1);
    expect(t.press(`stuck:reopen:${STUCK}`)).toBe("");
    expect(hasPress(t, `stuck:reopen:${STUCK}`)).toBe(false);
    await kept(b, t, 2);
    expect(t.press(`stuck:reopen:${STUCK}`)).toBe("not there");
    const line = wordsAt(t, `stuck:${stuckKey(b.sent[1]!.tap)}`);
    expect(line).toContain("Still stuck");
    expect(line).toContain("again 1/18");
    expect(wordsAt(t, "today")).toContain("Still stuck");
    expect(wordsAt(t, "stair").split("Why both sides")).toHaveLength(2);
    expect(stuckRows(mem, ALTAIR).filter((k) => k.open === 1)).toHaveLength(1);
    const other = await realBench(mem);
    try {
      const again = await other.tool(ALTAIR, { student: ALTAIR, day: TODAY });
      expect(hasPress(again, `stuck:reopen:${STUCK}`)).toBe(false);
      expect(wordsAt(again, "stair").split("Why both sides")).toHaveLength(2);
    } finally {
      other.cleanup();
    }
  } finally {
    b.cleanup();
  }
});

test("Round 2, 6: a typing error in a concept noted today is mended in its field: the new line stands, the old one is asked no more", async () => {
  const mem = freshStore(), b = await realBench(mem);
  try {
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    const note = (words: string): void => { expect(t.press("stuck:new")).toBe(""); t.job.typed.set("stuck_concept", words); b.desk.touch(); expect(t.press("stuck:level:partly")).toBe(""); };
    note("Why 1 is no pirme");
    await kept(b, t, 1);
    const old = stuckKey(b.sent[0]!.tap);
    expect(t.press(`stuck:mend:${old}`)).toBe("");
    expect(t.job.typed.get("stuck_concept")).toBe("Why 1 is no pirme");
    // Nothing changed: nothing is sent.
    expect(t.press("stuck:level:partly")).toBe("");
    await wait(10);
    expect(b.sent).toHaveLength(1);
    expect(t.press(`stuck:mend:${old}`)).toBe("");
    t.job.typed.set("stuck_concept", "Why 1 is no prime");
    b.desk.touch();
    expect(t.press("stuck:level:partly")).toBe("");
    await kept(b, t, 3);
    // The new line first, so that a line that breaks between them loses nothing.
    expect(b.sent[1]).toMatchObject({ do: "note_stuck", concept: "Why 1 is no prime", unit: "ZZ01|12" });
    expect(stuckRows(mem, VEGA).filter((k) => k.open === 1).map((k) => k.concept)).toEqual(["Why 1 is no prime"]);
    expect(wordsAt(t, "stair")).toContain("no prime");
    expect(wordsAt(t, "stair")).not.toContain("pirme");
    // Not sent yet, it is simply another line.
    b.page.setLine({ away: true });
    b.desk.outbox.line = false;
    note("Ofline typo");
    await wait(10);
    const waits = b.desk.outbox.waiting.find((p) => p.do === "note_stuck")!;
    expect(t.press(`stuck:mend:${stuckKey(waits.tap)}`)).toBe("");
    expect(b.desk.outbox.waiting.some((p) => p.tap === waits.tap)).toBe(false);
    expect(t.job.typed.get("stuck_concept")).toBe("Ofline typo");
  } finally {
    b.cleanup();
  }
});

test("Round 2, 6: once the contract can take a noted concept back, that is used instead of closing it", () => {
  const k = { key: "g-1", revision: "r7", concept: "One line", level: "partly" as const, unit: "ZZ01|12", unit_title: "", ask_unit: "", ask_unit_title: "", found_on: TODAY, ask_on: "2027-01-18", due: false, ended_how: "", ended_on: "", end_reason: "" };
  expect(withdrawal(k, VEGA, TODAY, "noted wrongly", false)).toEqual({ do: "close_stuck", stuck_point: "g-1", end: "closed_by_him", reason: "noted wrongly", on: TODAY, saw: { "stuck_point:g-1": "r7" } });
  expect(withdrawal(k, VEGA, TODAY, "noted wrongly", true)).toMatchObject({ do: "note_stuck", student: VEGA, concept: "One line", takes_back: "g-1" });
});

test("Round 2, 5: of five concepts to ask again the first lies open and the others are counted; what he answered stays in sight", async () => {
  const mem = freshStore();
  for (const n of [1, 2, 3, 4]) expect(applyPress(mem, { do: "note_stuck", tap: `tap-five-${n}`, student: ALTAIR, concept: `Concept ${n} ${"and so on ".repeat(n === 3 ? 12 : 1)}`.trim(), level: "partly", unit: "ZZ01|11", on: "2026-12-07", ask_on: "2027-01-04" }).ok).toBe(true);
  const b = await realBench(mem, nobodyAnswers, "phone");
  try {
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    const lines = (): string[] => t.drawn().filter((n) => String(n.props["class"]).startsWith("ls-broken")).map((n) => String(n.props["key"]).slice(6)), wrote = (): string[] => t.drawn().map((n) => String(n.props["data-press"])).filter((x) => x.startsWith("stuck:wrote:"));
    expect(lines()).toHaveLength(1);
    expect(wrote()).toEqual([`stuck:wrote:${lines()[0]!}`]);
    expect(text(t.drawn().find((n) => n.props["data-press"] === "stuck:all"))).toContain("4 more");
    const first = lines()[0]!;
    expect(t.press(`stuck:wrote:${first}`)).toBe("");
    // His answer stays, with its way back, and the next one lies open.
    expect(lines()).toContain(first);
    expect(hasPress(t, `stuck:back:${first}`)).toBe(true);
    expect(wrote()).toHaveLength(1);
    expect(text(t.drawn().find((n) => n.props["data-press"] === "stuck:all"))).toContain("3 more");
    expect(t.press("stuck:all")).toBe("");
    expect(lines()).toHaveLength(5);
  } finally {
    b.cleanup();
  }
});

test("lesson_steps fixtures are pure and pass schema checks", () => {
  for (const name of ["ok", "refused", "drift", "unverified"] as const) {
    const fx = lessonSteps.fixtures[name];
    expect(lessonSteps.input.safeParse(fx.input).success).toBe(true);
    expect(lessonSteps.facts.safeParse(fx.facts).success).toBe(true);
    expect(lessonSteps.edits.safeParse(fx.edits).success).toBe(true);
    const d = draftOf(lessonSteps, fx.input, fx.facts, fx.edits);
    expect(d.stops).toEqual([...fx.stops]);
  }
});
