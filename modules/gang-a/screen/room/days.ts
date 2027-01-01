/**
 * The shaft of days: what the LMS has of this pupil since the homework was given (R95), beside the lines he is at. Its floor is the lesson on which it was
 * given, each later day lies a shelf higher, a test is a plate, and on it lie the numbers that are wrong and those that wait for his marking. It stands on the
 * bench and is as high as what there is; with little on it all is larger.
 * A pre-study film (R97) stands on the shelf of its day as a piece of dark film; what was read of the films is said at the line that asked for one (films.ts).
 * Rule: it says what was read and as of when. It never says that something was not done, ticks nothing, proposes nothing, and no line is tied to a test.
 */
import { type Child, h, key, type Node0, sign } from "../kit.ts";
import { BESIDE, filmsSay } from "./films.ts";
import { date, dayOf, timeOf, weekday } from "./when.ts";
import type { Desk, Evidence, EvidenceFilm, EvidenceSitting, EvidenceUnit, OpenJob } from "./door.ts";
import type { Spot } from "./pages/all.ts";

const CLIP = "M8 12.5l6.2-6.2a3 3 0 0 1 4.3 4.3l-8.2 8.2a5 5 0 0 1-7.1-7.1L11 4";
const DAY_MS = 864e5;
/** So much larger than the text of the page it may be drawn where there is room, tried from the largest. */
const LARGER = [1.4, 1.32, 1.24, 1.16, 1.08, 1];

// ---- Words ----------------------------------------------------------------------------------------------------------------------------------

interface Place { no: string; step: string; title: string; /** What tells it from another unit of the same number: its title, or its book where the title is the same too. */ which: string }
/** The sections by the names he writes himself: "1-2" where the board has 1.2. */
function placesOf(desk: Desk, pupil: string): ReadonlyMap<string, Place> {
  const p = [...desk.pupils(), ...desk.pupilsIn(1), ...desk.pupilsIn(2)].find((x) => x.key === pupil), all = new Map<string, Place>();
  for (const u of p?.units ?? []) if (u.no !== "") {
    const no = u.no.replaceAll(".", "-"), twins = p!.units.filter((x) => x !== u && x.no === u.no), same = twins.some((x) => x.title === u.title), which = !twins.length ? "" : same && twins.every((x) => x.book !== u.book) ? u.book : same ? `${u.book}, ${u.title}` : u.title;
    all.set(u.key, { no, step: "", title: u.title, which });
    for (const s of u.sections) all.set(s.key, { no, step: s.title, title: u.title, which });
  }
  return all;
}
const kindOf = (desk: Desk, s: EvidenceSitting): string => (["section", "other", ""].includes(s.kind) ? "" : desk.word(s.kind));
/** What stands on the plate. A place that no book in use knows keeps the words of the LMS, whole. */
function nameOf(desk: Desk, s: EvidenceSitting, places: ReadonlyMap<string, Place>): Place {
  const at = s.section && places.get(s.section.key);
  // The name of the plate itself carries it, for the title below goes where there is no room.
  if (at) { const step = at.step || kindOf(desk, s); return at.which ? { ...at, step: [at.which, step].filter(Boolean).join(", "), title: "" } : { ...at, step }; }
  return { no: "", which: "", step: s.label || s.section?.title || kindOf(desk, s) || desk.word("not_known"), title: "" };
}
/** Only what somebody has marked is counted, so an answer that waits for him is never told as a fault. */
function countOf(s: EvidenceSitting): { of: number; rest: number; silent: number } { const of = s.right + s.wrong.length + (s.wrong_unlisted ?? 0), rest = Math.max(0, s.total - of); return { of, rest, silent: Math.max(0, rest - s.unmarked.length) }; }
function footOf(desk: Desk, s: EvidenceSitting, twins: number): string {
  const { silent } = countOf(s), w = (c: string, fill?: Record<string, string | number>): string => desk.word(c, fill);
  return [s.day === undefined && s.read_on && w("hw_seen_on", { day: date(desk, s.read_on) }), s.first === null ? w("hw_try_unknown") : !s.first ? w("hw_later_try") : twins > 1 && w("hw_first_try"), silent > 0 && w("hw_no_result_n", { n: silent }), s.source === "paper" ? w("hw_from_paper") : s.source === "his_word" && w("hw_from_his_word")].filter(Boolean).join(" · ");
}
function saidOf(desk: Desk, s: EvidenceSitting, name: Place, foot: string, named: boolean): string {
  const { of, rest } = countOf(s), w = (c: string, fill?: Record<string, string | number>): string => desk.word(c, fill);
  return [[name.no, name.step].filter(Boolean).join(" "), name.title, named && w("hw_named"), s.day ? dayOf(desk, s.day) : w("hw_day_unknown"), of > 0 ? w("hw_right_of", { right: s.right, of }) + (rest > 0 ? ` (${w("hw_right_of_marked")})` : "") : s.total === 0 && w("hw_no_count"),
    s.wrong.length > 0 && w("hw_wrong_numbers", { n: s.wrong.join(", ") }), s.wrong_unlisted && w("hw_more_wrong_n", { n: s.wrong_unlisted }), s.unmarked.length > 0 && w("hw_mark_numbers", { n: s.unmarked.join(", ") }), foot].filter(Boolean).join(", ");
}

// ---- Sizes: every height is known before it is drawn, so nothing is ever cut and nothing has to be measured -------------------------------------

const sizes = (text: number) => ({ pad: 16, head: Math.round(text * 3.7), floor: Math.round(text * 2), plate: Math.round(text * 3.3), ball: Math.round(text * 1.9), gap: 5, foot: Math.round(text * 1.5), rail: 7, air: Math.round(text * 0.72), day: Math.round(text * 4.1), least: text * 11.9, between: 12, empty: Math.round(text * 0.45) });
type Sizes = ReturnType<typeof sizes>;
/** A number such as 1-1 is never parted at the end of a line, nor is the last one from its word: "Step 1". */
const whole = (t: string): string => t.replace(/(\d)-(?=\d)/g, "$1-\u2060").replace(/ (?=\d+$)/, "\u00a0");
/** How wide words are in their own size, on the safe side. */
const ems = (s: string): number => [...s].reduce((n, c) => n + (/\p{Script=Hangul}/u.test(c) ? 0.95 : c === " " ? 0.3 : 0.58), 0);
const linesOf = (s: string, px: number, wide: number): number => Math.max(1, Math.ceil((ems(s) * px) / Math.max(1, wide) + 0.12));
/** Marbles in rows: one after the other, a word is never parted from its marbles. */
function rowsFor(chunks: readonly number[], wide: number, gap: number): number { let rows = chunks.length ? 1 : 0, x = 0; for (const c of chunks) { if (x > 0 && x + c > wide) { rows++; x = 0; } x += c + gap; } return rows; }

interface Lift { s: EvidenceSitting; name: Place; /** The name of the section takes both lines of the plate. */ long: boolean; foot: string; named: boolean; span: number; high: number }
/** A pre-study film: its name whole, whatever unit it may be of. */
interface FilmLift { film: EvidenceFilm; /** What it is, with the day where the shelf does not name it, and the mark of the LMS where it has one. */ over: string; foot: string; span: number; high: number }
interface Shelf { id: string; day: string; label: boolean; base: boolean; lifts: (Lift | FilmLift)[]; feet: boolean; high: number; /** Air for the days without a plate between this shelf and what lies under it. */ under: number }
const ballsOf = (desk: Desk, s: EvidenceSitting, z: Sizes, text: number): number[] => [...s.wrong.map(() => z.ball), ...(s.wrong_unlisted ? [z.ball + z.gap + 14 + ems(desk.word("hw_without_number")) * text] : []), ...s.unmarked.map((_, i) => (i === s.unmarked.length - 1 ? z.ball + z.gap + 14 + ems(desk.word("hw_yours_to_mark")) * text : z.ball))];

/** From the top: what has no day, then the newest day down to the oldest; and those of the lesson day itself, for below the floor. */
function shelvesOf(desk: Desk, e: Evidence, places: ReadonlyMap<string, Place>, cols: number, wide: number, z: Sizes, text: number): { up: Shelf[]; base: Shelf[] } {
  const named = new Set([...e.units.flatMap((u) => [...u.sittings, ...u.on_the_day]), ...(e.named ?? [])]), twins = new Map<string, number>(), all: Shelf[] = [];
  for (const s of e.sittings) { const k = s.section?.key ?? s.label; twins.set(k, (twins.get(k) ?? 0) + 1); }
  const films = e.films?.list ?? [], days = [...new Set([...e.sittings.map((s) => s.day ?? ""), ...films.map((f) => f.on)])].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : b.localeCompare(a)));
  for (const day of days) {
    let row: (Lift | FilmLift)[] = [], used = 0, n = 0;
    const close = (): void => { if (!row.length) return; const feet = row.some((l) => l.foot !== ""); all.push({ id: `${day || "none"}:${n}`, day, label: n === 0, base: day === e.given_on, lifts: row, feet, high: Math.max(...row.map((l) => l.high)) + z.rail + (feet ? z.foot : 0) + z.air, under: 0 }); n++; row = []; used = 0; };
    const at = (span: number): number => span * wide + (span - 1) * z.between - 6;
    for (const s of e.sittings.filter((x) => (x.day ?? "") === day)) {
      const name = nameOf(desk, s, places), foot = footOf(desk, s, twins.get(s.section?.key ?? s.label) ?? 1), balls = ballsOf(desk, s, z, text);
      // What the plate has for its name, beside the number and, where that is too narrow, under it.
      const under = (span: number): number => at(span) - 30 - text * (countOf(s).rest > 0 ? 6 : 3.6), beside = (span: number): number => under(span) - (name.no ? text * (0.95 * name.no.length + 0.4) : 0) - (named.has(s.key) ? text * 1.3 : 0);
      // Many wrong ones, a long word below it or a long name take the room of two plates.
      const span = cols > 1 && (rowsFor(balls, at(1), z.gap) > 2 || ems(foot) * text > at(1) || (name.no !== "" && linesOf(name.step, text, under(1)) > 2)) ? 2 : 1, lines = linesOf(name.step, text, beside(span));
      const tall = Math.round(text * 1.15 * (name.no ? (lines > 1 ? Math.min(3, linesOf(name.step, text, under(span))) - 1 : 0) : lines > 2 ? 1 : 0));
      if (used + span > cols) close();
      row.push({ s, name, long: lines > 1, foot, named: named.has(s.key), span, /* Without a marble the back of the plate needs the air: it stands higher than its front. */ high: (rowsFor(balls, at(span), z.gap) * (z.ball + z.gap) || Math.round(text * .7)) + z.plate + tall }); used += span;
    }
    for (const film of films.filter((x) => x.on === day)) {
      const foot = film.on_the_day ? desk.word("hw_film_maybe_before") : "", lines = (s: string, span: number): number => linesOf(s, text, at(span) - text * 3), span = cols > 1 && (lines(film.name, 1) > 2 || ems(foot) * text > at(1)) ? 2 : 1;
      if (used + span > cols) close();
      const over = [desk.word("hw_film"), n > 0 && date(desk, film.on), film.looked_at && desk.word("hw_film_marked")].filter(Boolean).join(" · ");
      row.push({ film, over, foot, span, high: Math.round(text * .7) + Math.max(z.plate, Math.round(text * (.7 + 1.15 * (lines(over, span) + lines(film.name, span))))) }); used += span;
    }
    close();
  }
  const up = all.filter((x) => !x.base), at = (d: string): number => Date.parse(d) / DAY_MS;
  up.forEach((x, i) => { const below = up[i + 1]?.day ?? e.given_on; if (x.day && below && below !== x.day) x.under = Math.min(4, Math.max(0, Math.round(at(x.day) - at(below)) - 1)) * z.empty; });
  return { up, base: all.filter((x) => x.base) };
}
const heightOf = (all: readonly Shelf[]): number => all.reduce((n, x) => n + x.high + x.under, 0);
/** Shelf upon shelf until the shaft is full; what is left is for the next turn. */
function turnsOf(all: readonly Shelf[], room: number): Shelf[][] {
  // Without a shelf there is one turn, also when what hangs above is higher than a low window.
  if (!all.length || heightOf(all) <= room) return [[...all]];
  const turns: Shelf[][] = []; let now: Shelf[] = [], left = 0;
  for (const x of all) { if (!now.length || x.high + x.under > left) { now = []; turns.push(now); left = room; } now.push(x); left -= x.high + x.under; }
  return turns;
}

// ---- Drawing --------------------------------------------------------------------------------------------------------------------------------

/** On the paper nothing has a body in the room, for it scrolls. */
type Body = (b: string, id: string, more?: Record<string, string>) => Record<string, string>;
const SOLID: Body = (b, id, more) => ({ "data-b": b, "data-id": `days:${id}`, ...more }), FLAT: Body = () => ({});

function liftOf(desk: Desk, l: Lift, body: Body, z: Sizes): Node0 {
  const { s, name, foot } = l, { of, rest } = countOf(s), w = (c: string): string => desk.word(c), id = `sit:${s.key}`, last = s.unmarked.length - 1;
  const ball = (n: string, tone: string): Node0 => h("i", { key: `${tone}${n}`, class: `d-ball t-${tone}`, ...body("marble", `${s.key}|${tone}${n}`, { "data-c": tone, "data-milk": "0", "data-z": "dayball" }) }, n);
  return h("div", { key: id, class: "d-lift", role: "img", "aria-label": saidOf(desk, s, name, foot, l.named), css: { "--span": l.span } },
    h("div", { class: "d-on" }, s.wrong.map((n) => ball(String(n), "bad")), s.wrong_unlisted && h("span", { key: "more", class: "d-with" }, ball(`+${s.wrong_unlisted}`, "bad"), h("em", null, w("hw_without_number"))),
      s.unmarked.map((n, i) => (i === last ? h("span", { key: "mark", class: "d-with" }, ball(String(n), "written"), h("em", null, w("hw_yours_to_mark"))) : ball(String(n), "written")))),
    h("div", { class: name.no ? "d-plate" : "d-plate words", ...body("plate", id, { "data-c": "plate", "data-lip": "1", "data-z": "dayplate" }) },
      h("span", { key: "name", class: "d-name" }, h("span", null, l.named && h("i", { key: "clip", class: "d-clip" }, sign(CLIP)), name.no && h("b", null, name.no), h("span", null, whole(name.step))), name.title && !l.long && h("small", null, name.title)),
      of > 0 ? h("span", { key: "count", class: "d-count" }, h("b", null, `${s.right}/${of}`), h("small", null, w(rest > 0 ? "hw_right_of_marked" : "hw_right"))) : s.total === 0 && h("span", { key: "count", class: "d-count" }, h("small", null, w("hw_no_count")))),
    foot !== "" && h("small", { key: "foot", class: "d-foot", css: { height: `${z.foot}px` } }, foot));
}
/** Dark and with its holes, so that it is no test and has no count; the mark is said only where it is known. */
const filmOf = (desk: Desk, l: FilmLift, body: Body, z: Sizes): Node0 => {
  const { film, over, foot } = l, name = film.name || desk.word("hw_film_no_name");
  return h("div", { key: `film:${film.key}`, class: "d-lift", role: "img", "aria-label": [desk.word("hw_film"), name, dayOf(desk, film.on), film.looked_at && desk.word("hw_film_marked"), foot].filter(Boolean).join(", "), css: { "--span": l.span } },
    h("div", { class: "d-film", ...body("plate", `film:${film.key}`, { "data-c": "ink", "data-z": "dayplate" }) }, h("small", null, over), h("b", null, whole(name))),
    foot !== "" && h("small", { key: "foot", class: "d-foot", css: { height: `${z.foot}px` } }, foot));
};
const shelfOf = (desk: Desk, x: Shelf, body: Body, z: Sizes): Child =>
  h("div", { key: x.id, class: ["d-shelf", x.feet && "feet"].filter(Boolean).join(" "), role: "group", "aria-label": x.day ? dayOf(desk, x.day) : desk.word("hw_day_unknown"), css: { height: `${x.high}px`, "margin-bottom": `${x.under}px` } },
    h("span", { class: "d-day" }, x.label && !x.base && (x.day ? [h("b", null, weekday(desk, x.day)), h("small", null, date(desk, x.day))] : h("small", null, desk.word("hw_day_unknown")))),
    h("div", { class: "d-lifts" }, x.lifts.map((l) => ("film" in l ? filmOf(desk, l, body, z) : liftOf(desk, l, body, z)))), h("i", { class: "d-rail", ...body("rail", `rail:${x.id}`) }));

/** Units of which the lines ask only for a preview or a film: there is nothing to solve, and "not on the LMS" would be read as said of the film. */
function onlyAhead(job: OpenJob): ReadonlySet<string> {
  const tabs = (job.answer?.content as { tabs?: readonly { unit_key: string | null; hows: readonly string[] }[] } | undefined)?.tabs ?? [], ahead = (hows: readonly string[]): boolean => hows.every((x) => x === "preview" || x === "preview_video");
  return new Set(tabs.flatMap((t) => (t.unit_key !== null && tabs.every((x) => x.unit_key !== t.unit_key || ahead(x.hows)) ? [t.unit_key] : [])));
}
/** The units that the homework itself names and that the LMS has nothing of since. With an older time or a list that is not whole, just that is said, and never that something was not done. */
function absentOf(job: OpenJob, e: Evidence, places: ReadonlyMap<string, Place>, body: Body, paper: boolean): { node: Node0; /** What is on it, line by line, so that its height is known. */ lines: string[] } | null {
  const { desk } = job, ahead = onlyAhead(job), none = e.units.filter((u) => u.sittings.length === 0 && !ahead.has(u.key));
  if (!none.length || e.as_of === null) return null;
  const line = (u: EvidenceUnit): { key: string; name: string; more: string } => { const at = places.get(u.key), name = at ? [at.no, [at.which || (at.step ? "" : at.title), at.step].filter(Boolean).join(", ")].filter(Boolean).join(" ") : u.title || desk.word("hw_unnamed_unit"); return { key: u.key, name, more: [u.on_the_day.length > 0 && desk.word("hw_one_that_day"), u.before && desk.word("hw_last_before", { day: dayOf(desk, u.before) })].filter(Boolean).join(" · ") }; };
  const all = none.map(line), head = `${desk.word("hw_named")}, `, says = e.whole ? desk.word("hw_not_there", { at: timeOf(desk, e.as_of) }) : desk.word("hw_not_shown_here");
  const node = h("div", { key: "named", class: "d-tag", ...body("sheet", "named", { "data-z": "daynote" }) }, h("p", null, sign(CLIP), head, h("strong", null, says)), h("ul", null, all.map((x) => h("li", { key: x.key }, h("b", null, x.name), h("span", null, x.more)))), paper && h("p", null, desk.word("hw_maybe_paper")));
  return { node, lines: [`xxx${head}${says}`, ...all.map((x) => `${x.name}   ${x.more}`), ...(paper ? [desk.word("hw_maybe_paper")] : [])] };
}
/** What is wrong with the reading itself. It hangs at the head, before anything that was read. */
function faultOf(desk: Desk, e: Evidence | undefined): string {
  const w = (c: string, fill?: Record<string, string | number>): string => desk.word(c, fill);
  if (!e) return w("hw_lms_unknown");
  const why = e.failed && e.failed !== "read_failed" ? ` ${desk.word(e.failed)}` : "", bare = !e.whole && !e.sittings.length && !e.units.length;
  if (e.failed && bare) return w("hw_list_failed") + why;
  if (e.given_on === "") return w("hw_no_given_day");
  const all = [e.as_of === null ? w(e.sittings.length ? "hw_never_read_some" : "hw_never_read") + why : e.failed && `${w("hw_read_failed")}${why} ${w("hw_older")}`, !e.whole && w("hw_not_whole")];
  return all.filter(Boolean).join(" ");
}

/** What the shelves do not say of the films: that none was seen or nothing is known; else what limits those that stand there, and their own "as of" where it is another than that of the tests. */
function filmsAt(desk: Desk, e: Evidence | undefined): string {
  if (!e?.films) return "";
  if (!e.films.list.length || e.films.as_of === null) {
    // The hour above holds for both where both were read then. A row breaks between two things said, never within one.
    const says = filmsSay(desk, e)!, above = e.as_of === null ? "" : desk.word("hw_as_of", { at: timeOf(desk, e.as_of) });
    return [says.head, ...says.more.filter((x) => x !== above)].filter((x) => typeof x === "string").map((x) => x.replaceAll(" ", "\u00a0")).join(" · ");
  }
  const f = e.films, at = timeOf(desk, e.films.as_of), copy = f.copy === true && e.copy !== true, own = copy || e.as_of === null || at !== timeOf(desk, e.as_of);
  return [own && desk.word("hw_films_as_of", { at }), f.failed && desk.word("hw_film_failed_newer"), copy && desk.word("hw_film_copy"), f.more && desk.word("hw_film_more")].filter((x) => typeof x === "string").map((x) => x.replaceAll(" ", "\u00a0")).join(" · ");
}

const filmsHigh = (apart: string, text: number, inner: number): number => (apart ? Math.round(linesOf(apart, text, inner) * text * 1.4) : 0);

/** All of it in one size of its letters: the shelves, what hangs at the head, and how high it stands. */
function planOf(job: OpenJob, e: Evidence | undefined, places: ReadonlyMap<string, Place>, body: Body, fault: string, wide: number, high: number, text: number) {
  const { desk } = job, z = sizes(text), inner = wide - 2 * z.pad, room = inner - z.day, cols = Math.max(1, Math.floor((room + z.between) / (z.least + z.between))), one = Math.floor((room - (cols - 1) * z.between) / cols);
  const { up, base } = e ? shelvesOf(desk, e, places, cols, one, z, text) : { up: [], base: [] };
  const nothing = e !== undefined && e.as_of !== null && e.whole && e.given_on !== "" && !up.some((x) => x.lifts.some((l) => "s" in l)), floor = e !== undefined && e.given_on !== "", absent = e ? absentOf(job, e, places, body, !nothing) : null;
  // A note under the lowest shelf stands clear of the depth of the floor.
  const low = floor && up.some((x) => x.feet) ? Math.round(text * 1.6) : 0;
  // What hangs at the head takes its room first, then the floor; the shelves get what is left.
  const rest = 2 * z.pad + z.head + filmsHigh(filmsAt(desk, e), text, inner) + (fault ? linesOf(fault, text, inner - 40) * text * 1.3 + 36 + (up.length || nothing ? 0 : text * 1.6) : 0) + (absent ? absent.lines.reduce((n, l) => n + linesOf(l, text, inner - 28), 0) * text * 1.4 + 26 : 0) + (nothing ? text * 6.6 : 0) + (floor ? z.floor : 0) + low, free = high - rest, all = heightOf([...up, ...base]);
  return { z, cols, one, up, base, absent, nothing, floor, low, free, fits: all <= free, high: Math.round(rest + Math.min(all, free)) };
}
function shaft(job: OpenJob, at: { wide: number; high: number; text: number; colour: string }, beside: boolean): Node0 {
  const { desk } = job, w = (c: string, fill?: Record<string, string | number>): string => desk.word(c, fill), body = beside ? SOLID : FLAT;
  const e = job.beside?.["evidence"] as Evidence | undefined, loads = !e && (job.answer === undefined || job.answer.code === "reading"), places = placesOf(desk, job.pupil), fault = loads ? "" : faultOf(desk, e), given = e?.given_on ?? "", apart = filmsAt(desk, e);
  const plan = (text: number): ReturnType<typeof planOf> => planOf(job, e, places, body, fault, at.wide, beside ? at.high : Infinity, text), plain = plan(at.text);
  // Larger only while it all fits, and while two plates still stand side by side where they did.
  const k = (beside ? LARGER : [1]).find((x) => { const p = plan(at.text * x); return p.fits && p.cols >= Math.min(2, plain.cols); }) ?? 1, { z, one, up, base, absent, nothing, floor, low, free, high } = k === 1 ? plain : plan(at.text * k), text = at.text * k;
  const turns = turnsOf([...up, ...base], free), turn = Math.min(Number(job.typed.get("days_turn") ?? 0), turns.length - 1), now = turns[turn]!, later = turns.slice(turn + 1).flat().reduce((n, x) => n + x.lifts.length, 0), draw = (x: Shelf): Child => shelfOf(desk, x, body, z);
  return h("section", { key: "days", class: beside ? "d-shaft" : "d-shaft on-paper", "aria-label": given ? w("hw_since", { day: dayOf(desk, given) }) : w("hw_since_homework"), css: { "--text": `${text}px`, "--d-day": `${z.day}px`, "--d-one": `${one}px`, "--d-between": `${z.between}px`, "--d-ball": `${z.ball}px`, "--d-plate": `${z.plate}px`, "--d-floor": `${z.floor}px`, ...(beside ? { width: `${at.wide}px`, height: `${turns.length > 1 ? at.high : high}px` } : {}) }, ...body("shaft", "shaft", { "data-c": at.colour, "data-z": "daypanel" }) },
    h("header", { key: "head", class: "d-head", css: beside ? { height: `${z.head + filmsHigh(apart, text, at.wide - 2 * z.pad)}px` } : {} }, h("h3", null, given ? w("hw_since", { day: dayOf(desk, given) }) : w("hw_since_homework")),
      h("p", { role: "status" }, loads ? w("hw_lms_reading") : e?.as_of && [h("b", null, w("hw_as_of", { at: timeOf(desk, e.as_of) })), e.copy && ` · ${w("hw_a_copy")}`]),
      apart && h("p", { key: "films" }, h("b", null, apart)),
      turns.length > 1 && key({ id: "days:turn", press: () => { job.typed.set("days_turn", String(later > 0 ? turn + 1 : 0)); desk.touch(); }, class: "d-turn", z: "dayplate" }, h("span", null, later > 0 ? w("hw_earlier_n", { n: later }) : w("hw_newest")))),
    fault !== "" && h("p", { key: "fault", class: "d-fault", ...body("note", "fault", { "data-z": "daynote" }) }, fault), absent?.node,
    h("div", { key: "way", class: "d-way", css: { "padding-bottom": `${beside ? low : 0}px` } }, nothing && h("p", { key: "nothing", class: "d-nothing" }, h("b", null, w(e!.films ? "hw_no_work_since" : "hw_nothing_since", { at: timeOf(desk, e!.as_of!) })), h("span", null, w("hw_maybe_paper"))),
      now.filter((x) => !x.base).map(draw)),
    floor && h("div", { key: "floor", class: "d-floor", ...body("floor", "floor") }, h("b", null, dayOf(desk, given)), h("span", null, w("hw_given_that_day"))),
    now.some((x) => x.base) && h("div", { key: "base", class: "d-base" }, h("p", { class: "d-that-day" }, w(now.some((x) => x.base && x.lifts.some((l) => "film" in l)) ? "hw_of_lesson_day" : "hw_on_lesson_day")), now.filter((x) => x.base).map(draw)));
}

/** Beside paper and machine, as high as both. */
export function daysBeside(job: OpenJob, at: Spot): Child {
  if (at.w < BESIDE) return null;
  const all = Math.min(at.w - 44, 1640), wide = Math.round((all - 30) * 0.49);
  return h("aside", { key: "beside", class: "r-near-beside" }, shaft(job, { wide, high: at.h - 66 - 40, text: at.text, colour: at.colour }, true));
}
/** On a narrow page: on the paper, under his lines, and it scrolls with them. */
export function daysOnPaper(job: OpenJob, at: Spot): Child {
  return at.w >= BESIDE || !job.shown ? null : shaft(job, { wide: at.w - 44, high: 0, text: at.text, colour: at.colour }, false);
}
