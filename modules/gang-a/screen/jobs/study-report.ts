/**
 * The face of `study_report` (R45 to R49): the page of the parent as paper with holes in it (IDEAS.md, "The report and its message"). What only
 * he can say is a hole: the grade always, a score or a homework grade where edu-ops asks for the word. The four grades lie in the foot beside
 * the key that sends. Read back, the page goes on by itself as the glass of the message (alimtalk.ts), at the same place.
 */
import { recordKey } from "../../contract/keys.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { againKey, bolt, cell, comes, door, ended, keyOut, leftOut, nextReport, noPage, notNow, nsOf, openMessage, parentPage, restOf, said, slips, thereAlready, whoOf, type Slip } from "../views/parent-page.ts";
import { icon } from "../views/plate.ts";
import { model, type Cell, type StudyReportModel } from "./model/study-report.ts";

/** So long he sees the latch fall shut before the page goes on as the message. */
const SEEN_MS = 700;

function wordCell(job: OpenJob, m: StudyReportModel, c: Cell): Node0 {
  const w = (code: string, fill?: Record<string, string>): string => job.desk.word(code, fill), x = c.choice, ns = nsOf(m.blocks, c.field);
  if (!x) return cell(c.field, c.label, c.value ? "said" : "empty", ns, said(c.value));
  if (x.own && !x.off) return cell(c.field, c.label, "hole own", ns, h("textarea", { key: "own", rows: 1, maxlength: 40, spellcheck: "false", "data-field": x.editField, "aria-label": c.label, placeholder: w("study_report.word_none"), value: x.value, input: (v) => m.typeWord(c.field, v.replace(/\s*\n\s*/g, " ")) }),
    x.suggested !== null && h("button", { key: "back", type: "button", class: "rp-pen", "data-press": `sr:own-back:${c.field}`, "aria-label": w("never_mind"), press: () => m.takeWordOut(c.field) }, icon("M6 6l12 12M18 6L6 18")));
  if (x.value) return cell(c.field, c.label, x.outdated ? "hole outdated" : "hole filled", ns, h("button", { key: "in", type: "button", class: "rp-token in", "data-press": `sr:word-out:${c.field}`, "aria-label": w("study_report.word_out", { word: x.value }), "aria-disabled": x.off ? "true" : undefined, press: () => m.takeWordOut(c.field) }, said(x.value)));
  if (x.off || x.suggested === null) return cell(c.field, c.label, "hole", ns, h("i", null, w(m.onPhone ? "study_report.hole" : "study_report.choose")));
  const word = x.suggested;
  return cell(c.field, c.label, "hole", ns, h("button", { key: "lit", type: "button", class: "rp-token lit", "data-press": x.suggestPress, press: () => m.pressSuggestedWord(c.field, word) }, h("b", null, w("study_report.use_word", { word }))),
    h("button", { key: "pen", type: "button", class: "rp-pen", "data-press": `sr:own:${c.field}`, "aria-label": `${c.label}: ${w("study_report.word_own")}`, press: () => m.writeOwn(c.field) }, icon("M4 20l1-5L16 4l4 4L9 19z")));
}

function draw(job: OpenJob): Child {
  const m = model(job), who = whoOf(job), w = (code: string, fill?: Record<string, string>): string => job.desk.word(code, fill), { parent: p, teacher: t } = m;
  ended(job, () => {
    void job.ask();
    // While the kind is only tried for one pupil, the key that opens it for all lies here, and he presses the way on himself.
    setTimeout(() => { if (!comes(job)) return; if (job.desk.sheet?.is === "job" && job.desk.sheet.job === job) openMessage(job); else notNow(job); }, SEEN_MS);
  });
  if (m.is === "first") return h("div", { key: "rp", class: "rp" }, parentPage({ is: "paper", title: w("reading_lms"), day: "", academy: "", cells: [], texts: [], dim: true, empty: "" }));
  if (m.noPage) return noPage(m.is === "failed" ? w("not_read") : w(m.noPage), m.is === "failed" ? w(m.noPage) : m.alreadyCreated ? w(m.reportMissingNumber ? "study_report.no_report_number" : "study_report.there_already") : w("study_report.no_page"), [(m.is === "failed" || m.ambiguous) && againKey(job), bolt(job, "study_report.leave")]);

  const of = (...words: string[]): readonly number[] => nsOf(m.blocks, ...words), line = job.line?.state ?? "", total = p.total
    ? cell("total", w("total"), "hole filled big", of("total"), h("button", { key: `in-${p.total}`, type: "button", class: "rp-token in", "data-press": "sr:grade-out", "aria-label": job.desk.word("study_report.word_out", { word: p.total }), "aria-disabled": m.gone || m.onPhone || leftOut(job) ? "true" : undefined, press: () => m.takeGradeOut() }, h("b", null, p.total)))
    : cell("total", w("total"), "hole big", of("total"), h("i", null, w(m.onPhone ? "study_report.hole" : "study_report.choose")));
  const outdated = t.wordChoices.filter((x) => x.outdated), notes: Slip[] = [
    ...(m.absent ? [{ key: "absent", title: w("study_report.absent"), lines: [], loud: true }] : []),
    ...(m.unmarkedTests.length ? [{ key: "unmarked", title: w("study_report.unmarked_tests"), lines: m.unmarkedTests.map((u) => u.text), loud: true }] : []),
    ...(outdated.length ? [{ key: "outdated", title: w("study_report.word_outdated"), lines: outdated.map((x) => `${x.label}: ${x.suggested ?? "–"}`), loud: true }] : []),
    ...(t.warned.length ? [{ key: "warned", title: w("warnings"), lines: t.warned.map((x) => x.text), ns: of("warnings") }] : []),
    ...(t.decisions.length ? [{ key: "decisions", title: w("decisions"), lines: t.decisions.map((d) => (d.warn ? `! ${d.text}` : d.text)), ns: of("decisions") }] : []),
    ...(m.onPhone ? [{ key: "last", title: t.lastGradeText, lines: [] }] : []),
  ];
  return h("div", { key: "rp", class: "rp" },
    parentPage({
      is: "paper", title: w(line === "queued" || line === "sending" ? "study_report.on_its_way" : line === "confirmed" ? "alimtalk.reads_back" : m.late ? "study_report.reads_again" : "study_report.parent_view"), day: p.day, academy: p.academy,
      cells: [total, ...p.cells.map((c) => wordCell(job, m, c))], dim: m.late, empty: w("study_report.empty"), head: of("day", "academy"),
      rest: restOf(m.blocks, of("total", "day", "academy", "warnings", "decisions", "homework_rate", "daily_test"), of(...p.fields.map((f) => f.key))),
      texts: p.fields.filter((f) => f.key !== "academy").map((f) => ({ ...f, ns: of(f.key), marked: t.warned.filter((x) => x.field === f.key).map((x) => x.line) })),
    }),
    h("aside", { key: "side", class: "rp-side" }, slips(notes), door({ shut: 1, lintel: who ? w("study_report.door_of", { pupil: who }) : w("study_report.door"), says: w(leftOut(job) ? "study_report.door_left" : "study_report.door_shut") }, bolt(job, "study_report.leave"))));
}

/** The four grades, beside the key that sends, with the last one as a fact above them. A pressed one has left its place: it lies in the page. */
function hand(job: OpenJob): Child {
  const m = model(job);
  if (m.noPage || m.gone || leftOut(job) || m.is === "first" || !m.teacher.gradeKeys.length) return null;
  return h("div", { key: "grades", class: m.parent.total ? "rp-grades chosen" : "rp-grades" }, h("small", null, m.teacher.lastGradeText),
    h("div", { role: "group", "aria-label": job.desk.word("total") }, m.teacher.gradeKeys.map((k) => h("button", { key: k.grade, type: "button", class: k.chosen ? "rp-grade taken" : "rp-grade", "data-press": k.press, "aria-pressed": String(k.chosen), "aria-disabled": k.off ? "true" : undefined, "aria-label": k.off && k.offWhy ? `${k.grade}. ${k.offWhy}` : k.grade, press: () => { if (!k.off) m.pressGrade(k.grade); } }, h("b", null, k.grade)))));
}

const face: Face = {
  kind: "study_report",
  waits: (r) => r.part === "effect" && r.kind === "study_report" && !["confirmed", "cancelled", "replaced"].includes(r.state),
  input: (p, row, day) => (p ? { student: p.key, day: row?.day || day } : null),
  effects: ["study_report"],
  leave: (i) => (typeof i["student"] === "string" && typeof i["day"] === "string" ? { what: "report", object: recordKey(i["student"], i["day"]) } : null),
  leaveHere: true,
  next: (job) => (leftOut(job) || job.desk.isLeft("message", recordKey(job.subject, job.day)) ? nextReport(job) : { word: "alimtalk", go: () => openMessage(job) }),
  comes,
  // Read back, it is there: the key that sent it must not lie there as if it could go once more.
  off: (job) => (job.line?.state === "confirmed" ? "study_report_already_created" : leftOut(job) ? "left_out" : thereAlready(job)),
  says: (job, is) => {
    const pupil = whoOf(job), w = (code: string): string => job.desk.word(pupil ? `${code}_of` : code, { pupil });
    if (is === "idle" && leftOut(job)) return w("study_report.left");
    if (is === "confirmed" && comes(job)) return w("study_report.comes");
    return is !== "idle" ? undefined : job.line?.state === "cancelled" ? job.desk.word("study_report.taken_back") : job.edits["total"] ? w("study_report.only_report") : undefined;
  },
  out: keyOut,
  hand,
  draw,
};

export default face;
