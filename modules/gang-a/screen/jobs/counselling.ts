/**
 * The face of `counselling` (R65 to R68, R84 of jobs.md): the cards in the rack (IDEAS.md, "Counselling"). What is still to be said stands up
 * in the rack; pushed in, a card lies level in its slot and is said, and the same place gives it back. Before the call the strips of the record
 * lie under the rack, and a press makes a card of one; during the call the paper for what comes of it lies there; afterwards the paper alone.
 * It only draws: what is known and what a press does stands in model/counselling.ts.
 */
import { h, type Child, type Node0 } from "../dom.ts";
import { sheets, type Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { bar } from "../views/foot.ts";
import { icon } from "../views/plate.ts";
import { dayText } from "../views/remind.ts";
import { arrived, model, type TalkCard, type TalkKey, type TalkModel, type TalkPart, type TalkPartLine } from "./model/counselling.ts";

const TICK = "M5 13l4 4L19 7", UP = "M12 19V6M6 11l6-6 6 6", PEN = "M4 20l1-4L16 5l3 3L8 19l-4 1M14 7l3 3", OFF = "M6 6l12 12M18 6L6 18";
/** So many lines of a part are seen without asking: the newest. */
const NEWEST = 3;
type Phase = "before" | "call" | "after";
type Say = (code: string, fill?: Readonly<Record<string, string | number>>) => string;
/** The number of the block of the view that is shown here, so that it counts as seen where he really sees it (contract R49). */
type Seen = (word: string) => { "data-n"?: number };

const phaseOf = (m: TalkModel): Phase => (m.status === "none" ? "before" : m.status === "prepared" ? "call" : "after");
const flip = (job: OpenJob, key: string): void => { job.typed.set(key, job.typed.get(key) === "yes" ? "" : "yes"); job.desk.touch(); };
const isOpen = (job: OpenJob, key: string): boolean => job.typed.get(key) === "yes";
/** He corrects a result that the store has. */
const fixing = (job: OpenJob, m: TalkModel): boolean => m.status === "held" && (isOpen(job, "talk:fix") || m.resultText !== m.resultKept || m.promiseChanged);
/** The call opens at its first card, wherever the preparation was scrolled to. */
const lastPhase = new WeakMap<OpenJob, Phase>();
function toTop(job: OpenJob, phase: Phase): void {
  const was = lastPhase.get(job);
  lastPhase.set(job, phase);
  if (was !== undefined && was !== phase) globalThis.requestAnimationFrame?.(() => globalThis.document?.querySelector(".drawer.counselling .inside")?.scrollTo(0, 0));
}

function key(k: TalkKey, look: "main" | "plain", text = k.text, small: Child = null): Node0 {
  return h("button", { key: k.press, type: "button", class: look === "main" ? "yellow key main" : "plain key", "data-press": k.press, "aria-disabled": k.off ? "true" : undefined, "aria-label": k.off ? `${text}. ${k.offText}` : undefined, press: () => k.go() },
    h("span", { class: "face" }, h("span", null, text), k.off ? h("small", null, k.offText) : small && h("small", null, small)));
}
const quiet = (id: string, text: Child, press: () => void, more: Record<string, unknown> = {}): Node0 => h("button", { key: id, type: "button", class: "tk-quiet", "data-press": id, ...more, press }, text);

// ---- The rack ----------------------------------------------------------------------------------------------------------

const origin = (job: OpenJob, c: TalkCard, w: Say): string => (c.from === "left" ? w("talk.from_left") : c.from === "promise" && c.said ? w("talk.from_promise_home") : c.from === "promise" ? w("talk.from_promise", { day: c.day ? dayText(job.desk, c.day) : w("talk.day_unknown") }) : c.from === "stuck" ? w("talk.from_stuck") : "");
function card(job: OpenJob, m: TalkModel, c: TalkCard, phase: Phase, w: Say): Node0 {
  const from = origin(job, c, w), words = h("span", { class: "tk-words" }, from && h("small", null, from), h("b", null, c.text));
  if (phase === "before") return h("li", { key: c.text }, h("div", { class: "tk-card" }, words, c.kept && h("button", { type: "button", class: "tk-kept", "data-press": `kept:${c.index}`, "aria-label": `${w("talk.promise_kept")}: ${c.text}`, press: c.kept }, w("talk.promise_kept")), c.own && h("button", { type: "button", class: "tk-out", "data-press": `out:${c.index}`, "aria-label": `${w("talk.take_out")}: ${c.text}`, press: c.drop }, icon(OFF))));
  return h("li", { key: c.text }, h("button", { type: "button", class: c.said ? "tk-card key-card said" : "tk-card key-card", "data-press": c.press, "aria-pressed": String(c.said), "aria-label": `${c.text}. ${c.said ? m.labels.cardSaid : m.labels.cardLeft}`, press: () => m.toggleCard(c.index) }, words, c.said && icon(TICK)));
}
function rack(job: OpenJob, m: TalkModel, phase: Phase, w: Say, seen: Seen): Node0 {
  const left = m.cards.filter((c) => !c.said).length;
  return h("section", { key: "rack", class: `tk-rack ${phase}`, "aria-label": m.labels.cards, ...seen("talk.part_points") },
    h("h3", null, phase === "before" ? w("talk.part_points") : left > 0 ? w("talk.still_n", { n: left }) : m.cards.length > 0 ? w("talk.all_said") : m.labels.noCards),
    m.cards.length > 0 && h("ul", null, m.cards.map((c) => card(job, m, c, phase, w))),
    m.noHeading && h("p", { key: "heading", class: "tk-none", role: "status" }, w("talk.no_heading")),
    m.cards.length === 0 && phase === "before" && !m.noHeading && h("p", { class: "tk-none" }, w("talk.none_picked")),
    h("div", { key: "add", class: "tk-add" },
      h("input", { type: "text", autocomplete: "off", "data-field": "new_card", "aria-label": m.keys.addCard.text, placeholder: m.labels.cardAddPlaceholder, value: m.newCardText, input: m.setNewCard }),
      m.newCardText.trim() !== "" && key(m.keys.addCard, "main")));
}

// ---- What is stored, as strips ------------------------------------------------------------------------------------------

function strip(job: OpenJob, x: TalkPartLine, phase: Phase, w: Say): Node0 {
  const day = x.day ? dayText(job.desk, x.day) : w("talk.day_unknown"), inside = [h("small", { class: "tk-day" }, day), h("span", { class: "tk-what" }, x.text), x.value && h("b", { class: x.muted ? "tk-came muted" : "tk-came" }, x.value)];
  return h("li", { key: x.press }, h("button", { type: "button", class: x.picked ? "tk-strip up" : "tk-strip", "data-press": x.press, "aria-pressed": String(x.picked), "aria-label": `${day}, ${x.text}${x.value ? `, ${x.value}` : ""}. ${w(x.picked ? "talk.is_card" : "talk.make_card")}`, press: x.pick }, inside, h("i", { class: "tk-knob" }, icon(x.picked ? TICK : UP))));
}
function facts(job: OpenJob, m: TalkModel, phase: Phase, w: Say, seen: Seen): Node0 {
  const part = (p: TalkPart): Node0 => {
    const id = `more:${p.key}`, all = isOpen(job, id), rest = p.lines.length - NEWEST, lines = all || rest < 2 ? p.lines : p.lines.slice(0, NEWEST);
    return h("div", { key: p.key, class: "tk-part", ...seen(`talk.part_${p.key}`) }, h("h4", null, p.title),
      lines.length === 0 ? h("p", { class: "tk-none" }, p.emptyText) : h("ul", null, lines.map((x) => strip(job, x, phase, w))),
      rest >= 2 && quiet(id, all ? w("talk.fewer") : w("talk.more_n", { n: rest }), () => flip(job, id), { "aria-expanded": String(all) }));
  };
  return h("section", { key: "facts", class: "tk-facts" }, h("p", { class: "tk-how" }, w("talk.press_to_card")), m.parts.filter((p) => p.key !== "purpose" && p.key !== "points").map(part));
}

// ---- Before the call ------------------------------------------------------------------------------------------------------

function before(job: OpenJob, m: TalkModel, w: Say, seen: Seen): Child {
  const writing = isOpen(job, "talk:write") || m.formBytes > m.formLimit;
  return [
    h("label", { key: "purpose", class: "tk-purpose", ...seen("purpose") }, h("span", null, m.labels.purpose), h("input", { type: "text", autocomplete: "off", "data-field": "purpose", placeholder: m.labels.purposePlaceholder, value: m.purpose, input: m.setPurpose })),
    rack(job, m, "before", w, seen),
    !writing && facts(job, m, "before", w, seen),
    h("section", { key: "whole", class: "tk-whole" },
      quiet("talk:write", [icon(PEN), w(writing ? "talk.write_done" : "talk.write")], () => flip(job, "talk:write"), { "aria-expanded": String(writing) }),
      m.formDropped > 0 && h("p", { key: "cut" }, w("talk.form_cut", { n: m.formDropped })),
      writing && [h("textarea", { key: "form", rows: 14, "data-field": "form", "aria-label": m.labels.form, value: m.formText, spellcheck: "false", input: m.setForm }), room(m.formBytes, m.formLimit, m.labels.room),
        m.formOwn && quiet("talk:fill", m.keys.fill.text, () => m.keys.fill.go())]),
  ];
}
/** How much more fits: said once it matters. */
const room = (n: number, of: number, word: string): Child => n > of * .7 && h("p", { key: "room", class: n > of ? "room over" : "room" }, bar(n, of), `${word} ${n} / ${of}`);

// ---- During the call --------------------------------------------------------------------------------------------------------

function promise(job: OpenJob, m: TalkModel, w: Say): Node0 {
  return h("div", { key: "promise", class: m.promiseText.trim() ? "tk-promise made" : "tk-promise" },
    h("label", null, h("span", null, m.status === "held" && m.promiseText !== "" && !m.promiseChanged ? w("talk.promise_stands") : m.labels.promiseLabel), h("input", { type: "text", autocomplete: "off", "data-field": "promise_text", placeholder: w("talk.promise_what"), value: m.promiseText, input: m.setPromiseText })),
    h("label", { class: "tk-due" }, h("span", null, m.labels.promiseDue, m.promiseDue && h("b", null, dayText(job.desk, m.promiseDue))), h("input", { type: "date", "data-field": "promise_due", value: m.promiseDue, input: m.setPromiseDue })));
}
const paper = (m: TalkModel): Child => [h("textarea", { key: "result", rows: 5, "data-field": "result", "aria-label": m.labels.result, placeholder: m.labels.resultPlaceholder, value: m.resultText, input: m.setResult }), room(m.resultBytes, m.resultLimit, m.labels.room)];
function call(job: OpenJob, m: TalkModel, w: Say, seen: Seen): Child {
  const open = isOpen(job, "talk:facts");
  return [
    h("div", { key: "call", class: "tk-call" }, rack(job, m, "call", w, seen),
      h("section", { key: "pad", class: "tk-pad", ...seen("result") }, h("h3", null, w("talk.what_came")), paper(m), promise(job, m, w))),
    h("section", { key: "look", class: "tk-look" }, quiet("talk:facts", [w("talk.look_up"), h("small", null, [m.purpose, m.formDay && w("talk.form_from", { day: dayText(job.desk, m.formDay) })].filter(Boolean).join(" · "))], () => flip(job, "talk:facts"), { "aria-expanded": String(open), ...seen("purpose") }), open && facts(job, m, "call", w, seen)),
  ];
}

// ---- After it ------------------------------------------------------------------------------------------------------------------

function after(job: OpenJob, m: TalkModel, w: Say, seen: Seen): Child {
  const fix = fixing(job, m), done = m.status === "closed", list = (id: string, title: string, lines: TalkModel["leftOver"], word: string): Child => lines.length > 0 && h("div", { key: id, class: "tk-next", ...seen(word) }, h("h4", null, title), h("ul", null, lines.map((x) => h("li", { key: x.key }, x.text, id === "promises" && [x.day && h("b", null, dayText(job.desk, x.day)), h("button", { type: "button", class: "tk-kept", "data-press": `promise-kept:${x.key}`, "aria-label": `${w("talk.promise_kept")}: ${x.text}`, press: () => m.promiseKept(x.key) }, w("talk.promise_kept"))]))));
  return [
    h("section", { key: "result", class: "tk-result", ...seen("result") }, h("h3", null, w("talk.what_came")),
      fix ? [paper(m), promise(job, m, w)] : h("p", { key: "text", class: "tk-text" }, m.resultKept || m.resultText),
      !fix && h("div", { key: "row", class: "tk-row" }, h("div", { class: "tk-seal" }, h("b", null, w(done ? "talk.status_closed" : "talk.seal")), m.enteredOn && h("small", null, w("talk.entered_on", { day: dayText(job.desk, m.enteredOn) }))),
        !done && quiet("talk:fix", [icon(PEN), w("talk.fix")], () => flip(job, "talk:fix")))),
    m.copyManual && h("section", { key: "hand", class: "tk-hand" }, h("h4", null, m.labels.copyByHand), h("textarea", { rows: 4, readonly: "true", "data-field": "copy_manual", "aria-label": m.labels.copyByHand, value: m.copyText })),
    list("left", w("talk.next_first"), m.leftOver, "talk.left_over"),
    list("promises", m.labels.promises, m.promises, "talk.promises"),
  ];
}

function draw(job: OpenJob): Child {
  const m = model(job), w: Say = (code, fill) => job.desk.word(code, fill), phase = phaseOf(m), used = new Set<number>(), blocks = (job.shown?.view.pages ?? []).flatMap((p) => p.blocks);
  if (!m.loaded) return sheets(job);
  const seen: Seen = (word) => { const n = blocks.findIndex((b, i) => b.word === word && !used.has(i)); if (n < 0) return {}; used.add(n); return { "data-n": n }; };
  toTop(job, phase);
  return h("article", { key: "talk", class: `sheet tk ${phase}${phase === "after" && fixing(job, m) ? " fixing" : ""}` }, phase === "before" ? before(job, m, w, seen) : phase === "call" ? call(job, m, w, seen) : after(job, m, w, seen));
}

/** The one act that is next lies at one place under the thumb; what may also be done stands beside it as an outline. */
function hand(job: OpenJob): Child {
  const m = model(job), w: Say = (code, fill) => job.desk.word(code, fill), k = m.keys, left = m.cards.filter((c) => !c.said).length;
  if (!m.loaded) return null;
  const write = (): Node0 => h("button", { key: "talk:pen", type: "button", class: "yellow key main", "data-press": "talk:pen", press: () => { const e = globalThis.document?.querySelector<HTMLElement>('.tool-drawer [data-field="result"]'); e?.scrollIntoView({ block: "center" }); e?.focus(); } }, h("span", { class: "face" }, h("span", null, w("talk.write_result"))));
  const keys: Child = m.status === "none" ? key(k.prepare, "main", undefined, w("talk.then_cards"))
    : m.status === "prepared" ? (m.resultText.trim() === "" && !k.result.off.startsWith("kept") && k.result.off === "text_empty" ? write() : key(k.result, "main", undefined, left > 0 ? w("talk.goes_on_n", { n: left }) : null))
    : m.status === "closed" ? key(k.copy, "plain")
    : fixing(job, m) ? [key({ ...k.result, go: () => { job.typed.delete("talk:fix"); k.result.go(); } }, "main", w("talk.keep_fixed")), h("button", { key: "talk:unfix", type: "button", class: "plain key", "data-press": "talk:unfix", press: () => { job.typed.delete("talk:fix"); for (const x of ["result", "promise_text", "promise_due"]) delete job.edits[x]; job.set({}); } }, h("span", { class: "face" }, h("span", null, w("talk.leave_it"))))]
    : m.enteredOn ? [key(k.close, "main"), key(k.copy, "plain")]
    : m.copied ? [key(k.entered, "main"), key(k.copy, "plain", w("talk.copy_again")), key(k.close, "plain")]
    : [key(k.copy, "main", undefined, w("talk.for_the_app")), key(k.entered, "plain"), key(k.close, "plain")];
  return h("div", { key: "tk-keys", class: "foot-keys tk-keys" }, h("div", { class: "of-main" }, keys));
}
/** What the foot says: how far the talk is, never more than the store has. The words of a press on its way stay those of the frame. */
function says(job: OpenJob, is: string): string | undefined {
  if (!["idle", "off", "kept", "making"].includes(is)) return undefined;
  const m = model(job), w: Say = (code, fill) => job.desk.word(code, fill);
  if (!m.loaded) return undefined;
  if (m.status === "none") return m.keys.prepare.off === "being_kept" ? undefined : m.keys.prepare.off && m.keys.prepare.off !== "being_made_ready" ? m.keys.prepare.offText : w("talk.say_none");
  if (m.status === "prepared") return w(m.resultText.trim() ? "talk.say_unsaved" : "talk.say_prepared");
  if (fixing(job, m)) return w("talk.say_fixing");
  return m.status === "closed" ? w("talk.status_closed") : m.enteredOn ? w("talk.say_entered") : m.copied ? w("talk.say_copied") : w("talk.say_held");
}

const face: Face = {
  kind: "counselling",
  // `sql_board` emits no `counseling` rows yet, so opening from the shelf passes pupil and day.
  waits: () => false,
  input: (p, _row, day) => (p ? { student: p.key, day } : null),
  draw,
  hand,
  says,
  arrived,
  unfinished: (job) => { const m = model(job); return m.loaded && m.status !== "closed" && m.resultText.trim() !== "" && m.resultText !== m.resultKept ? job.desk.word("talk.unsaved_short") : null; },
};

export default face;
