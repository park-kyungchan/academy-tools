/**
 * Today's last board, kept on this device, so that the page opened anew without its server shows the lesson and not an empty wall.
 * Rule: only this day, only to look at, and only what the board shows: names, sections, numbers and their age, and how much waits at each machine.
 * No word that he or the LMS wrote about a pupil is in it, no revision, and nothing of what stands beside the board.
 */
import { z } from "zod";
import { board as boardForm, book as bookForm, settings as settingsForm, type Board, type BookUnit, type Settings } from "../contract/messages/api.ts";
import { day as dayForm, utc } from "../contract/messages/press.ts";
import type { BoardRow } from "../contract/schema/functions.ts";
import type { Desk } from "./desk.ts";
import type { Node0 } from "./dom.ts";
import { waitingFor } from "./frame.ts";

/** So long he waits for the live board before he gets the kept one; a server that is known to be away is not waited for. */
export const SPARE_MS = 3_000;
/** By kind of job, how many rows wait for each pupil; under "" those of the class. */
const counts = z.record(z.string(), z.record(z.string(), z.number().int().positive()));
const keptForm = z.object({ v: z.literal(1), day: dayForm, at: utc, parts: z.array(z.object({ board: boardForm, waits: counts })).min(1).max(2), books: z.array(bookForm), settings: settingsForm });
export type KeptDay = z.infer<typeof keptForm>;
export type Waits = z.infer<typeof counts>;

/** The day at the academy, whatever zone the device is set to: Korea has no summer time. */
export const academyDay = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
/** How long this day still lasts there. */
export const restOfDay = (ms: number): number => Date.parse(academyDay(ms)) + 86_400_000 - 9 * 3_600_000 - ms;

const BLANK = { revision: "", about: "", label: "", state: "", kind: "", day: "", n: 0, text: "", early: 0, copied: 0, was: "" };
/** Of a row the fields that its marble, plate or name shows; null for a row that is told as a number only. */
function lean(r: BoardRow, today: string): BoardRow | null {
  const { part, student, key, about, label, state, kind, day, n, early } = r, row = { ...BLANK, part, student, key };
  switch (part) {
    case "pupil": return { ...row, label };
    case "class": return { ...row, state };
    // Of a book `text` is the unit of today.
    case "book": return state === "in_use" ? { ...row, about, label, state, kind, day, text: r.text } : null;
    case "section": return { ...row, about, label, state, kind, day, early };
    case "item": return { ...row, about, label, state, kind, day, n, early };
    // That a pupil is not here is on the board; why, is not kept.
    case "record": return kind === "N" && day === today ? { ...row, state, kind, day } : null;
    default: return null;
  }
}
/** What the machines say of one lesson part. */
function waitsOf(desk: Desk, board: Board): Waits {
  const pupils = desk.pupilsIn(board.part), here = { pupils: () => pupils, board, effects: desk.effects, rows: () => desk.rows(), isLeft: (...x: Parameters<Desk["isLeft"]>) => desk.isLeft(...x) } as unknown as Desk;
  return Object.fromEntries(desk.faces.map((f): [string, Record<string, number>] => [f.kind, Object.fromEntries([null, ...pupils].map((p): [string, number] => [p?.key ?? "", waitingFor(here, f, p).length]).filter(([, n]) => n > 0))]).filter(([, x]) => Object.keys(x).length > 0));
}
/** Null when none of these boards is today's: another day is never kept. */
export function keptOf(desk: Desk, boards: readonly Board[], books: ReadonlyMap<string, readonly BookUnit[]>, now: number): KeptDay | null {
  const today = academyDay(now), mine = boards.filter((b) => b.day === today);
  if (mine.length === 0) return null;
  const parts = mine.map((b) => ({ waits: waitsOf(desk, b), board: boardForm.parse({
    seq: 0, day: b.day, part: b.part, read_at: b.read_at, rows: b.rows.map((r) => lean(r, today)).filter((r) => r !== null), effects_waiting: 0, store: "here", lms: "away",
    // Who comes when, or a day without a lesson would look like one; and the sign on the door.
    ...(b.next ? { next: b.next.map(({ student, name, part, day }) => ({ student, name, part, day, class_label: "" })) } : {}),
    days: b.days.filter((d) => d.student === "" && d.kind === "closed").map(({ day, kind, label }) => ({ key: "", revision: "", day, kind, label, student: "" })),
  }) }));
  const used = new Set(parts.flatMap((p) => p.board.rows.filter((r) => r.part === "book").map((r) => r.about)));
  return { v: 1, day: today, at: new Date(now).toISOString().replace(/\.\d+Z$/, "Z"), parts, books: [...used].flatMap((edition) => { const units = books.get(edition); return units ? [{ edition, units: [...units] }] : []; }), settings: desk.settings as Settings };
}
/** What lay on the device, if it is today's and whole. */
export function todays(raw: unknown, now: number): KeptDay | null {
  const k = keptForm.safeParse(raw), today = academyDay(now);
  return k.success && k.data.day === today && k.data.parts.every((p) => p.board.day === today) ? k.data : null;
}
/** So many nameless rows, for whoever counts what waits. */
export const nameless = (n: number, student: string): BoardRow[] => Array.from({ length: n }, (_, i) => ({ ...BLANK, part: "effect", student, key: `kept:${i}` }));

/** Ways of looking: going to a pupil, a part or a section, turning a page, hiding the names, asking for the board again. Every other key does something. */
const LOOKS = /^(part|pupil|tab|opens|rest|before|unit|crumb|glance|try):|^(out|hide|close|board-again|tray:back|tray:on)$/;
export const onlyLooks = (id: string): boolean => LOOKS.test(id);
/** Over the whole drawing: every key that does something is off, lies sunk where it has a body, and a press on it says why. So no view needs to know of it, and none can forget. */
export function sealed<T>(nodes: T, desk: Desk): T {
  const why = desk.word("kept_board_off"), seal = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(seal);
    if (x === null || typeof x !== "object") return x;
    const n = x as Node0, id = n.props["data-press"], children = n.children.map(seal) as Node0["children"];
    if (typeof id !== "string" || onlyLooks(id)) return { ...n, children };
    const { hold: _h, input: _i, "aria-pressed": _p, ...props } = n.props, said = props["aria-label"], body = props["data-b"];
    return { ...n, children, props: { ...props, class: [props.class, "off", "kept-off"].filter(Boolean).join(" "), "aria-disabled": "true", ...(typeof said === "string" ? { "aria-label": `${said}. ${why}` } : {}), ...(body === undefined || body === "marble" ? {} : { "data-off": "1" }), press: () => desk.keptSays() } };
  };
  return seal(nodes) as T;
}
