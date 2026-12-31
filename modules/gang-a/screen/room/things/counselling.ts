/** Counselling: the telephone. */
import { CHROME, ENAMEL, MATT, thing } from "../../kit.ts";

export default thing({
  kind: "counselling", stands: "case", body: "printer",
  build(k, w, h) {
    const W = Math.min(w * 0.8, h * 1.2), y0 = -h / 2, d = y0 + h * 0.27, red = { ...ENAMEL, shade: 0.82 };
    return { solid: k.group([k.box(W * 0.8, h * 0.48, 62, 14, "printer", ENAMEL, 0, y0 + h * 0.24, -34), k.disc(h * 0.19, 8, "paper", MATT, 0, d, 0), k.disc(h * 0.07, 12, "metal", CHROME, 0, d, 2), ...Array.from({ length: 9 }, (_, i) => k.disc(h * 0.03, 3, "ink", MATT, Math.cos(0.7 + i * 0.56) * h * 0.13, d + Math.sin(0.7 + i * 0.56) * h * 0.13, 4)), k.box(W, h * 0.16, 26, 11, "printer", red, 0, y0 + h * 0.72, -26), k.box(W * 0.25, h * 0.3, 34, 11, "printer", red, -W * 0.4, y0 + h * 0.63, -26), k.box(W * 0.25, h * 0.3, 34, 11, "printer", red, W * 0.4, y0 + h * 0.63, -26)]) };
  },
});
