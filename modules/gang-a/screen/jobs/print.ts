/**
 * The face of `print` (R38 to R44, R90 of jobs.md): the machine stands between what is still to come and what has come. Before the press the
 * sheets stand behind it, just as they will come out; what came out lies in front of it. All that is known stands in `model/print.ts`.
 */
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { isOut, lies, model, printed, printRest, type FileModel, type KeyModel, type PrinterModel, type PrintModel } from "./model/print.ts";

const DRIVE = "M4 6h6l2 3h8v11H4zM12 18v-6M9.5 14.2L12 11.7l2.5 2.5";
const PRINTER = "M7 9V3h10v6M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2M7 14h10v7H7z";
const why = (job: OpenJob, k: KeyModel): string | undefined => (k.off ? `${k.text}. ${job.desk.word(k.off)}` : undefined);
/** A yellow key, or a quiet one beside it. */
const key = (job: OpenJob, k: KeyModel, cls = "yellow key"): Node0 =>
  h("button", { key: k.id, type: "button", class: cls, "data-press": k.id, "aria-disabled": k.off ? "true" : undefined, "aria-label": why(job, k), press: () => { if (!k.off) k.go(); } }, h("span", { class: "face" }, h("span", null, k.text)));

/** Edges of the sheets below the first: true up to nine, then the figure alone says it. */
const edges = (n: number): string => Array.from({ length: Math.min(9, n - 1) }, (_, i) => `${(i + 1) * 3}px ${(i + 1) * -3}px 0 -0.5px #f3f0e6, ${(i + 1) * 3}px ${(i + 1) * -3}px 0 0.5px #75807f`).join(", ") || "none";
function paper(job: OpenJob, m: PrintModel, o: { src: string; sheets: number; title: string; answer: boolean; at?: number }): Node0 {
  const { desk } = job, at = o.at ?? 0;
  return h("div", { key: `paper:${at}`, class: at === m.top || o.at === undefined ? "pr-stack front" : "pr-stack", css: { "--i": at, "z-index": 50 - Math.abs(at - m.top), "box-shadow": edges(o.sheets) } },
    h("div", { class: "sheet pr-paper" },
      o.src !== "" && h("img", { src: o.src, alt: `${desk.word("print.first_page")}: ${o.title}` }),
      o.answer && h("b", { class: "pr-band" }, desk.word("print.answer_mark")),
      // The corner is turned over: the back is printed, or it is bare.
      h("i", { class: m.sides === "one-sided" ? "pr-corner bare" : "pr-corner", "aria-hidden": "true" })));
}
const stand = (job: OpenJob, m: PrintModel, sheets: (f: FileModel) => number, each = false): Node0 =>
  h("div", { class: "pr-stand", css: { "--n": Math.max(1, m.files.length) } }, h("div", { class: "pr-hold" },
    m.files.length ? m.files.map((f) => { const n = sheets(f); return n > 0 && paper(job, m, { src: f.previewUrl, sheets: n, title: f.title, answer: f.isAnswer, at: f.index }); }) : h("div", { class: "pr-stack none" }),
    // How many lie in each pile, where there are several: above all papers, so that none hides the figure of another.
    each && m.files.length > 1 && m.files.map((f) => sheets(f) > 0 && h("b", { key: `each:${f.index}`, class: "pr-each", css: { "--i": f.index } }, String(sheets(f))))));

/**
 * Where each block of the view stands in this drawing, by its number (contract R49): what he approves counts as seen only where it is
 * truly drawn, so nothing here says "the last one".
 */
type Marks = (word: string) => number | undefined;
const marksOf = (job: OpenJob): Marks => { const all = (job.shown?.view.pages ?? []).flatMap((p) => p.blocks).map((b) => ("word" in b ? b.word : "")); return (word) => { const i = all.indexOf(word); return i < 0 ? undefined : i; }; };

/** Which papers: one by its name; of several each can be drawn to the front. */
function names(job: OpenJob, m: PrintModel): Child {
  if (m.files.length < 2) return m.files.map((f) => h("strong", { class: "pr-title" }, f.title));
  return h("ul", { class: "pr-names" }, m.files.map((f) => h("li", { key: `f:${f.index}` }, h("button", { type: "button", "data-press": `paper:${f.index}`, "aria-pressed": String(f.index === m.top), press: () => { job.typed.set("top", String(f.index)); job.desk.touch(); } }, h("strong", null, m.order[0]?.[f.index] !== undefined && h("i", { class: "pr-letter" }, m.order[0][f.index]!), f.title), h("small", null, f.isAnswer ? `${job.desk.word("print.answer_mark")}, ${f.pagesText}` : f.pagesText)))));
}
const count = (job: OpenJob, n: number | null): string => (n === null ? "?" : n === 1 ? job.desk.word("sheet_1") : job.desk.word("sheets_n", { n }));

/** Behind the machine: what is still to come. */
function feeder(job: OpenJob, m: PrintModel, at: Marks): Node0 {
  const w = (c: string): string => job.desk.word(c), s = m.short;
  if (s) {
    const gaps = s.papers.filter((x) => x.left > 0);
    return h("section", { key: "feeder", class: "pr-feeder", "data-n": at("files") }, h("div", { class: "pr-stand", css: { "--n": 1 } }, h("div", { class: "pr-hold" }, paper(job, m, { src: s.previewUrl, sheets: s.left ?? 1, title: gaps[0]?.title ?? m.files[0]?.title ?? "", answer: m.files[gaps[0]?.index ?? 0]?.isAnswer === true }))),
      // Only what is missing stands here: the papers that are whole lie in the tray.
      h("div", { class: "pr-words" }, m.files.length < 2 || gaps.length === 0 ? names(job, m) : h("ul", { class: "pr-gaps" }, gaps.map((x) => h("li", { key: `g:${x.index}` }, h("strong", { class: "pr-title" }, x.title), gaps.length > 1 && h("small", null, count(job, x.left))))), h("p", { class: "pr-said" }, h("b", { class: "pr-count" }, count(job, s.left)), h("span", null, w("print.left"))), m.rest && key(job, m.rest)));
  }
  if (m.upload) {
    return h("section", { key: "feeder", class: "pr-feeder", "data-n": at("files") }, stand(job, m, (f) => f.sheets), h("div", { class: "pr-words" }, names(job, m), h("p", { class: "pr-count" }, m.totalPages === null ? "?" : m.totalPages === 1 ? w("print.page_1") : job.desk.word("print.pages_n", { n: m.totalPages }))));
  }
  const total = m.stage === "set" ? m.totalSheets : job.line?.sheets_total || m.totalSheets;
  return h("section", { key: "feeder", class: "pr-feeder", "data-n": at("files") }, stand(job, m, (f) => f.sheets),
    h("div", { class: "pr-words" }, names(job, m),
      m.loaded && h("p", { class: "pr-count", "data-n": at("sheets") }, m.stage === "unsure" ? `? / ${count(job, total)}` : count(job, total)),
      m.loaded && h("p", null, m.stage === "unsure" ? w("print.unsure") : m.stage === "in" ? w("print.in_machine") : m.totalPages === null ? "" : m.totalPages === 1 ? w("print.page_1") : job.desk.word("print.pages_n", { n: m.totalPages }))));
}

/** One of two or three places in a groove: the steel cap lies on the one that holds. */
const groove = (job: OpenJob, label: string, keys: readonly KeyModel[], cannot: (k: KeyModel) => boolean): Node0 =>
  h("div", { class: "pr-groove", role: "group", "aria-label": label }, keys.map((k) => h("button", { key: k.id, type: "button", class: cannot(k) ? "cannot" : undefined, "data-press": k.id, "aria-pressed": String(k.selected === true), "aria-disabled": k.off ? "true" : undefined, "aria-label": why(job, k), press: () => { if (!k.off && !k.selected) k.go(); } }, h("span", null, k.text))));

/** The sets as they will come out, each paper by its letter (R100). Beyond some two dozen sheets of it the figure of the copies says the rest. */
function order(job: OpenJob, m: PrintModel): Node0 {
  const word = job.desk.word("print.order"), sets = m.order.slice(0, Math.max(1, Math.floor(24 / m.order[0]!.length)));
  return h("div", { key: "order", class: "pr-order" }, h("small", null, word),
    h("div", { class: "pr-sets-row", role: "img", "aria-label": `${word}: ${m.order.map((s) => s.join(" ")).join(", ")}` }, sets.map((s) => h("span", { class: "pr-set" }, s.map((l) => h("i", null, l)))), sets.length < m.order.length && h("b", null, "…")));
}

/** The one slip on the machine: why it does not go so, else what is not as usual. In the usual case there is none. */
function slip(job: OpenJob, m: PrintModel, at: Marks): Child {
  const w = (c: string): string => job.desk.word(c);
  if (m.stage === "out" || m.stage === "short") return null;
  if (m.crossed.length) return h("div", { key: "slip", class: "pr-slip stops" }, h("p", null, m.crossed.map((x) => h("b", null, x.text)), m.bound && h("small", null, w("print.rest_same"))), m.crossed.map((x) => x.key && key(job, x.key)));
  if (m.stop) return h("div", { key: "slip", class: "pr-slip stops" }, h("p", null, h("b", null, m.stop.text)), m.stop.key && key(job, m.stop.key));
  if (!m.unusual.length && !m.waits) return null;
  return h("div", { key: "slip", class: m.answerOnly ? "pr-slip stops" : "pr-slip", "data-n": at("print_once_more") }, h("p", null, m.waits && h("b", { class: "pr-waits" }, m.waits), m.unusual.length > 0 && [h("small", null, w("print.unusual")), h("b", null, m.unusual.join(" · "))]),
    m.open && (m.never ? key(job, m.never, "plain key") : m.oneCopy ? key(job, m.oneCopy) : m.asUsual && key(job, m.asUsual, "plain key")));
}
const about = (p: PrinterModel): string => [...p.lacks, ...p.ink.map((i) => i.text)].join(", ");
/** Where the machine stood, the folder of the pupil: the paper goes in there and none comes out. */
function folder(job: OpenJob, m: PrintModel, up: NonNullable<PrintModel["upload"]>, at: Marks): Node0 {
  return h("section", { key: "machine", class: "pr-machine pr-folder", "aria-label": job.desk.word("print.drive") }, slip(job, m, at),
    h("div", { key: "who", class: "pr-who", "data-n": at("to_drive_papers") },
      h("div", { class: "pr-plate" }, h("strong", null, job.desk.word("print.drive")), h("small", null, up.text)), up.back && key(job, up.back, "plain key")),
    h("p", { key: "way", class: "pr-file" }, h("span", { "data-n": at("pupils") }, up.pupil), " ", h("span", { "data-n": at("file") }, up.title), " ", h("span", { "data-n": at("version") }, `(${up.version}).pdf`)));
}
function machine(job: OpenJob, m: PrintModel, at: Marks): Node0 {
  const w = (c: string): string => job.desk.word(c), p = m.printerCard, cannot = (k: KeyModel): boolean => (k.id === "color:color" ? p?.color === false : k.id !== "sides:one-sided" && k.id.startsWith("sides:") && p?.twoSided === false);
  return h("section", { key: "machine", class: ["pr-machine", (!p || p.state === "away") && m.loaded && "dead"].filter(Boolean).join(" "), "aria-label": w("print") }, h("i", { class: "pr-mouth", "aria-hidden": "true" }),
    slip(job, m, at),
    h("div", { key: "who", class: "pr-who", "data-n": at("printer") },
      h("div", { class: "pr-plate" }, h("strong", { "data-n": at("printer_name") }, m.loaded && m.printerId === "" ? w("print.no_printers") : m.printerName), h("small", null, m.stage === "set" ? p && [h("i", { class: "pr-lamp", "aria-hidden": "true" }), p.state === "ready" ? [w("print.state_ready"), about(p)].filter(Boolean).join(", ") : about(p) || w("print.state_busy")] : m.way)),
      m.stage === "set" && (m.drive || (m.open && m.others.length > 0)) && h("div", { class: "pr-others", role: "group", "aria-label": w("print.others") }, m.open && m.others.map((o) => h("button", { key: o.key.id, type: "button", class: "pr-other", "data-press": o.key.id, "aria-disabled": o.key.off ? "true" : undefined, "aria-label": why(job, o.key), press: () => { if (!o.key.off) o.key.go(); } },
        h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: PRINTER })), h("span", null, o.printer.name, o.printer.lacks.length > 0 && h("small", null, o.printer.lacks.join(", "))))),
        m.drive && h("button", { key: m.drive.id, type: "button", class: "pr-other", "data-press": m.drive.id, "aria-disabled": m.drive.off ? "true" : undefined, "aria-label": why(job, m.drive), press: m.drive.go }, h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: DRIVE })), h("span", null, m.drive.text)))),
    // Once it has gone in, only what was asked for is said: how the printer stands now, nobody has read.
    m.stage === "set" && h("div", { key: "way", class: "pr-way", "data-n": at("print_way") }, m.open && m.loaded && !m.bound ? [
      groove(job, w("print.color_label"), m.colorKeys, cannot), groove(job, w("print.sides_label"), m.sidesKeys, cannot),
      h("div", { class: "pr-copies", role: "group", "aria-label": w("print.copies_label") }, h("button", { type: "button", "data-press": m.copyKeys.less.id, "aria-label": why(job, m.copyKeys.less) ?? m.copyKeys.less.text, "aria-disabled": m.copyKeys.less.off ? "true" : undefined, press: m.copyKeys.less.go }, "−"), h("output", null, m.copies === 1 ? w("print.copy_1") : job.desk.word("print.copies_n", { n: m.copies })), h("button", { type: "button", "data-press": m.copyKeys.more.id, "aria-label": why(job, m.copyKeys.more) ?? m.copyKeys.more.text, "aria-disabled": m.copyKeys.more.off ? "true" : undefined, press: m.copyKeys.more.go }, "+")),
      m.setsKey && h("button", { key: m.setsKey.id, type: "button", class: "pr-sets", "data-press": m.setsKey.id, "aria-pressed": String(m.setsKey.selected === true), "aria-disabled": m.setsKey.off ? "true" : undefined, "aria-label": why(job, m.setsKey), press: m.setsKey.go }, h("span", null, m.setsKey.text)),
    ] : m.loaded && h("p", null, m.way)),
    m.stage === "set" && m.order.length > 0 && order(job, m),
    m.counted.length > 0 && h("div", { key: "counted", class: "pr-counted", "data-n": at("came_out_before") }, m.counted.map((x) => h("p", null, x))),
    m.stage === "unsure" && m.drive && h("button", { key: "drive", type: "button", class: "pr-drive", "data-press": m.drive.id, "aria-disabled": "true", "aria-label": why(job, m.drive), press: () => {} }, h("span", null, m.drive.text), h("small", null, w(m.drive.off!))));
}

/** In front of the machine: what came out. */
function tray(job: OpenJob, m: PrintModel): Node0 {
  if (!m.out) return h("div", { key: "tray", class: "pr-tray empty", "aria-hidden": "true" });
  const n = m.out.sheets, papers = m.short?.papers ?? [], known = n !== null && (m.stage === "out" || papers.length === m.files.length);
  return h("section", { key: "tray", class: "pr-tray" }, stand(job, m, (f) => (!known ? 1 : m.stage === "short" ? papers[f.index]!.out : f.sheets), known),
    h("div", { class: "pr-words" }, m.stage === "out" && names(job, m), h("p", { class: "pr-said" }, h("b", { class: "pr-count" }, count(job, n)), h("span", null, m.out.text)), m.again && key(job, m.again, "plain key")));
}

function drawPrint(job: OpenJob): Child {
  const m = model(job), at = marksOf(job);
  return h("div", { key: "print", class: `pr pr-${m.stage}${m.crossed.length || m.stop ? " stuck" : ""}${m.answerInside ? " answers" : ""}`, "data-color": m.color },
    m.stage !== "out" && feeder(job, m, at), m.upload ? folder(job, m, m.upload, at) : machine(job, m, at), tray(job, m));
}

const face: Face = {
  kind: "print",
  sign: PRINTER,
  of: "both",
  effects: ["print", "drive"],
  waits: (r, day) =>
    (r.part === "paper" && (r.state === "chosen" || r.state === "on_lms") && (!r.day || !day || r.day <= day))
    || (r.part === "effect" && (r.kind === "print" || r.kind === "drive" && !r.key.startsWith("unfinished:") && !/[|]/.test(r.about)) && !["confirmed", "cancelled", "replaced"].includes(r.state)),
  input: (p, row, day) => {
    if (!row) return null;
    if (row.part === "paper") {
      if (row.day && day && row.day > day) return null;
      const subject = p?.key ?? row.student;
      return { subject, ...(p ? { student: p.key } : {}), day: row.day || day, thing: row.key, paper: row.key };
    }
    if (row.part === "effect" && (row.kind === "print" || row.kind === "drive")) {
      const subject = p?.key ?? row.student;
      return { subject, ...(p ? { student: p.key } : {}), day: row.day || day, thing: row.about || row.key, effect: row.key };
    }
    return null;
  },
  mine: (l, input) => {
    if (typeof input["rest_of"] === "string" && l.effect === input["rest_of"]) return false;
    if (typeof input["effect"] === "string") return l.effect === input["effect"];
    return typeof input["thing"] !== "string" || l.thing === "" || l.thing === input["thing"];
  },
  out: (job) => isOut(job) || lies(job),
  // "One more set" is for the press that follows it; a drawer that he closed and opens again asks for nothing.
  screenOnly: ["again"],
  rest: (job) => { const l = printed(job) ?? job.line; return l?.kind === "print" ? { word: "print_the_rest", go: printRest(job, l) } : null; },
  // Beside the button stands what will come and from where, so that he who looks at nothing else has read it.
  says: (job, is) => {
    if (job.stopped || !job.answer) return undefined;
    // A line of Drive in the tool of the printer: never may it look like a paper that is about to come out.
    if (job.line?.kind === "drive") return is === "queued" || is === "counting" || is === "sending" ? job.desk.word("print.drive_going") : is === "confirmed" ? job.desk.word("print.drive_there") : undefined;
    const m0 = model(job);
    const l = isOut(job) ? printed(job) : undefined, short = l?.state === "refused" && l.sheets_out !== undefined ? job.desk.word("print.short_n", { n: l.sheets_out, of: l.sheets_total }) : undefined;
    // Sheets lie there: "Not sent" would be untrue.
    if (is === "refused" && l && l === job.line) return short ?? job.desk.word("print.came_unknown");
    if (is !== "idle" && !(l && (is === "off" || is === "pc"))) return undefined;
    if (job.line?.state === "cancelled" && !m0.upload) return undefined;
    if (m0.upload) return m0.stop?.text ?? m0.upload.text;
    if (l) return short ?? job.desk.word("print.out_already");
    const off = job.shown?.view.presses[0]?.off, m = m0;
    // The service names what stops it at the button alone; "comes out of" would be untrue then.
    if (off) return m.stop?.text ?? (m.crossed[0]?.text || job.desk.word(off));
    const what = [m.never ? job.desk.word("print.once") : "", m.answerOnly ? job.desk.word("print.answer_mark") : "", m.color === "color" && m.sides === "two-sided-long-edge" && m.copies === 1 ? "" : m.way].filter(Boolean).join(", ");
    return what ? job.desk.word("print.comes_so", { printer: m.printerName, what }) : job.desk.word("print.comes", { printer: m.printerName });
  },
  draw: drawPrint,
};

export default face;
