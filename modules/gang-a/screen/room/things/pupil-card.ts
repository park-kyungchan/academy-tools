/** The pupil card: a box of index cards with coloured tabs. */
import { ENAMEL, MATT, thing } from "../../kit.ts";

export default thing({
  kind: "pupil_card", stands: "case", body: "recorder",
  build(k, w, h) {
    const W = Math.min(w * 0.72, h * 1.05), y0 = -h / 2;
    return { solid: k.group([k.box(W, h * 0.48, 64, 6, "recorder", ENAMEL, 0, y0 + h * 0.24, -34), k.box(W * 0.42, h * 0.17, 4, 2, "paper", MATT, 0, y0 + h * 0.25, 0), ...(["touch", "bad", "done", "written"] as const).flatMap((c, i) => [k.box(W * 0.86, h * 0.46, 3, 2, "paper", MATT, 0, y0 + h * (0.44 + i * 0.05), -14 - i * 13), k.box(W * 0.2, h * 0.1, 3.4, 2, c, MATT, -W * 0.32 + i * W * 0.21, y0 + h * (0.71 + i * 0.05), -14 - i * 13)])]) };
  },
});
