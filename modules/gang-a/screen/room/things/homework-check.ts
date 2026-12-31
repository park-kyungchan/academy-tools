/** The homework check: the upright of the checking desk, one slat for each pupil. A white slat is homework that nobody has looked at; one that is checked lies in, ticked. */
import { CHROME, ENAMEL, MATT, rowsAt, SATIN, thing } from "../../kit.ts";

export default thing({
  kind: "homework_check", stands: "bench", wide: 1.15, body: "desk", tells: rowsAt("slats", 0.09, 0.82),
  build(k, w, h) {
    const y0 = -h / 2, foot = h * 0.14, up = h * 0.72, r = Math.min(15, w * 0.085);
    const stamp = k.group([k.post(r, h * 0.045, "touch", ENAMEL), k.post(r * 0.36, h * 0.07, "metal", CHROME, 0, h * 0.045), k.ball(r * 0.78, "touch", ENAMEL, 0, h * 0.095)], w * 0.28, y0 + foot + up + h * 0.022, -38);
    return { solid: k.group([k.box(w, foot, 150, 9, "desk", ENAMEL, 0, y0 + foot / 2, -73), k.box(w * 0.96, 5, 130, 2, "metal", SATIN, 0, y0 + foot, -70), k.box(w * 0.95, up, 64, 11, "desk", ENAMEL, 0, y0 + foot + up / 2 - 2, -40), k.box(w * 0.87, h * 0.655, 4, 3, "ink", MATT, 0, y0 + h * 0.485, -8), k.rod(4, w * 0.88, "metal", CHROME, 0, y0 + foot + up - 2, -9), stamp]) };
  },
});
