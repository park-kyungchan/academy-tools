/**
 * What he was shown, kept so that the draft behind his press can be derived a second time when it arrives (`PressContext.draft`).
 * In memory only: it is full of texts about pupils. After a restart he opens the view again, and is told so (`draft_missing`).
 */
import { canonical, sha256 } from "../contract/effect/approval.ts";
import type { JobKind } from "../contract/job/kind.ts";
import type { Press } from "../contract/messages/press.ts";

/** `input`: as the page gave it. What the service adds to it is added anew at the press. `size`: a phone has more pages for the same blocks. */
export interface Shown { job: JobKind; input: Record<string, unknown>; facts: unknown; edits: unknown; size: "pc" | "phone" }
/** A lesson day opens some dozens of views, each a few KB. */
const KEEP = 500;

/** An approval is found by its digest; a press without one by all that the view put into it. */
export function nameOf(p: Readonly<Record<string, unknown>>): string {
  if (typeof p["digest"] === "string" && p["do"] !== "keep_photo") return p["digest"];
  const { tap: _t, at: _a, device: _d, saw: _s, decided: _g, ...bare } = p;
  return sha256(canonical(JSON.parse(JSON.stringify(bare))));
}

export class Views {
  readonly #shown = new Map<string, Shown>();
  keep(press: Readonly<Record<string, unknown>>, view: Shown): void {
    const name = `${nameOf(press)}|${view.size}`;
    this.#shown.delete(name);
    this.#shown.set(name, view);
    if (this.#shown.size > KEEP) this.#shown.delete(this.#shown.keys().next().value!);
  }
  /** The view of his device: a phone never borrows the PC's view or counts its pages (contract R49). */
  find(p: Press): Shown | null {
    const size: Shown["size"] = p.device === "phone" ? "phone" : "pc";
    return this.#shown.get(`${nameOf(p)}|${size}`) ?? null;
  }
}
