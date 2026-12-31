/** On the way: the typewriter, which takes down what is said in passing. What nobody has read yet sticks out of its roller. */
import { CHROME, ENAMEL, MATT, type Solid, thing } from "../../kit.ts";

export default thing({
  kind: "on_the_way", stands: "bench", wide: 0.85, high: 0.72, body: "typer",
  shows: (s) => ({ v: `card:${s.unread > 0 ? 1 : 0.25}` }),
  build(k, w, h) {
    const keys: Solid[] = [], H = h * 0.86, y0 = -h / 2; for (let y = 0; y < 3; y++) for (let x = 0; x < 7; x++) keys.push(k.disc(w * 0.046, 9, "typerKey", { rough: 0.4 }, (x - 3 + (y % 2) * 0.5) * w * 0.118, (1 - y) * H * 0.125, 4));
    const deck = k.group(keys, 0, y0 + H * 0.33, -52); deck.rotation.x = -1.05;
    const card = k.group([k.box(w * 0.56, H * 0.5, 3, 1, "slip", { rough: 0.9 }), ...[0, 1, 2].map((i) => k.box(w * (0.38 - i * 0.07), 4, 1, 0.4, "dim", MATT, -w * 0.03 * (i + 1), H * (0.17 - i * 0.09), 2))], 0, 0, -142);
    return {
      solid: k.group([k.box(w, H * 0.3, 170, 16, "typer", ENAMEL, 0, y0 + H * 0.15, -85), k.box(w * 0.94, H * 0.36, 70, 16, "typer", ENAMEL, 0, y0 + H * 0.42, -130), k.rod(H * 0.08, w * 0.86, "typerKey", { rough: 0.6 }, 0, y0 + H * 0.65, -128), k.rod(H * 0.03, w * 1.02, "metal", CHROME, 0, y0 + H * 0.65, -128), card, deck, k.box(w * 0.5, H * 0.06, 12, 4, "touch", ENAMEL, 0, y0 + H * 0.12, 4)]),
      set(name, v) { if (name === "card") card.position.y = y0 + H * (0.5 + 0.38 * v); },
    };
  },
});
