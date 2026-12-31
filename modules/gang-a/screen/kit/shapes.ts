/** The kit in three.js: one material for each colour and finish, one geometry for each size, kept while the palette stands. */
import {
  CatmullRomCurve3, Color, CylinderGeometry, Group, LatheGeometry, Mesh, MeshStandardMaterial, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3, type BufferGeometry, type Scene,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { SATIN, type Finish, type Kit, type Solid } from "./form.ts";
import type { Paint } from "./colours.ts";

const MANY = 1100;
export interface KitOfThree extends Kit { hex(c: string): string; paint(p: Paint): void; tidy(s: Scene): void; drop(): void }
export function kit(): KitOfThree {
  const materials = new Map<string, MeshStandardMaterial>(), shapes = new Map<string, BufferGeometry>();
  let P: Readonly<Record<string, string>> = {};
  const hex = (c: string): string => P[c] ?? (c.startsWith("#") ? c : "#888888");
  const mat = (c: string, f: Finish): MeshStandardMaterial => {
    const k = [c, f.rough, f.metal, f.shade, f.clear, f.glow].join("|");
    let m = materials.get(k);
    if (!m) {
      const base = new Color(hex(c)).multiplyScalar(f.shade ?? 1);
      m = new MeshStandardMaterial({ color: base, roughness: f.rough ?? 0.5, metalness: f.metal ?? 0, envMapIntensity: f.metal ? 1 : 0.6, ...(f.clear !== undefined ? { transparent: true, opacity: f.clear, depthWrite: false } : {}), ...(f.glow ? { emissive: base, emissiveIntensity: f.glow } : {}) });
      materials.set(k, m);
    }
    return m;
  };
  const solid = (k: string, make: () => BufferGeometry, c: string, f: Finish = {}, x = 0, y = 0, z = 0): Mesh => {
    let g = shapes.get(k); if (!g) { g = make(); shapes.set(k, g); }
    const m = new Mesh(g, mat(c, f)); m.position.set(x, y, z);
    if (f.clear !== undefined) m.renderOrder = 6; else m.castShadow = m.receiveShadow = true;
    return m;
  };
  const n = (x: number): string => x.toFixed(1), half = (x: number): number => Math.max(0.5, Math.round(x * 2) / 2);
  const made: KitOfThree = {
    hex,
    box(w, h, d, r, c, f, x, y, z) { const [a, b, e] = [half(w), half(h), half(d)], q = Math.max(0.05, Math.min(r, a / 2 - 0.01, b / 2 - 0.01, e / 2 - 0.01)); return solid(`box/${a}/${b}/${e}/${n(q)}`, () => new RoundedBoxGeometry(a, b, e, r > 4 ? 4 : 2, q), c, f, x, y, z); },
    rod: (r, len, c, f, x, y, z) => solid(`rod/${n(r)}/${n(len)}`, () => new CylinderGeometry(r, r, len, 28).rotateZ(Math.PI / 2), c, f, x, y, z),
    post: (r, len, c, f, x, y, z, top = r) => solid(`post/${n(r)}/${n(top)}/${n(len)}`, () => new CylinderGeometry(top, r, len, 32), c, f, x, y, z),
    disc: (r, d, c, f, x, y, z, front = r * 0.96) => solid(`disc/${n(r)}/${n(front)}/${n(d)}`, () => new CylinderGeometry(front, r, d, 48).rotateX(Math.PI / 2), c, f, x, y, z),
    tube: (r, len, c, f, x, y, z, foot = r) => solid(`tube/${n(r)}/${n(foot)}/${n(len)}`, () => new CylinderGeometry(r, foot, len, 32, 1, true), c, f, x, y, z),
    ring: (r, t, c, f, x, y, z) => solid(`ring/${n(r)}/${n(t)}`, () => new TorusGeometry(r, t, 14, 60), c, f, x, y, z),
    ball: (r, c, f, x, y, z) => solid(`ball/${n(r)}`, () => new SphereGeometry(r, 26, 18), c, f, x, y, z),
    turned: (o, c, f, x, y, z) => solid(`turned/${o.flat().map(n).join()}`, () => new LatheGeometry(o.map(([a, b]) => new Vector2(a, b)), 40), c, f, x, y, z),
    pipe: (way, r, c, f) => solid(`pipe/${n(r)}/${way.flat().map(Math.round).join()}`, () => new TubeGeometry(new CatmullRomCurve3(way.map((p) => new Vector3(...p)), false, "catmullrom", 0.25), 48, r, 16), c, f),
    group(parts, x = 0, y = 0, z = 0) { const g = new Group(); if (parts.length) g.add(...parts); g.position.set(x, y, z); return g; },
    screws: (w, h, inset, r = 4): Solid => made.group(([[-1, 1], [1, 1], [-1, -1], [1, -1]] as const).map(([a, b]) => made.disc(r, 3, "metal", SATIN, a * (w / 2 - inset), b * (h / 2 - inset), 1))),
    paint(p) { P = p; for (const m of materials.values()) m.dispose(); materials.clear(); },
    /** Shapes that nothing uses any more, once there are many. */
    tidy(s) { if (shapes.size < MANY) return; const used = new Set<BufferGeometry>(); s.traverse((o) => { if (o instanceof Mesh) used.add(o.geometry as BufferGeometry); }); for (const [k, g] of shapes) if (!used.has(g)) { g.dispose(); shapes.delete(k); } },
    drop() { for (const g of shapes.values()) g.dispose(); for (const m of materials.values()) m.dispose(); },
  };
  return made;
}
