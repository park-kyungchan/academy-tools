/** The reading of a pupil's results as he sees it (contract R94): one face, what it says, and the key. What it says is decided in `reading.ts`. */
import type { Desk } from "../desk.ts";
import { h, type Node0 } from "../dom.ts";
import { gone, watch } from "../kit/clock.ts";
import { shortName } from "../kit/sizes.ts";
import { COPY_MS, readingOf, type Reading } from "../reading.ts";
import { icon } from "./plate.ts";

const AGAIN = "M19.5 12a7.5 7.5 0 1 1-2.3-5.4M19.5 3.5v4.5H15", PRESSED = "M5 12.5l5 5L19.5 7";
/** `press`: a tool that does more with it than read. `off`: why nothing can be pressed there now, as a word. */
export interface ReadingKey { id: string; press?: () => void; off?: string }

const face = (desk: Desk, r: Reading): Node0 => watch(r.is === "runs" ? "runs" : r.watch, { since: r.since, now: desk.clock(), at: r.at ? new Date(r.at) : null, n: r.n, more: r.more, older: r.older ? COPY_MS : 0 });
const head = (desk: Desk, r: Reading): Node0 => h("p", { key: "head", class: "reading-head" }, h("b", null, r.head), r.since > 0 && gone(r.since, desk.clock()));

/** On a sheet: all of it. */
export function reading(desk: Desk, pupil: string, k: ReadingKey): Node0 {
  const r = readingOf(desk, pupil), off = r.pressed ? r.key : k.off ? desk.word(k.off) : "";
  return h("div", { key: "results", class: "reading", "data-is": r.is }, h("div", { class: "reading-on" }, face(desk, r),
    h("div", { key: "says", class: "reading-says", role: "status" }, head(desk, r), r.lines.length > 0 && h("div", { key: "lines", class: "reading-lines" }, r.lines.map((x) => h("p", null, x)))),
    h("button", { key: "key", type: "button", class: r.pressed ? "reading-key pressed" : "reading-key", "data-press": k.id, "aria-disabled": off ? "true" : undefined, "aria-label": off && !r.pressed ? `${r.key}. ${off}` : undefined, press: () => { if (!off) (k.press ?? (() => void desk.read(pupil, true)))(); } },
      icon(r.pressed ? PRESSED : AGAIN), h("span", null, r.key))));
}
/** What of the key is not words: its face and the room around it. */
const FACE = 62;
/**
 * In the line of one pupil on the phone, where there is no sheet, all of it is the key. So its first line is always the word of the key, which
 * changes at his press whatever goes on already; below it how it goes, whole or not at all: whoever hears the page is told everything.
 */
export function readingLine(desk: Desk, pupil: string, width = Infinity): Node0 {
  const r = readingOf(desk, pupil), said = [...new Set([r.short.key, r.head, ...r.lines].map((x) => x.replace(/\.$/, "")))].join(". "), goes = r.short.says.find((x) => shortName(x, width - FACE) === x);
  return h("button", { key: "reading", type: "button", class: "reading-line", "data-is": r.is, "data-press": `read-today:${pupil}`, "aria-disabled": r.pressed ? "true" : undefined, "aria-label": said, press: () => { if (!r.pressed) void desk.read(pupil, true); } },
    h("span", { class: "reading-short" }, h("b", null, r.short.key), goes && h("small", null, goes, r.since > 0 && gone(r.since, desk.clock()))), face(desk, r));
}
