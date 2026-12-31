/**
 * When each job began and ended, how often he pressed and what he corrected: enough to count again what
 * tools/baseline.py counted in the terminal. Codes, numbers and times only. A pupil is not named, not even by key:
 * a job is known by a digest over what, whom and which day.
 */
import { appendFile } from "node:fs/promises";
import { canonical, sha256 } from "../contract/effect/approval.ts";
import type { Effect } from "../contract/effect/states.ts";
import type { PressAnswer } from "../contract/messages/api.ts";
import type { Press } from "../contract/messages/press.ts";

interface Common { at: string; job: string; id: string }
export type WorkLine = Common & (
  /** He opened the job. */
  | { ev: "begin" }
  | { ev: "press"; device: Press["device"]; is: PressAnswer["is"]; code?: string; ms: number;
      /** Characters he wrote or let stand; never the characters themselves. */
      chars: number;
      /** Why this press exists although there was one before: it corrects a decision, or takes the place of a text. */
      fixes?: string }
  /** Something outside our store came to its end: read back, refused, taken back. */
  | { ev: "end"; state: string; code: string }
);

const TARGETS = ["subject", "student", "section_state", "attempt_item", "homework", "student_book", "paper", "sitting", "stuck_point", "effect", "standard", "key", "digest"] as const;
const DAYS = ["day", "on", "given_on", "week"] as const;
const WORDS = new Set(["text", "title", "concept", "reason", "purpose", "progress", "homework", "lesson_memo", "lessonMemo", "after"]);
type Bare = Readonly<Record<string, unknown>>;

export function jobIdOf(p: Bare, today: string): Pick<Common, "job" | "id"> {
  // A paper, a homework or a photo has a kind too, but there the press itself is the job.
  const job = String("recipient" in p ? p["kind"] : p["do"]), first = (names: readonly string[]): unknown => names.map((n) => p[n]).find((v) => typeof v === "string");
  return { job, id: sha256(canonical([job, first(TARGETS) ?? Object.keys(p["saw"] ?? {})[0] ?? "", first(DAYS) ?? today])).slice(0, 16) };
}
function chars(v: unknown, inWords = false): number {
  if (typeof v === "string") return inWords ? v.length : 0;
  if (Array.isArray(v)) return v.reduce<number>((n, x) => n + chars(x, inWords), 0);
  return typeof v === "object" && v !== null ? Object.entries(v).reduce((n, [k, x]) => n + (k === "seen" ? 0 : chars(x, WORDS.has(k))), 0) : 0;
}

export class WorkLog {
  #last: Promise<void> = Promise.resolve();
  /** Jobs that were opened and not pressed since: opening a view again and again is one beginning. */
  readonly #begun = new Set<string>();
  constructor(readonly path: string, readonly now: () => Date) {}

  begin(p: Bare): void {
    const j = jobIdOf(p, this.#at().slice(0, 10));
    if (this.#begun.has(j.id)) return;
    this.#begun.add(j.id);
    this.#write({ at: this.#at(), ...j, ev: "begin" });
  }
  press(p: Press, a: PressAnswer, ms: number): void {
    const j = jobIdOf(p, p.at.slice(0, 10)), fixes = ("decided" in p ? p.decided.correction : undefined) ?? ("replaces" in p && p.replaces !== undefined ? "replaces" : undefined);
    if (a.is === "kept") this.#begun.delete(j.id);
    this.#write({ at: this.#at(), ...j, ev: "press", device: p.device, is: a.is, ...("code" in a ? { code: a.code } : {}), ms: Math.round(ms), chars: chars({ ...p, homework: undefined }), ...(fixes ? { fixes } : {}) });
  }
  end(e: Effect): void { this.#write({ at: this.#at(), ...jobIdOf({ kind: e.kind, recipient: e.recipient, subject: e.subject, day: e.day }, e.day), ev: "end", state: e.state, code: e.reason }); }
  flush(): Promise<void> { return this.#last; }

  #at(): string { return `${this.now().toISOString().slice(0, 19)}Z`; }
  /** A log that cannot be written must not stop a lesson. */
  #write(l: WorkLine): void { this.#last = this.#last.then(() => appendFile(this.path, `${JSON.stringify(l)}\n`, { mode: 0o600 })).catch((e: unknown) => console.error(`work log: ${String(e)}`)); }
}
