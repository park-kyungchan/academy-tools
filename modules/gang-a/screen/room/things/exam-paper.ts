/** The exam paper: a beam scale, marbles against the weight of a hundred points. */
import { CHROME, ENAMEL, thing } from "../../kit.ts";

export default thing({
  kind: "exam_paper", stands: "case", body: "board",
  build(k, w, h) {
    const W = Math.min(w * 0.76, h * 1.15), arm = (s: number) => [k.post(1.1, h * 0.38, "metal", CHROME, s * (W / 2 - 3), -h * 0.19, 0), k.post(W * 0.12, 5, "metal", CHROME, s * (W / 2 - 3), -h * 0.39, 0, W * 0.2)];
    const beam = k.group([k.box(W, 5, 6, 2, "metal", CHROME), ...arm(-1), ...arm(1), ...[-1, 0, 1].map((i) => k.ball(W * 0.08, "written", { rough: 0.1 }, -W / 2 + 3 + i * W * 0.12, -h * 0.39 + W * 0.1, 4)), k.post(W * 0.1, h * 0.18, "ink", ENAMEL, W / 2 - 3, -h * 0.28, 0)], 0, h * 0.3, -26);
    return { solid: k.group([k.post(W * 0.22, 7, "metal", CHROME, 0, -h / 2 + 4, -26), k.post(3.6, h * 0.8, "metal", CHROME, 0, -h * 0.08, -26), k.ball(6, "touch", ENAMEL, 0, h * 0.35, -26), beam]) };
  },
});
