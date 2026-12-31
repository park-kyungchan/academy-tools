/**
 * All movement of the bench in one place: how high each plate stands and where each ball lies. One clock drives the
 * text on the plates and the picture beneath them, and it runs only while something is on its way.
 */
export interface Solid {
  id: string; el: HTMLElement; is: "bed" | "well" | "plate" | "ball" | "peg";
  /** Where it goes: pixels up for a plate, pixels along for a ball. */
  to: number;
}
interface Way { from: number; to: number; now: number; begun: number; ms: number; ease: (t: number) => number }

/** Down: it is pushed, passes the latch and comes back a hair. Up: a spring let go. */
const catches = (t: number): number => (t < 0.62 ? (t / 0.62) ** 2 * 1.05 : 1.05 - 0.05 * Math.sin(((t - 0.62) / 0.38) * (Math.PI / 2)));
const springs = (t: number): number => 1 - Math.exp(-6 * t) * Math.cos(9 * t) * (1 - t);
const rolls = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export type Amount = "full" | "little" | "none";
export class Motion {
  readonly #ways = new Map<string, Way>();
  #solids: readonly Solid[] = [];
  #frame = 0;
  /** Counts pictures, so that a test can see that a bench at rest draws none. */
  frames = 0;
  /** Called with every picture while something moves, and once when it has come to rest. */
  draw: ((rise: (id: string) => number, resting: boolean) => void) | null = null;

  constructor(readonly clock: () => number = () => performance.now()) {}

  /** New places. `jump`: he went somewhere else, so nothing travels. `rises`: the first picture, all plates come up. */
  set(solids: readonly Solid[], how: { amount: Amount; jump: boolean; rises: boolean }): void {
    const here = new Set(solids.map((s) => s.id)), now = this.clock();
    for (const id of this.#ways.keys()) if (!here.has(id)) this.#ways.delete(id);
    this.#solids = solids;
    if (how.rises) this.#opening = true;
    let n = 0;
    for (const s of solids) {
      if (s.is !== "plate" && s.is !== "ball") continue;
      const w = this.#ways.get(s.id), opening = how.rises && how.amount === "full" && s.is === "plate" && s.to > 0;
      if (!w && !opening) { this.#ways.set(s.id, still(s.to)); this.#show(s, s.to); continue; }
      const at = w?.now ?? 0;
      if (w && w.to === s.to) { if (w.now === s.to) this.#show(s, s.to); continue; }
      if (how.amount === "none" || (how.jump && !opening)) { this.#ways.set(s.id, still(s.to)); this.#show(s, s.to); continue; }
      const down = s.to < at, far = Math.abs(s.to - at), pace = how.amount === "little" ? 0.5 : 1;
      this.#ways.set(s.id, s.is === "ball"
        // The ball starts when the plate before it has caught.
        ? { from: at, to: s.to, now: at, begun: now + 170 * pace, ms: Math.min(1100, 260 + far * 1.3) * pace, ease: rolls }
        : { from: at, to: s.to, now: at, begun: now + (opening ? 60 + Math.min(500, n++ * 9) : 0), ms: (down ? 190 : 420) * pace, ease: down ? catches : springs });
      this.#show(s, at);
    }
    this.wake();
  }
  /** The first press ends the opening: he is at work, and nothing moves that he did not move. */
  opened(): void {
    if (!this.#opening) return;
    this.#opening = false;
    for (const s of this.#solids) { const w = this.#ways.get(s.id); if (w && w.now !== w.to) { this.#ways.set(s.id, still(w.to)); this.#show(s, w.to); } }
  }
  #opening = false;
  /** Draws at least one picture more. */
  wake(): void { if (!this.#frame) this.#frame = requestAnimationFrame(() => this.#tick()); }
  get moving(): boolean { return this.#frame !== 0; }

  #tick(): void {
    this.#frame = 0; this.frames++;
    const now = this.clock();
    let going = false;
    for (const s of this.#solids) {
      const w = this.#ways.get(s.id);
      if (!w || w.now === w.to) continue;
      const t = w.ms <= 0 ? 1 : (now - w.begun) / w.ms;
      w.now = t >= 1 ? w.to : t <= 0 ? w.from : w.from + (w.to - w.from) * w.ease(t);
      if (w.now !== w.to) going = true;
      this.#show(s, w.now);
    }
    this.draw?.((id) => this.#ways.get(id)?.now ?? 0, !going);
    if (going) this.wake(); else this.#opening = false;
  }
  #show(s: Solid, v: number): void { s.el.style.setProperty(s.is === "ball" ? "--x" : "--r", `${Math.round(v * 10) / 10}px`); }
}
const still = (v: number): Way => ({ from: v, to: v, now: v, begun: 0, ms: 0, ease: (t) => t });
