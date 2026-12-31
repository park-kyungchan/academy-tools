/** The page's half of the homework circle: what he is told of the last homework, what a press gives back of a proposal, and what a choice keeps of what he saw. */
import { expect, test } from "bun:test";
import { itemKey, PUPILS, TODAY } from "../../../contract/invented/class.ts";
import type { JobKind } from "../../../contract/job/kind.ts";
import clinicKind from "../../../contract/job/kinds/clinic.ts";
import dailyRecord from "../../../contract/job/kinds/daily-record.ts";
import nextTime, { type NextTimeContent } from "../../../contract/job/kinds/next-time.ts";
import type { Press } from "../../../contract/messages/press.ts";
import words from "../../../contract/words/next-time.ts";
import clinicFace from "../../jobs/clinic.ts";
import recordFace from "../../jobs/daily-record.ts";
import nextFace from "../../jobs/next-time.ts";
import { bench, text, until, wait, type Bench, type Tool } from "./open.ts";

const VEGA = PUPILS.vega.key, MIRA = PUPILS.mira.key;
type Given = Extract<Press, { do: "set_homework" }>;
type Chosen = Extract<Press, { do: "choose_clinic" }>;
const contentOf = (t: Tool): NextTimeContent => t.job.answer?.content as unknown as NextTimeContent;
const chosen = (t: Tool): string[] => t.drawn().filter((n) => String(n.props["data-press"]).startsWith("line:") && n.props["aria-pressed"] === "true").map((n) => String(n.props["data-press"]).slice(5));
const given = async (b: Bench): Promise<Given> => { b.desk.flushMoments(); await until(() => b.sent.some((p) => p.do === "set_homework")); return b.sent.findLast((p): p is Given => p.do === "set_homework")!; };

// ---- What became of the last homework ----

const RESULT = { homework: "h-1", given_on: "2027-01-06", due_on: "2027-01-08", source: "check", grade: "4", from_day: "2027-01-08", next_day: "2027-01-08", cause: "", done_percent: "100" };
const lineOf = async (rows: readonly object[] | null, language: "en" | "ko" = "en"): Promise<string | null> => {
  const kind: JobKind = rows === null ? nextTime : { ...nextTime, beside: () => ({ hw_results: rows }) };
  const b = await bench({ faces: [nextFace], kinds: [kind] });
  b.desk.settings.language = language;
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY }), line = t.drawn().find((n) => String(n.props.class).split(" ").includes("nt-last"));
  // It is told, and there is nothing to press in it.
  if (line) expect(JSON.stringify(line)).not.toContain("data-press");
  b.desk.close();
  return line ? text(line).replace(/\s+/g, " ").trim() : null;
};
test("one line says what became of the last homework, and from which day that is known", async () => {
  expect(await lineOf([RESULT])).toBe("Last homework A · done 100 % checked on 1/8");
  expect(await lineOf([RESULT], "ko")).toContain("1/8 검사");
  // Read out of a record: a grade, and no share.
  expect(await lineOf([{ ...RESULT, source: "record", grade: "2", done_percent: "" }])).toBe("Last homework B from the record of 1/8");
  // The one before this lesson, however the rows come in; one given today is not the last one.
  expect(await lineOf([{ ...RESULT, homework: "h-0", given_on: "2026-12-30", from_day: "2027-01-04" }, RESULT, { ...RESULT, homework: "h-2", given_on: TODAY, from_day: TODAY }])).toContain("1/8");
}, 15_000);
test("where nobody knows what became of it, the line says so and why, and no grade is made up", async () => {
  const none = { ...RESULT, source: "", grade: "", done_percent: "", from_day: "" };
  expect(await lineOf([{ ...none, next_day: "", cause: "no_next_lesson" }])).toBe("Last homework Not known not checked, and no lesson record since");
  expect(await lineOf([{ ...none, cause: "absent" }])).toBe("Last homework Not known absent on 1/8");
  expect(await lineOf([{ ...none, cause: "no_grade" }])).toBe("Last homework Not known no grade in the record of 1/8");
  expect(await lineOf([{ ...none, cause: "no_grade" }], "ko")).toContain("결과 모름");
  expect(await lineOf([])).toBeNull();
  // A draft that does not bring the results: nothing is guessed out of the past homeworks.
  expect(await lineOf(null)).toBeNull();
}, 15_000);
test("the word for less this time is true when much came back undone and when only a grade below A is known", () => {
  expect(words["hw_less_after_undone"]).toEqual(["Less this time: the last homework fell short", "지난 숙제가 아쉬워서 이번엔 조금만"]);
});

// ---- A proposal goes back as it came ----

type Facts = Record<string, unknown> & { book: { key: string; parent: string; level: string; title: string; printed_no: string; position: number; page: number; paper_no: string }[]; sections: { section: string; items: string }[] };
/** The same draft made from other facts than the invented class has. */
const nextWith = (change: (f: Facts) => Facts): JobKind => { const kind = nextTime as unknown as JobKind; return { ...kind, derive: (i, f, e) => kind.derive(i, change(f as Facts) as never, e) } as JobKind; };
/** Nobody has counted Step 2. */
const uncounted = nextWith((f) => ({ ...f, sections: f.sections.map((s) => (s.section === "ZZ01|12|2" ? { ...s, items: "" } : s)) }));
/** One small unit more behind the proposed one. */
const longer = nextWith((f) => ({ ...f, book: [...f.book, ...([["ZZ01|13", "ZZ01|10", "small", "Common multiples", "3", 8], ["ZZ01|13|1", "ZZ01|13", "section", "Step 1", "1", 9]] as const).map(([key, parent, level, title, printed_no, position]) => ({ key, parent, level, title, printed_no, position, page: 0, paper_no: "" }))] }));

test("a proposal with a section whose size nobody knows goes back exactly as it came", async () => {
  // The three ways in which a service may say it: no count, what is known of it, and a field that this page has never heard of.
  for (const value of [{ units: ["ZZ01|12|2"] }, { units: ["ZZ01|12|1", "ZZ01|12|2"], item_count_known: 8 }, { units: ["ZZ01|12|2"], basis: "loop" }]) {
    const b = await bench({ faces: [nextFace], kinds: [uncounted] });
    b.page.jobs.beside.proposals = [{ object: `student:${VEGA}`, rule: "homework_amount@2", value, reason: "hw_next_units", hidden: false }];
    b.page.jobs.tellBeside();
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    t.job.set({ units: value.units });
    await until(() => t.job.ready);
    expect(contentOf(t).unknown_items).toBe(true);
    expect(t.press("does:give_homework")).toBe("");
    expect(b.desk.why).toBeNull();
    const p = await given(b);
    expect(p.decided).toMatchObject({ rule: "homework_amount@2" });
    expect((p.decided as { proposed?: unknown }).proposed).toEqual(value);
    // What he gives says for itself that nobody has counted all of it.
    expect(p.item_count).toBeUndefined();
    expect(p.item_count_known).toBe(value.units.length === 2 ? 8 : 0);
    b.desk.close();
  }
}, 15_000);
test("a small unit that is proposed whole lies on the way as its sections and is never sent beside them", async () => {
  const b = await bench({ faces: [nextFace], kinds: [longer] });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  if (t.off("fill") !== "not there") { t.press("fill"); await until(() => t.job.ready); }
  expect(contentOf(t).units).toEqual(["ZZ01|12"]);
  expect(chosen(t)).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  expect(t.off("line:ZZ01|12")).toBe("not there");
  // One section more: the unit and its sections are never both in it.
  expect(t.press("line:ZZ01|13|1")).toBe("");
  await until(() => t.job.ready);
  const units = contentOf(t).units;
  expect(units.includes("ZZ01|12") && units.some((u) => u.startsWith("ZZ01|12|"))).toBe(false);
  expect(chosen(t)).toEqual(["ZZ01|12|1", "ZZ01|12|2", "ZZ01|13|1"]);
  expect(contentOf(t).item_count).toBe(18);
  b.desk.close();
}, 15_000);

test("a unit that is proposed to be solved can be given as a preview with its film instead, by one press, while none of it is chosen", async () => {
  const two = nextWith((f) => ({ ...f, book: [...f.book, ...([["ZZ01|13", "ZZ01|10", "small", "Common multiples", "3", 8], ["ZZ01|13|1", "ZZ01|13", "section", "Step 1", "1", 9]] as const).map(([key, parent, level, title, printed_no, position]) => ({ key, parent, level, title, printed_no, position, page: 0, paper_no: "" }))], sections: [...f.sections, { ...f.sections[3]!, section: "ZZ01|13|1", parent: "ZZ01|13", position: 9, items: "9" }] }));
  const b = await bench({ faces: [nextFace], kinds: [two] });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  if (t.off("fill") !== "not there") { t.press("fill"); await until(() => t.job.ready); }
  expect(contentOf(t).proposal?.units).toEqual(["ZZ01|12", "ZZ01|13"]);
  // All of it is chosen: the unit lies as its sections and nowhere else.
  expect(chosen(t)).toEqual(["ZZ01|12|1", "ZZ01|12|2", "ZZ01|13|1"]);
  expect(t.off("line:ZZ01|13")).toBe("not there");
  // Up to the unit before it, and this one looked at beforehand.
  t.press("line:ZZ01|12|2");
  await until(() => t.job.ready);
  expect(t.off("line:ZZ01|12")).toBe("not there");
  expect(t.press("line:ZZ01|13")).toBe("");
  await until(() => t.job.ready);
  expect(chosen(t)).toEqual(["ZZ01|12|1", "ZZ01|12|2", "ZZ01|13"]);
  expect(contentOf(t).text).toContain("Common multiples 예습 및 예습영상 업로드");
  expect(contentOf(t).item_count).toBe(18);
  expect(t.press("line:ZZ01|13")).toBe("");
  await until(() => t.job.ready);
  expect(chosen(t)).toEqual(["ZZ01|12|1", "ZZ01|12|2"]);
  b.desk.close();
}, 15_000);

// ---- The clinic keeps what lay there ----

const chosenIn = (b: Bench): Chosen => b.sent.findLast((p): p is Chosen => p.do === "choose_clinic")!;
const lay = (p: Chosen, what: string): string[] => p.decided.seen.filter((s) => s.what === what).flatMap((s) => s.value.split(" "));
test("a clinic keeps what it showed and what he took out of it, also after an amended choice, and asks no reason", async () => {
  const b = await bench({ faces: [clinicFace], kinds: [clinicKind] });
  b.page.jobs.open("clinic");
  const t = await b.tool(MIRA, { student: MIRA, day: TODAY });
  await until(() => t.job.ready);
  const shown = t.drawn().filter((n) => n.tag === "li" && /^q( |$)/.test(String(n.props.class))).map((n) => String(n.props.key));
  t.press(`take:${itemKey(4)}`);
  await until(() => t.job.ready);
  expect(t.press("take-clinic")).toBe("");
  expect(b.desk.why).toBeNull();
  // One more is struck out while the choice rests: what is kept is what went out.
  t.press(`take:${itemKey(5)}`);
  expect(b.desk.why).toBeNull();
  b.desk.flushMoments();
  await until(() => b.sent.some((p) => p.do === "choose_clinic"));
  const p = chosenIn(b);
  expect(lay(p, "clinic.shown").sort()).toEqual([...shown].sort());
  expect(lay(p, "clinic.taken_out").sort()).toEqual([itemKey(4), itemKey(5)].sort());
  expect(lay(p, "clinic.taken_out").sort()).toEqual([...p.dropped].sort());
  expect((p.decided as { reason_code?: unknown }).reason_code).toBeUndefined();
  b.desk.close();
}, 15_000);
test("a clinic keeps the test that he took out, and another choice than the proposed kind asks no reason", async () => {
  const b = await bench({ faces: [clinicFace], kinds: [clinicKind] });
  b.page.jobs.open("clinic");
  b.page.jobs.beside.proposals = [{ object: `student:${MIRA}`, rule: "clinic_from_wrong@1", value: { kind: "weak_units", sources: [], items: [] }, reason: "clinic_from_wrong", hidden: false }];
  b.page.jobs.tellBeside();
  await until(() => (b.desk.board?.proposals.length ?? 0) === 1);
  const t = await b.tool(MIRA, { student: MIRA, day: TODAY });
  await until(() => t.job.ready);
  if (t.drawn().every((n) => !String(n.props["data-press"]).startsWith("source:"))) t.press("from");
  const one = String(t.drawn().find((n) => String(n.props["data-press"]).startsWith("source:"))!.props["data-press"]).slice(7);
  t.press(`source:${one}`);
  await until(() => t.job.ready);
  expect(t.press("take-clinic")).toBe("");
  expect(b.desk.why).toBeNull();
  b.desk.flushMoments();
  await until(() => b.sent.some((p) => p.do === "choose_clinic"));
  expect(lay(chosenIn(b), "clinic.sources_out")).toEqual([one]);
  b.desk.close();
}, 15_000);

// ---- The draft of the record ----

test("the draft of the record says from which day the lines under way come, where the draft tells it", async () => {
  const facts = { ...(dailyRecord.fixtures.ok.facts as object), proposal: { previousLesson: { date: "2027-01-06", attendance: "Y", progress: "- Orrery 1-1, Common divisors, Step 1 진행 중" } } };
  const kind: JobKind = { ...dailyRecord, fixtures: { ...dailyRecord.fixtures, ok: { ...dailyRecord.fixtures.ok, facts } } };
  for (const [k, says, not] of [[{ ...kind, beside: () => ({}) }, "Under way last time", "Under way on"], [{ ...kind, beside: () => ({ carryover_day: "2027-01-06" }) }, "Under way on 1/6", "Under way last time"]] as const) {
    const b = await bench({ faces: [recordFace], kinds: [k] });
    b.page.jobs.open("daily_record", "open", VEGA);
    await wait();
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    for (const n of t.drawn().map((x) => String(x.props["data-press"])).filter((x) => x === "leaf:today")) t.press(n);
    expect(t.says()).toContain(says);
    expect(t.says()).not.toContain(not);
    b.desk.close();
  }
}, 15_000);
