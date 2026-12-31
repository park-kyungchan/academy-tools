/**
 * Where a problem ends on the picture of an item. The learning system draws one picture: the problem in black and, below it, the answer and
 * its explanation in pure blue (measured on 392 kept cards: all 320 px wide). Blue is what does not print, so the page cuts the picture there:
 * above the cut lies what the pupil will get on paper, below it what only the teacher reads. Pure, on the plain pixels.
 */

/** A pixel whose blue is weaker than this is ink that prints: black, grey, or a coloured figure. Blue letters keep their blue full, at their soft edges too. */
const PRINTS_BELOW = 225;
/** Rows without anything that part the problem from the answer; between two lines of text there are fewer. */
const GAP = 14;

/**
 * The row, counted from the top, at which only blue follows; `height` when no blue follows at all. Whatever is not surely the answer stays
 * above the cut: black ink always does, and a blue figure that hangs on the problem without a gap does too.
 */
export function cutAt(px: Readonly<Record<number, number>>, width: number, height: number): number {
  const row = (y: number): { prints: boolean; ink: boolean } => {
    let prints = false, ink = false;
    for (let i = y * width * 4, end = i + width * 4; i < end; i += 4) {
      if (px[i + 3]! < 40) continue;
      if (px[i + 2]! < PRINTS_BELOW) { prints = true; ink = true; break; }
      if (px[i]! < 200 || px[i + 1]! < 200) ink = true;
    }
    return { prints, ink };
  };
  let last = height - 1;
  while (last >= 0 && !row(last).prints) last--;
  if (last < 0) return height; // nothing that prints was found: nothing is held back
  let cut = last + 1, blank = 0, y = cut;
  for (; y < height && blank < GAP; y++) { if (row(y).ink) { cut = y + 1; blank = 0; } else blank++; }
  for (; y < height; y++) if (row(y).ink) return cut;
  return height;
}
