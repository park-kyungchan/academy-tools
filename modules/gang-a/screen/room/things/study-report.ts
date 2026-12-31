/** The study report: the letter tray before the tubes. What is to be written lies on its upper shelf under a seal. */
import { CHROME, ENAMEL, type Solid, thing } from "../../kit.ts";

export default thing({
  kind: "study_report", stands: "bench", wide: 0.95, high: 0.62, body: "board",
  shows: (s) => ({ n: String(Math.min(6, s.n)) }),
  build(k, w, h, o) {
    const y0 = -h / 2, n = Number(o["n"] ?? 0), g: Solid[] = [k.box(w, h * 0.12, 160, 6, "board", ENAMEL, 0, y0 + h * 0.06, -82)];
    for (const [i, y] of [0.2, 0.6].entries()) {
      g.push(k.box(w, 6, 150, 3, "metal", CHROME, 0, y0 + h * y, -80), k.box(w, h * 0.12, 6, 3, "metal", CHROME, 0, y0 + h * (y + 0.05), -5));
      for (const x of [-1, 1]) g.push(k.box(6, h * 0.36, 130, 3, "metal", CHROME, x * (w / 2 - 3), y0 + h * (y + 0.14), -85));
      for (let j = 0; j < (i === 0 ? 2 : n); j++) { const s = k.box(w * 0.82, 3, 128, 1, "paper", { rough: 0.9, shade: 1 - (j % 2) * 0.07 }, (j % 2) * 4 - 2, y0 + h * y + 6 + j * 5, -76); s.rotation.y = (j % 3) * 0.03 - 0.03; g.push(s); }
    }
    if (n > 0) g.push(k.post(w * 0.1, 5, "again", ENAMEL, w * 0.2, y0 + h * 0.6 + 9 + n * 5, -30));
    return { solid: k.group(g) };
  },
});
