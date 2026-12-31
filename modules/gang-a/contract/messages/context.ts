/**
 * What the service gives to `fromPress` beside the press itself. Pure forms: whoever derives a draft (job/drawn.ts), makes the batch
 * (store/from-press.ts) or plays a day meets here and nowhere else.
 */
import type { EffectRule } from "../effect/states.ts";
import type { SeenRow } from "../rules/kept.ts";
import type { Replayable } from "../rules/learn.ts";
import type { StoredObject } from "../store/memory.ts";
import type { JobKindId } from "../vocabulary.ts";
import type { Press } from "./press.ts";

/** What of a draft decides about a press: its digest, why the button is off, and what its text rests on. */
export interface Drawn {
  digest: string; stops: readonly string[];
  /** The decisions that the text tells, and the tests behind it (R48). */
  decisions: readonly string[]; sittings: readonly string[];
  /** The job whose view stands behind the digest: the effect gets its name from here, never from the page (R10). */
  job: JobKindId;
  /** How many pages the view had at the size he was shown (R49). */
  pages: number;
}

/** An item as an answer of the cache or the LMS showed it: what `record_item_type` and `record_item` need (R63). */
export interface ShownItem {
  item: string; label: string; written: boolean;
  unit?: string; type?: { key: string; label: string; unit?: string }; difficulty?: number; outer_key?: string; /** obj, sbj or des; absent where nobody said. */ form?: string;
}
/** A text as it stands on the LMS now, for `keep_there`: `fields` are the parameters of the action that keeps it. */
export interface ThereNow { digest: string; fields: Readonly<Record<string, unknown>> }

export interface PressContext {
  /** Key of the teacher the tailnet login stands for. */
  teacher: string;
  /** The time of the service, to the second, in UTC. */
  now: string;
  find: (type: string, key: string) => StoredObject | null;
  /** An object as it stood at an earlier revision, or null when the store does not say: whether a text that moved says another thing (R23). */
  was: (type: string, key: string, revision: string) => StoredObject | null;
  /**
   * A function of the store by its name, as `ont fn`: rows, or the one number of a counting function. The answers of a sitting
   * (`sql_answers_of_sitting`), the papers printed together and the pupils behind a name come by this way. Like `find` it is asked by
   * name while the batch is made; what the service does not have yet it reads, and makes the batch again.
   */
  ask: (fn: string, args: Readonly<Record<string, unknown>>) => unknown;
  ruleOf: (kind: string) => EffectRule;
  /**
   * The draft of this very press, derived anew (job/drawn.ts) from the facts behind the view he was shown; null when there is none.
   * The service keeps job, input, edits and facts of each view by its digest.
   */
  draft: (p: Press) => Drawn | null;
  /** An item that the service itself showed him, or null: then it stays `items_unknown`. */
  shown: (item: string) => ShownItem | null;
  /** What the service read of this row or week on the LMS, or null when it read nothing. */
  there: (what: string, object: string) => ThereNow | null;
  /** What the service kept today for a rule proposal: canonical JSON of the input it used, or null. */
  offered?: (object: string, rule: string, value: Readonly<Record<string, unknown>>) => { basis: string } | null;
  /** Service-supplied `rule.silent` rows for stopped rules (Q9); never from the page. */
  silent?: readonly SeenRow[];
  /** Service-supplied `text.struck` / `text.added` / `text.as_drafted` / `text.cut` rows for `approve_text` (Q8). */
  textDiff?: readonly SeenRow[];
  /** Optional override for replayable rule lookup when verifying `adopt_standard.settles` (Q13). */
  replayable?: (rule: string) => Replayable<any> | undefined;
}
