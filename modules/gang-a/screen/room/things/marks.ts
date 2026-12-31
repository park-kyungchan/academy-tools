/** The marks: a light table of holes, one for each pupil. In a hole lies a marble that is not marked yet; with none the light is off. */
import { CHROME, ENAMEL, MATT, rowsAt, thing } from "../../kit.ts";

const HIGH = 0.94;
export default thing({
  kind: "marks", stands: "bench", wide: 0.95, high: HIGH, body: "desk", tells: rowsAt("lamps", 0.12, 0.76, HIGH),
  shows: (s) => ({ on: s.who.some((p) => p.is === "waits") ? "1" : "0" }),
  build(k, w, h, o) {
    const y0 = -h / 2, foot = h * 0.12, up = h * 0.84, lit = o["on"] === "1";
    return { solid: k.group([k.box(w, foot, 150, 9, "desk", ENAMEL, 0, y0 + foot / 2, -73), k.box(w * 0.96, up, 44, 16, "desk", ENAMEL, 0, y0 + foot + up / 2, -30), k.box(w * 0.86, h * 0.72, 4, 9, lit ? "light" : "metal", lit ? { rough: 0.7, glow: 0.3 } : { ...MATT, shade: 0.72 }, 0, y0 + h * 0.52, -8), k.rod(4, w * 0.92, "metal", CHROME, 0, y0 + foot + 5, -2), k.screws(w * 0.94, up * 0.97, 7, 2.6)]) };
  },
});
