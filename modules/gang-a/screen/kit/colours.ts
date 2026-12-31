/**
 * The colours of the room, all in one place. Rule: a file outside the kit names a part ("touch", "bad"), never a colour; a pupil's pastel comes from the page.
 * Day and night have each their own set, kept with his settings; what he has not touched comes from the first palette, at night from the fourth.
 */
import { ROOM_PARTS, type Settings } from "../../contract/messages/api.ts";
import { contrast, inkOn } from "../colour.ts";

export type Part = (typeof ROOM_PARTS)[number];
export type Paint = Readonly<Record<Part, string>>;
export { ROOM_PARTS };
const set = (word: string, line: string): { word: string; paint: Paint } => ({ word, paint: Object.fromEntries(line.split(" ").map((c, i) => [ROOM_PARTS[i]!, `#${c}`])) as unknown as Paint });
/** The eight of the sample he chose, by the word of their name. In the order of ROOM_PARTS. */
export const PALETTES: readonly { word: string; paint: Paint }[] = [
  set("palette.office", "ffc61a 1e1a08 d8402a 2d5fa6 1f3a3a 2b4a4c c6cccb dce8e3 f2593a 86bbd6 1c6b4f b0301c b4cdd0 e7ebe7 fbfcfa 16211f 4a5856 f2f6f2 fff8ec e9a79f 4a2a33 e6f0f8"),
  set("palette.orchard", "c2401a ffffff 3f7d6a f2b134 6b2f24 7a3b2c d8c9b4 f6e6cf f58a4b 9cc3b2 2c6a4b b02a1f f4cfb0 fbefe0 fffbf4 2e1a14 6a4a3e fff4e8 fff0da 8fb6a6 3c2a22 fff1d6"),
  set("palette.snow", "1f6fd1 ffffff f3f6f9 8fb2cf 34495e 3c5570 c9d4dd edf3f8 e0457b 7fb4e0 1a6e63 b3265a dce7f0 f7fafc ffffff 13202e 4a5b6c f4f8fc f1f7ff f0a9be 34495e e8f2fa"),
  set("palette.studio", "ffb84d 23170a 8c3b2a 4c4a57 241f22 332b2f 8e8a88 d9cdb8 ff6b47 7ca9b8 1f6b4c a83420 4b4441 5d5450 f6efe4 1c1615 574a46 f6ebda ffe4bd b9825f 2a1e20 fbebd2"),
  set("palette.submarine", "7be0c3 08261f e9eef0 f08a5d 0f3440 17424f 9db4ba cfe5e6 ff7f6b 6ba8e5 11694f ae3527 7fb0b5 a9cacc f5faf9 0a2026 41575c eaf6f6 e8faff f2c9b0 0f3440 e3f4f2"),
  set("palette.vineyard", "b7d84b 1b2407 6a3f78 a85c7d 2f2440 40304f c4bccb e7dfea ef6a5a 8ea9e0 2f6b2f ad2f43 cfc5db efebf2 fcfafd 211a2b 584c65 f4eef8 fff6ee d9d3a2 2f2440 f0ebf7"),
  set("palette.clear", "ffd400 000000 ffffff 3a3a3a 000000 111111 bdbdbd ffffff ff4a1c 4db4ff 005a34 b00016 e6e6e6 ffffff ffffff 000000 2e2e2e ffffff ffffff 8c8c8c 000000 ffffff"),
  set("palette.calm", "f0c93a 1a1700 3e6c94 8396a5 1f2b38 2a3a4a c5cbd0 e8ecef e67a17 5ab1e8 00588f 99430a ced6dc eef1f3 fbfcfd 161c22 47525c f3f6f9 ffffff c9b48a 1f2b38 e9f0f7"),
];
export const firstOf = (night: boolean): Paint => PALETTES[night ? 3 : 0]!.paint;
export const paintOf = (s: Settings, night: boolean): Paint => ({ ...firstOf(night), ...(night ? s.room_night : s.room_day) });

/** Pairs that must stay readable: the words, and what they stand on. */
export const GUARDS: readonly { ink: Part; on: Part }[] = [
  { ink: "touchInk", on: "touch" }, { ink: "ink", on: "paper" }, { ink: "dim", on: "paper" }, { ink: "plate", on: "board" }, { ink: "plate", on: "desk" }, { ink: "done", on: "paper" }, { ink: "again", on: "paper" }, { ink: "ink", on: "slip" }, { ink: "dim", on: "slip" }, { ink: "plate", on: "typerKey" },
];
const READS = 4.5;
export const hardToRead = (p: Paint): { ink: Part; on: Part }[] => GUARDS.filter((g) => contrast(p[g.ink], p[g.on]) < READS);
/** The ink of a failing pair becomes the dark or the light one that reads on its ground. */
export const mended = (p: Paint): Paint => { const q: Record<Part, string> = { ...p }; for (const g of hardToRead(q)) q[g.ink] = inkOn(q[g.on]); return q; };

/** The names under which the style sheets of the page know the parts: the sheets of all sixteen tools take the colours of the room by them. */
export const asRoot = (p: Paint): Readonly<Record<string, string>> => ({
  button: p.touch, "on-button": p.touchInk, plate: p.plate, "on-plate": inkOn(p.plate), paper: p.paper, "on-paper": p.ink, bench: p.wall, "on-bench": inkOn(p.wall), machine: p.desk, "on-machine": inkOn(p.desk), red: p.bad, blue: p.written, amber: p.typer,
  ...Object.fromEntries(ROOM_PARTS.map((k) => [`p-${k.toLowerCase()}`, p[k]])), "ink-wall": inkOn(p.wall), "ink-shelf": inkOn(p.bench), "ink-board": inkOn(p.board), "ink-bad": inkOn(p.bad), "ink-printer": inkOn(p.printer), "ink-recorder": inkOn(p.recorder), "ink-ok": inkOn(p.ok), "ink-done": inkOn(p.done), "ink-written": inkOn(p.written), "ink-typer": inkOn(p.typer), "ink-typerKey": inkOn(p.typerKey), "ink-again": inkOn(p.again), "ink-metal": inkOn(p.metal),
});
