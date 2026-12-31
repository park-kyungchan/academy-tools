/**
 * How things move, all in one place. Rule: the page is at its new place at once and takes presses there; only the bodies are still on their way.
 * A marble rolls and a plate rises by an animation of the element itself, so the number goes with the glass; the room follows what it sees.
 */
export type Amount = "full" | "little" | "none";
/** Milliseconds: to walk up to a machine and back, to slide to a new place, for a plate to rise, for a marble to roll home. */
export const MS = { walk: 460, slide: 300, rise: 420, roll: 640, push: 34, part: 420 } as const;
export const paceOf = (a: Amount): number => (a === "none" ? 0 : a === "little" ? 0.45 : 1);
export const slows = (t: number): number => (t >= 1 ? 1 : 1 - (1 - t) ** 3);
export const walks = (t: number): number => (t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const SPRING = "cubic-bezier(.3, 1.35, .5, 1)";

/** Rects without what an animation adds, so that a thing on its way counts as arrived. */
export function restingRect(el: HTMLElement): { x: number; y: number; w: number; h: number } {
  let x = 0, y = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) { x += e.offsetLeft + (e === el ? 0 : e.clientLeft); y += e.offsetTop + (e === el ? 0 : e.clientTop); }
  for (let p = el.parentElement; p; p = p.parentElement) { x -= p.scrollLeft; y -= p.scrollTop; }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}
/** Sends an element from where it was to where it is. A marble falls first and then rolls. */
export function send(el: HTMLElement, dx: number, dy: number, kind: string, pace: number): Animation | null {
  if (pace <= 0 || Math.abs(dx) + Math.abs(dy) < 2) return null;
  const falls = kind === "marble" && dy < -24, at = (x: number, y: number): string => `translate(${x}px, ${y}px)`;
  return el.animate(falls
    ? [{ transform: at(dx, dy), easing: "cubic-bezier(.5, 0, .9, .6)" }, { transform: at(dx * 0.92, 0), offset: 0.42, easing: "ease-out" }, { transform: at(dx * 0.86, -7), offset: 0.52, easing: "cubic-bezier(.4, 0, .3, 1)" }, { transform: at(0, 0) }]
    : [{ transform: at(dx, dy) }, { transform: at(0, 0) }], { duration: (falls ? MS.roll : MS.rise) * pace, easing: falls ? "linear" : SPRING });
}
