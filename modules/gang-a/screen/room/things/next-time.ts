/** Next time: a tied pouch with a tag, the marbles that are for then. It is fuller when something is put in for next time. */
import { ENAMEL, MATT, thing } from "../../kit.ts";

export default thing({
  kind: "next_time", stands: "case", body: "typer",
  shows: (s) => ({ full: s.n > 0 ? "1" : "0.86" }),
  build(k, w, h, o) {
    const r = Math.min(w * 0.27, h * 0.38) * Number(o["full"] ?? 1), y0 = -h / 2 + 2, tie = k.ring(r * 0.34, 3, "touch", ENAMEL, -w * 0.06, y0 + r * 1.6, -r), tag = k.box(r * 0.8, r * 0.95, 3, 2, "paper", MATT, r * 0.95, y0 + r * 0.8, 0);
    tie.rotation.x = Math.PI / 2; tag.rotation.z = -0.28;
    return { solid: k.group([k.turned([[0, 0], [r * 0.8, 0], [r, r * 0.35], [r * 0.95, r * 0.95], [r * 0.42, r * 1.5], [r * 0.3, r * 1.62], [r * 0.5, r * 1.95], [r * 0.4, r * 1.98]], "typer", { rough: 0.95, shade: 0.9 }, -w * 0.06, y0, -r), tie, tag]) };
  },
});
