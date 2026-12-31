/**
 * What the copy is made from, read into plain data: a copy of the store of version 6, a copy of the cache of
 * `edu-ops`, the day files and the public book structures. Nothing here writes, and nothing opens a live file.
 */
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { asTest, type SectionRow } from "../contract/store/from-results.ts";
import { dayIn } from "../contract/store/making.ts";
import type { Left } from "./left.ts";
import { CopyRefusal, notLive } from "./places.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- rows and files of other programs
const open = (path: string): Database => new Database(notLive(path), { readonly: true });

// ---- Version 6 ---------------------------------------------------------------------------------------------
export interface OldObject { type: string; key: string; props: Record<string, unknown> }
interface Row { type: string; key: string; fields: string; retracted: number }
/** The state of a past moment: each entry of the history lays its fields over those before it. */
function past(db: Database, before: Date): Row[] {
  const out = new Map<string, Row>();
  for (const h of db.query("SELECT type, key, fields, change FROM history WHERE ingested_at < ? ORDER BY sequence").all(before.getTime() / 1000) as (Row & { change: string })[]) {
    const id = `${h.type}\n${h.key}`, was = out.get(id);
    out.set(id, { type: h.type, key: h.key, fields: was ? JSON.stringify({ ...JSON.parse(was.fields) as object, ...JSON.parse(h.fields) as object }) : h.fields, retracted: h.change === "retraction" ? 1 : 0 });
  }
  return [...out].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, r]) => r);
}
/** `hollow`: fields without a plain value, by `<type>.<field>: <kind>`; the new store takes only values. `first`: the day this store first held each pupil. `returned`: `back` of this command wrote it. */
export interface Memory { objects: OldObject[]; withdrawn: number; version: number; hollow: Map<string, number>; first: Map<string, string>; returned: boolean }
/** Read from `heads` itself, not from the views, so that the comparison does not rest on the writer's reading. */
export function readMemory(path: string, before?: Date): Memory {
  const db = open(path);
  const rows = before ? past(db, before) : db.query("SELECT type, key, fields, retracted FROM heads ORDER BY type, key").all() as Row[];
  const version = (db.query("SELECT max(version) AS v FROM schema_installs").get() as { v: number }).v;
  const first = new Map((db.query("SELECT key, min(ingested_at) AS at FROM history WHERE type = 'student' GROUP BY key").all() as { key: string; at: number }[]).map((r) => [r.key, dayIn(new Date(r.at * 1000).toISOString())]));
  const returned = db.query("SELECT 1 FROM pragma_table_info('action_log') WHERE name = 'request_id'").get() !== null && db.query("SELECT 1 FROM action_log WHERE request_id GLOB 'copy-[0-9a-f]*/*' LIMIT 1").get() !== null;
  db.close();
  const hollow = new Map<string, number>();
  const objects = rows.filter((r) => !r.retracted).map((r) => ({
    type: r.type, key: r.key,
    props: Object.fromEntries(Object.entries(JSON.parse(r.fields) as Record<string, Any>).flatMap(([k, f]) => {
      if (f.kind === "value" && f.value !== null) return [[k, f.value]];
      const name = `${r.type}.${k}: ${f.kind === "value" ? "empty" : text(f.kind)}`;
      hollow.set(name, (hollow.get(name) ?? 0) + 1);
      return [];
    })),
  }));
  return { objects, withdrawn: rows.length - objects.length, version, hollow, first, returned };
}

// ---- The cache of edu-ops ----------------------------------------------------------------------------------
/** `bySection`: the list of tests has no row of it; a reading of the sections of a book gave its title, and no day. */
export interface Result { bySection?: true; pupil: string; assNo: string; testing: string; paper: string; title: string; taken: string | null; score: number | null; items: number | null; correct: number | null; wrongNumbers: number[] | null; readAt: string }
export interface Answer { pupil: string; testing: string; number: number; item: string; type: string; typeName: string; form: string; difficulty: number | null; right: boolean; outer: string; points: number | null }
export interface LmsRecord { pupil: string; day: string; attendance: string; progress: string; homework: string; memo: string; dailyTest: string; previousHomework: string; cut: number; readAt: string }
export interface Course { courseKey: string; name: string; registered: string }
export interface Workbook { code: string; name: string }
export interface Cache {
  results: Result[]; answers: Answer[]; records: LmsRecord[];
  /** Answers that were kept without saying whose they are, by their test. */ ownerless: { testing: string; answers: number; wrong: number }[];
  courses: Map<string, Course[]>; /** The day on which that list was read, and how many courses on it have no key. */ listedOn: Map<string, string>; keyless: Map<string, number>;
  workbooks: Map<string, Workbook[]>; group: Map<string, string>;
  teacher: { no: string; name: string } | null;
  paperOfCode: Map<string, string>;
  /** Days without a year that another reading of the same test gave: the second witness of a date. */
  witness: Map<string, string>;
  /** Until which day the tests of a pupil were asked for: an old reader wrote that day where the LMS gave none. */
  askedUntil: Map<string, string>;
}
const second = (iso: string): string => iso.replace(/\.\d+Z$/, "Z");
const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const count = (v: unknown): number | null => (typeof v === "number" ? v : null);
/** A test of no item is one whose number of items is not known. */
const itemCount = (v: unknown): number | null => (count(v) ?? 0) > 0 ? v as number : null;
/** A section as the contract reads it (`asTest`): the title of the LMS, and no day, for its day has no year. */
function ofSection(pupil: string, x: SectionRow, readAt: string): Result {
  const t = asTest(x), wrong = t.wrong_ordinals as readonly unknown[];
  return { bySection: true, pupil, assNo: text(t.ass_no), testing: text(t.testing_no), paper: text(t.paper_no), title: t.paper_title, taken: null, score: count(t.score), items: itemCount(t.item_count), correct: count(t.correct_count), wrongNumbers: wrong.map(Number).filter((n) => n > 0), readAt };
}

export function readCache(path: string, pupils: readonly string[]): Cache {
  const db = open(path);
  const mine = new Set(pupils);
  const all = (sql: string): Any[] => db.query(sql).all() as Any[];
  const results = all("SELECT * FROM object_assessment_result ORDER BY student_id, testing_no").filter((r) => mine.has(r.student_id)).map((r): Result => ({
    pupil: r.student_id, assNo: r.ass_no, testing: r.testing_no, paper: text(r.paper_no), title: r.paper_title, taken: DAY.test(text(r.taken_date)) ? r.taken_date : null,
    score: r.score, items: itemCount(r.item_count), correct: r.correct_count, wrongNumbers: r.wrong_ordinals === null ? null : text(r.wrong_ordinals).split(",").map((x) => Number(x.trim())).filter((n) => n > 0), readAt: second(r.observed_at),
  }));
  const kept = all("SELECT * FROM object_attempt_item ORDER BY student_id, testing_no, ordinal");
  const ownerless = [...Map.groupBy(kept.filter((r) => !r.student_id), (r) => text(r.testing_no))].map(([testing, xs]) => ({ testing, answers: xs.length, wrong: xs.filter((r) => r.result !== "O").length }));
  const answers = kept.filter((r) => mine.has(r.student_id)).map((r): Answer => ({
    pupil: r.student_id, testing: r.testing_no, number: r.ordinal, item: text(r.lecture_key), type: text(r.pat_no), typeName: text(r.pat_name), form: text(r.item_type), difficulty: r.difficulty, right: r.result === "O", outer: text(r.outer_lecture_key), points: r.max_score ?? null,
  }));
  const records = all("SELECT * FROM object_lesson_record ORDER BY student_id, lesson_date").filter((r) => mine.has(r.student_id)).map((r): LmsRecord => ({
    pupil: r.student_id, day: r.lesson_date, attendance: text(r.attendance), progress: text(r.progress), homework: text(r.homework), memo: text(r.lesson_memo),
    dailyTest: text(r.daily_test_assessment), previousHomework: text(r.previous_homework_assessment), cut: r.cut_fields, readAt: second(r.observed_at),
  }));
  const sections = new Map<string, Result>();
  const c: Cache = { results, answers, records, ownerless, courses: new Map(), listedOn: new Map(), keyless: new Map(), workbooks: new Map(), group: new Map(), teacher: null, paperOfCode: new Map(), witness: new Map(), askedUntil: new Map() };
  for (const { cache_key: k, entity_kind: kind, payload_json: json, synced_at_ms: at } of all("SELECT cache_key, entity_kind, payload_json, synced_at_ms FROM cache_payload_envelope WHERE entity_kind IN ('registered_book','section_attempt') OR cache_key LIKE 'paper:%' OR cache_key LIKE 'assessment_coverage:%' ORDER BY synced_at_ms, cache_key")) {
    const p = JSON.parse(json) as Any;
    if (kind === "registered_book") {
      const pupil = text(p.student?.studentKey);
      const me = (p.teachers ?? []).find((t: Any) => t.isLoggedInTeacher);
      if (me) c.teacher = { no: text(me.teacher_pri_no), name: text(me.teacher_name) };
      if (!mine.has(pupil)) continue;
      if (Array.isArray(p.courses) && p.courses.length) {
        const keyed = p.courses.filter((x: Any) => Number(x.course_key) > 0) as Any[];
        c.courses.set(pupil, keyed.map((x) => ({ courseKey: text(x.course_key), name: text(x.course_name), registered: text(x.regist_datetime).slice(0, 10) })));
        c.listedOn.set(pupil, dayIn(new Date(Number(at)).toISOString())); c.keyless.set(pupil, p.courses.length - keyed.length);
      }
      if (Array.isArray(p.workbooks)) c.workbooks.set(pupil, p.workbooks.map((x: Any) => ({ code: text(x.book_code), name: text(x.book_name) })));
      for (const g of p.todayClass ?? []) if (g.group_name) c.group.set(pupil, text(g.group_name));
    } else if (k.startsWith("paper:")) {
      if (p.paperCode && p.paperNo) c.paperOfCode.set(text(p.paperCode), text(p.paperNo));
    } else if (k.startsWith("assessment_coverage:")) {
      const [, , scope] = k.split(":"), [pupil, kindOfTest] = scope.split("|");
      if (kindOfTest === "all") c.askedUntil.set(pupil, text(p.to));
    } else {
      const pupil = text(p.student?.studentKey), read = new Date(Number(at)).toISOString();
      // The latest reading of a section stands.
      if (mine.has(pupil)) for (const x of (p.sections ?? []) as (SectionRow & { observedAt?: string })[]) if (x.testingNo && x.sourceTitle) sections.set(`${pupil}|${text(x.testingNo)}`, ofSection(pupil, x, second(x.observedAt ?? read)));
      const walk = (x: Any): void => {
        if (Array.isArray(x)) return x.forEach(walk);
        if (!x || typeof x !== "object") return;
        const t = x.testingNo ?? x.testing_no, d = text(x.applyDate ?? x.apply_date);
        if (t && /^\d{2}-\d{2}/.test(d)) c.witness.set(text(t), d.slice(0, 5));
        Object.values(x).forEach(walk);
      };
      walk(p);
    }
  }
  db.close();
  // Only what answers were read of: `edu-ops textbook-results` keeps these without a row in the list of tests.
  const listed = new Set(results.map((r) => `${r.pupil}|${r.testing}`));
  for (const id of new Set(answers.map((a) => `${a.pupil}|${a.testing}`))) { const x = sections.get(id); if (x && !listed.has(id)) results.push(x); }
  return c;
}

// ---- The day files -----------------------------------------------------------------------------------------
export interface PaperItem { item: string; type: string; typeName: string; difficulty: number | null; form: string; basis: string; sourceTesting: string }
export interface PaperFile { file: string; pupil: string; day: string; title: string; /** What the ledger of the day says; null: it does not say or its rows disagree. */ printed: boolean | null; replaced: boolean | null; /** Numbers of the ledger rows that speak of this file. */ rows: string[]; sources: string[]; items: PaperItem[]; /** The attempts of `edu-ops` that made it. */ attempts: string[]; /** Its number, when it was saved on the LMS as a paper and read back. */ paperNo: string }
export interface Days { papers: PaperFile[]; closed: { day: string; label: string }[]; /** `of`: a file of a paper; else a row of the ledger that speaks of no single file. */ unread: { kind: Left; detail?: string; file: string; of?: "papers"; day?: string; row?: string; note?: string }[] }

/**
 * What a `print` cell says, and only what it says: the number of a print job, or "not printed". No row, an empty cell, a ledger without that
 * column, or anything else is no word on it, and neither is a cell that says both.
 */
export function printedBy(cell: string | undefined): boolean | null {
  const s = (cell ?? "").trim();
  const yes = !/\b(?:no|not|without)\s+ippJobIds?\b/i.test(s) && /\bippJobIds?\b[`"']?\s*[:=]?\s*[`"']?\d+\b/i.test(s), no = /^not printed\b/i.test(s);
  return yes === no ? null : yes;
}
/** Cells of a table row; `\|` in a cell is a bar. */
const cells = (line: string): string[] => line.split(/(?<!\\)\|/).slice(1, -1).map((x) => x.trim());
const between = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to) && out.length < 60; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
/** `**Closed** (...): 2026-12-24 (Thu) to 2026-12-26 (Sat) name, and 2027-01-01 (Fri) name.`: the one line of his calendar. */
export function closedDays(state: string): { day: string; label: string }[] {
  const line = state.split("\n").find((l) => /^\s*-\s*\*\*Closed\*\*/.test(l));
  if (!line) return [];
  const said = line.slice(line.indexOf("):") + 2), out: { day: string; label: string }[] = [];
  for (const m of said.matchAll(/(\d{4}-\d{2}-\d{2})(?: \(\w+\))?(?: to (\d{4}-\d{2}-\d{2})(?: \(\w+\))?)? ([^,.\d]+)/g))
    for (const day of between(m[1]!, m[2] ?? m[1]!)) out.push({ day, label: m[3]!.trim() });
  return out;
}

export function readDays(dir: string): Days {
  const days = notLive(dir);
  const out: Days = { papers: [], closed: [], unread: [] };
  const calendar = join(days, "..", "STATE.md");
  if (existsSync(calendar)) out.closed = closedDays(readFileSync(calendar, "utf8"));
  for (const d of readdirSync(days).filter((x) => /^\d{8}$/.test(x)).sort()) {
    const ledger = join(days, d, `PAPERS-${d}.md`), rows = existsSync(ledger) ? readFileSync(ledger, "utf8").split("\n").filter((l) => l.startsWith("|")) : [];
    const table: Record<string, string>[] = [];
    let head: string[] = [];
    for (const r of rows) {
      const c = cells(r);
      if (c[0] === "#") head = c.map((x) => x.replace(/ \(.*/, "").toLowerCase());
      else if (!/^:?-+/.test(c[0] ?? "")) table.push(Object.fromEntries(head.map((h, i) => [h, c[i] ?? ""])));
    }
    const mdir = join(days, d, "manifests"), files = existsSync(mdir) ? readdirSync(mdir).filter((f) => f.endsWith(".json")).sort() : [];
    const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const names = files.map((f) => f.replace(/(\.manifest)?\.json$/, ""));
    const byLen = [...new Set(names)].sort((a, b) => b.length - a.length);
    const nameRe = byLen.length ? new RegExp(`(?<![\\w-])(?:${byLen.map(escape).join("|")})(?![\\w-])`, "g") : null;
    const namesIn = (s: string): Set<string> => new Set(nameRe ? [...s.matchAll(nameRe)].map((m) => m[0]) : []);
    // A row speaks about a file only when its note names exactly one known file.
    const owner = new Map<Record<string, string>, string>(), byNum = new Map<string, Record<string, string>[]>();
    for (const r of table) {
      const ns = namesIn(r["note"] ?? "");
      if (ns.size === 1) owner.set(r, [...ns][0]!);
      const num = (r["#"] ?? "").trim();
      if (num) { const list = byNum.get(num) ?? []; list.push(r); byNum.set(num, list); }
    }
    const speaksOf = new Map<string, Record<string, string>[]>(names.map((n) => [n, []]));
    for (const [r, n] of owner) speaksOf.get(n)!.push(r);
    const replacersOf = new Map<string, Record<string, string>[]>(names.map((n) => [n, []]));
    for (const r of table) {
      // By its row, or as the skill writes the ledger (`paper-kinds.md`, rule 8): by the id or the name of its file on Drive.
      const said = r["replaces"] ?? "", ids = new Set(said.match(/(?<![\w-])[\w-]{25,}(?![\w-])/g) ?? []);
      const byFile = (t: Record<string, string>): boolean => ((t["drive"] ?? "").match(/(?<![\w-])[\w-]{25,}(?![\w-])/g) ?? []).some((id) => ids.has(id))
        || ((t["pdf"] ?? "").match(/[^\s`,()/]+\.pdf(?!\w)/g) ?? []).some((name) => new RegExp(`(?<![\\w-])${escape(name)}(?!\\w)`).test(said));
      const targets = new Set([...[...said.matchAll(/\brow\s+(\d+)(?!\d)/gi)].flatMap((m) => byNum.get(m[1]!) ?? []), ...(said.trim() ? table.filter((t) => t !== r && byFile(t)) : [])]);
      for (const t of targets) { const n = owner.get(t); if (n) replacersOf.get(n)!.push(r); }
    }
    const statuses = (n: string): string[] => speaksOf.get(n)!.map((r) => (r["status"] ?? "").trim()).filter(Boolean);
    // `trashed` is said of a replaced file and of one that was only taken off Drive: alone it answers nothing, and he is asked.
    const gone = (x: string): boolean => /^(?:replaced|trashed)\b/.test(x);
    const notReplaced = (n: string): boolean => { const st = statuses(n); return st.length > 0 && !st.some(gone) && replacersOf.get(n)!.length === 0; };
    const replacedOf = (n: string): boolean | null => {
      if (notReplaced(n)) return false;
      const st = statuses(n);
      return st.length > 0 && st.every(gone) && replacersOf.get(n)!.some((r) => { const g = owner.get(r); return g !== undefined && g !== n && notReplaced(g); }) ? true : null;
    };
    const sortRows = (xs: Record<string, string>[]): string[] => [...new Set(xs.map((r) => (r["#"] ?? "").trim()).filter(Boolean))].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
    const day = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    for (const f of files) {
      const m = JSON.parse(readFileSync(join(mdir, f), "utf8")) as Any, name = f.replace(/(\.manifest)?\.json$/, "");
      if (!m.student) { out.unread.push({ kind: "exam_file", file: `${d}/${f}`, of: "papers" }); continue; }
      // What the program that made the file says, never its title: "정답률" (share of right answers) is no answer sheet.
      if (/answer|teacher/.test(text(m.pdf?.variant))) { out.unread.push({ kind: "answer_sheet", file: `${d}/${f}`, of: "papers" }); continue; }
      if (!Array.isArray(m.items) || !m.items.length) { out.unread.push({ kind: "file_without_items", file: `${d}/${f}`, of: "papers" }); continue; }
      const items = m.items.map((i: Any): PaperItem => ({ item: text(i.lectureKey), type: text(i.patNo), typeName: text(i.patName), difficulty: i.difficulty ?? null, form: text(i.type), basis: text(i.basis?.kind), sourceTesting: text(i.basis?.sourceTestingNo) }));
      const anchors: string[] = [...(m.source?.anchorTestingNos ?? []), ...(m.source?.scopeKeys ?? []).map((s: string) => s.replace(/^clinic:/, ""))].map(text);
      const speaks = speaksOf.get(name)!, replacers = replacersOf.get(name)!;
      const printSaid = speaks.map((r) => printedBy(r["print"])).filter((x): x is boolean => x !== null);
      out.papers.push({
        attempts: [...new Set([m.source?.attemptId, ...(m.source?.attemptIds ?? [])].map(text).filter(Boolean))], paperNo: m.lmsSaveAttempt?.readbackVerified === true ? text(m.lmsSaveAttempt.paperNo) : "",
        file: `${d}/${f}`, pupil: m.student, day: m.lessonDate, title: text(m.visible?.title), items,
        printed: printSaid.length === 0 ? null : printSaid.every((x) => x) ? true : printSaid.every((x) => !x) ? false : null,
        replaced: replacedOf(name),
        rows: sortRows([...speaks, ...replacers]),
        sources: [...new Set([...anchors, ...items.map((i: PaperItem) => i.sourceTesting)].filter((x) => /^\d+$/.test(x)))],
      });
    }
    // Every row that speaks about no single file: a print job is always `sheet_without_file` with its row number and note.
    for (const r of table) if (!owner.has(r)) {
      const printed = printedBy(r["print"]), row = (r["#"] ?? "").trim(), note = r["note"] ?? "", what = (r["kind"] ?? "").split(/[ (/]/)[0] ?? "";
      if (printed === true) out.unread.push({ kind: "sheet_without_file", detail: what, file: `${d}/PAPERS row ${row}`, day, row, note });
      else {
        const said = /^replaced\b/.test(r["status"] ?? "") ? "replaced" : printed === false ? "not printed" : "";
        out.unread.push({ ...(said ? { kind: "row_without_file", detail: said } : { kind: "row_unsaid", detail: what }), file: `${d}/PAPERS row ${row}` });
      }
    }
  }
  return out;
}
