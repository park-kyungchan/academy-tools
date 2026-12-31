/** What a call needs that only one can have at a time. His order holds within each of them, so that paper need not wait for the LMS. */
import { describeOp, type OpId } from "../contract/ops/table.ts";

export type Resource = "lms" | "printer" | "pc" | "drive";
export const resourceOf = (op: OpId): Resource => (describeOp(op).program === "academy-gdrive-upload" ? "drive" : op.startsWith("print.") ? "printer" : op.startsWith("pdf.") ? "pc" : "lms");

/** Who goes first: what he pressed for, then the reading he looks at, then what nobody waits for (R57). */
export const RANK = { his: 0, awaited: 1, behind: 2 } as const;
export type Rank = (typeof RANK)[keyof typeof RANK];

/** One after the other for each resource: the lowest rank first, and within a rank in the order of asking. What runs is never broken off. */
export class Turns {
  readonly #waiting = new Map<Resource, { rank: Rank; go: () => Promise<void> }[]>();
  readonly #running = new Set<Resource>();
  take<T>(r: Resource, what: () => Promise<T>, rank: Rank = RANK.his): Promise<T> {
    const { promise, resolve, reject } = Promise.withResolvers<T>(), line = this.#waiting.get(r) ?? [];
    this.#waiting.set(r, line);
    line.push({ rank, go: async () => { try { resolve(await what()); } catch (e) { reject(e as Error); } } });
    void this.#next(r);
    return promise;
  }
  async #next(r: Resource): Promise<void> {
    const line = this.#waiting.get(r)!;
    if (this.#running.has(r)) return;
    this.#running.add(r);
    // Whoever asks in the same moment is in the line before the first is chosen.
    await null;
    while (line.length) { const first = line.reduce((a, b) => (b.rank < a.rank ? b : a)); line.splice(line.indexOf(first), 1); await first.go(); }
    this.#running.delete(r);
  }
}
