import { afterAll, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { memoryStore } from "../schema/try/rules.ts";
import { emptyWorld } from "../fake/edu-ops.ts";
import { PUPILS, TODAY } from "../invented/class.ts";
import { carryOut, type Told } from "../job/carry-out.ts";
import { conform, fakeTools, SETTINGS, unshown } from "../job/conform.ts";
import { bytesOf, draftOf, drawn, fullest, tooLong } from "../job/drawn.ts";
import { Readings, type Asked, type Sources } from "../job/gather.ts";
import { unbuilt, type Draft, type JobKind } from "../job/kind.ts";
import { filesOf, itemFile, paperOf, renderCall, rowCalls, type PrintPaper } from "../job/print-item.ts";
import { fillCall, findCall, missingTypes, type Search } from "../job/search.ts";
import { isUnbuilt, unbuiltIn, UNBUILT, unlockedFor } from "../job/unbuilt.ts";
import { storeRef } from "../keys.ts";
import { BLOCKS_A_PAGE, BOUNDS } from "../messages/api.ts";
import { buildArgv, OP_IDS } from "../ops/table.ts";
import { WORDS, WORD_FILES } from "../words.ts";
import { effectOf, jobOf, JOBS } from "../job/registry.ts";
import { DAY } from "../invented/day.ts";
import { jobWith } from "../invented/play.ts";
import { EFFECT_KINDS, JOB_KINDS, type EffectKind, type JobKindId } from "../vocabulary.ts";
import { sweep } from "../job/scratch.ts";

afterAll(sweep);

const here = join(import.meta.dir, "..");

/** Words that the views need since they show everything (R49); `conform` asks for each word that a fixture shows, this for all recipients. */
const SHOWN = ["to_record", "to_report", "to_parent_of_report", "to_clinic", "to_exam", "to_assign", "to_weekly", "to_drive_reports", "record_codes", "print_way", "make_as", "minutes", "day"];
test("J6 the table has the words that the views need", () => { expect(SHOWN.filter((w) => !Object.hasOwn(WORDS, w))).toEqual([]); });

/** The operations that make an effect of this kind happen. */
const opsOf = (kind: EffectKind): string[] => OP_IDS.filter((id) => { const a = buildArgv(id, {}, new Set()); return !a.ok && a.code === "kind_locked" && a.field === kind; });
/** What must hold of a kind of work that has only its name: it says so to whoever asks, and nobody can come to it. */
function shut(id: JobKindId, jobs: readonly JobKind[]): string[] {
  const j = jobs.find((x) => x.id === id)!, wrong: string[] = [], built = jobs.filter((x) => !isUnbuilt(x));
  if (!unbuiltIn(jobs).includes(id)) wrong.push("it is not listed as unbuilt");
  for (const given of [undefined, null, {}, "", 0, { student: PUPILS.vega.key, day: TODAY }, ...built.map((x) => x.fixtures.ok.input)])
    for (const part of ["input", "facts", "edits"] as const) if (j[part].safeParse(given).success) wrong.push(`${part} takes something`);
  const asks: Record<string, () => unknown> = { reads: () => j.reads({}, "", {}), derive: () => j.derive({}, {}, {}), view: () => j.view({} as never, "pc"), press: () => j.press({}, {} as never, {}), fixtures: () => j.fixtures };
  for (const [name, does] of Object.entries(asks)) { let said = "nothing"; try { does(); } catch (e) { said = String(e); } if (!said.includes(`not built yet: ${id}`)) wrong.push(`${name} says ${said}`); }
  if (j.effects.length) wrong.push("it carries something out");
  // Offered nowhere: no view of a built job leads to it, at no size, and no press of the invented day goes by it.
  for (const x of built) for (const fx of Object.values(x.fixtures)) for (const size of ["pc", "phone"] as const)
    for (const p of x.view(draftOf(x, fx.input, fx.facts, fx.edits) as Draft<never>, size).presses) if (p.does === id || p.word === id) wrong.push(`${x.id} leads to it`);
  // And no kind of effect that only it could serve can be opened, whatever stands in the store.
  const served = new Set(built.flatMap((x) => x.effects.map((e) => e.kind))), open = unlockedFor(EFFECT_KINDS, jobs);
  for (const kind of EFFECT_KINDS) {
    if (open.has(kind) !== served.has(kind)) wrong.push(`${kind} is ${open.has(kind) ? "open" : "locked"}`);
    if (!served.has(kind)) for (const op of opsOf(kind)) { const a = buildArgv(op, {}, open); if (a.ok || a.code !== "kind_locked") wrong.push(`${op} is not locked`); }
  }
  return wrong;
}
/** The part of jobs.md that builds what had only its name when the parts began. A line stays when its job is built: parts run side by side, and none touches a file of another. */
const PART: Partial<Record<JobKindId, string>> = { next_time: "4", pupil_card: "4a", lesson_steps: "4b", marks: "4b", week_list: "8", on_the_way: "14" };
const holds = async (j: JobKind): Promise<void> => { expect(await conform(j, memoryStore())).toEqual([]); };
for (const j of JOBS) if (isUnbuilt(j)) {
  test(`J1 ${j.id} is not built: it says so, is offered nowhere, and nothing that only it serves can go out`, () => {
    expect(shut(j.id, JOBS)).toEqual([]);
    expect(UNBUILT).toContain(j.id);
    for (const kind of EFFECT_KINDS) expect(() => effectOf(j.id, kind)).toThrow();
  });
  test.failing(`J1 ${j.id} holds its own four fixtures: part ${PART[j.id]} of jobs.md builds it`, () => holds(j));
} else test(`J1 ${j.id} holds its own four fixtures: ok, refused, drift, unverified`, () => holds(j));
test("J1 what is not built is what a later part of jobs.md builds, and nothing else", () => { expect(UNBUILT.filter((id) => PART[id] === undefined)).toEqual([]); });
test("J1 every kind has a file for its words, and the table of words holds them all", async () => {
  const kinds = readdirSync(join(here, "job/kinds")).sort(), files = readdirSync(join(here, "words")).filter((f) => f !== "codes.ts" && f !== "jobs.ts").sort();
  expect(files).toEqual(kinds);
  for (const f of files) expect(WORD_FILES).toContain(((await import(join(here, "words", f))) as { default: (typeof WORD_FILES)[number] }).default);
});
test("J1 a kind that only an unbuilt job serves stays locked, and one that a second job serves too does not", () => {
  const without = (id: JobKindId): JobKind[] => JOBS.map((j) => (j.id === id ? unbuilt(id, "planted") : j));
  const week = without("cism");
  expect([shut("cism", week), opsOf("cism").length > 0]).toEqual([[], true]);
  expect([...EFFECT_KINDS].filter((k) => !unlockedFor(EFFECT_KINDS, week).has(k))).toEqual(["cism"]);
  const two = without("exam_paper");
  expect([...EFFECT_KINDS].filter((k) => !unlockedFor(EFFECT_KINDS, two).has(k))).toEqual(["exam_paper", "exam_assign"]);
  // Two jobs may share a kind (R10): it is served while one of them is built.
  const shared = [...without("book_report"), { ...jobOf("print")!, id: "homework_check" as const, effects: jobOf("book_report")!.effects }];
  expect(unlockedFor(EFFECT_KINDS, shared).has("drive")).toBe(true);
  // The gate still decides: what it does not let go is locked, whoever is built.
  expect([...unlockedFor(["print"])]).toEqual(["print"]);
  // A job that only claims to be unbuilt, or that is offered somewhere, is found.
  const claims = (j: JobKind): JobKind => Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(j), effects: { value: jobOf("cism")!.effects } }) as JobKind;
  const half = week.map((j) => (j.id === "cism" ? claims(j) : j.id === "print" ? { ...j, view: ((d, size) => { const v = jobOf("print")!.view(d, size); return { ...v, presses: [...v.presses, { word: "cism", does: "cism" }] }; }) as JobKind["view"] } : j));
  expect([...new Set(shut("cism", half))]).toEqual(["it carries something out", "print leads to it"]);
});

test("J2 every kind of work has one job, and every effect is carried out by at least one, each job naming a kind once", () => {
  expect(JOBS.map((j) => j.id).sort()).toEqual([...JOB_KINDS].sort());
  expect([...new Set(JOBS.flatMap((j) => j.effects.map((e) => e.kind)))].sort()).toEqual([...EFFECT_KINDS].sort());
  for (const j of JOBS) expect({ id: j.id, kinds: new Set(j.effects.map((e) => e.kind)).size }).toEqual({ id: j.id, kinds: j.effects.length });
  expect(jobOf("no such job")).toBeUndefined();
});

test("J3 the core names no job, and no job imports another", () => {
  const core = ["job/kind.ts", "job/parts.ts", "job/carry-out.ts", "job/conform.ts", "job/drawn.ts", "job/gather.ts", "job/print-item.ts", "job/search.ts", "job/unbuilt.ts", "effect/states.ts", "effect/store.ts", "effect/approval.ts", "store/memory.ts"];
  for (const f of core) for (const id of JOB_KINDS) expect({ f, id, named: readFileSync(join(here, f), "utf8").includes(`"${id}"`) }).toEqual({ f, id, named: false });
  for (const f of readdirSync(join(here, "job/kinds"))) expect({ f, imports: [...readFileSync(join(here, "job/kinds", f), "utf8").matchAll(/from "(\.\/[^"]+|\.\.\/registry[^"]*)"/g)].length }).toEqual({ f, imports: 0 });
});

test("J4 what he approves on the invented day is what the jobs can carry out", () => {
  let looked = 0;
  for (const s of DAY) {
    if (s.by !== "teacher" || (s.press.do !== "approve_text" && s.press.do !== "request_effect")) continue;
    const r = (effectOf(jobWith(s.press.kind), s.press.kind).content as { safeParse: (v: unknown) => { success: boolean } }).safeParse(s.press.content);
    expect({ why: s.why, fits: r.success }).toEqual({ why: s.why, fits: true });
    looked++;
  }
  expect(looked).toBeGreaterThan(15);
  expect(() => effectOf("counselling", "print")).toThrow("the job counselling carries out no print");
});

test("J5 a sheet of answers is a print of its own for him, never with anything of one pupil, and only when it holds the answers", async () => {
  const j = jobOf("print")!, ready = { printers: [{ name: "bench", state: "ready" }] }, edits = j.edits.parse({ printer: "bench" });
  const paper = { name: "clinic.pdf", sha256: "1".repeat(64), pages: 2, role: "student" }, answers = { name: "clinic-answer.pdf", sha256: "2".repeat(64), pages: 1, role: "answer", answers: "known" };
  const draft = (input: object, files: object[]): Draft<{ files: object[] }> => j.derive(j.input.parse({ day: TODAY, thing: "set", ...input }), j.facts.parse({ files, ...ready }), edits) as Draft<{ files: object[] }>;
  const his = draft({ subject: "teacher:t-1" }, [answers]);
  expect([his.stops, draft({ subject: "class:one" }, [paper]).stops]).toEqual([[], []]);
  const one = PUPILS.mira.key;
  for (const input of [{ subject: one }, { subject: "class:one", student: one }, { subject: "class:one", paper: "c-try" }]) expect(draft(input, [paper, answers]).stops).toEqual(["answer_key_in_print"]);
  for (const bad of [{ ...answers, answers: "unknown" }, { ...answers, answers: undefined }]) expect(draft({ subject: "teacher:t-1" }, [bad]).stops).toEqual(["answer_not_known"]);

  // What he approves says which file it is, so the runner refuses it for a pupil too, whoever put it into the queue. Nothing was called.
  expect(his.content.files).toEqual([{ name: "clinic-answer.pdf", sha256: "2".repeat(64), pages: 1, role: "answer" }]);
  const told: Told[] = [], tools = fakeTools(emptyWorld(), "ok", told);
  await carryOut(effectOf("print", "print"), { subject: one, thing: "set", day: TODAY, recipient: "printer:bench", content: his.content as never, base: "", lms: "", dir: "", plan: "", approve: "", settings: SETTINGS, graded: () => true }, { ...tools, run: () => { throw new Error("a call"); } });
  expect(told).toEqual([{ name: "refuse", code: "answer_key_in_print" }]);
});

const draftIn = (id: JobKindId, edits?: unknown): Draft<never> => { const j = jobOf(id)!, fx = j.fixtures.ok; return draftOf(j, fx.input, fx.facts, edits ?? fx.edits) as Draft<never>; };
test("J7 what he approves and does not see is named by its path: a code, a pupil, a field, the recipient, the end of a text", () => {
  const open = () => false, of = (id: JobKindId, d: Draft<never>, view: JobKind["view"], unseen?: string[]) => unshown({ view, ...(unseen ? { unseen } : jobOf(id)!.unseen ? { unseen: jobOf(id)!.unseen! } : {}) }, d, open);
  const without = (id: JobKindId, ...words: string[]): JobKind["view"] => (d, size) => { const v = jobOf(id)!.view(d, size); return { ...v, pages: v.pages.map((p) => ({ blocks: p.blocks.filter((b) => !words.includes(b.word)) })) }; };
  const record = draftIn("daily_record", { dailyTestAssessment: "9" });
  expect(of("daily_record", record, jobOf("daily_record")!.view)).toEqual([]);
  expect(of("daily_record", record, without("daily_record", "record_codes"))).toEqual(["attendance is not shown on pc", "dailyTestAssessment is not shown on pc", "attendance is not shown on phone", "dailyTestAssessment is not shown on phone"]);
  expect(of("daily_record", record, without("daily_record", "to_record"))).toEqual(["the recipient is not shown on pc", "the recipient is not shown on phone"]);
  const exam = jobOf("exam_paper")!, giving = draftOf(exam, exam.fixtures.drift.input, exam.fixtures.drift.facts, exam.fixtures.drift.edits) as Draft<never>;
  expect(of("exam_paper", giving, without("exam_paper", "pupils")).filter((x) => x.endsWith("pc"))).toEqual(["targets is not shown on pc", "targets.*.studentName is not shown on pc", "targets.*.gradeNo is not shown on pc", "targets.*.clsNo is not shown on pc"]);
  // A view that shows only the first words of a text, and one that shows the phone less than the PC.
  const cut: JobKind["view"] = (d, size) => { const v = jobOf("daily_record")!.view(d, size); return { ...v, pages: v.pages.map((p) => ({ blocks: p.blocks.map((b) => (b.is === "edit" ? { ...b, text: b.text.slice(0, 5) } : b)) })) }; };
  expect(of("daily_record", record, cut)).toContain("progress is not shown on pc");
  const less: JobKind["view"] = (d, size) => { const v = jobOf("daily_record")!.view(d, size); return size === "pc" ? v : { ...v, pages: v.pages.slice(0, 1) }; };
  expect(of("daily_record", record, less)).toEqual(["the recipient is not shown on phone"]);
  // Only a digest, a number, a key or a fixed word may be left out, and only by name.
  expect(of("daily_record", record, jobOf("daily_record")!.view, ["progress"])).toEqual(["progress may not be left out: it is no digest, number, key or fixed word"]);
  expect(of("print", draftIn("print"), jobOf("print")!.view, [])).toEqual(["files.*.sha256 is not shown on pc", "files.*.sha256 is not shown on phone"]);
});

test("J8 what does not fit goes on a further page, and the codes of a record stand on the first one at both sizes", () => {
  const j = jobOf("cism")!, fx = j.fixtures.ok, week = structuredClone(fx.facts) as { week: { props: { fields: { field: string; before: string; proposal: string; text: string; evidence: string[] }[] } } };
  week.week.props.fields = Array.from({ length: 12 }, (_, i) => ({ field: String(i).padStart(64, "0"), before: "", proposal: "", text: `Text ${i}`, evidence: ["p-invented-3|2027-01-11"] }));
  const d = draftOf(j, fx.input, week, fx.edits) as Draft<never>, blocks = (size: "pc" | "phone") => j.view(d, size).pages.map((p) => p.blocks.length);
  expect([blocks("pc"), blocks("phone")]).toEqual([[10, 2], [4, 4, 4]]);
  expect([drawn(j, fx.input, week, fx.edits, "pc").pages, drawn(j, fx.input, week, fx.edits, "phone").pages]).toEqual([2, 3]);
  expect(j.view(d, "phone").pages.flatMap((p) => p.blocks)).toEqual(j.view(d, "pc").pages.flatMap((p) => p.blocks));
  // Nothing set, an empty row: the line stands there all the same.
  const r = jobOf("daily_record")!, given = structuredClone(r.fixtures.ok.facts) as { record: { props: Record<string, unknown> } };
  given.record.props = { progress: "Prime factors" };
  for (const size of ["pc", "phone"] as const) {
    expect(r.view(draftOf(r, r.fixtures.ok.input, given, {}) as Draft<never>, size).pages[0]!.blocks[0]).toEqual({ is: "text", word: "record_codes", text: "- / - / -" });
    expect(r.view(draftIn("daily_record", { dailyTestAssessment: "9" }), size).pages[0]!.blocks[0]).toMatchObject({ text: "Y / 9 / -" });
  }
  expect(BLOCKS_A_PAGE).toEqual({ pc: 10, phone: 4 });
});

test("J9 a draft that the store could not take is stopped before the press, on the page and in the service, in bytes and not in letters", () => {
  const j = jobOf("cism")!, fx = j.fixtures.ok, of = (n: number, letters: number, text = "가") => { const week = structuredClone(fx.facts) as { week: { props: { fields: object[] } } }; week.week.props.fields = Array.from({ length: n }, (_, i) => ({ field: String(i).padStart(64, "0"), before: "", proposal: "", text: text.repeat(letters), evidence: ["p-invented-3|2027-01-11"] })); return week; };
  const stops = (facts: unknown) => { const d = draftOf(j, fx.input, facts, fx.edits), off = j.view(d as Draft<never>, "pc").presses[0]!.off; expect(off).toBe(d.stops[0]); expect(drawn(j, fx.input, facts, fx.edits).stops).toEqual(d.stops); return d.stops; };
  // Twenty fields of 1,800 bytes go; one more of them does not. The same number of letters of one byte each would.
  expect([stops(of(20, 600)), stops(of(21, 600)), stops(of(21, 600, "a"))]).toEqual([[], ["content_too_long"], []]);
  // The content fits and the request does not: quotes are written twice there, and the lists count.
  const quoted = draftOf(j, fx.input, of(8, 2300, '"'), fx.edits), b = bytesOf(quoted, []);
  expect([b.content <= BOUNDS.content, b.request > BOUNDS.request, quoted.stops]).toEqual([true, true, ["content_too_long"]]);
  const d = draftOf(j, fx.input, of(1, 10), fx.edits), many = { ...d, decisions: Array.from({ length: 300 }, (_, i) => ({ key: `d-tap-invented-${i}`, kind: "", choice: "", told: true })) };
  expect([tooLong(bytesOf(d, [])), tooLong(bytesOf(many, [])), tooLong(bytesOf(d, [], "x".repeat(BOUNDS.week + 1)))]).toEqual([false, true, true]);
  expect([fullest({ content: 100, request: 40_000 }), fullest({ content: 100, week: 59_000, request: 40_000 })]).toEqual([{ n: 40_000, of: BOUNDS.request }, { n: 59_000, of: BOUNDS.week }]);
});

test("J9 the bound of the store holds what goes into it whole: a choice of a pupil with a hundred open parts is never stopped by all that he was shown", () => {
  const seen: string[] = [], held: string[] = [];
  for (const j of JOBS) {
    if (isUnbuilt(j)) continue;
    const fx = j.fixtures.ok, wide = { ...j, derive: (i: never, f: never, e: never) => { const d = j.derive(i, f, e) as Draft<Record<string, unknown>>; return { ...d, content: { ...d.content, all_that_was_shown: "x".repeat(224_000) } }; } } as unknown as JobKind;
    const d = draftOf(wide, fx.input, fx.facts, fx.edits), press = j.press(fx.input as never, d as Draft<never>, fx.facts as never), goesOut = "kind" in press && "recipient" in press;
    expect([j.id, d.stops.includes("content_too_long")]).toEqual([j.id, goesOut]);
    (goesOut ? held : seen).push(j.id);
  }
  expect(seen).toEqual(expect.arrayContaining(["next_time", "homework_check", "marks", "lesson_steps"]));
  expect(held).toEqual(expect.arrayContaining(["daily_record", "study_report", "alimtalk", "print", "cism"]));
  // The clinic is both: he chooses out of all that he sees, and what the LMS then gets is a short order.
  const c = jobOf("clinic")!, chooser = { recipient: "", content: { tray: "wrong_items", standing: [], pad: "x".repeat(224_000) }, decisions: [], sittings: [], stops: [], subject: "s", student: "s", thing: "", day: TODAY, base: "", beside: null };
  expect(draftOf({ ...c, derive: () => chooser } as unknown as JobKind, { student: "s", day: TODAY }, {}, {}).stops).toEqual([]);
});

test("J10 a reading that lasts longer than the page waits goes on without it, and the next ask gets the draft without a second one", async () => {
  const j = jobOf("daily_record")!, fx = j.fixtures.ok, own = fx.facts as { record: { key: string; revision: string; props: Record<string, unknown> }; row: unknown };
  // A record without a text has no writing rule to check: the two calls counted here are those of the LMS.
  const f = { ...own, record: { ...own.record, props: {} } };
  let calls = 0, now = 0, answer: ((_: unknown) => void)[] = [];
  const events: unknown[] = [], s: Sources = { ask: () => { calls++; return new Promise((r) => { answer.push((x) => { r(x as never); }); }); }, writeFile: () => {}, object: () => f.record, fn: () => [] };
  const all = new Readings({ ready: (id, input) => { events.push([id, input]); }, now: () => now, dir: () => "" }), ask = (edits: unknown = {}): Promise<Asked> => all.ask(j, fx.input, edits, s), settled = () => new Promise((r) => { setTimeout(r, 0); });
  // At once, with what the store knows; asked again while it reads, by the same or another page: still one reading.
  expect(await ask()).toEqual({ is: "reading", facts: { record: f.record, decided: [], tests: [], day_told: [], reminders: [], calendar: [], records_past: [], records_after: [], days_before: [], hw_past: [] } });
  expect([(await ask()).is, calls, events]).toEqual(["reading", 1, []]);
  answer.shift()!({ is: "ok", data: f.row }); await settled();
  // With an observed row, `proposal` (`dailyrecord.draft`) runs directly after `row`.
  expect(calls).toBe(2);
  answer.shift()!({ is: "ok", data: f.row }); await settled();
  expect(events).toEqual([["daily_record", fx.input]]);
  expect(await ask()).toEqual({ is: "facts", facts: { record: f.record, row: f.row, decided: [], tests: [], day_told: [], reminders: [], calendar: [], records_past: [], records_after: [], days_before: [], hw_past: [], hw_0: null, hwc_0_0: null, hwc_0_1: null, hwc_0_2: null, hw_1: null, hwc_1_0: null, hwc_1_1: null, hwc_1_2: null, own_0: null, own_1: null, own_2: null, proposal: f.row, check: null } });
  expect(calls).toBe(2);
  // Given once: the next ask wants to know how it is now. So does one that comes hours after the reading.
  expect([(await ask()).is, calls]).toEqual(["reading", 3]);
  answer.shift()!({ is: "ok", data: f.row }); await settled();
  answer.shift()!({ is: "ok", data: f.row }); await settled(); now += 6 * 3_600_000;
  expect([(await ask()).is, calls]).toEqual(["reading", 5]);
  // The account was held: said once, and the next ask tries again. A reading that breaks does not hang either.
  answer.shift()!({ is: "busy", code: "owner_account_busy" }); await settled();
  expect([await ask(), (await ask()).is, calls]).toEqual([{ is: "busy", name: "row", code: "owner_account_busy" }, "reading", 6]);
  const broken = new Readings({ ready: () => { events.push("broken"); }, now: () => now, dir: () => "" });
  await broken.ask(j, fx.input, {}, { ...s, ask: () => Promise.reject(new Error("gone")) }); await settled();
  expect([events.at(-1), await broken.ask(j, fx.input, {}, s)]).toEqual(["broken", { is: "away", name: "", code: "read_failed" }]);
  // A job that asks nobody outside is answered at once.
  expect((await all.ask(jobOf("counselling")!, jobOf("counselling")!.fixtures.ok.input, {}, s)).is).toBe("facts");
});

const paper = (key: string, kind: string, over: Partial<PrintPaper> = {}): PrintPaper => ({ key, kind, state: "chosen", title: `Paper ${key}`, items: [], clinicAttempt: "", paperNo: "", poolNo: "", firstNo: null, ...over });
const keysOf = (from: number, n: number): string[] => Array.from({ length: n }, (_, i) => String(9_000_000_000 + from + i));
test("Q90 papers of one pupil are one file whose numbers run on; a daily test is a file of its own, by its number", () => {
  const [a, b, c] = [paper("a", "wrong_items", { items: keysOf(1, 5) }), paper("b", "similar_items", { items: keysOf(6, 4), clinicAttempt: "attempt-1" }), paper("c", "retest", { items: keysOf(10, 6) })];
  expect(filesOf([a!, b!, c!])).toEqual({ ok: true, files: [{ by: "items", papers: ["a", "b", "c"], title: "Paper a", items: keysOf(1, 15), exam: false }] });
  // Two daily tests around a clinic: three files, though their items are known.
  const basic = paper("t1", "daily_test", { items: keysOf(20, 10), paperNo: "950000000001" }), advanced = paper("t2", "daily_test", { paperNo: "950000000002" });
  expect(filesOf([basic, a!, advanced, b!])).toEqual({ ok: true, files: [
    { by: "number", papers: ["t1"], number: "950000000001" }, { by: "items", papers: ["a", "b"], title: "Paper a", items: keysOf(1, 9), exam: false }, { by: "number", papers: ["t2"], number: "950000000002" },
  ] });
  // One known only by its attempt, or by the number he typed, is a file of its own; the attempt goes first.
  expect(filesOf([a!, paper("d", "similar_items", { clinicAttempt: "attempt-2", paperNo: "950000000003" }), paper("e", "similar_items", { paperNo: "950000000004" })])).toMatchObject({ files: [{ by: "items" }, { by: "attempt", attempt: "attempt-2" }, { by: "number", number: "950000000004" }] });
  expect([filesOf([paper("t", "daily_test", { items: keysOf(1, 3) })]), filesOf([a!, paper("x", "similar_items")])]).toEqual([{ ok: false, code: "paper_has_no_number", paper: "t" }, { ok: false, code: "paper_has_no_number", paper: "x" }]);
  const made = filesOf([a!, basic, paper("d", "retest", { clinicAttempt: "attempt-2" })]);
  expect(made.ok && made.files.map((f) => renderCall(f, "/w/items.json", "/w/out.pdf"))).toEqual([
    { op: "pdf.items", input: { file: "/w/items.json", title: "Paper a", out: "/w/out.pdf" } }, { op: "pdf.paper", input: { paper: "950000000001", out: "/w/out.pdf" } }, { op: "pdf.clinic", input: { attempt: "attempt-2", title: "Paper d", out: "/w/out.pdf" } },
  ] as never);
  for (const f of made.ok ? made.files.slice(1) : []) { const call = renderCall(f, "/w/items.json", "/w/out.pdf"); expect(buildArgv(call.op, call.input, new Set()).ok).toBe(true); }
});

test("Q91 the file of an exam holds exactly the items he chose, in their order; in draft, or by the number of a pool, nothing is made", () => {
  const items = keysOf(1, 24), exam = (over: Partial<PrintPaper>) => paper("x", "exam", { items, ...over });
  expect(filesOf([exam({ state: "draft", paperNo: "950000000001" })])).toEqual({ ok: false, code: "not_chosen_yet", paper: "x" });
  expect(filesOf([exam({ state: "on_lms", poolNo: "950000000001" })])).toMatchObject({ ok: true, files: [{ by: "items", items, exam: true }] });
  // The pool has the number of another paper that exists: without the items there is nothing to print, and never that paper.
  expect(filesOf([exam({ items: [], state: "on_lms", poolNo: "950000000001" })])).toEqual({ ok: false, code: "is_a_pool", paper: "x" });
  const one = filesOf([exam({})]);
  expect(one.ok && (["student", "teacher"] as const).map((w) => renderCall(one.files[0]!, "/f", "/o", w).input)).toEqual([{ file: "/f", exam: "student", title: "Paper x", out: "/o" }, { file: "/f", exam: "teacher", title: "Paper x", out: "/o" }]);
  // `lectures` answers sorted by key, once for each, at most 32 a call.
  expect(rowCalls([...keysOf(1, 40), ...keysOf(1, 3)]).map((c) => (c.input["items"] as string[]).length)).toEqual([24, 16]);
  const order = [items[2]!, items[0]!, items[1]!, items[0]!], rows = (keys: string[]) => ({ items: keys.map((k) => ({ lecture_key: k, lectureKey: k, cardUrl: "c", previewUrls: [], stem: `s${k}` })) });
  const file = itemFile("Winter review", order, [rows([items[0]!, items[1]!]), rows([items[2]!])]);
  if (!file.ok) throw new Error(file.code);
  const made = JSON.parse(file.text) as { header: object; examList: Record<string, unknown>[] };
  expect([made.header, made.examList.map((r) => [r["lecture_key"], r["exam_no"]]), Object.keys(made.examList[0]!).sort()]).toEqual([{ examset_title: "Winter review", add_difficulty: 0 }, order.map((k, i) => [k, i + 1]), ["exam_no", "lecture_key", "stem"]]);
  // One without a row is named and nothing is made: left out, every later number would mean another item.
  expect(itemFile("x", order, [rows([items[0]!, items[1]!])])).toEqual({ ok: false, code: "item_row_missing", items: [items[2]!] });
  expect(itemFile("x", [], [])).toEqual({ ok: false, code: "item_row_missing", items: [] });
  expect(paperOf({ key: "x", revision: "r", props: { kind: "exam", state: "printed", title: "T", items: [storeRef("item", "1")], lms_pool_no: "9", first_no: 1 } })).toEqual({ key: "x", kind: "exam", state: "printed", title: "T", items: ["1"], clinicAttempt: "", paperNo: "", poolNo: "9", firstNo: 1 });
});

test("R41 a sheet of answers says that it holds them all only when each row brought its answer", () => {
  const rows = (answers: unknown[]) => [{ items: answers.map((answer, i) => ({ lecture_key: String(i + 1), ...(answer === undefined ? {} : { answer }) })) }], of = (answers: unknown[]) => { const f = itemFile("T", answers.map((_, i) => String(i + 1)), rows(answers)); return f.ok && f.answered; };
  expect([of(["3", "x + 1"]), of([2, "5"]), of(["3", ""]), of(["3", undefined]), of(["3", null])]).toEqual([true, true, false, false, false]);
  const own = filesOf([paper("a", "wrong_items", { items: keysOf(1, 2) })]), exam = filesOf([paper("x", "exam", { items: keysOf(1, 2) })]);
  expect([own, exam].map((f) => f.ok && renderCall(f.files[0]!, "/f", "/o", "student", true).input)).toEqual([{ file: "/f", answers: true, title: "Paper a", out: "/o" }, { file: "/f", exam: "student", title: "Paper x", out: "/o" }]);
});

test("R39 a printer that was found is named by its id at the plan, at the call and at the look, and he sees its name; no other is taken for it", () => {
  const j = jobOf("print")!, fx = j.fixtures.ok, x = effectOf("print", "print"), facts = { ...(fx.facts as object), found: [{ id: "p-0a1b2c3d", name: "Hall", state: "ready" }, { id: "p-0a1b2c3e", name: "Hall", state: "away" }] };
  const d = (printer: string, more: object = {}) => draftOf(j, fx.input, facts, { ...(fx.edits as object), printer, ...more }), ends = (printer: string) => [d(printer).recipient, d(printer).stops];
  expect([ends("p-0a1b2c3d"), ends("p-0a1b2c3e"), ends("p-ffffffff"), ends("Hall")]).toEqual([["printer:p-0a1b2c3d", []], ["printer:p-0a1b2c3e", ["printer_away"]], ["printer:p-ffffffff", ["printer_missing"]], ["printer:Hall", ["printer_missing"]]]);
  expect(j.view(d("p-0a1b2c3d") as never, "pc").pages[0]!.blocks).toContainEqual({ is: "text", word: "printer_name", text: "Hall" });
  const e = (recipient: string, approve = "", content = d("p-0a1b2c3d").content) => ({ subject: "", thing: "", day: TODAY, recipient, content, base: "", lms: "", dir: "/d", plan: "", approve, settings: SETTINGS, graded: () => true }) as never;
  const calls = (of: never) => [x.host!(of), ...[x.prepare(of)[0] as { op: string; input: object }, x.act(of, "a".repeat(64)), ...x.look(of)].map((c) => { const i = c.input as Record<string, unknown>; return [c.op, i["printer"], i["printer_id"], i["batch"] !== undefined]; })];
  expect(calls(e("printer:p-0a1b2c3d", "b".repeat(64)))).toEqual([null, ["print.plan", undefined, "p-0a1b2c3d", false], ["print.apply", undefined, "p-0a1b2c3d", false], ["print.at_printer", undefined, undefined, true]]);
  expect(calls(e("printer:bench", "b".repeat(64)))).toEqual([null, ["print.plan", "192.0.2.10", undefined, false], ["print.apply", "192.0.2.10", undefined, false], ["print.at_printer", "192.0.2.10", undefined, true], ["print.at_printer", "192.0.2.10", undefined, false]]);
  expect(x.host!(e("printer:nobody"))).toBe("printer_missing");
  // Which batch it was nobody knows, and only the batch knows the address: he switches it off and counts, instead of waiting for ever.
  expect([x.look(e("printer:p-0a1b2c3d")), x.looked([{ is: "ok", data: { batchUnknown: "bbb" } }] as never, e("printer:p-0a1b2c3d", "b".repeat(64)))]).toEqual([[], { is: "cannot_tell", why: "printer_may_still_print" }]);
  // His count of an earlier print stands in what he approves, on the view, and in the plan.
  const came_out = [{ print: "abababababab-1-0f3c", sheets: 2 }], counted = d("bench", { came_out });
  expect([counted.content, j.view(counted as never, "phone").pages.flatMap((p) => p.blocks)]).toMatchObject([{ came_out }, expect.arrayContaining([{ is: "list", word: "came_out_before", lines: [{ text: "abababababab-1-0f3c: 2" }] }])]);
  expect((x.prepare(e("printer:bench", "", counted.content))[0] as { input: object }).input).toMatchObject({ came_out });
});

test("R60 a print names all its papers in printed order, and the first of them is its thing", () => {
  const j = jobOf("print")!, fx = j.fixtures.ok, { paper: _p, ...bare } = fx.input as Record<string, unknown>, named = (more: object): unknown => { const r = j.input.safeParse({ ...bare, thing: "c-1", ...more }); return r.success ? (j.press(r.data, draftOf(j, r.data, fx.facts, fx.edits) as never, fx.facts) as { papers: string[] }).papers : "no"; };
  expect([named({ papers: ["c-1", "c-2", "c-3"] }), named({ paper: "c-1" }), named({}), named({ papers: ["c-2", "c-1"] }), named({ papers: ["c-1", "c-1"] }), named({ papers: ["c-1", "c-2"], paper: "c-2" })]).toEqual([["c-1", "c-2", "c-3"], ["c-1"], [], "no", "no", "no"]);
  // The papers of a pupil keep the answers out, by whatever name they are given (R41).
  const answers = { ...(fx.facts as object), files: [{ name: "a.pdf", sha256: "1".repeat(64), pages: 1, role: "answer", answers: "known" }] };
  expect([{ papers: ["c-1"] }, {}].map((more) => draftOf(j, { subject: "teacher:t-1", day: TODAY, thing: "c-1", ...more }, answers, fx.edits).stops)).toEqual([["answer_key_in_print"], []]);
});

test("R48 the job of the report asks the store about its tests in the form that the function takes", () => {
  const j = jobOf("study_report")!, fx = j.fixtures.ok, r = j.reads({ ...(fx.input as object), sittings: ["lms:1", "lms:2"] }, "/d", fx.edits).find((x) => x.name === "unmarked") as unknown as { fn: string; args: { list: unknown[] } };
  expect(r.args.list).toEqual(["lms:1", "lms:2"].map((k) => storeRef("sitting", k)));
  expect(() => memoryStore().fn(r.fn, r.args)).not.toThrow();
});

test("J11 the search asks the cache alone; only what it names as missing is fetched, by types, and never a whole unit", () => {
  const s: Search = { want: { by: "like", items: ["9000000001"] }, lms: PUPILS.mira.lms, difficulty: [1, 2], count: 12 };
  expect(findCall(s)).toEqual({ op: "item_bank.find", input: { like: ["9000000001"], student: PUPILS.mira.lms, difficulty: [1, 2], count: 12 } } as never);
  const answer = (types: object[]) => ({ items: [], missing: { nothing: types.length === 0, types } });
  const lacks = answer([{ type: "900000003001", unit: "5" }, { type: 900000003002, unit: "not known" }, { type: "900000003001", unit: "6" }]);
  // A type whose unit nobody knows is left out: edu-ops would fetch nothing for it and call that done.
  expect(missingTypes(lacks)).toEqual(["900000003001"]);
  expect(fillCall({ want: { by: "unit", unit: "5" } }, lacks)).toEqual({ op: "item_bank.fill", input: { types: ["900000003001"], limit: 50 } } as never);
  expect(fillCall(s, answer([{ type: "900000003002", unit: "not known" }]))).toBeNull();
  // Nothing missing, or an answer that nobody can read: nothing is fetched.
  for (const a of [answer([]), {}, null, { refused: "cache_miss" }]) expect(fillCall(s, a)).toBeNull();
});
