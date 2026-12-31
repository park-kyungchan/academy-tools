/**
 * A heap: many marbles in one glance, one for each open item and never fewer. Rule: a heap is never pressed marble by marble; the plate under it opens it.
 * The page and the room lay it by the same sum, so that the number in words and the marbles always agree.
 */
export interface Lies { x: number; y: number; z: number; r: number; c: string }
/** How large a marble of a heap is where so many must fit, in up to three rows of depth. */
export function heapSize(n: number, w: number, h: number): { r: number; deep: number } {
  for (let r = 11; r > 3; r -= 0.5) for (let deep = 1; deep <= 3; deep++) { const cols = Math.floor(w / (2 * r)), rows = 1 + Math.floor((h - 2 * r) / (1.75 * r)); if (cols > 0 && rows > 0 && cols * rows * deep >= n + (rows >> 1) * deep) return { r, deep }; }
  return { r: 3, deep: 3 };
}
/** `colours`: "bad:12,written:3". From the foot up, the first row in front; the origin is the middle of the rectangle. */
export function heapOf(colours: string, w: number, h: number): Lies[] {
  const all = colours.split(",").filter(Boolean).flatMap((s) => { const [c, n] = s.split(":"); return Array.from({ length: Number(n) }, () => c!); });
  const { r, deep } = heapSize(all.length, w, h), cols = Math.max(1, Math.floor(w / (2 * r))), out: Lies[] = [];
  let i = 0;
  for (let row = 0; i < all.length; row++) for (let d = 0; d < deep && i < all.length; d++) {
    const n = Math.min(cols - (row % 2), all.length - i), step = Math.min(2 * r, w / cols);
    for (let c = 0; c < n; c++, i++) out.push({ x: (c - (n - 1) / 2) * step, y: -h / 2 + r + row * r * 1.75, z: -d * 2 * r - 2, r: r * 0.97, c: all[i]! });
  }
  return out;
}
