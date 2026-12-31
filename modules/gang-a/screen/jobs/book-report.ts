/**
 * The face of `book_report` (R69 to R71 of jobs.md): the spine of the book (IDEAS.md, "Book report"). The finished book stands with its spine to
 * him, a band to each small unit; a section without a result is a hole right through it, a test that is missing only a notch at its edge. Out of
 * the book comes the paper that goes home, and on it in red what the store has. It only draws: model/book-report.ts knows and presses.
 */
import { h, type Child, type Node0 } from "../dom.ts";
import { sheets, type Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { icon } from "../views/plate.ts";
import { model, type Has, type ReportKey, type ReportMissingLine, type ReportModel, type ReportUnitLine } from "./model/book-report.ts";

const GO = "M9 5l7 7-7 7", DOWN = "M12 5v14M6 13l6 6 6-6", BACK = "M9 7L4 12l5 5M4 12h10a5 5 0 0 1 0 10h-3", TICK = "M5 13l4 4L19 7";
/** in use; finished and to be counted (again); holes that nobody has decided on; free for Drive and printer; handed in. */
type Phase = "use" | "count" | "holes" | "ready" | "done";
type Say = (code: string, fill?: Readonly<Record<string, string | number>>) => string;
/** The number of the block of the view that is shown here, so that it counts as seen where he really sees it (contract R49). */
type Seen = (word: string) => { "data-n"?: number };

const wordOf = (job: OpenJob): Say => (code, fill) => job.desk.word(code, fill);
const phaseOf = (m: ReportModel): Phase => (m.handedIn ? "done" : m.bookState === "in_use" ? "use" : !m.reportState || m.filledSince > 0 ? "count" : m.needsGapDecision ? "holes" : "ready");
/** The file with this name is there already, and he has not taken the next version yet. */
const clash = (_job: OpenJob, m: ReportModel): boolean => m.needsNewVersion;
/** On its way to Drive, or nobody knows yet: until that is said, nothing else is offered. */
const onWay = (job: OpenJob): boolean => ["queued", "waiting", "sending", "uncertain"].includes(job.line?.state ?? "");
/** The store says it, or the press of this tool was read back there. */
const onDrive = (job: OpenJob, m: ReportModel): boolean => m.reportState === "on_drive" || (job.line?.state === "confirmed" && ["draft", "held_back"].includes(m.reportState));
/** These stops are told by this face in its own words; every other one the frame tells. */
const OWN_STOPS: ReadonlySet<string> = new Set(["book_report_missing", "sections_without_result", "handed_in_already"]);
const asked = (job: OpenJob): boolean => job.typed.get("br:end-ask") === "yes";

// ---- What lies below the edge -------------------------------------------------------------------------------------------

/** The holes that have stood in sight, by the key of their unit, and how many have not. Before he goes on with holes he is brought to those (R70). */
const looks = new WeakMap<OpenJob, { seen: Set<string>; below: number }>();
const lookOf = (job: OpenJob): { seen: Set<string>; below: number } => { let l = looks.get(job); if (!l) looks.set(job, l = { seen: new Set(), below: 0 }); return l; };
let shown: OpenJob | null = null, watching = false, measuring = false;
const roll = (): HTMLElement | null => document.querySelector<HTMLElement>(".drawer.book_report .inside");
const unseenRow = (l: { seen: Set<string> }): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>(".drawer.book_report .br-row[data-holes]")].find((r) => !l.seen.has(r.dataset["unit"]!));
function measure(): void {
  measuring = false;
  const at = roll(), job = shown;
  if (!at || !job) return;
  const l = lookOf(job), box = at.getBoundingClientRect();
  let below = 0;
  if (box.height < 1) return;
  for (const r of document.querySelectorAll<HTMLElement>(".drawer.book_report .br-row[data-holes]")) {
    const b = r.getBoundingClientRect();
    if (b.bottom <= box.bottom + 4 || b.top < box.top) l.seen.add(r.dataset["unit"]!);
    if (!l.seen.has(r.dataset["unit"]!)) below += Number(r.dataset["holes"]);
  }
  if (below !== l.below) { l.below = below; job.desk.touch(); }
}
function watch(job: OpenJob): void {
  if (typeof document === "undefined") return;
  shown = job;
  if (!watching) { watching = true; document.addEventListener("scroll", (e) => { if (e.target === roll()) measure(); }, true); }
  if (!measuring) { measuring = true; requestAnimationFrame(measure); }
}
function toNext(job: OpenJob): void {
  if (typeof document === "undefined") return;
  unseenRow(lookOf(job))?.scrollIntoView({ block: "start" });
  measure();
}

// ---- The book ------------------------------------------------------------------------------------------------------------

interface Tests { missing: string[]; unmarked: string[] }
function testsOf(u: ReportUnitLine, w: Say): Tests {
  const all: [string, Has][] = [[w("clinic"), u.clinic], [w("br.daily_basic"), u.basic], [w("br.daily_advanced"), u.advanced]];
  return { missing: all.filter((x) => x[1] === "no").map((x) => x[0]), unmarked: all.filter((x) => x[1] === "ug").map((x) => x[0]) };
}
const holes = (list: readonly ReportMissingLine[], filled: boolean, w: Say): Child => list.map((x) => h("span", { key: x.key, class: filled ? "br-hole in" : "br-hole" }, x.title, filled ? icon(TICK) : x.begun && h("small", null, w("br.begun"))));
/** One band of the spine with what is said about it beside it. `dots`: true where a section has its result. */
function band(id: string, dots: readonly boolean[], notches: number, words: Child, go: { press: string; go: () => void; label: string } | null, cls = "", gone = 0): Node0 {
  const about = gone > 0 ? { "data-holes": gone, "data-unit": id } : {};
  const inside = [h("span", { class: "br-band", "aria-hidden": "true" }, dots.map((d) => h("i", { class: d ? "" : "through" })), h("em", null, Array.from({ length: notches }, () => h("i", null)))), h("span", { class: "br-words" }, words), go && h("i", { class: "br-knob" }, icon(GO))];
  return h("li", { key: id }, go ? h("button", { type: "button", class: `br-row ${cls}`, ...about, "data-press": go.press, "aria-label": go.label, press: go.go }, inside) : h("div", { class: `br-row ${cls}`, ...about }, inside));
}
function unitBand(m: ReportModel, u: ReportUnitLine, w: Say): Node0 {
  const mine = m.missingUnits.filter((x) => x.parent === u.key || x.key === u.key), filled = u.sectionsTotal > 0 && u.sectionsDone === u.sectionsTotal, t = testsOf(u, w), gone = u.sectionsTotal - u.sectionsDone;
  const words = [h("b", null, u.title), mine.length > 0 ? h("span", { class: "br-holes" }, holes(mine, filled, w)) : gone > 0 && h("span", { class: "br-holes" }, h("span", { class: "br-hole" }, w("br.holes_n", { n: gone }))),
    t.missing.length > 0 && h("span", { class: "br-tests" }, w("br.none_of", { what: t.missing.join(", ") })), t.unmarked.length > 0 && h("span", { class: "br-tests" }, w("br.unmarked_of", { what: t.unmarked.join(", ") }))];
  return band(u.key, Array.from({ length: Math.min(6, u.sectionsTotal) }, (_, i) => i < u.sectionsDone), t.missing.length + t.unmarked.length, words, u.onBoard ? { press: u.openPress, go: u.open, label: `${u.title}. ${m.labels.openHole}` } : null, gone > 0 || mine.length > 0 ? "open" : "slim", filled ? 0 : Math.max(gone, mine.length));
}
/** Units that have everything take one thin band together: only what is missing is told one by one. */
function bands(m: ReportModel, w: Say): Child {
  const out: Child[] = [], lost = m.missingUnits.filter((x) => !m.smallUnits.some((u) => u.key === x.parent || u.key === x.key));
  for (let i = 0; i < m.smallUnits.length;) {
    let j = i;
    while (j < m.smallUnits.length && !m.smallUnits[j]!.hasMissing && !m.missingUnits.some((x) => x.parent === m.smallUnits[j]!.key)) j++;
    if (j > i) { out.push(h("li", { key: `whole:${i}` }, h("div", { class: "br-row whole" }, h("span", { class: "br-band", "aria-hidden": "true" }, m.smallUnits.slice(i, j).map(() => h("u", null))), h("span", { class: "br-words" }, h("span", null, j - i === 1 ? m.smallUnits[i]!.title : w("br.whole_n", { n: j - i })), icon(TICK))))); i = j; continue; }
    out.push(unitBand(m, m.smallUnits[i]!, w)); i++;
  }
  // The units of this book are not known here: then each hole is told by itself.
  for (const x of lost) out.push(band(x.key, [false], 0, h("span", { class: "br-holes" }, holes([x], false, w)), x.onBoard ? { press: x.openPress, go: x.open, label: `${x.title}. ${m.labels.openHole}` } : null, "open", 1));
  return out;
}
function book(m: ReportModel, phase: Phase, w: Say, seen: Seen): Node0 {
  const none = [!m.bookTotalDone && m.labels.bookTotal, !m.unitTotalDone && m.labels.unitTotal].filter((x): x is string => x !== false), n = m.missingUnits.length;
  const away = phase !== "use" && phase !== "done" && n > 0 && !m.missingUnits.some((x) => x.onBoard);
  return h("section", { key: "book", class: "br-book" },
    h("header", { class: "br-cover", ...seen("book") }, h("h3", null, m.title), h("small", { ...seen("br.book_state") }, m.bookStateText)),
    h("div", { class: "br-spine", ...seen("br.small_units") }, h("div", { ...seen("br.gaps") }, h("div", { ...seen("br.open_sections") }, h("ul", null, bands(m, w))))),
    h("div", { class: "br-row br-back", ...seen("br.totals") }, h("span", { class: "br-band", "aria-hidden": "true" }, h("em", null, none.map(() => h("i", null)))), h("span", { class: "br-words" }, h("b", null, m.labels.totals), none.length > 0 ? h("span", { class: "br-tests" }, w("br.none_of", { what: none.join(", ") })) : icon(TICK))),
    away && h("p", { key: "away", class: "br-note" }, w("br.not_on_board")),
    (phase === "holes" || phase === "ready") && h("button", { key: "again", type: "button", class: "br-quiet", "data-press": m.keys.recheck.press, "aria-disabled": m.keys.recheck.off ? "true" : undefined, press: () => m.keys.recheck.go() }, m.keys.recheck.text),
    m.certRequired && h("p", { key: "cert", class: "br-cert", ...seen(m.certReady ? "br.cert_ready" : "br.cert_missing") }, h("b", null, m.labels.certTitle), h("span", null, m.certText), h("span", null, m.keys.certReport.offText)));
}

// ---- The paper that goes home ----------------------------------------------------------------------------------------------

function paper(job: OpenJob, m: ReportModel, w: Say, seen: Seen): Node0 {
  const kept = m.missingUnits.length > 0 && !m.needsGapDecision, up = onDrive(job, m), open = m.reportState === "held_back" && !m.needsGapDecision;
  // Gone on with after all: the store keeps the word "held back", but the paper lies free.
  const resting = m.handing !== "";
  const state = resting ? w("handed_in") : up ? w("on_drive") : open ? w("draft") : m.reportState ? m.reportStateText : w("br.no_report_yet"), inked = !resting && (up || (!open && ["held_back", "printed", "submitted"].includes(m.reportState)));
  // The paper itself is given: its key lies on it, and nowhere else did a key lie here before.
  const give = m.handing === "rests" ? own(m.keys.handBack, BACK) : m.handedIn ? own(m.keys.notHandedIn, BACK) : m.out && !resting && own(m.keys.handIn, GO);
  return h("article", { key: "paper", class: "br-paper" },
    h("div", { class: "br-to" }, h("h3", { ...seen("pupils") }, m.pupilName), h("p", null, `${m.title} ${w("book_report")}`),
      kept && h("p", { key: "kept", ...seen("br.gaps_accepted") }, w("br.kept_gaps", { n: m.missingUnits.length })),
      h("p", { class: "br-file" }, h("span", { ...seen("file") }, m.file || w("br.no_file")), h("span", { ...seen("version") }, m.version), h("span", { ...seen("to_drive_reports") }, m.recipientText))),
    h("div", { key: state, class: "br-state", ...seen("br.report_state") }, h("b", { class: inked ? "br-seal" : "" }, state), !m.handedIn && h("small", null, w(resting ? "br.not_stored" : "not_handed_in"))), give && h("div", { key: "give", class: "br-give" }, give));
}

const own = (k: ReportKey, sign: string): Node0 => h("button", { key: k.press, type: "button", class: "br-own", "data-press": k.press, "aria-disabled": k.off ? "true" : undefined, "aria-label": k.off ? `${k.text}. ${k.offText}` : undefined, press: k.go }, icon(sign), h("span", null, k.text));

function draw(job: OpenJob): Child {
  const m = model(job), w = wordOf(job), blocks = (job.shown?.view.pages ?? []).flatMap((p) => p.blocks);
  if (!m.loaded || blocks.length === 0) return sheets(job);
  watch(job);
  const used = new Set<number>(), seen: Seen = (word) => { const n = blocks.findIndex((b, i) => b.word === word && !used.has(i)); if (n < 0) return {}; used.add(n); return { "data-n": n }; };
  const phase = phaseOf(m), first = phase === "ready" || phase === "done", sheet = (phase !== "use" || m.reportState !== "") && paper(job, m, w, seen), after = onDrive(job, m) || m.reportState === "printed";
  return h("article", { key: "br", class: ["sheet br", phase, after && "after"].filter(Boolean).join(" ") },
    first && sheet, asked(job) && phase === "use" && h("p", { key: "ends", class: "br-ends", role: "alert" }, w("br.ends_with", { n: m.missingUnits.length })), book(m, phase, w, seen), !first && sheet);
}

// ---- The foot ----------------------------------------------------------------------------------------------------------------

function key(k: ReportKey, look: "main" | "plain", small: Child = null, go = k.go): Node0 {
  return h("button", { key: k.press, type: "button", class: look === "main" ? "yellow key main" : "plain key", "data-press": k.press, "aria-disabled": k.off ? "true" : undefined, "aria-label": k.off ? `${k.text}. ${k.offText}` : undefined, press: go },
    h("span", { class: "face" }, h("span", null, k.text), k.off ? h("small", null, k.offText) : small && h("small", null, small)));
}
/** The one act that is next lies under the thumb. While the paper may go to Drive, that is the main button of the frame, and these lie beside it. */
function hand(job: OpenJob): Child {
  const m = model(job), w = wordOf(job), k = m.keys, phase = phaseOf(m);
  if (!m.loaded || phase === "done" || onWay(job) || m.handing !== "") return null;
  const n = m.missingUnits.length, ask = (yes: boolean) => (): void => { job.typed.set("br:end-ask", yes ? "yes" : ""); job.desk.touch(); }, phone = job.desk.kind === "phone", below = lookOf(job).below;
  // Holes that he has not seen are no holes that he decides on: the same place first brings him to them.
  const first: Node0 = key({ ...k.goOn, press: "br:look", text: w("br.look_first", { n: below }), off: "", offText: "" }, "main", icon(DOWN), () => toNext(job));
  const keys: Child = phase === "use"
    ? n > 0 && below > 0 && !k.endBook.off ? first : (n > 0 && !asked(job) && !k.endBook.off ? key({ ...k.endBook, press: "br:end-ask" }, "main", null, ask(true))
      : [key(k.endBook, "main", w("br.no_way_back"), () => { ask(false)(); k.endBook.go(); }), n > 0 && !k.endBook.off && key({ ...k.endBook, press: "br:end-not", text: w("br.end_not"), off: "", offText: "" }, "plain", null, ask(false))])
    : phase === "count" ? key(k.recheck, "main")
    : phase === "holes" ? [below > 0 && !k.goOn.off ? first : key(k.goOn, "main"), m.reportState !== "held_back" && key(k.holdBack, "plain")]
    : clash(job, m) ? key(k.bumpVersion, "main")
    // Printing is the work of the PC; the foot of the phone says so.
    : !phone && key(k.print, onDrive(job, m) ? "main" : "plain");
  return keys && h("div", { key: "br-keys", class: "foot-keys br-keys" }, h("div", { class: "of-main" }, keys));
}
/** What the foot says while nothing is on its way. It names what is open, never more than the store has. */
function says(job: OpenJob, is: string): string | undefined {
  if (!["idle", "off", "kept", "confirmed"].includes(is) || (job.answer?.code && !OWN_STOPS.has(job.answer.code))) return undefined;
  const m = model(job), w = wordOf(job), n = m.missingUnits.length;
  if (!m.loaded) return undefined;
  const pc = job.desk.kind === "phone" ? `. ${w("br.print_on_pc")}` : "";
  if (m.handing !== "") return undefined;
  switch (phaseOf(m)) {
    case "use": return m.keys.endBook.off && m.keys.endBook.off !== "book_not_in_use" ? undefined : n > 0 ? w("br.say_holes", { n }) : w("br.say_whole");
    case "count": return m.filledSince > 0 ? w("br.say_filled") : m.labels.endBookWaits;
    case "holes": return m.reportState === "held_back" ? w("br.say_held", { n }) : w("br.say_decide", { n });
    case "done": return w("br.say_handed");
    case "ready": return m.reportState === "printed" ? w("br.say_printed") : onDrive(job, m) ? w("br.say_drive") + pc : is === "off" ? undefined : m.bumped ? w("br.say_version", { v: m.version }) + pc : pc ? w("br.say_ready_up") + pc : w("br.say_ready");
  }
}

const face: Face = {
  kind: "book_report",
  effects: ["drive"],
  // Another book of the same pupil has a report of its own, and its way to Drive is none of this one.
  mine: (l, input) => typeof input["report"] !== "string" || l.thing === input["report"],
  waits: (r) => r.part === "effect" && r.kind === "drive" && !["confirmed", "cancelled", "replaced"].includes(r.state),
  input: (p, row, day) => {
    if (!p) return null;
    if (row && row.part === "effect" && row.about) return { student: p.key, day, report: row.about };
    // `sql_board` does not emit finished books (`book_report` unfinished lives in `desk.unfinished`); fall back to the pupil's in-use book.
    const bookRow = p.rest.find((r) => r.part === "book");
    return bookRow ? { student: p.key, day, report: bookRow.key } : null;
  },
  draw,
  hand,
  // Its button to Drive lies in the foot only while the paper may go there, and not beside the word that it has just arrived.
  out: (job) => { const m = model(job); return m.loaded && (phaseOf(m) !== "ready" || clash(job, m) || m.handing !== "" || job.line?.state === "confirmed"); },
  says,
};

export default face;
