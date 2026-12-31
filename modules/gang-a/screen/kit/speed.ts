/**
 * Whether this computer is quick enough for the room. Rule: only the graphics are judged, never a page that was busy or out of sight, and the room gives way
 * in steps: first a coarser picture while things move, then nothing moves, and only then is it drawn without 3D.
 */
/** One picture longer than this is seen as a jerk while things move. */
export const JERKS_MS = 45;
/** At rest one picture a press is enough; longer than this and the answer to his press comes late. */
export const LATE_MS = 120;
/** So many of them, one after the other. */
const RUNNING = 4;

export class Speed {
  is: "moves" | "still" | "gone" = "moves";
  /** The first picture of each step does not count: it prepares what the next ones use. */
  #slow = -1;
  /** Coarser pictures while things move. */
  get light(): boolean { return this.is === "moves" && this.#slow > 0; }
  /** `sure`: nothing but the graphics can have taken the time. Gives back whether the room goes on in another way from now on. */
  heard(ms: number, sure: boolean): boolean {
    if (!sure || this.is === "gone") return false;
    this.#slow = ms > (this.is === "moves" ? JERKS_MS : LATE_MS) ? this.#slow + 1 : 0;
    if (this.#slow < RUNNING) return false;
    this.is = this.is === "moves" ? "still" : "gone"; this.#slow = -1;
    return true;
  }
}
