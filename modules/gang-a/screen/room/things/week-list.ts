/** The list of the week: a rail with tickets on it. */
import { CHROME, MATT, thing } from "../../kit.ts";

export default thing({
  kind: "week_list", stands: "case", body: "board",
  build(k, w, h) {
    const W = Math.min(w * 0.84, h * 1.3);
    return { solid: k.group([k.box(W, 12, 16, 4, "metal", CHROME, 0, h * 0.4, -14), ...(["paper", "slip", "paper", "light"] as const).map((c, i) => { const t = h * (0.66 - (i % 3) * 0.13), p = k.group([k.box(W * 0.21, t, 2.4, 1, c, MATT, 0, -t / 2, 0), ...[0, 1, 2].map((j) => k.box(W * 0.12, 2.4, 1, 0.4, j === 0 ? "bad" : "dim", MATT, 0, -t * 0.25 - j * h * 0.1, 1.8))], -W * 0.36 + i * W * 0.24, h * 0.37, -8); p.rotation.x = -0.06; return p; })]) };
  },
});
