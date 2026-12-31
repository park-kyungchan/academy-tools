/** The invented job in a real browser: the pattern for `proof/jobs/<job>.mjs`. The driver is proof/jobs.mjs; it walks the common states of every tool by itself. */
export const kind = "star_map";
export const subject = "p-invented-1";
export const input = { student: subject, day: "2027-01-11" };
/** Its main button, by the word of the view. */
export const main = "star_map.send";
/** What only this job has: a name for the picture, and how he gets there. `t` presses and waits; see the driver. */
export const states = [
  { name: "own-words", go: async (t) => { await t.type("text", "Orion stood over the school roof, and the wind took the paper twice before he had the belt."); } },
];
/** Counted presses from the open tool to its end, and the most it may take (R2 of jobs.md: two). Typing is counted apart. */
export const count = [{ name: "one map", most: 1, go: async (t) => { await t.see(); await t.press(`does:${main}`); await t.stands("queued"); } }];
