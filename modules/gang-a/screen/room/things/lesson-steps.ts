/** The steps of the lesson: an abacus. */
import { CHROME, ENAMEL, type Solid, thing } from "../../kit.ts";

export default thing({
  kind: "lesson_steps", stands: "case", body: "typerKey",
  build(k, w, h) {
    const W = Math.min(w * 0.74, h * 1.1), H = h * 0.86, g: Solid[] = [];
    for (const s of [-1, 1]) g.push(k.box(7, H, 16, 3, "typerKey", ENAMEL, (s * W) / 2, 0, -14), k.box(W, 7, 16, 3, "typerKey", ENAMEL, 0, (s * H) / 2, -14));
    for (let y = 0; y < 4; y++) { const at = H * 0.36 - y * H * 0.24; g.push(k.rod(1.6, W, "metal", CHROME, 0, at, -14)); for (let x = 0; x < 5; x++) g.push(k.ball(H * 0.088, x > 2 ? "touch" : "written", { rough: 0.16 }, x < 3 ? -W * 0.4 + x * H * 0.165 : W * 0.4 - (4 - x) * H * 0.165, at, -14)); }
    return { solid: k.group(g) };
  },
});
