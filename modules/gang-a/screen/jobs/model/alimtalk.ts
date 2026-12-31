/** Model for `alimtalk` (R46 to R49). Holds every state, line, key, and action; drawing decides nothing. */
import { REPORT_FIELDS } from "../../../contract/job/parts.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { lineText } from "../../frame.ts";
import { OpenJob } from "../../job.ts";
import { dayText, lastOf, leftOut, nsOf, readable, whoOf, type Door, type Readable } from "../../views/parent-page.ts";

export interface ParentMessageField { key: string; label: string; value: string; differs: boolean }
export interface AlimtalkModel {
  is: Readable["is"]; blocks: Readable["blocks"]; loaded: boolean; late: boolean; onPhone: boolean; phoneNotice: string | null;
  /** Something went out already. `sentHere`: our own store saw it go, at `sentAt`; without it only the LMS says that some message is there. */
  alreadySent: boolean; sentHere: boolean; sentAt: string;
  reportNotCreated: boolean; reportMissingNumber: boolean; ambiguous: boolean; scoreNotMarked: boolean; uncertain: boolean; absent: boolean; countdownS: number;
  /** Why there is no page to show, as a code; "" while there is one. */
  noPage: string;
  /** To whom it goes, in the two sentences of R46. */
  parentNotice: string;
  /** `recipientDataN`: the block that says to whom it goes; the lintel of the door bears it, so it counts as seen only when that was in sight. */
  parent: { recipientDataN: number; reportNumber: string; day: string; academy: string; total: string; fields: ParentMessageField[] };
  /** The page of the report that he has just sent, until the LMS shows its own: only its words, never called read back. */
  before: ParentMessageField[]; beforeTotal: string;
  door: Door;
  teacher: { unmarkedTests: { key: string; text: string }[]; differs: string[]; decisions: { text: string; warn: boolean }[]; alreadySentText: string | null; uncertainNote: string | null };
  openReport: () => void;
}
interface Beside { unmarked?: { key: string; text: string }[]; reportMissingNumber?: boolean; alreadySent?: boolean; sent?: { at: string } | null; reportNotCreated?: boolean; ambiguous?: boolean; absent?: boolean; differs?: { field: string; record: string }[] }
const SHOWN = ["homework_rate", "daily_test", "progress", "homework", "lessonMemo"] as const;

export function model(job: OpenJob): AlimtalkModel {
  const { desk } = job, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), lang = desk.settings.language, pupil = whoOf(job);
  const read = readable(job), b = read.beside as Beside, late = read.is === "late", loaded = read.is === "read" || late, l = job.line, state = l?.state ?? "";
  const codes = [...(job.shown?.view.presses.map((p) => p.off ?? "") ?? []), job.answer?.code ?? "", state === "refused" ? l!.code : ""], is = (code: string): boolean => codes.includes(code);
  const textOf = (word: string, from = read.blocks): string => { const x = from.findLast((x) => x.b.is === "text" && x.b.word === word)?.b; return x?.is === "text" ? x.text : ""; };
  const decisions = read.blocks.find((x) => x.b.is === "list" && x.b.word === "decisions")?.b;

  const reportMissingNumber = b.reportMissingNumber === true, ambiguous = b.ambiguous === true || is("report_target_ambiguous"), reportNotCreated = !reportMissingNumber && !ambiguous && (b.reportNotCreated === true || is("study_report_not_created"));
  const sentHere = state === "confirmed" || Boolean(b.sent), alreadySent = sentHere || b.alreadySent === true || is("alimtalk_already_sent"), at = state === "confirmed" ? desk.toldAt(l!.effect) : b.sent?.at ? desk.clockAt(b.sent.at) : "";
  const unmarkedTests = (b.unmarked ?? []).map((u) => ({ key: u.key, text: u.text || w("alimtalk.unmarked_unknown") })), scoreNotMarked = is("score_not_marked") || unmarkedTests.length > 0;
  const uncertain = state === "uncertain", left = l && state === "queued" ? desk.cancelLeft(l) : 0, whole = EFFECT_RULES.alimtalk.cancelSeconds;
  const wordOf = (field: string): string => REPORT_FIELDS[field as keyof typeof REPORT_FIELDS] ?? field, differs = b.differs ?? [], other = new Set(differs.map((d) => wordOf(d.field)));

  const report = desk.jobs.get(OpenJob.idOf("study_report", job.subject, { student: job.subject, day: job.day })), was = report?.line?.state === "confirmed" && read.is === "first" ? lastOf(report) : [];
  const fieldsOf = (from: typeof read.blocks, theirs: boolean): ParentMessageField[] => SHOWN.filter((k) => from.some((x) => x.b.is === "text" && x.b.word === k)).map((key) => ({ key, label: w(key), value: textOf(key, from), differs: theirs && other.has(key) }));
  const door = (): Door => {
    const lintel = pupil ? w("study_report.door_of", { pupil }) : w("study_report.door"), ns = nsOf(read.blocks, "to_the_parent"), d = (shut: number, says: string, more: Partial<Door> = {}): Door => ({ shut, says: w(says), lintel, ns, ...more });
    if (sentHere) return d(1, "alimtalk.door_gone", { mark: "tick", ...(at ? { big: at } : {}) });
    if (uncertain) return d(1, "alimtalk.door_unsure", { mark: "ask" });
    if (state === "sending") return d(1, "alimtalk.door_late");
    if (left > 0) return d(1 - left / whole, "alimtalk.door_counts", { big: String(left) });
    // Its sixty seconds have run out here, and nobody has said yet that it is on its way.
    if (state === "queued" && l!.cancel_s > 0) return d(1, "alimtalk.door_late");
    if (state === "queued" || state === "waiting") return d(0, "alimtalk.door_waits");
    if (leftOut(job)) return d(1, "alimtalk.door_left");
    if (alreadySent) return d(1, "alimtalk.door_elsewhere", { mark: "ask" });
    if (reportNotCreated) return d(1, "alimtalk.door_first");
    if (!loaded || late || is("read_failed") || scoreNotMarked || ambiguous || codes.some((c) => c !== "")) return d(1, "alimtalk.door_blocked");
    return d(0, "alimtalk.door_open");
  };
  return {
    is: read.is, blocks: read.blocks, loaded, late, onPhone: desk.kind === "phone", phoneNotice: desk.kind === "phone" ? w("alimtalk.phone_read_only") : null,
    alreadySent, sentHere, sentAt: at, reportNotCreated, reportMissingNumber, ambiguous, scoreNotMarked, uncertain, absent: b.absent === true, countdownS: left,
    noPage: read.is === "failed" ? job.answer?.code || "read_failed" : ambiguous ? "report_target_ambiguous" : reportNotCreated ? "study_report_not_created" : loaded && fieldsOf(read.blocks, true).length === 0 ? "read_failed" : "",
    parentNotice: w("to_the_parent"),
    parent: { recipientDataN: nsOf(read.blocks, "to_the_parent")[0] ?? -1, reportNumber: textOf("report"), day: dayText(job.day, lang), academy: textOf("academy"), total: textOf("total"), fields: fieldsOf(read.blocks, true) },
    before: fieldsOf(was, false), beforeTotal: textOf("total", was),
    door: door(),
    teacher: {
      unmarkedTests, differs: differs.map((d) => w("alimtalk.record_now", { field: w(wordOf(d.field)), text: d.record || w("study_report.empty") })),
      decisions: decisions?.is === "list" ? decisions.lines.map((x) => ({ text: lineText(desk, x), warn: x.mark === "warn" })) : [],
      // The LMS cannot tell this message from another one of the pupil: only what our store saw go out is called sent.
      alreadySentText: sentHere ? w("sent_already") : alreadySent ? w("alimtalk_already_sent") : null,
      uncertainNote: uncertain ? w("alimtalk.uncertain_note") : null,
    },
    openReport: () => { void desk.openJob("study_report", job.subject, { student: job.subject, day: job.day }); },
  };
}
