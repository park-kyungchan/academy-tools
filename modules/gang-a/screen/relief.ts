/**
 * The bench in 3D, beneath the buttons. It owns no layout: every body stands where its button stands, so the view is
 * parallel, tops keep their shape and height goes straight up. One low lamp at the beginning of the book throws the
 * shadow of an old plate over the units after it. Loaded after the page works; draws only when it is told to.
 */
import {
  BoxGeometry, Color, DirectionalLight, ExtrudeGeometry, HemisphereLight, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, Path, PCFShadowMap, PlaneGeometry, PMREMGenerator, Scene, Shape, SphereGeometry, SRGBColorSpace, Vector3, WebGLRenderer, CylinderGeometry,
  type BufferGeometry, type Material, type Texture,
} from "three";
import type { Solid } from "./motion.ts";

export interface ReliefModule {
  /** `took` hears how long the graphics needed for a picture. `anyway`: also where a processor stands in for them. */
  makeRelief: (canvas: HTMLCanvasElement, took: (ms: number) => void, anyway: boolean) => Relief | null;
}
export interface Relief {
  /** Reads places and colours of all bodies from the page. */
  measure(main: HTMLElement, solids: readonly Solid[]): void;
  /** One picture; `rise` gives each plate its height in pixels. */
  draw(rise: (id: string) => number, resting: boolean, light: boolean): void;
  drop(): void;
}

/** Tilt of the view from straight above. A height of h world units is h * SIN pixels up, a depth of d is d * COS down. */
const TILT = (42 * Math.PI) / 180, SIN = Math.sin(TILT), COS = Math.cos(TILT);
const CAP = 6, BED = 13, FLOOR = 2, SHAFT_IN = 3, WELL = 4;

interface Body { id: string; is: Solid["is"]; x: number; y: number; w: number; h: number; round: number; face: string; flank: string; week: number }

function outline<T extends Path>(s: T, x: number, y: number, W: number, D: number, r: number): T {
  const q = Math.max(0.1, Math.min(r, W / 2, D / 2));
  s.moveTo(x + q, y); s.lineTo(x + W - q, y); s.absarc(x + W - q, y + q, q, -Math.PI / 2, 0, false); s.lineTo(x + W, y + D - q); s.absarc(x + W - q, y + D - q, q, 0, Math.PI / 2, false);
  s.lineTo(x + q, y + D); s.absarc(x + q, y + D - q, q, Math.PI / 2, Math.PI, false); s.lineTo(x, y + q); s.absarc(x + q, y + q, q, Math.PI, Math.PI * 1.5, false);
  return s;
}
interface Hole { x: number; z: number; w: number; d: number }
/** A flat body with round corners; its holes are cut through, their places counted from its middle. */
function rounded(w: number, d: number, r: number, thick: number, bevel: number, holes: readonly Hole[] = []): BufferGeometry {
  const s = outline(new Shape(), -w / 2 + bevel, -d / 2 + bevel, w - 2 * bevel, d - 2 * bevel, r - bevel);
  // The shape is laid down by a turn about x, which puts its y against the depth.
  for (const h of holes) s.holes.push(outline(new Path(), h.x - bevel, -(h.z + h.d) - bevel, h.w + 2 * bevel, h.d + 2 * bevel, 9));
  const g = new ExtrudeGeometry(s, { depth: thick - bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: 0, bevelSegments: 2, curveSegments: 5 });
  // Lies flat; its top is at height 0, so a place is the place of the top.
  g.rotateX(-Math.PI / 2); g.translate(0, -thick, 0);
  return g;
}

export function makeRelief(canvas: HTMLCanvasElement, took: (ms: number) => void, anyway: boolean): Relief | null {
  let gl: WebGLRenderer;
  try { gl = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" }); } catch { return null; }
  const g2 = gl.getContext() as WebGL2RenderingContext, chip = g2.getExtension("WEBGL_debug_renderer_info");
  if (!anyway && chip && /swiftshader|llvmpipe|software|basic render/i.test(String(g2.getParameter(chip.UNMASKED_RENDERER_WEBGL)))) { gl.dispose(); return null; }
  gl.outputColorSpace = SRGBColorSpace;
  /** The page never waits for the graphics: a mark is put behind the picture, and asked for now and then. */
  let mark: WebGLSync | null = null;
  const time = (): void => {
    if (mark) return;
    const begun = performance.now();
    mark = g2.fenceSync(g2.SYNC_GPU_COMMANDS_COMPLETE, 0); g2.flush();
    const ask = (): void => {
      if (!mark) return;
      const s = g2.clientWaitSync(mark, 0, 0);
      if (s === g2.TIMEOUT_EXPIRED && performance.now() - begun < 5000) { setTimeout(ask, 4); return; }
      g2.deleteSync(mark); mark = null; took(performance.now() - begun);
    };
    setTimeout(ask, 0);
  };
  gl.shadowMap.enabled = true; gl.shadowMap.type = PCFShadowMap; gl.shadowMap.autoUpdate = false;
  const scene = new Scene(), camera = new OrthographicCamera(-1, 1, 1, -1, 1, 9000);
  const lamp = new DirectionalLight("#fff3dc", 5), sky = new HemisphereLight("#eef6ff", "#b9c4c4", 1.35);
  lamp.castShadow = true; lamp.shadow.mapSize.set(2048, 2048); lamp.shadow.bias = -0.0006; lamp.shadow.normalBias = 0.6;
  scene.add(lamp, lamp.target, sky);
  const ground = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new MeshStandardMaterial({ roughness: 0.95 }));
  ground.receiveShadow = true; scene.add(ground);

  const materials = new Map<string, MeshStandardMaterial>(), shapes = new Map<string, BufferGeometry>(), meshes = new Map<string, Mesh>();
  const paint = (colour: string, rough: number): MeshStandardMaterial => {
    const k = `${colour}/${rough}`;
    let m = materials.get(k);
    if (!m) { m = new MeshStandardMaterial({ roughness: rough }); m.color.copy(colourOf(colour)); materials.set(k, m); }
    return m;
  };
  const shape = (w: number, d: number, r: number, t: number, b: number): BufferGeometry => {
    const k = [w, d, r, t].map(Math.round).join("/");
    let g = shapes.get(k);
    if (!g) { g = rounded(w, d, r, t, b); shapes.set(k, g); }
    return g;
  };
  const steel = new MeshStandardMaterial({ color: "#c9d3d6", roughness: 0.12, metalness: 1 }), screw = new MeshStandardMaterial({ color: "#b9c4c6", roughness: 0.35, metalness: 1 }), drive = new MeshStandardMaterial({ color: "#3b4a4c" });
  let room: Texture | null = null;
  const ballShape = new SphereGeometry(1, 28, 20), screwShape = new CylinderGeometry(5, 5.6, 3, 20), unit = new BoxGeometry(1, 1, 1), floorShape = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shaftMaterial = new MeshStandardMaterial({ roughness: 0.55 }), notchMaterial = new MeshStandardMaterial({ color: "#ffffff", roughness: 0.6 });
  let shafts: InstancedMesh = new InstancedMesh(unit, shaftMaterial, 1), notches: InstancedMesh = new InstancedMesh(unit, notchMaterial, 1), screws: InstancedMesh = new InstancedMesh(screwShape, screw, 1), drives: InstancedMesh = new InstancedMesh(unit, drive, 1);
  const roomFor = (m: InstancedMesh, n: number): InstancedMesh => {
    if (m.instanceMatrix.count >= n) return m;
    const next = new InstancedMesh(m.geometry, m.material as Material, Math.ceil(n * 1.4));
    next.castShadow = m.castShadow; next.receiveShadow = m.receiveShadow; next.frustumCulled = false;
    scene.remove(m); m.dispose(); scene.add(next); return next;
  };
  shafts.castShadow = true; shafts.receiveShadow = notches.receiveShadow = screws.receiveShadow = true;
  scene.add(shafts, notches, screws, drives);

  let bodies: Body[] = [], W = 1, H = 1, ratio = 0, night = false;
  const at = new Matrix4(), tint = new Color();
  /** Middle of a rectangle of the page whose surface lies `up` pixels above the bench. */
  const place = (x: number, y: number, w: number, h: number, up: number): [number, number, number] => [x + w / 2 - W / 2, up / SIN, (y + h / 2 + up - H / 2) / COS];

  function draw(rise: (id: string) => number, resting: boolean, light: boolean): void {
    const want = light && !resting ? 0.6 : Math.min(2, globalThis.devicePixelRatio || 1);
    if (canvas.width !== Math.floor(W * want) || canvas.height !== Math.floor(H * want) || ratio !== want) { ratio = want; gl.setPixelRatio(want); gl.setSize(W, H, false); }
    let shaft = 0, notch = 0;
    const box = (m: InstancedMesh, i: number, x: number, y: number, z: number, w: number, h: number, d: number): void => { at.makeScale(w, h, d).setPosition(x, y, z); m.setMatrixAt(i, at); };
    for (const b of bodies) {
      if (b.is !== "plate" && b.is !== "ball") continue;
      const m = meshes.get(b.id)!, r = rise(b.id);
      if (b.is === "ball") { const s = b.w / 2, p = place(b.x + r, b.y, b.w, b.h, BED); m.position.set(p[0], p[1] + s, p[2]); m.scale.setScalar(s); continue; }
      const base = BED + 1, p = place(b.x, b.y, b.w, b.h, base);
      m.position.set(p[0], (base + r) / SIN, p[2]);
      if (r <= 1) continue;
      // The shaft shows as many pixels below the plate as the plate has risen.
      const high = (r + base - FLOOR) / SIN, w = b.w - 2 * SHAFT_IN, d = b.h / COS - 2 * SHAFT_IN;
      box(shafts, shaft, p[0], FLOOR / SIN + (high - CAP) / 2, p[2], w, high - CAP, d);
      shafts.setColorAt(shaft, tint.copy(colourOf(b.flank))); shaft++;
      for (let k = 1; k * b.week < r - CAP; k++) { box(notches, notch, p[0], (base + r - CAP - k * b.week) / SIN, p[2] + d / 2, w * (k % 4 === 0 ? 1 : 0.42), Math.max(1.1, b.week * 0.13) / SIN, 0.8); notch++; }
    }
    shafts.count = shaft; notches.count = notch;
    for (const m of [shafts, notches]) m.instanceMatrix.needsUpdate = true;
    if (shafts.instanceColor) shafts.instanceColor.needsUpdate = true;
    gl.shadowMap.needsUpdate = true;
    gl.render(scene, camera);
    time();
  }

  return {
    draw,
    measure(main, solids) {
      const box = main.getBoundingClientRect(), top = main.scrollTop;
      W = main.clientWidth; H = Math.max(main.clientHeight, main.scrollHeight > main.clientHeight + 1 ? main.scrollHeight : 0);
      const root = getComputedStyle(document.documentElement);
      night = root.getPropertyValue("--night").trim() === "1";
      const benchColour = root.getPropertyValue("--bench").trim();
      (ground.material as MeshStandardMaterial).color.copy(colourOf(benchColour)); ground.scale.set(W * 3, 1, (H * 3) / COS);
      scene.background = colourOf(benchColour);
      camera.left = -W / 2; camera.right = W / 2; camera.top = H / 2; camera.bottom = -H / 2;
      camera.position.set(0, 3000 * COS, 3000 * SIN); camera.up.set(0, 1, 0); camera.lookAt(0, 0, 0); camera.updateProjectionMatrix();
      // From the left, where the book begins, a little from the front, and low.
      const far = Math.hypot(W, H / COS), s = lamp.shadow.camera;
      lamp.position.set(-0.8 * far, 0.52 * far, 0.36 * far); lamp.target.position.set(0, 0, 0); lamp.updateMatrixWorld(); lamp.target.updateMatrixWorld();
      // The lamp's own picture is as tight as the bench allows, so that the edges of the shadows stay clean.
      s.position.copy(lamp.position); s.lookAt(0, 0, 0); s.updateMatrixWorld();
      const corners = [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [0, 150].map((up) => new Vector3((a * W) / 2, up, (b * H) / COS / 2).applyMatrix4(s.matrixWorldInverse))));
      s.left = Math.min(...corners.map((c) => c.x)); s.right = Math.max(...corners.map((c) => c.x)); s.bottom = Math.min(...corners.map((c) => c.y)); s.top = Math.max(...corners.map((c) => c.y)); s.near = 1; s.far = far * 2.2; s.updateProjectionMatrix();
      lamp.color.set(night ? "#ffdfb0" : "#fffaf0"); lamp.intensity = night ? 4.6 : 4; sky.intensity = night ? 0.95 : 1.36;

      const here = new Set<string>();
      bodies = solids.map((o): Body => {
        const r = o.el.getBoundingClientRect(), c = getComputedStyle(o.el);
        return { id: o.id, is: o.is, x: o.is === "ball" ? o.el.offsetLeft + (o.el.parentElement!.getBoundingClientRect().x - box.x) : r.x - box.x, y: r.y - box.y + top, w: r.width, h: r.height, round: parseFloat(c.borderTopLeftRadius) || 6, face: c.caretColor, flank: c.columnRuleColor, week: parseFloat(c.scrollMarginLeft) || 4 };
      });
      const beds = bodies.filter((b) => b.is === "bed"), inside = (b: Body, x: Body): boolean => x.x >= b.x - 1 && x.y >= b.y - 1 && x.x + x.w <= b.x + b.w + 1 && x.y + x.h <= b.y + b.h + 1;
      const wells = bodies.filter((b) => b.is === "well"), alone = bodies.filter((p) => p.is === "plate" && !wells.some((w) => inside(w, p)));
      for (const b of bodies) {
        here.add(b.id);
        let geometry: BufferGeometry, material: MeshStandardMaterial;
        if (b.is === "bed") {
          // Every well and every plate that stands alone is a real hole, so its walls take light and shadow.
          const holes = [...wells, ...alone].filter((w) => inside(b, w)).map((w): Hole => ({ x: w.x - WELL - b.x - b.w / 2, z: (w.y - WELL - b.y - b.h / 2) / COS, w: w.w + 2 * WELL, d: (w.h + 2 * WELL) / COS }));
          const k = `bed/${Math.round(b.w)}/${Math.round(b.h)}/${holes.map((h) => `${Math.round(h.x)},${Math.round(h.z)},${Math.round(h.w)},${Math.round(h.d)}`).join(";")}`;
          geometry = shapes.get(k) ?? rounded(b.w, b.h / COS, b.round, BED / SIN, 2, holes); shapes.set(k, geometry); material = paint(b.face, 0.62);
        } else if (b.is === "well") { geometry = floorShape; material = paint(b.face, 0.95); }
        else if (b.is === "ball") { geometry = ballShape; material = steel; }
        else if (b.is === "peg") { geometry = unit; material = paint(b.face, 0.5); }
        else { geometry = shape(b.w, b.h / COS, b.round, CAP / SIN, 1.6); material = paint(b.face, 0.4); }
        let m = meshes.get(b.id);
        if (!m) { m = new Mesh(geometry, material); m.castShadow = m.receiveShadow = true; meshes.set(b.id, m); scene.add(m); }
        m.geometry = geometry; m.material = material;
        if (b.is === "bed") m.position.set(...place(b.x, b.y, b.w, b.h, BED));
        if (b.is === "well") { m.position.set(...place(b.x, b.y, b.w, b.h, FLOOR)); m.position.z += (BED - FLOOR) / COS; m.scale.set(b.w + 2 * WELL + 4, 1, (b.h + 2 * WELL + 4) / COS); }
        if (b.is === "peg") { m.position.set(...place(b.x, b.y, b.w, b.h, BED)); m.position.y += 9; m.scale.set(5, 18, 9); }
      }
      if (!room && bodies.some((b) => b.is === "ball")) { const p = new PMREMGenerator(gl); room = p.fromScene(workshop(), 0.02).texture; p.dispose(); steel.envMap = screw.envMap = room; }
      steel.envMapIntensity = screw.envMapIntensity = night ? 0.6 : 1;
      for (const [id, m] of meshes) if (!here.has(id)) { scene.remove(m); meshes.delete(id); }
      const plates = bodies.filter((b) => b.is === "plate").length;
      shafts = roomFor(shafts, plates); notches = roomFor(notches, plates * 9);
      screws = roomFor(screws, beds.length * 4); drives = roomFor(drives, beds.length * 4);
      let n = 0;
      for (const b of beds) for (const [x, y] of [[13, 13], [b.w - 13, 13], [13, b.h - 13], [b.w - 13, b.h - 13]] as const) {
        const p = place(b.x + x, b.y + y, 0, 0, BED), turn = (b.x + x * 7 + b.y * 3 + y) % 3;
        at.makeTranslation(p[0], p[1] + 1, p[2]); screws.setMatrixAt(n, at);
        at.makeRotationY(turn).scale(new Vector3(8, 1, 1.8)).setPosition(p[0], p[1] + 2.4, p[2]); drives.setMatrixAt(n, at); n++;
      }
      screws.count = drives.count = n; screws.instanceMatrix.needsUpdate = drives.instanceMatrix.needsUpdate = true;
      if (shapes.size > 400) { for (const [k, g] of shapes) if (![...meshes.values()].some((m) => m.geometry === g)) { g.dispose(); shapes.delete(k); } }
    },
    drop() { gl.dispose(); for (const g of shapes.values()) g.dispose(); for (const m of materials.values()) m.dispose(); room?.dispose(); },
  };
}

/** What steel sees: a dark workshop with a bright window at the left and a pale bench below. */
function workshop(): Scene {
  const s = new Scene(), panel = (colour: string, power: number, w: number, h: number, x: number, y: number, z: number): void => { const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(power), side: 2 })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  s.background = new Color("#4b5f63");
  panel("#fff4dd", 7, 5, 6, -8, 7, 3); panel("#dfeeff", 2.2, 9, 3, 5, 9, 2); panel("#c9dcdc", 0.8, 26, 26, 0, -7, 0); panel("#16282a", 1, 14, 6, 2, 1.5, -9);
  return s;
}
/** What the browser computed, `rgb(...)` or `color(srgb ...)`, as a colour of light. */
const seen = new Map<string, Color>();
function colourOf(css: string): Color {
  let c = seen.get(css);
  if (!c) {
    const m = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(css);
    c = m ? new Color().setRGB(Number(m[1]), Number(m[2]), Number(m[3]), SRGBColorSpace) : new Color(css.replace(/rgba\((.+),[^,]+\)/, "rgb($1)") || "#888");
    seen.set(css, c);
  }
  return c;
}
