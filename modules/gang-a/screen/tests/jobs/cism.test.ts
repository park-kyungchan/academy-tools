/**
 * Tests for the weekly report (`cism`, R60 to R64, Q60 to Q64 of jobs.md).
 * Runs through both `InventedClass` (desk/drawer/model) and the real `Jobs` class of the service.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseDigest } from "../../../contract/effect/approval.ts";
import { weekField } from "../../../contract/bounds.ts";
import { PUPILS, SEED_TIME, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { draftOf, drawn } from "../../../contract/job/drawn.ts";
import cismKind, { NARRATIVES, weekLines, type CismFacts } from "../../../contract/job/kinds/cism.ts";
import { storeRef } from "../../../contract/keys.ts";
import { addDays } from "../../../contract/rules.ts";
import { fromPress } from "../../../contract/store/from-press.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { Jobs, type OpAnswers } from "../../../service/jobs.ts";
import type { Store } from "../../../service/store.ts";
import { freshStore } from "../../invented/make.ts";
import { waitingFor } from "../../frame.ts";
import cismFace from "../../jobs/cism.ts";
import { cismModel, CISM_WORDS, editNarrativeText, laidOut, oldestOpenWeek, readUntilKnown, scaleOf } from "../../jobs/model/cism.ts";
import { bench, until, wait, type Bench, type Tool } from "./open.ts";

const WEEK = "2027-01-11";
const PREV_WEEK = "2027-01-04";
const REF_MODE = "1111111111111111111111111111111111111111111111111111111111110001";
const REF_NOTE_VEGA = "1111111111111111111111111111111111111111111111111111111111110002";
const REF_TEST_VEGA = "1111111111111111111111111111111111111111111111111111111111110003";
const REF_NOTE_MIRA = "1111111111111111111111111111111111111111111111111111111111110004";
const REF_LOCKED = "1111111111111111111111111111111111111111111111111111111111110005";

const REF_NARR = (i: number): string => `222222222222222222222222222222222222222222222222222222222222000${i}`;

const NARR_LABELS: Record<string, string> = {
  i_1: "I-1 Class pace",
  i_2: "I-2 Homework overview",
  s_1: "S-1 Vega group",
  s_2: "S-2 Rigel group",
  s_3: "S-3 Mira group",
  s_4: "S-4 Altair group",
  m_1: "M-1 Next week plan",
  m_2: "M-2 Parent note",
};

function makeLive(overrides: Record<string, string> = {}, numberValues: Record<string, string> = {}) {
  return {
    weekReport: {
      fields: [
        ...NARRATIVES.map((name, i) => ({
          fieldRef: REF_NARR(i + 1),
          kind: "narrative",
          label: NARR_LABELS[name]!,
          value: overrides[name] ?? "",
          studentName: null,
          groupName: null,
          source: { fieldName: name, studentKey: null, membershipKey: null, groupKey: null },
        })),
        {
          fieldRef: REF_MODE,
          kind: "class_mode",
          label: "Class mood",
          value: numberValues[REF_MODE] ?? "0",
          studentName: null,
          groupName: "Part 1",
          source: { fieldName: "class_mode", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" },
        },
        {
          fieldRef: REF_NOTE_VEGA,
          kind: "think_note",
          label: "Notebook score",
          value: numberValues[REF_NOTE_VEGA] ?? "",
          studentName: PUPILS.vega.name,
          groupName: "Part 1",
          source: { fieldName: "think_note", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" },
        },
        {
          fieldRef: REF_TEST_VEGA,
          kind: "week_test",
          label: "Weekly test",
          value: numberValues[REF_TEST_VEGA] ?? "",
          studentName: PUPILS.vega.name,
          groupName: "Part 1",
          source: { fieldName: "week_test", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" },
        },
        {
          fieldRef: REF_NOTE_MIRA,
          kind: "think_note",
          label: "Notebook score",
          value: numberValues[REF_NOTE_MIRA] ?? "",
          studentName: PUPILS.mira.name,
          groupName: "Part 1",
          source: { fieldName: "think_note", studentKey: PUPILS.mira.lms, membershipKey: "900000001002", groupKey: "1" },
        },
        {
          fieldRef: REF_LOCKED,
          kind: "week_test",
          label: "Saved test",
          value: numberValues[REF_LOCKED] ?? "85",
          studentName: PUPILS.rigel.name,
          groupName: "Part 1",
          source: { fieldName: "week_test", studentKey: PUPILS.rigel.lms, membershipKey: "900000001003", groupKey: "1" },
        },
      ],
    },
  };
}

function makePrevious(narratives: Record<string, string> = {}, numbers: Record<string, string> = {}, labelsDiffer = false) {
  return {
    weekReport: {
      fields: [
        ...NARRATIVES.map((name, i) => ({
          fieldRef: `333333333333333333333333333333333333333333333333333333333333000${i + 1}`,
          kind: "narrative",
          label: labelsDiffer ? `Renamed ${name}` : NARR_LABELS[name]!,
          value: narratives[name] ?? "",
          studentName: null,
          groupName: null,
          source: { fieldName: name, studentKey: null, membershipKey: null, groupKey: null },
        })),
        {
          fieldRef: "3333333333333333333333333333333333333333333333333333333333330010",
          kind: "class_mode",
          label: labelsDiffer ? "Different mood label" : "Class mood",
          value: numbers[REF_MODE] ?? "2",
          studentName: null,
          groupName: "Part 1",
          source: { fieldName: "class_mode", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" },
        },
        {
          fieldRef: "3333333333333333333333333333333333333333333333333333333333330011",
          kind: "think_note",
          label: labelsDiffer ? "Renamed notebook" : "Notebook score",
          value: numbers[REF_NOTE_VEGA] ?? "90",
          studentName: labelsDiffer ? "Old display name" : PUPILS.vega.name,
          groupName: "Part 1",
          source: { fieldName: "think_note", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" },
        },
        {
          fieldRef: "3333333333333333333333333333333333333333333333333333333333330012",
          kind: "week_test",
          label: "Weekly test",
          value: numbers[REF_TEST_VEGA] ?? "80",
          studentName: PUPILS.vega.name,
          groupName: "Part 1",
          source: { fieldName: "week_test", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" },
        },
        {
          fieldRef: "3333333333333333333333333333333333333333333333333333333333330013",
          kind: "think_note",
          label: "Notebook score",
          value: numbers[REF_NOTE_MIRA] ?? "",
          studentName: PUPILS.mira.name,
          groupName: "Part 1",
          source: { fieldName: "think_note", studentKey: PUPILS.mira.lms, membershipKey: "900000001002", groupKey: "1" },
        },
        {
          fieldRef: "3333333333333333333333333333333333333333333333333333333333330014",
          kind: "week_test",
          label: "Saved test",
          value: "75",
          studentName: PUPILS.rigel.name,
          groupName: "Part 1",
          source: { fieldName: "week_test", studentKey: PUPILS.rigel.lms, membershipKey: "900000001003", groupKey: "1" },
        },
      ],
    },
  };
}

function makeRecords() {
  return [
    {
      student: PUPILS.vega.key,
      name: PUPILS.vega.name,
      lms: PUPILS.vega.lms,
      weekdays: JSON.stringify(["mon", "wed"]),
      lesson_on: "2027-01-11",
      state: "on_lms",
      attendance: "Y",
      progress: "- Prime factors step 1 done\n- Common divisors started",
      homework: "- Step 2",
      lesson_memo: "- Focused well today",
    },
    {
      student: PUPILS.mira.key,
      name: PUPILS.mira.name,
      lms: PUPILS.mira.lms,
      weekdays: JSON.stringify(["mon", "wed"]),
      lesson_on: "2027-01-11",
      state: "on_lms",
      attendance: "Y",
      progress: "- Linear equations practice",
      homework: "",
      lesson_memo: "",
    },
    {
      student: PUPILS.rigel.key,
      name: PUPILS.rigel.name,
      lms: PUPILS.rigel.lms,
      weekdays: JSON.stringify(["mon", "wed"]),
      lesson_on: "",
      state: "",
      attendance: "",
      progress: "",
      homework: "",
      lesson_memo: "",
    },
  ];
}

function makeFacts(over: Partial<CismFacts> = {}): CismFacts {
  return {
    week: { key: `${TEACHER}|${WEEK}`, revision: "r-week-1", props: { state: "draft", fields: [] } },
    records: makeRecords(),
    live: makeLive(),
    previous: makePrevious({ s_1: "Vega 베가: Prime factors intro" }),
    ...over,
  };
}

async function openCism(opts: {
  size?: "pc" | "phone";
  facts?: Partial<CismFacts>;
  week?: string;
  unfinished?: { what: "week"; object: string; student: string; day: string }[];
  gate?: "locked" | "first" | "open";
} = {}): Promise<Bench & { t: Tool }> {
  const b = await bench({ faces: [cismFace], kinds: [cismKind], size: opts.size ?? "pc" });
  const week = opts.week ?? WEEK;
  if (opts.unfinished) {
    b.page.jobs.beside.unfinished = opts.unfinished;
    b.page.jobs.tellBeside();
  }
  if ((opts.gate ?? "open") !== "locked") {
    b.page.jobs.open("cism", opts.gate ?? "open", `teacher:${TEACHER}`);
  }
  const origDraw = b.page.jobs.draw.bind(b.page.jobs);
  b.page.jobs.draw = (kind, ask, extra) => {
    if (kind === "cism") {
      return origDraw(kind, ask, { ...extra, facts: { ...makeFacts(opts.facts ?? {}), ...(extra?.facts ?? {}) } });
    }
    return origDraw(kind, ask, extra);
  };
  await wait();
  const t = await b.tool(b.desk.classSubject, { teacher: TEACHER, week });
  return { ...b, t };
}

/** He lays the sentences of one pupil into a text, one press each, as nothing lies anywhere by itself. */
async function lay(b: { t: Tool }, field = "s_1", student: string = PUPILS.vega.key): Promise<void> {
  b.t.press(`cism:open:${field}`);
  for (const ln of laidOut(b.t.job, cismModel(b.t.job)).free.filter((x) => x.student === student)) expect(b.t.press(`cism:place:${ln.id}`)).toBe("");
  await until(() => b.t.job.ready);
}

function makeRealStore(): Store {
  const mem = freshStore();
  return {
    get: async (type: string, key: string) => mem.get(type, key),
    naming: async () => [],
    fn: async (name: string, args: Record<string, unknown>) => mem.fn(name, args),
    batch: async (batch: Parameters<typeof mem.batch>[0], now: string) => {
      const r = mem.batch(batch, now);
      return r.ok ? { ok: true, seq: 1, revisions: Object.fromEntries(r.edits.map((x) => [`${x.type}:${x.key}`, x.revision])) } : { ok: false, code: r.code };
    },
  } as unknown as Store;
}

describe("cism weekly report (R60 to R64)", () => {
  test("Q60 oldest unfinished week comes first, skipping left-out weeks; input picks it", () => {
    const u = [
      { what: "week" as const, object: `${TEACHER}|2027-01-11`, student: "", day: "2027-01-11" },
      { what: "week" as const, object: `${TEACHER}|2027-01-04`, student: "", day: "2027-01-04" },
      { what: "week" as const, object: `${TEACHER}|2026-12-28`, student: "", day: "2026-12-28" },
    ];
    expect(oldestOpenWeek(u, () => false)).toEqual({ teacher: TEACHER, week: "2026-12-28" });
    expect(oldestOpenWeek(u, (obj) => obj === `${TEACHER}|2026-12-28`)).toEqual({ teacher: TEACHER, week: "2027-01-04" });
  });

  test("Q60 glance shows 8 narratives under LMS names, pale last week numbers, day layers, and missing records (no future days)", async () => {
    const b = await openCism();
    const m = cismModel(b.t.job);

    expect(m.narratives.map((n) => n.label)).toEqual(NARRATIVES.map((k) => NARR_LABELS[k]!));
    expect(m.numbers.find((n) => n.field === REF_MODE)?.previous).toBe("2");
    expect(m.numbers.find((n) => n.field === REF_NOTE_VEGA)?.previous).toBe("90");
    // Only 2027-01-11 (Monday = today in clock) is missing for Rigel; Wednesday 2027-01-13 is in the future!
    expect(m.missing.map((x) => [x.student, x.day])).toEqual([[PUPILS.rigel.key, "2027-01-11"]]);
    expect(m.saysMissing).toContain("1");
    expect(m.layers.map((l) => l.day)).toEqual(["2027-01-11"]);

    // No 64-hex ref appears anywhere in visible screen text.
    const visible = b.t.says();
    for (const ref of [REF_MODE, REF_NOTE_VEGA, REF_TEST_VEGA, REF_NOTE_MIRA, REF_LOCKED]) {
      expect(visible.includes(ref)).toBe(false);
    }
    expect(visible).toContain("I-1 Class pace");
    expect(visible).toContain("No record here: 1");
    b.desk.close();
  });

  test("Q60 one press reads a missing pupil record from the LMS and sends keep_there with its digest", async () => {
    const b = await openCism();
    const m = cismModel(b.t.job);
    const rigelMissing = m.missing[0]!;
    expect(rigelMissing.student).toBe(PUPILS.rigel.key);

    const recordBase = "progress: Prime factors review";
    const expectedDigest = baseDigest(recordBase);
    const origJob = b.page.job.bind(b.page);
    b.page.job = async (kind, ask) => {
      if (kind === "daily_record") {
        return {
          view: { title: "daily_record", pages: [{ blocks: [] }], presses: [] },
          example: false,
          answer: {
            job: "daily_record",
            view: { title: "daily_record", pages: [{ blocks: [] }], presses: [] },
            digest: "",
            base: expectedDigest,
            content: {},
            recipient: "lms:record",
            saw: {},
          },
        };
      }
      return origJob(kind, ask);
    };

    expect(b.t.press(`cism:read:${rigelMissing.object}`)).toBe("");
    await until(() => b.sent.some((p) => p.do === "keep_there"), "keep_there sent");
    const keep = b.sent.find((p) => p.do === "keep_there")!;
    expect(keep).toMatchObject({
      do: "keep_there",
      what: "lesson_record",
      object: `${PUPILS.rigel.key}|2027-01-11`,
      digest: expectedDigest,
    });
    b.desk.close();
  });

  test("Q60 failed reading of missing record or live week says could not read and never fakes a save", async () => {
    const b = await openCism({ facts: { live: { refused: "academy_transport_failed" }, previous: { refused: "academy_transport_failed" } } });
    const m = cismModel(b.t.job);
    expect(m.liveUnreadable).toBe(true);
    expect(m.prevUnreadable).toBe(true);
    expect(b.t.says()).toContain("could not be read");
    expect(b.sent.length).toBe(0);

    const origJob = b.page.job.bind(b.page);
    b.page.job = async (kind, ask) => {
      if (kind === "daily_record") throw new Error("line_away");
      return origJob(kind, ask);
    };
    const rigel = m.missing[0]!;
    expect(b.t.press(`cism:read:${rigel.object}`)).toBe("");
    await until(() => cismModel(b.t.job).readErrors[rigel.object] !== undefined);
    expect(b.sent.filter((p) => p.do === "keep_there")).toEqual([]);
    b.desk.close();
  });

  test("Q60 week already written elsewhere shows It is there already and leave_out works cleanly", async () => {
    const b = await openCism({
      facts: {
        live: makeLive({ i_1: "Already written elsewhere" }),
        records: [],
        previous: makePrevious({}),
      },
      unfinished: [{ what: "week", object: `${TEACHER}|${WEEK}`, student: "", day: WEEK }],
    });
    expect(b.t.says()).toContain("It is there already");
    expect(b.t.job.leave).toEqual({ what: "week", object: `${TEACHER}|${WEEK}` });
    // A whole week is put aside by two presses: the first only asks, under another name, so that a double tap is one press.
    b.t.press("stand:leave_out");
    await wait(20);
    expect([b.sent, b.desk.sheet?.is, b.t.off("stand:leave_out")]).toEqual([[], "job", "not there"]);
    b.t.press("stand:leave_sure");
    await until(() => b.sent.some((p) => p.do === "leave_out"));
    expect(b.sent[0]).toMatchObject({ do: "leave_out", what: "week", object: `${TEACHER}|${WEEK}`, in_force: true });
    b.desk.close();
  });

  test("Q61 week_lines cuts record lines without rewording; a line lies under a heading only when it names that heading's own kind, else Not placed", () => {
    const one = makeRecords()[0]!, at = (progress: string): string[] => weekLines([{ ...one, progress, lesson_memo: "" }]).map((l) => l.target);
    const lines = weekLines(makeRecords());
    expect(lines.map((l) => [l.text, l.target, l.evidence])).toEqual([
      ["Prime factors step 1 done", "", `${PUPILS.vega.key}|2027-01-11`],
      ["Common divisors started", "", `${PUPILS.vega.key}|2027-01-11`],
      ["Focused well today", "", `${PUPILS.vega.key}|2027-01-11`],
      ["Linear equations practice", "", `${PUPILS.mira.key}|2027-01-11`],
    ]);
    expect(at("- 발표를 맡아 칭찬함\n- 인증평가 92점\n- 신입생이라 자리와 규칙을 익힘\n- 학부모 상담에서 숙제 양을 물으심\n- 내신대비 자료 배부\n- 소인수분해 1단계 완료")).toEqual(["i_1", "i_2", "s_1", "s_4", "m_2", ""]);
    // Two kinds in one sentence: he decides.
    expect(at("- 학부모 상담에서 칭찬함")).toEqual([""]);
  });

  test("Q61 a pupil praised last week is not praised again by the code", async () => {
    const b = await openCism({ facts: { previous: makePrevious({ i_1: "Vega 베가: Solved the hard one alone", s_2: "Mira 미라: Slips in counting" }) } });
    expect((b.t.job.answer!.content["changes"] as unknown[]).length).toBe(0);
    expect(laidOut(b.t.job, cismModel(b.t.job)).free.length).toBe(4);
    b.desk.close();
  });

  test("Q60 the week is that of the LMS, Sunday to Saturday: a Sunday lesson belongs to the Monday after it", () => {
    const i = { teacher: TEACHER, week: WEEK }, read = (cismKind.reads as (i: object) => readonly unknown[])(i).map((r) => (typeof r === "function" ? null : r)).find((r) => (r as { name?: string } | null)?.name === "records") as unknown as { args: object };
    expect(read.args).toEqual({ teacher: TEACHER, from_on: "2027-01-10", until_on: "2027-01-16" });
    const sunday = { ...makeRecords()[2]!, weekdays: JSON.stringify(["sun"]) };
    const d = draftOf(cismKind, i, makeFacts({ records: [sunday] }), { texts: {} }) as unknown as { day: string; beside: { missing: { day: string }[] } };
    expect([d.day, d.beside.missing.map((m) => m.day)]).toEqual([WEEK, ["2027-01-10"]]);
  });

  test("Q61 placing an unplaced line into the open text takes 1 press and keeps record evidence; layer toggle removes/restores", async () => {
    const b = await openCism();
    let m = cismModel(b.t.job);
    expect(m.unplaced.map((l) => l.text)).toEqual(["Prime factors step 1 done", "Common divisors started", "Focused well today", "Linear equations practice"]);
    await lay(b);
    m = cismModel(b.t.job);

    // Place Mira's line into the currently open narrative (default s_1 or whichever is selected).
    expect(b.t.press(`cism:open:m_1`)).toBe("");
    const miraLine = m.unplaced[0]!;
    expect(b.t.press(`cism:place:${miraLine.id}`)).toBe("");
    await until(() => b.t.job.ready);

    m = cismModel(b.t.job);
    expect(m.unplaced.length).toBe(0);
    const m1Change = (b.t.job.answer!.content["changes"] as { field: string; after: string; evidence: string[] }[]).find((c) => c.field === "m_1");
    expect(m1Change).toMatchObject({
      field: "m_1",
      after: "Linear equations practice",
      evidence: [`${PUPILS.mira.key}|2027-01-11`],
    });

    // Taking the 2027-01-11 layer out takes out its sentences and removes its evidence.
    expect(b.t.press("cism:layer:2027-01-11")).toBe("");
    await until(() => b.t.job.ready);
    const changesAfterOut = (b.t.job.answer!.content["changes"] as { field: string }[]);
    expect(changesAfterOut.filter((c) => c.field === "s_1" || c.field === "m_1")).toEqual([]);

    // Bringing the layer back restores them.
    expect(b.t.press("cism:layer:2027-01-11")).toBe("");
    await until(() => b.t.job.ready);
    const changesAfterBack = (b.t.job.answer!.content["changes"] as { field: string }[]);
    expect(changesAfterBack.some((c) => c.field === "s_1")).toBe(true);
    expect(changesAfterBack.some((c) => c.field === "m_1")).toBe(true);
    b.desk.close();
  });

  test("Q61 typing his own text marks his_word evidence and placing a line never deletes what he typed", async () => {
    const b = await openCism();
    const m = cismModel(b.t.job);
    const miraLine = m.unplaced.find((l) => l.student === PUPILS.mira.key)!;
    b.t.press("cism:open:m_2");
    b.t.job.set({
      texts: { ...(b.t.job.edits["texts"] as Record<string, string> | undefined), m_2: "Teacher own summary" },
      his_words: { ...(b.t.job.edits["his_words"] as Record<string, boolean> | undefined), m_2: true },
    });
    await until(() => b.t.job.ready);
    let m2 = (b.t.job.answer!.content["changes"] as { field: string; after: string; evidence: string[] }[]).find((c) => c.field === "m_2")!;
    expect(m2.after).toBe("Teacher own summary");
    expect(m2.evidence).toEqual([`his_word:${WEEK}`]);

    // Placing Mira's line appends without erasing his typed sentence!
    expect(b.t.press(`cism:place:${miraLine.id}`)).toBe("");
    await until(() => b.t.job.ready);
    m2 = (b.t.job.answer!.content["changes"] as { field: string; after: string; evidence: string[] }[]).find((c) => c.field === "m_2")!;
    expect(m2.after).toBe("Teacher own summary\nLinear equations practice");
    expect([...m2.evidence].sort()).toEqual([`his_word:${WEEK}`, `${PUPILS.mira.key}|2027-01-11`].sort());
    b.desk.close();
  });

  test("Q62 numbers match by keys (never label words), take last week in 1 press, another in 1 press, empty counted, locked untouched", async () => {
    const b = await openCism({
      facts: {
        previous: makePrevious({ s_1: "Vega 베가: Prime factors intro" }, { [REF_MODE]: "3", [REF_NOTE_VEGA]: "92" }, true),
      },
    });
    let m = cismModel(b.t.job);
    // Matched by source keys even though previous labels were renamed!
    expect(m.numbers.find((n) => n.field === REF_MODE)?.previous).toBe("3");
    expect(m.numbers.find((n) => n.field === REF_NOTE_VEGA)?.previous).toBe("92");
    expect(m.emptyNumbers).toBe(4); // REF_MODE, REF_NOTE_VEGA, REF_TEST_VEGA, REF_NOTE_MIRA (REF_LOCKED is filled!)

    // One press takes last week's value for class_mode -> records his_word:<week>
    expect(b.t.press(`cism:take-prev:${REF_MODE}`)).toBe("");
    await until(() => b.t.job.ready);
    let changes = b.t.job.answer!.content["changes"] as { field: string; before: string; after: string; evidence: string[] }[];
    expect(changes.find((c) => c.field === REF_MODE)).toMatchObject({
      field: REF_MODE,
      before: "0",
      after: "3",
      evidence: [`his_word:${WEEK}`],
    });
    expect(cismModel(b.t.job).emptyNumbers).toBe(3);

    // Another value is one press (preset 80 on Vega notebook score).
    expect(b.t.press(`cism:num:${REF_NOTE_VEGA}:80`)).toBe("");
    await until(() => b.t.job.ready);
    changes = b.t.job.answer!.content["changes"] as { field: string; before: string; after: string; evidence: string[] }[];
    expect(changes.find((c) => c.field === REF_NOTE_VEGA)).toMatchObject({
      field: REF_NOTE_VEGA,
      before: "",
      after: "80",
      evidence: [`his_word:${WEEK}`],
    });
    expect(cismModel(b.t.job).emptyNumbers).toBe(2);

    // Locked number has no active edit buttons and says why.
    const locked = m.numbers.find((n) => n.field === REF_LOCKED)!;
    expect(locked.locked).toBe(true);
    expect(b.t.says()).toContain("Already filled on the LMS");
    expect(b.t.off(`cism:num:${REF_LOCKED}:90`)).toBe("not there");
    expect(b.t.off(`cism:take-prev:${REF_LOCKED}`)).toBe("not there");
    b.desk.close();
  });

  test("Q63 Save 9 fields after all pages seen; keeps week first (write_cism), approves only if view unchanged", async () => {
    const fields = [
      ...NARRATIVES.map((field) => ({ field, before: "", proposal: "", text: `Text for ${field}`, evidence: [`${PUPILS.vega.key}|2027-01-11`] })),
      { field: REF_NOTE_VEGA, before: "", proposal: "90", text: "90", evidence: [`his_word:${WEEK}`] },
    ];
    const b = await openCism({
      facts: { week: { key: `${TEACHER}|${WEEK}`, revision: "r1", props: { state: "draft", fields } } },
    });

    // Main button reads "Save 9 fields" (and in Korean "9칸 저장").
    expect(b.t.says()).toContain("Save 9 fields");
    b.desk.settings.language = "ko";
    expect(b.t.says()).toContain("9칸 저장");
    b.desk.settings.language = "en";

    // Off until all pages are seen (R4).
    expect(b.t.off("does:save_n_fields")).toBe("Look at all of it first");
    b.t.look();
    expect(b.t.off("does:save_n_fields")).toBeUndefined();

    // One press saves week first (write_cism), then approves (approve_text).
    expect(b.t.press("does:save_n_fields")).toBe("");
    await until(() => b.sent.length === 2, "write_cism then approve_text");
    expect(b.sent.map((p) => p.do)).toEqual(["write_cism", "approve_text"]);
    expect(b.sent[1]).toMatchObject({ kind: "cism", subject: `teacher:${TEACHER}`, day: WEEK });
    b.desk.close();
  });

  test("Q63 partial save / drift: Take mine plans only the remaining fields not yet persisted on the LMS", async () => {
    const fields = [
      { field: "i_1", before: "", proposal: "", text: "Line one", evidence: [`${PUPILS.vega.key}|2027-01-11`] },
      { field: "s_1", before: "", proposal: "", text: "Line two", evidence: [`${PUPILS.vega.key}|2027-01-11`] },
    ];
    const f = makeFacts({
      week: { key: `${TEACHER}|${WEEK}`, revision: "r1", props: { state: "draft", fields } },
      // i_1 already persisted on LMS; s_1 still empty!
      live: makeLive({ i_1: "Line one", s_1: "" }),
      records: [],
    });
    const d = draftOf(cismKind, { teacher: TEACHER, week: WEEK }, f, { texts: {} }) as { content: { changes: { field: string; after: string }[] }; stops: string[] };
    expect(d.stops).toEqual([]);
    expect(d.content.changes.map((c) => c.field)).toEqual(["s_1"]);
  });

  test("Q63 write_cism refused stops before approve_text is sent", async () => {
    const b = await openCism();
    const origAnswer = b.page.answer.bind(b.page);
    b.page.answer = (p) => (p.do === "write_cism" ? { is: "refused", tap: p.tap, code: "content_too_long" } : origAnswer(p));
    await lay(b);
    b.t.look();
    expect(b.t.press("does:save_n_fields")).toBe("");
    await until(() => b.t.stand().is === "refused");
    await wait(20);
    expect(b.sent.filter((p) => p.do === "approve_text")).toEqual([]);
    b.desk.close();
  });

  test("Q64 evidence_missing refuses sentence or number without source (0 sent); cism_existing_value_preserved and field_unknown refused", () => {
    const noSourceField = [
      { field: "i_1", before: "", proposal: "", text: "Unsourced text", evidence: [] as string[] },
    ];
    const d1 = draftOf(cismKind, { teacher: TEACHER, week: WEEK }, makeFacts({ week: { key: `${TEACHER}|${WEEK}`, revision: "r1", props: { state: "draft", fields: noSourceField } }, records: [] }), { texts: {} });
    expect(d1.stops).toContain("evidence_missing");
    expect(cismKind.view(d1 as never, "pc").presses[0]!.off).toBe("evidence_missing");

    const noSourceNumber = [
      { field: REF_NOTE_VEGA, before: "", proposal: "90", text: "90", evidence: [] as string[] },
    ];
    const d2 = draftOf(cismKind, { teacher: TEACHER, week: WEEK }, makeFacts({ week: { key: `${TEACHER}|${WEEK}`, revision: "r1", props: { state: "draft", fields: noSourceNumber } }, records: [] }), { texts: {} });
    expect(d2.stops).toContain("evidence_missing");

    const empty = draftOf(cismKind, { teacher: TEACHER, week: WEEK }, makeFacts({ records: [] }), { texts: {} });
    expect(empty.stops).toEqual(["nothing_changed"]);

    const unknownField = [
      { field: "not_a_real_field", before: "", proposal: "", text: "Hi", evidence: [`${PUPILS.vega.key}|2027-01-11`] },
    ];
    const d3 = draftOf(cismKind, { teacher: TEACHER, week: WEEK }, makeFacts({ week: { key: `${TEACHER}|${WEEK}`, revision: "r1", props: { state: "draft", fields: unknownField } }, records: [] }), { texts: {} });
    expect(d3.stops).toContain("field_unknown");

    // Trying to overwrite filled number REF_LOCKED (value "85" on live) stops with cism_existing_value_preserved.
    const d4 = draftOf(cismKind, { teacher: TEACHER, week: WEEK }, makeFacts({ records: [] }), { texts: {}, numbers: { [REF_LOCKED]: "99" } });
    expect(d4.stops).toContain("cism_existing_value_preserved");

    // Zero unsourced changes ever pass `fromPress`!
    const mem = freshStore();
    mem.batch({ request_id: "seed-unsourced", actions: [{ action_type: "write_cism_week", request_id: "1", parameters: { this: storeRef("cism_week", `${TEACHER}|${WEEK}`), teacher: storeRef("teacher", TEACHER), week: WEEK, fields: noSourceField, written_at: SEED_TIME } }] }, SEED_TIME);
    const unsourcedDraft = drawn(cismKind, { teacher: TEACHER, week: WEEK }, makeFacts({ week: { key: `${TEACHER}|${WEEK}`, revision: "r1", props: { state: "draft", fields: noSourceField } }, records: [] }), { texts: {} });
    const m = fromPress(
      { do: "approve_text", kind: "cism", subject: `teacher:${TEACHER}`, day: WEEK, recipient: "lms:weekly", content: d1.content as never, base: "", decisions: [], sittings: [], pages_shown: unsourcedDraft.pages, digest: unsourcedDraft.digest, tap: "tap-unsourced", at: SEED_TIME, device: "pc", saw: {}, decided: { proposal_by: "nobody", seen: [], options: ["save_n_fields"], blind: false, on_paper_first: false } },
      { teacher: TEACHER, now: SEED_TIME, find: mem.get.bind(mem), was: () => null, there: () => null, shown: () => null, ask: mem.fn.bind(mem), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => unsourcedDraft },
    );
    expect(m).toEqual({ ok: false, code: "evidence_missing" });
  });

  test("Q60-Q63 real service Jobs integrates sql_week_records, cism.get live and previous, and encodes view blocks cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gang-a-cism-test-"));
    try {
      const store = makeRealStore();
      const ops: OpAnswers = {
        ask: async (c) => {
          if (c.op === "cism.get") {
            return { is: "ok", data: c.input["day"] === PREV_WEEK ? makePrevious({ s_1: "Vega 베가: Earlier" }) : makeLive() };
          }
          return null;
        },
        others: async () => ({}),
      };
      const jobs = new Jobs({ store, ops, now: () => Date.parse(SEED_TIME), dir });
      let answer = await jobs.view("cism", { input: { teacher: TEACHER, week: WEEK }, edits: { texts: {} }, size: "pc" }, TEACHER);
      if (answer?.code === "reading") {
        await wait(50);
        answer = await jobs.view("cism", { input: { teacher: TEACHER, week: WEEK }, edits: { texts: {} }, size: "pc" }, TEACHER);
      }
      expect(answer).not.toBeNull();
      expect(answer!.job).toBe("cism");
      expect(answer!.view.pages.flatMap((p) => p.blocks).some((b) => b.word === "cism.narratives")).toBe(true);
      expect(answer!.view.pages.flatMap((p) => p.blocks).some((b) => b.word === "cism.numbers")).toBe(true);
      expect(answer!.view.pages.flatMap((p) => p.blocks).some((b) => b.word === "cism.missing")).toBe(true);
      // Invented seed has no saved records for week 2027-01-11 yet -> all 5 enrolled pupils on Mon 2027-01-11 show up!
      const missingBlock = answer!.view.pages.flatMap((p) => p.blocks).find((b) => b.word === "cism.missing");
      expect(missingBlock && missingBlock.is === "list" ? missingBlock.lines.length : 0).toBeGreaterThanOrEqual(5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("InventedClass keeps write_cism and approves cism to confirmed with new revision", async () => {
    const b = await openCism();
    const revBefore = b.t.job.answer!.saw?.[`cism_week:${TEACHER}|${WEEK}`];
    await lay(b);
    b.t.look();
    expect(b.t.press("does:save_n_fields")).toBe("");
    await until(() => b.t.job.line !== undefined, "cism effect created");
    expect(b.sent.map((p) => p.do)).toEqual(["write_cism", "approve_text"]);
    b.page.jobs.step(b.t.job.line!.effect, { state: "confirmed" });
    await until(() => b.t.stand().is === "confirmed");
    expect(revBefore).not.toBe("");
    b.desk.close();
  });

  test("CISM words have English without Hangul and Korean with Hangul, and no key collides", () => {
    for (const [k, [en, ko]] of Object.entries(CISM_WORDS)) {
      expect([k, /[가-힣]/.test(en), /[가-힣]|%/.test(ko)]).toEqual([k, false, true]);
    }
  });
});

/** The face (IDEAS.md, "The weekly report"): what he sees lying there is what is saved, also in a week that was kept before. */
describe("the form and the strips", () => {
  type Change = { field: string; after: string; evidence: string[] };
  const changes = (b: { t: Tool }): Change[] => b.t.job.answer!.content["changes"] as Change[];
  const stored = (fields: { field: string; before: string; proposal: string; text: string; evidence: string[] }[]): Partial<CismFacts> => ({ week: { key: `${TEACHER}|${WEEK}`, revision: "r-week-1", props: { state: "draft", fields } } });
  const vegaDay = `${PUPILS.vega.key}|2027-01-11`, miraDay = `${PUPILS.mira.key}|2027-01-11`;

  test("Q61 a sentence pressed into a text that was kept before is added to it, and taken out again leaves it as it was", async () => {
    const b = await openCism({ facts: stored([{ field: "m_1", before: "", proposal: "", text: "Kept before", evidence: [vegaDay] }]) });
    const line = laidOut(b.t.job, cismModel(b.t.job)).free.find((x) => x.student === PUPILS.mira.key)!;
    b.t.press("cism:open:m_1");
    expect(b.t.press(`cism:place:${line.id}`)).toBe("");
    // It lies there at once, before the draft comes back.
    expect(laidOut(b.t.job, cismModel(b.t.job)).parts["m_1"]!.map((p) => p.text)).toEqual(["Kept before", line.text]);
    await until(() => b.t.job.ready);
    expect(changes(b).find((c) => c.field === "m_1")).toMatchObject({ after: `Kept before\n${line.text}`, evidence: [vegaDay, miraDay] });
    // The open place in the pile takes it back as well as the strip in the form.
    expect(b.t.press(`cism:back:${line.id}`)).toBe("");
    await until(() => b.t.job.ready);
    expect(changes(b).find((c) => c.field === "m_1")).toMatchObject({ after: "Kept before", evidence: [vegaDay] });
    b.desk.close();
  });

  test("Q61 a sentence already in the kept text is not offered a second time, and one that he wrote over comes back to the pile", async () => {
    const b = await openCism({ facts: stored([{ field: "m_1", before: "", proposal: "", text: "Linear equations practice", evidence: [miraDay] }]) });
    expect(laidOut(b.t.job, cismModel(b.t.job)).free.map((x) => x.text)).not.toContain("Linear equations practice");
    b.t.job.set({ texts: { m_1: "Equations, in his own words" }, his_words: { m_1: true } });
    expect(laidOut(b.t.job, cismModel(b.t.job)).free.map((x) => x.text)).toContain("Linear equations practice");
    b.desk.close();
  });

  test("Q61 a day taken out takes its own sentences and evidence, also where another day says the same words", async () => {
    const same = makeRecords(), second = { ...same[0]!, lesson_on: "2027-01-13", progress: "- Prime factors step 1 done", lesson_memo: "" };
    const b = await openCism({ facts: { records: [...same, second] } });
    await lay(b);
    expect(b.t.press("cism:layer:2027-01-11")).toBe("");
    await until(() => b.t.job.ready);
    expect(changes(b).find((c) => c.field === "s_1")).toMatchObject({ after: `${PUPILS.vega.name}: Prime factors step 1 done`, evidence: [`${PUPILS.vega.key}|2027-01-13`] });
    expect(laidOut(b.t.job, cismModel(b.t.job)).parts["s_1"]!.map((p) => p.line?.day)).toEqual(["2027-01-13"]);
    b.desk.close();
  });

  test("Q61 under a heading that asks for pupils the name is written from the start, under the two of the class it is not; his key stays for the next sentence", async () => {
    const b = await openCism(), after = (f: string): string[] => changes(b).find((c) => c.field === f)?.after.split("\n") ?? [], V = PUPILS.vega.name;
    await lay(b, "s_3");
    expect(after("s_3")).toEqual([`${V}: Prime factors step 1 done`, `${V}: Common divisors started`, `${V}: Focused well today`]);
    expect(changes(b).find((c) => c.field === "s_3")!.evidence).toEqual([vegaDay]);
    await lay(b, "m_1", PUPILS.mira.key);
    expect(after("m_1")).toEqual(["Linear equations practice"]);
    // Off is off, also for the sentence that comes after it, and when all were taken out before.
    b.t.press("cism:open:s_3");
    expect(b.t.press("cism:names:s_3")).toBe("");
    await until(() => b.t.job.ready);
    expect(after("s_3").some((t) => t.startsWith(V))).toBe(false);
    expect(b.t.press("cism:all-out:s_3")).toBe("");
    await until(() => b.t.job.ready);
    expect(changes(b).map((c) => c.field)).toEqual(["m_1"]);
    await lay(b, "s_3");
    expect(after("s_3")).toEqual(["Prime factors step 1 done", "Common divisors started", "Focused well today"]);
    b.desk.close();
  });

  test("Q61 what the code lays by its own kind bears the name as well, and reads as laid", async () => {
    const memo = { ...makeRecords()[0]!, progress: "", lesson_memo: "- 학부모 상담에서 숙제 양을 물으심" };
    const b = await openCism({ facts: { records: [memo] } });
    expect(changes(b)).toMatchObject([{ field: "s_4", after: `${PUPILS.vega.name}: 학부모 상담에서 숙제 양을 물으심`, evidence: [vegaDay] }]);
    expect(laidOut(b.t.job, cismModel(b.t.job)).parts["s_4"]!.map((p) => [p.is, p.guessed, p.named])).toEqual([["line", true, true]]);
    b.desk.close();
  });

  test("Q61 a sentence that lies under another heading moves to the open one by one press", async () => {
    const b = await openCism();
    await lay(b, "s_2");
    const line = cismModel(b.t.job).lines.find((x) => x.text === "Focused well today")!;
    b.t.press("cism:open:i_1");
    expect(b.t.press(`cism:place:${line.id}`)).toBe("");
    await until(() => b.t.job.ready);
    expect(changes(b).map((c) => [c.field, c.after.includes("Focused well today")])).toEqual([["i_1", true], ["s_2", false]]);
    // Where it lies in the open one the same place takes it out.
    expect([b.t.off(`cism:place:${line.id}`), b.t.press(`cism:back:${line.id}`)]).toEqual(["not there", ""]);
    b.desk.close();
  });

  test("Q61 an emptied text shows what the LMS has, for that is what stays there, and a line he takes off is shown as taken off", async () => {
    const b = await openCism({ facts: { live: makeLive({ i_1: "First line\nSecond line" }) } });
    b.t.job.set({ texts: { i_1: "" } });
    await until(() => b.t.job.ready);
    expect(changes(b).some((c) => c.field === "i_1")).toBe(false);
    expect(laidOut(b.t.job, cismModel(b.t.job)).parts["i_1"]!.map((p) => [p.is, p.text])).toEqual([["there", "First line"], ["there", "Second line"]]);
    b.t.job.set({ texts: { i_1: "Second line" }, his_words: { i_1: true } });
    const laid = laidOut(b.t.job, cismModel(b.t.job));
    expect([laid.parts["i_1"]!.map((p) => p.text), laid.gone["i_1"]]).toEqual([["Second line"], ["First line"]]);
    b.desk.close();
  });

  test("Q61 the room of a text is counted in letters, as the contract does: Korean has no less of it", async () => {
    const b = await openCism();
    const says = (): string => { const all = b.t.drawn().filter((n) => /^room( over)?$/.test(String(n.props["class"] ?? ""))); return JSON.stringify(all.map((n) => [n.props["class"], n.children.filter((c) => typeof c === "string").join("")])); };
    editNarrativeText(b.t.job, "m_2", "가".repeat(6_000));
    expect([says(), weekField(1).safeParse("가".repeat(6_000)).success]).toEqual(['[["room","6000 / 6000"]]', true]);
    editNarrativeText(b.t.job, "m_2", "가".repeat(6_001));
    expect([says(), weekField(1).safeParse("가".repeat(6_001)).success]).toEqual(['[["room over","6001 / 6000"]]', false]);
    b.desk.close();
  });

  test("Q62 a ring is wiped by a second press, also when the number was kept before", async () => {
    const b = await openCism({ facts: stored([{ field: REF_NOTE_VEGA, before: "", proposal: "90", text: "80", evidence: [`his_word:${WEEK}`] }]) });
    const on = (): unknown => b.t.drawn().find((n) => n.props["data-press"] === `cism:num:${REF_NOTE_VEGA}:80`)?.props["aria-pressed"];
    expect(on()).toBe("true");
    expect(b.t.press(`cism:num:${REF_NOTE_VEGA}:80`)).toBe("");
    expect(on()).toBe("false");
    await until(() => b.t.job.ready);
    expect(changes(b).some((c) => c.field === REF_NOTE_VEGA)).toBe(false);
    b.desk.close();
  });

  test("Q62 what the open box shows is what is saved: a valid number counts as typed, a wrong one holds Save and says where, an emptied one sends nothing", async () => {
    const b = await openCism(), box = (): unknown => b.t.drawn().find((n) => n.props["data-field"] === `cism:num:${REF_TEST_VEGA}`)?.props["value"], type = (v: string): void => { b.t.drawn().find((n) => n.props["data-field"] === `cism:num:${REF_TEST_VEGA}`)!.props.input!(v); };
    const goes = (): string | undefined => changes(b).find((c) => c.field === REF_TEST_VEGA)?.after, settled = async (): Promise<void> => { await until(() => b.t.job.ready); b.t.look(); };
    b.t.press(`cism:num:${REF_TEST_VEGA}:100`);
    await settled();
    // The box opens with the number that is entered, not empty over it.
    b.t.press(`cism:other:${REF_TEST_VEGA}`);
    expect([box(), goes()]).toEqual(["100", "100"]);
    type("87");
    expect([box(), b.t.off("does:save_n_fields") === undefined]).toEqual(["87", false]);
    await settled();
    expect([goes(), b.t.off("does:save_n_fields")]).toEqual(["87", undefined]);
    // Wrong: nothing of it and nothing older is sent, and the key says which box.
    b.t.press(`cism:num:${REF_NOTE_VEGA}:80`);
    type("870");
    await settled();
    expect([goes(), b.t.off("does:save_n_fields")]).toEqual([undefined, `Correct this number: ${cismModel(b.t.job).numbers.find((n) => n.field === REF_TEST_VEGA)!.label}`]);
    b.t.press("does:save_n_fields");
    await wait(30);
    expect(b.sent).toEqual([]);
    type("");
    await settled();
    expect([box(), goes(), b.t.off("does:save_n_fields")]).toEqual(["", undefined, undefined]);
    // The cross gives back what was entered before the box was opened.
    b.t.press(`cism:num-back:${REF_TEST_VEGA}`);
    await settled();
    expect([box(), goes()]).toEqual([undefined, "100"]);
    // Saved with the box open: what goes out is what it shows.
    b.t.press(`cism:other:${REF_TEST_VEGA}`);
    type("87");
    await settled();
    expect(b.t.press("does:save_n_fields")).toBe("");
    await until(() => b.sent.length > 0);
    expect((b.sent[0] as unknown as { fields: { field: string; text: string }[] }).fields.map((f) => [f.field, f.text])).toEqual([[REF_NOTE_VEGA, "80"], [REF_TEST_VEGA, "87"]]);
    b.desk.close();
  });

  test("Q62 Enter in the box enters, and the sheet takes figures, so that the keyboard never falls on a key of the foot", async () => {
    const b = await openCism();
    b.t.press(`cism:other:${REF_TEST_VEGA}`);
    const box = b.t.drawn().find((n) => n.props["data-field"] === `cism:num:${REF_TEST_VEGA}`)!;
    expect([box.props["data-enter"], b.t.off(`cism:num-set:${REF_TEST_VEGA}`)]).toEqual([`cism:num-set:${REF_TEST_VEGA}`, undefined]);
    expect(b.t.drawn().some((n) => n.props["data-keys"] !== undefined)).toBe(true);
    b.desk.close();
  });

  test("Q62 Enter right behind the last figure, before the sheet is drawn again, enters what he typed; a second one, or the cross, wipes nothing", async () => {
    const b = await openCism(), key = (id: string): (() => void) => b.t.drawn().find((n) => n.props["data-press"] === id)!.props.press as () => void;
    b.t.press(`cism:other:${REF_TEST_VEGA}`);
    const box = b.t.drawn().find((n) => n.props["data-field"] === `cism:num:${REF_TEST_VEGA}`)!, enter = key(`cism:num-set:${REF_TEST_VEGA}`), cross = key(`cism:num-back:${REF_TEST_VEGA}`), entered = (): unknown => (b.t.job.edits["numbers"] as Record<string, string>)[REF_TEST_VEGA];
    (box.props.input as (v: string) => void)("87");
    enter();
    expect(entered()).toBe("87");
    enter(); cross();
    expect(entered()).toBe("87");
    b.desk.close();
  });

  test("Q60 on the phone the names stand as one row that never goes off the page: whose sentences these are, a key back and the next pupil by name", async () => {
    const b = await openCism({ size: "phone" }), row = (): string[] => b.t.drawn().flatMap((n) => { const p = String(n.props["data-press"] ?? ""); return p.startsWith("cism:pupil:") ? [`${p.slice(11)}${n.props["aria-pressed"] === "true" ? "*" : ""}`] : []; });
    b.t.job.typed.set("open_narrative", "s_1");
    b.t.job.typed.set("pupil", "all");
    const pupils = [...new Set([...cismModel(b.t.job).lines, ...cismModel(b.t.job).missing].map((x) => x.student))], met: string[] = [];
    expect(pupils.length).toBeGreaterThan(1);
    for (let i = 0; i <= pupils.length; i++) {
      const [back, at, next, ...more] = row();
      expect([at!.endsWith("*"), more, new Set([back, at, next]).size]).toEqual([true, [], 3]);
      met.push(at!.slice(0, -1));
      b.t.press(`cism:pupil:${next}`);
    }
    expect(met).toEqual(["all", ...pupils]);
    b.desk.close();
  });

  test("Q62 a number that the LMS got meanwhile is not written over: his own is shown beside it and one press lets it go", async () => {
    const b = await openCism();
    expect(b.t.press(`cism:num:${REF_TEST_VEGA}:70`)).toBe("");
    await until(() => b.t.job.ready);
    const draw = b.page.jobs.draw.bind(b.page.jobs);
    b.page.jobs.draw = (kind, ask, extra) => draw(kind, ask, kind === "cism" ? { ...extra, facts: { live: makeLive({}, { [REF_TEST_VEGA]: "95" }) } } : extra);
    await b.t.job.ask(true);
    await lay(b);
    b.t.look();
    expect(b.t.off("does:save_n_fields")).not.toBeUndefined();
    expect(b.t.press(`cism:drop-mine:${REF_TEST_VEGA}`)).toBe("");
    await until(() => b.t.job.ready);
    b.t.look();
    expect([b.t.off("does:save_n_fields"), changes(b).map((c) => c.field)]).toEqual([undefined, ["s_1"]]);
    b.desk.close();
  });

  test("R4 ringing a number never takes Save away: what must be in sight is the text of the approval, and the head bears no count that changes with it", async () => {
    const b = await openCism(), blocks = (): { word: string; is: string }[] => b.t.job.shown!.view.pages.flatMap((p) => p.blocks) as never, meta = (): string => JSON.stringify(blocks().find((x) => x.word === "cism.meta"));
    await lay(b);
    b.t.look();
    expect(b.t.off("does:save_n_fields")).toBeUndefined();
    const was = meta();
    b.t.press(`cism:num:${REF_NOTE_VEGA}:80`);
    await until(() => b.t.job.ready);
    expect(meta()).toBe(was);
    // He is far down in the numbers: only the ring he has just drawn is in sight.
    expect(b.t.off("does:save_n_fields")).toBe("Look at all of it first");
    b.t.job.saw([blocks().findIndex((x) => x.word === REF_NOTE_VEGA)]);
    expect(b.t.off("does:save_n_fields")).toBeUndefined();
    b.desk.close();
  });

  test("Q62 five numbers are printed on the scale of last week, his own among them", async () => {
    const b = await openCism({ facts: { previous: makePrevious({}, { [REF_NOTE_VEGA]: "85" }) } });
    const m = cismModel(b.t.job), num = (field: string) => m.numbers.find((n) => n.field === field)!;
    expect(scaleOf(m, num(REF_NOTE_VEGA))).toEqual(["100", "90", "85", "80", "70"]);
    expect(scaleOf({ ...m, numbers: m.numbers.map((n) => ({ ...n, previous: n.kind === "think_note" ? "4" : n.previous })) }, { ...num(REF_NOTE_VEGA), previous: "4" })).toEqual(["5", "4", "3", "2", "1"]);
    b.desk.close();
  });

  test("Q60 the tool opens the week that waits, for the teacher whose it is, not the week of today", () => {
    const row = { part: "effect", student: "", key: "unfinished:week:t-9|2026-12-28", revision: "", about: "t-9|2026-12-28", label: "", state: "queued", kind: "cism", day: "2026-12-28", n: 0, text: "", early: 0, copied: 0, was: "" } as never;
    expect(cismFace.input(null, row, "2027-01-15")).toEqual({ teacher: "t-9", week: "2026-12-28" });
    expect(cismFace.input(null, undefined, "2027-01-15")).toEqual({ teacher: TEACHER, week: WEEK });
  });

  test("Q60 one press reads until the LMS has answered", async () => {
    const b = await openCism(), rigel = cismModel(b.t.job).missing[0]!, orig = b.page.job.bind(b.page);
    let asked = 0;
    b.page.job = async (kind, ask) => {
      if (kind !== "daily_record") return orig(kind, ask);
      const view = { title: kind, pages: [{ blocks: [] }], presses: [] }, late = ++asked < 3;
      return { view, example: false, answer: { job: "daily_record", view, digest: "", base: late ? "" : baseDigest("progress: x"), content: {}, recipient: "lms:record", saw: {}, ...(late ? { code: "reading" } : {}) } };
    };
    await readUntilKnown(b.t.job, rigel.student, rigel.day, 5);
    expect(asked).toBe(3);
    await until(() => b.sent.some((p) => p.do === "keep_there"));
    b.desk.close();
  });

  test("Q63 one press saves the week whatever he did before: a day out, guessed sentences taken out, a text of his own, a number", async () => {
    const ways: Record<string, (b: Awaited<ReturnType<typeof openCism>>) => void> = {
      "a number": () => {},
      "guessed sentences out": (b) => { b.t.press("cism:all-out:s_1"); },
      "a day out": (b) => { b.t.press("cism:layer:2027-01-11"); },
      "a text of his own": (b) => { b.t.press("cism:open:m_2"); editNarrativeText(b.t.job, "m_2", "Teacher own summary"); },
      "names written": (b) => { b.t.press("cism:open:s_1"); b.t.press("cism:names:s_1"); },
    };
    const sent: Record<string, unknown> = {};
    for (const [name, way] of Object.entries(ways)) {
      const b = await openCism();
      const kept: { fields: unknown[] } = { fields: [] }, draw = b.page.jobs.draw.bind(b.page.jobs), answer = b.page.answer.bind(b.page);
      b.page.answer = (p) => { const a = answer(p); if (p.do === "write_cism" && a.is === "kept") kept.fields = p.fields; return a; };
      b.page.jobs.draw = (kind, ask, extra) => draw(kind, ask, kind === "cism" && kept.fields.length > 0 ? { ...extra, facts: { week: { key: `${TEACHER}|${WEEK}`, revision: "r-week-2", props: { state: "draft", fields: kept.fields } } } } : extra);
      await lay(b);
      way(b);
      b.t.press(`cism:num:${REF_NOTE_VEGA}:80`);
      await until(() => b.t.job.ready);
      const was = changes(b);
      b.t.look();
      expect([name, b.t.press("does:save_n_fields")]).toEqual([name, ""]);
      await wait(150);
      sent[name] = [b.sent.map((p) => p.do), JSON.stringify((b.sent[1] as { content?: { changes?: unknown } } | undefined)?.content?.changes) === JSON.stringify(was)];
      b.desk.close();
    }
    expect(sent).toEqual(Object.fromEntries(Object.keys(ways).map((k) => [k, [["write_cism", "approve_text"], true]])));
  });

  test("R4 every block of the view is carried by the drawing, on both sizes", async () => {
    for (const size of ["pc", "phone"] as const) {
      const b = await openCism({ size });
      b.t.press(`cism:num:${REF_NOTE_VEGA}:80`);
      await until(() => b.t.job.ready);
      const drawn = new Set(b.t.drawn().map((n) => n.props["data-n"]).filter((n) => n !== undefined));
      expect([size, [...drawn].sort((x, y) => Number(x) - Number(y))]).toEqual([size, b.t.job.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i)]);
      b.desk.close();
    }
  });
});
