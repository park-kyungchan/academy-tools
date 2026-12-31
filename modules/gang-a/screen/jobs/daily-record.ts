/**
 * The face of `daily_record`: a loose leaf on the rings of the day book (IDEAS.md, "The lesson record"). It draws what
 * `model/daily-record.ts` returns and decides nothing.
 *
 * - Ink is what the parent will read: it stands whole on ruled lines. Pencil is what is only offered; one press inks it, the same
 *   press rubs it out.
 *   What he takes out lies struck through in pencil where it stood, and one press inks it again.
 * - What still needs him stands up out of the paper on a shaft in the colours of the board, above all else. Nothing open, nothing there.
 *   On a phone the strips lie on one another, so that the text of the parent begins on the first screen.
 * - The record he has just left hangs in one line above every following leaf until it is read back.
 * - The rings are open while the leaf is loose, and shut when the LMS was read back with exactly this text.
 */
import { recordKey } from "../../contract/keys.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import { compared, type Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { bar } from "../views/foot.ts";
import {
  arrived, fieldOf, KEEP_AFTER_MS, model, movedOf, nextOf, overdueOf,
  saveNoteOf, saveOffOf, takeBackOf, wholeOf, writeRecordPress,
  type DailyRecordModel, type RecordEnding, type RecordFieldModel, type RecordKey, type RecordLine, type RecordNeed, type RecordOfferedLine, type RecordOnWay, type RecordStruck,
} from "./model/daily-record.ts";

export { KEEP_AFTER_MS };

type Words = (code: string, fill?: Record<string, string | number>) => string;
/** From here on the room left is worth a look; before it, a bar would only be one thing more to read. */
const ROOM_FROM = 0.75;
/** The leaf that he pulled out from under this one: `last`, `today` or none. It is a way of looking, no edit. */
type Leaf = "last" | "today";
const LEAF = "leaf.open";

/** A small key on the paper: its yellow line says that it can be pressed. */
const paperKey = (k: RecordKey): Node0 =>
  h("button", { key: k.press, type: "button", class: "dr-key", "data-press": k.press, "aria-disabled": k.off ? "true" : undefined, press: k.go }, k.word);

// ---- What stands up ------------------------------------------------------------------------------------------------

/** The strip names the thing once; its keys need not say it again, but whoever hears the page is told it with each. */
const short = (word: string, said: string): string => (said !== "" && word.endsWith(`: ${said}`) ? word.slice(0, -said.length - 2) : word);
const standsUp = (need: RecordNeed, m: DailyRecordModel, w: Words, nth: number): Node0 => {
  const rule = m.ruleIssues.find((r) => need.id === `rule:${r.word}`);
  return h("section", { key: need.id, class: `dr-up dr-up-${need.kind}${rule ? " dr-rules" : ""}`, "data-n": rule?.n },
    h("h3", null, m.needs.length > 1 && h("i", { class: "dr-nth" }, `${nth + 1} / ${m.needs.length}`), need.about || need.text),
    need.about !== "" && h("p", null, w("daily_record.still_assumed")),
    need.kind === "empty" && h("p", null, w("daily_record.write_one")),
    need.kind === "empty" && m.absent && absentLine(m.absent, w),
    rule && rule.lines.length > 0 && h("ul", null, rule.lines.map((l, i) => h("li", { key: String(i) }, l))),
    need.presses.length > 0 && h("div", { class: "dr-up-keys" }, need.presses.map((k) =>
      h("button", { key: k.press, type: "button", class: "yellow", "data-press": k.press, "aria-label": k.word, press: k.go }, h("span", { class: "face" }, h("span", null, short(k.word, need.text)))))));
};

// ---- What the parent reads -----------------------------------------------------------------------------------------

/** The same letters lie once more beneath the field: they give it its height, so that no line is ever cut off, and light the lines in question. */
const inkOf = (f: RecordFieldModel, lines: readonly RecordLine[]): Node0 => {
  const joinable = new Set(f.joinHint?.joinable ?? []);
  return h("div", { class: "dr-ink", "aria-hidden": "true" }, lines.map((l, i) =>
    h("span", { key: String(i), class: [l.lit && "lit", joinable.has(l.text.trim()) && "joins"].filter(Boolean).join(" ") }, l.text || " ")));
};
/** Taken out, and still to be read where it stood. */
const struckLine = (s: RecordStruck, w: Words): Node0 =>
  h("button", { key: s.press, type: "button", class: "dr-struck", "data-press": s.press, press: s.go }, h("s", null, s.text), h("b", null, w("daily_record.put_back")));
const drawField = (f: RecordFieldModel, m: DailyRecordModel, w: Words, beside: Child): Node0 =>
  h("section", { key: `f:${f.field}`, class: `dr-row dr-field dr-${f.field}`, "data-n": f.n },
    h("div", { class: "dr-name" }, h("h3", null, f.label), f.takeDraftKey && paperKey(f.takeDraftKey), beside),
    h("div", { class: "dr-write" },
      f.parts.map((p, i) => (p.is === "struck" ? struckLine(p, w)
        : h("div", { key: `ink:${f.parts.slice(0, i).filter((x) => x.is === "ink").length}`, class: "dr-lines" }, inkOf(f, p.lines),
          h("textarea", { rows: 1, "data-field": f.field, "aria-label": f.label, placeholder: w("daily_record.nothing_written"), spellcheck: "false", value: p.text, input: p.input })))),
      f.lines.filter((l) => l.lit).map((l, i) => h("p", { key: `why${i}`, class: "dr-why" }, l.litWhy)),
      f.width >= f.limit * ROOM_FROM && h("p", { class: f.over ? "room over" : "room" }, bar(f.width, f.limit), `${m.roomLeftLabel} ${f.width} / ${f.limit}`, f.over && h("b", null, m.tooLongLabel)),
      f.joinHint && h("div", { class: "dr-join-hint" }, h("small", null, f.joinHint.label),
        f.joinHint.joinable.length > 0
          ? h("ul", null, f.joinHint.joinable.map((l) => h("li", { class: "dr-joinable" }, l)))
          : f.joinHint.longest && h("p", { class: "dr-longest" }, f.joinHint.longest))));

/** One line in pencil: offered, not told. The knob is what the board has wherever a press leads on. */
const pencil = (x: { press: string; text: string; does: string; small?: string; added?: boolean; go: () => void }): Node0 =>
  h("button", { key: x.press, type: "button", class: x.added ? "dr-offer added" : "dr-offer", "data-press": x.press, "aria-pressed": x.added === undefined ? undefined : String(x.added), press: x.go },
    h("i", { class: "knob", "aria-hidden": "true" }, h("svg", { viewBox: "0 0 24 24" }, h("path", { d: x.added ? "M5 12h14" : "M12 5v14M5 12h14" }))),
    h("span", null, x.text, x.small && h("small", null, ` ${x.small}`)), h("b", null, x.does));
const pencilled = (label: string, n: number, items: readonly RecordOfferedLine[], w: Words, headKey?: RecordKey | null): Child =>
  items.length > 0 && h("section", { key: `pencil:${label}:${items[0]!.field}`, class: "dr-row dr-pencil", "data-n": n },
    h("h4", null, label, headKey && paperKey(headKey)),
    h("ul", null, items.map((x) => h("li", { key: x.id },
      pencil({ press: x.press, text: x.text, small: x.badge, added: x.added, does: w(x.added ? "daily_record.take_out" : "daily_record.add_line"), go: x.toggle }),
      x.doneKey && paperKey(x.doneKey),
      x.inTextKey && paperKey(x.inTextKey)))));

const absentLine = (x: RecordOfferedLine, w: Words): Node0 => pencil({ press: x.press, text: x.text, added: x.added, does: w(x.added ? "daily_record.take_out" : "daily_record.write_in_memo"), go: x.toggle });
/** His frequent endings: closed one small word in pencil below the progress; open at most four lines, in and out by the same press. */
const ending = (x: RecordEnding, w: Words): Node0 => {
  const line = pencil({ press: x.press, text: x.text, small: x.on, added: x.added, does: w(x.added ? "daily_record.take_out" : "daily_record.add_line"), go: x.toggle });
  return h("li", { key: x.press, class: x.count ? "counted" : undefined }, x.count && h("button", { key: x.count.press, type: "button", class: "dr-count", "data-press": x.count.press, press: x.count.go }, x.count.label, h("i", { "aria-hidden": "true" }, "+1")), line);
};
const endingsKey = (e: NonNullable<DailyRecordModel["endings"]>, w: Words): Node0 =>
  h("button", { key: "ends", type: "button", class: "dr-key dr-ends-key", "data-press": "ends", "aria-expanded": String(e.open), press: e.toggle }, w("daily_record.endings"));
const drawEndings = (e: NonNullable<DailyRecordModel["endings"]>, w: Words): Node0 =>
  h("section", { key: "ends", class: "dr-row dr-pencil dr-ends" }, h("ul", null, e.items.map((x) => ending(x, w))));

/** The record he has just left, or one that was refused: whose it is, how it stands, and the one press for it. */
const wayLine = (x: RecordOnWay, w: Words): Node0 =>
  h("div", { key: "way", class: x.press === "way:open" ? "dr-way asks" : "dr-way", role: "status" }, h("span", null, h("b", null, `${x.name}: `), x.says),
    x.press !== "" && h("button", { key: x.press, type: "button", class: "dr-key", "data-press": x.press, "aria-disabled": x.off ? "true" : undefined, "aria-label": `${x.name}: ${x.word}${x.off ? `. ${x.off}` : ""}`, press: x.go }, x.word),
    x.more > 0 && h("small", null, w("daily_record.n_more", { n: x.more })));

const drawCodes = (m: DailyRecordModel, w: Words): Node0 => {
  const open = m.codes.items.find((c) => c.open);
  return h("section", { key: "codes", class: "dr-codes", "data-n": m.codes.n, "aria-label": m.codes.label },
    h("div", { class: "dr-blanks" }, m.codes.items.map((c) =>
      h("button", { key: c.field, type: "button", class: ["dr-blank", c.empty && "empty", c.lit && "lit", c.open && "open"].filter(Boolean).join(" "), "data-press": c.press, "aria-label": `${c.label}: ${c.valueLabel}`, "aria-expanded": String(c.open), press: c.toggle },
        h("small", null, w(`daily_record.blank.${c.field}`)), h("strong", null, c.valueLabel)))),
    open && h("div", { class: `dr-choices of-${open.field}`, role: "group", "aria-label": open.label }, open.choices.map((ch) =>
      h("button", { key: ch.value || "empty", type: "button", class: ch.selected ? "dr-choice chosen" : "dr-choice", "data-press": ch.press, "aria-pressed": String(ch.selected), press: ch.go }, ch.label))),
    // The marks of today know another value: said in pencil, taken by one press, and "Save" does not wait for it.
    m.codes.items.map((c) => c.remark && h("div", { key: `remark:${c.field}`, class: "dr-remark" }, pencil({ press: c.remark.key.press, text: `${c.label}: ${c.remark.text}`, does: c.remark.key.word, go: c.remark.key.go }))),
    m.codes.items.map((c) => c.onLms && h("p", { key: `lms:${c.field}`, class: "dr-why" }, `${c.label}: ${c.onLms.text}`)),
    m.codes.unknownTestWarning && h("p", { class: "dr-why" }, m.codes.unknownTestWarning),
    m.codes.items.map((c) => !c.remark && c.takeDraftKey && paperKey(c.takeDraftKey)));
};

/** Three steel rings on the rod of the drawer. They catch the leaf when it was read back, and let go when he changes a letter. */
const rings = (shut: boolean): Node0 => h("div", { key: "rings", class: shut ? "dr-rings shut" : "dr-rings", "aria-hidden": "true" }, [0, 1, 2].map((i) =>
  h("svg", { key: String(i), viewBox: "0 0 40 30", css: { "--i": i } }, ["dark", "body", "shine"].map((c) => h("path", { class: c, d: c === "shine" ? "M4 17C7 4 25 3 30 14" : "M2 24C2 2 32 2 32 22" })))));

// ---- The leaves below ----------------------------------------------------------------------------------------------

const leafOpen = (job: OpenJob): Leaf | "" => { const x = job.typed.get(LEAF); return x === "last" || x === "today" ? x : ""; };
/** Pulls a leaf out, or pushes it back; it comes into sight by itself, for it lies below the text. */
function pull(job: OpenJob, leaf: Leaf): void {
  const next = leafOpen(job) === leaf ? "" : leaf;
  job.typed.set(LEAF, next);
  job.desk.touch();
  if (next) globalThis.requestAnimationFrame?.(() => document.querySelector(".drawer.daily_record .dr-leaf")?.scrollIntoView({ block: "nearest" }));
}
const tabs = (job: OpenJob, m: DailyRecordModel, w: Words): Child => {
  const has: [Leaf, string][] = [], open = leafOpen(job);
  if (m.lastRecord) has.push(["last", m.lastRecord.label]);
  if (m.evidence.length > 0 || m.decisions) has.push(["today", w("daily_record.show_evidence")]);
  return has.length > 0 && h("div", { key: "tabs", class: "dr-tabs" }, has.map(([leaf, label]) =>
    h("button", { key: leaf, type: "button", class: "dr-key", "data-press": `leaf:${leaf}`, "aria-expanded": String(open === leaf), press: () => pull(job, leaf) }, label)));
};
const leafBelow = (job: OpenJob, m: DailyRecordModel, w: Words): Child => {
  const open = leafOpen(job);
  if (open === "last" && m.lastRecord) return h("article", { key: "leaf:last", class: "sheet dr-leaf" }, rings(true), h("section", { "data-n": m.lastRecord.n }, h("h3", null, m.lastRecord.label), h("p", { class: "dr-old" }, m.lastRecord.text)));
  if (open === "today") return h("article", { key: "leaf:today", class: "sheet dr-leaf" },
    m.evidence.map((e) => h("section", { key: e.word, "data-n": e.n }, h("h3", null, w(e.word)),
      h("ul", null, e.items.map((x) => h("li", { key: x.key }, x.press && x.go ? h("button", { type: "button", class: "dr-key", "data-press": x.press, press: x.go }, x.text) : x.text))))),
    m.decisions && h("section", { key: "decisions", "data-n": m.decisions.n }, h("h3", null, w("daily_record.decided_today")),
      h("ul", null, m.decisions.items.map((x) => h("li", { key: x.key }, x.about && x.choice ? `${x.about}: ${x.choice}` : x.text)))));
  return null;
};

const face: Face = {
  kind: "daily_record",
  effects: ["daily_record"],
  saves: true,
  waits: (r) => r.part === "record" && r.state !== "on_lms",
  input: (p, row, day) => (p ? { student: p.key, day: row?.day || day } : null),
  there: (job) => ({ what: "lesson_record", object: recordKey(job.subject, job.day) }),
  keeps: writeRecordPress,
  arrived,
  unseen: ["daily_record.recounted", "daily_record.to_keep", "daily_record.own", "daily_record.told", "daily_record.plates", "daily_record.stops"],
  mustSee: ["record_codes", "progress", "homework", "lessonMemo"],
  off: saveOffOf,
  moved: movedOf,
  above: (job) => { const x = model(job).onWay; return x && wayLine(x, (code, fill) => job.desk.word(code, fill)); },
  takeBack: takeBackOf,
  // The strips say what it is; the foot need not say the first of them once more.
  says: (job, is) => { const n = is === "off" ? model(job).needs.length : 0; return n > 0 ? job.desk.word("daily_record.settle_above", { n }) : undefined; },
  saveNote: saveNoteOf,
  next: nextOf,
  /** Once "Save" is on its way with what stands here, the next pupil lies under the same thumb; after the last one, the way out. */
  onward: (job, s) => {
    if (!["queued", "counting", "row", "sending", "confirmed"].includes(s.is)) return null;
    const m = model(job), next = m.nextPupil;
    if (!m.stand.savedUnchanged && !(s.is !== "confirmed" && job.went)) return null;
    if (next) return { id: next.press, text: next.label, go: next.go };
    return m.stand.savedUnchanged ? { id: "evening:close", text: job.desk.word("close"), ...(m.allSaved ? { note: m.allSavedText } : {}), go: () => job.desk.show(null) } : null;
  },
  whole: wholeOf,
  field: fieldOf,
  overdue: overdueOf,
  approves: ["approve_text"],
  draw: (job: OpenJob) => {
    const m = model(job), w: Words = (code, fill) => job.desk.word(code, fill);
    const [progress, homework, memo] = m.fields, [y = 0, mo = 0, d = 0] = m.day.split("-").map(Number), day = m.language === "ko" ? w("daily_record.day", { y, m: mo, d }) : m.day;
    const more = (field: string): Child => pencilled(m.offered.proposalLabel, m.offered.proposalN, m.offered.proposal.filter((x) => x.field === field), w);
    return [h("article", { key: "dr-sheet", class: "sheet dr-sheet" },
      h("p", { key: "day", class: "dr-day", role: "status" }, h("b", null, w("daily_record.lesson_of", { day })), m.unkept && h("span", null, m.unkeptText)),
      rings(m.stand.savedUnchanged),
      m.needs.length > 0 && h("div", { key: "needs", class: "dr-needs" }, m.needs.map((n, i) => standsUp(n, m, w, i))),
      m.noNumber && h("p", { key: "number", class: "dr-note" }, m.noNumberText),
      drawCodes(m, w),
      drawField(progress!, m, w, m.endings && endingsKey(m.endings, w)),
      pencilled(m.offered.carryoverLabel, m.offered.carryoverN, m.offered.carryover, w),
      pencilled(m.offered.maybeLabel, m.offered.maybeN, m.offered.maybe, w), more("progress"),
      m.endings?.open && drawEndings(m.endings, w),
      drawField(homework!, m, w, m.keys.editHomework && paperKey(m.keys.editHomework)),
      pencilled(m.offered.clinicsLabel, m.offered.clinicsN, m.offered.clinics, w), more("homework"),
      drawField(memo!, m, w, null),
      m.absent && !m.needs.some((n) => n.kind === "empty") && h("section", { key: "absent", class: "dr-row dr-pencil" }, h("ul", null, h("li", null, absentLine(m.absent, w)))),
      pencilled(m.offered.noticesLabel, m.offered.noticesN, m.offered.notices, w, m.offered.takeAllNoticesKey), more("lessonMemo"),
      m.rowOnLms && h("section", { key: "row", class: "block b-compare dr-there", "data-n": m.rowOnLms.n }, h("h3", null, m.rowOnLms.label), compared({ word: "row_on_lms", his: m.rowOnLms.his, there: m.rowOnLms.there }, job.desk)),
      m.leftOut.length > 0 && h("section", { key: "left", class: "dr-row dr-pencil" }, h("h4", null, w("daily_record.left_out")), h("ul", null, m.leftOut.map((s) => h("li", { key: s.id }, struckLine(s, w))))),
      tabs(job, m, w),
      // No number for the page: it is the last block of the view, and having seen it would count as having seen all.
      m.recipient && h("p", { key: "to", class: "dr-to" }, m.recipient.label)),
    leafBelow(job, m, w)];
  },
};

export default face;
