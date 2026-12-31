/** The StudyReport of the invented class: the form that a plan holds and the page that lies there afterwards, with the names of the LMS. */
import { TODAY } from "./class.ts";

const TOTAL = { "A+": "1", A: "2", B: "3", C: "4" } as const;
export type Total = keyof typeof TOTAL;
export const REPORT_NO = "930000000001";
export const REPORT_WARNINGS = ["progress_class: progress_line_end (T2, warning, line 1)"];
/** `values`: the row of the record by the names of its fields. Its shape is held against a recording by tests/recordings.test.ts. */
export function reportForm(lms: string, values: Readonly<Record<string, unknown>>, total: Total, words: Readonly<Record<string, string>> = {}, day = TODAY): Record<string, string> {
  const s = (k: string): string => String(values[k] ?? "");
  return {
    reqCmd: "SetDailyReportData", tutor_pri_no: "900000009001", the_date: day, report_seq: "0", stu_pri_no: lms, record_seq: "900000005001", cm_seq: "900000006001",
    clg_name_out: "Invented Branch", progress_class: s("progress"), homework_rate: "A", daily_test: "-", today_homework: s("homework"), word_delivere: s("lessonMemo"), total_eval: TOTAL[total], ...words,
  };
}
const safe = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
export const reportPage = (form: Readonly<Record<string, string>>, report = REPORT_NO): string =>
  `<!doctype html><html><body><form id="dailyForm" name="dailyForm">${Object.entries({ ...form, report_seq: report }).map(([n, v]) =>
    n === "total_eval" ? `<select name="total_eval">${Object.entries(TOTAL).map(([label, code]) => `<option value="${code}"${code === v ? " selected" : ""}>${label}</option>`).join("")}</select>`
      : ["progress_class", "today_homework", "word_delivere"].includes(n) ? `<textarea name="${n}">${safe(v)}</textarea>` : `<input type="${n === "homework_rate" || n === "daily_test" ? "text" : "hidden"}" name="${n}" value="${safe(v)}" />`).join("")}</form></body></html>`;
/** What the parent reads there. */
export const reportShows = (form: Readonly<Record<string, string>>): Record<string, string> => ({
  progress_class: form["progress_class"]!, homework_rate: form["homework_rate"]!, daily_test: form["daily_test"]!, today_homework: form["today_homework"]!, word_delivere: form["word_delivere"]!,
  total_eval: Object.entries(TOTAL).find(([, c]) => c === form["total_eval"])![0], clg_name_out: form["clg_name_out"]!,
});
