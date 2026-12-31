/**
 * The face of `on_the_way` (R72 to R74 of jobs.md): the slip in the book (IDEAS.md, "On the way"). Above lies the pupil's book, open, with the
 * slips that wait in it to be read once; under his thumb lies a blank one. The key that says what it is keeps it, and it goes up into the book.
 * A photo lies on the page while it is asked what it is, and the numbers of the paper are pricked below it. `model(job)` knows; this draws.
 */
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { pad } from "../views/pad.ts";
import { model, pupilOf, says, type OtwKey, type OtwModel, type OtwPhoto, type OtwSlip } from "./model/on-the-way.ts";

const TALK = "M4 4h16v12h-8l-5 4.5V16H4z", THOUGHT = "M9 18h6M10 21.5h4M12 2.5a6.3 6.3 0 0 0-3.7 11.4c.6.5.9 1.2.9 2h5.6c0-.8.3-1.5.9-2A6.3 6.3 0 0 0 12 2.5z", PHOTO = "M3 8h4.5l1.8-3h5.4l1.8 3H21v11H3zM12 10a3.3 3.3 0 1 0 .01 0";
const MIC = "M9 5.5a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5.5 10.5a6.5 6.5 0 0 0 13 0M12 17v4";
const icon = (d: string): Node0 => h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d }));

/** A key: its word is the first plain span; why it is off, or what it adds, stands small below. */
function key(k: OtwKey, cls: string, more: { sign?: string; quiet?: boolean } = {}): Node0 {
  const small = k.off ? (more.quiet ? "" : k.why) : k.small;
  return h("button", { key: k.press, type: "button", class: `${cls} key`, "data-press": k.press, "aria-pressed": k.active === undefined ? undefined : String(k.active), "aria-disabled": k.off ? "true" : undefined, "aria-label": k.off ? `${k.label}. ${k.why}` : undefined, press: () => { if (!k.off) k.run(); } },
    h("span", { class: "face" }, more.sign && icon(more.sign), h("span", null, k.label), small && h("small", null, small)));
}

/** One slip, as it lies in the book. Its age is in the paper; the tab at its end is torn off when he has read it. */
function slip(s: OtwSlip, named: boolean): Node0 {
  const pull = s.state === "lies" && !s.own;
  return h("li", { key: s.id, class: ["otw-slip", s.state, s.own && "own", s.photoSrc && "pictured"].filter(Boolean).join(" "), css: { "--old": Math.min(s.age ?? 0, 14), ...(named && s.student ? { "--who": `var(--c-${s.student}, var(--machine))` } : {}) } },
    h("div", { class: "otw-said" },
      h("p", { class: "otw-about" }, named && h("b", null, s.whose), h("b", null, s.kindLabel), h("span", null, s.ageText), (s.bookLabel || s.unitText) && h("span", null, s.bookLabel || s.unitText)),
      s.text && h("p", { class: "otw-text" }, s.text),
      s.photoSrc && s.openKey && h("button", { type: "button", class: "otw-shot", "data-press": s.openKey.press, "aria-label": `${s.kindLabel}. ${s.openKey.label}`, press: s.openKey.run }, h("img", { src: s.photoSrc, alt: "", loading: "lazy" })),
      s.says && h("p", { class: "otw-says", role: "status" }, s.says)),
    s.keys.map((k) => key(k, pull ? "otw-pull yellow" : "otw-back")));
}

function book(m: OtwModel): Node0 {
  return h("article", { key: "book", class: "sheet otw-book" },
    m.others.length > 0 && h("section", { key: "others", class: "otw-others" }, key(m.othersKey, "otw-quiet"), m.othersOpen && h("ul", null, m.others.map((s) => slip(s, true)))),
    m.slips.length === 0 ? h("p", { key: "none", class: "otw-none" }, m.emptyText) : h("ul", { key: "slips", class: "otw-slips" }, m.slips.map((s) => slip(s, false))),
    // Of another pupil and still only in his hand: it stays in sight with its key, and says whose it is.
    m.near.length > 0 && h("ul", { key: "near", class: "otw-others otw-near" }, m.near.map((s) => slip(s, true))),
    // Where the blank one will lie: said before it is kept.
    h("p", { key: "here", class: "otw-here", "data-n": 2 }, h("span", null, m.hereText)));
}

function table(job: OpenJob, m: OtwModel, p: OtwPhoto): Node0 {
  return h("article", { key: "table", class: "sheet otw-table", "data-n": 2 },
    h("figure", { key: "photo", class: `otw-photo ${p.state}${p.big ? " big" : ""}` },
      h("button", { type: "button", class: "otw-picture", "data-press": p.bigKey.press, "aria-label": `${p.label}. ${p.bigKey.label}`, "aria-expanded": String(p.big), press: p.bigKey.run }, p.url ? h("img", { src: p.url, alt: "" }) : icon(PHOTO)),
      h("figcaption", { role: "status" }, p.state !== "new" && h("b", null, p.label), h("span", null, p.says)),
      h("div", { class: "otw-off" }, p.asks && key(p.retakeKey, "otw-quiet"), p.backKey && key(p.backKey, "otw-quiet"), key(p.awayKey, "otw-quiet"))),
    p.marks && h("p", { key: "marks", class: `otw-marks ${p.marks.state}`, role: "status" }, h("b", null, job.desk.word("otw_wrong_numbers")), p.marks.list && h("i", null, p.marks.list), h("span", null, p.marks.says), p.marks.back && key(p.marks.back, "otw-quiet")),
    p.which.length > 0 && h("div", { key: "which", class: "otw-which" }, h("h3", null, job.desk.word("otw_which_paper")), p.which.map((k) => key(k, "yellow"))),
    p.padOf && h("div", { key: "pad", class: "otw-pad" }, pad(job.desk, job.typed, p.padOf), h("p", { class: "otw-ocr", "data-press": m.ocrKey.press, "aria-disabled": "true" }, h("span", null, m.ocrKey.label), h("small", null, m.ocrKey.why!))),
    p.noPaperText && h("p", { key: "nopaper", class: "otw-none" }, p.noPaperText));
}

/** A kept photo at full width: a press on it opened it, and a press on it lays it back. */
const opened = (o: NonNullable<OtwModel["open"]>): Node0 => h("article", { key: "open", class: "sheet otw-table otw-open", "data-n": 2 }, h("button", { type: "button", "data-press": o.shut.press, "aria-label": `${o.label}. ${o.shut.label}`, press: o.shut.run }, h("span", null, o.label), h("u", null, o.shut.label), h("img", { src: o.src, alt: "" })));

const draw = (job: OpenJob): Child => { const m = model(job); return m.photo ? table(job, m, m.photo) : m.open ? opened(m.open) : book(m); };

/** What lies under his thumb: whose it is, the paper, and the three keys. While a photo is asked about, these say what it shows. */
function hand(job: OpenJob): Child {
  const m = model(job), w = (code: string): string => job.desk.word(code), v = m.voice, asks = m.photo?.asks ? m.photo : null;
  // The numbers of a kept photo are still open: they have the room, and only the next photo lies under his thumb.
  if (m.photo && (m.photo.padOf || m.photo.which.length > 0) && !asks) return h("div", { key: "hand", class: "otw-hand" }, m.photoError && h("p", { key: "error", class: "otw-error", role: "alert" }, m.photoError), h("div", { key: "keys", class: "otw-keys one" }, key(m.photoKey, "plain", { sign: PHOTO })));
  return h("div", { key: "hand", "data-keeps-field": true, class: asks ? "otw-hand asks" : "otw-hand" },
    h("div", { key: "names", class: job.desk.hidden ? "otw-names hides" : "otw-names", role: "group", "aria-label": w("otw_pupil_label") }, m.names.map((n) =>
      h("button", { key: n.press, type: "button", class: n.active ? "otw-name on" : "otw-name", "data-press": n.press, "aria-pressed": String(n.active), "aria-label": n.begun ? `${n.label}, ${w("otw_begun")}` : n.label, css: n.student ? { "--who": `var(--c-${n.student}, var(--machine))`, "--on-who": `var(--on-c-${n.student}, var(--on-machine))` } : {}, press: n.run }, h("span", null, n.label), h("b", null, n.short), n.begun && h("i", { "aria-hidden": "true" })))),
    m.photoError && h("p", { key: "error", class: "otw-error", role: "alert" }, m.photoError),
    asks ? h("div", { key: "kinds", class: "otw-kinds" }, asks.kinds.map((k) => key(k, "yellow"))) : [
      v.prompt && h("div", { key: "prompt", class: "otw-prompt", role: "alert" }, h("p", null, v.notice), h("div", null, key(v.confirm, "yellow"), key(v.cancel, "plain"))),
      m.bringKey && h("div", { key: "bring" }, key(m.bringKey, "otw-quiet")),
      v.says && h("p", { key: "error2", class: "otw-error", role: "alert" }, v.says),
      h("div", { key: "blank", class: v.listening ? "otw-blank hears" : "otw-blank" },
        h("textarea", { key: m.paper, rows: 2, "data-field": "otw:text", "data-first": true, "aria-label": w("otw_summary"), placeholder: w("otw_blank"), spellcheck: "false", autocomplete: "off", value: m.text, input: m.onTextInput }),
        h("button", { key: "mic", type: "button", class: "otw-mic", "data-press": v.key.press, "aria-label": v.key.label, "aria-pressed": String(v.listening), press: v.key.run }, v.listening ? h("i", null) : icon(MIC))),
      h("div", { key: "keys", class: "otw-keys" }, key(m.talkKey, "yellow", { sign: TALK, quiet: m.talkKey.off !== "talk_needs_pupil" }), key(m.thoughtKey, "yellow main", { sign: THOUGHT, quiet: true }), key(m.photoKey, "yellow", { sign: PHOTO })),
    ]);
}

const face: Face = {
  kind: "on_the_way", of: "both", saves: true, bare: true,
  // Nothing waits for a slip (R74): it only sticks out of the round key.
  waits: () => false,
  round: (r) => r.part === "note" || r.part === "photo",
  about: pupilOf, says, draw, hand,
  input: (p, _row, day) => (p ? { student: p.key, day } : { day }),
};
export default face;
