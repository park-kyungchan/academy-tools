/**
 * The lesson record, drawn on the kit: the example for every page that moves in. It takes its facts and its presses from `jobs/model/daily-record.ts`
 * and decides nothing. On the card stands what the parent will read; a red marble before "Save" is a question of his that still blocks it, and it is gone when he has answered.
 */
import { asks, blank, type Child, choices, dial, h, marble, offer, row, small, struck, write } from "../../kit.ts";
import { compared, type DailyRecordModel, type OpenJob, recordOf, type RecordFieldModel, type RecordNeed, type RecordOfferedLine } from "../door.ts";
import type { JobPage } from "./all.ts";

type Words = (code: string, fill?: Record<string, string | number>) => string;
const wordsOf = (job: OpenJob): Words => (code, fill) => job.desk.word(code, fill);
/** From this share of the room on it is worth a word. */
const FULL = 0.75;

/** A key need not say again what stands beside it. */
const short = (word: string, said: string): string => (said !== "" && word.endsWith(`: ${said}`) ? word.slice(0, -said.length - 2) : word);
const need = (x: RecordNeed, m: DailyRecordModel, w: Words): Child => {
  const rule = m.ruleIssues.find((r) => x.id === `rule:${r.word}`);
  return asks({ id: x.id, n: rule?.n }, x.about || x.text, [x.about !== "" && h("p", null, w("daily_record.still_assumed")), x.kind === "empty" && h("p", null, w("daily_record.write_one")), x.kind === "empty" && m.absent && offered(m.absent, w, "daily_record.write_in_memo"), rule && rule.lines.length > 0 && h("ul", null, rule.lines.map((l, i) => h("li", { key: String(i) }, l)))],
    x.presses.map((k) => ({ id: k.press, text: short(k.word, x.text), said: k.word, press: k.go })));
};
const offered = (x: RecordOfferedLine, w: Words, puts = "rec.goes_in"): Child => offer({ id: x.press, text: x.text, note: x.badge, in: x.added, does: w(x.added ? "rec.goes_out" : puts), press: x.toggle });
const offers = (id: string, label: string, n: number, all: readonly RecordOfferedLine[], w: Words, head?: Child): Child =>
  all.length > 0 && h("div", { key: id, class: "p-offers", "data-n": n }, h("h4", null, label, head), all.map((x) => [offered(x, w), x.doneKey && small(x.doneKey.press, x.doneKey.go, x.doneKey.word), x.inTextKey && small(x.inTextKey.press, x.inTextKey.go, x.inTextKey.word)]));
const field = (f: RecordFieldModel, m: DailyRecordModel, w: Words, beside: Child, ...below: Child[]): Child =>
  row({ id: `f:${f.field}`, n: f.n }, [h("h3", null, f.label), f.takeDraftKey && small(f.takeDraftKey.press, f.takeDraftKey.go, f.takeDraftKey.word), beside],
    f.parts.map((p, i) => (p.is === "struck" ? struck(p.press, p.text, w("daily_record.put_back"), p.go) : write(`ink:${f.parts.slice(0, i).filter((x) => x.is === "ink").length}`, { field: f.field, label: f.label, empty: w("daily_record.nothing_written"), text: p.text, lines: p.lines, input: p.input }))),
    f.lines.filter((l) => l.lit).map((l, i) => h("p", { key: `why${i}`, class: "p-why" }, l.litWhy)),
    f.width >= f.limit * FULL && h("p", { class: f.over ? "p-room over" : "p-room" }, `${m.roomLeftLabel} ${f.width} / ${f.limit}`, f.over && h("b", null, ` ${m.tooLongLabel}`)),
    f.joinHint && h("div", { class: "p-hint" }, h("small", null, f.joinHint.label), f.joinHint.joinable.length > 0 ? h("ul", null, f.joinHint.joinable.map((l) => h("li", null, l))) : f.joinHint.longest && h("p", null, f.joinHint.longest)), ...below);

function codes(m: DailyRecordModel, w: Words): Child {
  const open = m.codes.items.find((c) => c.open);
  return h("section", { key: "codes", class: "p-codes", "data-n": m.codes.n, "aria-label": m.codes.label }, h("div", { class: "p-blanks" }, m.codes.items.map((c) => blank({ id: c.press, label: w(`daily_record.blank.${c.field}`), value: c.valueLabel, said: `${c.label}: ${c.valueLabel}`, empty: c.empty, lit: c.lit, open: c.open, press: c.toggle }))),
    open && choices(open.label, open.choices.map((x) => ({ id: x.press, text: x.label, on: x.selected, press: x.go }))),
    m.codes.items.map((c) => (c.remark ? offer({ id: c.remark.key.press, text: `${c.label}: ${c.remark.text}`, in: false, does: c.remark.key.word, press: c.remark.key.go }) : c.takeDraftKey && small(c.takeDraftKey.press, c.takeDraftKey.go, c.takeDraftKey.word))),
    m.codes.items.map((c) => c.onLms && h("p", { key: `lms:${c.field}`, class: "p-why" }, `${c.label}: ${c.onLms.text}`)),
    m.codes.unknownTestWarning && h("p", { class: "p-why" }, m.codes.unknownTestWarning));
}
/** Which of the two leaves lies under this one, pulled out: a way of looking, no edit. */
const LEAF = "leaf.open";
function leaves(job: OpenJob, m: DailyRecordModel, w: Words): Child {
  const open = job.typed.get(LEAF) ?? "", tab = (id: string, text: string): Child => small(`leaf:${id}`, () => { job.typed.set(LEAF, open === id ? "" : id); job.desk.touch(); }, text, { expanded: open === id }), today = m.evidence.length > 0 || m.decisions !== null;
  return [(m.lastRecord || today) && h("div", { key: "tabs", class: "p-tabs" }, m.lastRecord && tab("last", m.lastRecord.label), today && tab("today", w("daily_record.show_evidence"))),
    open === "last" && m.lastRecord && row({ id: "last", n: m.lastRecord.n, class: "old" }, h("h3", null, m.lastRecord.label), h("p", { class: "p-old" }, m.lastRecord.text)),
    open === "today" && [m.evidence.map((e) => row({ id: e.word, n: e.n, class: "old" }, h("h3", null, w(e.word)), h("ul", null, e.items.map((x) => h("li", { key: x.key }, x.press && x.go ? small(x.press, x.go, x.text) : x.text))))),
      m.decisions && row({ id: "decisions", n: m.decisions.n, class: "old" }, h("h3", null, w("daily_record.decided_today")), h("ul", null, m.decisions.items.map((x) => h("li", { key: x.key }, x.about && x.choice ? `${x.about}: ${x.choice}` : x.text))))]];
}

const page: JobPage = {
  kind: "daily_record",
  paper(job) {
    const m = recordOf(job), w = wordsOf(job), [progress, homework, memo] = m.fields, [y = 0, mo = 0, d = 0] = m.day.split("-").map(Number), o = m.offered, proposed = (f: string): Child => offers(`proposal:${f}`, o.proposalLabel, o.proposalN, o.proposal.filter((x) => x.field === f), w);
    return [h("p", { key: "day", class: "p-day", role: "status" }, h("b", null, w("daily_record.lesson_of", { day: m.language === "ko" ? w("daily_record.day", { y, m: mo, d }) : m.day })), m.unkept && h("span", null, m.unkeptText)),
      m.needs.map((x) => need(x, m, w)), m.noNumber && h("p", { key: "number", class: "p-why" }, m.noNumberText), codes(m, w),
      field(progress!, m, w, m.endings && small("ends", m.endings.toggle, w("daily_record.endings"), { expanded: m.endings.open }),
        m.endings?.open && h("div", { key: "ends", class: "p-offers" }, m.endings.items.map((x) => [offer({ id: x.press, text: x.text, note: x.on, in: x.added, does: w(x.added ? "rec.goes_out" : "rec.goes_in"), press: x.toggle }), x.count && small(x.count.press, x.count.go, `${x.count.label} +1`)])),
        offers("carry", o.carryoverLabel, o.carryoverN, o.carryover, w), offers("maybe", o.maybeLabel, o.maybeN, o.maybe, w), proposed("progress")),
      field(homework!, m, w, m.keys.editHomework && small(m.keys.editHomework.press, m.keys.editHomework.go, m.keys.editHomework.word), offers("clinics", o.clinicsLabel, o.clinicsN, o.clinics, w), proposed("homework")),
      field(memo!, m, w, null, m.absent && !m.needs.some((x) => x.kind === "empty") && offered(m.absent, w, "daily_record.write_in_memo"), offers("notices", o.noticesLabel, o.noticesN, o.notices, w, o.takeAllNoticesKey && small(o.takeAllNoticesKey.press, o.takeAllNoticesKey.go, o.takeAllNoticesKey.word)), proposed("lessonMemo")),
      m.rowOnLms && row({ id: "row", n: m.rowOnLms.n, class: "b-compare" }, h("h3", null, m.rowOnLms.label), compared({ word: "row_on_lms", his: m.rowOnLms.his, there: m.rowOnLms.there }, job.desk)),
      m.leftOut.length > 0 && row({ id: "left" }, h("h3", null, w("daily_record.left_out")), m.leftOut.map((x) => struck(x.press, x.text, w("daily_record.put_back"), x.go))),
      leaves(job, m, w), m.recipient && h("p", { key: "to", class: "p-to" }, m.recipient.label)];
  },
  /** One red marble for each question that is still his to answer; a press on it leads to the question on the card. */
  machine(job) {
    if (!job.shown) return null;
    const m = recordOf(job), w = wordsOf(job), n = m.needs.length;
    return [h("div", { key: "face", class: "r-face", "data-b": "dial", "data-id": "dial" }, dial()), n > 0 && h("div", { key: "gate", class: "r-blocks", role: "status", "aria-label": w("rec.settled_n", { n }) }, h("span", null, w("rec.settled_n", { n })),
      m.needs.slice(0, 6).map((x, i) => marble({ id: `ask:${x.id}`, object: x.id, no: String(i + 1), said: `${w("rec.asks")}: ${x.about || x.text}`, tone: "bad", z: "nearmarble", press: () => { document.querySelector(`[data-ask="${CSS.escape(x.id)}"]`)?.scrollIntoView({ block: "center" }); } })))];
  },
};
export default page;
