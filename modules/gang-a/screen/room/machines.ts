/** The machines and things as they stand in the room: each shows how much waits and for whom, and a press goes to it. */
import { type Child, dial, fittingRows, h, inkOf, nameFits, type Node0, partVar, ROWS_HIGH, type Shown, sign, tells, type TellRow, type Thing } from "../kit.ts";
import { isAt, isAway, isHidden, lacksNext } from "./calls.ts";
import { type Desk, type Face, type Pupil, toolSays, waitingFor } from "./door.ts";
import { THINGS } from "./things/all.ts";

export interface Machine { face: Face; thing: Thing; shown: Shown; says: { text: string; asks: boolean } | null; /** Whom a press opens it for; null for the class. */ whom: Pupil | null; waits: readonly Pupil[]; /** How far each pupil is at it, in the order of the shafts. */ rows: readonly TellRow[] }
/** A kind without a thing of its own stands in the case as a plain box. */
const PLAIN = (kind: string): Thing => ({ kind, stands: "case", build: (k) => ({ solid: k.group([]) }) });
export const thingOf = (kind: string): Thing => THINGS.find((t) => t.kind === kind) ?? PLAIN(kind);
/** What a press on it would open for this pupil, or for the class: null when there is nothing. */
export function opens(desk: Desk, face: Face, p: Pupil | null): unknown {
  const day = desk.board?.day ?? "", rows = waitingFor(desk, face, p);
  if (p) return face.input(p, rows[0], day);
  for (const r of rows) { const i = face.input(null, r, day); if (i !== null) return i; }
  return face.input(null, undefined, day);
}
const RANK = new Map(THINGS.map((t, i) => [t.kind, i]));

/** In the order of their places, which never changes with the day. */
export function machinesOf(desk: Desk, colour: (k: string) => string): Machine[] {
  const pupils = desk.pupils(), here = pupils.find((p) => p.key === (desk.at.pupil || desk.present));
  return desk.faces.map((face): Machine => {
    const alone = face.of === "class", each = alone ? [] : pupils.map((p) => { const n = Math.max(waitingFor(desk, face, p).length, Number(face.kind === "next_time" && !isAway(desk, p) && lacksNext(desk, p))), is = isAt(desk, face, p, n); return { p, is, n: is === "away" ? 0 : n }; }), ofClass = alone || face.of === "both" ? waitingFor(desk, face, null).length : 0;
    // Whoever is away has nothing to show him tonight, so that one does not wait here.
    const waits = each.filter((x) => x.n > 0).map((x) => x.p), of = here && (desk.at.pupil || waits.includes(here)) ? [here, ...waits] : waits;
    // It says "waits" for whoever waits, so a press goes there too: to a pupil it can open, then to the class, and only then to one for whom it lies empty.
    const go = (all: readonly Pupil[]): Pupil | undefined => all.find((p) => opens(desk, face, p) !== null), whom = alone ? null : go(of) ?? (ofClass > 0 && opens(desk, face, null) ? null : go(here ? [here, ...pupils] : pupils) ?? here ?? pupils[0] ?? null);
    const says = (alone ? [desk.classSubject] : pupils.map((p) => p.key)).map((s) => toolSays(desk, face, s)).filter((x) => x !== null).sort((a, b) => Number(b.asks) - Number(a.asks))[0] ?? null;
    const rows = each.map((x): TellRow => ({ key: x.p.key, name: x.p.name, colour: colour(x.p.key), is: x.is, hidden: isHidden(desk, x.p) }));
    const unread = face.round ? pupils.reduce((n, p) => n + p.rest.filter((r) => face.round!(r)).length, 0) : 0;
    const state = pupils.flatMap((p) => desk.linesOf(face, p.key, {})).at(-1)?.state ?? "";
    return { face, thing: thingOf(face.kind), shown: { n: Math.max(ofClass, each.reduce((n, x) => n + x.n, 0)), who: each.map((x) => ({ colour: colour(x.p.key), n: x.n, is: x.is })), unread, open: pupils.reduce((n, p) => n + p.count, 0), state }, says, whom, waits, rows };
  }).sort((a, b) => (RANK.get(a.face.kind) ?? 99) - (RANK.get(b.face.kind) ?? 99));
}
export function goTo(desk: Desk, m: Machine, p: Pupil | null = m.whom): void {
  void desk.openJob(m.face.kind, p?.key ?? desk.classSubject, opens(desk, m.face, p));
}
/** `high`: the pixels of a whole machine there; `wide`: what a name has on its front. */
export const bodyOf = (m: Machine, id = `thing:${m.face.kind}`, high = 240, wide = 78): Node0 => h("i", { class: "r-body", css: { "--body": partVar(m.thing.body ?? "desk"), "--on-body": inkOf(m.thing.body ?? "desk") }, "data-b": m.face.kind, "data-id": id, ...Object.fromEntries(Object.entries(m.thing.shows?.(m.shown) ?? {}).map(([k, v]) => [`data-${k}`, v])), "aria-hidden": "true" }, m.face.sign && sign(m.face.sign), m.thing.dial && dial(m.thing.dial), m.thing.tells && tells(m.face.kind, m.thing.tells, m.thing.tells.as === "cards" ? "board" : m.thing.body ?? "desk", fittingRows(m.rows, high * ROWS_HIGH), wide), m.face.kind === "print" && m.shown.n > 0 && h("span", { key: "count", class: "r-count" }, m.shown.n));
/** For whom, by their colours. */
const dots = (all: readonly Pupil[]): Child => h("span", { class: "r-dots", "aria-hidden": "true" }, all.map((p) => h("i", { css: { "--c": `var(--c-${p.key})` } })));
/** Its name, and below it in words what it shows. */
export function thingKey(desk: Desk, m: Machine, high: number, /** What its name has, where that is little: it grows smaller, down to 17 px, before it is cut. */ wide = 0): Node0 {
  const { face, shown, says, thing } = m, n = shown.n, name = desk.word(face.kind), saved = face.kind === "daily_record" && desk.keptAt === "" ? m.rows.filter((r) => r.is === "saved" || r.is === "sent").length : -1, state = says?.text ?? (saved >= 0 && m.rows.length > 0 ? desk.word("call.saved", { n: saved, of: m.rows.length }) : n > 0 ? desk.word("room.waits_n", { n }) : desk.word("room.quiet"));
  return h("button", { key: face.kind, type: "button", class: ["r-thing", n > 0 && "waits", says?.asks && "asks"].filter(Boolean).join(" "), css: { "--wide": thing.wide ?? 1, "--high": `${Math.round(high * (thing.high ?? 1))}px` }, "data-press": `job:${face.kind}`, "aria-label": [name, state, m.waits.map((p) => p.name).join(" ")].filter(Boolean).join(", "), press: () => goTo(desk, m) },
    bodyOf(m, undefined, high), h("span", { class: "r-label" }, h("strong", wide > 0 ? { css: { "--em": nameFits(name, wide, desk.settings.text_px, 1.05, Math.min(17, desk.settings.text_px) / desk.settings.text_px) } } : null, name), thing.stands === "case" ? n > 0 && h("b", { "aria-hidden": "true" }, n) : h("span", null, says?.asks && h("i", null, "?"), n > 0 || says || saved >= 0 ? state : "", m.waits.length > 0 && dots(m.waits))));
}