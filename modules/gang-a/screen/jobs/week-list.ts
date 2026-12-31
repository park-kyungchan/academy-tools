/**
 * The face of `week_list` (R50 to R52 of jobs.md): the groove, the peg and the ball. One decision lies before him as a cast plate in the pupil's colour.
 * In its groove a red peg stands where the pupil usually comes to, or where he wanted them; the steel ball lies where they really came to rest.
 * No numbers, no ball. His word is one press at the edge below, the next plate comes, and the edge of the last one stays there to be taken back.
 */
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { icon } from "../views/plate.ts";
import { model, tooEarly, type DecisionLine, type InspectedModel, type KeyModel, type Lane, type RuleCardModel, type WeekListModel } from "./model/week-list.ts";

/** A pupil of the other part has no colour on this bench, nor has the class: they are cast in steel. */
const whose = (pupil: string): Record<string, string> => (pupil === "" ? { "--who": "var(--steel)", "--on-who": "var(--on-steel)" } : { "--who": `var(--c-${pupil}, var(--steel))`, "--on-who": `var(--on-c-${pupil}, var(--on-steel))` });

/** Whatever comes to lie before him is seen from its head on, however far below he had looked. */
const up = (): void => { (globalThis as { document?: Document }).document?.querySelector(".tool-drawer .inside")?.scrollTo(0, 0); };
const BRINGS = /^(take|outcome|cause|undo|scope|inspect)/;
/** The three words as things: the ball in its ring, the ball beside it, the ring alone. */
function sign(verdict: string): Node0 {
  return h("svg", { class: `wl-sign is-${verdict}`, viewBox: "0 0 48 32", "aria-hidden": "true" }, h("circle", { class: "ring", cx: verdict === "not_held" ? 17 : 24, cy: 16, r: 12 }),
    verdict === "held" && h("circle", { class: "dot", cx: 24, cy: 16, r: 7 }), verdict === "not_held" && h("circle", { class: "dot", cx: 39, cy: 23, r: 7 }));
}
function btn(job: OpenJob, k: KeyModel, cls: string, ...inside: Child[]): Node0 {
  return h("button", {
    key: k.press, type: "button", class: [cls, k.active && "is-lit", k.pale && "is-by-numbers", k.off === "wl_rests" && "is-coming"].filter(Boolean).join(" "), "data-press": k.press, "data-rests": /\bof-/.test(cls) ? "own" : undefined,
    "aria-pressed": k.active ? "true" : undefined, "aria-disabled": k.off ? "true" : undefined, "aria-label": [k.label, k.small, k.off_label].filter(Boolean).join(". "),
    press: () => { if (k.off === "wl_rests") tooEarly(job); else { k.go(); if (!k.off && BRINGS.test(k.press)) up(); } },
  }, inside.length > 0 ? inside : h("span", { class: "face" }, k.label));
}

/** The groove. A label stands at its mark and never runs over the edge: it is moved back by as much of itself as the mark is along. */
function groove(l: Lane, small = false): Node0 {
  const at = (n: number): Record<string, string> => ({ "--at": String(n) });
  return h("div", { class: ["wl-lane", small && "is-small", l.real === null && "is-empty", l.items > 0 && l.items <= 30 && "is-counted"].filter(Boolean).join(" "), role: "img", "aria-label": [l.mark_text, l.real_text, l.why].filter(Boolean).join(". ") },
    !small && h("p", { class: "wl-mark-text" }, l.mark !== null && h("span", { css: at(l.mark) }, l.mark_text)),
    h("div", { class: "wl-groove" }, h("div", { class: "wl-run", css: { "--items": Math.max(1, l.items) } },
      l.mark !== null && h("i", { class: "wl-peg", css: at(l.mark) }), l.real !== null && h("i", { class: l.few ? "wl-ball is-few" : "wl-ball", css: at(l.real) }))),
    !small && h("p", { class: "wl-real-text" }, h("strong", { css: at(l.real ?? 0) }, l.real_text)));
}
/** An exam: one groove for each number, upright, and the one word is for the whole paper. */
const numbers = (job: OpenJob, x: DecisionLine): Node0 => h("div", { class: "wl-exam" }, h("p", { class: "wl-small" }, job.desk.word("wl_exam_key")), h("ol", null, x.cells.map((c) =>
  h("li", { key: `n${c.number}`, class: c.real === null ? "is-empty" : "" }, h("b", null, c.number), h("div", { class: "wl-groove", "aria-hidden": "true" }, h("div", { class: "wl-run" }, c.expected !== null && h("i", { class: "wl-peg", css: { "--at": c.expected } }), c.real !== null && h("i", { class: "wl-ball", css: { "--at": c.real } }))), h("span", null, c.text), c.note && h("small", null, c.note)))));

function head(job: OpenJob, x: DecisionLine, day: string): Node0 {
  return h("header", null, h("h3", null, x.who), h("p", null, [day, x.note].filter(Boolean).join(" · ")), btn(job, x.inspect_key, "wl-quiet"));
}
function plateOf(job: OpenJob, m: WeekListModel, x: DecisionLine): Node0 {
  const w = (code: string): string => job.desk.word(code);
  if (m.inspected?.key === x.key) return back(job, x, m.inspected);
  return h("section", { key: `plate:${x.key}`, class: "sheet wl-plate", css: whose(x.student), "data-n": 0, "data-decision": x.key },
    head(job, x, x.chosen_on),
    h("p", { class: "wl-what" }, x.title && h("span", null, x.title), h("strong", null, x.choice)),
    x.expected && h("p", { class: "wl-hope" }, h("small", null, w("wl_expected")), x.expected),
    groove(x.lane), x.lane.why && h("p", { class: "wl-why" }, x.lane.why),
    x.cells.length > 0 && numbers(job, x),
    (x.rule_note || x.reason) && h("p", { class: "wl-small" }, [x.rule_note, x.reason].filter(Boolean).join(" · ")), x.corrected && h("p", { class: "wl-small" }, x.corrected),
    m.inspect_not_found && h("p", { class: "wl-why", role: "status" }, m.inspect_not_found),
    x.is !== "open" && m.last?.key !== x.key && (x.reopen_key || x.reopen_note) && h("p", { class: "wl-again" }, x.reopen_key ? btn(job, x.reopen_key, "yellow") : x.reopen_note));
}
/** The back of the same plate: that screen, from what was kept of it. */
function back(job: OpenJob, x: DecisionLine, i: InspectedModel): Node0 {
  const w = (code: string, fill?: Record<string, string>): string => job.desk.word(code, fill);
  return h("section", { key: `back:${x.key}`, class: "sheet wl-plate is-back", css: whose(x.student), "data-n": 0 },
    head(job, x, w("wl_screen_of", { day: i.chosen_on })),
    i.has_seen ? h("dl", null, i.seen.map((s, n) => h("div", { key: `seen:${n}` }, h("dt", null, s.label), h("dd", null, s.value, s.read_on && h("small", null, h("time", { datetime: s.read_at }, s.read_on)))))) : h("p", { class: "wl-what" }, i.nothing_kept_text),
    i.options.length > 0 && h("div", { class: "wl-could" }, h("small", null, w("wl_screen_options")), h("p", null, i.options.map((o) => h("span", { class: o === x.choice ? "is-chosen" : "" }, o)))),
    h("p", { class: "wl-small" }, [i.proposal_label, i.reason_label && `${w("wl_screen_reason")}: ${i.reason_label}`, ...i.notes].filter(Boolean).join(" · ")));
}

/** What still lies in the bench below: one casting for each pupil, a groove for each decision. A press brings one up. */
function pile(job: OpenJob, lines: readonly DecisionLine[], n: number): Node0 {
  const x = lines[0]!;
  return h("section", { key: `pile:${x.student}`, class: "wl-pile", css: whose(x.student), "data-n": n }, h("h3", null, x.who, x.note && h("small", null, x.note)), h("ul", null, lines.map((l) => h("li", { key: l.key }, taken(job, l)))));
}
const taken = (job: OpenJob, l: DecisionLine): Node0 => btn(job, { ...l.take_key, label: [l.who, l.title, l.choice, l.lane.real_text].filter(Boolean).join(", ") }, "wl-row",
  h("span", { class: "wl-row-what" }, l.title && h("small", null, l.title), h("strong", null, l.choice)), h("span", { class: "wl-row-came" }, l.lane.real !== null && groove(l.lane, true), h("small", null, l.lane.real_text)));

function judgedRow(job: OpenJob, x: DecisionLine): Node0 {
  return h("li", { key: x.key, css: whose(x.student) }, btn(job, { ...x.take_key, label: [x.who, x.title, x.choice, wordOf(job, x)].filter(Boolean).join(", ") }, "wl-row is-judged",
    h("span", { class: "wl-row-what" }, h("small", null, [x.who, x.title].filter(Boolean).join(" · ")), h("strong", null, x.choice), (x.corrected || x.reason) && h("small", null, [x.reason, x.corrected].filter(Boolean).join(" · "))),
    h("span", { class: `wl-word is-${x.is}` }, sign(x.verdict), h("b", null, wordOf(job, x)))));
}
const wordOf = (job: OpenJob, x: DecisionLine): string => (x.verdict === "" ? "" : job.desk.word(x.verdict === "unknown" ? "unknown" : `outcome.${x.verdict}`));

function ruleRow(job: OpenJob, r: RuleCardModel): Node0 {
  return h("li", { key: r.key, class: r.stopped ? "is-stopped" : "" }, h("strong", null, r.name), h("div", { class: "wl-lane is-small", "aria-hidden": "true" }, h("div", { class: "wl-groove" }, h("div", { class: "wl-run" }, r.same_percent !== null && h("i", { class: "wl-ball", css: { "--at": r.same_percent } })))),
    h("p", null, r.stopped && h("b", null, r.state_label), h("span", null, r.same_text), h("span", null, r.blind_text)), r.start_key && btn(job, r.start_key, "yellow"));
}

function drawWeekList(job: OpenJob): Child {
  const m = model(job), w = (code: string): string => job.desk.word(code);
  if (m.state !== "ready") return m.state === "reading" ? h("article", { key: "feed", class: "sheet feed", "aria-hidden": "true" }, [1, 2, 3, 4].map(() => h("i", null))) : null;
  const waits = m.due.filter((x) => x.is === "open" && x.key !== m.current?.key && (m.scope === "all" || x.here)), piles: DecisionLine[][] = [];
  for (const x of waits) { const p = piles.find((y) => y[0]!.student === x.student); if (p) p.push(x); else piles.push([x]); }
  const judged = [...m.due.filter((x) => x.is !== "open"), ...m.judged].filter((x) => x.key !== m.current?.key && !m.recent.includes(x));
  let n = 1;
  return [
    m.current ? plateOf(job, m, m.current) : h("section", { key: "plate:none", class: "sheet wl-plate is-bare", "data-n": 0 }, h("p", { class: "wl-what" }, h("strong", null, m.nothing))),
    m.recent.length > 0 && h("section", { key: "wl-recent", class: "wl-judged is-recent", "data-n": n++ }, h("h3", { class: "wl-title" }, w("wl_just")), h("ul", null, m.recent.map((x) => judgedRow(job, x)))),
    piles.length > 0 && h("div", { key: "piles", class: "wl-piles" }, h("h3", { class: "wl-title" }, w("wl_next_up")), piles.map((p) => pile(job, p, n++))),
    m.others_key && m.current && h("p", { key: "others", class: "wl-others" }, btn(job, m.others_key, "wl-quiet")),
    judged.length > 0 && h("section", { key: "wl-judged", class: "wl-judged", "data-n": n++ }, h("h3", { class: "wl-title" }, w("wl_judged")), h("ul", null, judged.map((x) => judgedRow(job, x)))),
    h("section", { key: "wl-rules", class: "wl-rules", "data-n": n++ }, h("h3", { class: "wl-title" }, w("wl_rules")), m.rules.length === 0 ? h("p", null, w("wl_no_rules")) : h("ul", null, m.rules.map((r) => ruleRow(job, r)))),
  ];
}

/** The edge of the plate that he judged last, with his word on it: yellow while it lies in his hand, red once it is stored. */
function lastEdge(job: OpenJob, m: WeekListModel): Node0 {
  const x = m.last, w = (code: string): string => job.desk.word(code);
  if (!x) return h("div", { key: "last", class: "wl-last is-none" });
  const stopped = x.rule_followed_done && x.verdict === "not_held" && x.is === "stands" && m.rules.some((r) => r.key === x.rule && r.stopped);
  const told = x.reopen_note || (stopped ? w("wl_rule_stopped_note") : "");
  return h("div", { key: "last", class: `wl-last is-${x.is}${x.reopen_key ? " has-more" : ""}`, css: whose(x.student) },
    h("div", { key: `edge:${x.key}:${x.verdict}`, class: "wl-edge" }, h("span", { class: `wl-word is-${x.is}` }, sign(x.verdict), h("b", null, wordOf(job, x))), h("span", { class: "wl-row-what" }, h("strong", null, x.who, (x.is === "hand" || x.is === "stands") && h("i", { class: "wl-when" }, w(x.is === "hand" ? "wl_soon" : "wl_stored"))), told && h("small", { class: "wl-told" }, told), h("small", { class: told ? "wl-which" : "" }, [x.title, x.choice].filter(Boolean).join(" · ")))),
    x.reopen_key && btn(job, x.reopen_key, "wl-foot-key of-edge"),
    x.undo_key ? btn(job, x.undo_key, "wl-foot-key of-edge") : m.current?.key !== x.key && btn(job, { ...x.take_key, label: w("wl_change") }, "wl-foot-key of-edge"));
}
function hand(job: OpenJob): Child {
  const m = model(job), x = m.current;
  if (m.state !== "ready") return null;
  if (x?.asking_cause) return h("div", { key: "hand", class: "wl-hand is-why" }, h("p", null, job.desk.word("wl_cause_pick")), h("div", { class: "wl-causes", role: "group", "aria-label": job.desk.word("wl_cause_pick") }, x.cause_keys.map((k) => btn(job, k, `wl-key is-${x.is}`)), btn(job, x.cancel_cause_key, "wl-foot-key")));
  const word = (k: KeyModel, v: string): Node0 => btn(job, k, `wl-key of-${v} is-${x!.is}`, h("span", { class: "face" }, sign(v), h("span", null, k.label, k.small && h("small", null, k.small))));
  return h("div", { key: "hand", class: "wl-hand" }, lastEdge(job, m),
    x ? h("div", { key: "words", class: "wl-words", role: "group", "aria-label": x.who }, word(x.keys.unknown, "unknown"), word(x.keys.not_held, "not_held"), word(x.keys.held, "held"))
      : h("div", { key: "words", class: "wl-words is-none" }, m.others_key && btn(job, m.others_key, "yellow")));
}

/** The one line of the foot: whose plate lies there, and how many are left. Whether his last word is stored stands on its own edge; what went wrong is said by the foot itself. */
function says(job: OpenJob, is: string): string | undefined {
  const m = model(job), w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill), x = m.last;
  if (m.state !== "ready" || job.stopped || job.why) return undefined;
  // Whose plate the three keys below speak of, also when he has scrolled it away.
  const left = m.open > 0 ? [m.current?.who, w("wl_left_n", { n: m.open })].filter(Boolean).join(" · ") : m.nothing;
  if (is === "idle") return left;
  return x && (is === "pressed" || is === "kept") && !job.desk.why?.required && (x.is === "hand" || x.is === "stands") ? left : undefined;
}
function whom(job: OpenJob, press: Record<string, unknown>): { name: string; css: Record<string, string> } | undefined {
  // The very thing that goes out: a pupil may have several lines here, so neither the pupil nor the place in the list says which.
  const m = model(job), of = press["do"] === "judge_section" ? (press["decided"] as { supersedes?: string }).supersedes : press["decision"];
  const x = [...m.due, ...m.judged].find((l) => l.key === of && (press["do"] !== "judge_section" || l.section === press["section_state"]));
  return x && { name: [x.who, x.title].filter(Boolean).join(" · "), css: whose(x.student) };
}

const face: Face = {
  kind: "week_list", of: "class",
  waits: () => false,
  input: (_p, _row, day) => ({ day }),
  draw: drawWeekList, hand, says, whom,
};
export default face;
