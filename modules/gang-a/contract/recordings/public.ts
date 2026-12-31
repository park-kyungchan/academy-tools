#!/usr/bin/env bun
/**
 * Makes real.json out of the answers that real.ts wrote down: their exact shape, every value invented. What stays is a word of
 * edu-ops itself, from the list below, and yes or no. Everything else is replaced, equal by equal, and before the file is
 * written it is searched for each value that came in; one that is still there stops the script.
 *
 *   bun contract/recordings/public.ts <real.jsonl>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { judge, type OpId } from "../ops/table.ts";
import { written, type Meaning, type Recording } from "./read.ts";
import type { RealAnswer } from "./real.ts";

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
/** The words of the program: states, codes, names of fields. No word that a person or the LMS wrote stands here. */
const OWN = new Set(`ok refused unavailable unverified academy.edu-ops/4 no_data permission_block invalid_input system_error parser_drift
student dailyrecord studyreport alimtalk clinic cism brief assessments paper catalog textbook-results print exam draft plan view save reconcile status merge report book pools show list week all
tier0_immutable tier1_watermark tier2_live none lms_live lms local_cache roster explicit_key live_source pc_local
narrative class_mode think_note week_test server_dt_zt i_1 i_2 s_1 s_2 s_3 s_4 m_1 m_2 obj sbj des
observed no_record_on_date prior_teacher_scope_forbidden created not_created attendance progress homework lessonMemo dailyTestAssessment previousHomeworkAssessment
study_report_already_created alimtalk_already_sent study_report_not_created sent scheduled cancelled completed open stopped planned rendered yes no unknown not_sent
one-sided two-sided-long-edge two-sided-short-edge color monochrome course_book formative cism answer teacher major middle minor
stored no_paper_by_type paper_observed no_paper_seen found_list_cut page_bound book_code teacher_confirmed server_observed lms_unit_list pinned_textbook_structure within_major within_book
match error warning immediate edu-ops.clinic-plan/1 edu-ops.print-plan/1 edu-ops.cism-plan/1 clinic book_incorrect multiply divide custom studyreport_save_v4
historical_key_unverified invalid_arguments clinic_scope_unresolved reusable_pool_input_invalid
200 pdf pc both historical source
formative_source_incomplete
pool-save pool
reqCmd hidden text edu-ops assign d2 d4 d6 line
row_verbatim row_identity row_observed_code teacher_input teacher_flag protocol_fixed observed_html code_needs_teacher idle A4 GET get`.split(/\s+/));
const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

const letters = (n: number): string => (n < 26 ? "" : letters(Math.floor(n / 26) - 1)) + String.fromCharCode(97 + (n % 26));

export function invent(): { value: (v: Json) => Json; came: Set<string>; text: (s: string) => string } {
  const came = new Set<string>(), as = new Map<string, string>();
  const same = (s: string, make: (n: number) => string): string => { came.add(s); if (!as.has(s)) as.set(s, make(as.size + 1)); return as.get(s)!; };
  const text = (s: string): string => {
    // A command of two words, such as `cism get`.
    if (s === "" || s.split(" ").every((w) => OWN.has(w))) return s;
    if (s.trim() === "") return " ";
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return same(s, () => "2027-01-11T09:00:00.000Z");
    if (/^\d{4}[-.]\d{2}[-.]\d{2}$/.test(s)) return same(s, () => "2027-01-11");
    if (/^[0-9a-f]{64}$/.test(s)) return same(s, (n) => n.toString(16).padStart(4, "0").repeat(16));
    // A code of one or two digits says nothing about anybody, but it is a value: all of them become the same.
    if (/^-?\d{1,2}$/.test(s)) return "1";
    if (/^\d+$/.test(s)) return same(s, (n) => String(900_000_000_000 + n));
    return same(s, (n) => (s.startsWith("/") ? `/invented/no-${letters(n)}` : `Invented no-${letters(n)}`));
  };
  const value = (v: Json): Json => {
    if (v === null || typeof v === "boolean") return v;
    if (typeof v === "string") return text(v);
    if (typeof v === "number") { if (OWN.has(String(v))) return v; if (Math.abs(v) > 99) came.add(String(v)); return 1; }
    // Two of a list show its form; two that differ in form are both kept.
    if (Array.isArray(v)) { const seen = new Map<string, Json>(); for (const x of v) { const s = shape(x); if (!seen.has(s) && seen.size < 6) seen.set(s, value(x)); } return [...seen.values()]; }
    const odd = Object.keys(v).filter((k) => !KEY.test(k));
    // A key that is a number of somebody is a value too; one stands for all.
    for (const k of odd) if (k.length > 2) came.add(k);
    return Object.fromEntries([...Object.entries(v).filter(([k]) => KEY.test(k)).map(([k, x]) => [k, value(x)] as const), ...odd.slice(0, 1).map((k) => ["1", value(v[k]!)] as const)]);
  };
  return { value, came, text };
}
/** Names and kinds of all fields, without a value: two answers with the same shape can be read by the same code. */
export function shape(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return `[${[...new Set(v.map(shape))].sort().join("|")}]`;
  if (typeof v !== "object") return typeof v;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).map((k) => `${KEY.test(k) ? k : "1"}:${shape(o[k])}`).filter((x, i, a) => a.indexOf(x) === i).sort().join(",")}}`;
}

/** What of `came` is still to be read in `out`. A short one must stand alone to count: every long number holds some short one. */
export function left(out: string, came: ReadonlySet<string>): string[] {
  const alone = new Set(out.split(/[^A-Za-z0-9_.:-]+/));
  return [...came].filter((s) => !OWN.has(s) && (/^[A-Za-z0-9.:-]{1,5}$/.test(s) ? alone.has(s) : out.includes(JSON.stringify(s).slice(1, -1))));
}

const meaningOf = (r: RealAnswer): Meaning => {
  const o = judge(r.op, { exit: r.exit, stdout: r.answer ? JSON.stringify(r.answer) : "", stderr: "" });
  return o.is === "refused" && o.code === "alimtalk_already_sent" ? "found" : o.is;
};
export function makePublic(real: readonly RealAnswer[]): { recordings: Recording[]; came: Set<string> } {
  const inv = invent(), seen = new Set<string>(), recordings: Recording[] = [];
  for (const r of real) {
    const meaning = meaningOf(r), key = `${r.op} ${meaning} ${shape(r.answer)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const argv = r.argv.map((a) => { const at = a.startsWith("--") ? a.indexOf("=") : -1; return at < 0 ? (a.startsWith("--") ? a : inv.text(a)) : `${a.slice(0, at + 1)}${inv.text(a.slice(at + 1))}`; });
    recordings.push({ op: r.op as OpId, meaning, about: `the real server, form ${[...seen].filter((k) => k.startsWith(`${r.op} ${meaning} `)).length}`, argv, exit: r.exit, happened: 0, answer: inv.value(r.answer as Json) as Record<string, unknown> | null });
  }
  return { recordings, came: inv.came };
}

if (import.meta.main) {
  const from = process.argv[2];
  if (!from) { console.error("which file of real answers?"); process.exit(64); }
  const { recordings, came } = makePublic(readFileSync(from, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as RealAnswer));
  const out = written(`[\n${recordings.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`), still = left(out, came);
  // Not the value itself: the terminal is not the place for it.
  if (still.length) { console.error(`${still.length} values are still there; nothing is written. Their lengths: ${still.map((s) => s.length).join(" ")}`); process.exit(1); }
  writeFileSync(join(import.meta.dir, "real.json"), out);
  console.log(`${recordings.length} recordings of ${new Set(recordings.map((r) => r.op)).size} operations, ${came.size} values replaced`);
}
