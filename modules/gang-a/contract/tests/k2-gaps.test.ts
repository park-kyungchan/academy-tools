/**
 * What clinic, print and exam still lacked in the shared parts, one test a gap; the gaps of the store are stories of `schema/try/cases.ts`.
 * The titles name the rule of specs/gang-a/jobs.md from which the expected value comes.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { Answers, Seen } from "../../service/answers.ts";
import { lineOfEffect } from "../../service/effects.ts";
import { ClinicItems } from "../../service/clinic-items.ts";
import { fillInput } from "../../service/inputs.ts";
import { Results as BooksRead } from "../../service/results.ts";
import { Jobs } from "../../service/jobs.ts";
import type { Store } from "../../service/store.ts";
import { House } from "../../runner/tests/house.ts";
import { othersOf, type OtherParts } from "../../runner/others.ts";
import { Results } from "../../runner/results.ts";
import { newEffect, type Effect } from "../effect/states.ts";
import { itemKey, PUPILS, SEED, SEED_TIME, TODAY } from "../invented/class.ts";
import { draftOf } from "../job/drawn.ts";
import type { Draft } from "../job/kind.ts";
import { jobOf } from "../job/registry.ts";
import { scratch, sweep } from "../job/scratch.ts";
import { paperKey, storeRef, studentBookKey } from "../keys.ts";
import { jobAnswer, jobAsk } from "../messages/api.ts";
import { press } from "../messages/press.ts";
import { judge, MAX_EXAM_ITEMS, MAX_POOL_ITEMS, type Outcome } from "../ops/table.ts";
import { madeUp, recorded } from "../recordings/read.ts";
import { metWord } from "../rules/clinic.ts";
import { STORIES, tellStory } from "../schema/try/cases.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { fromResults } from "../store/from-results.ts";
import { SERVICE_REFUSALS } from "../vocabulary.ts";
import { WORDS } from "../words.ts";

setDefaultTimeout(60_000);
afterAll(sweep);

const seeded = () => {
  const store = memoryStore();
  for (const b of SEED) expect(store.batch({ request_id: b.name, actions: b.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME).ok).toBe(true);
  return store;
};
const found = (change: (item: Record<string, unknown>) => void): Outcome => {
  const answer = structuredClone(recorded(madeUp(), "item_bank.find", "ok", "for a pupil").answer) as { data: { items: Record<string, unknown>[] } };
  change(answer.data.items[0]!);
  return judge("item_bank.find", { exit: 0, stdout: JSON.stringify(answer), stderr: "" });
};

test("R31 what `item-bank find` prints is read in the form its source gives: the difficulty is text, `met` a word or a list", () => {
  const first = (o: Outcome) => (o.is === "ok" ? (o.data as { items: { difficulty: unknown; met?: unknown }[] }).items[0]! : o);
  expect(first(found(() => {}))).toMatchObject({ difficulty: "2" });
  expect(first(found((i) => { i["difficulty"] = "not known"; i["met"] = ["X 2031-02-03"]; }))).toMatchObject({ difficulty: "not known", met: ["X 2031-02-03"] });
  expect(found((i) => { i["difficulty"] = 2; })).toMatchObject({ is: "refused", code: "answer_changed_its_form" });
});

test("R34 the days not read come as ranges: today alone is `not met up to yesterday`, and every other day is counted", () => {
  const word = (daysNotRead: { from: string; to: string }[]) => metWord({ missing: { attempts: { daysNotRead, sittingsWithoutItems: 0 } } }, "2027-01-11");
  expect([word([{ from: "2027-01-11", to: "2027-01-11" }]), word([{ from: "2026-12-30", to: "2027-01-02" }]), word([{ from: "2027-01-10", to: "2027-01-11" }])])
    .toEqual([{ word: "not_met_yesterday" }, { word: "not_known_days", n: 4 }, { word: "not_known_days", n: 2 }]);
});

test("R31 an item of the search keeps its form and the words of its type, also where nothing is missing", () => {
  const seen = new Seen();
  seen.hear({ op: "item_bank.find", input: {} }, { is: "ok", data: { items: [{ key: "900000009001", label: "Sums of angles", type: "900000003077", difficulty: "3", form: "sbj" }, { key: "900000009002", label: "not known", type: "900000003078", difficulty: "not known", form: "not known" }] } }, "");
  expect(seen.shown("900000009001")).toEqual({ item: "900000009001", label: "Sums of angles", written: false, form: "sbj", type: { key: "900000003077", label: "Sums of angles" }, difficulty: 3 });
  expect(seen.shown("900000009002")).toEqual({ item: "900000009002", label: "Item 900000009002", written: false, type: { key: "900000003078", label: "" } });
});

test("R33 a fetch is never answered from memory; after one that ended ok every kept search goes, also one on its way", () => {
  const answers = new Answers(() => 0), o: Outcome = { is: "ok", data: {} }, no: Outcome = { is: "refused", code: "x" };
  const keep = (key: string, op: string, what: Outcome = o, mark = answers.mark("p")): void => answers.keep(key, "p", what, mark, op);
  keep("find", "item_bank.find");
  keep("rows", "item.rows");
  const asked = answers.mark("p");
  keep("fill", "item_bank.fill");
  keep("late", "item_bank.find", o, asked);
  keep("late-rows", "item.rows", o, asked);
  expect(["fill", "find", "late", "rows", "late-rows"].map((k) => answers.get(k))).toEqual([null, null, null, o, o]);
  keep("find", "item_bank.find");
  keep("tests", "read.tests_fill", no);
  expect([answers.get("tests"), answers.get("find")]).toEqual([null, o]);
  keep("tests", "read.tests_fill");
  expect([answers.get("tests"), answers.get("find")]).toEqual([null, null]);
});

test("R33 weak concept: a clinic from the search has no test, and keeps the section it is about", () => {
  const h = new House(), said = { proposal_by: "nobody", seen: [], options: ["1 item"], blind: false, on_paper_first: false, expected: "x", check_on: "2027-02-22" };
  expect(h.send({ do: "choose_clinic", tap: "tap-k2-weak", decided: said, student: PUPILS.mira.key, kind: "similar_items", occasion: "weak_concept", title: "Clinic A", section: "ZZ01|11|1", sources: [], items: [itemKey(29)], types: [], dropped: [], on: TODAY })).toBe("kept");
  expect(h.store.get("paper", paperKey("tap-k2-weak"))?.props["section"]).toEqual(storeRef("book_unit", "ZZ01|11|1"));
});

test("R55 who wrote what a number is meant to catch: `code` marks it by rule, and his own word takes the mark away", () => {
  const h = new House(), slot = "exam_slot:c-invented-exam|3";
  const set = (tap: string, more: object) => h.send({ do: "set_exam_slot", tap, paper: "c-invented-exam", number: 3, candidates: [itemKey(23)], item: itemKey(23), ...more }, ["paper:c-invented-exam", slot]);
  const by = () => { const p = h.store.get("exam_slot", "c-invented-exam|3")!.props; return [p["purpose_by"], p["expected_percent"]]; };
  expect([set("tap-k2-slot-1", { meant_to_catch: "Sign", expected_percent: 40, purpose_by: "code" }), by()]).toEqual(["kept", ["code", 40]]);
  expect([set("tap-k2-slot-2", {}), by()]).toEqual(["kept", ["code", 40]]);
  expect([set("tap-k2-slot-3", { expected_percent: 0 }), by()]).toEqual(["kept", ["nobody", 0]]);
});

test("R54 R58 the largest pool and the largest exam stand once, and the words and the press say the same", () => {
  // edu-ops: MAX_REUSABLE_POOL_ROWS (reusableTestPoolProtocol.ts:24) and MAX_MONTHLY_EXAM_ITEMS (monthlyExamCuration.ts:58).
  expect([MAX_POOL_ITEMS, MAX_EXAM_ITEMS]).toEqual([60, 60]);
  expect(WORDS["pool_size"]![0]).toContain(`1 to ${MAX_POOL_ITEMS} `);
  const slot = (number: number) => press.safeParse({ do: "set_exam_slot", tap: "tap-k2-number", at: SEED_TIME, device: "pc", saw: {}, paper: "c", number, candidates: [] }).success;
  expect([slot(MAX_EXAM_ITEMS), slot(MAX_EXAM_ITEMS + 1)]).toEqual([true, false]);
});

test("R58 a pupil without a class number has a refusal of his own, and the words of an exam that differs speak of the order", () => {
  expect([SERVICE_REFUSALS.includes("target_unknown" as never), WORDS["target_unknown"]?.length]).toEqual([true, 2]);
  expect(WORDS["exam_items_differ"]![0]).toContain("order");
});

test("R57 a reading keeps the form of an item and the number of the book it was made of", () => {
  const store = seeded();
  const edition = { code: "ZZ01", courseKey: "900000001001", label: "Orrery 1-1", name: "Orrery 1-1", id: null, units: [], workbook: false, revision: "", curriculum: "", skipped: 0 };
  const reading = {
    student: PUPILS.mira.key, now: SEED_TIME, day: TODAY, daysWithoutGap: true, editions: [edition], books: [{ course: "900000001001", book: "900000002001" }],
    tests: [{ ass_no: "1002", testing_no: "910000000090", paper_title: "Step", taken_date: TODAY, item_count: 1, correct_count: 0, items: [{ ordinal: 1, lectureKey: "900000009100", patName: "Angles", type: "sbj", result: "X" }] }],
  };
  const known = { find: (t: string, k: string) => store.get(t, k), ask: (f: string, a: Record<string, unknown>) => store.fn(f, a) };
  for (const b of fromResults(reading, known).batches) expect(store.batch(b, SEED_TIME)).toMatchObject({ ok: true });
  expect(store.get("item", "900000009100")?.props["form"]).toBe("sbj");
  expect(store.get("student_book", studentBookKey(PUPILS.mira.key, "ZZ01"))?.props["book_no"]).toBe("900000002001");
  // Kept already: the same reading writes nothing.
  expect(fromResults(reading, known).batches).toEqual([]);
});

test("R32 a reading of the runner hands on the number of a book that was asked with; `read.student` says none", async () => {
  const store = seeded(), edition = (code: string, courseKey: string) => ({ code, courseKey, label: code, name: code, id: null, units: [], workbook: false, revision: "", curriculum: "", skipped: 0 });
  const results = new Results({
    store: { get: (t, k) => store.get(t, k), fn: (f, a) => store.fn(f, a), batch: (b) => store.batch(b, SEED_TIME), read: () => [] }, now: () => Date.parse(SEED_TIME), log: () => {}, file: `${scratch("read")}/read.json`, quiet: () => Promise.resolve(),
    books: { ofCourse: (c) => (c.courseKey === "900000001001" ? edition("ZZ01", c.courseKey) : edition("ZZ02", c.courseKey)), ofPaper: () => null },
    ask: (c) => Promise.resolve({ is: "ok", data: c.op === "read.student" ? { student: { studentName: null }, courses: [{ course_key: 900000001001, course_name: "a", book_no: 900000002001 }, { course_key: 900000001002, course_name: "b" }] } : c.op === "read.tests" ? { results: [] } : { sections: [] } }),
  });
  await results.read({ student: PUPILS.deneb.key, books: [{ course: "900000001001", book: "900000002009" }, { course: "900000001002", book: "900000002002" }] });
  expect(["ZZ01", "ZZ02"].map((code) => store.get("student_book", studentBookKey(PUPILS.deneb.key, code))?.props["book_no"])).toEqual(["900000002009", "900000002002"]);
});

test("R32 the number of the book of a report comes from the book of the pupil before the old binding", async () => {
  const student = PUPILS.mira.key, props = (p: object) => Promise.resolve({ revision: "r", key: "k", props: p });
  const store = (own: object | null) => ({
    get: (type: string) => (type === "student" ? props({ student_id: "1" }) : type === "book_edition" ? props({ course_key: "900000001001", label: "Orrery" }) : type === "student_book" ? (own ? props(own) : Promise.resolve(null)) : Promise.resolve(null)),
    naming: () => props({ course_key: "900000001001", book_no: "900000002009", status: "active" }).then((x) => [x]),
  }) as unknown as Store;
  const book = async (own: object | null) => { const f = await fillInput(jobOf("book_report")!, { student, report: `${student}|ZZ01`, day: TODAY, lms: "1" }, store(own)); return "input" in f ? f.input["book"] : f.code; };
  expect([await book({ book_no: "900000002001" }), await book({}), await book(null)]).toEqual(["900000002001", "900000002009", "900000002009"]);
});

const effect = (more: Partial<Effect>): Effect => ({ ...newEffect({ id: "e-1", kind: "print", job: "print", subject: "p", thing: "c", day: TODAY, recipient: "printer:bench", digest: "", base: "", revisions: {} }, 0), sheetsTotal: 5, ...more });

test("R42 R43 an earlier print that nobody counted is named with its sheets and is no drift; a short print says what came out", () => {
  const unclear = lineOfEffect(effect({ state: "refused", reason: "print_earlier_unclear", there: "abababababab-1-0f3c: 3\ncdcdcdcdcdcd-2-00ff: 1" }), "{}", 0, 0);
  expect([unclear.earlier, unclear.there, unclear.his]).toEqual([[{ print: "abababababab-1-0f3c", sheets: 3 }, { print: "cdcdcdcdcdcd-2-00ff", sheets: 1 }], undefined, undefined]);
  expect([lineOfEffect(effect({ state: "refused", reason: "sheets_missing", sheetsOut: 0 }), "{}", 0, 0).sheets_out, lineOfEffect(effect({ state: "queued" }), "{}", 0, 0).sheets_out]).toEqual([0, undefined]);
});

/** A runner's store with the papers of the test, and an `edu-ops` that renders whatever it is asked for. */
function printing(papers: Record<string, object>, ask: (op: string, input: Record<string, unknown>) => Outcome | null = () => null, asked: [string, unknown][] = []): OtherParts {
  const kept = new Set<string>();
  const files = {
    dir: () => scratch("render"), remove: (d: string) => rmSync(d, { recursive: true, force: true }), write: () => {}, has: (s: string) => kept.has(s), path: (s: string) => s,
    keep: (path: string) => { const sha = new Bun.CryptoHasher("sha256").update(path.split("/").at(-1)!).digest("hex"); kept.add(sha); return sha; },
  };
  return {
    store: { get: (type, key) => (papers[`${type}:${key}`] ? { key, revision: "r", props: papers[`${type}:${key}`] as Record<string, unknown> } : null), fn: (name, args) => { asked.push([name, args]); return []; } },
    files: files as unknown as OtherParts["files"], addresses: { "printer:bench": "192.0.2.1" }, prints: () => new Set(), now: () => 0,
    ask: (c) => {
      const own = ask(c.op, c.input);
      if (own) return Promise.resolve(own);
      if (c.op === "print.printers") return Promise.resolve({ is: "ok", data: { printers: [
        { id: "p-00000001", name: "Desk", default: true, usable: true, whyNot: null, twoSided: false, color: null, ink: [{ name: "Black", percent: 40 }, { name: "Cyan", percent: null }] },
        { id: "p-00000002", name: "Hall", default: false, usable: false, whyNot: { code: "stopped" }, twoSided: true, color: true, ink: [] },
      ] } });
      if (c.op === "item.rows") return Promise.resolve({ is: "ok", data: { items: (c.input["items"] as string[]).map((k) => ({ lecture_key: k, answer: "1" })) } });
      const out = String(c.input["out"]), exam = c.input["exam"] as string | undefined, both = c.input["answers"] === true;
      const names = [exam === "teacher" ? "teacher.pdf" : "student.pdf", ...(both ? ["answer.pdf"] : [])].map((n) => out.replace("sheet.pdf", `${String(c.input["title"] ?? "")}-${n}`));
      return Promise.all(names.map((n) => Bun.write(n, "x"))).then(() => ({ is: "ok", data: { pdfs: names.map((n, i) => ({ role: i ? "answer" : "student", outputPath: n, sha256: "0".repeat(64), pages: 1 })) } }));
    },
  };
}
const clinicPaper = { kind: "similar_items", state: "chosen", title: "Clinic A", items: [storeRef("item", itemKey(11))] };
const examPaper = { kind: "exam", state: "chosen", title: "Winter", items: [storeRef("item", itemKey(21))] };
type Sheet = { name: string; role: string; title?: string };
const sheets = async (input: object, papers: Record<string, object>): Promise<[string, string | undefined][]> => ((await othersOf("print", input, printing(papers)))["files"] as Sheet[]).map((f) => [f.role, f.title]);

test("R38 R43 the sheets of the pupils never hold answers; his copy goes with `teacher:`, and each file says the name of its paper", async () => {
  const papers = { "paper:c-a": clinicPaper, "paper:c-x": examPaper };
  expect(await sheets({ subject: "class:one", thing: "c-a,c-x" }, papers)).toEqual([["student", "Clinic A"], ["student", "Winter"]]);
  expect(await sheets({ subject: "teacher:t-1", thing: "c-a,c-x" }, papers)).toEqual([["answer", "Clinic A"], ["answer", "Winter"]]);
});

test("R40 the card of a printer: both sides, colour, ink and why not; what a printer does not say is absent, never 0", async () => {
  const got = await othersOf("print", { subject: PUPILS.mira.key, thing: "c-a", paper: "c-a" }, printing({ "paper:c-a": clinicPaper }));
  expect(got["printers"]).toEqual([{ name: "bench", state: "ready", twoSided: false, ink: [{ name: "Black", percent: 40 }, { name: "Cyan" }] }]);
  expect(got["found"]).toEqual([{ id: "p-00000002", name: "Hall", state: "away", twoSided: true, color: true, ink: [], whyNot: "stopped" }]);
});

test("R38 the report on a book is looked for by its own thing, not by the newest upload of the pupil", async () => {
  const asked: [string, unknown][] = [], report = `${PUPILS.deneb.key}|ZZ02`;
  await othersOf("print", { subject: PUPILS.deneb.key, thing: `report:${report}` }, printing({}, () => null, asked));
  expect(asked[0]).toEqual(["sql_last_effect", { kind: "drive", subject: PUPILS.deneb.key, thing: report }]);
});

test("R58 an item without a print row is named to him, by the runner and by the view of the job", async () => {
  const missing = itemKey(11), got = await othersOf("print", { subject: PUPILS.mira.key, thing: "c-a", paper: "c-a" }, printing({ "paper:c-a": clinicPaper }, (op) => (op === "item.rows" ? { is: "ok", data: { items: [] } } : null)));
  expect([got["code"], got["items"]]).toEqual(["item_row_missing", [missing]]);
  const jobs = new Jobs({ store: { get: () => Promise.resolve(null), fn: () => Promise.resolve([]) } as unknown as Store, ops: { ask: () => Promise.resolve(null), others: () => Promise.resolve(got) }, dir: scratch("views"), now: Date.now });
  const v = jobAnswer.parse(await jobs.view("print", jobAsk.parse({ input: { subject: PUPILS.mira.key, day: TODAY, thing: "c-a", paper: "c-a" }, edits: { printer: "bench" } })));
  expect([v.code, v.view.pages[0]!.blocks]).toEqual(["item_row_missing", [{ is: "list", word: "items", lines: [{ text: `Item ${missing}`, key: missing }] }]]);
});

const printJob = jobOf("print")!;
const sheet = (name: string, role: "student" | "answer", n: string) => ({ name, sha256: n.repeat(64), pages: 2, role, ...(role === "answer" ? { answers: "known" as const } : {}) });
/** The stops of the draft, and what the runner derives from the content that was approved. */
const printOf = (subject: string, files: object[]) => {
  const d = printJob.derive(printJob.input.parse({ subject, day: TODAY, thing: "set" }), printJob.facts.parse({ files, printers: [{ name: "bench", state: "ready" }] }), printJob.edits.parse({ printer: "bench" })) as Draft<never>;
  return [d.stops, printJob.effects[0]!.host!({ subject, recipient: "printer:bench", content: d.content, settings: { "printer:bench": "192.0.2.1" } } as never)];
};

test("R43 a print with `class:` that holds a file with answers is refused, in the draft and in what the runner derives", () => {
  expect(printOf("class:one", [sheet("a-answers.pdf", "answer", "2")])).toEqual([["answer_key_in_print"], "answer_key_in_print"]);
});

test("R43 answers are a print of their own: a mixed print is refused also with `teacher:`", () => {
  const mixed = [sheet("a.pdf", "student", "1"), sheet("a-answers.pdf", "answer", "2")];
  expect([printOf("class:one", mixed), printOf("teacher:t-1", mixed)]).toEqual([[["answer_key_in_print"], "answer_key_in_print"], [["answer_key_in_print"], "answer_key_in_print"]]);
  expect(printOf("teacher:t-1", [sheet("a-answers.pdf", "answer", "2")])).toEqual([[], null]);
});

test("R41 the teacher's copy of an exam whose row lacks its answer says so, and the draft stops", async () => {
  const parts = printing({ "paper:c-u": { ...examPaper, items: [storeRef("item", itemKey(24))] } }, (op, input) => (op === "item.rows" ? { is: "ok", data: { items: (input["items"] as string[]).map((k) => ({ lecture_key: k })) } } : null));
  const got = await othersOf("print", { subject: "teacher:t-1", thing: "c-u" }, parts), files = got["files"] as { role: string; answers?: string; name: string; sha256: string; pages: number }[];
  expect(files.map((f) => [f.role, f.answers])).toEqual([["answer", "unknown"]]);
  expect(printOf("teacher:t-1", files)[0]).toEqual(["answer_not_known"]);
});

test("R60 the title of merged papers names all of them", async () => {
  const papers = { "paper:c-a": clinicPaper, "paper:c-b": { ...clinicPaper, title: "Clinic B", items: [storeRef("item", itemKey(12))] } };
  expect(await sheets({ subject: PUPILS.mira.key, thing: "c-a", papers: ["c-a", "c-b"] }, papers)).toEqual([["student", "Clinic A, Clinic B"]]);
});

test("R40 ink of a printer may be null", async () => {
  const got = await othersOf("print", { subject: PUPILS.mira.key, thing: "c-a", paper: "c-a" }, printing({ "paper:c-a": clinicPaper }, (op) => (op === "print.printers" ? { is: "ok", data: { printers: [{ id: "p-00000001", name: "Desk", default: true, usable: false, ink: null }] } } : null)));
  expect(got["printers"]).toEqual([{ name: "bench", state: "away" }]);
});

/** A real PDF of so many empty pages, so that poppler can cut it. */
function pdfOf(path: string, pages: number): string {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(" ")}] >>`, ...Array.from({ length: pages }, () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>")];
  let body = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const here = body.length; body += `${i + 1} 0 obj\n${o}\nendobj\n`; return here; }), xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(path, body);
  return path;
}

test("R42 the rest of a print takes each file by its place, also two of one name, and keeps the names of the papers", async () => {
  const dir = scratch("rest"), files = [{ name: "clinic.pdf", sha256: pdfOf(`${dir}/a.pdf`, 2), pages: 2 }, { name: "clinic.pdf", sha256: pdfOf(`${dir}/b.pdf`, 6), pages: 6 }];
  const effect = { content: JSON.stringify({ files, sides: "two-sided-long-edge", copies: 1 }), sheets_out: 1, papers: [storeRef("paper", "c-a"), storeRef("paper", "c-b")] };
  const parts = printing({ "effect:e-1": effect, "paper:c-a": clinicPaper, "paper:c-b": { ...clinicPaper, title: "Clinic B" } });
  parts.files = { has: () => true, path: (s: string) => s, keep: () => "3".repeat(64) } as unknown as OtherParts["files"];
  const got = await othersOf("print", { subject: PUPILS.mira.key, thing: "c-a", rest_of: "e-1" }, parts);
  expect((got["files"] as { pages: number; title?: string }[]).map((f) => [f.pages, f.title])).toEqual([[6, "Clinic A, Clinic B"]]);
});

test("R32 the books whose results are read take the number at the book of the pupil before the binding", async () => {
  const student = PUPILS.mira.key, him = (key: string, props: object) => ({ key, revision: "r", props: props as Record<string, unknown> });
  const bindings = [him("b1", { course_key: "900000001001", book_no: "900000002009", status: "active" }), him("b2", { course_key: "900000001002", book_no: "900000002002", status: "active" })];
  const own = [him("s1", { edition: storeRef("book_edition", "ZZ01"), book_no: "900000002001", state: "in_use" })];
  let books: unknown, asked = (): void => {};
  const done = new Promise<void>((r) => { asked = r; });
  const results = new BooksRead({
    store: { naming: (type: string) => Promise.resolve(type === "textbook_binding" ? bindings : own), fn: () => Promise.resolve([]), get: () => Promise.resolve(him("ZZ01", { course_key: "900000001001" })) } as unknown as Store,
    now: () => 0, file: `${scratch("books")}/results.json`, write: () => {}, read: () => {}, ask: (q) => { books = q.books; asked(); return Promise.resolve(null); },
  });
  results.want([student]);
  await done;
  // The second binding alone has no student_book and is NOT read (contract R57).
  expect(books).toEqual([{ course: "900000001001", book: "900000002001" }]);
});

test("R55 a slot whose item has no difficulty is sent without one, never with an invented number", () => {
  const j = jobOf("exam_paper")!, fx = j.fixtures.ok, facts = fx.facts as { slots: object[] };
  const d = draftOf(j, fx.input, { ...facts, slots: facts.slots.map((s, i) => ({ ...s, difficulty: i ? "" : "3" })) }, fx.edits) as { content: { items: { difficulty?: number }[] }; stops: string[] };
  expect([d.stops, d.content.items.map((x) => x.difficulty), "difficulty" in d.content.items[1]!]).toEqual([[], [3, undefined], false]);
  expect(j.effects[0]!.content.safeParse(d.content).success).toBe(true);
});

test("R31 the items of a clinic are kept with their form; a type without a name has no label", async () => {
  const wrote: { action_type: string; parameters: Record<string, unknown> }[] = [];
  const store = { get: (type: string) => Promise.resolve(type === "paper" ? { key: "c-a", revision: "r", props: { clinic_attempt: "a-1", items: [] } } : null), batch: (b: { actions: typeof wrote }) => { wrote.push(...b.actions); return Promise.resolve({ ok: true, again: false, edits: [] }); } } as unknown as Store;
  const ops = { ask: () => Promise.resolve({ is: "ok", data: { studentItem: { exam_list: [{ lecture_key: "900000009001", sel_type: "sbj", pat_no: "900000003078" }] } } }), others: () => Promise.resolve({}) } as never;
  const items = new ClinicItems({ store, ops, seen: new Seen(), rows: () => [{ part: "paper", kind: "similar_items", state: "on_lms", key: "c-a" } as never], wrote: () => {} });
  await items.look();
  expect(wrote.filter((a) => a.action_type !== "fill_paper").map((a) => [a.action_type, a.parameters["label"], a.parameters["form"]])).toEqual([["record_item_type", "", undefined], ["record_item", "Item 900000009001", "sbj"]]);
});

test("R31 the store takes a type whose name nobody knows, with the label \"\"", () => {
  const store = seeded(), a = store.batch({ request_id: "k2b-type", actions: [{ request_id: "1", action_type: "record_item_type", parameters: { this: storeRef("item_type", "900000003999"), label: "" } }] }, SEED_TIME);
  expect([a.ok, store.get("item_type", "900000003999")?.props["label"]]).toEqual([true, ""]);
});

test("R31 the form of an item is obj, sbj or des and nothing else", () => {
  const store = seeded(), item = (form: string, n: number) => store.batch({ request_id: `k2b-form-${n}`, actions: [{ request_id: "1", action_type: "record_item", parameters: { this: storeRef("item", `900000009${n}00`), label: "Bare", written: false, form } }] }, SEED_TIME).ok;
  expect([item("obj", 1), item("sbj", 2), item("des", 3), item("xyz", 4)]).toEqual([true, true, true, false]);
});

test.each(Object.keys(STORIES).filter((n) => n.startsWith("K2b")))("%s", (name) => {
  expect(tellStory(memoryStore(), name).filter((x) => !x.ok)).toEqual([]);
});
