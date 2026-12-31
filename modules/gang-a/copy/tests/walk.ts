/** One pupil of the invented class, and only the tests, papers and sentences that a walk of the reader needs. */
import { join } from "node:path";
import { CLOCKED, derive, type Derived, type Sources } from "../derive.ts";
import { books, MIRA, OLD, TODAY, VEGA, writeAll } from "../invented/sources.ts";
import { readCache, readDays, readMemory, type PaperFile, type Result } from "../sources.ts";
import { InMemory, write } from "../store.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { fromResults, type TestRow } from "../../contract/store/from-results.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- content of stored objects
export const NOW = "2027-01-11T01:00:00Z", KEYS = { "vega-star": "p-aaaaaaaaaa", "mira-star": "p-bbbbbbbbbb" }, V = KEYS["vega-star"], BOOK = "가우스 5-1-2";
const v7 = await Bun.file(V7_PATH).json();
export function sourcesIn(dir: string): { s: Sources; at: { from: string; days: string } } {
  const at = writeAll(dir);
  return { at, s: { memory: readMemory(join(dir, "academy_memory.sqlite")), cache: readCache(join(dir, "edu-ops-cache.sqlite"), [VEGA, MIRA]), days: readDays(at.days), readings: [], books: books() } };
}
export type Sat = Partial<Result> & { marks?: string | null; /** Of each answer. */ points?: number };
export const DT = { title: "[DT/ZT] 1-4-2 어두운 별 - Vega 베가", assNo: "1005" }, SECTION = { title: "[유형다지기] [가우스] 4-2 어두운 별 - Vega 베가", assNo: "1002", paper: "900000006004" };
/** A section of 4-2 whose paper the structure file does not know, so that the test has no place. */
export const NO_PLACE = { title: "[실력쌓기] [가우스] 4-2 어두운 별 - Vega 베가", assNo: "1002", paper: "900000006299" };
export const items = (n: number, basis: string, from = 0): PaperFile["items"] => Array.from({ length: n }, (_, i) => ({ item: `9000000081${from}${i}`, type: "900000003001", typeName: "별의 수", difficulty: 2, form: "obj", basis, sourceTesting: "" }));
export interface Walk { tests?: Sat[]; lines?: string[]; papers?: Partial<PaperFile>[]; provenance?: string; homework?: string; codes?: [string, string][]; memo?: string;
  /** His final points for a test, by its place in `tests`. */ final?: Record<number, number>;
  /** The book has no binding, and the last record that names it is of this day. */ silent?: string;
  /** The names of the courses that the LMS lists by their keys; null: no list was read. */ courses?: string[] | null;
  /** The course of one more binding that is active. */ bound?: string; /** What that binding calls its book. */ label?: string; /** The pupil has left. */ left?: true;
  /** Other names for courses on the LMS, by their keys. */ called?: Record<string, string>; /** No other pupil has a book, so nobody gives one its name on the LMS. */ alone?: true }
/** `marks` as in `invented/sources.ts`; null: only the score and the counts were read. The lines stand in the record of 2027-01-08. */
export function walk(s: Sources, o: Walk): Sources {
  const rows = (o.tests ?? []).map((x, i): Result & { marks: string | null; points?: number } => ({ pupil: VEGA, assNo: "1000", testing: `90000000510${i}`, paper: `90000000620${i}`, title: "[학력인증평가] 초4-1 - Vega 베가", taken: "2027-01-05", score: 50, items: x.marks?.length ?? 4, correct: null, wrongNumbers: null, readAt: "2027-01-10T09:00:00Z", marks: "OXXO", ...x }));
  const answers = rows.flatMap((r) => [...(r.marks ?? "")].map((m, i) => ({ pupil: VEGA, testing: r.testing, number: i + 1, item: `${r.testing}${i}`, type: "900000003001", typeName: "별의 수", form: m === "w" ? "des" : "obj", difficulty: 2, right: m !== "X", outer: "", points: r.points ?? null })));
  const records = [{ ...s.cache.records[0]!, day: o.silent ?? "2027-01-08", memo: o.memo ?? "", progress: (o.lines ?? []).join("\n") || "- 별", homework: o.homework ?? "" }];
  const papers = (o.papers ?? []).map((p, i): PaperFile => ({ file: `20270106/p-${i}`, pupil: "vega-star", day: "2027-01-06", title: `Clinic ${i}`, printed: true, replaced: false, rows: [], sources: [], attempts: [], paperNo: "", items: items(10, "similar_of_book_item", i), ...p }));
  const graded = OLD.find((x) => x.type === "assessment_grade")!, finals = Object.entries(o.final ?? {}).map(([i, final_score]) => ({ ...graded, key: `vega-star|1002|90000000510${i}`, props: { ...graded.props, testing_no: `90000000510${i}`, final_score } }));
  const kept = s.memory.objects.filter((x) => x.type !== "assessment_grade").map((x) => (o.silent && x.type === "textbook_binding" ? { ...x, props: { ...x.props, status: "retired" } } : x));
  const binding = kept.find((x) => x.type === "textbook_binding")!, bindings = o.bound === undefined ? [] : [{ ...binding, key: "vega-star|900000002009", props: { ...binding.props, book_no: "900000002009", course_key: o.bound, book_label: o.label ?? "a book of his", status: "active" } }];
  const listed = s.cache.courses.get(VEGA)!.map((c) => ({ ...c, name: o.called?.[c.courseKey] ?? c.name })), courses = new Map(o.courses === null ? [] : [[VEGA, o.courses ? o.courses.map((courseKey) => listed.find((c) => c.courseKey === courseKey) ?? { courseKey, name: "a book nobody knows", registered: "2026-12-01" }) : listed],
    // The other pupil has both, so that each book has its name on the LMS also where Vega's list lacks it.
    ...(o.alone ? [] : [[MIRA, listed] as [string, typeof listed]])]);
  const memory = { ...s.memory, objects: [...finals, ...kept, ...bindings].map((x) => (x.type === "lesson_note" && o.provenance !== undefined ? { ...x, props: { ...x.props, provenance: o.provenance } } : o.left && x.key === "vega-star" ? { ...x, props: { ...x.props, status: "archived" } } : x)) };
  return { ...s, memory, readings: [], cache: { ...s.cache, courses, results: rows, answers, records, paperOfCode: new Map(o.codes ?? []) }, days: { ...s.days, papers, unread: [] } };
}
export interface Stands { d: Derived; t: InMemory; sat: (i: number) => Any; state: (i: number, n: number) => string; papers: () => string[]; verdicts: number }
export function stands(x: Sources, today = TODAY): Stands {
  const d = derive(x, KEYS, today), t = new InMemory(v7); write(t, d.steps, CLOCKED, NOW);
  return { d, t, sat: (i) => t.store.get("sitting", `lms:90000000510${i}`)?.props, state: (i, n) => String(t.store.get("attempt_item", `lms:90000000510${i}|${n}`)?.props["state"] ?? "not here"), papers: () => t.all("paper").map((p) => `${p.props["title"]}: ${p.props["state"]}`).sort(), verdicts: t.all("item_verdict").length };
}
/** What the next reading of the LMS opens, after the runner of the contract. */
export function readAgain({ d, t }: Stands, x: Sources): string[] {
  const tests = x.cache.results.map((r): TestRow => ({ ass_no: r.assNo, testing_no: r.testing, paper_no: r.paper, paper_title: r.title, taken_date: r.taken, score: r.score, item_count: r.items, correct_count: r.correct,
    items: x.cache.answers.filter((a) => a.testing === r.testing).map((a) => ({ ordinal: a.number, lectureKey: a.item, patNo: a.type, patName: a.typeName, type: a.form, difficulty: a.difficulty, result: a.right ? "O" : "X" })) }));
  const before = new Set(t.all("attempt_item").map((o) => o.key));
  const read = fromResults({ student: V, now: NOW, day: TODAY, name: "Vega 베가", editions: [...d.editions.values()], daysWithoutGap: false, tests }, { find: (type, key) => t.store.get(type, key), ask: (name, args) => t.fn(name, args) });
  for (const b of read.batches) { const r = t.batch(b, NOW); if (!r.ok) throw new Error(`${r.code} ${r.failed.join(",")}`); }
  return t.all("attempt_item").filter((o) => !before.has(o.key)).map((o) => `${o.key.slice(-3)}:${o.props["state"]}`).sort();
}
