/** The book report: an open book with a ribbon. */
import { ENAMEL, MATT, thing } from "../../kit.ts";

export default thing({
  kind: "book_report", stands: "case", body: "done",
  build(k, w, h) {
    const W = Math.min(w * 0.42, h * 0.62), half = ([-1, 1] as const).map((s) => { const p = k.group([k.box(W + 5, h * 0.82, 5, 2, "done", ENAMEL, s * (W / 2 + 2), 0, -5), k.box(W, h * 0.75, 9, 2, "paper", MATT, (s * W) / 2, 0, 2), ...Array.from({ length: 5 }, (_, i) => k.box(W * (i % 2 ? 0.55 : 0.72), 3, 1, 0.4, "dim", MATT, (s * W) / 2, h * (0.24 - i * 0.11), 7))], 0, 0, -26); p.rotation.y = s * -0.42; return p; });
    return { solid: k.group([...half, k.box(6, h * 0.56, 2, 1, "bad", MATT, 4, -h * 0.14, -12)]) };
  },
});
