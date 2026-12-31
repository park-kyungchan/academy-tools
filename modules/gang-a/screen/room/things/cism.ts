/** The weekly report: a flap calendar, two weeks to a leaf. */
import { CHROME, ENAMEL, MATT, thing } from "../../kit.ts";

export default thing({
  kind: "cism", stands: "case", body: "again",
  build(k, w, h) {
    const W = Math.min(w * 0.72, h * 1.05), rings = [-1, 0, 1].map((x) => { const q = k.ring(6, 1.8, "metal", CHROME, x * W * 0.3, h * 0.38, -22); q.rotation.y = 1.2; return q; });
    return { solid: k.group([k.box(W + 10, 9, 50, 3, "typerKey", ENAMEL, 0, -h / 2 + 5, -28), k.box(W, h * 0.78, 9, 4, "paper", MATT, 0, -h * 0.03, -24), k.box(W, h * 0.2, 10, 4, "again", ENAMEL, 0, h * 0.27, -23), ...rings, ...Array.from({ length: 14 }, (_, i) => k.box(W * 0.09, h * 0.1, 3, 1, i % 7 > 4 ? "written" : "metal", MATT, -W * 0.39 + (i % 7) * W * 0.13, h * 0.05 - Math.floor(i / 7) * h * 0.18, -18))]) };
  },
});
