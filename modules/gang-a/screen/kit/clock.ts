/** The clocks of the room. Rule: a clock tells the right time or none; its hands are moved where they stand and never by drawing the page. */
import { h, type Node0 } from "../dom.ts";

let ticks = false;
function set(): void { const d = new Date(), m = d.getMinutes(), hour = (d.getHours() % 12) + m / 60; for (const e of globalThis.document?.querySelectorAll?.<HTMLElement>(".k-dial") ?? []) { e.style.setProperty("--m", `${m * 6}deg`); e.style.setProperty("--h", `${hour * 30}deg`); } }
/** The dial of the record clock: the time of day, moved once a minute. */
export function dial(o: { x?: number; y?: number } = {}): Node0 {
  if (!ticks) { ticks = true; const next = (): void => { set(); setTimeout(next, 60_000 - (Date.now() % 60_000)); }; next(); }
  const d = new Date(), m = d.getMinutes(), hour = (d.getHours() % 12) + m / 60;
  return h("span", { key: "dial", class: "k-dial", css: { "--m": `${m * 6}deg`, "--h": `${hour * 30}deg`, ...(o.x === undefined ? {} : { left: `${o.x * 100}%`, top: `${(o.y ?? 0) * 100}%` }) }, "aria-hidden": "true" }, h("i", null), h("i", null), h("i", null));
}

// ---- The stopwatch: since when something goes on (contract R94) ----------------------------------------------------
/** Once round the face: as long as the reading of one pupil's results takes at most, as a rule. Whatever goes on beyond it says that it takes longer. */
export const LAP_MS = 120_000;
const figures = (ms: number): string => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
let steps = false;
/** One second for every stopwatch on the page. Without one it stops by itself, so that nothing runs at rest. */
function step(): void {
  const all = [...(globalThis.document?.querySelectorAll?.<HTMLElement>("[data-since]") ?? [])];
  if (all.length === 0) { steps = false; return; }
  for (const e of all) { const gone = Date.now() - Number(e.dataset["since"]), words = e.firstChild; e.style.setProperty("--t", String(Math.max(0, gone) / LAP_MS)); if (words?.nodeType === 3) words.nodeValue = figures(gone); }
  setTimeout(step, 1000);
}
const going = (since: number, now: number): { "data-since": string; css: Record<string, number> } => {
  if (!steps && globalThis.document) { steps = true; setTimeout(step, 1000); }
  return { "data-since": String(since), css: { "--t": Math.max(0, now - since) / LAP_MS } };
};
/** The figures beside the face. They step also where he wants no movement: they are how he sees that it has not hung. Whoever hears the page is not told each second. */
export const gone = (since: number, now: number): Node0 => h("span", { key: "gone", class: "k-gone", "aria-hidden": "true", ...going(since, now) }, figures(now - since));
export type WatchIs = "waits" | "runs" | "stands" | "new" | "same" | "fell" | "unknown";
const TICK = "M5 12.5l5 5L19.5 7";
/**
 * One face for all that happens to a reading, always in the same place: the hand waits at twelve, runs and leaves its ink behind, or stands
 * at the time as of which the results are. What came of it lies on the face: how many are new, or a tick for nothing new. `more`: one more follows. `older`: so many milliseconds
 * before that time a part of them may be from; the face carries them as ink behind the hand.
 */
export function watch(is: WatchIs, o: { since?: number; now?: number; at?: Date | null; n?: number; more?: boolean; older?: number } = {}): Node0 {
  const at = is === "stands" && o.at ? o.at : null, m = at ? at.getMinutes() : 0, runs = is === "runs" && o.since !== undefined ? going(o.since, o.now ?? Date.now()) : null;
  return h("span", { key: "watch", class: at && o.older ? `k-watch is-${is} is-older` : `k-watch is-${is}`, "aria-hidden": "true", ...(runs ?? {}), ...(at ? { css: { "--m": `${m * 6}deg`, "--h": `${((at.getHours() % 12) + m / 60) * 30}deg`, ...(o.older ? { "--older": `${o.older / 10_000}deg` } : {}) } } : {}) },
    is === "new" ? h("b", null, o.n ?? "") : is === "same" ? h("svg", { viewBox: "0 0 24 24" }, h("path", { d: TICK })) : is === "fell" ? h("b", null, "!") : is === "unknown" ? h("b", null, "?") : [at && h("i", { class: "of-hour" }), h("i", { class: "of-hand" })],
    o.more && h("small", { key: "more" }, "+1"));
}
