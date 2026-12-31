/**
 * R92 and frame fixes (A1–A8) tested on an invented job (`slate_note`), not on homework_check.
 */
import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { HOMEWORK, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { conform } from "../../contract/job/conform.ts";
import { job as makeJob, type Fixture } from "../../contract/job/kind.ts";
import { objectOf, show } from "../../contract/job/parts.ts";
import { sweep } from "../../contract/job/scratch.ts";
import type { JobAnswer, PressAnswer } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import { CORRECTIONS, type JobKindId } from "../../contract/vocabulary.ts";
import { WHY_MS } from "../desk.ts";
import { waitingFor, type Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { bench, until, wait } from "./jobs/open.ts";

afterAll(sweep);

const VEGA = PUPILS.vega.key, MIRA = PUPILS.mira.key;
const OBJ_A = `homework:${HOMEWORK.vega}`, OBJ_B = `homework:${HOMEWORK.altair}`;

/** Minimal invented job using `check_homework` (a press carrying `correction`) with zero effects and no view presses. */
const input = z.object({ student: z.string(), homework: z.string(), day: z.string() });
const facts = z.object({ homework: objectOf({ state: z.string(), text: z.string() }) });
const edits = z.object({ note: z.string().optional(), tag: z.string().optional(), correction: z.enum(CORRECTIONS).optional() });
type I = z.infer<typeof input>;
type F = z.infer<typeof facts>;
type E = z.infer<typeof edits>;
interface C { state: string; text: string; note?: string; tag?: string; correction?: (typeof CORRECTIONS)[number] }

const baseFx: Fixture<I, F, E> = {
  input: { student: VEGA, homework: HOMEWORK.vega, day: TODAY },
  facts: { homework: { key: HOMEWORK.vega, revision: "r1", props: { state: "given", text: "Line 1" } } },
  edits: {},
  stops: [],
  ends: "kept",
};

const slateJob = makeJob<I, F, E, C>({
  id: "slate_note" as JobKindId,
  input, facts, edits,
  reads: (i) => [{ name: "homework", from: "object", type: "homework", key: i.homework }],
  derive: (i, f, e) => {
    const state = f.homework?.props.state ?? "";
    const checked = state !== "given" && state !== "";
    return {
      subject: i.student, student: i.student, thing: i.homework, day: i.day, recipient: "", base: "", decisions: [], sittings: [],
      content: { state, text: f.homework?.props.text ?? "", ...(e.note !== undefined ? { note: e.note } : {}), ...(e.tag !== undefined ? { tag: e.tag } : {}), ...(e.correction !== undefined ? { correction: e.correction } : {}) },
      stops: !f.homework ? ["homework_missing"] : checked && !e.correction ? ["correction_missing"] : [],
    };
  },
  effects: [],
  view: (_d, size) => show(size, "homework_check", [{ is: "text", word: "homework", text: "slate" }], []),
  press: (i, d) => ({
    do: "check_homework",
    homework: i.homework,
    all_done: true,
    not_done: [],
    done_percent: 100,
    grade: "4",
    ...(d.content.correction ? { correction: d.content.correction } : {}),
    blind: false,
    sees: [`homework:${i.homework}`],
  }),
  fixtures: {
    ok: baseFx,
    refused: { ...baseFx, facts: { homework: { key: HOMEWORK.vega, revision: "r1", props: { state: "checked", text: "Line 1" } } }, stops: ["correction_missing"], ends: "stopped" },
    drift: { ...baseFx, ends: "question" },
    unverified: { ...baseFx, ends: "not_kept" },
  },
});

const slateFace: Face = {
  kind: "slate_note",
  waits: (r) => r.part === "homework" && r.state === "given",
  input: (p, row, day) => (p && row && (!row.day || row.day <= day) ? { student: p.key, homework: row.key, day } : null),
};

const draftAnswer = (hwKey: string, rev: string, state = "given", editsNow: Record<string, unknown> = {}): JobAnswer => ({
  job: "slate_note",
  view: { title: "homework_check", pages: [{ blocks: [{ is: "text", word: "homework", text: `${state}:${rev}` }] }], presses: [] },
  digest: "0".repeat(64),
  base: "",
  content: { state, ...editsNow },
  recipient: "",
  saw: { [`homework:${hwKey}`]: rev },
});

const makePress = (hwKey: string, rev: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  do: "check_homework",
  homework: hwKey,
  all_done: true,
  not_done: [],
  done_percent: 100,
  grade: "4",
  blind: false,
  saw: { [`homework:${hwKey}`]: rev },
  ...more,
});

const heldOf = (job: OpenJob, obj: string): string => (job as unknown as { held?: (o: string) => string }).held?.(obj) ?? "__MISSING__";

test("A1 R92 two quick presses on one object: second sends nothing, held says being_kept, tool says so", async () => {
  const b = await bench({ faces: [slateFace], kinds: [slateJob] });
  let rev = "r1";
  b.page.job = async (_kind, ask) => { const hw = String(ask?.input["homework"] ?? HOMEWORK.vega); const a = draftAnswer(hw, rev); return { view: a.view, example: false, answer: a }; };
  let finish!: () => void;
  const gate = new Promise<void>((r) => { finish = r; });
  const received: Press[] = [];
  b.page.press = async (p) => {
    received.push(p);
    await gate;
    rev = "r2";
    return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } };
  };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const tap1 = t.job.give(makePress(HOMEWORK.vega, "r1"));
  expect(tap1).not.toBe("");
  expect(heldOf(t.job, OBJ_A)).toBe("being_kept");
  expect(t.says()).toContain("Being kept, one moment");
  b.desk.settings.language = "ko";
  expect(t.says()).toContain("저장하는 중입니다");
  b.desk.settings.language = "en";
  // Once the first press has left (or may have), the second press on the same object sends nothing.
  await until(() => received.length === 1);
  const tap2 = t.job.give(makePress(HOMEWORK.vega, "r1", { grade: "3" }));
  expect(tap2).toBe("");
  await wait(20);
  expect(received).toHaveLength(1);
  finish();
  await until(() => heldOf(t.job, OBJ_A) === "", "held ends after kept and re-read");
  b.desk.close();
});

test("A1 R92 two quick presses on two different objects both go out", async () => {
  const b = await bench({ faces: [slateFace], kinds: [slateJob] });
  let rev = "r1";
  b.page.job = async (_kind, ask) => { const hw = String(ask?.input["homework"] ?? HOMEWORK.vega); const a = draftAnswer(hw, rev); return { view: a.view, example: false, answer: a }; };
  const received: Press[] = [];
  let finish!: () => void;
  const gate = new Promise<void>((r) => { finish = r; });
  b.page.outbox = async (batch) => {
    received.push(...batch);
    await gate;
    rev = "r2";
    return batch.map((p): PressAnswer => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: Object.fromEntries(Object.keys(p.saw).map((k) => [k, "r2"])) }));
  };
  b.page.press = async (p) => {
    received.push(p);
    await gate;
    rev = "r2";
    return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: Object.fromEntries(Object.keys(p.saw).map((k) => [k, "r2"])) };
  };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const t1 = t.job.give(makePress(HOMEWORK.vega, "r1"));
  const t2 = t.job.give(makePress(HOMEWORK.altair, "r1"));
  expect(t1).not.toBe("");
  expect(t2).not.toBe("");
  expect(heldOf(t.job, OBJ_A)).toBe("being_kept");
  expect(heldOf(t.job, OBJ_B)).toBe("being_kept");
  await until(() => received.length === 2, "both presses went out");
  finish();
  await until(() => heldOf(t.job, OBJ_A) === "" && heldOf(t.job, OBJ_B) === "");
  b.desk.close();
});

test("A1 R92 press without a line says kept on this device; unsent judgement on same object replaces it (Point 9)", async () => {
  const b = await bench({ faces: [slateFace], kinds: [slateJob] });
  b.page.job = async (_kind, ask) => { const hw = String(ask?.input["homework"] ?? HOMEWORK.vega); const a = draftAnswer(hw, "r1"); return { view: a.view, example: false, answer: a }; };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  b.page.setLine({ away: true });
  b.desk.outbox.lost();
  const tap1 = t.job.give(makePress(HOMEWORK.vega, "r1"));
  expect(tap1).not.toBe("");
  expect(heldOf(t.job, OBJ_A)).toBe("kept_offline_wait");
  expect(t.says()).toContain("Kept on this device; it can be changed once the line is back");
  b.desk.settings.language = "ko";
  expect(t.says()).toContain("이 기기에 저장해 두었습니다. 연결되면 바꿀 수 있습니다");
  b.desk.settings.language = "en";
  // R92 (hw5 Point 9): unsent judgement replaces the waiting one on the device, keeping one press.
  const tap2 = t.job.give(makePress(HOMEWORK.vega, "r1", { grade: "2" }));
  expect(tap2).not.toBe("");
  expect(tap2).not.toBe(tap1);
  expect(b.desk.outbox.waiting).toHaveLength(1);
  expect(b.desk.outbox.waiting[0]).toMatchObject({ do: "check_homework", grade: "2" });
  b.desk.close();
});

test("A2 R92 kept asks the draft anew; late reading with old revision is retried (up to 10 times with growing pause), then says it could not read", async () => {
  // Case 1: first two re-reads are stale ("r1"), third brings "r2" -> held ends.
  const b1 = await bench({ faces: [slateFace], kinds: [slateJob] });
  let reads = 0;
  b1.page.job = async () => {
    reads++;
    const rev = reads < 4 ? "r1" : "r2"; // read 1 = initial open; reads 2,3 = stale; read 4 = fresh
    const a = draftAnswer(HOMEWORK.vega, rev, rev === "r2" ? "checked" : "given");
    return { view: a.view, example: false, answer: a };
  };
  b1.page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } });
  const t1 = await b1.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  reads = 1;
  t1.job.give(makePress(HOMEWORK.vega, "r1"));
  await until(() => heldOf(t1.job, OBJ_A) === "", "fresh reading ends held", 4000);
  expect(reads).toBe(4);
  expect(t1.job.answer?.saw?.[OBJ_A]).toBe("r2");
  expect(t1.job.why).toBe("");
  b1.desk.close();

  // Case 2: always stale -> initial ask + at most 10 retries, then says it could not read.
  const b2 = await bench({ faces: [slateFace], kinds: [slateJob] });
  const times: number[] = [];
  let staleReads = 0;
  b2.page.job = async () => {
    staleReads++;
    times.push(Date.now());
    const a = draftAnswer(HOMEWORK.vega, "r1", "given");
    return { view: a.view, example: false, answer: a };
  };
  b2.page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } });
  const t2 = await b2.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  staleReads = 0;
  times.length = 0;
  t2.job.give(makePress(HOMEWORK.vega, "r1"));
  await until(() => t2.job.why !== "", "gives up after 10 retries and says could not read", 10_000);
  expect(staleReads).toBe(11); // 1 initial re-read + 10 retries
  expect(heldOf(t2.job, OBJ_A)).toBe("not_read_again_yet");
  expect(t2.says()).toContain("Not read again yet");
  expect(t2.says()).toContain("Read again");
  // Pause grows between earlier and later retries.
  expect(times[5]! - times[4]!).toBeGreaterThan(times[2]! - times[1]!);
  b2.desk.close();
}, 15_000);

test("A3 R92 edits made after the press stay; only what that press carried is removed", async () => {
  const b = await bench({ faces: [slateFace], kinds: [slateJob] });
  b.page.job = async (_kind, ask) => { const a = draftAnswer(HOMEWORK.vega, "r2", "checked", ask?.edits ?? {}); return { view: a.view, example: false, answer: a }; };
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  b.page.press = async (p) => { await gate; return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } }; };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t.job.edits = { note: "old", tag: "keep-if-changed" };
  t.job.give(makePress(HOMEWORK.vega, "r1"), undefined, undefined, ["note", "tag"]);
  // After the press: modify `tag` and add `extra`, leave `note` as the press carried it.
  t.job.set({ tag: "new-tag", extra: "after-press" });
  release();
  await until(() => heldOf(t.job, OBJ_A) === "");
  expect(t.job.edits["note"]).toBeUndefined();
  expect(t.job.edits["tag"]).toBe("new-tag");
  expect(t.job.edits["extra"]).toBe("after-press");
  b.desk.close();
});

test("A4 R92 refused and question both end held so he can press again", async () => {
  const b = await bench({ faces: [slateFace], kinds: [slateJob] });
  b.page.job = async () => { const a = draftAnswer(HOMEWORK.vega, "r1"); return { view: a.view, example: false, answer: a }; };
  let mode: "refused" | "question" | "kept" = "refused";
  b.page.press = async (p): Promise<PressAnswer> => {
    if (mode === "refused") return { is: "refused", tap: p.tap, code: "checked_already" };
    if (mode === "question") return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: OBJ_A, revision: "r2", label: "checked", at: "2027-01-11T09:30:00Z", device: "phone" }], choices: ["keep_theirs", "take_mine", "look"] };
    return { is: "kept", tap: p.tap, again: false, seq: 2, revisions: { [OBJ_A]: "r3" } };
  };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t.job.give(makePress(HOMEWORK.vega, "r1"));
  await until(() => t.stand().is === "refused");
  expect(heldOf(t.job, OBJ_A)).toBe("");
  mode = "question";
  expect(t.job.give(makePress(HOMEWORK.vega, "r1"))).not.toBe("");
  await until(() => t.stand().is === "changed");
  expect(heldOf(t.job, OBJ_A)).toBe("");
  t.job.read();
  mode = "kept";
  expect(t.job.give(makePress(HOMEWORK.vega, "r2"))).not.toBe("");
  await until(() => t.stand().is === "kept");
  b.desk.close();
});

test("A5 R92 settle(take_mine) after a word was given asks correction reason and sends with new revision and correction", async () => {
  const b = await bench({ faces: [slateFace], kinds: [slateJob] });
  let rev = "r2";
  b.page.job = async () => { const a = draftAnswer(HOMEWORK.vega, rev, "checked"); return { view: a.view, example: false, answer: a }; };
  const seen: Press[] = [];
  b.page.press = async (p): Promise<PressAnswer> => {
    seen.push(p);
    // Simulate real store: without `correction` when already checked, returns question!
    if (p.do === "check_homework" && !p.correction) {
      return {
        is: "question", tap: p.tap, code: "changed_since",
        now: [
          { object: OBJ_A, revision: "r2", label: "checked", at: "2027-01-11T09:30:00Z", device: "phone" },
          { object: "homework_check:c-other", revision: "r1", label: "5", at: "2027-01-11T09:30:00Z", device: "phone" },
        ],
        choices: ["keep_theirs", "take_mine", "look"],
      };
    }
    rev = "r3";
    return { is: "kept", tap: p.tap, again: false, seq: 2, revisions: { [OBJ_A]: "r3" } };
  };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t.job.give(makePress(HOMEWORK.vega, "r1"));
  await until(() => t.stand().is === "changed");
  expect(seen).toHaveLength(1);
  // Settle with "take_mine": MUST ask correction slip, MUST NOT resend without correction.
  t.job.settle("take_mine");
  await wait(20);
  expect(seen).toHaveLength(1);
  expect(b.desk.why?.is).toBe("correction");
  expect(t.press("why:new_fact")).toBe("");
  await until(() => seen.length === 2);
  expect(seen[1]).toMatchObject({ do: "check_homework", grade: "4", correction: "new_fact", saw: { [OBJ_A]: "r2" } });
  await until(() => heldOf(t.job, OBJ_A) === "");
  b.desk.close();
});

test("A5 R92 settle(take_mine) when already checked by himself before (judged_since) asks correction again and clears old correction", async () => {
  const b = await bench({ faces: [slateFace], kinds: [slateJob] });
  b.page.job = async () => { const a = draftAnswer(HOMEWORK.vega, "r3", "checked"); return { view: a.view, example: false, answer: a }; };
  const seen: Press[] = [];
  b.page.press = async (p): Promise<PressAnswer> => {
    seen.push(p);
    if (seen.length === 1) {
      return {
        is: "question", tap: p.tap, code: "judged_since",
        now: [{ object: OBJ_A, revision: "r3", label: "checked", at: "2027-01-11T09:30:00Z", device: "pc" }],
        choices: ["keep_theirs", "take_mine", "look"],
      };
    }
    return { is: "kept", tap: p.tap, again: false, seq: 3, revisions: { [OBJ_A]: "r4" } };
  };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t.job.give(makePress(HOMEWORK.vega, "r2", { correction: "typo" }));
  await until(() => t.stand().is === "changed");
  t.job.settle("take_mine");
  await wait(20);
  expect(seen).toHaveLength(1);
  expect(b.desk.why?.is).toBe("correction");
  t.press("why:changed_mind");
  await until(() => seen.length === 2);
  expect(seen[1]).toMatchObject({ do: "check_homework", correction: "changed_mind", saw: { [OBJ_A]: "r3" } });
  b.desk.close();
});

test("A6 correction slip waits without a timer, is not passed over, and Never mind / closing / another pupil take it back", async () => {
  // 1. Never mind
  const b = await bench({ faces: [slateFace], kinds: [slateJob] });
  b.page.job = async () => { const a = draftAnswer(HOMEWORK.vega, "r2", "checked"); return { view: a.view, example: false, answer: a }; };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t.job.give(makePress(HOMEWORK.vega, "r2"), { is: "correction", was: "checked", now: "check_homework" });
  expect(b.desk.why?.is).toBe("correction");
  // Not passed over by because() or drop()
  b.desk.because();
  b.desk.drop();
  expect(b.desk.why?.is).toBe("correction");
  expect(b.sent).toHaveLength(0);
  expect(t.drawn().some((n) => n.props["data-press"] === "why:cancel")).toBe(true);
  expect(t.press("why:cancel")).toBe("");
  expect(b.desk.why).toBeNull();
  expect(b.desk.outbox.waiting).toHaveLength(0);
  expect(b.sent).toHaveLength(0);
  expect(heldOf(t.job, OBJ_A)).toBe("");
  expect(t.says()).toContain("Nothing was changed.");
  b.desk.settings.language = "ko";
  expect(t.says()).toContain("바뀐 것은 없습니다.");
  b.desk.close();

  // 2. Closing the tool takes the press back
  const b2 = await bench({ faces: [slateFace], kinds: [slateJob] });
  b2.page.job = async () => { const a = draftAnswer(HOMEWORK.vega, "r2", "checked"); return { view: a.view, example: false, answer: a }; };
  const t2 = await b2.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t2.job.give(makePress(HOMEWORK.vega, "r2"), { is: "correction", was: "checked", now: "check_homework" });
  b2.desk.show(null);
  expect(b2.desk.why).toBeNull();
  expect(b2.desk.outbox.waiting).toHaveLength(0);
  expect(b2.sent).toHaveLength(0);
  expect(heldOf(t2.job, OBJ_A)).toBe("");
  expect(t2.says()).toContain("The change was not kept: no reason given");
  b2.desk.close();

  // 3. Going to another pupil takes the press back
  const b3 = await bench({ faces: [slateFace], kinds: [slateJob] });
  b3.page.job = async () => { const a = draftAnswer(HOMEWORK.vega, "r2", "checked"); return { view: a.view, example: false, answer: a }; };
  const t3 = await b3.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t3.job.give(makePress(HOMEWORK.vega, "r2"), { is: "correction", was: "checked", now: "check_homework" });
  b3.desk.goPupil(MIRA);
  expect(b3.desk.why).toBeNull();
  expect(b3.desk.outbox.waiting).toHaveLength(0);
  expect(b3.sent).toHaveLength(0);
  expect(heldOf(t3.job, OBJ_A)).toBe("");
  expect(t3.says()).toContain("The change was not kept: no reason given");
  b3.desk.close();

  // 4. R6 reason slip still has its 5s timer
  expect(WHY_MS).toBe(5_000);
});

test("A7 waitingFor counts only rows for which input gives something", async () => {
  const b = await bench({ faces: [slateFace], kinds: [slateJob] });
  const future: BoardRow = { part: "homework", student: MIRA, key: "hw-later", revision: "1", about: "", label: "Later", state: "given", kind: "", day: "2027-01-25", n: 4, text: "", early: 0, copied: 0, was: "" };
  const due: BoardRow = { ...future, key: "hw-due", day: TODAY };
  b.page.jobs.on.rows([future], []);
  await until(() => b.desk.pupils().find((p) => p.key === MIRA)!.rest.some((r) => r.key === "hw-later"));
  const mira = () => b.desk.pupils().find((p) => p.key === MIRA)!;
  expect(waitingFor(b.desk, slateFace, mira()).map((r) => r.key)).not.toContain("hw-later");
  b.page.jobs.on.rows([due], []);
  await until(() => mira().rest.some((r) => r.key === "hw-due"));
  expect(waitingFor(b.desk, slateFace, mira()).map((r) => r.key)).toContain("hw-due");
  expect(waitingFor(b.desk, slateFace, mira()).map((r) => r.key)).not.toContain("hw-later");
  b.desk.close();
});

test("A8 conform accepts a view without presses for a job without effects even when stops is non-empty", async () => {
  const store = memoryStore();
  expect(await conform(slateJob, store)).toEqual([]);
});
