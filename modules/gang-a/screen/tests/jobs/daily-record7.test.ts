/**
 * The seventh version of the record (order record7): no guessing in the text.
 * - Point 1: no value read out of free text; codes compared against store facts only, never stops Save.
 * - Point 2: no half line from composeRecord; DailyTest without points offered pale, whole.
 * - Point 3: Take mine moves revision forward when field was in the press even if other record lacks it.
 * - Point 4: draft:<field> makes the field untouched again, following the draft when a section is taken back.
 * - Point 5: a duplicated offered line comes out whole on the second tap; button matches text.
 * - Property test: 400 random days x up to 8 random acts.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import type { StoreAction } from "../../../contract/effect/store.ts";
import { draftOf } from "../../../contract/job/drawn.ts";
import type { Draft } from "../../../contract/job/kind.ts";
import dailyRecord, { composeRecord, type DayToldRow, type TestRow } from "../../../contract/job/kinds/daily-record.ts";
import { HOMEWORK, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { recordKey, storeRef as ref } from "../../../contract/keys.ts";
import { jobAnswer, type PressAnswer } from "../../../contract/messages/api.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { dashed } from "../../../contract/rules.ts";
import { Desk } from "../../desk.ts";
import { FACES } from "../../faces.ts";
import face from "../../jobs/daily-record.ts";
import { model, press as pressModel, TEXT_FIELDS, type TextField } from "../../jobs/model/daily-record.ts";
import type { JobAsk, JobShown, Transport } from "../../transport/port.ts";
import { bringWords } from "../../words.ts";
import { act, check, core, fromLms, homework, judged, markedWrong, onPaper, PAPERS, remind, Room, VEGA, type Tool } from "./daily-record-day.ts";
import { until } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

setDefaultTimeout(30_000);
let room: Room | undefined;
afterEach(async () => { await room?.close(); room = undefined; });

const HALF_DT_RE = /(?:DailyTest|데일리테스트)(?:\s+(?:기본|발전)(?:·(?:기본|발전))*)?\s*$/i;
const write = (more: Record<string, unknown>): StoreAction => act("write_record", {
  this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, version: 1, written_at: `${TODAY}T09:40:00Z`, ...more,
});
const kept = async (t: Tool, name: string, value: unknown): Promise<void> => {
  await until(() => room!.record()?.[name] === value, `${name} kept`, 8000);
  await t.settled();
};

// ---- Point 1: no value read out of free text; facts compared against facts -------------------------------------------
test("1 right Korean sentences ('재시험 90점', '0점', 'B 단계') never trigger a contradiction or stop Save", async () => {
  room = await new Room().open(PAPERS, fromLms("920000000001", "ZZ01|11", "70", "940000000011"), homework("h-t", "2027-01-18까지\nStep 2, 1-8"));
  room.lms({ progress: [{ text: "- Orrery, 1-1 DailyTest 기본 70점", kind: "dailytest", sources: ["attempt:920000000001"] }], dailyTest: { value: "7", sources: ["attempt:920000000001=70"] } });
  const t = await room.tool();
  t.type("progress", "- Orrery, 1-1 DailyTest 기본 70점\n- 재시험 90점");
  t.type("lessonMemo", "- 0점 맞은 문항 다시 풀이\n- 숙제 B 단계 진행");
  await t.settled();
  t.press("code:previousHomeworkAssessment");
  t.press("choice:previousHomeworkAssessment:4");
  await t.settled();
  const m = model(t.job);
  expect(m.needs.some((n) => n.kind === "contradiction")).toBe(false);
  expect(m.fields.flatMap((f) => f.lines).some((l) => l.lit)).toBe(false);
  // Look at all required blocks -> Save must be enabled.
  const blocks = t.job.shown!.view.pages.flatMap((p) => p.blocks);
  t.job.saw(["record_codes", "progress", "homework", "lessonMemo"].map((w) => blocks.findIndex((b) => b.word === w)));
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("");
});

test("1 chosen code differing from store facts says 'By the marks of today it is {code}' with one press, never stops Save or touches text", async () => {
  room = await new Room().open(
    PAPERS,
    fromLms("920000000001", "ZZ01|11", "90", "940000000011"),
    act("check_homework", { this: ref("homework", HOMEWORK.vega), check: ref("homework_check", "q-1"), state: "checked", done_percent: 100, grade: "A", blind: false, teacher: ref("teacher", TEACHER), device: "pc", tapped_at: `${TODAY}T09:00:00Z` }),
  );
  room.lms({ progress: [{ text: "- Orrery, 1-1 DailyTest 기본 90점", kind: "dailytest", sources: ["attempt:920000000001"] }], dailyTest: { value: "9", sources: ["attempt:920000000001=90"] } });
  const t = await room.tool();
  t.type("lessonMemo", "- Keep my memo verbatim");
  await t.settled();
  t.press("code:dailyTestAssessment");
  t.press("choice:dailyTestAssessment:7");
  await t.settled();
  const m = model(t.job);
  const dt = m.codes.items.find((c) => c.field === "dailyTestAssessment")!;
  expect(dt.lit).toBe(true);
  expect(dt.litWords).toEqual({ en: "By the marks of today it is 90 points", ko: "오늘 채점으로는 90점입니다" });
  expect(dt.takeDraftKey?.press).toBe("draft:dailyTestAssessment");
  // Save is NOT stopped and text is untouched.
  expect(m.needs.some((n) => n.kind === "contradiction")).toBe(false);
  const blocks = t.job.shown!.view.pages.flatMap((p) => p.blocks);
  t.job.saw(["record_codes", "progress", "homework", "lessonMemo"].map((w) => blocks.findIndex((b) => b.word === w)));
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("");
  expect(t.value("lessonMemo")).toBe("- Keep my memo verbatim");
  // Pressing the proposed-code button restores 90 points.
  expect(pressModel(t.job, dt.takeDraftKey!.press)).toBe(true);
  await t.settled();
  expect(model(t.job).codes.items.find((c) => c.field === "dailyTestAssessment")!.value).toBe("9");
  expect(t.value("lessonMemo")).toBe("- Keep my memo verbatim");
});

// ---- Point 2: no half line at its source -----------------------------------------------------------------------------
test("2 DailyTest without points gives no line in composeRecord and stands pale whole with '미채점'", () => {
  const input = { student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false };
  // Case A: unmarked DailyTest + no other lines -> empty progress field and text_empty.
  const unmarked = composeRecord(input, {
    record: null, decided: [],
    day_told: [{ what: "daily_test", key: "own:dt-u", unit: "ZZ01|12", title: "Prime factors", book: "Orrery 1-1", level: "basic", text: "", state: "ungraded", n: 10, copied: 0, paper_no: "940000000021" }],
    tests: [{ key: "own:dt-u", kind: "daily_test", section: "ZZ01|12", paper_no: "940000000021", day_known: 1, ungraded: 1, points: "", lms_points: "", marked_wrong: 0, items: 10, wrong: 0, paper_only: 0 }],
    reminders: [], proposal: { composed: { progress: [] } },
  });
  expect(unmarked.progressLines).toEqual([]);
  expect(unmarked.proposalLines.find((l) => l.key === "progress")).toBeUndefined();
  expect(unmarked.unmarkedClinics).toEqual([{ key: "own:dt-u", text: "Orrery 1-1, Prime factors DailyTest 기본, 미채점" }]);
  const emptyDraft = draftOf(dailyRecord, input, {
    record: null, row: { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [] }] }, decided: [],
    day_told: [{ what: "daily_test", key: "own:dt-u", unit: "ZZ01|12", title: "Prime factors", book: "Orrery 1-1", level: "basic", text: "", state: "ungraded", n: 10, copied: 0, paper_no: "940000000021" }],
    tests: [{ key: "own:dt-u", kind: "daily_test", section: "ZZ01|12", paper_no: "940000000021", day_known: 1, ungraded: 1, points: "", lms_points: "", marked_wrong: 0, items: 10, wrong: 0, paper_only: 0 }],
    reminders: [], proposal: { composed: { progress: [] } },
  }, {}) as Draft<{ progress: string }>;
  expect(emptyDraft.content.progress).toBe("");
  expect(emptyDraft.stops).toContain("text_empty");

  // Case B: marked with points === null (written answer marked wrong) from draft line -> dropped from progress, offered pale.
  const nullMarked = composeRecord(input, {
    record: null, decided: [],
    day_told: [{ what: "daily_test", key: "lms:920000000004", unit: "ZZ01|21", title: "Linear equations", book: "Orrery 1-1", level: "basic", text: "", state: "marked", n: 10, copied: 0, paper_no: "940000000098" }],
    tests: [{ key: "lms:920000000004", kind: "daily_test", section: "ZZ01|21", paper_no: "940000000098", day_known: 1, ungraded: 0, points: "", lms_points: "100", marked_wrong: 1, items: 10, wrong: 1, paper_only: 0 }],
    reminders: [], proposal: { composed: { progress: [{ text: "- Orrery, 2-1 DailyTest 기본 100점", sources: ["attempt:920000000004"] }] } },
  });
  expect(nullMarked.progressLines).toEqual([]);
  expect(nullMarked.proposalLines.find((l) => l.key === "progress")).toBeUndefined();
  expect(nullMarked.unmarkedClinics).toEqual([{ key: "lms:920000000004", text: "Orrery 1-1, Linear equations DailyTest 기본, 미채점" }]);
});

// ---- Point 3: Take mine on a question whose other record lacks his field ---------------------------------------------
test("3 Take mine advances revision when field was in the press even if other record lacks that field", async () => {
  // Initial record has progress only (NO lesson_memo).
  room = await new Room().open(write({ progress: "- initial", own_fields: ["progress"] }));
  const t = await room.tool();
  room.deaf = true;
  // Other device updates progress only (lesson_memo is still absent on the other record).
  room.keep(write({ progress: "- phone progress", version: 2 }));
  t.type("lessonMemo", "- my memo");
  await until(() => t.job.keptSays?.how === "question", "first question", 8000);
  expect(t.press("stand:take_mine")).toBe("");
  await kept(t, "lesson_memo", "- my memo");
  expect(t.job.keptSays).toBeUndefined();
  expect(room.record()?.["progress"]).toBe("- phone progress");
  expect(room.record()?.["lesson_memo"]).toBe("- my memo");
});

// ---- Point 4: draft:<field> makes field untouched again immediately --------------------------------------------------
test("4 field filled by draft:<field> follows the draft again when a section is taken back", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  t.type("progress", "- mine");
  await kept(t, "progress", "- mine");
  expect(t.press("draft:progress")).toBe("");
  await kept(t, "progress", "- Orrery 1-1, Common divisors Step 1 완료");
  expect(t.job.edits["progress"]).toBeUndefined();
  // Take back the section -> untouched field drops the line immediately.
  room.keep(act("judge_section", {
    ...core("d-t-undo"), ...check, supersedes: ref("lesson_decision", "d-t-a"), correction: "typo",
    section_state: ref("section_state", "s-a"), verdict: "open", since_on: TODAY,
  }));
  await t.job.ask();
  await t.settled();
  expect(t.value("progress")).toBe("");
});

// ---- Point 5: duplicated offered line comes out whole on second tap --------------------------------------------------
test("5 a clinic or notice line standing twice comes out whole on the second tap, and button says added=false", async () => {
  room = await new Room().open(
    act("register_paper", { this: ref("paper", "c-t-dt"), title: "DailyTest", student: ref("student", VEGA), section: ref("book_unit", "ZZ01|12"), level: "basic", lms_paper_no: "940000000021", made_on: TODAY, teacher: ref("teacher", TEACHER), device: "pc", tapped_at: `${TODAY}T09:30:00Z` }),
    act("move_paper", { this: ref("paper", "c-t-dt"), state: "printed" }),
    remind("n-dup", "Bring compass"),
  );
  const t = await room.tool();
  // Add clinic line, then duplicate it in homework.
  expect(t.press("clinic:c-t-dt")).toBe("");
  await t.settled();
  const cLine = t.value("homework");
  t.type("homework", `- before\n${cLine}\n${cLine}\n- after`);
  await t.settled();
  expect(model(t.job).offered.clinics.find((c) => c.id === "c-t-dt")?.added).toBe(true);
  expect(t.press("clinic:c-t-dt")).toBe("");
  await t.settled();
  expect(t.value("homework")).toBe("- before\n- after");
  expect(model(t.job).offered.clinics.find((c) => c.id === "c-t-dt")?.added).toBe(false);

  // Same for notice line standing twice.
  expect(t.press("notice:n-dup")).toBe("");
  await t.settled();
  const nLine = t.value("lessonMemo");
  t.type("lessonMemo", `${nLine}\n- middle\n${nLine}`);
  await t.settled();
  expect(model(t.job).offered.notices.find((n) => n.id === "n-dup")?.added).toBe(true);
  expect(t.press("notice:n-dup")).toBe("");
  await t.settled();
  expect(t.value("lessonMemo")).toBe("- middle");
  expect(model(t.job).offered.notices.find((n) => n.id === "n-dup")?.added).toBe(false);
});

// ---- Property test: 400 random days x up to 8 random acts ------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pickOne = <T,>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
const randInt = (rng: () => number, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));

interface SimState {
  record: { key: string; revision: string; props: Record<string, unknown> } | null;
  rev: number;
  day_told: DayToldRow[];
  tests: TestRow[];
  decided: { key: string; kind: string; choice: string; proven: number; object: string; label: string }[];
  reminders: { key: string; revision: string; student: string; text: string; kind: string; due: string; lesson_date: string }[];
  proposal: Record<string, unknown>;
}

const SNAKE_MAP: Readonly<Record<string, string>> = {
  progress: "progress", homework: "homework", lessonMemo: "lesson_memo",
  attendance: "attendance", dailyTestAssessment: "daily_test", previousHomeworkAssessment: "previous_homework",
};

function makeDay(seed: number): { input: { student: string; lms: string; day: string; first_day: boolean }; state: SimState } {
  const rng = mulberry32(seed);
  const books = ["Orrery 1-1", "Compass 2-1"];
  const twoBooks = rng() < 0.5;
  const bookOf = (idx: number) => (twoBooks ? books[idx % 2]! : books[0]!);
  const units = ["Prime factors", "Common divisors", "Linear equations"];
  const day_told: DayToldRow[] = [];
  const tests: TestRow[] = [];
  const decided: SimState["decided"] = [];
  const draftProgress: { text: string; sources: string[] }[] = [];
  const dtSources: string[] = [];

  // 1 to 3 DailyTests (marked, unmarked, marked with null, retest)
  const testCount = randInt(rng, 1, 3);
  for (let i = 0; i < testCount; i++) {
    const mode = pickOne(rng, ["marked", "unmarked", "null_wrong", "null_paper", "no_day"] as const);
    const level = pickOne(rng, ["basic", "advanced", ""] as const);
    const book = bookOf(i);
    const unit = units[i % units.length]!;
    const paper = `94000000${100 + i}`;
    const isLms = rng() < 0.6;
    const key = isLms ? `lms:92000000${100 + i}` : `own:dt-${seed}-${i}`;
    const score = randInt(rng, 0, 10) * 10;
    const dayKnown = mode === "no_day" ? 0 : 1;
    const ungraded = mode === "unmarked" ? 1 : 0;
    const state = mode === "no_day" ? "no_day" : mode === "unmarked" ? "ungraded" : "marked";
    const markedWrongFlag = mode === "null_wrong" ? 1 : 0;
    const paperOnly = mode === "null_paper" ? 1 : 0;
    tests.push({
      key, kind: "daily_test", section: `ZZ01|1${i + 1}`, paper_no: paper,
      day_known: dayKnown, ungraded,
      points: !isLms && mode === "marked" ? String(score) : "",
      lms_points: isLms ? String(score) : "",
      marked_wrong: markedWrongFlag,
      items: paperOnly ? 0 : 10, wrong: 0, paper_only: paperOnly,
    });
    day_told.push({
      what: "daily_test", key, unit: `ZZ01|1${i + 1}`, title: unit, book, level,
      text: mode === "marked" ? String(score) : "", state, n: 10, copied: 0, paper_no: paper,
    });
    if (isLms && rng() < 0.6) {
      const lvlKo = level === "basic" ? "기본" : level === "advanced" ? "발전" : "";
      const draftScore = rng() < 0.2 ? "" : ` ${score}점`;
      draftProgress.push({ text: `- ${book}, ${unit} DailyTest${lvlKo ? ` ${lvlKo}` : ""}${draftScore}`, sources: [`attempt:92000000${100 + i}`] });
      dtSources.push(`attempt:92000000${100 + i}`);
    }
    // Optional retest clinic
    if (i === 0 && rng() < 0.35) {
      const cState = rng() < 0.5 ? "marked" : "printed";
      day_told.push({
        what: "clinic", key: `cl-${seed}-${i}`, unit: `ZZ01|1${i + 1}`, title: unit, book, level: "",
        text: "retest", state: cState, n: randInt(rng, 2, 6), copied: 0, paper_no: `95000000${i}`,
      });
    }
  }

  // 1 to 2 done sections
  const secCount = randInt(rng, 1, 2);
  for (let i = 0; i < secCount; i++) {
    day_told.push({
      what: "verdict", key: `v-${seed}-${i}`, unit: `ZZ01|2${i}|1`, title: `Step ${i + 1}`, book: bookOf(i), level: "",
      text: `Step ${i + 1}`, state: "done", n: 0, copied: 0, paper_no: "",
    });
  }

  // Optional absent / late attendance
  const att = pickOne(rng, ["", "L", "N"] as const);
  if (att) day_told.push({ what: "attendance", key: `att-${seed}`, unit: "", title: "", book: "", level: "", text: "", state: att, n: 0, copied: 0, paper_no: "" });

  // Optional homework given and checked
  if (rng() < 0.5) day_told.push({ what: "homework", key: `hw-${seed}`, unit: "", title: "", book: "", level: "", text: "2027-01-18까지\nStep 2, 1-8", state: "given", n: 8, copied: 0, paper_no: "" });
  if (rng() < 0.5) day_told.push({ what: "check", key: `chk-${seed}`, unit: "", title: "", book: "", level: "", text: pickOne(rng, ["A", "B", "C", "미숙제"]), state: "checked", n: 100, copied: 0, paper_no: "" });

  // Optional assumed step
  if (rng() < 0.35) {
    decided.push({ key: `d-assumed-${seed}`, kind: "judge_section", choice: "assumed", proven: 0, object: `section_state:${VEGA}|ZZ01|31|1`, label: "Step 9" });
  }

  // Optional parent notice
  const reminders = rng() < 0.5 ? [{ key: `rem-${seed}`, revision: "r1", student: VEGA, text: "Bring ruler next time", kind: "parent_notice", due: TODAY, lesson_date: TODAY }] : [];

  return {
    input: { student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false },
    state: {
      record: null, rev: 0, day_told, tests, decided, reminders,
      proposal: { composed: { progress: draftProgress }, suggestions: [{ field: "dailyTestAssessment", value: "0", sources: dtSources }] },
    },
  };
}

function makeDesk(input: { student: string; lms: string; day: string; first_day: boolean }, state: SimState): { desk: Desk; lastSent: () => Record<string, string> | null } {
  let approved: Record<string, string> | null = null;
  const emptyRow = { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [] }] };
  const viewOf = (edits: Record<string, unknown>, size: "pc" | "phone") => {
    const facts = { record: state.record ? structuredClone(state.record) : null, row: emptyRow, decided: state.decided, day_told: state.day_told, tests: state.tests, reminders: state.reminders, proposal: state.proposal };
    const d = draftOf(dailyRecord, input, facts, edits) as Draft<Record<string, string>>;
    const v = dailyRecord.view(d as Draft<never>, size);
    const { sees, ...bare } = dailyRecord.press(input, d as Draft<never>, facts);
    void sees;
    const saw = state.record ? { [`lesson_record:${state.record.key}`]: state.record.revision } : {};
    return jobAnswer.parse({ job: "daily_record", view: v, digest: "d".repeat(64), base: "b".repeat(64), content: d.content, recipient: d.recipient, press: { ...bare, digest: "d".repeat(64), base: "b".repeat(64) }, saw });
  };
  const wire: Transport = {
    board: () => Promise.resolve({ day: TODAY, read_at: `${TODAY}T09:00:00Z`, part: 1, store: "live", rows: [], seq: 0, gates: [], restores: [], strays: [], left_out: [], aside: [] } as never),
    book: () => Promise.resolve([]),
    press: (p: Press): Promise<PressAnswer> => {
      if (p.do === "write_record") {
        const key = recordKey(p.student, p.day);
        const curProps = state.record?.props ?? {};
        const nextProps: Record<string, unknown> = { ...curProps };
        for (const [k, v] of Object.entries(p.text)) if (typeof v === "string") nextProps[k] = ["progress", "homework", "lesson_memo"].includes(k) ? dashed(v) : v;
        const own = new Set(Array.isArray(nextProps["own_fields"]) ? (nextProps["own_fields"] as string[]) : []);
        for (const f of p.own_fields ?? []) own.add(f);
        for (const f of p.given_back ?? []) own.delete(f);
        nextProps["own_fields"] = [...own];
        if (p.notices) nextProps["told_notices"] = JSON.stringify(p.notices);
        state.rev++;
        state.record = { key, revision: `r${state.rev}`, props: nextProps };
        return Promise.resolve({ is: "kept", tap: p.tap, again: false, seq: state.rev, revisions: { [`lesson_record:${key}`]: state.record.revision } });
      }
      if (p.do === "approve_text") {
        approved = { ...(p.content as Record<string, string>) };
        return Promise.resolve({ is: "kept", tap: p.tap, again: false, seq: ++state.rev, revisions: {} });
      }
      return Promise.resolve({ is: "kept", tap: p.tap, again: false, seq: ++state.rev, revisions: {} });
    },
    outbox: async (taps) => Promise.all(taps.map((p) => wire.press(p))),
    aside: () => Promise.resolve([]),
    putPhoto: () => Promise.resolve(),
    photo: (d) => d, card: (d) => d, page: (d) => d,
    here: () => Promise.resolve(),
    read: () => Promise.resolve(),
    settings: () => Promise.resolve({ language: "en", text_px: 18, parts_scale: 1, pupils: 3, notice_at_22: false } as never),
    keepSettings: () => Promise.resolve(),
    job: (_kind, a: JobAsk): Promise<JobShown> => {
      const answer = viewOf(a.edits, a.size);
      return Promise.resolve({ view: answer.view, example: false, answer });
    },
    events: () => () => {},
  };
  void SNAKE_MAP;
  bringWords([...FACES, face]);
  const desk = new Desk(wire, madeUpDevice(), () => {});
  desk.faces = [...FACES.filter((f) => f.kind !== face.kind), face];
  return { desk, lastSent: () => approved };
}

test("property: 400 random days x up to 8 random acts uphold all invariants", async () => {
  for (let dayIdx = 0; dayIdx < 400; dayIdx++) {
    const seed = 0x51a700 + dayIdx;
    const rng = mulberry32(seed ^ 0x9e3779b9);
    const { input, state } = makeDay(seed);
    const log: string[] = [];
    try {
      // Direct composeRecord invariant: never returns a line ending after the name of a test.
      const composed = composeRecord(input, { record: state.record, decided: state.decided, day_told: state.day_told, tests: state.tests, reminders: state.reminders, proposal: state.proposal as never });
      for (const line of [...composed.progressLines, ...composed.maybeTold.map((l) => l.text), ...(composed.proposalLines.find((l) => l.key === "progress")?.text.split("\n") ?? [])]) {
        if (HALF_DT_RE.test(line)) throw new Error(`composeRecord half line: ${JSON.stringify(line)}`);
      }

      let { desk } = makeDesk(input, state);
      await desk.open();
      let job = (await desk.openJob("daily_record", VEGA, { student: VEGA, day: TODAY }))!;
      const settle = async () => {
        job.flush();
        desk.outbox.wake();
        await until(() => job.ready && !job.unkept && job.answer?.code !== "reading", "settle", 5000);
        await job.ask();
      };
      await settle();

      const typedByField = new Map<TextField, Set<string>>();
      const takenOut: { field: TextField; line: string }[] = [];
      const acts = randInt(rng, 1, 8);

      for (let step = 0; step < acts; step++) {
        const m = model(job);
        const choice = pickOne(rng, ["type", "draft", "add", "take_out", "code", "undo_section", "reload"] as const);
        if (choice === "type") {
          const field = pickOne(rng, TEXT_FIELDS);
          const text = `- ${pickOne(rng, ["Typed note", "재시험 90점", "0점 확인", "B 단계"])} s${seed}t${step}`;
          const prev = m.fields.find((f) => f.field === field)!.text;
          const next = prev ? `${prev}\n${text}` : text;
          m.fields.find((f) => f.field === field)!.input(next);
          if (!typedByField.has(field)) typedByField.set(field, new Set());
          typedByField.get(field)!.add(text);
          log.push(`type:${field}`);
        } else if (choice === "draft") {
          const candidates = [...m.fields, ...m.codes.items].filter((x) => x.takeDraftKey !== null);
          if (candidates.length > 0) {
            const target = pickOne(rng, candidates);
            pressModel(job, target.takeDraftKey!.press);
            if ("field" in target && (TEXT_FIELDS as readonly string[]).includes(target.field)) {
              typedByField.delete(target.field as TextField);
              for (let i = takenOut.length - 1; i >= 0; i--) if (takenOut[i]!.field === target.field) takenOut.splice(i, 1);
            }
            log.push(`draft:${target.field}`);
          }
        } else if (choice === "add") {
          const avail = [...m.offered.clinics, ...m.offered.notices].filter((o) => !o.added).concat(m.offered.maybe, m.offered.proposal);
          if (avail.length > 0) {
            const target = pickOne(rng, avail);
            pressModel(job, target.press);
            for (const line of dashed(target.lineText).split("\n").filter(Boolean)) {
              for (let i = takenOut.length - 1; i >= 0; i--) if (takenOut[i]!.field === target.field && takenOut[i]!.line === line) takenOut.splice(i, 1);
            }
            log.push(`add:${target.press}`);
          }
        } else if (choice === "take_out") {
          const added = [...m.offered.clinics, ...m.offered.notices].filter((o) => o.added);
          if (added.length > 0) {
            const target = pickOne(rng, added);
            // Sometimes duplicate the line first to exercise Point 5.
            if (rng() < 0.5) {
              const cur = model(job).fields.find((f) => f.field === target.field)!.text;
              model(job).fields.find((f) => f.field === target.field)!.input(`${cur}\n${dashed(target.lineText)}`);
              await settle();
            }
            pressModel(job, target.press);
            for (const line of dashed(target.lineText).split("\n").filter(Boolean)) {
              takenOut.push({ field: target.field, line });
              typedByField.get(target.field)?.delete(line);
            }
            log.push(`take_out:${target.press}`);
          }
        } else if (choice === "code") {
          const c = pickOne(rng, m.codes.items);
          pressModel(job, c.press);
          const ch = pickOne(rng, model(job).codes.items.find((x) => x.field === c.field)!.choices);
          pressModel(job, ch.press);
          log.push(`code:${c.field}=${ch.value}`);
        } else if (choice === "undo_section") {
          const vIdx = state.day_told.findIndex((r) => r.what === "verdict" && r.state === "done");
          if (vIdx >= 0) {
            const removed = state.day_told[vIdx]!;
            state.day_told = state.day_told.map((r, i) => (i === vIdx ? { ...r, state: "open" } : r));
            log.push(`undo:${removed.key}`);
          }
        } else if (choice === "reload") {
          await settle();
          desk.close();
          desk = makeDesk(input, state).desk;
          await desk.open();
          job = (await desk.openJob("daily_record", VEGA, { student: VEGA, day: TODAY }))!;
          log.push("reload");
        }
        await settle();
      }

      // Final invariants: compare what the model showed last vs what `dailyRecord.press` sends.
      const last = model(job);
      const sentFacts = { record: state.record ? structuredClone(state.record) : null, row: { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [] }] }, decided: state.decided, day_told: state.day_told, tests: state.tests, reminders: state.reminders, proposal: state.proposal };
      const sentDraft = draftOf(dailyRecord, input, sentFacts, job.edits) as Draft<Record<string, string>>;
      const sent = (dailyRecord.press(input, sentDraft as Draft<never>, sentFacts) as Record<string, unknown>)["content"] as Record<string, string | undefined>;

      for (const f of last.fields) {
        if (sent[f.field] !== f.text) throw new Error(`mismatch ${f.field}: sent=${JSON.stringify(sent[f.field])} model=${JSON.stringify(f.text)}`);
        const lines = (sent[f.field] ?? "").split("\n").filter(Boolean);
        for (const l of lines) if (HALF_DT_RE.test(l)) throw new Error(`sent half line in ${f.field}: ${JSON.stringify(l)}`);
        for (const typed of typedByField.get(f.field) ?? []) {
          if (!lines.includes(typed)) throw new Error(`missing typed line in ${f.field}: ${JSON.stringify(typed)} not in ${JSON.stringify(lines)}`);
        }
      }
      for (const c of last.codes.items) {
        const s = sent[c.field] === undefined || sent[c.field] === "-1" ? "" : sent[c.field]!;
        if (s !== c.value) throw new Error(`code mismatch ${c.field}: sent=${JSON.stringify(s)} model=${JSON.stringify(c.value)}`);
      }
      for (const { field, line } of takenOut) {
        const lines = (sent[field] ?? "").split("\n").filter(Boolean);
        if (lines.includes(line)) throw new Error(`taken-out line still in ${field}: ${JSON.stringify(line)}`);
      }

      desk.close();
    } catch (err) {
      throw new Error(`seed=${seed} day=${dayIdx} acts=${JSON.stringify(log)}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
  }
});
