/**
 * The way back: the new store written out as files that the tools of today read. Every record that is not on the LMS as a notes file for
 * `edu-ops dailyrecord`, what is still on its way, his verdicts and the open work; and, when he goes back altogether, the old store under
 * the old words with a list of what it cannot hold.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isOpen } from "../contract/effect/states.ts";
import { composeRecord, dayToldRow, type ComposedRecord, type DayToldRow, type TestRow } from "../contract/job/kinds/daily-record.ts";
import { isCopied } from "../contract/keys.ts";
import { progressLine } from "../contract/rules.ts";
import { correctedCopies } from "./corrected.ts";
import { CLOCKED, OLD_ORDER, TOOL, V7_ONLY, oldSteps } from "./derive.ts";
import { CopyRefusal } from "./places.ts";
import type { Memory, OldObject } from "./sources.ts";
import { write, type Reader, type Target, type Written } from "./store.ts";

type Props = Record<string, unknown>;
type Words = Readonly<Record<string, string>>;
const keyOf = (v: unknown): string => (v as { native_key?: string } | undefined)?.native_key ?? "";
const isOld = (type: string, props: Props): boolean => (OLD_ORDER as readonly string[]).includes(type) && (type !== "observation" || props["tool"] !== TOOL);

const omitOf = (type: string): readonly string[] => V7_ONLY[type as (typeof OLD_ORDER)[number]] ?? [];

/** What version 6 can hold: its eight types without what the copy added. */
export function oldPart(t: Reader): Memory {
  const objects: OldObject[] = OLD_ORDER.flatMap((type) => {
    const omit = omitOf(type);
    return t.all(type).filter((o) => isOld(type, o.props)).map((o) => ({
      type, key: o.key, props: Object.fromEntries(Object.entries(o.props).filter(([k]) => !omit.includes(k))),
    }));
  });
  return { objects, withdrawn: 0, version: 6, hollow: new Map(), first: new Map(), returned: false };
}
/** The old word of each pupil stands in `slug`; one who came by the screen has the key there, and keeps it as the word. */
export function wordsBack(t: Reader): Record<string, string> {
  const out = Object.fromEntries(t.all("student").map((o) => [o.key, String(o.props["slug"] ?? o.key)]));
  if (new Set(Object.values(out)).size !== Object.keys(out).length) throw new CopyRefusal("alias_twice", "two pupils share one old word");
  return out;
}
/** A store of version 7 as version 6 would have it, under the old words: what `derive` reads. `first`: the first day of each pupil by key. */
export function asSix(t: Reader, first: ReadonlyMap<string, string> = new Map()): Memory {
  const words = wordsBack(t);
  const objects = oldSteps(oldPart(t), words).flatMap((s) => s.makes);
  return { ...oldPart(t), objects, first: new Map([...first].map(([k, day]) => [words[k] ?? k, day])) };
}
export const writeOld = (from: Reader, to: Target, now: string): Written => write(to, oldSteps(oldPart(from), wordsBack(from)), CLOCKED, now);

export interface Left { type: string; key: string; pupil: string; /** Came or changed after the copy; what the copy brought can be made again. */ since: boolean | null; props: Props }
/** Every row that version 6 has no place for, whole: together with the old store this is all that stands here. */
export function leftOver(t: Reader, types: readonly string[], words: Words, since: ((o: { type: string; key: string }) => boolean) | null): { counts: Record<string, { all: number; since: number | null }>; rows: Left[] } {
  const rows = types.flatMap((type) => t.all(type).flatMap((o): Left[] => {
    const row = (props: Props): Left => { const whose = type === "student" ? o.key : keyOf(o.props["student"]); return { type, key: o.key, pupil: words[whose] ?? whose, since: since ? since({ type, key: o.key }) : null, props }; };
    if (!isOld(type, o.props)) return [row(o.props)];
    const kept = Object.fromEntries(omitOf(type).filter((k) => k in o.props).map((k) => [k, o.props[k]]));
    return Object.keys(kept).length ? [row(kept)] : [];
  }));
  const counts = Object.fromEntries([...Map.groupBy(rows, (r) => r.type)].map(([type, xs]) => [type, { all: xs.length, since: since ? xs.filter((x) => x.since).length : null }]));
  return { counts, rows };
}

/** What `edu-ops` would take for a comment or a heading instead of a line of the record. */
export const NOTES_HEAD = /^\s*(#|\[(progress|homework|lessonMemo|codes|given)\b)/;
const PARTS = [["progress", "progress"], ["homework", "homework"], ["lessonMemo", "lesson_memo"]] as const;
const linesOf = (record: Props, name: string): string[] => String(record[name] ?? "").split("\n").filter((l) => l.trim());
/** A record as `edu-ops dailyrecord check` and `draft` read it, or, where they would lose a line of it, as text for his eyes. */
export function notesOf(record: Props): { text: string; plain: boolean } {
  const codes = [["attendance", record["attendance"]], ["dailyTestAssessment", record["daily_test"]], ["previousHomeworkAssessment", record["previous_homework"]]].filter(([, v]) => v !== undefined).map(([k, v]) => `${k} = ${v}`);
  const parts = PARTS.map(([name, prop]) => [name, linesOf(record, prop)] as const).filter(([, lines]) => lines.length);
  const plain = parts.some(([, lines]) => lines.some((l) => NOTES_HEAD.test(l))) || (!parts.length && !codes.length);
  return { plain, text: [codes.length ? `[codes]\n${codes.join("\n")}\n` : "", ...parts.map(([name, lines]) => `[${name}${plain ? "" : ":replace:only"}]\n${lines.join("\n")}\n`)].filter(Boolean).join("\n") || "(nothing written yet)\n" };
}

/** Units and sections by the words he knows them by. */
function namer(t: Reader): (key: string) => string {
  const units = new Map(t.all("book_unit").map((o) => [o.key, o.props])), editions = new Map(t.all("book_edition").map((o) => [o.key, String(o.props["label"])]));
  return (key) => {
    const u = units.get(key);
    if (!u) return "without a place in his books";
    const up = u["level"] === "section" ? units.get(keyOf(u["parent"])) : undefined;
    return [editions.get(keyOf(u["edition"])), up ? `${up["printed_no"]} ${up["title"]}` : "", `${u["printed_no"]} ${u["title"]}`].filter(Boolean).join(" > ");
  };
}
export interface OpenPaper { day: string; title: string; items: number; /** Of an exam. */ grade?: string }
/** The last one, with `pupil` empty, holds the exams that belong to no one pupil. */
export interface OpenWork { pupil: string; name: string; /** `archived`: one who left; the work waits for a return. */ status: string; books: { book: string; unit: string }[]; homework: { due: string; text: string }[]; papers: OpenPaper[]; sections: { section: string; since: string; items: { test: string; day: string; number: number; item: string; waits_for_marking: boolean }[] }[] }
export function openWork(t: Reader): OpenWork[] {
  const editions = new Map(t.all("book_edition").map((o) => [o.key, String(o.props["label"])])), name = namer(t), words = wordsBack(t);
  const sittings = new Map(t.all("sitting").map((o) => [o.key, o.props])), of = (type: string): Map<string, Props[]> => Map.groupBy(t.all(type).map((o) => o.props), (p) => keyOf(p["student"]));
  const [books, homework, papers, answers, states] = [of("student_book"), of("homework"), of("paper"), of("attempt_item"), of("section_state")];
  // What an older choice of his made is gone with it, as on the board (contract R42).
  const replaced = new Set(t.all("lesson_decision").map((o) => keyOf(o.props["supersedes"])).filter(Boolean)), stands = (p: Props): boolean => !replaced.has(keyOf(p["decision"]));
  const waits = (p: Props): boolean => p["state"] !== "marked" && p["state"] !== "waived" && stands(p), paperOf = (p: Props): OpenPaper => ({ day: String(p["made_on"]), title: String(p["title"]), items: (p["items"] as unknown[]).length });
  // An exam of a grade is of no one pupil, so it stands in a line of its own at the end.
  const exams = (papers.get("") ?? []).filter(waits).map((p) => ({ ...paperOf(p), grade: String(p["grade"] ?? "") }));
  const pupils = t.all("student").map((s): OpenWork => {
    // A written answer that only an old record calls finished still waits for his mark, as on the board (R68).
    const open = (answers.get(s.key) ?? []).filter((a) => a["result"] !== "right" && (a["state"] === "open" || a["state"] === "assumed" || (a["grading"] === "ungraded" && isCopied(keyOf(a["decision"])))));
    return {
      pupil: words[s.key]!, name: String(s.props["name"] ?? ""), status: String(s.props["status"] ?? ""),
      books: (books.get(s.key) ?? []).filter((b) => b["state"] === "in_use").map((b) => ({ book: editions.get(keyOf(b["edition"])) ?? "", unit: b["at_unit"] ? name(keyOf(b["at_unit"])) : "" })),
      homework: (homework.get(s.key) ?? []).filter((h) => h["state"] === "given" && stands(h)).map((h) => ({ due: String(h["due_on"]), text: String(h["text"]) })),
      papers: (papers.get(s.key) ?? []).filter(waits).map(paperOf),
      // An open section without an open answer waits for his word all the same.
      sections: [...(states.get(s.key) ?? []).filter((x) => (x["state"] === "open" || x["state"] === "assumed") && !open.some((a) => keyOf(a["section"]) === keyOf(x["section"]))).map((x) => ({ section: name(keyOf(x["section"])), since: String(x["since_on"]), items: [] })), ...[...Map.groupBy(open, (a) => keyOf(a["section"]))].map(([k, list]) => ({ section: name(k), since: list.map((a) => String(a["opened_on"])).sort()[0]!, items: list.map((a) => { const sat = sittings.get(keyOf(a["sitting"])); return { test: String(sat?.["label"] ?? ""), day: String(a["opened_on"]), number: Number(a["number"]), item: keyOf(a["item"]), waits_for_marking: a["grading"] === "ungraded" }; }).sort((a, b) => a.day.localeCompare(b.day) || a.number - b.number) }))].sort((a, b) => a.section.localeCompare(b.section)),
    };
  });
  return exams.length ? [...pupils, { pupil: "", name: "", status: "", books: [], homework: [], papers: exams, sections: [] }] : pupils;
}

export interface OpenEffect { kind: string; pupil: string; day: string; state: string; pressed: string; thing: string }
/** What he pressed and what has not ended: queued, waiting for its row, on its way, or nobody knows. */
export const openEffects = (t: Reader, words: Words): OpenEffect[] => t.all("effect").filter((o) => isOpen(o.props["state"] as never))
  .map(({ props: p }) => ({ kind: String(p["kind"]), pupil: words[String(p["subject"])] ?? String(p["subject"]), day: String(p["day"]), state: String(p["state"]), pressed: String(p["tapped_at"]), thing: String(p["thing"]) }))
  .sort((a, b) => a.pressed.localeCompare(b.pressed));

export interface Verdict { pupil: string; what: "section" | "answer"; about: string; verdict: string; reason: string; pressed: string; kept: string; corrected: boolean }
/** His verdicts that the store kept at `from` or later, but for what the copy carried over: that stands in his old records. One that he corrected since is named as such, for both were his word. */
export function verdictsSince(t: Reader, words: Words, from: string): Verdict[] {
  const decisions = new Map(t.all("lesson_decision").map((o) => [o.key, o.props])), corrected = new Set([...decisions.values()].map((p) => keyOf(p["supersedes"])).filter(Boolean)), name = namer(t);
  const sittings = new Map(t.all("sitting").map((o) => [o.key, String(o.props["label"])])), answers = new Map(t.all("attempt_item").map((o) => [o.key, `${sittings.get(keyOf(o.props["sitting"])) ?? ""}, ${o.props["label"]}`]));
  const of = (what: Verdict["what"], type: string, about: (p: Props) => string): Verdict[] => t.all(type).flatMap(({ props: p }) => {
    const key = keyOf(p["decision"]), d = decisions.get(key);
    if (!d || isCopied(key) || String(d["decided_at"]) < from) return [];
    return [{ pupil: words[keyOf(p["student"])] ?? "", what, about: about(p), verdict: String(p["verdict"]), reason: String(d["reason"] ?? d["reason_code"] ?? ""), pressed: String(d["tapped_at"]), kept: String(d["decided_at"]), corrected: corrected.has(key) }];
  });
  return [...of("section", "section_verdict", (p) => name(keyOf(p["section"]))), ...of("answer", "item_verdict", (p) => answers.get(keyOf(p["attempt_item"])) ?? "")].sort((a, b) => a.pressed.localeCompare(b.pressed));
}

export interface Later { word: string; day: string; what: string }
export interface Counts { records: number; texts: number; from_decisions: number; later: number; effects: number; verdicts: number }
interface RawDayTold { what: string; key: string; unit: string; text: string; state: string; n: string; copied: number; title: string; book: string; level: string; unit_title: string; paper_no: string; wrong: string; old: string }
const DONE_VERDICTS = new Set(["done", "done_no_working", "checked_on_paper"]);
const HW_GRADE: Readonly<Record<string, string>> = { 미숙제: "0", C: "1", B: "2", "B+": "3", A: "4", "A+": "5" };
const CLINIC_WORD: Readonly<Record<string, string>> = { wrong_items: "오답클리닉", similar_items: "유사클리닉", retest: "재시험클리닉" };
const isClinicKind = (s: string): s is "wrong_items" | "similar_items" | "retest" => s === "wrong_items" || s === "similar_items" || s === "retest";
const isGradeText = (s: string): boolean => /^[0-5]$/.test(s) || Object.hasOwn(HW_GRADE, s);
const plain = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[\s.,·~]/g, "");
const oneLine = (s: string): string => s.replace(/\r?\n/g, " / ").trim();
const seoulDay = (utc: string): string => (utc.length >= 10 && !Number.isNaN(Date.parse(utc)) ? new Date(Date.parse(utc) + 9 * 3_600_000).toISOString().slice(0, 10) : "");
const describeTold = (r: DayToldRow): string => {
  if (r.what === "verdict") return `section ${[r.book, r.title].filter(Boolean).join(", ")}: ${r.state}`;
  if (r.what === "item") return `item ${[r.book, r.title, `#${r.n}`].filter(Boolean).join(", ")}: ${r.state}`;
  if (r.what === "homework") return `homework: ${oneLine(r.text)}`;
  if (r.what === "check") return `homework check: ${[r.state, r.text].filter(Boolean).join(" ")}`;
  if (r.what === "clinic") return `clinic ${[r.book, r.text, r.n > 0 ? String(r.n) : ""].filter(Boolean).join(", ")}: ${r.state}`;
  if (r.what === "daily_test") return `daily test ${[r.book, r.title, r.level].filter(Boolean).join(", ")}: ${[r.state, r.text].filter(Boolean).join(" ")}`;
  if (r.what === "step") return `step ${[r.book, r.title, r.text].filter(Boolean).join(", ")}: ${r.state}`;
  return `${r.what}: ${oneLine(r.text || r.title)} (${r.state})`;
};
/** Whether a row of `sql_day_told` already stands in a `lesson_record`'s text or codes. */
function inRecordText(record: Props, r: DayToldRow): boolean {
  const progress = plain(String(record["progress"] ?? "")), hw = plain(String(record["homework"] ?? "")), memo = plain(String(record["lesson_memo"] ?? ""));
  if (r.what === "homework") {
    const lines = r.text.split(/\r?\n/).map((l) => plain(l.replace(/^[-•]\s*/, ""))).filter(Boolean);
    return lines.length > 0 && lines.every((l) => hw.includes(l));
  }
  if (r.what === "check") {
    const code = HW_GRADE[r.text] ?? (/^[0-5]$/.test(r.text) ? r.text : undefined);
    return code !== undefined && String(record["previous_homework"] ?? "") === code;
  }
  if (r.what === "verdict") return r.title !== "" && DONE_VERDICTS.has(r.state) && progress.includes(plain(r.title));
  if (r.what === "step") {
    if (r.text === "blank_test" && r.state === "done") return r.title !== "" && progress.includes(plain(r.title)) && progress.includes(plain("개념백지테스트"));
    return r.title !== "" && `${progress}\n${memo}`.includes(plain(r.title));
  }
  if (r.what === "clinic") return progress.includes(plain(CLINIC_WORD[r.text] ?? "클리닉")) && (r.book === "" || progress.includes(plain(r.book)));
  if (r.what === "daily_test") return (progress.includes("dailytest") || progress.includes("데일리테스트")) && (r.title === "" || progress.includes(plain(r.title)));
  return false;
}
/** Matches `withUnit` in `contract/rules/record.ts:253`. */
const withUnit = (r: DayToldRow): string => (r.unit_title && !plain(r.title).includes(plain(r.unit_title)) ? [r.unit_title, r.title].filter(Boolean).join(" ") : r.title);
/** Every non-copied row of `sql_day_told` that `composeRecord` did not write into its `.notes`. */
function unsaidRows(rows: readonly DayToldRow[], composed: ComposedRecord, firstDay: boolean): DayToldRow[] {
  const lastHw = [...rows].reverse().find((r) => r.what === "homework");
  const lastCheck = [...rows].reverse().find((r) => r.what === "check");
  const doneLines = new Set(composed.done.map((d) => progressLine(d)));
  const scoreKeys = new Set(composed.scoreLines.flatMap((l) => l.tests));
  const sameLine = new Set(composed.evidence.filter((e) => e.state === "same_line").map((e) => e.key));
  const said = (r: DayToldRow): boolean => {
    if (r.what === "attendance" || sameLine.has(r.key)) return true;
    if (r.what === "verdict") return DONE_VERDICTS.has(r.state) && doneLines.has(progressLine({ is: "section", title: r.book, unit: withUnit(r) }));
    if (r.what === "homework") return r === lastHw && composed.homework !== undefined;
    if (r.what === "check") return r === lastCheck && !firstDay && composed.previousHomework !== undefined && isGradeText(r.text);
    if (r.what === "step") return r.text === "blank_test" && r.state === "done" && doneLines.has(progressLine({ is: "blank_test", title: r.book, unit: r.title }));
    if (r.what === "clinic") return r.state === "marked" && isClinicKind(r.text) && doneLines.has(progressLine({ is: "clinic", title: r.book, kind: r.text, items: r.n }));
    if (r.what === "daily_test") return r.state === "marked" && scoreKeys.has(r.key);
    return false;
  };
  return rows.filter((r) => !said(r));
}
/** All `(student, day)` pairs with a decision of his (never copied, never taken back), and the tap time of each row. */
function decisionIndex(t: Reader): { days: Map<string, { student: string; day: string }>; atByKey: Map<string, string> } {
  const decisions = new Map(t.all("lesson_decision").map((o) => [o.key, o.props]));
  const replaced = new Set([...decisions.values()].map((p) => keyOf(p["supersedes"])).filter(Boolean));
  const stands = (p: Props): boolean => !replaced.has(keyOf(p["decision"]));
  const his = (decKey: string): Props | undefined => {
    const d = decisions.get(decKey);
    return d && !isCopied(decKey) && !replaced.has(decKey) && d["kind"] !== "approve_text" ? d : undefined;
  };
  const days = new Map<string, { student: string; day: string }>(), atByKey = new Map<string, string>();
  const mark = (what: string, key: string, student: string, day: string, at: string): void => {
    if (!student || !day) return;
    days.set(`${student}|${day}`, { student, day });
    if (at) atByKey.set(`${what}|${key}`, at);
  };
  for (const s of t.all("section_state")) {
    const d = his(keyOf(s.props["decision"]));
    if (d) mark("verdict", s.key, keyOf(s.props["student"]), String(s.props["since_on"] ?? ""), String(d["tapped_at"] ?? ""));
  }
  for (const a of t.all("attempt_item")) {
    const d = his(keyOf(a.props["decision"]));
    if (d) mark("item", a.key, keyOf(a.props["student"]), seoulDay(String(d["tapped_at"] ?? "")), String(d["tapped_at"] ?? ""));
  }
  const checks = new Map(t.all("homework_check").map((o) => [o.key, o.props]));
  for (const h of t.all("homework").filter((o) => stands(o.props))) {
    const d = his(keyOf(h.props["decision"])), student = keyOf(h.props["student"]);
    if (d) mark("homework", h.key, student, String(h.props["given_on"] ?? ""), String(d["tapped_at"] ?? ""));
    const ckKey = keyOf(h.props["check"]), ck = checks.get(ckKey);
    if (ck && ck["state"] !== "given") mark("check", ckKey, student, seoulDay(String(ck["tapped_at"] ?? "")), String(ck["tapped_at"] ?? ""));
  }
  const allSteps = t.all("lesson_step"), takenBack = new Set(allSteps.map((s) => keyOf(s.props["takes_back"])).filter(Boolean));
  for (const s of allSteps.filter((o) => !o.props["takes_back"] && !takenBack.has(o.key))) {
    mark("step", s.key, keyOf(s.props["student"]), String(s.props["on_day"] ?? ""), String(s.props["tapped_at"] ?? ""));
  }
  const givenOn = new Map<string, string>();
  for (const e of t.all("effect").filter((o) => o.props["state"] === "confirmed")) {
    const day = String(e.props["day"] ?? ""), kind = e.props["kind"];
    const keys = kind === "print" || kind === "drive" ? ((e.props["papers"] as { native_key: string }[] | undefined) ?? []).map((x) => x.native_key)
      : kind === "exam_assign" && e.props["paper"] ? [keyOf(e.props["paper"])] : [];
    for (const k of keys) if (!givenOn.has(k) || day < givenOn.get(k)!) givenOn.set(k, day);
  }
  for (const p of t.all("paper").filter((o) => o.props["kind"] !== "exam" && o.props["state"] !== "waived" && stands(o.props))) {
    const given = p.props["state"] === "printed" || p.props["state"] === "marked" || Boolean(p.props["drive_file"]) || givenOn.has(p.key);
    const decKey = keyOf(p.props["decision"]), d = decKey ? his(decKey) : undefined;
    const hisOwn = Boolean(d || (!decKey && p.props["device"] && p.props["device"] !== "terminal"));
    if (given && hisOwn) mark(p.props["kind"] === "daily_test" ? "daily_test" : "clinic", p.key, keyOf(p.props["student"]), givenOn.get(p.key) ?? String(p.props["made_on"] ?? ""), d ? String(d["tapped_at"] ?? "") : String(p.props["tapped_at"] ?? ""));
  }
  for (const s of t.all("sitting").filter((o) => o.props["source"] === "paper" && o.props["device"] && o.props["device"] !== "terminal" && (o.props["kind"] === "daily_test" || o.props["kind"] === "clinic") && Boolean(o.props["taken_on"]))) {
    mark(String(s.props["kind"]), s.key, keyOf(s.props["student"]), String(s.props["taken_on"]), String(s.props["tapped_at"] ?? ""));
  }
  return { days, atByKey };
}
const hisDayTold = (t: Reader, student: string, day: string): DayToldRow[] =>
  (t.fn("sql_day_told", { student, day }) as RawDayTold[]).filter((r) => r.old !== "1" && r.copied === 0).map((r) => dayToldRow.parse(r));
/** An old word may be any text; a file name may not hold a slash. */
const safe = (word: string): string => word.replace(/[%/\0]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
/** Writes all but the old store, which the caller makes, for it needs the engine. */
export function writeFiles(t: Reader, dir: string, from = ""): Counts {
  mkdirSync(join(dir, "notes"), { recursive: true, mode: 0o700 });
  const words = wordsBack(t), put = (name: string, value: unknown): void => writeFileSync(join(dir, name), JSON.stringify(value, null, 1), { mode: 0o600 });
  const out: Counts = { records: 0, texts: 0, from_decisions: 0, later: 0, effects: 0, verdicts: 0 };
  const fromDay = seoulDay(from), records = new Map<string, Props>(), later: Later[] = [];
  const firstOn = new Map<string, string>();
  for (const e of t.all("enrollment")) {
    const st = keyOf(e.props["student"]), d = String(e.props["from_on"] ?? "");
    if (d && (!firstOn.has(st) || d < firstOn.get(st)!)) firstOn.set(st, d);
  }
  const { days, atByKey } = decisionIndex(t);
  for (const { props: r } of t.all("lesson_record")) {
    const student = keyOf(r["student"]), day = String(r["lesson_on"] ?? ""), word = words[student] ?? student;
    records.set(`${student}|${day}`, r);
    const writtenAt = String(r["written_at"] ?? "");
    if (days.has(`${student}|${day}`) && writtenAt) {
      for (const row of hisDayTold(t, student, day)) {
        const at = atByKey.get(`${row.what}|${row.key}`) ?? "";
        if (at && at > writtenAt && !inRecordText(r, row)) later.push({ word, day, what: describeTold(row) });
      }
    }
    if (r["state"] === "on_lms") continue;
    const { text, plain } = notesOf(r);
    writeFileSync(join(dir, "notes", `${safe(word)}-${day}.${plain ? "txt" : "notes"}`), text, { mode: 0o600 });
    out[plain ? "texts" : "records"]++;
  }
  for (const { student, day } of [...days.values()].sort((a, b) => a.student.localeCompare(b.student) || a.day.localeCompare(b.day))) {
    if (records.has(`${student}|${day}`) || (fromDay && day < fromDay)) continue;
    const dayTold = hisDayTold(t, student, day);
    if (dayTold.length === 0) continue;
    const tests = t.fn("sql_tests_of_day", { student, day }) as TestRow[], firstDay = firstOn.get(student) === day;
    // The one call to `composeRecord` in `copy/`; `proposal` is null so no `dailyTestAssessment` code is written.
    const composed = composeRecord({ student, lms: "", day, first_day: firstDay }, { record: null, decided: [], day_told: dayTold, tests, reminders: [], proposal: null });
    const unsaid = unsaidRows(dayTold, composed, firstDay), word = words[student] ?? student;
    const extra = unsaid.map((r) => { const what = describeTold(r); later.push({ word, day, what }); return `# ${what}`; });
    const notesText = extra.length ? `${composed.notes}${extra.join("\n")}\n` : composed.notes;
    writeFileSync(join(dir, "notes", `${safe(word)}-${day}.notes`), notesText, { mode: 0o600 });
    out.from_decisions++;
  }
  const effects = openEffects(t, words), verdicts = verdictsSince(t, words, from);
  put("later.json", later); put("effects.json", effects); put("verdicts.json", verdicts); put("open-work.json", openWork(t)); put("corrected.json", correctedCopies(t));
  return { ...out, later: later.length, effects: effects.length, verdicts: verdicts.length };
}
