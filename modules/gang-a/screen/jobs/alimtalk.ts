/**
 * The face of `alimtalk` (R46 to R49): the page of the report on the lit glass of a phone, as it was read back from the LMS, and the door to
 * the parent beside it (IDEAS.md, "The report and its message"). While the message rests its 60 seconds the door falls shut.
 */
import { recordKey } from "../../contract/keys.ts";
import { h, type Child } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { againKey, bolt, cell, door, ended, keyOut, leftOut, nextReport, noPage, nsOf, parentPage, restOf, rests, said, slips, thereAlready, whoOf, type Slip } from "../views/parent-page.ts";
import { model } from "./model/alimtalk.ts";

function draw(job: OpenJob): Child {
  const m = model(job), w = (code: string): string => job.desk.word(code), { parent: p, teacher: t } = m;
  ended(job, () => void job.ask());
  // An answer is there, a page or the reason why there is none: from now on he can read, and soon press.
  const still = rests(job, m.is === "first" || m.late ? undefined : "read");
  if (m.noPage) return noPage(m.is === "failed" ? w("not_read") : w(m.noPage), m.reportMissingNumber ? w("alimtalk.no_report_number") : m.is === "failed" ? w(m.noPage) : "",
    [m.reportNotCreated ? h("button", { key: "open", type: "button", class: "yellow key", "data-press": "al:open-report", "aria-disabled": still ? "true" : undefined, press: () => { if (still) rests(job, "early"); else m.openReport(); } }, h("span", { class: "face" }, w("alimtalk.open_report"))) : m.is === "failed" || m.ambiguous || m.noPage === "read_failed" ? againKey(job) : null, bolt(job, "alimtalk.leave")]);

  // Until the LMS has shown its own page, what he has just sent stays there as paper, and is not called read back.
  const lit = m.is === "read", fields = m.is === "first" ? m.before : p.fields, total = m.is === "first" ? m.beforeTotal : p.total, cells = fields.filter((f) => f.key === "homework_rate" || f.key === "daily_test");
  const of = (...words: string[]): readonly number[] => nsOf(m.blocks, ...words);
  const notes: Slip[] = [
    ...(t.differs.length ? [{ key: "differs", title: w("alimtalk.record_differs"), lines: t.differs, loud: true }] : []),
    ...(m.absent ? [{ key: "absent", title: w("study_report.absent"), lines: [], loud: true }] : []),
    ...(m.scoreNotMarked ? [{ key: "unmarked", title: w("study_report.unmarked_tests"), lines: t.unmarkedTests.map((u) => u.text), loud: true }] : []),
    // On the PC the foot says it; on the phone the foot says only that it is sent from the PC.
    ...(m.onPhone && t.alreadySentText && !m.sentHere ? [{ key: "sent", title: t.alreadySentText, lines: [], loud: true }] : []),
    ...(t.uncertainNote ? [{ key: "uncertain", title: t.uncertainNote, lines: [], loud: true }] : []),
    ...(t.decisions.length ? [{ key: "decisions", title: w("decisions"), lines: t.decisions.map((d) => (d.warn ? `! ${d.text}` : d.text)), ns: of("decisions") }] : []),
  ];
  return h("div", { key: "rp", class: "rp" },
    parentPage({
      is: m.is === "first" ? "paper" : "glass", title: w(lit ? "alimtalk.read_back" : "alimtalk.reads_back"), day: p.day, academy: p.academy, dim: !lit, empty: w("study_report.empty"), head: of("academy", "day", "report"),
      rest: restOf(m.blocks, of("to_the_parent", "academy", "day", "report", "total", "decisions"), of(...fields.map((f) => f.key))),
      cells: fields.length ? [cell("total", w("total"), "said big", of("total"), said(total)), ...cells.map((c) => cell(c.key, c.label, c.differs ? "said differs" : "said", of(c.key), said(c.value)))] : [],
      texts: fields.filter((f) => !cells.includes(f)).map((f) => ({ ...f, ns: of(f.key), marked: [] })),
    }),
    h("aside", { key: "side", class: "rp-side" }, slips(notes), door(m.door, bolt(job, "alimtalk.leave"))));
}

const face: Face = {
  kind: "alimtalk",
  waits: (r) => r.part === "effect" && r.kind === "alimtalk" && !["confirmed", "cancelled", "replaced"].includes(r.state),
  input: (p, row, day) => (p ? { student: p.key, day: row?.day || day } : null),
  effects: ["alimtalk"],
  leave: (i) => (typeof i["student"] === "string" && typeof i["day"] === "string" ? { what: "message", object: recordKey(i["student"], i["day"]) } : null),
  leaveHere: true,
  next: nextReport,
  meanwhile: true,
  rests: (job, early) => rests(job, early ? "early" : undefined),
  off: (job) => (job.line?.state === "confirmed" ? "alimtalk_already_sent" : leftOut(job) ? "left_out" : thereAlready(job) || (rests(job) ? "study_report.rests" : "")),
  says: (job, is) => {
    const m = model(job), pupil = whoOf(job), w = (code: string): string => job.desk.word(code), of = (code: string): string => job.desk.word(pupil ? `${code}_of` : code, { pupil });
    if (is === "idle" && leftOut(job)) return of("alimtalk.left");
    if (is === "counting") return of("alimtalk.counts");
    if (is === "idle" && job.line?.state === "cancelled") return w("alimtalk.taken_back");
    // The two sentences of R46 as they are, and before them whose report it is.
    if (is === "idle" && m.is === "read") return pupil ? `${pupil}: ${m.parentNotice}` : m.parentNotice;
    // Our own store saw it go; of any other one the LMS only says that some message of the pupil is there.
    if (is === "confirmed") return w(m.sentHere ? "alimtalk.sent_now" : "alimtalk_already_sent");
    // That another one is there already is the end of the way, not a failure of it.
    if (is === "refused" && m.alreadySent) return w("alimtalk_already_sent");
    return is === "queued" && (job.line?.cancel_s ?? 0) > 0 ? w("alimtalk.door_late") : undefined;
  },
  out: keyOut,
  draw,
};

export default face;
