/** The printer: a white marble waits in its glass for each paper, and the sheet stands in the slot as far as it is known to have come out. */
import { CHROME, ENAMEL, MATT, SATIN, type Solid, thing } from "../../kit.ts";

export default thing({
  kind: "print", stands: "bench", wide: 1.5, body: "printer", front: true,
  shows: (s) => ({ n: String(Math.min(9, s.n)), v: `out:${s.state === "confirmed" ? 1 : 0},run:${s.state === "sending" ? 1 : 0}` }),
  build(k, w, h, o, at) {
    const low = at.near ? h : h * 0.44, high = at.near ? h : h * 0.66, top = -h / 2 + high, X = -w * 0.08, PW = at.near ? Math.min(w * 0.42, 330) : w * 0.5, PH = at.near ? PW * 1.1 : h * 0.6, cup = at.near ? 46 : w * 0.085;
    const g: Solid[] = at.near ? [] : [k.box(w, low, 220, 18, "printer", ENAMEL, 0, -h / 2 + low / 2, -110), k.box(w, high, 110, 18, "printer", ENAMEL, 0, -h / 2 + high / 2, -165), k.box(w * 0.92, 10, 200, 3, "metal", { ...SATIN, shade: 0.6 }, 0, -h / 2 + 5, -100)];
    if (at.near) g.push(k.box(w, h, 190, 24, "printer", ENAMEL, 0, 0, -95), k.box(w * 0.94, 14, 180, 4, "metal", { ...SATIN, shade: 0.6 }, 0, -h / 2 - 5, -94), k.screws(w, h, 17));
    const z = at.near ? -90 : -165;
    g.push(k.box(PW * 1.2, 7, 34, 3, "metal", CHROME, X, top + 2, z), k.box(PW * 1.1, 5, 12, 2, "ink", MATT, X, top + 5, z));
    const head = k.box(w * 0.09, h * 0.1, 20, 4, "recorder", ENAMEL, X - w * 0.22, top - h * 0.12, -98);
    if (!at.near) g.push(k.box(w * 0.62, h * 0.13, 8, 4, "ink", MATT, X, top - h * 0.13, -109), k.rod(h * 0.035, w * 0.58, "metal", { ...SATIN, shade: 0.5 }, X, top - h * 0.15, -104), head);
    // The glass, with a white marble for each paper that waits. Red is only for open work.
    const rim = k.ring(cup, 3, "metal", CHROME, w * 0.36, top + cup * 2.3, z); rim.rotation.x = Math.PI / 2;
    g.push(k.tube(cup, cup * 2.3, "slip", { clear: 0.3, rough: 0.05 }, w * 0.36, top + cup * 1.15, z, cup * 0.7), rim);
    for (let i = 0; i < Number(o["n"] ?? 0); i++) { const s = cup * 0.42, far = cup * (i % 3 ? 0.42 : 0.1); g.push(k.ball(s, "paper", { rough: 0.1 }, w * 0.36 + Math.cos(i * 2.4) * far, top + s + Math.floor(i / 3) * s * 1.3, z + Math.sin(i * 2.4) * far)); }
    const lines: Solid[] = [k.box(PW, PH, 2.5, 1, "paper", { rough: 0.9 })];
    for (let i = 0; i < 5; i++) lines.push(k.box(PW * (i ? 0.66 : 0.45), 4, 1, 0.4, "dim", MATT, -PW * (i ? 0.02 : 0.17), PH * (0.36 - i * 0.15), 1.6), ...(i ? [k.ball(6, "bad", { rough: 0.2 }, -PW * 0.42, PH * (0.36 - i * 0.15), 1.6)] : []));
    const sheet = k.group(lines), slot = k.group([sheet], X, top, z); slot.rotation.x = -0.1; g.push(slot);
    if (!at.near) { const y = -h / 2 + low * 0.5, r = Math.min(low * 0.32, w * 0.13); g.push(k.box(w * 0.4, low * 0.46, 6, 5, "metal", CHROME, -w * 0.24, y, 1), k.box(w * 0.36, low * 0.36, 5, 3, "paper", MATT, -w * 0.24, y, 4), k.ring(r + 5, 5, "metal", CHROME, w * 0.3, y, 3), k.disc(r, 22, "touch", { rough: 0.25 }, w * 0.3, y, 9), k.disc(r * 0.42, 14, "touch", ENAMEL, w * 0.06, y, 5)); }
    return { solid: k.group(g), set(name, v) { if (name === "out") { sheet.visible = v > 0.01; sheet.position.y = -PH * 0.5 + (PH - 4) * v; } if (name === "run") head.position.x = X - w * 0.22 + w * 0.44 * v; } };
  },
});
