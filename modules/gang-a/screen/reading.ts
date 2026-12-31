/**
 * How it stands with the reading of a pupil's results, in words (contract R94). The one place that decides it: the pupil's sheet, the pupil's
 * card and the clinic all say what stands here. Rule: it is read from the row of the board, so that it is the same after a reload and on another
 * device; his own press counts beside it only until a row tells it (`Desk.readPress`).
 */
import { academyDay } from "./kept-day.ts";
// Only its type: the faces of the jobs come here too, and the desk waits for them while it is loaded.
import type { Desk } from "./desk.ts";
import { LAP_MS, type WatchIs } from "./kit/clock.ts";
import { dayText } from "./views/remind.ts";

/** So much older than `at` a part from the copy of edu-ops may be: it answers no longer than ten minutes after it was read (`TIER2_FRESH_FOR_S` in its cache.ts; the two lists that a reading asks for, `rangeAnswers` and `readTextbookResults` in its readers.ts). */
export const COPY_MS = 10 * 60_000;
export interface Reading {
  is: "kept" | "never" | "stands" | "waits" | "runs" | "new" | "same" | "failed" | "no_line" | "not_taken";
  /** What he sees first, and what stands below it, the most important line first. */
  head: string; lines: string[];
  watch: WatchIs;
  /** While it is being read: since when, in milliseconds; else 0. */ since: number;
  /** One more reading follows this one, by his press. */ more: boolean;
  /** How many new results the last reading brought. */ n: number;
  /** As of when the results stand; "" when none were ever read. */ at: string;
  /** A part of them came from the copy, and may be older than `at` by up to `COPY_MS`. */ older: boolean;
  /** Why they could not be read; "" when nothing is wrong. */ why: string;
  /** The word on the key, and whether his press already counts: then there is nothing to press. */ key: string; pressed: boolean;
  /** On the phone it is one key with room for two short lines: its word, and below it the first of these that fits whole. */ short: { key: string; says: string[] };
}
/** Wanted or going on: then nothing may say that this pupil's results are not read, or that there are none. */
export const isUnderWay = (r: Reading): boolean => r.is === "waits" || r.is === "runs";
/** With the day when it is not today: "4:20" alone would be taken for this afternoon. */
function timeOf(desk: Desk, utc: string): string {
  const day = academyDay(Date.parse(utc)), clock = desk.clockAt(utc);
  return day === academyDay(desk.clock()) ? clock : `${dayText(desk, day)} ${clock}`;
}

/** From when to when, each word once: "04:30–04:40 PM", and in Korean the half of the day before the first of them. */
function spanOf(desk: Desk, utc: string): string {
  const a = timeOf(desk, new Date(Date.parse(utc) - COPY_MS).toISOString()).split(" "), b = timeOf(desk, utc).split(" ");
  while (b.length > 1 && a[a.length - b.length] === b[0]) b.shift();
  while (a.length > 1 && b.length > 1 && a.at(-1) === b.at(-1)) a.pop();
  return `${a.join(" ")}${desk.settings.language === "ko" ? "~" : "\u2013"}${b.join(" ")}`;
}

export function readingOf(desk: Desk, pupil: string): Reading {
  const row = desk.resultsOf(pupil), own = desk.readPress(pupil), w = desk.word.bind(desk), at = row?.at ?? "", older = row?.copy === true && at !== "", as = at ? (older ? spanOf : timeOf)(desk, at) : "";
  const say = (is: Reading["is"], watch: WatchIs, head: string, lines: (string | false | undefined)[], more: Partial<Omit<Reading, "short">> = {}, short: string[] = [head], press = more.key ?? w("read_today")): Reading =>
    ({ is, watch, head, lines: lines.filter((x): x is string => Boolean(x)), since: 0, more: false, n: 0, at, older, why: "", key: w("read_today"), pressed: false, ...more, short: { key: press, says: short.filter(Boolean) } });
  const asOf = as && w("results_as_of", { at: as }), shown = as && w("reading.shown", { at: as }), goOn = w("reading.go_on");
  // The board that the device kept holds nothing of the readings (`kept-day.ts`): what it does not hold is not "never read".
  if (desk.keptAt) return say("kept", "unknown", w("not_known"), []);
  // Without a line nothing is known of a reading but what he pressed himself.
  const waitsForLine = own?.how === "no_line", under = row?.begun !== undefined || row?.asked !== undefined;
  if (waitsForLine || (!desk.outbox.line && under)) return say("no_line", waitsForLine ? "waits" : "unknown", w("line_away"), [w(waitsForLine ? "reading.once_line" : "reading.not_told"), shown], { why: w("line_away"), ...(waitsForLine ? { key: w("reading.pressed"), pressed: true } : {}) }, waitsForLine ? [w("reading.once_line"), w("line_away")] : [w("line_away")]);
  const sent = own?.how === "sent" ? new Date(own.at).toISOString() : undefined;
  if (row?.begun !== undefined) {
    const since = Date.parse(row.begun), again = row.again ?? sent;
    return say("runs", "runs", w("reading.now"), [w(again ? "reading.then_again" : desk.clock() - since >= LAP_MS ? "reading.long" : "reading.up_to"), goOn, shown],
      { since, more: again !== undefined, key: w(again ? "reading.pressed" : "reading.once_more"), pressed: again !== undefined });
  }
  const asked = row?.asked ?? sent;
  if (asked !== undefined) { const his = sent !== undefined || row?.by === "press"; return say("waits", "waits", w("reading.waits"), [w("reading.since", { at: timeOf(desk, asked) }), goOn, shown], his ? { key: w("reading.pressed"), pressed: true } : {}); }
  // It was not taken, and no row has answered it since: the desk tells that, by one rule and never by the clock of the device (`answersPress`).
  if (own?.how === "not_taken") return say("not_taken", "fell", w("read_failed"), [w("reading.not_through"), w("reading.press_again"), shown], { why: w("reading.not_through") }, [w("reading.not_through"), w("read_failed")], w("reading.press_again").replace(/\.$/, ""));
  if (row?.code) {
    // The headline says already that it could not be read.
    const nobody = row.code === "not_known_yet", why = row.code === "read_failed" ? "" : w(nobody ? "reading.nobody" : row.code);
    return say("failed", "fell", w("read_failed"), [why, nobody && w("reading.tries_itself"), row.ended !== undefined && w("reading.tried", { at: timeOf(desk, row.ended) }), shown], { why: why || w("read_failed") }, [why, w("read_failed")]);
  }
  if (!at) return say("never", "stands", w("pc_results_none"), []);
  // The day alone, where the hour finds no room: never the hour without its day.
  const day = academyDay(Date.parse(at)), age = [asOf, as, day === academyDay(desk.clock()) ? "" : dayText(desk, day)];
  const n = row?.fresh_results, copy = older ? [w("reading.copy_anew"), w("reading.copy")] : [];
  // Something that the LMS names did not come. A second press reads the same, so nothing is asked of him.
  const part = row?.part === true;
  if (part && !n) return say("stands", "stands", w("reading.part"), [asOf, ...copy], {}, [w("reading.part_too")]);
  // "Nothing new" is said of the LMS, never of a copy.
  if (n === undefined || (older && n === 0)) return say("stands", "stands", asOf, copy, {}, age);
  const came = n > 0 ? w(n === 1 ? "reading.new_1" : "reading.new_n", { n }) : w("reading.nothing_new"), dated = [`${came} \u00b7 ${as}`, came];
  // The face bears the number already, so what is missing takes the line.
  return n > 0 ? say("new", "new", came, [part && w("reading.part_too"), asOf, ...copy], { n }, part ? [w("reading.part_too"), came] : dated) : say("same", "same", came, [asOf], {}, dated);
}
