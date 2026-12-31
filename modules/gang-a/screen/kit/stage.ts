/**
 * Joins the page and the room. Rule: the page is whole without the room; the room only follows it, so nothing ever waits for a picture.
 * After each drawing of the page it reads where every body lies (`data-b`), sends marbles and plates from where they were, and has the room drawn until all rest.
 */
import type { Paint } from "./colours.ts";
import type { Data } from "./form.ts";
import { viewOf, type Lying } from "./lens.ts";
import { restingRect, send } from "./motion.ts";
import type { Body, Going, RoomModule, RoomScene } from "./scene.ts";
import { Speed } from "./speed.ts";

export interface Shot { root: HTMLElement; canvas: HTMLCanvasElement; paint: Paint; night: boolean; /** 0: nothing moves. */ pace: number; /** What he looks at: another place is there at once, the same place slides. */ place: string; view: { width: number; height: number } }
/** Keys that other files draw and that lie on the machine he stands before: they get their bodies here. */
const LENT: readonly [select: string, b: string][] = [[".foot .key, .slip .yellow, .r-engine .yellow:not(.key)", "key"], [".hw-stamp:not(.none)", "stamp"], [".hw-stamp.none, .r-engine .hw-excuse", "tab"]];

export class Stage {
  scene: RoomScene | null = null;
  #asked = false; #lost = false; #frame = 0; #near = false; #shot: Shot | null = null; #sent = "";
  readonly #speed = new Speed();
  readonly #at = new Map<string, Lying>();
  readonly #going = new Map<HTMLElement, Animation>();
  constructor(readonly o: { load: () => Promise<RoomModule>; patient: boolean; /** The room goes on in another way: still, or without bodies. */ turned: () => void }) {}
  /** The graphics are too slow for movement: everything is at its new place at once. */
  get still(): boolean { return this.#speed.is === "still"; }

  #bodies(root: HTMLElement): { el: HTMLElement; body: Body }[] {
    const near = root.querySelector<HTMLElement>("dialog.near"), all: { el: HTMLElement; body: Body }[] = [], add = (el: HTMLElement, b: string, id: string): void => {
      const r = restingRect(el); if (r.w < 1 || r.h < 1) return;
      const o: Record<string, string> = {}; for (const [k, v] of Object.entries(el.dataset)) if (v !== undefined && !["b", "id", "press", "object"].includes(k)) o[k] = v;
      all.push({ el, body: { id, b, ...r, o: o as Data, near: near !== null } });
    };
    for (const el of (near ?? root).querySelectorAll<HTMLElement>("[data-b]")) add(el, el.dataset["b"]!, el.dataset["id"] ?? el.dataset["b"]!);
    if (near) for (const [select, b] of LENT) for (const el of near.querySelectorAll<HTMLElement>(select)) if (!el.dataset["b"]) { add(el, b, `key:${el.dataset["press"] ?? ""}`); const o = all.at(-1); if (o?.el === el) o.body = { ...o.body, o: { ...(b === "key" ? { z: "nearkey" } : {}), ...(el.getAttribute("aria-disabled") ? { off: "1" } : {}), ...(el.classList.contains("plain") ? { c: "metal" } : {}) } }; }
    return all;
  }
  /** After each drawing of the page. */
  lay(shot: Shot): void {
    const was = this.#shot, bodies = this.#bodies(shot.root), near = bodies.some((b) => b.body.near), same = was?.place === shot.place, go: Going = !was ? "at_once" : near && !this.#near ? "nearer" : !near && this.#near ? "back" : same || near ? "slides" : "at_once";
    this.#shot = shot; this.#near = near;
    if (shot.pace > 0 && was && go !== "nearer" && go !== "back" && (same || near)) for (const { el, body } of bodies) {
      const from = this.#at.get(body.id);
      if (!from || (body.b !== "marble" && body.b !== "plate")) continue;
      const dx = from.x + from.w / 2 - body.x - body.w / 2, dy = from.y + from.h / 2 - body.y - body.h / 2;
      const a = this.#going.get(el)?.playState === "running" && Math.abs(dx) + Math.abs(dy) < 2 ? null : send(el, dx, dy, body.b, shot.pace);
      if (a) { this.#going.get(el)?.cancel(); this.#going.set(el, a); /* The room must hear where it came to rest: with slow graphics the last picture was drawn on the way. */ a.onfinish = () => { if (this.scene) this.wake(); else if (this.#going.get(el) === a) this.#going.delete(el); }; }
    }
    this.#at.clear(); for (const { body } of bodies) this.#at.set(body.id, body);
    if (!this.scene) return;
    const sent = JSON.stringify([shot.paint, shot.night]);
    this.scene.view(viewOf(shot.view.width, shot.view.height));
    if (sent !== this.#sent) { this.#sent = sent; this.scene.paint(shot.paint, shot.night); }
    this.scene.set(bodies.map((b) => b.body), go, shot.pace); this.wake();
  }
  /** Something was scrolled: the places are read anew, nothing is sent. */
  rolled(): void { const s = this.#shot; if (!s || !this.scene) return; const all = this.#bodies(s.root).map((b) => b.body); for (const b of all) this.#at.set(b.id, b); this.scene.set(all, "at_once", 0); this.wake(); }
  press(el: Element | null, down: boolean): void { if (this.still) return; const b = el instanceof HTMLElement ? (el.dataset["b"] ? el : el.querySelector<HTMLElement>("[data-b]")) ?? el : null, id = b ? b.dataset["id"] ?? `key:${b.dataset["press"] ?? ""}` : ""; if (id && this.scene) { this.scene.press(id, down); this.wake(); } }
  wake(): void { if (!this.#frame && this.scene) this.#frame = requestAnimationFrame((t) => this.#draw(t)); }
  #draw(now: number): void {
    this.#frame = 0;
    if (!this.scene) return;
    let going = false;
    for (const [el, a] of this.#going) if (el.isConnected && a.playState === "running") { going = true; const r = el.getBoundingClientRect(); this.scene.move(el.dataset["id"] ?? "", { x: r.x, y: r.y, w: r.width, h: r.height }); } else { this.#going.delete(el); if (el.isConnected) { const r = restingRect(el); this.scene.move(el.dataset["id"] ?? "", r); going = true; } }
    if (this.scene.draw(now, this.#speed.light) || going) this.wake();
    document.documentElement.classList.add("k-solid");
  }
  /** Asked for once, when the page has nothing else to do. */
  ask(): void {
    if (this.#asked) return; this.#asked = true;
    const idle = (globalThis as { requestIdleCallback?: (f: () => void, o: { timeout: number }) => void }).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 300));
    idle(() => { void this.o.load().then((m) => { const s = this.#shot; if (!s) { this.#asked = false; return; } this.scene = m.makeRoom(s.canvas, (ms, sure) => this.#took(ms, sure), this.o.patient, () => { this.#lost = true; this.drop(); this.o.turned(); }); if (this.scene) { this.#sent = ""; this.#near = false; this.lay(s); } }).catch(() => { /* the drawn room stays */ }); }, { timeout: 2000 });
  }
  #took(ms: number, sure: boolean): void { if (this.o.patient || !this.#speed.heard(ms, sure)) return; if (this.#speed.is === "gone") this.drop(); this.o.turned(); }
  drop(): void { cancelAnimationFrame(this.#frame); this.#frame = 0; this.scene?.drop(); this.scene = null; document.documentElement.classList.remove("k-solid"); }
  /** He went back to the other look: the canvas is gone, and the room is asked for again when he returns. */
  leave(): void { this.drop(); this.#asked = this.#lost || this.#speed.is === "gone"; this.#shot = null; this.#at.clear(); }
}
