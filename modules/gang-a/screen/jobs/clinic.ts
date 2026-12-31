/**
 * The face of `clinic`: the sheet that will be printed, with the pencil in his hand. It draws the plain object of `model(job)` and decides
 * nothing about the paper. One law holds on the sheet, that of a proof before the camera: black prints, blue does not. The pictures of the
 * learning system keep it by themselves (the problem black, answer and explanation blue), so each is cut where only blue follows
 * (`model/clinic-cut.ts`) and the answer lies folded below its problem. A press on a problem strikes it out in red. It keeps its place and its
 * height, so that the same place takes the stroke back; it folds to a line only when he goes on: when he scrolls, or presses in the foot or the head.
 */
import { CLINIC_KINDS } from "../../contract/vocabulary.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { readingOf } from "../reading.ts";
import type { Stand } from "../stand.ts";
import { reading } from "../views/reading.ts";
import { cutAt } from "./model/clinic-cut.ts";
import { lay, model, type ClinicKey, type ClinicModel, type ClinicStandingModel } from "./model/clinic.ts";

type Chooser = Extract<ClinicModel, { is: "chooser" }>;

// ---- Where the picture of a problem ends ------------------------------------------------------------------------------

interface Cut { w: number; h: number; at: number }
/** By address: an item never changes. `null` is on its way, `whole` could not be measured and is shown as it is. */
const cuts = new Map<string, Cut | "whole" | null>();
function cutOf(job: OpenJob, src: string): Cut | "whole" | null {
  const had = cuts.get(src);
  if (had !== undefined) return had;
  if (typeof document === "undefined") return "whole";
  cuts.set(src, null);
  const img = new Image(), done = (c: Cut | "whole"): void => { cuts.set(src, c); job.desk.touch(); };
  img.onload = () => {
    try {
      const w = img.naturalWidth || 320, tall = img.naturalHeight || 180, c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true });
      c.width = w; c.height = tall;
      if (!g) { done("whole"); return; }
      g.drawImage(img, 0, 0, w, tall);
      done({ w, h: tall, at: Math.min(tall, cutAt(g.getImageData(0, 0, w, tall).data, w, tall) + 6) });
    } catch { done("whole"); }
  };
  // It may be there the next time that he opens the tool: only what was read is remembered.
  img.onerror = () => { done("whole"); setTimeout(() => cuts.delete(src), 10_000); };
  img.src = src;
  return null;
}

// ---- Small things -----------------------------------------------------------------------------------------------------

const drawKey = (k: ClinicKey, cls: string, inside?: Child): Node0 =>
  h("button", {
    key: k.key, type: "button", class: cls, "data-press": k.id,
    "aria-pressed": k.pressed !== undefined ? String(k.pressed) : undefined, "aria-disabled": k.off ? "true" : undefined, "aria-label": k.offLabel, press: k.press,
  }, inside ?? k.text);
/** Why it is off stands on the key only when the state beside it does not say so already. */
const footKey = (job: OpenJob, k: ClinicKey, main: boolean): Node0 =>
  drawKey(main ? { ...k, key: "main" } : k, main ? `yellow key main${k.calm ? " calm" : ""}` : "plain key", h("span", { class: "face" }, h("span", null, k.text), k.off && !k.calm && k.off !== job.heldWord() && k.offText && h("small", null, k.offText)));
/** A key on the sheet itself: yellow where it settles something, else a word of his pencil. */
const sheetKey = (k: ClinicKey, yellow = false): Node0 =>
  yellow ? drawKey(k, "yellow clinic-act", h("span", { class: "face" }, k.text)) : drawKey(k, "clinic-word");
const note = (key: string, text: string | null | undefined, cls = ""): Child => text && h("p", { key, class: `clinic-note ${cls}`.trim() }, text);
const toggle = (job: OpenJob, name: string): (() => void) => () => { job.typed.set(name, job.typed.get(name) === "yes" ? "no" : "yes"); job.desk.touch(); };

// ---- Fresh strokes, and what lies below ---------------------------------------------------------------------------------

/** What the page knows of the sheet that lies there: which strokes are fresh, which problems have been in sight, and in which column each lies. */
interface Sheet { fresh: Set<string>; from: number; seen: Set<string>; below: number; column: ReadonlyMap<string, 0 | 1> }
const sheets = new WeakMap<OpenJob, Sheet>();
function sheetOf(job: OpenJob): Sheet {
  const had = sheets.get(job), s = had ?? { fresh: new Set<string>(), from: 0, seen: new Set<string>(), below: 0, column: new Map<string, 0 | 1>() };
  if (!had) sheets.set(job, s);
  return s;
}
let shown: OpenJob | null = null, watching = false, measuring = false;
const roll = (): HTMLElement | null => document.querySelector<HTMLElement>(".drawer.clinic .inside");
/** He goes on: what he struck out folds to its line. A press on another problem does not fold it, or that one would slide away from under his finger. */
function goOn(): void {
  const s = shown && sheets.get(shown);
  if (!s || s.fresh.size === 0) return;
  s.fresh.clear();
  shown!.desk.touch();
}
/** A problem has been in sight when its last printed line was, or when he has scrolled past it. */
function measure(): void {
  measuring = false;
  const job = shown, box = roll()?.getBoundingClientRect(), s = job && sheets.get(job);
  if (!job || !s || !box || box.height < 1 || job.desk.sheet?.is !== "job" || job.desk.sheet.job !== job) return;
  let below = 0;
  for (const li of document.querySelectorAll<HTMLElement>(".drawer.clinic .q[data-q]")) {
    const key = li.dataset["q"]!, r = li.querySelector(".q-take")!.getBoundingClientRect();
    if (!li.querySelector(".q-wait") && (r.bottom <= box.bottom + 4 || r.top < box.top)) s.seen.add(key);
    if (!s.seen.has(key) && !li.classList.contains("out")) below++;
  }
  if (below !== s.below) { s.below = below; job.desk.touch(); }
}
function watch(job: OpenJob): void {
  if (typeof document === "undefined") return;
  shown = job;
  if (!watching) {
    watching = true;
    document.addEventListener("scroll", (e) => {
      const at = roll(), s = shown && sheets.get(shown);
      if (!at || !s || e.target !== at) return;
      if (Math.abs(at.scrollTop - s.from) > 8) goOn();
      measure();
    }, true);
    document.addEventListener("click", (e) => { if ((e.target as Element).closest?.(".drawer.clinic :is(.foot, .clinic-tabs, .clinic-from)")) goOn(); }, true);
  }
  if (!measuring) { measuring = true; requestAnimationFrame(measure); }
}

// ---- The problems -----------------------------------------------------------------------------------------------------

interface Problem { key: string; paperNumber: number | null; label: string; facts: string; met?: string | undefined; picture: string; out: boolean; laid: boolean; take?: ClinicKey | undefined; more?: ClinicKey | undefined }

function problem(job: OpenJob, x: Problem): Node0 {
  const w = (code: string): string => job.desk.word(code), cut = cutOf(job, x.picture), k = x.take, open = job.typed.get(`answer:${x.key}`) === "yes";
  const { fresh } = sheetOf(job), lies = x.out && fresh.has(x.key);
  const strike = (): void => {
    if (!k || k.off) return;
    if (x.out) fresh.delete(x.key); else { fresh.add(x.key); if (typeof document !== "undefined") sheetOf(job).from = roll()?.scrollTop ?? 0; }
    k.press();
  };
  const part = (cls: string, from: Cut, height: number): Node0 => h("span", { class: `q-part ${cls}`, css: { "--w": from.w, "--h": Math.max(1, height) } }, h("img", { src: x.picture, alt: cls === "prints" ? x.label : "", decoding: "async" }));
  const picture = cut === null ? h("span", { class: "q-wait" }, h("i", null), h("i", null), h("i", null)) : cut === "whole" ? h("img", { class: "q-whole", src: x.picture, alt: x.label, decoding: "async" }) : part("prints", cut, cut.at);
  const last = k?.off === "clinic_empty", word = k ? (last ? w("clinic.last_one") : k.text) : "";
  const body: Child = [
    h("span", { key: "top", class: "q-top" }, h("b", { class: "q-no" }, x.out ? "" : x.paperNumber), h("span", { class: "q-name" }, x.label), word && h("span", { class: "q-do" }, word)),
    h("span", { key: "fold", class: "q-fold" }, h("span", { class: "q-in" }, picture)),
    h("svg", { key: "stroke", class: "q-stroke", viewBox: "0 0 100 100", preserveAspectRatio: "none", "aria-hidden": "true" }, h("path", { d: "M1 78 C 18 60 26 66 44 48 S 80 30 99 18", pathLength: 1 }))];
  const blue = (!x.out || lies) && cut !== null && cut !== "whole" && cut.at < cut.h ? cut : null;
  return h("li", { key: x.key, "data-q": x.key, class: ["q", x.out && "out", lies && "fresh", x.laid && "laid"].filter(Boolean).join(" ") },
    k ? h("button", { key: "take", type: "button", class: "q-take", "data-press": k.id, "aria-disabled": k.off ? "true" : undefined, "aria-label": [x.label, word, k.off && !last ? k.offText : ""].filter(Boolean).join(". "), press: strike }, body) : h("div", { key: "take", class: "q-take" }, body),
    h("div", { key: "notes", class: "q-fold q-notes" }, h("div", { class: "q-in" },
      h("div", { class: "q-line" }, h("p", null, x.facts, x.met && h("b", null, ` · ${x.met}`)),
        x.more && !x.out && drawKey(x.more, "clinic-word more"),
        blue && h("button", { key: "answer", type: "button", class: "clinic-word", "data-press": `answer:${x.key}`, "aria-expanded": String(open), press: toggle(job, `answer:${x.key}`) }, w(open ? "clinic.answer_shut" : "clinic.answer"))),
      blue && open && part("blue", blue, blue.h - blue.at))));
}
/** The store puts what was struck out behind the rest. On the sheet it stays where the pencil went through it, as long as the others keep their order; while a stroke is on its way, the order that he sees is the one that was sent. */
function asItLay(job: OpenJob, list: readonly Problem[]): readonly Problem[] {
  const was = lay.get(job) ?? [], by = new Map(list.map((x) => [x.key, x])), same = was.length === list.length && was.every((k) => by.has(k)) ? was.map((k) => by.get(k)!) : list;
  const kept = (l: readonly Problem[]): string => l.filter((x) => !x.out).map((x) => x.key).join(), now = kept(same) === kept(list) || list.some((x) => x.laid) ? same : list;
  lay.set(job, now.map((x) => x.key));
  let n = 0;
  return now.map((x) => ({ ...x, paperNumber: x.out ? null : ++n }));
}
/** Two columns, as on every test paper. Each problem keeps its column, also when one more comes to lie beside it: that one takes the column of the one before it. */
function columnsOf(job: OpenJob, list: readonly Problem[]): readonly (readonly Problem[])[] {
  const s = sheetOf(job), known = list.some((x) => s.column.has(x.key)), half = Math.ceil(list.length / 2);
  let last: 0 | 1 = 0;
  const of = list.map((x, i): 0 | 1 => (last = known ? s.column.get(x.key) ?? last : i < half ? 0 : 1));
  const whole = of.every((c, i) => i === 0 || c >= of[i - 1]!) && (list.length < 2 || (of[0] === 0 && of.at(-1) === 1)), now = whole ? of : list.map((_, i): 0 | 1 => (i < half ? 0 : 1));
  s.column = new Map(list.map((x, i) => [x.key, now[i]!]));
  return [list.filter((_, i) => now[i] === 0), list.filter((_, i) => now[i] === 1)];
}
function problems(job: OpenJob, given: readonly Problem[]): Child {
  if (given.length === 0) return null;
  return h("div", { key: "problems", class: "clinic-columns" }, columnsOf(job, asItLay(job, given)).map((side, i) => h("ul", { key: `col${i}` }, side.map((x) => problem(job, x)))));
}

/** Two numbers never look alike: black is that of the new paper, blue that of the test it comes from. */
const named = (job: OpenJob, number: string | null, name: string): string => [number && job.desk.word("clinic.in_test_n", { n: number }), name].filter(Boolean).join(" · ");
const ofChooser = (job: OpenJob, m: Chooser): Problem[] => (m.items?.entries ?? []).map((e) => ({ key: e.key, paperNumber: e.paperNumber, label: named(job, e.itemNumber, e.name), facts: [e.reason, ...e.facts.filter((f) => !e.reason.includes(f))].filter(Boolean).join(" · "), met: e.met && job.desk.word("met_on", { day: e.met }), picture: e.picture, out: e.dropped, laid: false, take: e.takeKey, more: e.moreKey }));
function ofStanding(job: OpenJob, p: ClinicStandingModel): Problem[] {
  if (p.is !== "made" && p.is !== "chosen_ours") return [];
  let n = 0;
  return p.items.map((x) => ({ key: x.key, paperNumber: x.dropped ? null : ++n, label: named(job, x.itemNumber, x.name), facts: x.facts, met: x.met, picture: x.picture, out: x.dropped, laid: x.laid === true, take: x.takeOutKey }));
}

// ---- The sheets behind each other ---------------------------------------------------------------------------------------

/** Nothing of today lies on the sheet: no problem, no question, nothing that failed. */
const isEmpty = (m: Chooser): boolean => !m.blind && !m.replacing && !m.searchFailed && !m.weakUnits && !m.lmsChoices && !m.missingWrong && (m.items?.entries.length ?? 0) === 0;
const countOlder = (m: Extract<ClinicModel, { is: "chooser" | "focused" }>): number => m.older.length;
/** Older clinics that are not finished lie in front only when he takes them there, or when there is nothing else to look at. */
function behind(job: OpenJob, m: Extract<ClinicModel, { is: "chooser" | "focused" }>): boolean {
  const said = job.typed.get("behind");
  return countOlder(m) > 0 && (said === "yes" || (said !== "no" && m.is === "chooser" && isEmpty(m)));
}
const front = (job: OpenJob, k: ClinicKey): ClinicKey => ({ ...k, pressed: false, press: () => { job.typed.set("behind", "no"); if (k.pressed) job.desk.touch(); else k.press(); } });
function tabs(job: OpenJob, keys: readonly ClinicKey[], older: number, old: boolean): Child {
  if (keys.length === 0 && older === 0) return null;
  return h("div", { key: "tabs", class: "clinic-tabs", role: "group", "aria-label": job.desk.word("clinic.trays") },
    keys.map((k) => { const x = old ? front(job, k) : k; return drawKey(x, x.pressed ? "clinic-tab on" : "clinic-tab"); }),
    older > 0 && h("button", { key: "behind", type: "button", class: old ? "clinic-tab last on" : "clinic-tab last", "data-press": "behind", "aria-pressed": String(old), "aria-label": job.desk.word("clinic.unfinished_label", { n: older }), press: () => { job.typed.set("behind", old ? "no" : "yes"); job.desk.touch(); } }, job.desk.word("clinic.unfinished_n", { n: older })));
}
function olderLine(p: ClinicStandingModel): Node0 {
  const about = p.is === "made" ? p.numberText : p.is === "chosen_ours" ? p.countText : p.is === "chosen_lms" ? p.types.map((t) => `${t.name} ${t.levels}`).join(" · ") : p.statusText;
  const keys: Child = p.is === "made" ? [sheetKey(p.openKey), sheetKey(p.printKey, true)] : p.is === "chosen_ours" ? [sheetKey(p.openKey), sheetKey(p.changeKey), sheetKey(p.printKey, true)] : p.is === "chosen_lms" ? [sheetKey(p.changeKey), p.openKey && sheetKey(p.openKey, true)] : null;
  return h("li", { key: p.paper, class: `clinic-older st-${p.is.replace("_", "-")}` }, h("div", null, h("b", null, p.title), note("from", p.sourceLine), note("about", about), p.is === "chosen_lms" && note("why", p.makeReason, "red")), keys && h("div", { class: "clinic-row" }, keys));
}
const paper = (key: string, cls: string, ...inside: Child[]): Node0 => h("article", { key, class: `sheet clinic-paper ${cls}`.trim() }, inside);
const olderSheet = (job: OpenJob, m: Extract<ClinicModel, { is: "chooser" | "focused" }>, warn: string | null): Node0 =>
  paper("older", "clinic-olders", h("header", { key: "head", class: "clinic-head" }, h("h3", null, job.desk.word("clinic.standing_list")), note("warn", warn, "red")), h("ul", { key: "list" }, m.older.map(olderLine)));

// ---- One paper that stands ----------------------------------------------------------------------------------------------

/** The slots of a paper whose problems nobody knows yet: the LMS will pick them. */
const slots = (job: OpenJob, types: readonly { key: string; name: string; levels: string }[]): Node0 =>
  h("ul", { key: "slots", class: "clinic-slots" }, types.map((t) => h("li", { key: t.key }, h("b", null, t.name), h("span", null, t.levels), h("i", null, job.desk.word("clinic.lms_picks_here")))));

function standing(job: OpenJob, p: ClinicStandingModel): Node0 {
  const list = ofStanding(job, p), stamp = p.is === "chosen_ours" || p.is === "chosen_lms" ? h("span", { key: "stamp", class: "clinic-stamp" }, job.desk.word("clinic.settled")) : null;
  return paper("sheet", `st-${p.is.replace("_", "-")}`,
    h("header", { key: "head", class: "clinic-head" }, h("h3", null, p.title), stamp, note("from", [p.sourceLine, p.is === "chosen_ours" ? p.countText : ""].filter(Boolean).join(" · ")),
      p.is === "made" && [note("no", p.numberText), note("whole", p.noteText)],
      (p.is === "being_made" || p.is === "out") && p.statusText && h("p", { key: "status", class: "clinic-status", role: "status" }, p.statusText)),
    p.is === "made" && note("pending", p.emptyText),
    p.is === "chosen_lms" && [slots(job, p.types), note("why", p.makeReason, "red")],
    problems(job, list));
}

// ---- The paper that is being chosen ---------------------------------------------------------------------------------------

/** One line that opens: from which tests, and what for. */
function fromLine(job: OpenJob, m: Chooser): Child {
  const { desk } = job, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), rows = m.sources?.rows ?? [];
  const taken = rows.filter((r) => r.button.pressed).length, all = rows.filter((r) => r.button.pressed || !r.button.id.startsWith("daily:")).length, daily = rows.filter((r) => r.button.id.startsWith("daily:") && !r.button.pressed).length;
  const unit = m.weakUnits?.unitKeys.find((k) => k.pressed), why = m.occasion.keys.find((k) => k.pressed);
  const must = m.weakUnits !== null && !unit && m.weakUnits.unitKeys.length > 0, open = must || job.typed.get("from") === "yes";
  const line = [m.weakUnits ? unit?.text ?? m.weakUnits.heading : rows.length > 0 ? taken < all ? w("clinic.from_tests_of", { n: taken, all }) : w("clinic.from_tests_n", { n: taken }) : "", daily > 0 ? w("clinic.daily_left_n", { n: daily }) : "", why?.text ?? ""].filter(Boolean).join(" · ");
  const pick = (k: ClinicKey, more?: string): Node0 => h("li", { key: k.key }, drawKey(k, "clinic-pick", [h("i", { "aria-hidden": "true" }), h("span", null, k.text, more && h("small", null, more))]));
  return [h("button", { key: "from", type: "button", class: "clinic-from", "data-press": "from", "aria-expanded": String(open), press: toggle(job, "from") }, h("span", null, line), h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: open ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6" }))),
    open && h("div", { key: "opened", class: "clinic-opened" },
      m.weakUnits && m.weakUnits.unitKeys.length > 0 && h("section", { key: "units" }, h("h4", null, m.weakUnits.heading), h("ul", null, m.weakUnits.unitKeys.map((k) => pick(k)))),
      rows.length > 0 && h("section", { key: "tests" }, h("h4", null, m.sources!.heading), h("ul", null, rows.map((r) => pick({ ...r.button, text: r.name, offLabel: [r.button.text, r.name, r.button.offText].filter(Boolean).join(". ") }, r.about)))),
      m.occasion.keys.length > 0 && h("section", { key: "why" }, h("h4", null, m.occasion.heading), h("ul", { class: "in-row" }, m.occasion.keys.map((k) => pick(k)))))];
}
function chooser(job: OpenJob, m: Chooser): Node0 {
  const { desk } = job, list = ofChooser(job, m), search = m.searchStatus;
  // It goes while he is being read, so it stands below the key of the reading: above it, the key would jump from under his finger.
  const none = m.sources?.emptyText && !m.beingRead && h("p", { key: "none", class: "clinic-status" }, m.sources.emptyText), own = m.sources?.emptyText && !search?.readTodayKey;
  if (m.blind) return paper("sheet", "clinic-blind", h("p", { key: "blind", class: "clinic-status" }, m.blind.heading));
  return paper("sheet", m.moment ? "resting" : "",
    h("header", { key: "head", class: "clinic-head" }, h("h3", null, m.title), m.moment && h("span", { key: "stamp", class: "clinic-stamp" }, desk.word("clinic.settled")),
      fromLine(job, m),
      m.notices.filter((n) => n.key !== "warn-wait").map((n) => note(n.key, n.text, n.warn ? "red" : "")),
      m.trays?.hardestNote && note("hardest", m.trays.hardestNote),
      m.weakUnits?.emptyText && note("no-units", m.weakUnits.emptyText), m.weakUnits?.unmappedNote && note("unmapped", m.weakUnits.unmappedNote, "red"),
      (search || (m.items?.perTypeKeys.length ?? 0) > 0) && h("div", { key: "more", class: "clinic-row clinic-more" }, search && h("p", { class: "clinic-note" }, [search.metText, search.metLeftOut].filter(Boolean).join(" · ")), m.items?.perTypeKeys.map((k) => sheetKey(k)))),
    m.searchFailed && h("p", { key: "failed", class: "clinic-status", role: "status" }, m.searchFailed.heading),
    // Nothing else here speaks of the reading then, so what came of it is told too, beside what the store has.
    own && [!["kept", "never"].includes(readingOf(desk, job.pupil).is) && reading(desk, job.pupil, { id: "read-today" }), none],
    problems(job, list),
    m.items && list.length === 0 && !m.sources?.emptyText && h("p", { key: "empty", class: "clinic-status" }, desk.word(m.items.emptyWord)),
    m.lmsChoices && h("section", { key: "lms", class: "clinic-end" }, h("h4", null, m.lmsChoices.heading), h("ul", null, m.lmsChoices.rows.map((g) => h("li", { key: g.key }, h("p", null, h("b", null, g.title), ` ${g.countText}`), note("why", g.reason, "red"), g.chooseKey && sheetKey(g.chooseKey, true))))),
    m.missingWrong && h("section", { key: "missing-wrong", class: "clinic-end" }, h("ul", null, m.missingWrong.rows.map((g) => h("li", { key: g.key }, h("p", null, h("b", null, g.title), ` ${g.label}`), note("why", g.reason, "red"), g.chooseKey && sheetKey(g.chooseKey))))),
    m.items?.split && h("section", { key: "split", class: "clinic-end" }, h("h4", null, m.items.split.heading), h("div", { class: "clinic-row" }, m.items.split.keys.map((k) => sheetKey(k)))),
    search && (search.missing || search.readTodayKey) && h("section", { key: "search", class: "clinic-end" },
      search.missing && [h("h4", { key: "h" }, search.missing.heading), h("ul", { key: "l", class: "clinic-missing" }, search.missing.lines.map((t) => h("li", { key: t.key }, t.text, t.note)))],
      h("div", { key: "k", class: "clinic-row" }, search.missing?.fetchKey && sheetKey(search.missing.fetchKey, true)), search.readTodayKey && reading(desk, job.pupil, { id: search.readTodayKey.id, press: search.readTodayKey.press, ...(search.readTodayKey.off ? { off: search.readTodayKey.off } : {}) })),
    !own && none);
}

// ---- The whole drawer -----------------------------------------------------------------------------------------------------

function draw(job: OpenJob): Child {
  const m = model(job), { desk } = job;
  if (!m) return null;
  watch(job);
  switch (m.is) {
    case "error": return paper("sheet", "", h("p", { class: "clinic-status", role: "status" }, m.title));
    case "being_made_lms": return paper("sheet", "st-being-made", h("header", { class: "clinic-head" }, h("h3", null, m.heading), m.statusText && h("p", { class: "clinic-status", role: "status" }, m.statusText)));
    case "lms_make": return paper("sheet", "st-chosen-lms", m.sections.map((s) => s.is === "text" && m.sections[0]?.is === "head" && s.text === m.sections[0].text
      // The title once more: nothing to read, but the frame counts what has been in sight.
      ? h("i", { key: s.key, "data-n": s.dataN, class: "clinic-said" }) : h("section", { key: s.key, "data-n": s.dataN },
      s.is === "head" ? h("header", { class: "clinic-head" }, h("h3", null, s.text || s.heading), s.changeKey && sheetKey(s.changeKey), s.text && note("way", s.heading))
        : [h("h4", { key: "h" }, s.heading), s.is === "types" ? slots(job, s.types) : s.text && h("p", { key: "p" }, s.text)])));
    case "focused": {
      const old = behind(job, m), here = m.freshKey ? [{ key: "this", id: "this-paper", text: desk.word("clinic.this_paper"), tone: "plain" as const, pressed: true, press: () => desk.touch() }, m.freshKey] : m.topTrays ?? [];
      return [tabs(job, here, countOlder(m), old), old ? olderSheet(job, m, null) : standing(job, m.paper)];
    }
    case "chooser": {
      const old = behind(job, m);
      return [tabs(job, m.trays?.keys ?? [], countOlder(m), old), old ? olderSheet(job, m, m.notices.some((n) => n.key === "warn-wait") ? m.notices.find((n) => n.key === "warn-wait")!.text : null) : chooser(job, m)];
    }
  }
}

/** The keys in the foot belong to the sheet that lies in front, never to another one. */
function keysOf(job: OpenJob): { side: ClinicKey | null; main: ClinicKey | null } {
  const m = model(job), none = { side: null, main: null };
  if (!m) return none;
  if (m.is === "error") return { side: null, main: m.searchAgain };
  if ((m.is !== "chooser" && m.is !== "focused") || behind(job, m)) return none;
  if (m.is === "focused") {
    const p = m.paper;
    return p.is === "made" ? { side: null, main: p.printKey } : p.is === "chosen_ours" ? { side: p.changeKey, main: p.printKey } : p.is === "chosen_lms" ? { side: p.changeKey, main: p.openKey } : none;
  }
  if (m.blind) return { side: null, main: m.blind.fillKey };
  if (m.moment) return { side: m.moment.backKey, main: m.moment.printKey };
  if (m.searchFailed && !m.items?.count) return { side: m.primaryBar?.cancelKey ?? null, main: m.searchFailed.searchAgainKey };
  return { side: m.primaryBar?.cancelKey ?? null, main: m.primaryBar?.takeKey ?? null };
}
function hand(job: OpenJob): Child {
  const { side, main } = keysOf(job);
  return (side || main) && h("div", { key: "hand", class: "foot-keys clinic-hand" }, h("div", { class: "of-main" }, main && footKey(job, main, true), side && (side.id === "cancel-change" ? footKey(job, side, false) : drawKey(side, "plain key aside", h("span", { class: "face" }, h("span", null, side.text))))));
}
/** What the foot says while nothing is asked of him: what a press on the sheet does, and how many stay. */
function says(job: OpenJob, is: Stand["is"]): string | undefined {
  if (job.stopped || !["idle", "making", "pressed"].includes(is)) return undefined;
  const m = model(job), w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill);
  if (m?.is === "chooser" && m.moment) return m.moment.count > 0 ? w("clinic.says_moment", { n: m.moment.count }) : w("clinic.says_moment_lms");
  if (is === "pressed" || !m) return undefined;
  if (m.is === "focused" && m.paper.is === "chosen_ours") return w("clinic.says_not_printed");
  if (m.is !== "chooser" || !m.items || m.items.entries.length === 0 || behind(job, m)) return undefined;
  // What he has not seen yet comes first: the key in the foot is ready from the beginning.
  const below = sheets.get(job)?.below ?? 0;
  if (below > 0) return m.items.count < m.items.entries.length ? w("clinic.says_left_below", { n: m.items.count, m: below }) : w("clinic.says_below", { n: below });
  return m.items.count < m.items.entries.length ? w("clinic.says_left", { n: m.items.count, of: m.items.entries.length }) : w("clinic.says_look");
}
/** What goes to the learning system passes five gates; a paper from our own bank stays in the house and passes two. */
const gates = (job: OpenJob): readonly string[] => (job.line || job.answer?.recipient === "lms:clinic"
  ? ["clinic.gate.set", "clinic.gate.kept", "clinic.gate.turn", "clinic.gate.way", "clinic.gate.back"] : ["clinic.gate.set", "clinic.gate.kept"]);

const face: Face = {
  kind: "clinic",
  of: "pupil",
  atOnce: true,
  effects: ["clinic"],
  waits: (r) => r.part === "paper" && (CLINIC_KINDS as readonly string[]).includes(r.kind) && ["chosen", "on_lms"].includes(r.state),
  input: (p, row, day) => {
    if (!p) return null;
    if (row && row.day !== "" && row.day > day) return null;
    return { student: p.key, day, ...(row ? { paper: row.key } : {}) };
  },
  mine: (l, input) => !input["paper"] || l.thing === input["paper"],
  number: "or_none",
  leave: (input) => (typeof input["paper"] === "string" && input["paper"] !== "" ? { what: "paper", object: input["paper"] } : null),
  screenOnly: ["tray_drafts", "tray", "weak_concept", "dropped", "extra", "sources", "excluded_sources", "with_daily", "per_type", "more", "occasion", "unit", "words", "title", "replacing"],
  draw, hand, says, gates,
};
export default face;
