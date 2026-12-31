/** Sizes of the room, all in one place. Rule: nothing he presses is under 48 px, no word under 17 px; the rest gives way. */
import { FULL_WEEKS } from "../model.ts";

/** `PLATE`: a plate whose unit needs two lines for its name; with one line it is lower. */
export const PRESS = 48, GAP = 6, PLATE = 65, NARROW = 1000;
/** In a shaft of many: the row of flags, a plate of one line, the two lines under it. */
export const FLAGS = 54, LOW_PLATE = 46, FOOT = 47;
/** The bench of the phone is never lower than this. */
export const LOW_BENCH = 118;
export interface RoomSizes {
  narrow: boolean; head: number; line: number; /** The board: its height, the strip of the verdict keys, the frame. */ board: number; strip: number; frame: number;
  /** A shaft: its width, its name, its channel, the height of one ring, and what is left for marbles above a full tower. */ shaft: number; name: number; channel: number; ring: number; heap: number;
  /** The case on the wall, the bench and its front edge. */ case: number; bench: number; apron: number;
}
/** `less`: what bars above the room take. */
export function sizesOf(w: number, h: number, text: number, scale: number, pupils: number, less: number): RoomSizes {
  const narrow = w < NARROW, k = Math.max(0.85, Math.min(1.3, scale)), head = narrow ? 52 : 58, line = narrow ? 0 : Math.round(text * 2.2), strip = narrow ? 0 : Math.max(84, Math.round(80 * k)), frame = narrow ? 10 : 14, apron = narrow ? 0 : Math.round(text * 3.3);
  const free = h - less - head - line, bench = narrow ? Math.round(Math.max(LOW_BENCH, Math.min(190, free * 0.2))) : Math.round(Math.max(150, Math.min(250, free * 0.27))), kase = narrow ? 0 : Math.round(Math.min(290, w * 0.19));
  const board = narrow ? 0 : free - bench - apron - 26, name = Math.round(text * 3.3), channel = 34, shaft = narrow ? w - 2 * frame : Math.floor((w - kase - 44 - 2 * frame - 8 * (pupils - 1)) / Math.max(1, pupils));
  // Marbles and rings share what name, flags, plate and channel leave: at eight weeks a tower still lets a heap of three rows stand on it.
  const rise = narrow ? free * 0.36 - name - channel - PLATE - 2 * PRESS - 40 : (board - strip - 2 * frame - 14 - name - FLAGS - LOW_PLATE - FOOT - channel) * 0.56, ring = Math.max(5, Math.min(16, Math.floor(rise / FULL_WEEKS)));
  const heap = narrow ? 100 : Math.max(40, Math.min(100, Math.round(rise / 0.56 - ring * FULL_WEEKS)));
  return { narrow, head, line, board, strip, frame, shaft, name, channel, ring, heap, case: kase, bench, apron };
}
/** How wide a word of the sign letters is, in its own size: a Hangul syllable, a Latin letter, a gap. */
const emsOf = (s: string): number => [...s].reduce((n, c) => n + (/\p{Script=Hangul}/u.test(c) ? 0.82 : c === " " ? 0.28 : 0.46), 0);
/** The size, as a share of the text, at which a name stands in one line of this width: a name is never cut. Below `least` it takes two lines. */
export const nameFits = (name: string, width: number, text: number, most: number, least = 1.1): number => Math.max(least, Math.min(most, Math.floor((width / text / Math.max(0.1, emsOf(name))) * 100) / 100));
/** A name on a small front: whole where it fits, else its last word, which of a Korean name is all of it. Never cut in the middle. */
export const shortName = (name: string, width: number, px = 17): string => (emsOf(name) * px * 1.12 <= width ? name : name.trim().split(/\s+/).at(-1) ?? name);
/** On the phone: how many rows of marbles with their number the shaft has room for, and how high a ring may be. `left`: what name, plate and channel leave. */
export function phoneRise(left: number): { rows: number; ring: number } { const row = PRESS + GAP, rows = left >= 2 * row + 6 * FULL_WEEKS ? 2 : 1; return { rows, ring: Math.max(4, Math.min(14, Math.floor((left - rows * row) / FULL_WEEKS))) }; }
/** So many marbles with their number stand in one row of this width. */
export const across = (w: number): number => Math.max(1, Math.floor((w + GAP) / (PRESS + GAP)));
