/** The StudyReport made out of the saved record. It lies there for the parent; nobody is told by it. */
import { z } from "zod";
import { canonical } from "../../canonical.ts";
import { EFFECT_RULES } from "../../effect/rules.ts";
import { PUPILS, TODAY } from "../../invented/class.ts";
import { REPORT_WARNINGS, reportForm } from "../../invented/report.ts";
import { recordKey, storeRef } from "../../keys.ts";
import type { ViewBlock } from "../../messages/api.ts";
import { addDays } from "../../rules.ts";
import { job, type Fixture } from "../kind.ts";
import { ledgerSays } from "../carry-out.ts";
import { attempts, behind, dataOf, decidedBetween, decidedRows, decisionList, failed, filledWordFor, main, notTold, openThere, otherThanRecord, planned, pupilDay, recordsOf, refusedOf, REPORT_FIELDS, rowAnswer, rowOf, show, suggestedWordFor, text, toldRows, toWhom } from "../parts.ts";

export const TOTAL_GRADES = ["A+", "A", "B", "C"] as const;
export type TotalGrade = (typeof TOTAL_GRADES)[number];
const lastEffectRow = z.object({ key: z.string(), day: z.string(), recipient: z.string(), content: z.string(), settled_at: z.string() });
const savedRecordRow = z.object({ record: z.string(), key: z.string(), revision: z.string() });
const sittingBehindRow = z.object({ key: z.string(), revision: z.string(), label: z.string(), taken_on: z.string(), ungraded: z.number().int() });
const dayChangeRow = z.object({ what: z.string(), key: z.string(), state: z.string(), grade: z.string(), corrected: z.number(), at: z.string() });

export { suggestedWordFor };

function lastGradeOf(rows: readonly z.infer<typeof lastEffectRow>[]): { total: TotalGrade; day: string } | null {
  const row = rows[0];
  if (!row) return null;
  try {
    const parsed = z.looseObject({ total: z.enum(TOTAL_GRADES) }).safeParse(JSON.parse(row.content));
    return parsed.success ? { total: parsed.data.total, day: row.day } : null;
  } catch {
    return null;
  }
}

/**
 * What goes out is the whole form as a plan of edu-ops holds it, with the warnings he read. `words`: what he picked for a field that
 * edu-ops does not fill (`report_field_needs_teacher`), by the names of the form.
 */
const content = z.strictObject({ total: z.enum(TOTAL_GRADES), words: z.record(z.string(), z.string()).optional(), form: z.record(z.string(), z.string()), warnings: z.array(z.string()) });
type Content = z.infer<typeof content>;
const plan = z.looseObject({ form: z.record(z.string(), z.string()), warnings: z.array(z.string()) });
const facts = z.object({
  row: rowAnswer,
  plan: z.union([failed, plan]).nullable(),
  told: toldRows,
  decided: decidedRows,
  unmarked: z.number().int(),
  last: z.array(lastEffectRow).default([]),
  saved: z.array(savedRecordRow).optional(),
  sittings_info: z.array(sittingBehindRow).default([]),
  saved_records: z.array(z.object({ record: z.string(), key: z.string(), revision: z.string() })).default([]),
  record_stale: z.number().int().default(0),
  day_changes: z.array(dayChangeRow).default([]),
});
const edits = z.object({ total: content.shape.total.optional(), words: content.shape.words, not_told: notTold.optional(), sittings: z.array(z.string()).max(200).optional() });
type Input = z.infer<typeof pupilDay> & { sittings: string[] }; type Facts = z.infer<typeof facts>; type Edits = z.infer<typeof edits>;
const allSittings = (i: Pick<Input, "sittings">, e: Pick<Edits, "sittings">): string[] => [...new Set([...i.sittings, ...(e.sittings ?? [])])];
/** The fields of the form that he may have to fill: the others come out of the row. `clg_name_out` is the academy name, not a field of his. */
const HIS = ["homework_rate", "daily_test"] as const;

const wordsFile = (w: Record<string, string> | undefined): Record<string, string> => (w ? { "words.json": JSON.stringify(w) } : {});
const planCall = (lms: string, day: string, c: Pick<Content, "total" | "words">, dir: string) =>
  ({ op: "studyreport.plan" as const, input: { student: lms, day, total: c.total, ...(c.words ? { fields: `${dir}/words.json` } : {}), out: `${dir}/plan.json` } });

const saved = { progress: "Prime factors, step 2", attendance: "Y" };
const row = { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: Object.entries(saved).map(([field, value]) => ({ field, value })) }] };
const his = { homework_rate: "most" };
interface Beside { last: { total: TotalGrade; day: string } | null; unmarked: { key: string; text: string }[]; suggestions: { field: string; word: string }[]; reportMissingNumber: boolean; ambiguous: boolean; absent: boolean; outdated: string[]; day: string; recordValues: Partial<Record<string, string>> }
const base: Fixture<Input, Facts, Edits> = {
  input: { student: PUPILS.vega.key, lms: PUPILS.vega.lms, day: TODAY, sittings: [] }, facts: { row, plan: { form: reportForm(PUPILS.vega.lms, saved, "A"), warnings: REPORT_WARNINGS }, told: [], decided: [], unmarked: 0, last: [], sittings_info: [], saved_records: [], record_stale: 0, day_changes: [] }, edits: { total: "A", words: undefined },
  stops: [], effect: "study_report", world: { rows: { [`${PUPILS.vega.lms}|${TODAY}`]: saved } }, ends: "confirmed",
};

export default job<Input, Facts, Edits, Content>({
  id: "study_report", input: pupilDay.extend({ sittings: z.array(z.string()) }), facts, edits,
  reads: (i, dir, e) => [
    { name: "row", from: "op", call: { op: "dailyrecord.get", input: { student: i.lms, day: i.day } } },
    { name: "plan", from: "op", call: () => (e.total ? planCall(i.lms, i.day, { total: e.total, words: e.words }, dir) : null), files: e.total ? wordsFile(e.words) : {} },
    { name: "told", from: "store", fn: "sql_decisions_told", args: { records: [recordKey(i.student, i.day)] } },
    { name: "decided", from: "store", fn: "sql_decisions_of_day", args: { student: i.student, ...decidedBetween(i.day) } },
    { name: "unmarked", from: "store", fn: "sql_ungraded_sittings", args: { list: allSittings(i, e).map((k) => storeRef("sitting", k)) } },
    { name: "last", from: "store", fn: "sql_last_effect", args: { kind: "study_report", subject: i.student } },
    { name: "saved", from: "store", fn: "sql_records_saved", args: { records: [recordKey(i.student, i.day)] } },
    { name: "sittings_info", from: "store", fn: "sql_sittings_behind", args: (f) => ({ student: i.student, from_on: i.day, until_on: addDays(i.day, 1), ...decidedBetween(i.day), decisions: decidedRows.parse(f["decided"] ?? []).map((d) => d.key), records: [recordKey(i.student, i.day)] }) },
    { name: "saved_records", from: "store", fn: "sql_records_saved", args: { records: [recordKey(i.student, i.day)] } },
    { name: "record_stale", from: "store", fn: "sql_unproven_behind", args: (f) => ({ uses: ((f["saved_records"] ?? []) as { key: string; revision: string }[]).map((r) => ({ type: "effect", key: r.key, revision: r.revision })) }) },
    { name: "day_changes", from: "store", fn: "sql_day_changes", args: { student: i.student, day: i.day, since_at: "" } },
  ],
  derive: (i, f, e) => {
    const r = rowOf(f.row, i.day);
    const reportCreated = r.reportCreated;
    const reportMissingNumber = r.reportCreated && r.report === "";
    const no = f.plan ? refusedOf(f.plan) : null;
    const p = !f.plan || no ? null : plan.parse(f.plan);
    const rests = behind(f.decided, f.told, e.not_told ?? []);
    const unmarkedInfo = f.sittings_info.filter((s) => s.ungraded === 1);
    const unmarked = unmarkedInfo.map((s) => ({ key: s.key, text: s.taken_on ? `${s.label} (${s.taken_on})` : s.label }));
    if (f.unmarked > 0 && unmarked.length === 0) unmarked.push({ key: "", text: "" });
    // Two records of one day: neither may stand here as the one that the parent reads.
    const ambiguous = recordsOf(f.row, i.day).length > 1, absent = r.values.attendance === "N";
    const suggestions = HIS.flatMap((field) => {
      // Who was not there has no score, whatever the record still holds.
      const word = absent ? null : suggestedWordFor(field, r.values);
      return word ? [{ field, word }] : [];
    });
    const last = lastGradeOf(f.last);
    // What he took from the record goes out only while the record still says it.
    const outdated = HIS.filter((field) => e.words?.[field] !== undefined && otherThanRecord(field, e.words[field]!, r.values));
    const stops = [
      ...(ambiguous ? ["report_target_ambiguous"] : []),
      ...(r.base === "" ? ["record_not_on_lms"] : []),
      ...(reportCreated ? ["study_report_already_created"] : []),
      ...(f.unmarked || unmarkedInfo.length > 0 ? ["score_not_marked"] : []),
      ...(e.total === undefined ? ["total_missing"] : []),
      ...(outdated.length ? ["report_field_needs_teacher"] : []),
      ...(f.record_stale > 0 || f.day_changes.length > 0 ? ["decision_changed"] : []),
      ...rests.stops,
    ];
    return {
      subject: i.student, student: i.student, thing: "", day: i.day, recipient: "lms:report", base: r.base, decisions: rests.decisions, sittings: allSittings(i, e),
      content: { total: (e.total ?? "") as TotalGrade, ...(e.words ? { words: e.words } : {}), form: p?.form ?? {}, warnings: p?.warnings ?? [] },
      stops: no && !stops.includes(no) ? [...stops, no] : stops,
      beside: { last, unmarked, suggestions, reportMissingNumber, ambiguous, absent, outdated, day: i.day, recordValues: r.values },
    };
  },
  // Facts for him alone. Not on the pages he approves, not in the digest: the parent reads none of it.
  beside: (d) => {
    const { last, unmarked, suggestions, reportMissingNumber, ambiguous, absent, outdated, recordValues } = d.beside as Beside;
    return {
      last, unmarked, suggestions, reportMissingNumber, ambiguous, absent, outdated,
      needs: HIS.filter((x) => filledWordFor(x, recordValues) === null),
      fills: HIS.flatMap((field) => { const word = filledWordFor(field, recordValues); return word ? [{ field, word }] : []; }),
    };
  },
  effects: [{
    kind: "study_report", rule: EFFECT_RULES.study_report, content,
    files: (e) => wordsFile(e.content.words),
    prepare: (e) => [{ op: "dailyrecord.get", input: { student: e.lms, day: e.day } }, planCall(e.lms, e.day, e.content, e.dir)],
    // A record changed since he pressed gives another base, and the machine stops it (plan_differs).
    found: (answers, e) => {
      const p = plan.safeParse(answers[1]);
      if (!p.success) return { is: "stop", code: "read_failed" };
      return canonical([p.data.form, p.data.warnings]) === canonical([e.content.form, e.content.warnings]) ? planned(answers, rowOf(answers[0], e.day).base) : { is: "stop", code: "report_changed" };
    },
    act: (e, approve) => ({ op: "studyreport.save", input: { plan: `${e.dir}/plan.json`, approve } }),
    gave: (a) => ({ report: String(z.looseObject({ reportSeq: z.union([z.string(), z.number()]) }).safeParse(a).data?.reportSeq ?? "") }),
    look: (e) => [{ op: "studyreport.reconcile", input: { student: e.lms, day: e.day } }, { op: "dailyrecord.get", input: { student: e.lms, day: e.day } }],
    looked: (seen, e) => {
      const a = dataOf(seen, 0, attempts), live = dataOf(seen, 1, rowAnswer);
      if (!a || !live) return { is: "cannot_tell", why: "not_known_there" };
      const said = ledgerSays(a.attempts, e.approve, (report) => ({ report }));
      // A report that is there and not known as ours may hold another text than the one he approved. That none is there says nothing (R14).
      return rowOf(live, e.day).reportCreated && (said.is === "cannot_tell" || said.is === "not_there") ? { is: "cannot_tell", why: "study_report_already_created" } : said;
    },
    tell: (seen, happened, e) => openThere(seen, happened)?.map((x) => ({ op: "studyreport.abandon", input: { student: e.lms, day: e.day, ...x } })) ?? null,
  }],
  // The numbers by which the LMS knows teacher, pupil and record, the code of the total, and the name of the command of the form.
  unseen: ["form.reqCmd", "form.tutor_pri_no", "form.stu_pri_no", "form.report_seq", "form.record_seq", "form.cm_seq", "form.total_eval"],
  view: (d, size) => {
    const { form, words, warnings, total } = d.content, known = Object.keys(form).length > 0;
    const b = (d.beside ?? {}) as Partial<Beside>;
    const rec = b.recordValues ?? {};
    const parentBlocks: ViewBlock[] = [
      ...(total ? [text("total", total)] : []),
      ...(form["the_date"] !== undefined ? [text("day", form["the_date"])] : b.day ? [text("day", b.day)] : []),
      ...Object.entries(REPORT_FIELDS).filter(([n]) => n !== "total_eval" && (known || (HIS as readonly string[]).includes(n) || ["progress_class", "today_homework", "word_delivere"].includes(n))).flatMap(([n, word]): ViewBlock[] => {
        if (!known && (HIS as readonly string[]).includes(n)) return [{ is: "edit" as const, word, field: n, text: words?.[n] ?? "" }];
        if (!known) {
          const recField = n === "progress_class" ? "progress" : n === "today_homework" ? "homework" : "lessonMemo";
          return [text(word, rec[recField] ?? "")];
        }
        return words?.[n] !== undefined ? [{ is: "edit" as const, word, field: n, text: words?.[n] ?? "" }, ...(form[n] !== words?.[n] ? [text(word, form[n] ?? "")] : [])] : [text(word, form[n] ?? "")];
      }),
      // A word for a field that the form does not have goes out as well.
      ...Object.entries(words ?? {}).filter(([n]) => !(n in REPORT_FIELDS)).map(([n, t]) => text(n, t)),
      toWhom(d.recipient),
    ];
    // He approves these with the text: the warnings lie in the content, the decisions are named by the press.
    const teacherBlocks: ViewBlock[] = [
      ...(warnings.length ? [{ is: "list" as const, word: "warnings", lines: warnings.map((t) => ({ text: t, mark: "warn" as const })) }] : []),
      ...decisionList(d.decisions),
    ];
    return show(size, "study_report", [...parentBlocks, ...teacherBlocks], [main("send_report", "approve_text", d.stops)]);
  },
  press: (_i, d, f) => ({ do: "approve_text", kind: "study_report", subject: d.subject, student: d.student, day: d.day, recipient: d.recipient, content: d.content, base: d.base, decisions: d.decisions.filter((x) => x.told).map((x) => x.key), sittings: [...d.sittings], sees: (f.saved ?? []).map((x) => `effect:${x.key}`) }),
  fixtures: {
    ok: base,
    refused: { ...base, facts: { ...base.facts, row: { records: [{ lessonDate: TODAY, recordStatus: "no_record_on_date" }] }, plan: { refused: "no_record_on_date" }, unmarked: 1 }, stops: ["record_not_on_lms", "score_not_marked", "no_record_on_date"], ends: "refused" },
    drift: { ...base, ends: "refused" },
    unverified: { ...base, facts: { ...base.facts, plan: { form: reportForm(PUPILS.vega.lms, saved, "B", his), warnings: REPORT_WARNINGS } }, edits: { total: "B", words: his }, ends: "uncertain" },
  },
});
