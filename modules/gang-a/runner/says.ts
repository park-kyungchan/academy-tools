/** The file in which the service reads how the LMS is and how far a long job has come (service.md, `runner_says`). What happens to an effect stands in the store alone. */
import { renameSync, writeFileSync } from "node:fs";
import type { Outcome } from "../contract/ops/table.ts";

export interface Progress { job: string; word: string; n: number; of: number }
type Lms = "here" | "busy" | "away";

export class Says {
  #lms: Lms = "here"; #told = "";
  readonly #work = new Map<string, Progress>(); #waits: Progress[] = [];
  constructor(readonly path?: string) { this.#write(); }
  /** What an answer of the LMS says about the LMS itself. */
  heard(o: Outcome): void {
    this.#lms = o.is === "busy" ? "busy" : (o.is === "refused" && o.away) || (o.is === "uncertain" && o.code === "killed_or_timed_out") ? "away" : "here";
    this.#write();
  }
  /** A long job on its way; null when it has ended. */
  works(job: string, p: Omit<Progress, "job"> | null): void { if (p) this.#work.set(job, { job, ...p }); else this.#work.delete(job); this.#write(); }
  /** What waits although its turn has come, with the word for the reason. */
  waits(all: { job: string; word: string }[]): void { this.#waits = all.map((w) => ({ ...w, n: 0, of: 1 })); this.#write(); }
  /** Nobody is here any more, so nothing reaches the LMS. */
  leaves(): void { this.#lms = "away"; this.#work.clear(); this.#waits = []; this.#write(); }
  get lms(): Lms { return this.#lms; }

  #write(): void {
    const text = JSON.stringify({ lms: this.#lms, progress: [...this.#work.values(), ...this.#waits].slice(0, 20) });
    if (this.path === undefined || text === this.#told) return;
    writeFileSync(`${this.path}.next`, text, { mode: 0o600 });
    renameSync(`${this.path}.next`, this.path);
    this.#told = text;
  }
}
