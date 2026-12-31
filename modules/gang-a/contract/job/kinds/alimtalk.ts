/** The message that tells the parent of a report. One pupil a message; 60 seconds to take it back, then no way back. */
import { z } from "zod";
import { canonical } from "../../canonical.ts";
import { EFFECT_RULES } from "../../effect/rules.ts";
import { PUPILS, TODAY } from "../../invented/class.ts";
import { REPORT_NO, reportForm, reportPage, reportShows } from "../../invented/report.ts";
import { recordKey, storeRef } from "../../keys.ts";
import type { ViewBlock } from "../../messages/api.ts";
import type { Outcome } from "../../ops/table.ts";
import { addDays } from "../../rules.ts";
import { job, type Call, type Fixture } from "../kind.ts";
import { ledgerSays } from "../carry-out.ts";
import { attempts, behind, dataOf, decidedBetween, decidedRows, decisionList, digits, failed, filledWordFor, main, notTold, otherThanRecord, planned, pupilDay, recordsOf, refusedOf, REPORT_FIELDS, reportTexts, rowAnswer, rowOf, show, suggestedWordFor, text, toldRows, toWhom } from "../parts.ts";

/** The parent opens the report, so its texts are what he approves here; the message itself says only that there is one. */
const content = z.strictObject({ report: digits, mode: z.literal("immediate"), shows: z.record(z.string(), z.string()) });
type Content = z.infer<typeof content>;
const page = z.union([failed, z.looseObject({ text: z.string() })]).nullable();
const sittingBehindRow = z.object({ key: z.string(), revision: z.string(), label: z.string(), taken_on: z.string(), ungraded: z.number().int() });
const savedRecordRow = z.object({ record: z.string(), key: z.string(), revision: z.string() });
const dayChangeRow = z.object({ what: z.string(), key: z.string(), state: z.string(), grade: z.string(), corrected: z.number(), at: z.string() });
const lastSent = z.object({ day: z.string(), content: z.string(), settled_at: z.string() });
/** The message of this very report that our own store saw go out, or null. A report made anew has another number, and nobody was told of it. */
function sentOf(rows: readonly z.infer<typeof lastSent>[], day: string, report: string): { at: string } | null {
  const x = rows.find((r) => r.day === day);
  if (!x || report === "") return null;
  try { return z.looseObject({ report: z.string() }).safeParse(JSON.parse(x.content)).data?.report === report ? { at: x.settled_at } : null; } catch { return null; }
}
/** The fields of the report that the record gave, by their names there. */
const FROM_RECORD = { progress_class: "progress", today_homework: "homework", word_delivere: "lessonMemo" } as const;
const evenly = (s: string | undefined): string => (s ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();
/** Lines that the record has otherwise by now: it was corrected after the report, and the parent still reads the old one. */
function differing(shows: Record<string, string> | null, r: ReturnType<typeof rowOf>): { field: string; record: string }[] {
  if (!shows || r.is !== "row") return [];
  return [
    ...Object.entries(FROM_RECORD).filter(([n, from]) => evenly(shows[n]) !== evenly(r.values[from])).map(([field, from]) => ({ field, record: evenly(r.values[from]) })),
    ...(["homework_rate", "daily_test"] as const).filter((n) => otherThanRecord(n, evenly(shows[n]), r.values)).map((field) => ({ field, record: suggestedWordFor(field, r.values) ?? filledWordFor(field, r.values) ?? "" })),
  ];
}
interface Beside { unmarked: { key: string; text: string }[]; reportMissingNumber: boolean; alreadySent: boolean; sent: { at: string } | null; reportNotCreated: boolean; ambiguous: boolean; absent: boolean; differs: { field: string; record: string }[] }
/** `plan`: a reading that says whether a message of this very report went out already, on whatever day. */
const facts = z.object({
  row: rowAnswer,
  page,
  plan: z.union([failed, z.looseObject({ planSha256: z.string() })]),
  told: toldRows,
  decided: decidedRows,
  unmarked: z.number().int().default(0),
  sittings_info: z.array(sittingBehindRow).default([]),
  saved: z.array(savedRecordRow).optional(),
  record_stale: z.number().int().default(0),
  day_changes: z.array(dayChangeRow).default([]),
  last: z.array(lastSent).default([]),
});
const edits = z.object({ not_told: notTold.optional(), sittings: z.array(z.string()).max(200).optional() });
type Input = z.infer<typeof pupilDay> & { sittings: string[] }; type Facts = z.infer<typeof facts>; type Edits = z.infer<typeof edits>;
const allSittings = (i: Pick<Input, "sittings">, e: Pick<Edits, "sittings">): string[] => [...new Set([...i.sittings, ...(e.sittings ?? [])])];

const view = (row: unknown, lms: string, day: string, dir: string): Call | null => {
  const r = rowOf(row, day);
  return r.report ? { op: "studyreport.view", input: { student: lms, day, report: r.report, ...r.ids, out: `${dir}/report.html` }, gives: "text" } : null;
};
const plan = (lms: string, day: string, out: string): Call => ({ op: "alimtalk.plan", input: { student: lms, day, out } });
const textOf = (p: unknown): Record<string, string> | null => { const t = z.looseObject({ text: z.string() }).safeParse(p); return t.success ? reportTexts(t.data.text) : null; };
/**
 * His word for messages (R38): "not there" closes every uncertain attempt of the same pupil and day, whoever made it, also when `approve`
 * is empty. Null when the answer cannot be read, an uncertain attempt of that day names no pupils, or one of this pupil is open and has no
 * digest, names another pupil too, or he says that it happened. Empty only when none of this pupil is open.
 */
function openForPupil(seen: readonly Outcome[], happened: boolean, lms: string, day: string): { attempt: string; approve: string }[] | null {
  const a = dataOf(seen, 0, attempts);
  if (!a) return null;
  const open = a.attempts.filter((x) => x.state === "uncertain" && (x.day === undefined || x.day === null || x.day === day));
  if (open.some((x) => !x.studentKeys?.length || x.studentKeys.some((k) => k === ""))) return null;
  const mine = open.filter((x) => x.studentKeys!.includes(lms));
  if (mine.length === 0) return [];
  // His word is about one pupil: an attempt that names another too is never closed on it.
  if (happened || mine.some((x) => !x.abandonSha256 || new Set(x.studentKeys).size > 1)) return null;
  return mine.map((x) => ({ attempt: x.attemptId, approve: x.abandonSha256! }));
}

const saved = { progress: "Prime factors, step 2", attendance: "Y" }, form = reportForm(PUPILS.vega.lms, saved, "A");
const row = (reportSeq: string | null) => ({ records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: reportSeq ? "created" : "not_created", reportSeq, fields: Object.entries(saved).map(([field, value]) => ({ field, value })) }] });
const k = `${PUPILS.vega.lms}|${TODAY}`;
const base: Fixture<Input, Facts, Edits> = {
  input: { student: PUPILS.vega.key, lms: PUPILS.vega.lms, day: TODAY, sittings: [] }, facts: { row: row(REPORT_NO), page: { text: reportPage(form) }, plan: { planSha256: "a".repeat(64) }, told: [], decided: [], unmarked: 0, sittings_info: [], record_stale: 0, day_changes: [], last: [] }, edits: {}, stops: [], effect: "alimtalk", world: { rows: { [k]: saved }, reports: { [k]: form } }, ends: "confirmed",
};

export default job<Input, Facts, Edits, Content>({
  id: "alimtalk", input: pupilDay.extend({ sittings: z.array(z.string()).default([]) }), facts, edits,
  reads: (i, dir, e) => [
    { name: "row", from: "op", call: { op: "dailyrecord.get", input: { student: i.lms, day: i.day } } },
    { name: "page", from: "op", call: (f) => view(f["row"], i.lms, i.day, dir) },
    { name: "plan", from: "op", call: plan(i.lms, i.day, `${dir}/plan.json`) },
    { name: "told", from: "store", fn: "sql_decisions_told", args: { records: [recordKey(i.student, i.day)] } },
    { name: "decided", from: "store", fn: "sql_decisions_of_day", args: { student: i.student, ...decidedBetween(i.day) } },
    { name: "unmarked", from: "store", fn: "sql_ungraded_sittings", args: { list: allSittings(i, e).map((x) => storeRef("sitting", x)) } },
    // Asked again when his press arrives, so a second press on an old page finds the first one.
    { name: "last", from: "store", fn: "sql_last_effect", args: { kind: "alimtalk", subject: i.student } },
    { name: "saved", from: "store", fn: "sql_records_saved", args: { records: [recordKey(i.student, i.day)] } },
    { name: "record_stale", from: "store", fn: "sql_unproven_behind", args: (f) => ({ uses: ((f["saved"] ?? []) as { key: string; revision: string }[]).map((r) => ({ type: "effect", key: r.key, revision: r.revision })) }) },
    { name: "day_changes", from: "store", fn: "sql_day_changes", args: { student: i.student, day: i.day, since_at: "" } },
    { name: "sittings_info", from: "store", fn: "sql_sittings_behind", args: (f) => ({ student: i.student, from_on: i.day, until_on: addDays(i.day, 1), ...decidedBetween(i.day), decisions: decidedRows.parse(f["decided"] ?? []).map((d) => d.key), records: [recordKey(i.student, i.day)] }) },
  ],
  derive: (i, f, e) => {
    const r = rowOf(f.row, i.day);
    const reportCreated = r.reportCreated;
    const reportMissingNumber = r.reportCreated && r.report === "";
    const shows = textOf(f.page);
    const no = refusedOf(f.plan);
    const rests = behind(f.decided, f.told, e.not_told ?? []);
    const unmarkedInfo = f.sittings_info.filter((s) => s.ungraded === 1);
    const unmarked = unmarkedInfo.map((s) => ({ key: s.key, text: s.taken_on ? `${s.label} (${s.taken_on})` : s.label }));
    if (f.unmarked > 0 && unmarked.length === 0) unmarked.push({ key: "", text: "" });
    const rows = recordsOf(f.row, i.day), ambiguous = new Set(rows.map((x) => `${x.reportState ?? ""}|${x.reportSeq ?? ""}`)).size > 1;
    const sent = ambiguous ? null : sentOf(f.last, i.day, r.report);
    const stops = [
      // Sent is the end: nothing that is missing behind it matters any more.
      ...(sent || no === "alimtalk_already_sent" ? ["alimtalk_already_sent"] : []),
      ...(ambiguous ? ["report_target_ambiguous"] : []),
      ...(reportCreated ? [] : ["study_report_not_created"]),
      ...(reportMissingNumber ? ["read_failed"] : []),
      ...(r.report && !shows ? ["read_failed"] : []),
      ...(f.unmarked || unmarkedInfo.length > 0 ? ["score_not_marked"] : []),
      ...(f.record_stale > 0 || f.day_changes.length > 0 ? ["decision_changed"] : []),
      ...rests.stops,
    ];
    const allStops = no && !stops.includes(no) ? [...stops, no] : stops;
    return {
      subject: i.student, student: i.student, thing: "", day: i.day, recipient: "lms:parent-of-report", content: { report: r.report || "0", mode: "immediate", shows: shows ?? {} }, base: r.base, decisions: rests.decisions, sittings: allSittings(i, e),
      stops: allStops,
      beside: { unmarked, reportMissingNumber, alreadySent: sent !== null || no === "alimtalk_already_sent", sent, reportNotCreated: !reportCreated && !ambiguous, ambiguous, absent: r.values.attendance === "N", differs: ambiguous ? [] : differing(shows, r) } satisfies Beside,
    };
  },
  // Facts for him alone: not on the pages he approves, not in the digest.
  beside: (d) => ({ ...(d.beside as Beside) }),
  effects: [{
    kind: "alimtalk", rule: EFFECT_RULES.alimtalk, content,
    prepare: (e) => [{ op: "dailyrecord.get", input: { student: e.lms, day: e.day } }, (a) => view(a[0], e.lms, e.day, e.dir), plan(e.lms, e.day, `${e.dir}/plan.json`)],
    found: (answers, e) => {
      const r = rowOf(answers[0], e.day), shows = textOf(answers[1]);
      if (r.report !== e.content.report) return { is: "stop", code: "report_target_drift" };
      return shows && canonical(shows) === canonical(e.content.shows) ? planned(answers, r.base) : { is: "stop", code: "report_changed" };
    },
    act: (e, approve) => ({ op: "alimtalk.send", input: { plan: `${e.dir}/plan.json`, approve } }),
    gave: (a, e) => ({ report: e.content.report, messages: (z.looseObject({ dispatch: z.looseObject({ sentAlimKeys: z.array(z.union([z.string(), z.number()])) }) }).safeParse(a).data?.dispatch.sentAlimKeys ?? []).map(String) }),
    // The ledger of sends answers for all messages of the day at once, each by its own plan. Neither the page of the report nor the list of
    // messages can say that nothing went out (R14).
    look: (e) => [{ op: "alimtalk.reconcile", input: { day: e.day } }],
    looked: (seen, e) => {
      const a = dataOf(seen, 0, attempts);
      return a ? ledgerSays(a.attempts, e.approve, (key) => ({ report: e.content.report, messages: [key] })) : { is: "cannot_tell", why: "not_known_there" };
    },
    // Every uncertain attempt of the same pupil and day, whoever made it; never one of another pupil (R38).
    tell: (seen, happened, e) => openForPupil(seen, happened, e.lms, e.day)?.map((x) => ({ op: "alimtalk.abandon", input: { day: e.day, ...x } })) ?? null,
  }],
  unseen: ["mode"],
  view: (d, size) => {
    const parentBlocks: ViewBlock[] = [
      toWhom(d.recipient),
      ...(d.content.report && d.content.report !== "0" ? [text("report", d.content.report)] : []),
      ...Object.entries(d.content.shows).map(([n, t]) => text(REPORT_FIELDS[n as keyof typeof REPORT_FIELDS] ?? n, t)),
    ];
    const teacherBlocks: ViewBlock[] = [
      ...decisionList(d.decisions),
    ];
    return show(size, "alimtalk", [...parentBlocks, ...teacherBlocks], [main("send_message", "approve_text", d.stops)]);
  },
  press: (_i, d, f) => ({ do: "approve_text", kind: "alimtalk", subject: d.subject, student: d.student, day: d.day, recipient: d.recipient, content: d.content, base: d.base, decisions: d.decisions.filter((x) => x.told).map((x) => x.key), sittings: [...d.sittings], sees: (f.saved ?? []).map((x) => `effect:${x.key}`) }),
  fixtures: {
    ok: base,
    refused: { ...base, facts: { ...base.facts, row: row(null), page: null, plan: { refused: "study_report_not_created" } }, stops: ["study_report_not_created"], ends: "refused" },
    drift: { ...base, ends: "refused" },
    unverified: { ...base, ends: "uncertain" },
  },
});
