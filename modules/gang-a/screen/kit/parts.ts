/**
 * The common parts of the room: wall, bench, board, shaft, plate, rings, keys, sheets. Rule: a part means the same wherever it stands.
 * Yellow is pressed, red is open work, chrome is only machine, paper is read.
 */
import { CHROME, ENAMEL, MATT, SATIN, type Build, type Finish, type Kit, type Solid } from "./form.ts";
import { WALL } from "./lens.ts";

/** How deep the front of each part stands. A thing in the room stands at 0 unless its element says otherwise (`data-z`). */
export const DEEP: Readonly<Record<string, number>> = {
  wall: WALL, board: -200, shaft: -203, channel: -196, glass: -172, plate: -132, rings: -140, strip: -176, window: -168, key: -148, round: -144, knob: -144, stamp: 14, tab: 8, dial: 4, marble: -118, case: -196, nook: -176, tag: -118, note: -176, apron: 20,
  engine: 0, sheet: -8, nearkey: 16, nearmarble: 24, nearplate: 10, tray: -150, traykey: -120, flag: -136, blind: -150, slat: 4, hole: -4, tell: 6, rail: 34, floor: 46,
  // The shaft of days stands on the bench beside the machine, not on the wall: all of it lies as far forward as the machine.
  daypanel: -30, dayplate: 30, dayball: 36, daynote: -18,
};

/** A cast frame round a sunk panel. */
export function frame(k: Kit, w: number, h: number, t: number, d: number, c: string, sunk: string, f: Finish = ENAMEL): Solid[] {
  return [k.box(w, h, d, 14, c, { ...f, shade: 0.9 }, 0, 0, -d / 2 - 13), k.box(w, t, 26, 9, c, f, 0, h / 2 - t / 2, -13), k.box(w, t, 26, 9, c, f, 0, -h / 2 + t / 2, -13), k.box(t, h, 26, 9, c, f, -w / 2 + t / 2, 0, -13), k.box(t, h, 26, 9, c, f, w / 2 - t / 2, 0, -13), k.box(w - 2 * t + 2, h - 2 * t + 2, 4, 1, sunk, MATT, 0, 0, -14)];
}
const HOLE = 12;
/** A key that takes no press: its lid has sunk to the face of the machine and has the machine's colour, for yellow is only what is pressed. */
const sunk = (k: Kit, w: number, h: number): Solid =>
  k.group([k.box(w, h, 6, 8, "desk", { rough: 0.6, shade: 1.45 }, 0, 0, -3), ...([[0, h / 2 + 1, w + 8, 6], [0, -h / 2 - 1, w + 8, 6], [-w / 2 - 1, 0, 6, h + 8], [w / 2 + 1, 0, 6, h + 8]] as const).map(([x, y, a, b]) => k.box(a, b, 14, 3, "ink", { rough: 0.7 }, x, y, -1))]);
/** Where the front of a body stands. A key that is off stands at the face of its strip or machine, so that its word stays in the middle of it. */
export const depthOf = (b: string, o: Readonly<Record<string, string | undefined>>, near: boolean): number => (DEEP[o["z"] ?? b] ?? 0) - (b === "key" && o["off"] === "1" ? (near ? 14 : 26) : 0) - (b === "slat" && o["in"] === "1" ? 7 : 0);

export const PARTS: Readonly<Record<string, Build>> = {
  wall: (k, w, h) => ({ solid: k.box(w * 1.7, h * 1.7, 8, 1, "wall", { rough: 0.95 }, 0, 0, -4) }),
  /** The front edge of the bench, and its top as far as the wall. */
  apron: (k, w, h, _o, at) => { const deep = -at.wall + 40; return { solid: k.group([k.box(w * 1.3, h, 24, 6, "bench", { rough: 0.6 }, 0, 0, -12), k.box(w * 1.6, 18, deep, 3, "bench", { rough: 0.62 }, 0, h / 2 - 9, -deep / 2), k.box(w * 1.3, 3, 3, 1, "metal", CHROME, 0, h / 2 - 1, 1)]) }; },
  board: (k, w, h) => ({ solid: k.group([...frame(k, w, h, 14, 30, "board", "board"), k.screws(w, h, 7, 3.4)]) }),
  /** A pupil's shaft: a panel in the pupil's colour between two guide rods. */
  shaft: (k, w, h, o) => ({ solid: k.group([k.box(w, h, 8, 7, o["c"] ?? "wall", { rough: 0.72 }, 0, 0, -4), k.post(2.2, h - 10, "metal", CHROME, -w / 2 + 6, 0, 6), k.post(2.2, h - 10, "metal", CHROME, w / 2 - 6, 0, 6)]) }),
  /** The channel at the foot of the shaft, in which a settled marble rolls home. */
  channel: (k, w, h, o) => ({ solid: k.group([k.box(w, h, 10, h / 2.2, o["c"] ?? "board", { rough: 0.6, shade: 0.55 }, 0, 0, -5), k.rod(3, w - 8, "metal", CHROME, 0, -h / 2 + 3, 26), k.rod(2.2, w - 8, "metal", CHROME, 0, h / 2 - 2, 4)]) }),
  glass: (k, w, h) => ({ solid: k.group([k.box(w, h, 44, Math.min(w, h) / 2.4, "slip", { clear: 0.22, rough: 0.06 }, 0, 0, -8), k.box(5, h + 6, 48, 2, "metal", CHROME, -w / 2, 0, -8), k.box(5, h + 6, 48, 2, "metal", CHROME, w / 2, 0, -8)]) }),
  /** The plate of a section: thick enamel, a chrome lip that keeps the marbles on it. */
  plate: (k, w, h, o) => { const d = w < 100 ? 40 : 58; return { solid: k.group([k.box(w, h, d, 7, o["c"] ?? "plate", { rough: 0.3 }, 0, 0, -d / 2), ...(o["lip"] ? [k.rod(2.6, w - 8, "metal", CHROME, 0, h / 2 + 3, -3), k.rod(2.6, w - 8, "metal", CHROME, 0, h / 2 + 3, 4 - d)] : [])]) }; },
  /** One ring for each week under the plate; every fourth is dark, so that a month is counted at a look. */
  rings: (k, w, h, o) => {
    const n = Math.max(0, Number(o["n"] ?? 1)), step = Number(o["step"] ?? 12), r = Math.min(34, w * 0.26), g: Solid[] = [k.post(r * 0.42, h, "metal", CHROME, 0, 0, -r - 6)];
    for (let i = 0; i < Math.ceil(n); i++) { const t = Math.min(1, n - i) * step - 2, e = Math.min(2, t / 3); if (t > 1.5) g.push(k.turned([[0, 0], [r * 0.92, 0], [r, e], [r, t - e], [r * 0.92, t], [0, t]], o["c"] ?? "bad", { rough: 0.35, shade: i % 4 === 3 ? 0.62 : 1 }, 0, -h / 2 + i * step + 1, -r - 6)); }
    return { solid: k.group(g) };
  },
  /** The lower frame of the board, where the verdict keys lie. */
  strip: (k, w, h) => ({ solid: k.group([k.box(w, h, 44, 12, "desk", { rough: 0.5 }, 0, 0, -22), k.rod(1.8, w - 26, "metal", CHROME, 0, h / 2 - 5, 0), k.screws(w, h, 12)]) }),
  window: (k, w, h) => ({ solid: k.group([k.box(w + 8, h + 8, 14, 7, "metal", CHROME, 0, 0, -8), k.box(w, h, 8, 4, "paper", { rough: 0.7 }, 0, 0, -3)]) }),
  /** A key in its hole. Off, it lies sunk. */
  key: (k, w, h, o) => ({ solid: o["off"] === "1" ? sunk(k, w, h) : k.group([k.box(w + 8, h + 8, HOLE, 9, "ink", { rough: 0.7 }, 0, 0, -24), k.box(w, h, 30, 9, o["c"] ?? "touch", { rough: 0.28 }, 0, 0, -15)]) }),
  round: (k, w, h, o) => { const r = Math.min(w, h) / 2, off = o["off"] === "1"; return { solid: k.group([k.ring(r + 8, 7, "metal", CHROME, 0, 0, -20), k.disc(r + 5, 20, "ink", { rough: 0.8 }, 0, 0, -34), k.disc(r, off ? 18 : 40, off ? "metal" : o["c"] ?? "touch", { rough: 0.26 }, 0, 0, off ? -9 : -20, r * 0.93)]) }; },
  /** The wheel that takes back. */
  knob: (k, w, h, o) => { const r = Math.min(w, h) / 2, c = o["off"] === "1" ? "metal" : "touch"; return { solid: k.group([k.disc(r + 4, 10, "metal", CHROME, 0, 0, -26), k.disc(r, 26, c, { rough: 0.35 }, 0, 0, -13), ...Array.from({ length: 20 }, (_, i) => k.disc(2.4, 22, c, { shade: 0.55 }, Math.cos((i / 10) * Math.PI) * r, Math.sin((i / 10) * Math.PI) * r, -12))]) }; },
  /** A stamp: its knob he takes, its foot bears the grade. Off, the knob is down and grey. */
  stamp: (k, w, h, o) => { const off = o["off"] === "1", f = off ? 0.62 : 1, large = h > 130, c = large ? Math.min(44, w * 0.24, h * 0.19) : Math.min(23, w * 0.3), foot = large ? h * 0.56 : Math.min(58, h * 0.64), y = -h / 2 + foot; return { solid: k.group([k.box(w + 4, 8, 60, 3, "ink", MATT, 0, -h / 2 - 1, -30), k.box(w, foot, 44, 7, "plate", { rough: 0.3, shade: f }, 0, -h / 2 + foot / 2, -22), k.box(w, 8, 46, 3, "bad", { shade: f }, 0, -h / 2 + 5, -21), k.post(c * 0.36, off ? c * 1.1 : h - foot - c * 0.6, "metal", CHROME, 0, off ? y + c * 0.4 : y + (h - foot - c) / 2, -20), k.ball(c, off ? "metal" : "touch", { rough: off ? 0.45 : 0.22 }, 0, off ? y + c * 0.75 : h / 2 - c + 2, -20)]) }; },
  /** The dial of a clock on a machine's front. */
  dial: (k, w, h) => { const r = Math.min(w, h) / 2, g: Solid[] = [k.ring(r - r * 0.06, r * 0.08, "metal", CHROME, 0, 0, 4), k.disc(r * 0.92, 6, "paper", MATT, 0, 0, 1)]; for (let i = 0; i < 12; i++) { const a = (i / 6) * Math.PI, t = k.box(i % 3 ? 2 : 4, r * (i % 3 ? 0.1 : 0.17), 2, 0.5, "ink", MATT, Math.sin(a) * r * 0.77, Math.cos(a) * r * 0.77, 5); t.rotation.z = -a; g.push(t); } return { solid: k.group(g) }; },
  /** A flat key for what is seldom pressed. */
  tab: (k, w, h, o) => ({ solid: k.box(w, h, 16, 6, "slip", { rough: 0.4, shade: o["off"] === "1" ? 0.5 : 1 }, 0, 0, o["off"] === "1" ? -13 : -8) }),
  sheet: (k, w, h, o) => ({ solid: k.group([k.box(w, h, 5, 1.5, o["c"] ?? "paper", { rough: 0.9 }, 0, 0, -2.5), ...(o["stack"] ? [k.box(w, h, 5, 1.5, "paper", { rough: 0.9, shade: 0.9 }, 7, -7, -10), k.box(w, h, 5, 1.5, "paper", { rough: 0.9, shade: 0.82 }, 13, -13, -17)] : [])]) }),
  /** A shelf in the shaft of days: a slim ledge with a chrome lip, on which the plates of one day stand. */
  rail: (k, w, h) => ({ solid: k.group([k.box(w, h, 62, 2, "metal", { ...SATIN, shade: 0.86 }, 0, 0, -31), k.rod(2.2, w, "metal", CHROME, 0, h / 2 - 1, 1)]) }),
  /** The floor of the shaft of days: the lesson on which the homework was given. */
  floor: (k, w, h) => ({ solid: k.group([k.box(w, h, 76, 5, "desk", ENAMEL, 0, 0, -38), k.rod(2.6, w - 8, "metal", CHROME, 0, h / 2 - 2, 1)]) }),
  note: (k, w, h) => ({ solid: k.group([k.box(w, h, 3, 1, "paper", { rough: 0.9 }, 0, 0, -1.5), k.ball(6, "bad", ENAMEL, 0, h / 2 - 7, 5)]) }),
  tag: (k, w, h, o) => ({ solid: k.group([k.box(w, h, 4, 3, o["c"] ?? "paper", { rough: 0.85 }, 0, 0, -2), k.disc(3.6, 3, "metal", CHROME, -w / 2 + 9, 0, 1)]) }),
  /** The case on the wall: pigeonholes in a cast frame. */
  case: (k, w, h, o) => {
    const cols = Number(o["cols"] ?? 2), rows = Number(o["rows"] ?? 4), g = frame(k, w, h, 10, 40, "desk", "desk");
    for (let i = 1; i < cols; i++) g.push(k.box(8, h - 16, 24, 3, "desk", ENAMEL, -w / 2 + (w * i) / cols, 0, -13));
    for (let i = 1; i < rows; i++) g.push(k.box(w - 16, 8, 24, 3, "desk", ENAMEL, 0, h / 2 - (h * i) / rows, -13));
    return { solid: k.group(g) };
  },
  /** A flag that has dropped: enamel on a rod where it is the first, else a slip with an edge of its colour. */
  flag: (k, w, h, o) => {
    const c = o["off"] === "1" ? "metal" : o["c"] ?? "desk", first = o["first"] === "1";
    return { solid: k.group([k.rod(2.4, w + 2, "metal", CHROME, 0, h / 2 + 1, -4), first ? k.box(w, h - 2, 9, 5, c, ENAMEL, 0, -1, -4.5) : k.box(w, h - 2, 5, 3, "slip", { rough: 0.7 }, 0, -1, -2.5), ...(first ? [] : [k.box(w - 4, 6, 6, 2, c, ENAMEL, 0, -h / 2 + 5, -2)])]) };
  },
  /** The blind of a shaft whose pupil is not here: slats in the pupil's colour, a rail at its foot, a cord. */
  blind: (k, w, h, o) => {
    const n = Math.max(4, Math.round(h / 17)), step = h / n, g: Solid[] = [k.box(w, 9, 22, 4, "metal", CHROME, 0, h / 2 - 4, -8), k.box(w - 4, 8, 16, 3, "metal", CHROME, 0, -h / 2 + 4, -6), k.post(1.3, h * 0.55, "metal", CHROME, w / 2 - 9, h * 0.2, 9), k.ball(5.5, "touch", ENAMEL, w / 2 - 9, -h * 0.09, 9)];
    for (let i = 0; i < n; i++) { const s = k.box(w - 4, step * 1.08, 3, 1.2, o["c"] ?? "wall", { rough: 0.6, shade: 0.86 }, 0, h / 2 - (i + 0.5) * step, -4); s.rotation.x = 0.42; g.push(s); }
    return { solid: k.group(g) };
  },
  /** One row on the front of a machine: white and out, or sunk into the colour of the machine; at its left the pupil's colour. */
  slat: (k, w, h, o) => {
    const sunk = o["in"] === "1", body = o["m"] ?? "desk", high = Math.max(4, h - 3);
    return { solid: k.group([k.box(w, high, sunk ? 5 : 15, 2.5, sunk ? body : "paper", sunk ? { rough: 0.6, shade: 0.8 } : { rough: 0.8 }, 0, 0, sunk ? -2.5 : -7.5), ...(o["bare"] === "1" ? [] : [k.box(9, high, sunk ? 6 : 16, 2.5, o["c"] ?? "touch", { rough: 0.5, shade: sunk ? 0.8 : 1 }, -w / 2 + 4.5, 0, sunk ? -2.4 : -7.4)])]) };
  },
  hole: (k, w, h) => ({ solid: k.group([k.disc(Math.min(w, h) / 2, 3, "ink", MATT, 0, 0, 0)]) }),
  /** What a kind of job without a thing of its own gets. */
  box: (k, w, h) => ({ solid: k.group([k.box(w * 0.7, h * 0.62, 60, 10, "desk", ENAMEL, 0, -h * 0.19, -30), k.box(w * 0.74, h * 0.1, 64, 5, "touch", ENAMEL, 0, h * 0.14, -30)]) }),
  /** The face of the machine he stands before: his keys lie on it. */
  engine: (k, w, h, o) => ({ solid: k.group([k.box(w, h, 130, 20, o["c"] ?? "desk", ENAMEL, 0, 0, -65), k.box(w * 0.94, 10, 120, 3, "metal", { ...SATIN, shade: 0.6 }, 0, -h / 2 - 2, -62), k.rod(2, w - 44, "metal", CHROME, 0, h / 2 - 9, 0), k.screws(w, h, 15)]) }),
};