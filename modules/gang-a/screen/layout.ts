/** From width, height and fold to the sizes of everything. It never asks which device it is (his, P1). */
import type { Shape } from "../contract/device/port.ts";
import { FULL_WEEKS } from "./model.ts";

/** bench: all pupils of the part. one: one pupil. half: folded, the sheet above and the keys below. glance: a closed cover. */
export type Mode = "bench" | "one" | "half" | "glance";
export interface Layout {
  mode: Mode; width: number; height: number; text: number;
  head: number; deck: number;
  /** One lane: its height, the side of a plate, the room a plate may rise, the lip in front with the names. */
  lane: number; key: number; rise: number; lip: number; week: number;
  /** The plates of the open unit when one pupil fills the page. */
  bigKey: number; bigRise: number; bigWeek: number;
  /** Room beside the plates for the jobs. */
  aside: number;
}

export const SMALLEST_KEY = 48;
/** How small he may set the text, on every device (his, 2026-12-26). */
export const SMALLEST_TEXT = 11;
const between = (low: number, x: number, high: number): number => Math.round(Math.max(low, Math.min(high, x)));

export function layoutOf(s: Shape, o: { text_px: number; parts_scale: number; pupils: number }): Layout {
  const narrow = s.width < 700, text = Math.max(SMALLEST_TEXT, o.text_px), k = o.parts_scale;
  const lip = Math.round(text * 1.62), keyFor = (n: number): number => Math.max(SMALLEST_KEY, n);
  const head = Math.max(56, Math.round(text * 3)), deckPc = Math.max(94, Math.round(66 * Math.max(1, k) + text * 1.7));
  const pupils = Math.max(1, o.pupils), room = s.height - head - deckPc - 14;
  const lane = Math.min(Math.floor(room / pupils) - 8, 290);
  const mode: Mode = s.height < 430 && s.width < 500 ? "glance" : s.width >= 900 && lane >= lip + SMALLEST_KEY + 18 ? "bench" : narrow && s.fold === "half" ? "half" : "one";
  const h = mode === "bench" ? lane : Math.round(lip + keyFor(56 * k) + (s.height > 640 ? 44 : 26) + 8);
  const key = between(SMALLEST_KEY, Math.min((h - lip) * 0.6, s.height > 960 ? 118 : 88) * k, Math.max(SMALLEST_KEY, h - lip - 20));
  const rise = Math.max(14, Math.min(130, h - lip - key - 8));
  const bigKey = keyFor(between(56, (narrow ? 60 : 78) * k, 120)), bigRise = mode === "half" ? 24 : between(34, s.height * 0.075, 72);
  const deck = mode === "bench" || !narrow ? deckPc : mode === "half" ? Math.floor(s.height / 2) : Math.round(2 * keyFor(54 * k) + text * 1.5 + 30);
  return { mode, width: s.width, height: s.height, text, head: narrow ? 56 : head, deck, lane: h, key, rise, lip, week: rise / FULL_WEEKS, bigKey, bigRise, bigWeek: bigRise / FULL_WEEKS, aside: s.width >= 1000 ? 340 : 0 };
}
