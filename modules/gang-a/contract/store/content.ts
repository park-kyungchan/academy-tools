/**
 * A text lives in the store while he writes it, and its approval names exactly that text. Both sides build the
 * content here: the page and the service when he presses, the runner directly before the call. So a text that
 * was changed after his press gives another digest and does not go out.
 */
import { dashed } from "../rules/record.ts";
import { RECORD_OWN } from "../vocabulary.ts";
import type { StoredObject } from "./memory.ts";

type Props = Readonly<Record<string, unknown>>;
type Find = (type: string, key: string) => StoredObject | null;

/** The six fields of the LMS, from a `lesson_record`. Codes that he did not set are left out, texts are "" or lines with a dash each. */
export function recordContent(p: Props): Record<string, string> {
  const code = (name: string, v: unknown): Record<string, string> => (typeof v === "string" ? { [name]: v } : {});
  // "" and "-1" are no code of the daily test or the homework: what he took out or never set, such as the grade of a first day.
  const set = (name: string, v: unknown): Record<string, string> => (v === "" || v === "-1" ? {} : code(name, v));
  return {
    progress: dashed(String(p["progress"] ?? "")), homework: dashed(String(p["homework"] ?? "")), lessonMemo: dashed(String(p["lesson_memo"] ?? "")),
    // An empty attendance that is not in own_fields is left out, matching daily-record's draft so approvals do not fail with text_not_shown.
    ...(p["attendance"] === "" && !ownFields(p).includes("attendance") ? {} : code("attendance", p["attendance"])),
    ...set("dailyTestAssessment", p["daily_test"]), ...set("previousHomeworkAssessment", p["previous_homework"]),
  };
}
/**
 * What of a record is his own (R25). A record that was kept without the list: each field with something in it, but the code of the daily
 * test, which nobody can say that he chose: it is counted anew.
 */
export function ownFields(p: Props): string[] {
  const listed = p["own_fields"];
  if (Array.isArray(listed)) return listed.map(String);
  return RECORD_OWN.filter((n) => { const v = p[n]; return n !== "daily_test" && typeof v === "string" && v.trim() !== "" && v !== "-1"; });
}
interface Field { field: string; before: string; text: string; evidence: string[] }
/** The fields of a `cism_week` that he changed. */
export const weekContent = (p: Props): { changes: { field: string; before: string; after: string; evidence: string[] }[] } => ({
  changes: ((p["fields"] ?? []) as Field[]).filter((f) => f.text !== "" && f.text !== f.before).map((f) => ({ field: f.field, before: f.before, after: f.text, evidence: f.evidence })),
});

/** What the effect would say now. A kind without a text of its own in the store says what was approved. */
export function contentNow(e: { kind: string; subject: string; day: string; content: unknown }, find: Find): unknown {
  if (e.kind === "daily_record") return recordContent(find("lesson_record", `${e.subject}|${e.day}`)?.props ?? {});
  if (e.kind === "cism") return weekContent(find("cism_week", `${e.subject.replace(/^teacher:/, "")}|${e.day}`)?.props ?? {});
  return e.content;
}
