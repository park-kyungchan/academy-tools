/**
 * Which key a press was meant for. A page that changes under the finger must neither lose a press nor give it to another key, so three things
 * are told apart here, and nothing else holds a press back: the second half of a double tap, a key that slid under a finger already on its
 * way, and the key that lay under it when it came down. It knows no element, only the names of the keys and where they lay.
 */

/** The second half of a double tap comes sooner than this after the first; a press that he means as another one comes later. */
export const DOUBLE_MS = 350;
/** So long a finger may already have been on its way when something else slid under it (R13 of screen.md). */
export const REST_MS = 600;
/** Two taps of one finger lie no further apart than this. */
const ONE_PLACE_PX = 40;
/** Moved further between down and up it is no press of that key. */
const STILL_PX = 8;

export interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export interface Point { readonly x: number; readonly y: number }
export type Meant = { is: "press"; id: string } | { /** The other half of the tap before it. */ is: "second" } | { /** Another key lay there when he aimed. */ is: "slid" } | { is: "nothing" };

const inside = (p: Point, b: Box): boolean => p.x >= b.left && p.x < b.right && p.y >= b.top && p.y < b.bottom;
const near = (a: Point, b: Point, px: number): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= px;

export class Aim {
  #down: (Point & { id: string; at: number }) | null = null;
  #last: { id: string; at: number; box: Box; point: Point | null } | null = null;
  /** How the keys lay until something other than his own way through the page moved them. */
  #was: { keys: ReadonlyMap<string, Box>; scrolled: number; at: number }[] = [];

  /** The finger comes down on this key, "" for none. */
  down(id: string, p: Point, at: number): void { this.#down = { id, x: p.x, y: p.y, at }; }
  /** It has become something else: a scroll, a sweep. */
  lost(): void { this.#down = null; }
  /** He went somewhere else by his own press: he looks for his next key on the page that stands there now. */
  went(): void { this.#was = []; }
  /** The keys lie elsewhere now, and he did not ask for it. `keys`: how they lay before. */
  slid(keys: ReadonlyMap<string, Box>, scrolled: number, at: number): void { this.#was = [...this.#was.filter((w) => at - w.at < REST_MS), { keys, scrolled, at }]; }
  /** This key has taken a press. */
  took(id: string, box: Box, point: Point | null, at: number): void { this.#last = { id, box, point, at }; }

  /** `point` is null for a press that names its key itself: the keyboard, or a script. */
  meant(under: { id: string; box: Box } | null, point: Point | null, scrolled: number, now: number): Meant {
    const down = point && this.#down && near(point, this.#down, STILL_PX) ? this.#down : null, id = down ? down.id : under?.id ?? "", at = down?.at ?? now;
    this.#down = null;
    if (!id) return { is: "nothing" };
    const last = this.#last;
    if (last && last.id !== id && at - last.at < DOUBLE_MS) {
      const box = under?.box;
      if (point && last.point ? near(point, last.point, ONE_PLACE_PX) && inside(point, last.box) : box && box.left < last.box.right && box.right > last.box.left && box.top < last.box.bottom && box.bottom > last.box.top) return { is: "second" };
    }
    if (point) for (const w of this.#was) {
      if (w.at > at || at - w.at >= REST_MS) continue;
      // What he scrolled himself has not slid.
      const p = { x: point.x, y: point.y + scrolled - w.scrolled }, own = w.keys.get(id);
      if (own && inside(p, own)) continue;
      if ([...w.keys].some(([k, b]) => k !== id && inside(p, b))) return { is: "slid" };
    }
    return { is: "press", id };
  }
}
