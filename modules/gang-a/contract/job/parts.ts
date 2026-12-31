/** Small things several jobs need. No job is named here. */
import { z } from "zod";
import { canonical } from "../canonical.ts";
import { BLOCKS_A_PAGE, type View, type ViewBlock } from "../messages/api.ts";
import type { Outcome } from "../ops/table.ts";
import { addDays } from "../rules.ts";
import type { Behind, Found } from "./kind.ts";

export const digits = z.string().regex(/^[0-9]{1,32}$/);
const DECIMAL_CENTS_RE = /^([0-9]+)(?:\.([0-9]{1,2}))?$/;
/** Parses a non-negative decimal (at most 2 decimal places) into integer cents (hundredths); null if invalid. */
export function parseCents(raw: string | number): number | null {
  const s = typeof raw === "number" ? (Number.isFinite(raw) ? String(raw) : "") : raw.trim();
  const m = DECIMAL_CENTS_RE.exec(s);
  if (!m) return null;
  const whole = Number(m[1]), frac = (m[2] ?? "").padEnd(2, "0");
  const cents = whole * 100 + Number(frac);
  return Number.isSafeInteger(cents) ? cents : null;
}
/** Sums decimals strictly in integer cents (hundredths); null if any entry is invalid. */
export function sumCents(values: readonly (string | number)[]): number | null {
  let total = 0;
  for (const v of values) {
    const c = parseCents(v);
    if (c === null) return null;
    total += c;
  }
  return total;
}
/** Formats integer cents (hundredths) as a clean decimal string (10000 -> "100", 417 -> "4.17"). */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(cents)), whole = Math.floor(abs / 100), rem = abs % 100;
  if (rem === 0) return `${sign}${whole}`;
  return `${sign}${whole}.${String(rem).padStart(2, "0").replace(/0$/, "")}`;
}
/** Distributes 100.00 points (10000 cents) evenly across `total` items; earlier items receive +1 cent. */
export function evenPointsCents(total: number, index: number): number {
  if (total <= 0 || index < 0 || index >= total) return 0;
  const base = Math.floor(10000 / total), rem = 10000 - base * total;
  return base + (index < rem ? 1 : 0);
}
export const sha = z.string().regex(/^[0-9a-f]{64}$/);
/** An object of the store as a fact, or null when it is not there. */
export const objectOf = <T extends z.ZodRawShape>(shape: T) => z.object({ key: z.string(), revision: z.string(), props: z.looseObject(shape) }).nullable();
/** What the page hands to every job about a pupil and a day. */
export const pupilDay = z.object({ student: z.string().min(1), lms: digits, day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export const RECORD_FIELDS = ["progress", "homework", "lessonMemo", "attendance", "dailyTestAssessment", "previousHomeworkAssessment"] as const;
export type RecordField = (typeof RECORD_FIELDS)[number];
/** The live row of one day, as `dailyrecord.get` answers it. */
export const rowAnswer = z.looseObject({ records: z.array(z.looseObject({
  lessonDate: z.string(), recordStatus: z.string(), reportState: z.string().optional(), reportSeq: z.union([z.string(), z.number()]).nullish(),
  teacherKey: z.string().nullish(), recordKey: z.string().nullish(), membershipKey: z.string().nullish(),
  fields: z.array(z.looseObject({ field: z.string(), value: z.string().nullish().transform((v) => v ?? null) })).optional(),
})) });
/** `ids`: the numbers that open the window of the report. `reportCreated`: true whenever the server says `created`, even without `reportSeq`. */
export interface Row { is: "row" | "no_row" | "forbidden"; values: Partial<Record<RecordField, string>>; base: string; report: string; reportCreated: boolean; ids: { teacher: string; record: string; membership: string } }
/** A new row is not without values: the LMS shows a space for the attendance and -1 for both codes. All of that is "nothing yet". */
const nothing = (v: string | null): boolean => v === null || v.trim() === "" || v === "-1";
export function rowOf(answer: unknown, day: string): Row {
  const r = rowAnswer.parse(answer).records.find((x) => x.lessonDate === day), ids = { teacher: r?.teacherKey ?? "", record: r?.recordKey ?? "", membership: r?.membershipKey ?? "" };
  if (!r || r.recordStatus === "no_record_on_date") return { is: "no_row", values: {}, base: "", report: "", reportCreated: false, ids };
  if (r.recordStatus !== "observed") return { is: "forbidden", values: {}, base: "", report: "", reportCreated: false, ids };
  const values = Object.fromEntries((r.fields ?? []).filter((f) => !nothing(f.value)).map((f) => [f.field, f.value])) as Row["values"];
  const reportCreated = r.reportState === "created";
  const report = reportCreated && r.reportSeq !== null && r.reportSeq !== undefined ? String(r.reportSeq) : "";
  return { is: "row", values, base: Object.keys(values).length ? canonical(values) : "", report, reportCreated, ids };
}

/** The records that the LMS shows for this day. A pupil can have two of them, and which is meant nobody can tell from here. */
export const recordsOf = (answer: unknown, day: string): { reportState?: string | undefined; reportSeq?: string | number | null | undefined }[] => rowAnswer.parse(answer).records.filter((x) => x.lessonDate === day && x.recordStatus === "observed");

const HOMEWORK_WORD: Readonly<Record<string, string>> = { "0": "미숙제", "1": "C", "2": "B", "3": "B+", "4": "A", "5": "A+" };
export type WordField = "homework_rate" | "daily_test";
const codeOf = (field: WordField, values: Row["values"]): string => (values[field === "daily_test" ? "dailyTestAssessment" : "previousHomeworkAssessment"] ?? "").trim();
/** What fits the record code for a field edu-ops asks the teacher to fill (R46). `0` on daily test means no test. */
export function suggestedWordFor(field: WordField, values: Row["values"]): string | null {
  const code = codeOf(field, values);
  if (field === "daily_test") return /^(?:[1-9]|10)$/.test(code) ? `${Number(code) * 10}점` : null;
  return Object.hasOwn(HOMEWORK_WORD, code) ? HOMEWORK_WORD[code]! : null;
}
/** What edu-ops writes there by itself, without asking him (edu-ops/src/studyreport.ts, `OBSERVED_...`). */
export const filledWordFor = (field: WordField, values: Row["values"]): string | null => (codeOf(field, values) === (field === "daily_test" ? "0" : "4") ? (field === "daily_test" ? "미실시" : "A") : null);
/** A score or grade as the record writes them, and another one than the record has. Words of his own say nothing against it. */
export function otherThanRecord(field: WordField, word: string, values: Row["values"]): boolean {
  const says = suggestedWordFor(field, values) ?? filledWordFor(field, values);
  return says !== null && word !== says && (field === "daily_test" ? /^(?:[1-9]|10)0점$/.test(word) : Object.values(HOMEWORK_WORD).includes(word));
}

/** A reading of edu-ops that answered with a no, as a fact (kind.ts, `Read`). */
export const failed = z.strictObject({ refused: z.string() });
export const refusedOf = (fact: unknown): string | null => { const f = failed.safeParse(fact); return f.success ? f.data.refused : null; };
/** The data of the n-th answer of a look, when it was a good one and has this form. */
export function dataOf<T extends z.ZodType>(seen: readonly Outcome[], n: number, form: T): z.infer<T> | null {
  const o = seen[n];
  return o?.is === "ok" ? form.safeParse(o.data).data ?? null : null;
}

/** The ledger of sends as every `reconcile` of edu-ops lists it; `ledgerSays` (carry-out.ts) reads it. */
export const attempts = z.looseObject({ attempts: z.array(z.looseObject({ attemptId: z.string(), kind: z.string().optional(), state: z.string(), reason: z.string().optional(), serverKey: z.string().nullish(), planSha256: z.string().nullish(), day: z.string().nullish(), studentKeys: z.array(z.string()).optional(), abandonSha256: z.string().optional() })) });

/**
 * His word for the ledger of sends (R38), for a list that holds attempts of this very thing alone. Null while it cannot hear him: the
 * answer cannot be read, or one it holds open has no digest (a list that was cut, a send of a moment ago), or he says that it happened
 * and the ledger still holds it open. Empty only when nothing is open.
 */
export function openThere(seen: readonly Outcome[], happened: boolean): { attempt: string; approve: string }[] | null {
  const a = dataOf(seen, 0, attempts);
  if (!a) return null;
  const open = a.attempts.filter((x) => x.state === "uncertain");
  if (open.length === 0) return [];
  return happened || open.some((x) => !x.abandonSha256) ? null : open.map((x) => ({ attempt: x.attemptId, approve: x.abandonSha256! }));
}

/** What `sql_decisions_of_day` and `sql_decisions_told` give. */
export const decidedRows = z.array(z.object({ key: z.string(), kind: z.string(), choice: z.string(), proven: z.number(), object: z.string(), label: z.string() }));
export const toldRows = z.array(z.object({ record: z.string(), key: z.string(), live: z.number(), kind: z.string().optional(), choice: z.string().optional() }));
export const notTold = z.array(z.string()).max(200);
/** From midnight of the lesson day in Seoul to the end of the next day: what he decided at home the morning after belongs to the lesson too. */
export const decidedBetween = (day: string): { from_at: string; until_at: string } => ({ from_at: `${addDays(day, -1)}T15:00:00Z`, until_at: `${addDays(day, 1)}T15:00:00Z` });
/**
 * The decisions behind a text. A guess may not be told: either he takes it out of the text and says so (`not_told`), or the button
 * stays off. A corrected decision in a text that is told again stops it too: the text that stands there is no longer true.
 */
export function behind(own: z.infer<typeof decidedRows>, again: z.infer<typeof toldRows>, left: readonly string[]): { decisions: Behind[]; stops: string[] } {
  const decisions: Behind[] = [
    // A guess stands there with its key also before he has left it out: that is where he does it.
    ...own.map((d) => ({ key: d.key, kind: d.kind, choice: d.choice, told: d.proven === 1 })),
    ...[...new Map(again.map((d) => [d.key, d])).values()].filter((x) => !own.some((d) => d.key === x.key)).map((x) => ({ key: x.key, kind: x.kind ?? "", choice: x.choice ?? "", told: true })),
  ];
  return { decisions, stops: [...(own.some((d) => d.proven !== 1 && !left.includes(d.key)) ? ["text_not_proven"] : []), ...(again.some((d) => d.live !== 1) ? ["decision_changed"] : [])] };
}
export const decisionList = (d: readonly Behind[]): Block[] => (d.length ? [{ is: "list", word: "decisions", lines: d.map((x) => ({ text: "", kind: x.kind, choice: x.choice, key: x.key, ...(x.told ? {} : { mark: "warn" as const }) })) }] : []);

/** The texts of a StudyReport as they stand in `#dailyForm`, by their names there, and the word for each. */
export const REPORT_FIELDS = { progress_class: "progress", homework_rate: "homework_rate", daily_test: "daily_test", today_homework: "homework", word_delivere: "lessonMemo", total_eval: "total", clg_name_out: "academy" } as const;
const plain = (s: string): string => s.replace(/&#(x?)([0-9a-f]+);/gi, (_, x: string, n: string) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\r\n?/g, "\n");
/** Read out of the page of `studyreport.view`; null when a field is missing, because then nobody has seen the whole report. */
export function reportTexts(html: string): Record<string, string> | null {
  const at = html.search(/<form\b[^>]*\bid=["']?dailyForm\b/i), form = at < 0 ? "" : html.slice(at, html.indexOf("</form>", at) < 0 ? undefined : html.indexOf("</form>", at));
  const named = (n: string): RegExp => new RegExp(`\\bname=["']?${n}["'\\s>/]`, "i"), value = (tag: string): string => { const m = /\bvalue=(?:"([^"]*)"|'([^']*)'|([^\s>]*))/i.exec(tag); return m ? m[1] ?? m[2] ?? m[3] ?? "" : ""; };
  const one = (n: string): string | null => {
    for (const m of form.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)) if (named(n).test(`${m[1]} `)) return plain(m[2]!.replace(/^\r?\n/, ""));
    for (const m of form.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) if (named(n).test(`${m[1]} `)) { const o = /<option\b[^>]*\bselected\b[^>]*>([^<]*)/i.exec(m[2]!); return o ? plain(o[1]!.trim()) : null; }
    const inputs = [...form.matchAll(/<input\b[^>]*>/gi)].map((m) => m[0]).filter((t) => named(n).test(t)), radio = inputs.filter((t) => /\btype=["']?radio/i.test(t));
    const chosen = radio.length ? radio.find((t) => /\bchecked\b/i.test(t)) : inputs[0];
    return chosen === undefined ? null : plain(value(chosen));
  };
  const all = Object.keys(REPORT_FIELDS).map((n) => [n, one(n)] as const);
  return all.some(([, v]) => v === null) ? null : Object.fromEntries(all) as Record<string, string>;
}

/** The digest of the plan in the last answer; every gate of edu-ops gives it under this name. */
export function planned(answers: readonly unknown[], base = ""): Found {
  const last = z.looseObject({ planSha256: sha }).safeParse(answers.at(-1));
  return last.success ? { is: "ready", base, approve: last.data.planSha256 } : { is: "stop", code: "plan_without_digest" };
}

type Block = ViewBlock;
/** Blocks and presses for both sizes: what does not fit on one page goes on the next, and nothing is ever left out (R49). The phone never has a press the PC does not have. */
export function show(size: "pc" | "phone", title: string, blocks: Block[], presses: View["presses"]): View {
  const n = BLOCKS_A_PAGE[size], pages = Array.from({ length: Math.max(1, Math.ceil(blocks.length / n)) }, (_, i) => ({ blocks: blocks.slice(i * n, (i + 1) * n) }));
  return { title, pages, presses };
}
const TO: Readonly<Record<string, string>> = {
  "lms:record": "to_record", "lms:report": "to_report", "lms:parent-of-report": "to_the_parent", "lms:clinic": "to_clinic", "lms:exam": "to_exam", "lms:assign": "to_assign", "lms:weekly": "to_weekly", "drive:reports": "to_drive_reports", "drive:papers": "to_drive_papers",
};
/** To whom or where it goes, in words; it stands inside the digest, so it stands on the view. */
export function toWhom(recipient: string): Block {
  const word = Object.hasOwn(TO, recipient) ? TO[recipient]! : null;
  return word ? text(word, "") : recipient.startsWith("printer:") ? text("printer", recipient.slice("printer:".length)) : text("other", recipient);
}
/** Several short values in one line; "-" where nothing is set, so that he sees that it is empty. */
export const inLine = (...values: (string | number | undefined)[]): string => values.map((v) => (v === undefined || v === "" ? "-" : String(v))).join(" / ");
/** The main button, switched off by the first stop. */
export const main = (word: string, does: string, stops: readonly string[]): View["presses"][number] => ({ word, does, ...(stops[0] ? { off: stops[0] } : {}) });
export const text = (word: string, t: string): Block => ({ is: "text", word, text: t });
/** `rests`: what his side stands on. */
export const compare = (word: string, his: string, there: string, rests: readonly string[] = []): Block => ({ is: "compare", word, his, there, ...(rests.length ? { lines: rests.map((t) => ({ text: t })) } : {}) });
