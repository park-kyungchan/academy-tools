/** The lesson record: the clock that takes the day down, and beside it the rack with a card for each pupil. A card stands out until its record is saved; its three holes are written, saved, sent. */
import { CHROME, ENAMEL, MATT, rowsAt, SATIN, type Solid, thing } from "../../kit.ts";

/** The dial: its middle and radius as shares of the front. */
const DIAL = { x: 0.2, y: 0.32, r: 0.155 };
export default thing({
  kind: "daily_record", stands: "bench", wide: 1.5, body: "recorder", front: true, dial: DIAL, tells: rowsAt("cards", 0.425, 0.54),
  build(k, w, h, _o, at) {
    const y0 = -h / 2, W = w * 0.385, X = -w * 0.3, r = Math.min(w * DIAL.r, h * 0.24), cy = h / 2 - h * DIAL.y, slot = cy - r - h * 0.085, g: Solid[] = [], RW = w * 0.6, rx = w * 0.195, up = h * 0.86;
    if (at.near) return { solid: k.group([k.box(w, h, 150, 24, "recorder", ENAMEL, 0, 0, -75), k.box(w * 0.94, 14, 140, 4, "metal", { ...SATIN, shade: 0.6 }, 0, y0 - 5, -74), k.screws(w, h, 17)]) };
    g.push(k.box(W, h * 0.96, 140, 18, "recorder", ENAMEL, X, -h * 0.02, -72), k.box(w * 0.94, 9, 130, 3, "metal", { ...SATIN, shade: 0.6 }, 0, y0 + 5, -72), k.ring(r, r * 0.09, "metal", CHROME, X, cy, 4), k.disc(r * 0.96, 6, "paper", MATT, X, cy, 1));
    for (let i = 0; i < 12; i++) { const a = (i / 6) * Math.PI, tick = k.box(i % 3 ? 2 : 4, r * (i % 3 ? 0.1 : 0.17), 2, 0.5, "ink", MATT, X + Math.sin(a) * r * 0.8, cy + Math.cos(a) * r * 0.8, 5); tick.rotation.z = -a; g.push(tick); }
    g.push(k.box(W * 0.7, 12, 8, 4, "metal", CHROME, X, slot, 0), k.box(W * 0.64, 6, 6, 2, "ink", MATT, X, slot, 3), k.box(W * 0.74, h * 0.12, 20, 8, "touch", { rough: 0.27 }, X, y0 + h * 0.15, 0));
    g.push(k.box(RW, up, 60, 10, "board", ENAMEL, rx, y0 + h * 0.06 + up / 2, -40), k.box(RW * 0.95, h * 0.665, 4, 3, "ink", MATT, rx, y0 + h * 0.485, -9), k.rod(3, RW * 0.92, "metal", CHROME, rx, y0 + h * 0.855, -8));
    return { solid: k.group(g) };
  },
});
