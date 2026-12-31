/** The clinic: the red board of slips, one hook for each pupil. A slip hangs out for whom a clinic waits; it feeds the printer beside it. */
import { CHROME, ENAMEL, rowsAt, thing } from "../../kit.ts";

const HIGH = 0.97;
export default thing({
  kind: "clinic", stands: "bench", wide: 0.95, high: HIGH, body: "printer", tells: rowsAt("slips", 0.09, 0.8, HIGH),
  build(k, w, h) {
    const y0 = -h / 2, foot = h * 0.12, up = h * 0.86;
    return { solid: k.group([k.box(w * 0.98, foot, 150, 8, "printer", { ...ENAMEL, shade: 0.75 }, 0, y0 + foot / 2, -73), k.box(w, up, 30, 10, "printer", { ...ENAMEL, shade: 0.86 }, 0, y0 + foot + up / 2, -24), k.box(w * 0.05, up * 0.96, 34, 3, "metal", CHROME, w * 0.455, y0 + foot + up / 2, -16), ...[-0.24, 0.16].map((x) => k.box(w * 0.32, h * 0.07, 16, 4, "touch", ENAMEL, x * w, y0 + foot + up - h * 0.05, -6))]) };
  },
});
