/**
 * The room in three.js, behind the buttons. Rule: it owns no layout. The page gives it the rectangle of each element that is a body
 * (`data-b`), and it builds that body behind the rectangle. It draws only when it is told to, and says when everything has come to rest.
 */
import { Group, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, PMREMGenerator, Scene, SRGBColorSpace, WebGLRenderer } from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { THINGS } from "../room/things/all.ts";
import type { Paint } from "./colours.ts";
import type { Build, Built, Data } from "./form.ts";
import { marbles } from "./glass.ts";
import { heapOf } from "./heap.ts";
import { look, placeOf, shrink, WALL, type Lying, type View } from "./lens.ts";
import { light } from "./light.ts";
import { MS, slows, walks } from "./motion.ts";
import { depthOf, PARTS } from "./parts.ts";
import { kit } from "./shapes.ts";

/** One body: its element's rectangle, what it is, and the data of the element. `near`: it belongs to the machine he stands before. */
export interface Body extends Lying { id: string; b: string; o: Data; near: boolean }
export type Going = "at_once" | "slides" | "nearer" | "back";
export interface RoomScene {
  paint(p: Paint, night: boolean): void;
  view(v: View): void;
  /** What there is now, and how it comes to its new place. `pace` 0: everything is there at once. */
  set(bodies: readonly Body[], go: Going, pace: number): void;
  /** Where an element is seen while it moves by itself. */ move(id: string, r: Lying): void;
  press(id: string, down: boolean): void;
  /** One picture; true while something is still on its way. */ draw(now: number, light: boolean): boolean;
  drop(): void;
}
/** `took` hears how long the graphics needed for a picture, and whether nothing else can have taken that time. `anyway`: also where a processor stands in for them. */
export interface RoomModule { makeRoom: (canvas: HTMLCanvasElement, took: (ms: number, sure: boolean) => void, anyway: boolean, lost: () => void) => RoomScene | null }

interface One { b: string; o: Data; near: boolean; sign: string; group: Group; built: Built | null; w: number; h: number; z: number; from: Lying; to: Lying; now: Lying; begun: number; ms: number; vals: Map<string, { now: number; to: number }>; push: number; pushTo: number; heap: { x: number; y: number; z: number; r: number; c: string }[] }
const valuesOf = (o: Data): [string, number][] => (o["v"] ?? "").split(",").filter(Boolean).map((s) => { const [k, v] = s.split(":"); return [k!, Number(v)]; });
const apart = (a: Lying, b: Lying): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h);
const HERE: readonly [number, number, number] = [0, 0, 1];

/** The page was busy or out of sight when it asks this much later than it wanted to: then the time says nothing about the graphics. */
const BUSY_MS = 20;

export function makeRoom(canvas: HTMLCanvasElement, took: (ms: number, sure: boolean) => void, anyway: boolean, lost: () => void): RoomScene | null {
  let gl: WebGLRenderer;
  try { gl = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }); } catch { return null; }
  const g2 = gl.getContext() as WebGL2RenderingContext, chip = g2.getExtension("WEBGL_debug_renderer_info");
  if (!anyway && chip && /swiftshader|llvmpipe|software|basic render/i.test(String(g2.getParameter(chip.UNMASKED_RENDERER_WEBGL)))) { gl.dispose(); return null; }
  gl.outputColorSpace = SRGBColorSpace; gl.toneMapping = NeutralToneMapping; gl.shadowMap.enabled = true; gl.shadowMap.type = PCFShadowMap; gl.shadowMap.autoUpdate = false;
  const scene = new Scene(), lens = new PerspectiveCamera(), shine = light(scene), k = kit(), glass = marbles(scene), pm = new PMREMGenerator(gl), room = pm.fromScene(new RoomEnvironment(), 0.03).texture;
  pm.dispose(); scene.environment = room;
  // The driver took the graphics away: nothing would be drawn behind the page any more, so it is drawn flat from now on.
  const taken = (e: Event): void => { e.preventDefault(); lost(); };
  canvas.addEventListener("webglcontextlost", taken);

  let V: View = { w: 1, h: 1, eye: 0, far: 1000 }, painted = false, stands = false, last = 0, programs = 0, mark: WebGLSync | null = null;
  const bodies = new Map<string, One>();
  /** How the rest of the room is seen while he walks: moved, moved, grown. */
  const walk = { from: HERE, to: HERE, now: HERE, begun: 0, ms: 0 };

  function build(x: One): void {
    x.group.clear(); x.built = null; x.w = x.to.w; x.h = x.to.h; x.heap = x.b === "heap" ? heapOf(x.o["c"] ?? "", x.w, x.h) : [];
    if (x.b === "marble" || x.b === "heap" || !painted) return;
    const make: Build = PARTS[x.b] ?? THINGS.find((t) => t.kind === x.b)?.build ?? PARTS["box"]!;
    x.built = make(k, Math.max(2, x.w), Math.max(2, x.h), x.o, { near: x.near, view: V, wall: (WALL - x.z) / shrink(V, x.z) });
    x.group.add(x.built.solid);
    for (const [n, v] of x.vals) x.built.set?.(n, v.now);
  }
  function lay(x: One): void {
    // While he walks, the edge of the bench lies behind the machine that comes to him, or it would cut through it.
    const [mx, my, s] = x.near || x.b === "wall" ? HERE : walk.now, z = x.b === "apron" && !x.near && s !== 1 ? x.z - 190 : x.z, n = x.now, w = n.w * s, h = n.h * s, d = shrink(V, z), at = placeOf(V, { x: n.x * s + mx, y: n.y * s + my, w, h }, z);
    x.group.position.set(at[0], at[1], at[2] - x.push * 9);
    x.group.scale.set((w / Math.max(1, x.w)) * d, (h / Math.max(1, x.h)) * d, s * d);
  }
  /** The page never waits for the graphics: a mark is put behind the picture and asked for now and then. */
  function time(begun: number, sure: boolean): void {
    if (mark) return;
    let at = performance.now();
    mark = g2.fenceSync(g2.SYNC_GPU_COMMANDS_COMPLETE, 0); g2.flush();
    const ask = (): void => { if (!mark) return; const now = performance.now(); if (now - at > BUSY_MS || document.visibilityState !== "visible") sure = false; at = now; if (g2.clientWaitSync(mark, 0, 0) === g2.TIMEOUT_EXPIRED && performance.now() - begun < 5000) { setTimeout(ask, 4); return; } g2.deleteSync(mark); mark = null; took(performance.now() - begun, sure); };
    setTimeout(ask, 0);
  }

  return {
    paint(p, night) { k.paint(p); glass.night(night); shine.paint(p, night); painted = true; for (const x of bodies.values()) build(x); },
    view(v) { if (JSON.stringify(v) === JSON.stringify(V)) return; V = v; look(lens, v); shine.look(v); for (const x of bodies.values()) build(x); },
    set(list, go, pace) {
      const now = performance.now(), here = new Set(list.map((b) => b.id)), near = list.some((b) => b.near), ms = go === "nearer" || go === "back" ? MS.walk * pace : go === "slides" ? MS.slide * pace : 0;
      if (go === "nearer" && ms > 0) {
        // The room grows about the machine until it has its near size.
        const to = list.find((b) => b.near && bodies.get(b.id)?.near === false), a = to && bodies.get(to.id)!.now;
        if (to && a) { const s = Math.min(3.2, Math.max(1.15, to.h / a.h)); walk.to = [to.x + to.w / 2 - (a.x + a.w / 2) * s, to.y + to.h / 2 - (a.y + a.h / 2) * s, s]; walk.from = walk.now; walk.begun = now; walk.ms = ms; }
      } else if (go === "back" && ms > 0) { walk.from = walk.now; walk.to = HERE; walk.begun = now; walk.ms = ms; }
      else if (!near) { walk.from = walk.to = walk.now = HERE; walk.ms = 0; }
      stands = near;
      // The room he has turned his back to stays as it was: it is there when he walks back.
      for (const [id, x] of bodies) if (!here.has(id) && !(near && !x.near)) { scene.remove(x.group); bodies.delete(id); }
      for (const b of list) {
        const to: Lying = { x: b.x, y: b.y, w: b.w, h: b.h }, z = depthOf(b.b, b.o, b.near);
        let x = bodies.get(b.id);
        if (!x) {
          x = { b: b.b, o: b.o, near: b.near, sign: "", group: new Group(), built: null, w: b.w, h: b.h, z, from: to, to, now: { ...to }, begun: 0, ms: 0, vals: new Map(valuesOf(b.o).map(([n, v]) => [n, { now: v, to: v }])), push: 0, pushTo: 0, heap: [] };
          bodies.set(b.id, x); scene.add(x.group);
          // What is new beside a machine is set down from a little below.
          if (ms > 0 && b.near) { x.now = { ...to, y: to.y + Math.min(260, V.h * 0.3) }; x.from = { ...x.now }; x.begun = now; x.ms = ms; }
        }
        Object.assign(x, { b: b.b, o: b.o, near: b.near, z });
        for (const [n, v] of valuesOf(b.o)) { const e = x.vals.get(n); if (!e) x.vals.set(n, { now: v, to: v }); else { e.to = v; if (pace === 0) { e.now = v; x.built?.set?.(n, v); } } }
        if (apart(x.to, to) > 0.5) { x.to = to; if (ms > 0 && x.sign !== "" && go !== "back" && ((x.b !== "marble" && x.b !== "plate") || b.near)) { x.from = { ...x.now }; x.begun = now; x.ms = ms; } else { x.now = { ...to }; x.ms = 0; } }
        const sign = [b.b, Math.round(b.w), Math.round(b.h), b.near, JSON.stringify(Object.entries(b.o).filter(([n]) => n !== "v"))].join("|");
        if (x.sign !== sign) { x.sign = sign; build(x); }
      }
    },
    move(id, r) { const x = bodies.get(id); if (x && x.ms === 0) x.now = r; },
    press(id, down) { const x = bodies.get(id); if (x) x.pushTo = down ? 1 : 0; },
    draw(now, light_) {
      if (!painted) return false;
      const dt = Math.min(60, last ? now - last : 16); last = now; let going = false;
      if (walk.ms > 0) { const t = Math.max(0, (now - walk.begun) / walk.ms), e = walks(t); walk.now = [0, 1, 2].map((i) => walk.from[i]! + (walk.to[i]! - walk.from[i]!) * e) as [number, number, number]; if (t < 1) going = true; else walk.ms = 0; }
      const behind = stands && walk.ms === 0;
      glass.begin();
      for (const x of bodies.values()) {
        if (x.ms > 0) { const t = Math.max(0, (now - x.begun) / x.ms), e = (x.near ? walks : slows)(t); if (t < 1) { going = true; for (const n of ["x", "y", "w", "h"] as const) x.now[n] = x.from[n] + (x.to[n] - x.from[n]) * e; } else { x.ms = 0; x.now = { ...x.to }; } }
        if (x.push !== x.pushTo) { const d = x.pushTo - x.push; x.push = Math.abs(d) < 0.03 ? x.pushTo : x.push + d * Math.min(1, dt / MS.push); if (x.push !== x.pushTo) going = true; }
        for (const [n, v] of x.vals) if (v.now !== v.to) { const step = dt / MS.part; v.now = Math.abs(v.to - v.now) <= step ? v.to : v.now + Math.sign(v.to - v.now) * step; x.built?.set?.(n, v.now); if (v.now !== v.to) going = true; }
        x.group.visible = !(behind && !x.near && x.b !== "wall");
        if (!x.group.visible) continue;
        lay(x);
        if (x.heap.length) { const p = x.group.position, s = x.group.scale.x; for (const m of x.heap) glass.add([p.x + m.x * s, p.y + m.y * s, p.z + m.z], m.r * s, k.hex(m.c), 0.12, ""); }
        if (x.b === "marble") { const p = x.group.position; glass.add([p.x, p.y, p.z], (x.now.w / 2) * x.group.scale.z * (1 - x.push * 0.06), k.hex(x.o["c"] ?? "bad"), Number(x.o["milk"] ?? 0), x.o["ring"] ? k.hex(x.o["ring"]) : ""); }
      }
      glass.end();
      const want = light_ && going ? 0.75 : Math.min(2, globalThis.devicePixelRatio || 1);
      if (gl.getPixelRatio() !== want || canvas.width !== Math.floor(V.w * want) || canvas.height !== Math.floor(V.h * want)) { gl.setPixelRatio(want); gl.setSize(V.w, V.h, false); }
      gl.shadowMap.needsUpdate = true;
      const begun = performance.now(); gl.render(scene, lens);
      // A picture that shows something for the first time also builds the programs for it.
      const built = gl.info.programs?.length ?? 0; time(begun, built === programs); programs = built;
      if (!going) { last = 0; k.tidy(scene); }
      return going;
    },
    drop() { canvas.removeEventListener("webglcontextlost", taken); gl.dispose(); k.drop(); glass.drop(); room.dispose(); },
  };
}
