/**
 * Which files the papers of one print become, with which numbers, and the file of items that `pdf.items` renders. Pure: whoever may
 * call edu-ops asks for the rows and renders; nothing here knows how a paper was chosen (specs/gang-a/contract.md, R50, R60, R64).
 */
import { z } from "zod";
import type { StoredObject } from "../store/memory.ts";
import type { Call } from "./kind.ts";

export interface PrintPaper {
  key: string; kind: string; state: string; title: string;
  /** In printed order; empty while only the LMS knows them. */
  items: readonly string[];
  clinicAttempt: string; paperNo: string; poolNo: string;
  /** Its first number on the sheet it was printed on; null before the first print. */
  firstNo: number | null;
}
const text = (v: unknown): string => (typeof v === "string" ? v : "");
export function paperOf(o: StoredObject): PrintPaper {
  const p = o.props;
  return {
    key: o.key, kind: text(p["kind"]), state: text(p["state"]), title: text(p["title"]), items: ((p["items"] ?? []) as { native_key: string }[]).map((x) => x.native_key),
    clinicAttempt: text(p["clinic_attempt"]), paperNo: text(p["lms_paper_no"]), poolNo: text(p["lms_pool_no"]), firstNo: typeof p["first_no"] === "number" ? p["first_no"] : null,
  };
}

/**
 * Do its numbers run on with those of others? Only when we know its items. A daily test is answered on the LMS by its own numbers,
 * and an exam belongs to no pupil and has a layout of its own.
 */
const runsOn = (p: Pick<PrintPaper, "kind" | "items">): boolean => p.items.length > 0 && p.kind !== "daily_test" && p.kind !== "exam";
/** The first number of each paper of one print, in the order in which the print names them. */
export function firstNumbers(papers: readonly Pick<PrintPaper, "kind" | "items">[]): number[] {
  let next = 1;
  return papers.map((p) => {
    if (!runsOn(p)) return 1;
    const first = next;
    next += p.items.length;
    return first;
  });
}

export type PrintFile =
  /** Rendered from exactly these items: `pdf.items`. An exam has two files, one for the pupils and one for him, from the same rows. */
  | { by: "items"; papers: readonly string[]; title: string; items: readonly string[]; exam: boolean }
  /** `pdf.clinic`, by the attempt behind it. */
  | { by: "attempt"; papers: readonly string[]; title: string; attempt: string }
  /** `pdf.paper`, with the title and the code of the LMS. */
  | { by: "number"; papers: readonly string[]; number: string };
export type Refused = { ok: false; code: string; paper: string };

function fileOf(p: PrintPaper): PrintFile | Refused {
  const papers = [p.key], no = (code: string): Refused => ({ ok: false, code, paper: p.key });
  if (p.kind === "exam" && p.state === "draft") return no("not_chosen_yet");
  if (p.items.length && p.kind !== "daily_test") return { by: "items", papers, title: p.title, items: p.items, exam: p.kind === "exam" };
  if (p.clinicAttempt) return { by: "attempt", papers, title: p.title, attempt: p.clinicAttempt };
  if (p.paperNo) return { by: "number", papers, number: p.paperNo };
  // The number of a pool names a set to draw from, never a paper: another paper may have the same one.
  return no(p.poolNo ? "is_a_pool" : "paper_has_no_number");
}
/** The files of one print, in order. All papers whose numbers run on are one file, which stands where the first of them stands. */
export function filesOf(papers: readonly PrintPaper[]): { ok: true; files: PrintFile[] } | Refused {
  const files: PrintFile[] = [];
  let sheet = -1;
  for (const p of papers) {
    const f = fileOf(p);
    if ("ok" in f) return f;
    const before = files[sheet];
    if (f.by === "items" && runsOn(p) && before?.by === "items") {
      files[sheet] = { ...before, papers: [...before.papers, p.key], items: [...before.items, ...f.items] };
      continue;
    }
    if (runsOn(p)) sheet = files.length;
    files.push(f);
  }
  return { ok: true, files };
}

/** The LMS client below `item-bank lectures` takes 24 at most (apps/academy/dc-gang-a/src/lms/nativePaperReadProtocol.ts:125). */
const ROWS_A_CALL = 24;
/** The print rows of these items; the answers go to `itemFile` in any order. */
export function rowCalls(items: readonly string[]): Call[] {
  const keys = [...new Set(items)];
  return Array.from({ length: Math.ceil(keys.length / ROWS_A_CALL) }, (_, i) => ({ op: "item.rows", input: { items: keys.slice(i * ROWS_A_CALL, (i + 1) * ROWS_A_CALL) } }));
}
const rows = z.looseObject({ items: z.array(z.looseObject({ lecture_key: z.union([z.string(), z.number()]).nullish() })) });
/**
 * What `pdf merge --input` reads. `lectures` answers sorted by key and once for each key, so the rows are put into the order of the
 * paper here; an item without a row is named, never left out: every later number would point to another item.
 */
export function itemFile(title: string, items: readonly string[], answers: readonly unknown[]): { ok: true; text: string; /** Each row brings its answer: only then may a sheet of the answers say that it holds them all (R41). */ answered: boolean } | { ok: false; code: "item_row_missing"; items: string[] } {
  const byKey = new Map<string, Record<string, unknown>>();
  for (const a of answers) for (const { lectureKey: _key, cardUrl: _card, previewUrls: _previews, ...row } of rows.safeParse(a).data?.items ?? []) if (row.lecture_key !== undefined && row.lecture_key !== null) byKey.set(String(row.lecture_key), row);
  const missing = items.filter((k) => !byKey.has(k));
  if (missing.length || !items.length) return { ok: false, code: "item_row_missing", items: [...new Set(missing)] };
  // The number is given here and not left to the renderer; the difficulty is nothing a pupil should read.
  return { ok: true, answered: items.every((k) => String(byKey.get(k)!["answer"] ?? "").trim() !== ""), text: JSON.stringify({ header: { examset_title: title, add_difficulty: 0 }, examList: items.map((k, i) => ({ ...byKey.get(k)!, exam_no: i + 1 })) }) };
}
/** The rendering of one file. `file` is where the text of `itemFile` lies; a file by attempt or number needs none. `answers`: with a sheet of them beside it; an exam has them in the copy for him. */
export function renderCall(f: PrintFile, file: string, out: string, exam: "student" | "teacher" = "student", answers = false): Call {
  if (f.by === "items") return { op: "pdf.items", input: { file, ...(f.exam ? { exam } : answers ? { answers: true } : {}), title: f.title, out } };
  if (f.by === "attempt") return { op: "pdf.clinic", input: { attempt: f.attempt, title: f.title, out } };
  return { op: "pdf.paper", input: { paper: f.number, out } };
}
