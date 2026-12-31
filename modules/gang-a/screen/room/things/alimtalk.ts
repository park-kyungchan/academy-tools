/** The message: one glass tube a pupil. What waits lies in it as a capsule in the pupil's colour; the pipe leaves the room, and where a message has gone the foot of its tube is green. */
import { CHROME, ENAMEL, type Solid, thing } from "../../kit.ts";

export default thing({
  kind: "alimtalk", stands: "bench", wide: 1.15, body: "board",
  shows: (s) => ({ tubes: s.who.map((p) => `${p.colour}:${p.is === "sent" ? 2 : p.n > 0 ? 1 : 0}`).join() }),
  build(k, w, h, o) {
    const all = (o["tubes"] ?? "").split(",").filter(Boolean), n = Math.max(1, all.length), step = (w * 0.86) / n, r = Math.min(step * 0.4, 22), top = h * 0.46, y0 = -h * 0.3, y = y0 + top + 18, x1 = ((n - 1) / 2) * step, g: Solid[] = [];
    all.forEach((s, i) => {
      const [c = "paper", there] = s.split(":"), x = (i - (n - 1) / 2) * step;
      g.push(k.tube(r, top, "slip", { clear: 0.32, rough: 0.04 }, x, y0 + top / 2, -62), k.post(r + 3, there === "2" ? 16 : 9, there === "2" ? "done" : "metal", there === "2" ? ENAMEL : CHROME, x, y0 + (there === "2" ? 8 : 4), -62), k.post(r + 3, 9, "metal", CHROME, x, y0 + top, -62));
      if (there === "1") g.push(k.post(r * 0.74, r * 2.2, c, { rough: 0.3 }, x, y0 + 12 + r * 1.1, -62), k.post(r * 0.78, 5, "metal", CHROME, x, y0 + 12 + r * 2.2, -62));
    });
    g.push(k.box(w, h * 0.2, 130, 12, "board", ENAMEL, 0, -h * 0.4, -65), k.rod(3, w - 20, "metal", CHROME, 0, y0, -4), k.box(w * 0.9, 34, 76, 15, "metal", CHROME, 0, y, -62), k.pipe([[x1 * 0.4, y, -62], [x1 * 0.4, y + 26, -66], [w * 0.3, y + 38, -74], [w * 0.8, y + 40, -84], [w * 2.4, y + 40, -90]], 13, "metal", CHROME));
    return { solid: k.group(g) };
  },
});
