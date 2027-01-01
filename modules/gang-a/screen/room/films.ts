/**
 * What was read of the pre-study films (R97), at each line of the homework that asked for one: a piece of film lies under the line, dark with the newest film on
 * it, blank where none was seen or nothing is known. All films stand on the shelf of their day in the shaft (days.ts).
 * Rule: it says what was read and as of when, never that none was uploaded. Which line a film belongs to is his to say: two lines that ask say the same.
 */
import { type Child, h, type Node0 } from "../kit.ts";
import type { Desk, Evidence, EvidenceFilm, OpenJob } from "./door.ts";
import type { Spot } from "./pages/all.ts";
import { layInto } from "./pages/split.ts";
import { date, dayOf, timeOf } from "./when.ts";

interface Says { head: string; film?: EvidenceFilm; more: (string | false | undefined)[] }
/** Below this the shaft has no place beside the paper and lies on it, under the lines. */
export const BESIDE = 1000;
/** The day in Seoul of a time of the store. */
const dayAt = (utc: string): string => { const at = Date.parse(utc); return Number.isNaN(at) ? "" : new Date(at + 9 * 36e5).toISOString().slice(0, 10); };

/** The one place that decides what is said; null: the homework asked for no film. */
export function filmsSay(desk: Desk, e: Evidence | undefined): Says | null {
  const f = e?.films, w = (c: string, fill?: Record<string, string | number>): string => desk.word(c, fill);
  if (!e || !f) return null;
  const at = f.as_of === null ? "" : timeOf(desk, f.as_of), copy = f.copy && w("hw_film_copy"), lost = f.unreadable ?? 0, blind = lost > 0 && w("hw_film_unreadable", { n: lost }), film = f.list[0];
  if (film) return {
    film, head: film.on_the_day ? w("hw_film_that_day", { day: date(desk, film.on) }) : w("hw_film_up", { day: dayOf(desk, film.on) }),
    more: [film.on_the_day && w("hw_film_maybe_before"), /* The shelf says it always; here what limits the reading comes first, in one row. */ film.looked_at && !f.failed && !copy && w("hw_film_marked"), f.list.length > 1 && w("hw_film_others", { n: f.list.length - 1 }), f.more && w("hw_film_more"), blind, f.failed && w("hw_film_not_after", { at }), copy],
  };
  if (f.more) return { head: w("hw_film_not_shown"), more: [blind, w("hw_as_of", { at })] };
  // From here on the list is empty, and that alone says nothing: first whether it was read at all, and after the homework.
  if (f.as_of === null) return { head: w(f.failed ? "hw_film_failed" : "hw_film_never"), more: [w("hw_film_unknown")] };
  if (e.given_on === "") return { head: w("hw_film_no_day"), more: [w("hw_film_day_unknown")] };
  // Of the homework only the day is known: a list read on that day may be from before it.
  if (dayAt(f.as_of) <= e.given_on) return { head: w(f.failed ? "hw_film_failed" : "hw_film_not_since"), more: [w("hw_film_unknown"), w("hw_film_last_read", { at })] };
  if (f.failed) return { head: w("hw_film_failed_newer"), more: [blind, w("hw_film_none_until", { at }), copy] };
  // The head alone stands on a phone: one that may be since the homework goes before "none seen".
  if (blind) return { head: blind, more: [w("hw_film_no_other"), w("hw_as_of", { at }), copy] };
  return { head: w("hw_film_none_seen"), more: [w("hw_as_of", { at }), copy] };
}

function reel(desk: Desk, s: Says): Node0 {
  const name = s.film && (s.film.name || desk.word("hw_film_no_name")), more = s.more.filter(Boolean).join(" · ");
  return h("div", { key: "reel", class: s.film ? "d-reel" : "d-reel blank", role: "note", "aria-label": [desk.word("hw_film"), s.head, name, more].filter(Boolean).join(", ") },
    h("b", null, s.head), name && h("span", { class: "d-reel-name" }, name), more !== "" && h("small", null, more));
}

/** The lines as the face draws them, and under each that asked for a film what was read. Where no line says that it asks, once below them all. */
export function filmsAtLines(job: OpenJob, lines: Child, at: Spot): Child {
  const says = filmsSay(job.desk, job.beside?.["evidence"] as Evidence | undefined);
  if (!says) return lines;
  const tabs = (job.answer?.content as { tabs?: readonly { index: number; hows: readonly string[] }[] } | undefined)?.tabs ?? [], ask = new Set(tabs.filter((t) => t.hows.includes("preview_video")).map((t) => `tab:${t.index}`));
  const here = (x: Node0): boolean => (ask.size ? x.tag === "li" && ask.has(String(x.props.key)) : x.props.class === "hw-tabs");
  // On a narrow page a later line and the shaft lie below what is in sight: the head of the paper says it too, in room that is there anyway.
  const head = at.w < BESIDE && !tabs.slice(0, 2).some((t) => ask.has(`tab:${t.index}`));
  return layInto(lines, (x) => (here(x) ? reel(job.desk, says) : head && x.props.class === "hw-facts" ? h("p", { key: "film", class: says.film ? "d-brief" : "d-brief blank" }, says.head) : null));
}
