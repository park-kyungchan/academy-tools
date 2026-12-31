/**
 * Tests for the second version of the next lesson tool (`next_time`: R18 to R21, R5 to R7, R12, R89, R92 of jobs.md).
 * Tests run through the real `Jobs` service with the invented class on `MemoryStore` and through `bench()` (including
 * a service-backed bench where face presses end in `MemoryStore` and trigger R92 rereads).
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { CLOSED_DAY, NEXT_LESSON, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { NOTHING_READ, seed } from "../../../contract/invented/play.ts";
import { conform } from "../../../contract/job/conform.ts";
import nextTime, { type NextTimeContent } from "../../../contract/job/kinds/next-time.ts";
import { answerKey, decisionKey, homeworkKey, recordKey, storeRef as ref, studentBookKey } from "../../../contract/keys.ts";
import type { JobAnswer, PressAnswer } from "../../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../../contract/messages/press.ts";
import { checkOn, rulesToRegister, TEXT_LIMIT, textWidth } from "../../../contract/rules.ts";
import type { BoardRow } from "../../../contract/schema/functions.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { fromPress } from "../../../contract/store/from-press.ts";
import { Jobs, nobodyAnswers } from "../../../service/jobs.ts";
import { MemoryOnt } from "../../../service/tests/house.ts";
import { waitingFor } from "../../frame.ts";
import face from "../../jobs/next-time.ts";
import { seen, turnHow } from "../../jobs/model/next-time.ts";
import { bench, text, until, wait, type Bench, type Tool } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const VEGA = PUPILS.vega.key;
const ALTAIR = PUPILS.altair.key;
const DENEB = PUPILS.deneb.key;
const tempDirs: string[] = [];
/** The one place where what the job answers is read as what this kind makes. */
const contentOf = (a: JobAnswer | undefined): NextTimeContent => a?.content as unknown as NextTimeContent;
/** What the page tells of a day to one who hears it. */
const nameOf = (t: Tool, id: string): string => String(t.drawn().find((n) => n.props["data-press"] === id)?.props["aria-label"] ?? "");
/** The amount as it stands above the evenings, and the slip that goes out. */
const sumOf = (t: Tool): string => text(t.drawn().find((n) => /^nt-sum/.test(String(n.props.class))));
const slipOf = (t: Tool): string => { const say = t.drawn().find((n) => n.props["data-field"] === "say")?.props["value"]; return t.drawn().filter((n) => n.props.class === "nt-text").map((n) => text(n)).join("\n") + (say ? `\n- ${String(say)}` : ""); };
const chosenOf = (t: Tool): string[] => t.drawn().filter((n) => String(n.props["data-press"]).startsWith("line:") && n.props["aria-pressed"] === "true").map((n) => String(n.props["data-press"]).slice(5));
/** Another beginning of the next lesson: the list is opened first, then the unit is chosen in it. */
const begin = (t: Tool, unit: string): string => { for (const lid of ["where-next", "whole-book"]) if (t.off(`next:${unit}`) === "not there") t.press(lid); return t.press(`next:${unit}`); };
const say = (t: Tool, v: string): void => t.drawn().find((n) => n.props["data-field"] === "say")!.props.input!(v);
/** Where the draw hides the proposal, he has it filled in first. */
const filled = async (t: Tool): Promise<void> => { if (t.off("fill") !== "not there") { t.press("fill"); await until(() => t.job.ready); } };
/** The six seconds in which he can take it back are over (R92). */
const letGo = (b: Bench): void => { if (b.desk.why && !b.desk.why.required) b.desk.because(); b.desk.flushMoments(); };

afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeService() {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-next-time-"));
  tempDirs.push(dir);
  const m = memoryStore();
  seed(m);
  // As the service does when it starts: a press may name a rule only when the store knows it.
  if (!m.batch({ request_id: "rules", actions: rulesToRegister(() => null).map((a, i) => ({ ...a, request_id: String(i + 1) })) }, timeAt(0)).ok) throw new Error("rules not registered");
  const ont = new MemoryOnt(m, () => new Date(timeAt(10)), () => Promise.resolve());
  const jobs = new Jobs({ store: ont, ops: nobodyAnswers, now: () => Date.parse(timeAt(10)), dir });
  const send = (p: Press) => {
    const made = fromPress(p, {
      teacher: TEACHER,
      now: timeAt(10),
      find: (t, k) => m.get(t, k),
      ...NOTHING_READ,
      ask: (fn, args) => m.fn(fn, args),
      ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
      draft: () => null,
    });
    if (!made.ok) return { is: "refused" as const, tap: p.tap, code: made.code, ok: false, failed: [made.code] };
    const res = m.batch(made.batch, timeAt(10));
    if (res.ok) jobs.changed(p);
    return res;
  };
  const pressAnswerOf = (p: Press): PressAnswer => {
    const made = fromPress(p, {
      teacher: TEACHER,
      now: timeAt(10),
      find: (t, k) => m.get(t, k),
      ...NOTHING_READ,
      ask: (fn, args) => m.fn(fn, args),
      ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
      draft: () => null,
    });
    if (!made.ok) return { is: "refused", tap: p.tap, code: made.code };
    const res = m.batch(made.batch, timeAt(10));
    if (!res.ok) return { is: "refused", tap: p.tap, code: res.failed[0] ?? res.code };
    jobs.changed(p);
    const revisions: Record<string, string> = {};
    for (const edit of res.edits) {
      const obj = m.get(edit.type, edit.key);
      if (obj) revisions[`${edit.type}:${edit.key}`] = obj.revision;
    }
    return { is: "kept", tap: p.tap, again: false, seq: 1, revisions };
  };
  const sawOf = (id: string): string => {
    const cut = id.indexOf(":");
    return m.get(id.slice(0, cut), id.slice(cut + 1))?.revision ?? "";
  };
  const view = async (input: Record<string, unknown>, edits: Record<string, unknown> = {}, size: "pc" | "phone" = "pc"): Promise<JobAnswer> => {
    const a = await jobs.view("next_time", { input, edits, size }, TEACHER);
    if (!a) throw new Error("next_time job not registered");
    return a;
  };
  const recordSectionItems = (student: string, tag: string, section: string, total: number, wrong = 0) => {
    const res = m.batch({
      request_id: `tap-sec-${tag}`,
      actions: [
        {
          request_id: "1",
          action_type: "record_sitting",
          parameters: {
            this: ref("sitting", `lms:92000000${tag}`),
            student: ref("student", student),
            label: section,
            kind: "section",
            source: "lms",
            section: ref("book_unit", section),
            date_state: "known",
            taken_on: "2027-01-06",
            read_at: timeAt(0),
            try_state: "first",
            items_total: total,
            items_wrong: wrong,
            grading: "graded",
          },
        },
      ],
    }, timeAt(0));
    if (!res.ok) throw new Error(`recordSectionItems failed: ${JSON.stringify(res)}`);
  };
  const seedPastHw = (
    student: string,
    n: number,
    given: string,
    due: string,
    items: number | undefined,
    free: number,
    pct: number,
    opts: { copied?: boolean; known?: number; absent?: "ill" | "said_today" | "other"; units?: string[] } = {},
  ) => {
    const tap = opts.copied ? `copy-past-${student}-${n}` : `tap-past-${student}-${n}`;
    const hk = homeworkKey(tap);
    const dk = decisionKey(tap);
    const units = (opts.units ?? ["ZZ01|12|2"]).map((k) => ref("book_unit", k));
    const batchRes = m.batch({
      request_id: tap,
      actions: [
        {
          request_id: "1",
          action_type: "set_homework",
          parameters: {
            this: ref("lesson_decision", dk),
            teacher: ref("teacher", TEACHER),
            student: ref("student", student),
            homework: ref("homework", hk),
            proposal_by: "nobody",
            seen: [],
            options: ["give"],
            choice: `${items ?? "unknown"} items`,
            blind: false,
            on_paper_first: false,
            expected: "all done",
            check_on: due,
            ...(opts.copied ? { copied_day: given } : {}),
            device: "pc",
            tapped_at: timeAt(0),
            given_on: given,
            due_on: due,
            text: `- ${due}까지\n- Common divisors, Step 2${opts.known === undefined ? "" : ` ${opts.known}문항\n- Linear equations, Step 2`}`,
            units,
            ...(items === undefined ? { item_count_known: opts.known ?? 0 } : { item_count: items }),
            free_days: free,
          },
        },
        {
          request_id: "2",
          action_type: "check_homework",
          parameters: {
            this: ref("homework", hk),
            check: ref("homework_check", `q-${tap}`),
            state: pct === -1 ? "excused" : "checked",
            done_percent: pct,
            not_done: [],
            grade: pct === -1 ? "" : "4",
            absent_reason: opts.absent ?? "",
            blind: false,
            teacher: ref("teacher", TEACHER),
            device: "pc",
            tapped_at: timeAt(1),
          },
        },
      ],
    }, timeAt(1));
    if (!batchRes.ok) throw new Error(`seedPastHw failed: ${JSON.stringify(batchRes)}`);
    return { hk, dk };
  };
  return { m, jobs, send, pressAnswerOf, sawOf, view, recordSectionItems, seedPastHw };
}

/** Wires `bench()` to the real `Jobs` service and `MemoryStore` so face presses end in the store and trigger R92 rereads. */
async function serviceBench(svc: ReturnType<typeof makeService>, /** Of the page before this one: a reload. */ device?: Bench["device"]) {
  const b = await bench({ faces: [face], kinds: [nextTime], ...(device ? { device } : {}) });
  b.page.job = async (_kind, ask = { input: {}, edits: {}, size: "pc" }) => {
    const answer = await svc.view(ask.input, ask.edits, ask.size);
    return { view: answer.view, example: false, answer };
  };
  const origAnswer = b.page.answer.bind(b.page);
  b.page.answer = (p) => {
    const parsed = pressSchema.parse(p);
    b.sent.push(parsed);
    if (parsed.do === "set_homework" || parsed.do === "choose_next" || parsed.do === "set_day") {
      return svc.pressAnswerOf(parsed);
    }
    return origAnswer(p);
  };
  return b;
}

test("J1 next_time holds its own four fixtures: ok, refused, drift, unverified", async () => {
  expect(await conform(nextTime, memoryStore())).toEqual([]);
}, 15_000);

test("Q18 glance shows next lesson day, free days, book order (keeping earlier units), proposed lines, and last three homeworks", async () => {
  const { view, seedPastHw, recordSectionItems } = makeService();
  seedPastHw(VEGA, 1, "2026-12-21", "2026-12-23", 10, 1, 90);
  seedPastHw(VEGA, 2, "2026-12-23", "2026-12-28", 20, 4, 100);
  seedPastHw(VEGA, 3, "2026-12-28", "2026-12-30", 12, 1, 85);
  seedPastHw(VEGA, 4, "2026-12-30", "2027-01-04", 15, 4, -1, { absent: "ill" });
  recordSectionItems(VEGA, "0001", "ZZ01|12|1", 8);

  const a = await view({ student: VEGA, day: TODAY });
  const c = contentOf(a);

  expect(c.next_lesson).toBe(NEXT_LESSON);
  expect(c.free_days).toBe(5);
  expect(c.at_unit).toBe("ZZ01|12");
  // Point 7: earlier units stay in `order` so a wrong next unit can be corrected, with `before_present` marked.
  const firstPresent = c.order.findIndex((u) => u.present);
  expect(c.order[firstPresent]?.key).toBe("ZZ01|12|1");
  expect(c.order.some((u) => u.key === "ZZ01|11|1" && u.before_present)).toBe(true);
  // Point 9: unknown section items are null, never 0.
  expect(c.order.find((u) => u.key === "ZZ01|12|1")?.items).toBe(8);
  expect(c.order.find((u) => u.key === "ZZ01|21|2")?.items).toBeNull();
  // Last three homeworks: excused (-1) never prints -1%.
  expect(c.past).toHaveLength(3);
  expect(c.past[0]?.due_on).toBe("2027-01-04");
  expect(c.past[0]?.excused).toBe(true);
  expect(c.past[0]?.done_percent).toBe(-1);
  // View has no raw unit key or rule id or -1%.
  const flatText = JSON.stringify(a.view.pages);
  expect(flatText).not.toContain("ZZ01|12|1");
  expect(flatText).not.toContain("homework_amount@1");
  expect(flatText).not.toContain("-1%");
}, 15_000);

test("Q19 homework_amount@1: said_today expected value is written by hand (same homework + two more small units)", async () => {
  const svc = makeService();
  // Add a second small unit ZZ01|22 (section ZZ01|22|1) after ZZ01|21 so two full small units follow ZZ01|12.
  const addUnit = svc.m.batch({
    request_id: "tap-add-zz01-22",
    actions: [
      { request_id: "1", action_type: "record_unit", parameters: { this: ref("book_unit", "ZZ01|22"), edition: ref("book_edition", "ZZ01"), parent: ref("book_unit", "ZZ01|20"), level: "small", title: "Word problems", printed_no: "2", position: 12 } },
      { request_id: "2", action_type: "record_unit", parameters: { this: ref("book_unit", "ZZ01|22|1"), edition: ref("book_edition", "ZZ01"), parent: ref("book_unit", "ZZ01|22"), level: "section", title: "Step 1", printed_no: "1", position: 13 } },
    ],
  }, timeAt(0));
  expect(addUnit.ok).toBe(true);
  svc.recordSectionItems(DENEB, "0011", "ZZ01|21|1", 5);
  svc.recordSectionItems(DENEB, "0012", "ZZ01|21|2", 6);
  svc.recordSectionItems(DENEB, "0013", "ZZ01|22|1", 4);

  // After absence "said_today" on ZZ01|12|1 (9 items): same homework + all sections of ZZ01|21 and ZZ01|22 (never ZZ01|12|2!).
  svc.seedPastHw(DENEB, 1, "2027-01-06", "2027-01-08", 9, 1, -1, { absent: "said_today", units: ["ZZ01|12|1"] });
  const a = await svc.view({ student: DENEB, day: TODAY });
  const c = contentOf(a);
  // Hand-written expected value from the rule: 6 + 5 + 6 + 4 = 21 items, for the first section has 6 items in the test of it.
  // Small units that nobody has begun go by their own name (loop.md Q2).
  expect(c.proposal?.units).toEqual(["ZZ01|12|1", "ZZ01|21", "ZZ01|22"]);
  expect(c.proposal?.item_count).toBe(21);
  expect(c.proposal?.after_excuse).toBe("more");

  // After absence "ill": repeats only the same homework.
  svc.seedPastHw(ALTAIR, 1, "2027-01-04", "2027-01-06", 9, 1, -1, { absent: "ill", units: ["ZZ01|12|1"] });
  const ill = await svc.view({ student: ALTAIR, day: TODAY });
  expect(contentOf(ill).proposal?.units).toEqual(["ZZ01|12|1"]);
  expect(contentOf(ill).proposal?.item_count).toBe(6);
  expect(contentOf(ill).proposal?.after_excuse).toBe("same");
}, 15_000);

test("Q19 point 9 & 10: unknown section count says 'at least {n}' (never 0); pace is null below 3 checked >=80% homeworks", async () => {
  const svc = makeService();
  // Only 2 checked homeworks >= 80%: pace must be null and face says nothing about a pace.
  svc.seedPastHw(ALTAIR, 1, "2026-12-23", "2026-12-28", 10, 4, 100);
  svc.seedPastHw(ALTAIR, 2, "2026-12-28", "2026-12-30", 12, 2, 90);
  const a2 = await svc.view({ student: ALTAIR, day: TODAY });
  expect(contentOf(a2).pace).toBeNull();

  // 3rd checked homework >= 80%: pace = (10+12+10)/(4+2+2) = 4 items/day.
  svc.seedPastHw(ALTAIR, 3, "2026-12-30", "2027-01-04", 10, 2, 80);
  const a3 = await svc.view({ student: ALTAIR, day: TODAY });
  expect(contentOf(a3).pace).toBe(4);

  // Unknown item section ZZ01|21|2 chosen alongside known ZZ01|12|1 (10 items): known sum 10, unknownItems true, text omits count for ZZ01|21|2.
  svc.recordSectionItems(ALTAIR, "0099", "ZZ01|12|1", 10);
  const mix = await svc.view({ student: ALTAIR, day: TODAY }, { units: ["ZZ01|12|1", "ZZ01|21|2"] });
  const mc = contentOf(mix);
  expect(mc.item_count).toBe(10);
  expect(mc.unknown_items).toBe(true);
  expect(mc.text).toContain("- Orrery 1-1, Common divisors, Step 1 10문항");
  expect(mc.text).toContain("- Orrery 1-1, Linear equations, Step 2");
  expect(mc.text).not.toContain("Step 2 0문항");

  // Face shows "at least 10 items" and hides pace when pace is null.
  const b = await serviceBench(svc);
  const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
  t.job.edits = { units: ["ZZ01|12|1", "ZZ01|21|2"] };
  await t.job.ask();
  expect(sumOf(t)).toContain("at least 10 items");
  expect(sumOf(t)).toContain("at least 2.5 days of work");
  expect(t.says()).not.toMatch(/\b0 items/);
  b.desk.close();

  const svc2 = makeService();
  svc2.seedPastHw(ALTAIR, 1, "2026-12-28", "2026-12-30", 12, 2, 90);
  const b2 = await serviceBench(svc2);
  const t2 = await b2.tool(ALTAIR, { student: ALTAIR, day: TODAY });
  expect(contentOf(t2.job.answer).pace).toBeNull();
  expect(t2.says()).not.toContain("Pace");
  expect(t2.says()).not.toContain("days of work");
  expect(t2.drawn().filter((n) => Number(n.props.css?.["--light"] ?? 0) > 0)).toEqual([]);
  b2.desk.close();
}, 15_000);

test("Q19 point 1 & 2: existing homework opens whole with its units; taking one out leaves the others; changing due_on rewrites only the first line", async () => {
  const svc = makeService();
  svc.recordSectionItems(VEGA, "0021", "ZZ01|12|1", 8);
  svc.recordSectionItems(VEGA, "0022", "ZZ01|12|2", 10);
  const first = await svc.view({ student: VEGA, day: TODAY }, { units: ["ZZ01|12|1", "ZZ01|12|2"] });
  const p1 = pressSchema.parse({
    ...first.press,
    tap: "tap-hw-whole",
    at: timeAt(10),
    device: "pc",
    saw: first.saw,
    decided: { proposal_by: "nobody", seen: [], options: ["give_homework"], blind: false, on_paper_first: false, expected: "all done", check_on: checkOn("set_homework", TODAY, NEXT_LESSON) },
  });
  expect(svc.send(p1)).toMatchObject({ ok: true });
  const hk = homeworkKey("tap-hw-whole");

  // With `homework` key passed (as face.input does from the board row), existing opens WHOLE with its own units included.
  const whole = await svc.view({ student: VEGA, day: TODAY, homework: hk });
  const wc = contentOf(whole);
  expect(wc.existing).not.toBeNull();
  expect(wc.existing!.key).toBe(hk);
  expect(wc.existing!.decision).toBe(decisionKey("tap-hw-whole"));
  expect(wc.existing!.units_known).toBe(true);
  expect(wc.existing!.units).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  expect(wc.units).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  expect(wc.text).toBe(wc.existing!.text);
  expect(wc.item_count).toBe(18);
  expect(whole.view.presses[0]?.off).toBe("correction_missing");

  // Point 2: changing due_on rewrites the date in the first line and keeps units, lines and count.
  const moved = await svc.view({ student: VEGA, day: TODAY, homework: hk }, { due_on: "2027-01-20" });
  const mc = contentOf(moved);
  expect(mc.due_on).toBe("2027-01-20");
  expect(mc.units).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  expect(mc.item_count).toBe(18);
  expect(mc.text.split("\n")[0]).toBe("- 2027-01-20까지");
  expect(mc.text.split("\n").slice(1)).toEqual(wc.existing!.text.split("\n").slice(1));

  // Taking one line out leaves the other.
  const less = await svc.view({ student: VEGA, day: TODAY, homework: hk }, { units: ["ZZ01|12|1"], correction: "typo" });
  const lc = contentOf(less);
  expect(lc.units).toEqual(["ZZ01|12|1"]);
  expect(lc.item_count).toBe(8);
  expect(lc.text).toContain("Step 1 8문항");
  expect(lc.text).not.toContain("Step 2");
  expect(less.view.presses[0]?.off).toBeUndefined();

  // Without `homework` key, units_known is false and line buttons cannot be pressed.
  const partial = await svc.view({ student: VEGA, day: TODAY });
  expect(contentOf(partial).existing?.units_known).toBe(false);
  const b = await serviceBench(svc);
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  expect(t.off("line:ZZ01|12|1")).toBeDefined();
  expect(t.says()).toContain("could not be read yet");
  b.desk.close();
}, 15_000);

test("Q20 point 3 & 15: only sql_days_ahead lessons are lessons; ordinary days lie behind; next lesson is always first; no_free_day flagged", async () => {
  const svc = makeService();
  const a = await svc.view({ student: VEGA, day: TODAY }, { due_on: "2027-01-20", units: ["ZZ01|12|1"] });
  const c = contentOf(a);
  // Tue 2027-01-12 has no row in sql_days_ahead -> ordinary, NOT lesson!
  const tue = c.days.find((d) => d.day === "2027-01-12");
  expect(tue?.what).toBe("ordinary");
  expect(c.days.find((d) => d.day === CLOSED_DAY)?.what).toBe("closed");
  expect(c.days.find((d) => d.day === NEXT_LESSON)?.what).toBe("lesson");

  // Point 15: next lesson is ALWAYS first in due_choices even when another due day is selected.
  expect(c.due_choices[0]?.day).toBe(NEXT_LESSON);
  expect(c.due_choices[0]?.what).toBe("lesson");
  expect(c.due_choices[0]?.is_next).toBe(true);
  // Every lesson comes before every ordinary day.
  const firstOrdinaryIdx = c.due_choices.findIndex((d) => d.what === "ordinary");
  const lastLessonIdx = c.due_choices.findLastIndex((d) => d.what === "lesson");
  expect(firstOrdinaryIdx).toBeGreaterThan(lastLessonIdx);
  // Tue 2027-01-12 has 0 free days between Mon Jan 11 and Tue Jan 12 -> no_free_day is true.
  const tueChoice = c.due_choices.find((d) => d.day === "2027-01-12");
  expect(tueChoice?.no_free_day).toBe(true);
  // Closed day is never offered as a due choice.
  expect(c.due_choices.some((d) => d.day === CLOSED_DAY)).toBe(false);

  // The face tells lesson, ordinary and closed day apart, and says "No free day before this" when Tue 2027-01-12 is pressed.
  const b = await serviceBench(svc);
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  expect(nameOf(t, "day:2027-01-12")).toContain("Ordinary day");
  expect(nameOf(t, `day:${CLOSED_DAY}`)).toContain("Closed");
  expect(nameOf(t, `day:${NEXT_LESSON}`)).toContain("due");
  expect(t.says()).not.toContain("No free day before this");
  t.press("day:2027-01-12");
  expect(t.says()).toContain("No free day before this");
  b.desk.close();
}, 15_000);

test("Q20 point 3, 4 & 14: set_day goes through the face, ends in store, updates next_lesson/free_days/due_on via reread, and foot speaks only of homework", async () => {
  const svc = makeService();
  const b = await serviceBench(svc);
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.look();
  // Set ordinary Tue 2027-01-12 as extra_lesson for this pupil through the face.
  expect(t.press("day:2027-01-12")).toBe("");
  expect(t.press("set-day:2027-01-12:extra_lesson")).toBe("");
  await until(() => b.sent.some((p) => p.do === "set_day"));
  // Parents read the label: never the word of the page.
  expect(b.sent.find((p) => p.do === "set_day")).toMatchObject({ label: "보강" });
  await until(() => contentOf(t.job.answer).next_lesson === "2027-01-12");
  expect(contentOf(t.job.answer).free_days).toBe(0);
  expect(contentOf(t.job.answer).due_on).toBe("2027-01-12");
  // Point 14: foot does NOT say "Kept" for set_day; the day section shows its own word.
  expect(t.stand().is).not.toBe("kept");
  expect(t.says()).toContain("Day updated");
  // Store actually holds the calendar_day change.
  expect(svc.m.get("calendar_day", `2027-01-12|${VEGA}`)?.props["kind"]).toBe("extra_lesson");

  // Close and reopen in a fresh bench (simulating full close/reopen): "As usual" takes back what he set by mistake.
  b.desk.show(null);
  b.desk.close();
  const b2 = await serviceBench(svc);
  const t2 = await b2.tool(VEGA, { student: VEGA, day: TODAY });
  expect(t2.press("day:2027-01-12")).toBe("");
  expect(t2.press("set-day:2027-01-12:as_usual")).toBe("");
  await until(() => contentOf(t2.job.answer).next_lesson === NEXT_LESSON);
  expect(contentOf(t2.job.answer).free_days).toBe(5);
  expect(contentOf(t2.job.answer).days.find((d) => d.day === "2027-01-12")?.what).toBe("ordinary");
  expect(svc.m.get("calendar_day", `2027-01-12|${VEGA}`)?.props["kind"]).toBe("as_usual");
  b2.desk.close();
}, 15_000);

test("Q19 point 6: custom typed text stays on line/day press; exact line removed; unparsed text sends no units and unknown count", async () => {
  const svc = makeService();
  svc.recordSectionItems(VEGA, "0031", "ZZ01|12|1", 8);
  svc.recordSectionItems(VEGA, "0032", "ZZ01|12|2", 10);
  const b = await serviceBench(svc);
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.look();
  // Custom text with matching lines.
  t.job.set({ text: `- ${NEXT_LESSON}까지\n- Common divisors, Step 1 8문항\n- Common divisors, Step 2 10문항` });
  await until(() => t.job.ready);
  expect(contentOf(t.job.answer).units).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  expect(contentOf(t.job.answer).item_count).toBe(18);
  // Changing due day rewrites only the first line date, keeping custom lines/units/count.
  expect(t.press(`day:${NEXT_LESSON}`)).toBe("");
  expect(t.press("due:2027-01-20")).toBe("");
  await until(() => t.job.ready);
  expect(t.job.edits["text"]).toBe("- 2027-01-20까지\n- Common divisors, Step 1 8문항\n- Common divisors, Step 2 10문항");
  // Pressing a matching line removes ONLY that line word for word.
  expect(t.press("line:ZZ01|12|2")).toBe("");
  await until(() => t.job.ready);
  expect(t.job.edits["text"]).toBe("- 2027-01-20까지\n- Common divisors, Step 1 8문항");
  expect(contentOf(t.job.answer).units).toEqual(["ZZ01|12|1"]);
  expect(contentOf(t.job.answer).item_count).toBe(8);

  // Free prose text: never deleted on line press, tells him the text is his now, sends NO units and unknown count.
  const prose = "- 2027-01-20까지\n- 오늘 나눠 준 프린트 다시 풀어오기";
  t.job.set({ text: prose });
  await until(() => t.job.ready);
  const pc = contentOf(t.job.answer);
  expect(pc.units).toEqual([]);
  expect(pc.unknown_items).toBe(true);
  expect(pc.text_unparsed).toBe(true);
  expect(pc.item_count).toBe(0);
  expect(sumOf(t)).toContain("Items unknown");
  // Modified matching line label: keeps his text and shows notice.
  const modText = "- 2027-01-20까지\n- Common divisors, Step 1 (홀수만)";
  t.job.set({ text: modText });
  await until(() => t.job.ready);
  t.press("line:ZZ01|12|1");
  expect(t.job.edits["text"]).toBe(modText);
  expect(t.says()).toContain("This text is yours now");
  b.desk.close();
}, 15_000);

test("Q19 point 5: 'Give this homework' is off while draft is not ready, and pressed while typing waits for the last letter", async () => {
  const svc = makeService();
  const b = await serviceBench(svc);
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.look();
  // Start typing: draft is no longer ready -> button is off and says "Being made ready".
  t.job.set({ text: `- ${NEXT_LESSON}까지\n- Common divisors, Step 1 8문항` }, true);
  expect(t.job.ready).toBe(false);
  expect(t.off("does:give_homework")).toBe("Being made ready");
  // Invoke handler directly (racing click before button re-renders) while typing, then type one more change.
  face.presses!["set_homework"]!(t.job);
  expect(b.sent).toEqual([]);
  const finalText = `- ${NEXT_LESSON}까지\n- Common divisors, Step 2 10문항`;
  t.job.set({ text: finalText }, true);
  await until(() => t.job.said !== undefined);
  letGo(b);
  await until(() => b.sent.some((p) => p.do === "set_homework"));
  const sentHw = b.sent.find((p): p is Extract<Press, { do: "set_homework" }> => p.do === "set_homework")!;
  expect(sentHw.text).toBe(finalText);
  expect(b.sent.filter((p) => p.do === "set_homework")).toHaveLength(1);
  b.desk.close();
}, 15_000);

test("Q20 point 7 & 14: choose_next correction goes through the face, asks reason (R7), carries supersedes+correction, and ends in store", async () => {
  const svc = makeService();
  const b = await serviceBench(svc);
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.look();
  // 1st choose_next: ZZ01|21|1 -> kept in store, foot does NOT say "Kept".
  expect(begin(t, "ZZ01|21|1")).toBe("");
  await until(() => b.sent.some((p) => p.do === "choose_next"));
  await until(() => contentOf(t.job.answer).at_unit === "ZZ01|21|1");
  expect(t.stand().is).not.toBe("kept");
  expect(t.says()).toContain("Next unit updated");
  const firstNext = b.sent.find((p): p is Extract<Press, { do: "choose_next" }> => p.do === "choose_next")!;
  // Earlier unit ZZ01|12|1 is STILL in the list.
  expect(contentOf(t.job.answer).order.some((u) => u.key === "ZZ01|12|1")).toBe(true);
  // 2nd choose_next on earlier unit: asks reason (required, NO press sent yet!).
  expect(begin(t, "ZZ01|12|1")).toBe("");
  expect(b.desk.why?.is).toBe("correction");
  expect(b.desk.why?.required).toBe(true);
  expect(b.sent.filter((p) => p.do === "choose_next")).toHaveLength(1);
  // Cancelling with never_mind sends nothing and says nothing changed.
  b.desk.cancelWhy();
  expect(b.sent.filter((p) => p.do === "choose_next")).toHaveLength(1);
  expect(t.job.stopped).toBe("nothing_changed_back");
  // Press again and choose reason "typo" -> sends supersedes + correction and updates store!
  expect(begin(t, "ZZ01|12|1")).toBe("");
  expect(b.desk.why?.is).toBe("correction");
  b.desk.because("typo");
  await until(() => b.sent.filter((p) => p.do === "choose_next").length === 2);
  const secondNext = b.sent.filter((p): p is Extract<Press, { do: "choose_next" }> => p.do === "choose_next")[1]!;
  expect(secondNext.unit).toBe("ZZ01|12|1");
  expect(secondNext.decided.supersedes).toBe(decisionKey(firstNext.tap));
  expect(secondNext.decided.correction).toBe("typo");
  expect((svc.m.get("student_book", `${VEGA}|ZZ01`)?.props["at_unit"] as { native_key: string }).native_key).toBe("ZZ01|12|1");
  b.desk.close();
}, 15_000);

test("Q20 point 1 & 7: homework correction goes through the face, asks reason without 5s timer, carries supersedes+correction, and ends in store", async () => {
  const svc = makeService();
  svc.recordSectionItems(VEGA, "0041", "ZZ01|12|1", 8);
  svc.recordSectionItems(VEGA, "0042", "ZZ01|12|2", 10);
  const b = await serviceBench(svc);
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.look();
  t.job.set({ units: ["ZZ01|12|1", "ZZ01|12|2"] });
  await until(() => t.job.ready);
  expect(t.press("does:give_homework")).toBe("");
  b.desk.because();
  expect(b.sent).toEqual([]);
  letGo(b);
  await until(() => b.sent.some((p) => p.do === "set_homework"));
  const firstHw = b.sent.find((p): p is Extract<Press, { do: "set_homework" }> => p.do === "set_homework")!;
  expect(svc.m.get("homework", homeworkKey(firstHw.tap))).not.toBeNull();
  // Reopen with homework key (as bench does once homework row exists).
  b.desk.show(null);
  const t2 = await b.tool(VEGA, { student: VEGA, day: TODAY, homework: homeworkKey(firstHw.tap) });
  t2.look();
  expect(contentOf(t2.job.answer).units).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  // Remove one line -> leaves the other.
  expect(t2.press("line:ZZ01|12|2")).toBe("");
  await until(() => t2.job.ready);
  expect(contentOf(t2.job.answer).units).toEqual(["ZZ01|12|1"]);
  // Press Give -> frame asks correction reason (sends nothing yet).
  expect(t2.press("does:give_homework")).toBe("");
  expect(b.desk.why?.is).toBe("correction");
  expect(b.desk.why?.required).toBe(true);
  expect(b.sent.filter((p) => p.do === "set_homework")).toHaveLength(1);
  b.desk.because("changed_mind");
  letGo(b);
  await until(() => b.sent.filter((p) => p.do === "set_homework").length === 2);
  const secondHw = b.sent.filter((p): p is Extract<Press, { do: "set_homework" }> => p.do === "set_homework")[1]!;
  expect(secondHw.units).toEqual(["ZZ01|12|1"]);
  expect(secondHw.item_count).toBe(8);
  expect(secondHw.decided.supersedes).toBe(decisionKey(firstHw.tap));
  expect(secondHw.decided.correction).toBe("changed_mind");
  expect(svc.m.get("homework", homeworkKey(secondHw.tap))).not.toBeNull();
  b.desk.close();
}, 15_000);

test("Q20 point 11: open items of a second book stand under that book's name with its own labels, never as a key, and can be chosen", async () => {
  const svc = makeService();
  // Give Vega a second in-use book ZZ02 ("Lantern 1-1") and record an open item on ZZ02|10|1.
  const res = svc.m.batch({
    request_id: "tap-second-book",
    actions: [
      { request_id: "1", action_type: "give_book", parameters: { this: ref("student_book", studentBookKey(VEGA, "ZZ02")), student: ref("student", VEGA), edition: ref("book_edition", "ZZ02"), role: "review", from_on: "2026-11-02" } },
      { request_id: "2", action_type: "record_sitting", parameters: { this: ref("sitting", "lms:920000000099"), student: ref("student", VEGA), label: "Review all", kind: "section", source: "lms", section: ref("book_unit", "ZZ02|10|1"), date_state: "known", taken_on: "2027-01-06", read_at: timeAt(0), try_state: "first", items_total: 5, items_wrong: 1, grading: "graded" } },
      { request_id: "3", action_type: "record_answer", parameters: { this: ref("attempt_item", answerKey("lms:920000000099", 1)), student: ref("student", VEGA), sitting: ref("sitting", "lms:920000000099"), item: ref("item", "900000004001"), section: ref("book_unit", "ZZ02|10|1"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
    ],
  }, timeAt(0));
  expect(res.ok).toBe(true);

  const a = await svc.view({ student: VEGA, day: TODAY }, { units: ["ZZ02|10|1"] });
  const c = contentOf(a);
  const line = c.lines.find((l) => l.unit === "ZZ02|10|1");
  expect(line).toBeDefined();
  expect(line!.book_label).toBe("Lantern 1-1");
  expect(line!.label).toContain("Lantern 1-1");
  expect(line!.label).toContain("All of it");
  expect(line!.label).not.toContain("ZZ02|10|1");
  expect(line!.items).toBe(1);
  expect(c.units).toEqual(["ZZ02|10|1"]);
  expect(c.text).toContain("Lantern 1-1");
  expect(c.text).not.toContain("ZZ02|10|1");
  expect(a.view.presses[0]?.off).toBeUndefined();
}, 15_000);

test("Q20 text width limit (> 400 width refused), closed day refused, before given refused, and book_not_in_use stays separate from homework", async () => {
  const { m, view } = makeService();
  const wideText = `- ${NEXT_LESSON}까지\n- ${"가".repeat(195)}`;
  expect(wideText.length).toBeLessThan(TEXT_LIMIT);
  expect(textWidth(wideText)).toBeGreaterThan(TEXT_LIMIT);
  expect((await view({ student: VEGA, day: TODAY }, { text: wideText })).view.presses[0]?.off).toBe("text_too_long");
  expect((await view({ student: VEGA, day: TODAY }, { due_on: CLOSED_DAY, units: ["ZZ01|12|2"] })).view.presses[0]?.off).toBe("due_on_closed_day");
  expect((await view({ student: VEGA, day: TODAY }, { due_on: TODAY, units: ["ZZ01|12|2"] })).view.presses[0]?.off).toBe("due_before_given");

  m.batch({
    request_id: "tap-end-vega-book",
    actions: [{ request_id: "1", action_type: "end_book", parameters: { this: ref("student_book", `${VEGA}|ZZ01`), state: "finished", until_on: TODAY } }],
  }, timeAt(5));
  const noBook = await view({ student: VEGA, day: TODAY }, { text: `- ${NEXT_LESSON}까지\n- 복습` });
  expect(contentOf(noBook).book_error).toBe("book_not_in_use");
  expect(noBook.view.presses[0]?.off).toBeUndefined();
}, 15_000);

test("Q19 unconditional line toggle asserts exact units, text, and count sent; one leave_out key (point 12 & 17) taken back by one press", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  expect(t.job.ready).toBe(true);
  await filled(t);
  // All that the plain sheets of the view would show stands in the drawing: the text to the letter, every section, every day, the last three.
  expect(slipOf(t)).toBe(contentOf(t.job.answer).text);
  for (const l of contentOf(t.job.answer).lines.filter((x) => !x.beside)) expect(nameOf(t, `line:${l.unit}`)).toContain(l.label);
  // The small unit that is proposed whole lies on the way as its sections, and not once more as a slip beside them.
  expect(contentOf(t.job.answer).lines.filter((l) => l.beside).map((l) => l.unit)).toEqual(["ZZ01|12"]);
  expect(t.off("line:ZZ01|12")).toBe("not there");
  for (const d of contentOf(t.job.answer).days) expect(t.off(`day:${d.day}`)).toBeUndefined();
  for (const p of contentOf(t.job.answer).past) expect(t.says()).toContain(p.excused ? "excused" : `${p.done_percent}%`);
  // One slip of the thumb reaches no other beginning: the names among the sections are no keys, and the list lies under its lid.
  expect(t.drawn().filter((n) => String(n.props["data-press"]).startsWith("next:"))).toEqual([]);
  t.press("where-next");
  t.press("whole-book");
  for (const u of contentOf(t.job.answer).order) expect(t.off(`next:${u.key}`)).not.toBe("not there");
  t.press("whole-book");
  t.press("where-next");
  t.look();

  // Unconditional toggles on line:ZZ01|12|2. The whole unit is proposed, both sections of it lie chosen.
  expect(contentOf(t.job.answer).units).toEqual(["ZZ01|12"]);
  expect(chosenOf(t)).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  expect(t.off("line:ZZ01|12|2")).toBeUndefined();
  expect(t.press("line:ZZ01|12|2")).toBe("");
  await until(() => t.job.ready);
  expect(contentOf(t.job.answer).units).toEqual(["ZZ01|12|1"]);
  expect(t.press("line:ZZ01|12|2")).toBe("");
  await until(() => t.job.ready);
  expect(contentOf(t.job.answer).units).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  expect(contentOf(t.job.answer).item_count).toBe(18);
  expect(t.press("line:ZZ01|12|2")).toBe("");
  await until(() => t.job.ready);
  expect(contentOf(t.job.answer).units).toEqual(["ZZ01|12|1"]);
  expect(contentOf(t.job.answer).item_count).toBe(8);

  // Give homework (toggling off then back to 8 items).
  expect(t.press("does:give_homework")).toBe("");
  if (b.desk.why) b.desk.because("no_time");
  letGo(b);
  await until(() => b.sent.some((p) => p.do === "set_homework"));
  const sentHw = b.sent.find((p): p is Extract<Press, { do: "set_homework" }> => p.do === "set_homework")!;
  expect(sentHw.units).toEqual(["ZZ01|12|1"]);
  expect(sentHw.item_count).toBe(8);
  expect(sentHw.decided).toMatchObject({ proposed: { units: ["ZZ01|12"], item_count: 18 }, reason_code: "no_time" });
  expect(sentHw.text).toBe(`- ${NEXT_LESSON}까지\n- Orrery 1-1, Common divisors, Step 1 8문항`);
  b.desk.close();

  // Point 12 & 17: ONE key (stand:leave_out), never a duplicate does:no_homework.
  const c = await bench({ faces: [face], kinds: [nextTime] });
  const t2 = await c.tool(VEGA, { student: VEGA, day: TODAY });
  t2.look();
  expect(t2.off("does:no_homework")).toBe("not there");
  expect(t2.press("stand:leave_out")).toBe("");
  await until(() => c.sent.some((p) => p.do === "leave_out"));
  expect(c.sent.find((p) => p.do === "leave_out")).toMatchObject({
    do: "leave_out",
    what: "homework",
    object: `${VEGA}|${TODAY}`,
    student: VEGA,
    on: TODAY,
    in_force: true,
  });
  // Reopening while declined disables "Give this homework" and offers one-press take-back.
  const t3 = await c.tool(VEGA, { student: VEGA, day: TODAY });
  expect(t3.off("does:give_homework")).toBe("No homework for this lesson");
  expect(t3.press("undo-declined")).toBe("");
  await until(() => c.sent.some((p) => p.do === "leave_out" && !p.in_force));
  expect(c.desk.isLeft("homework", `${VEGA}|${TODAY}`)).toBe(false);
  c.desk.close();

  // After homework is given (input.homework set), leave_out is NOT offered.
  const d = await bench({ faces: [face], kinds: [nextTime] });
  const t4 = await d.tool(VEGA, { student: VEGA, day: TODAY, homework: homeworkKey("tap-given") });
  expect(t4.off("stand:leave_out")).toBe("not there");
  d.desk.close();
}, 15_000);

test("Q89 point 8 & 18: hidden proposal shows neither total nor lines; Fill ends hiding (blind: false); stopped rule shows nothing and button off", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  b.page.jobs.beside.proposals = [{
    object: `student:${VEGA}`,
    rule: "homework_amount@1",
    value: { units: ["ZZ01|12|2"], item_count: 10 },
    reason: "homework_amount",
    hidden: true,
  }];
  b.page.jobs.tellBeside();
  const t: Tool = await b.tool(VEGA, { student: VEGA, day: TODAY });
  expect(t.says()).toContain("Choose first, my proposal comes after");
  // Hidden proposal shows NO amount, lights no evening, marks no section, and disables the main key.
  expect(sumOf(t)).not.toContain("items");
  expect(chosenOf(t)).toEqual([]);
  expect(slipOf(t)).toBe("");
  expect(t.off("does:give_homework")).toBe("Choose first, my proposal comes after");
  t.look();
  expect(t.press("fill")).toBe("");
  await until(() => t.job.ready);
  t.look();
  expect(t.off("does:give_homework")).toBeUndefined();
  expect(t.press("does:give_homework")).toBe("");
  letGo(b);
  await until(() => b.sent.some((p) => p.do === "set_homework"));
  const afterFill = b.sent.find((p): p is Extract<Press, { do: "set_homework" }> => p.do === "set_homework")!;
  expect(afterFill.decided.blind).toBe(false);
  b.desk.close();

  // Choosing a line BEFORE seeing the hidden proposal sends blind: true.
  const bBlind = await bench({ faces: [face], kinds: [nextTime] });
  bBlind.page.jobs.beside.proposals = [{
    object: `student:${VEGA}`,
    rule: "homework_amount@1",
    value: { units: ["ZZ01|12|2"], item_count: 10 },
    reason: "homework_amount",
    hidden: true,
  }];
  bBlind.page.jobs.tellBeside();
  const tb = await bBlind.tool(VEGA, { student: VEGA, day: TODAY });
  tb.look();
  expect(tb.press("line:ZZ01|12|1")).toBe("");
  await until(() => tb.job.ready);
  expect(tb.press("does:give_homework")).toBe("");
  if (bBlind.desk.why) bBlind.desk.because("no_time");
  letGo(bBlind);
  await until(() => bBlind.sent.some((p) => p.do === "set_homework"));
  const blindSent = bBlind.sent.find((p): p is Extract<Press, { do: "set_homework" }> => p.do === "set_homework")!;
  expect(blindSent.decided.blind).toBe(true);
  bBlind.desk.close();

  // Stopped rule: no line chosen, no total, button off.
  const c = await bench({ faces: [face], kinds: [nextTime] });
  c.page.jobs.beside.rules_stopped = [{
    rule: "homework_amount",
    revision: "1",
    version: "1",
    fault: "wrong_done",
    at: timeAt(0),
  }];
  c.page.jobs.tellBeside();
  const t2 = await c.tool(VEGA, { student: VEGA, day: TODAY });
  expect(t2.says()).toContain("Proposal rule stopped");
  expect(sumOf(t2)).not.toContain("items");
  expect(chosenOf(t2)).toEqual([]);
  expect(t2.off("does:give_homework")).toBe("Choose at least one line or write homework");
  c.desk.close();
}, 15_000);

test("Q12 point 16: waits from today's record row until homework is given or declined; ignores records of other days", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  const vega = b.desk.pupils().find((p) => p.key === VEGA)!;
  const rec = (day: string): BoardRow => ({ part: "record", student: VEGA, key: recordKey(VEGA, day), revision: "r1", about: "", label: day, state: "draft", kind: "Y", day, n: 1, text: "", early: 0, copied: 0, was: "" });
  const hw = (day: string): BoardRow => ({ part: "homework", student: VEGA, key: `h-${day}`, revision: "r1", about: "d-1", label: "hw", state: "given", kind: "", day, n: 8, text: "", early: 0, copied: 0, was: "" });

  // No record row for today -> nothing waits.
  expect(waitingFor(b.desk, face, { ...vega, rest: [rec("2027-01-10"), rec("2027-01-12")] })).toEqual([]);
  // Record row for today, no future homework -> waits!
  expect(waitingFor(b.desk, face, { ...vega, rest: [rec(TODAY)] })).toHaveLength(1);
  // Future homework given -> no longer waits!
  expect(waitingFor(b.desk, face, { ...vega, rest: [rec(TODAY), hw(NEXT_LESSON)] })).toEqual([]);
  // Declined for today -> no longer waits!
  b.desk.leave("homework", `${VEGA}|${TODAY}`, VEGA, true);
  expect(waitingFor(b.desk, face, { ...vega, rest: [rec(TODAY)] })).toEqual([]);
  b.desk.close();
});

test("Q19 face: nothing is pressed before the draft is read", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  b.page.jobs.reading = true;
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  expect(t.job.reading).toBe(true);
  expect(t.off("does:give_homework")).toBeDefined();
  expect(t.press("does:give_homework")).not.toBe("");
  expect(b.sent).toEqual([]);
  b.desk.close();
});

test("Q18 the stop on the way: one press takes all up to there, the stop comes off, one in the middle can stay out", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.job.set({ units: [] });
  await until(() => t.job.ready);
  expect(chosenOf(t)).toEqual([]);
  expect(t.off("does:give_homework")).toBe("Choose at least one line or write homework");
  const units = contentOf(t.job.answer).lines.filter((l) => !l.beside).map((l) => l.unit), last = units.at(-1)!;
  // Up to the last one, and the slip says so before the draft is back.
  t.press(`line:${last}`);
  expect(chosenOf(t)).toEqual(units);
  const early = slipOf(t);
  await until(() => t.job.ready);
  expect(slipOf(t)).toBe(early);
  expect(contentOf(t.job.answer).units).toEqual(units);
  // A long press leaves out this one alone; a press on it puts it in again.
  const plate = (u: string) => t.drawn().find((n) => n.props["data-press"] === `line:${u}`)!;
  plate(units[0]!).props.hold!();
  await until(() => t.job.ready);
  expect(chosenOf(t)).toEqual(units.slice(1));
  t.press(`line:${units[0]}`);
  await until(() => t.job.ready);
  // The first one is the new end; pressed again it comes off.
  t.press(`line:${units[0]}`);
  await until(() => t.job.ready);
  expect(chosenOf(t)).toEqual([units[0]!]);
  t.press(`line:${units[0]}`);
  await until(() => t.job.ready);
  expect(chosenOf(t)).toEqual([]);
  b.desk.close();
});

test("Q19 his sentence outlives every press on a section and a day, adds no number whatever numbers are in it but leaves the sum a lower bound (R96), and asks no reason by itself", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  const sets = () => b.sent.filter((q): q is Extract<Press, { do: "set_homework" }> => q.do === "set_homework");
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await filled(t);
  for (const words of ["Always write your working", "하루에 3문항씩 풀어 오세요", "Step 2, 10문항은 다음에"]) {
    say(t, words);
    await until(() => t.job.ready);
    // Whether his words ask for more, no code can tell: 18 is what it is at least.
    expect(sumOf(t)).toContain("at least 18 items");
    expect(chosenOf(t)).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  }
  // The proposal with one sentence more is the proposal: nobody asks him why.
  expect(t.press("does:give_homework")).toBe("");
  expect(b.desk.why).toBeNull();
  letGo(b);
  await until(() => sets().length === 1);
  expect(sets()[0]).toMatchObject({ units: ["ZZ01|12"], item_count_known: 18 });
  expect(sets()[0]).not.toHaveProperty("item_count");
  expect(sets()[0]!.text).toContain("Step 2, 10문항은 다음에");

  // Sections and days pressed after it: the sentence stays the last line, and only the sections count.
  const u = await b.tool(DENEB, { student: DENEB, day: TODAY });
  u.job.set({ units: ["ZZ01|12|1"] });
  await until(() => u.job.ready);
  say(u, "하루에 3문항씩 풀어 오세요");
  await until(() => u.job.ready);
  const had = chosenOf(u), all = contentOf(u.job.answer).lines.filter((l) => !l.beside), next = all.find((l) => !had.includes(l.unit))!;
  u.press(`line:${next.unit}`);
  await until(() => u.job.ready);
  u.press(`day:${NEXT_LESSON}`);
  u.press("due:2027-01-20");
  await until(() => u.job.ready);
  const lines = slipOf(u).split("\n"), sum = contentOf(u.job.answer).lines.filter((l) => chosenOf(u).includes(l.unit)).reduce((n, l) => n + (l.items ?? 0), 0);
  expect(lines[0]).toBe("- 2027-01-20까지");
  expect(lines.at(-1)).toBe("- 하루에 3문항씩 풀어 오세요");
  expect(u.press("does:give_homework")).toBe("");
  // Section by section it is the whole unit that was proposed: nobody asks him why.
  expect(b.desk.why).toBeNull();
  letGo(b);
  await until(() => sets().length === 2);
  expect(sets()[1]).toMatchObject({ units: [...had, next.unit], item_count_known: sum });
  expect(sets()[1]).not.toHaveProperty("item_count");

  // The sentence taken out again before giving: the text is the one that the sections make.
  const t2 = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
  t2.job.set({ units: ["ZZ01|12|1"] });
  await until(() => t2.job.ready);
  const made = slipOf(t2);
  say(t2, "x"); say(t2, "");
  await until(() => t2.job.ready);
  expect(slipOf(t2)).toBe(made);
  expect(t2.job.edits["text"]).toBeUndefined();
  // A section in words of his own is no sentence: its amount nobody has counted, and the page says so.
  const other = contentOf(t2.job.answer).lines.find((l) => !chosenOf(t2).includes(l.unit) && !l.beside)!;
  t2.job.set({ text: `${made}\n- ${other.label} (홀수만)` });
  await until(() => t2.job.ready);
  expect(sumOf(t2)).toContain("at least 8 items");
  b.desk.close();
});

test("R96 the page says and gives what the contract read: exact, at least or unknown, and the same again out of the store", async () => {
  const S1 = "- Common divisors, Step 1 8문항", S2 = "- Common divisors, Step 2 10문항", U1 = "ZZ01|12|1", U2 = "ZZ01|12|2";
  const cases: { body: string[]; units: string[]; lines: number[]; count: number; unknown: boolean; says: string }[] = [
    { body: [S1, S2], units: [U1, U2], lines: [0, 1], count: 18, unknown: false, says: "18 items" },
    { body: [S1, "- 메모: 계산 과정 쓰기", S2], units: [U1, U2], lines: [0, 2], count: 18, unknown: true, says: "at least 18 items" },
    { body: [S1, "- 오늘 나눠 준 프린트"], units: [U1], lines: [0], count: 8, unknown: true, says: "at least 8 items" },
    { body: [S1, "- 하루에 3문항씩 풀어 오세요"], units: [U1], lines: [0], count: 8, unknown: true, says: "at least 8 items" },
    { body: ["- 오늘 나눠 준 프린트"], units: [], lines: [], count: 0, unknown: true, says: "Items unknown" },
  ];
  for (const row of cases) {
    const svc = makeService(), b = await serviceBench(svc), name = row.body.join(" / "), text = [`- ${NEXT_LESSON}까지`, ...row.body].join("\n");
    const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
    t.look();
    t.job.set({ text });
    // The page says it at once, and the draft that comes back says the same.
    expect(t.job.ready, name).toBe(false);
    const early = sumOf(t);
    expect(early.startsWith(row.says), `${name}: ${early}`).toBe(true);
    await until(() => t.job.ready);
    expect(sumOf(t), name).toBe(early);
    const typed = contentOf(t.job.answer);
    expect(typed, name).toMatchObject({ units: row.units, item_count: row.count, unknown_items: row.unknown, text_unparsed: row.unknown });
    expect(typed.parts.map((p) => p.line), name).toEqual(row.lines);
    expect(t.press("does:give_homework"), name).toBe("");
    letGo(b);
    await until(() => t.job.said?.how === "kept" && t.job.ready);
    const p = b.sent.find((q): q is Extract<Press, { do: "set_homework" }> => q.do === "set_homework")!;
    expect([p.units, p.parts ?? [], p.item_count, p.item_count_known], name).toEqual([row.units, typed.parts, row.unknown ? undefined : row.count, row.unknown ? row.count : undefined]);
    // Out of the store, and the same text typed once more over it.
    const input = { student: ALTAIR, day: TODAY, homework: homeworkKey(p.tap) };
    for (const edits of [{}, { text }]) {
      const c = contentOf(await svc.view(input, edits));
      expect([c.units, c.parts, c.item_count, c.unknown_items], name).toEqual([typed.units, typed.parts, typed.item_count, typed.unknown_items]);
    }
    const u = await b.tool(ALTAIR, input);
    expect(sumOf(u).startsWith(row.says), `${name}: ${sumOf(u)}`).toBe(true);
    b.desk.close();
  }
}, 15_000);

test("K9.9 an amount nobody knows goes out as known and unknown, and comes back from the store as 'at least', never as 0", async () => {
  const svc = makeService();
  svc.recordSectionItems(ALTAIR, "0101", "ZZ01|12|1", 10);
  const b = await serviceBench(svc), sets = () => b.sent.filter((q): q is Extract<Press, { do: "set_homework" }> => q.do === "set_homework");
  const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
  t.look();
  // Nobody has counted Step 2 of the next unit.
  t.job.set({ units: ["ZZ01|12|1", "ZZ01|21|2"] });
  await until(() => t.job.ready);
  expect(sumOf(t)).toContain("at least 10 items");
  expect(t.press("does:give_homework")).toBe("");
  b.desk.because();
  letGo(b);
  await until(() => sets().length === 1 && t.job.said?.how === "kept" && t.job.ready);
  expect(sets()[0]).toMatchObject({ units: ["ZZ01|12|1", "ZZ01|21|2"], item_count_known: 10 });
  expect(sets()[0]).not.toHaveProperty("item_count");
  expect(sumOf(t)).toContain("at least 10 items");
  const key = homeworkKey(sets()[0]!.tap), stored = svc.m.get("homework", key)!;
  expect(stored.props["item_count"]).toBeUndefined();
  expect(stored.props["item_count_known"]).toBe(10);

  // Read again out of the store: by its key, and from the row of the board alone, which says only -1.
  const whole = contentOf(await svc.view({ student: ALTAIR, day: TODAY, homework: key }));
  expect(whole).toMatchObject({ item_count: 10, unknown_items: true, existing: { item_count: 10, unknown_items: true, units_known: true } });
  expect(contentOf(await svc.view({ student: ALTAIR, day: TODAY })).existing).toMatchObject({ item_count: 10, unknown_items: true, units_known: false });
  const u = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY, homework: key });
  expect(sumOf(u)).toContain("at least 10 items");
  // Corrected to what is counted, the total is a total again.
  u.press("line:ZZ01|21|2");
  await until(() => u.job.ready);
  expect(u.says()).toContain("Given: at least 10 items");
  expect(u.press("does:give_homework")).toBe("");
  expect(b.desk.why?.was).toBe("at least 10 items");
  b.desk.because("typo");
  letGo(b);
  await until(() => sets().length === 2 && u.job.said?.how === "kept");
  expect(sets()[1]).toMatchObject({ units: ["ZZ01|12|1"], item_count: 10 });
  expect(sets()[1]).not.toHaveProperty("item_count_known");
  b.desk.close();

  // A former one: checked, it stands among the last three as "at least", and no pace is made of it.
  const old = makeService();
  for (const [n, given, due] of [[1, "2026-12-21", "2026-12-23"], [2, "2026-12-23", "2026-12-28"]] as const) old.seedPastHw(ALTAIR, n, given, due, 12, 2, 100);
  old.seedPastHw(ALTAIR, 3, "2026-12-28", "2026-12-30", undefined, 2, 100, { known: 9 });
  const c = contentOf(await old.view({ student: ALTAIR, day: TODAY }));
  expect(c.past[0]).toMatchObject({ item_count: 9, unknown_items: true });
  expect(c.pace).toBeNull();
  const b2 = await serviceBench(old), t2 = await b2.tool(ALTAIR, { student: ALTAIR, day: TODAY });
  expect(t2.says()).toContain("12/30 at least 9 items");
  expect(t2.says()).not.toMatch(/-1 items|\b0 items/);
  b2.desk.close();

  // The invented class answers as the store does.
  const inv = await bench({ faces: [face], kinds: [nextTime] }), v = await inv.tool(VEGA, { student: VEGA, day: TODAY });
  v.job.set({ text: `- ${NEXT_LESSON}까지\n- 오늘 나눠 준 프린트` });
  await until(() => v.job.ready);
  expect(v.press("does:give_homework")).toBe("");
  inv.desk.because();
  letGo(inv);
  await until(() => v.job.said?.how === "kept" && v.job.ready);
  const p = inv.sent.find((q): q is Extract<Press, { do: "set_homework" }> => q.do === "set_homework")!, again = await inv.tool(VEGA, { student: VEGA, day: TODAY, homework: homeworkKey(p.tap) });
  expect(p.item_count).toBeUndefined();
  expect(p.item_count_known).toBe(0);
  expect(contentOf(again.job.answer).existing).toMatchObject({ item_count: 0, unknown_items: true });
  expect(sumOf(again)).toContain("Items unknown");
  inv.desk.close();
}, 15_000);

test("R92, R7 the whole way of a correction: six seconds, stored, changed in the drawer, asked why, stored again", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  const sets = () => b.sent.filter((q): q is Extract<Press, { do: "set_homework" }> => q.do === "set_homework");
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  // The proposal is hidden from him by the draw, so he chooses first.
  t.press("line:ZZ01|12|1");
  await until(() => t.job.ready);
  expect(t.press("does:give_homework")).toBe("");
  // He chose otherwise than the hidden guess, so the reason is asked, and nothing waits for it.
  expect(b.desk.why?.is).toBe("reason");
  expect(sets()).toEqual([]);
  // Nobody lets it go: the six seconds end by themselves.
  await until(() => sets().length === 1 && t.job.said?.how === "kept" && t.job.ready, "stored after the slip that asks why and six seconds", 14_000);
  expect(t.says()).toContain("Given Kept");
  t.press("line:ZZ01|12|2");
  const id = homeworkKey(sets()[0]!.tap), next = b.desk.jobs.get([...b.desk.jobs.keys()].find((k) => k.includes(id))!)!;
  await until(() => next.ready);
  // What the store will want is known, and just that opens the question instead of closing the key.
  expect(next.answer?.code).toBe("correction_missing");
  const u = await b.tool(VEGA, next.input);
  expect(u.says()).toContain("Changed, not saved yet");
  expect(u.off("does:give_homework")).toBeUndefined();
  expect(u.press("does:give_homework")).toBe("");
  for (const c of ["typo", "new_fact", "changed_mind"]) expect(u.off(`why:${c}`)).toBeUndefined();
  // Without a reason nothing goes, and never mind leaves the change where it was.
  letGo(b);
  expect(sets()).toHaveLength(1);
  u.press("why:cancel");
  expect(chosenOf(u)).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  expect(u.press("does:give_homework")).toBe("");
  expect(u.press("why:changed_mind")).toBe("");
  expect(u.says()).toContain("Not saved yet");
  // That the six seconds end by themselves was seen above; here they are let go.
  letGo(b);
  await until(() => sets().length === 2 && u.job.said?.how === "kept" && u.job.ready, "stored again", 8000);
  expect(sets()[1]).toMatchObject({ units: ["ZZ01|12|1", "ZZ01|12|2"], item_count: 18, decided: { supersedes: decisionKey(sets()[0]!.tap), correction: "changed_mind" } });
  expect(u.says()).toContain("Given Kept");
  // And once more: the second one can be corrected as the first one could.
  u.press("line:ZZ01|12|2");
  const again = b.desk.jobs.get([...b.desk.jobs.keys()].find((k) => k.includes(homeworkKey(sets()[1]!.tap)))!)!;
  await until(() => again.ready);
  const v = await b.tool(VEGA, again.input);
  expect(v.press("does:give_homework")).toBe("");
  expect(b.desk.why?.required).toBe(true);
  b.desk.close();
}, 30_000);

test("Q20 a day off says for whom, on the day and in the line under it", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  const day = (d: string): string => text(t.drawn().find((n) => n.props["data-press"] === `day:${d}`));
  t.press("day:2027-01-14");
  t.press("set-day:2027-01-14:closed");
  await until(() => day("2027-01-14").includes("Closed") && t.job.ready);
  expect(day("2027-01-14")).toContain("This pupil");
  expect(nameOf(t, "day:2027-01-14")).toContain("This pupil");
  expect(t.says()).toMatch(/Day updated: +1\/14 \S+ Closed, This pupil/);
  t.press("day:2027-01-15");
  t.press("scope:all");
  t.press("set-day:2027-01-15:closed");
  await until(() => day("2027-01-15").includes("Closed") && t.job.ready);
  expect(day("2027-01-15")).toContain("All pupils");
  expect(t.says()).toMatch(/Day updated: +1\/15 \S+ Closed, All pupils/);
  b.desk.close();
});

test("Q19 a long slip keeps its day and its newest lines in sight, and says how many lie between", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime], size: "phone" });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  const body = Array.from({ length: 7 }, (_, i) => `- line ${i + 1}`), seen = (): string[] => t.drawn().filter((n) => n.props.class === "nt-text").flatMap((n) => text(n).split("\n"));
  t.job.set({ text: [`- ${NEXT_LESSON}까지`, ...body].join("\n") });
  await until(() => t.job.ready);
  // The last line is his sentence and stands in its own field.
  expect(seen()).toEqual([`- ${NEXT_LESSON}까지`, "- line 5", "- line 6"]);
  expect(t.says()).toContain("4 more lines");
  t.press("all-lines");
  expect(seen()).toEqual([`- ${NEXT_LESSON}까지`, ...body.slice(0, 6)]);
  b.desk.close();
});

test("Q92 for six seconds it is his: taken back whole, or changed by a press; once stored, a press in the same tool opens the correction", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.press("line:ZZ01|12|1");
  await until(() => t.job.ready);
  t.press("does:give_homework");
  expect(t.says()).toContain("Not saved yet");
  expect(t.off("stand:leave_out")).toBe("not there");
  t.press("nt:take-back");
  expect(t.says()).not.toContain("Not saved yet");
  letGo(b);
  expect(b.sent).toEqual([]);
  expect(t.off("does:give_homework")).toBeUndefined();
  // Given, and a section pressed while it is in his hand: it comes back and is a draft again.
  t.press("does:give_homework");
  t.press("line:ZZ01|12|2");
  await until(() => t.job.ready);
  expect(t.job.said).toBeUndefined();
  expect(chosenOf(t)).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  t.press("line:ZZ01|12|1");
  await until(() => t.job.ready);
  t.press("does:give_homework");
  letGo(b);
  await until(() => t.job.said?.how === "kept" && t.job.ready);
  expect(t.says()).toContain("Given Kept");
  expect(t.off("does:give_homework")).toBe("Already given");
  const first = b.sent.find((q) => q.do === "set_homework")!;
  // The same place, one press: the homework as it is stored lies there, changed, and nothing says that this is stored.
  t.press("line:ZZ01|12|2");
  const next = b.desk.jobs.get([...b.desk.jobs.keys()].find((k) => k.includes(homeworkKey(first.tap)))!)!;
  expect(next).toBeDefined();
  await until(() => next.ready);
  const u = await b.tool(VEGA, next.input);
  expect(chosenOf(u)).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  expect(u.says()).toContain("Changed, not saved yet");
  expect(u.says()).not.toContain("Given Kept");
  u.press("does:give_homework");
  expect(b.desk.why?.required).toBe(true);
  b.desk.because("typo");
  letGo(b);
  await until(() => b.sent.filter((q) => q.do === "set_homework").length === 2);
  expect(b.sent.findLast((q): q is Extract<Press, { do: "set_homework" }> => q.do === "set_homework")!.decided.supersedes).toBe(decisionKey(first.tap));
  b.desk.close();
});

test("Q12 the way on leads to the next pupil without homework, and says how many are left", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  const here = b.desk.pupils().filter((p) => b.desk.absenceOf(p.key) === null).length;
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.press("line:ZZ01|12|1");
  await until(() => t.job.ready);
  t.press("does:give_homework");
  expect(t.says()).toContain(`${here - 1} without homework`);
  expect(t.press("next-pupil")).toBe("");
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job !== t.job);
  const at = b.desk.sheet;
  expect(at?.is === "job" && at.job.pupil !== VEGA).toBe(true);
  b.desk.close();
});

const setOf = (b: Bench): Extract<Press, { do: "set_homework" }> => b.sent.find((p): p is Extract<Press, { do: "set_homework" }> => p.do === "set_homework")!;
test("D2 the guess is hidden at first for every pupil: another choice shows it after the press and asks why, the same choice says nothing", async () => {
  for (const [lines, differs] of [[["line:ZZ01|12|1"], true], [["line:ZZ01|12|2"], false]] as const) {
    const b = await bench({ faces: [face], kinds: [nextTime] }), t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    expect([t.off("fill") === undefined, chosenOf(t)]).toEqual([true, []]);
    for (const l of lines) { t.press(l); await until(() => t.job.ready); }
    expect(t.press("does:give_homework")).toBe("");
    expect([lines, b.desk.why?.is ?? ""]).toEqual([lines, differs ? "reason" : ""]);
    letGo(b); await until(() => b.sent.some((p) => p.do === "set_homework"));
    expect(t.says().includes("Proposal was: ")).toBe(differs); expect(setOf(b).decided).toMatchObject({ blind: true, rule: expect.stringMatching(/^homework_amount/) });
    b.desk.close();
  }
}, 15_000);
test("a guess whose items nobody has counted is named by its unit in the question why, never as an unknown number", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] });
  b.page.jobs.beside.proposals = [{ object: `student:${VEGA}`, rule: "homework_amount@1", value: { units: ["ZZ01|12|2"] }, reason: "hw_next_units", hidden: true }]; b.page.jobs.tellBeside();
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY }); t.press("line:ZZ01|12|1"); await until(() => t.job.ready); t.press("does:give_homework");
  expect(b.desk.why?.was).toContain("Step 2"); expect(b.desk.why?.now).toContain("Step 1"); b.desk.close();
});
test("D1 the place where the next lesson begins is kept with the homework, though he leaves it as it is", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] }), t = await b.tool(VEGA, { student: VEGA, day: TODAY }), at = contentOf(t.job.answer).order.find((u) => u.present)!;
  await filled(t); t.press("does:give_homework"); letGo(b); await until(() => b.sent.some((p) => p.do === "set_homework"));
  expect(setOf(b).decided.seen.find((s) => s.what === "next_time.start")).toMatchObject({ value: at.label, key: at.key });
  expect(b.desk.word("next_time.start")).toBe("Next lesson begins at");
  b.desk.close();
});
test("a unit proposed whole lies as one piece, and falls into its sections when one of them is taken out; why it is proposed stands beside it once it is filled in", async () => {
  const b = await bench({ faces: [face], kinds: [nextTime] }), one = (t: Tool): number => t.drawn().filter((n) => n.props.class === "nt-whole").length, why = (t: Tool): string => text(t.drawn().find((n) => /nt-why/.test(String(n.props.class))));
  b.page.jobs.beside.proposals = [{ object: `student:${VEGA}`, rule: "homework_amount@1", value: { units: ["ZZ01|12"], item_count: 18 }, reason: "hw_reopened", hidden: true }]; b.page.jobs.tellBeside();
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY }); expect([one(t), why(t)]).toEqual([0, ""]);
  await filled(t); expect([one(t), why(t)]).toEqual([1, b.desk.word("hw_reopened")]);
  t.press("line:ZZ01|12|2"); await until(() => t.job.ready); expect([one(t), why(t)]).toEqual([0, ""]);
  b.desk.close();
});

// ---- R98: his own words outlive every change of a homework that is given ----------------------------------------------

const [STEP1, STEP2] = ["ZZ01|12|1", "ZZ01|12|2"], NOTE = "- 메모: 계산 과정 쓰기", LAST = "- 모르는 문제는 별표", LATER = "2027-01-20", LATEST = "2027-01-18";
/** Sections by the short name that he types, a line of his own among them, a sentence of his at the end. */
const BODY = ["- Common divisors, Step 1 8문항", NOTE, "- Common divisors, Step 2 10문항", LAST];
const withDay = (day: string, body: readonly string[] = BODY): string => [`- ${day}까지`, ...body].join("\n");
type Given = Extract<Press, { do: "set_homework" }>;
const setsOf = (b: Bench): Given[] => b.sent.filter((q): q is Given => q.do === "set_homework");
const openOf = (b: Bench): Tool["job"] => { const { sheet } = b.desk; if (sheet?.is !== "job") throw new Error("no tool is open"); return sheet.job; };
/** The tool that lies open now, with its draft there. */
const lying = async (b: Bench): Promise<Tool> => { const job = openOf(b); await until(() => job.ready); return b.tool(ALTAIR, job.input); };
const textIn = (t: Tool): string => seen(t.job)!.text;
const moveTo = (t: Tool, day: string): void => { if (t.off(`due:${day}`) === "not there") t.press(`day:${NEXT_LESSON}`); expect(t.press(`due:${day}`)).toBe(""); };
/** Written, and in his hand for six seconds. */
async function inHand(b: Bench, body: readonly string[] = BODY): Promise<Tool> {
  const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
  t.look();
  t.job.set({ text: withDay(NEXT_LESSON, body) });
  await until(() => t.job.ready);
  expect(t.press("does:give_homework")).toBe("");
  if (b.desk.why && !b.desk.why.required) b.desk.because();
  return t;
}
async function kept(b: Bench, body: readonly string[] = BODY): Promise<Tool> {
  const t = await inHand(b, body);
  letGo(b);
  await until(() => t.job.said?.how === "kept" && t.job.ready);
  expect(setsOf(b).at(-1)!.text).toBe(withDay(NEXT_LESSON, body));
  return t;
}
/** Given once more, with the reason for it. */
async function correct(b: Bench, t: Tool): Promise<Given> {
  const n = setsOf(b).length;
  expect(t.press("does:give_homework")).toBe("");
  b.desk.because("typo");
  letGo(b);
  await until(() => setsOf(b).length === n + 1 && t.job.said?.how === "kept" && t.job.ready);
  return setsOf(b).at(-1)!;
}
const keysOf = (p: Given): unknown[] => [p.units, p.parts, p.item_count, p.item_count_known];

test("R98 kept, and then only the day changed: only the line of the day is another one, and no key goes; the same a second time", async () => {
  const svc = makeService(), b = await serviceBench(svc), t = await kept(b), first = setsOf(b)[0]!;
  moveTo(t, LATER);
  // At once, before the draft of the opened homework is there, and after it.
  expect(seen(openOf(b))!.text).toBe(withDay(LATER));
  const u = await lying(b);
  expect(textIn(u)).toBe(withDay(LATER));
  const second = await correct(b, u);
  expect(second.text).toBe(withDay(LATER));
  expect(keysOf(second)).toEqual(keysOf(first));
  moveTo(u, LATEST);
  const v = await lying(b);
  expect(textIn(v)).toBe(withDay(LATEST));
  // To and fro before it is given: back on the day that is stored there is nothing to give.
  moveTo(v, LATER);
  await until(() => v.job.ready);
  expect(v.off("does:give_homework")).toBe("Already given");
  moveTo(v, LATEST);
  await until(() => v.job.ready);
  const third = await correct(b, v);
  expect(third.text).toBe(withDay(LATEST));
  expect(keysOf(third)).toEqual(keysOf(first));
  b.desk.close();
}, 15_000);

test("R98 the day changed while the draft of the opened homework is on its way: his words stand there all the time", async () => {
  const svc = makeService(), b = await serviceBench(svc), t = await kept(b), real = b.page.job;
  let open = (): void => {};
  const gate = new Promise<void>((r) => { open = r; });
  b.page.job = async (...a) => { await gate; return real(...a); };
  moveTo(t, LATER);
  const job = openOf(b);
  for (let i = 0; i < 3; i++) { await wait(10); expect(job.ready).toBe(false); expect(seen(job)!.text).toBe(withDay(LATER)); expect([...seen(job)!.units]).toEqual([STEP1, STEP2]); }
  open();
  expect(textIn(await lying(b))).toBe(withDay(LATER));
  b.desk.close();
}, 15_000);

test("R98 changed or taken back within the six seconds: nothing of his is lost", async () => {
  for (const back of [false, true]) {
    const b = await serviceBench(makeService()), t = await inHand(b), name = back ? "taken back" : "changed";
    expect(seen(t.job)!.phase, name).toBe("hand");
    if (back) { t.press("nt:take-back"); await until(() => t.job.ready); expect(textIn(t), name).toBe(withDay(NEXT_LESSON)); }
    moveTo(t, LATER);
    await until(() => t.job.ready);
    expect(textIn(t), name).toBe(withDay(LATER));
    expect(b.sent, name).toEqual([]);
    b.desk.close();
  }
}, 15_000);

test("R98 a reload within the six seconds: the homework goes out whole, and a change of its day keeps his words", async () => {
  const svc = makeService(), a = await serviceBench(svc);
  await inHand(a);
  await wait(50);
  const b = await serviceBench(svc, a.device);
  // The page after it keeps the six seconds of the page before.
  b.clock.ms += 7000;
  letGo(b);
  await until(() => setsOf(b).length === 1);
  a.desk.close();
  const p = setsOf(b)[0]!;
  expect(p.text).toBe(withDay(NEXT_LESSON));
  await until(() => svc.m.get("homework", homeworkKey(p.tap)) !== null);
  const t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY, homework: homeworkKey(p.tap) });
  moveTo(t, LATER);
  await until(() => t.job.ready);
  expect(textIn(t)).toBe(withDay(LATER));
  b.desk.close();
}, 15_000);

test("R98 opened anew after a reload, the day changed: only the line of the day is another one", async () => {
  const svc = makeService(), a = await serviceBench(svc);
  await kept(a);
  const first = setsOf(a)[0]!;
  a.desk.close();
  const b = await serviceBench(svc, a.device), t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY, homework: homeworkKey(first.tap) });
  expect(textIn(t)).toBe(withDay(NEXT_LESSON));
  t.look();
  moveTo(t, LATER);
  await until(() => t.job.ready);
  expect(textIn(t)).toBe(withDay(LATER));
  const p = await correct(b, t);
  expect(p.text).toBe(withDay(LATER));
  expect(keysOf(p)).toEqual(keysOf(first));
  b.desk.close();
}, 15_000);

test("R98 every other change of a kept homework touches its own line alone, right after it was kept and after a reload", async () => {
  const [s1, , s2] = BODY as [string, string, string, string];
  const ways: { name: string; body?: string[]; go: (t: Tool) => void; then?: (t: Tool) => void; after: string[] }[] = [
    { name: "a section out", go: (t) => { t.press(`line:${STEP2}`); }, after: [s1, NOTE, LAST] },
    { name: "a section in", body: [s1, NOTE, LAST], go: (t) => { t.press(`line:${STEP2}`); }, after: [s1, "+", NOTE, LAST] },
    { name: "the kind of work", go: (t) => { turnHow(t.job, STEP1); }, after: ["- Common divisors, Step 1 오답풀이", NOTE, s2, LAST] },
    { name: "the text opened", go: (t) => { t.press("write"); }, after: BODY },
    { name: "the sentence", go: (t) => { moveTo(t, LATER); }, then: (t) => { say(t, "천천히"); }, after: [s1, NOTE, s2, "- 천천히"] },
    // Not one line that no section knows, and still his: a short name, a number of his own, an order of his own.
    { name: "only sections, in his words", body: ["- Common divisors, Step 2 5문항", s1], go: (t) => { moveTo(t, LATER); }, after: ["- Common divisors, Step 2 5문항", s1] },
    { name: "only sections, one out", body: [s2, "- Common divisors, Step 1 5문항"], go: (t) => { t.press(`line:${STEP2}`); }, after: ["- Common divisors, Step 1 5문항"] },
  ];
  const wrong: unknown[] = [];
  for (const way of ways) for (const reload of [false, true]) {
    const svc = makeService(), a = await serviceBench(svc);
    let b = a, t = await kept(a, way.body);
    if (reload) { const homework = homeworkKey(setsOf(a)[0]!.tap); a.desk.close(); b = await serviceBench(svc, a.device); t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY, homework }); }
    way.go(t);
    let u = await lying(b);
    if (way.then) { way.then(u); await until(() => u.job.ready); u = await lying(b); }
    const got = textIn(u).split("\n").slice(1), want = way.after.map((l, i) => (l === "+" && /Common divisors, Step 2/.test(got[i] ?? "") ? got[i]! : l));
    if (got.join("\n") !== want.join("\n")) wrong.push({ way: way.name, reload, got });
    b.desk.close();
  }
  expect(wrong).toEqual([]);
}, 30_000);

test("R98 a homework that the sections made stays theirs: the last one out leaves nothing to give", async () => {
  const svc = makeService(), b = await serviceBench(svc), t = await b.tool(ALTAIR, { student: ALTAIR, day: TODAY });
  t.look();
  t.job.set({ units: [STEP1] });
  await until(() => t.job.ready);
  t.press("does:give_homework");
  letGo(b);
  await until(() => t.job.said?.how === "kept" && t.job.ready);
  t.press(`line:${STEP1}`);
  const u = await lying(b);
  expect(u.job.edits["text"]).toBeUndefined();
  expect(textIn(u)).toBe("");
  expect(seen(u.job)!.off).toBe("next_time.nothing_chosen");
  b.desk.close();
  // In his own words too: a day without any work is no homework.
  const other = await serviceBench(makeService()), v = await kept(other, [BODY[0]!]);
  v.press(`line:${STEP1}`);
  const w = await lying(other);
  expect(seen(w.job)!.off).toBe("next_time.nothing_chosen");
  other.desk.close();
}, 15_000);
