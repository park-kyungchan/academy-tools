/**
 * What every kind of work has in common. A job is one object of this form in a file of its own below `kinds/`;
 * jobs never import each other, and nothing here names one (tests/jobs.test.ts holds both). A job does nothing by itself:
 * it says what to read, derives a draft, and says which operations carry an effect out. The service reads and
 * shows, the runner calls, the store keeps.
 */
import { z } from "zod";
import { bytesIn } from "../bounds.ts";
import { canonical } from "../canonical.ts";
import type { EffectRule, EffectState, Trace } from "../effect/states.ts";
import type { World } from "../fake/edu-ops.ts";
import type { PlannedPress } from "../invented/day.ts";
import { BOUNDS, type View } from "../messages/api.ts";
import type { OpId, Outcome } from "../ops/table.ts";
import { notBuilt, type EffectKind, type JobKindId } from "../vocabulary.ts";

/** `gives: "text"`: the file named by `out` is read back and stands in the answer as `text`. */
export interface Call {
  op: OpId; input: Record<string, unknown>; gives?: "text";
  /** No later call needs a file that this one wrote: its answer, once kept, serves for files of the same content. */
  once?: true;
}
/**
 * Where a fact comes from. `name` is its name in `facts`; an object that is not there is null. Reads are made in their
 * order; one that needs an earlier fact is a function of the facts so far, and null means: there is nothing to read.
 * An operation that answers but refuses gives `{ refused: <code> }` as the fact; one that is busy or away gives none.
 * A `store` or `object_of` read with `may_fail: true` records `READ_FAILED` instead of throwing when the store call fails.
 */
export const READ_FAILED = { failed: true } as const;
export const isReadFailed = (v: unknown): v is { failed: true } =>
  typeof v === "object" && v !== null && !Array.isArray(v) && (v as Record<string, unknown>)["failed"] === true && Object.keys(v).length === 1;

export type Read =
  | { name: string; from: "store"; fn: string; args: Record<string, unknown> | ((facts: Facts) => Record<string, unknown>); may_fail?: true }
  | { name: string; from: "object"; type: string; key: string }
  | { name: string; from: "object_of"; type: string; key: (facts: Facts) => string | null; may_fail?: true }
  /** `files` are written into the directory of the reads first; they may be made of what was read before, such as the notes of a record. */
  | { name: string; from: "op"; call: Call | ((facts: Facts) => Call | null); files?: Readonly<Record<string, string>> | ((facts: Facts) => Readonly<Record<string, string>>) }
  | { name: string; from: "evidence" };
export type Facts = Readonly<Record<string, unknown>>;

/** A decision behind a text. Told: the press names it. Not told: it is only a guess, and he said that the text does not tell it. */
export interface Behind { key: string; /** The kind of the decision and what he chose, as keys; empty when nobody read them. */ kind: string; choice: string; told: boolean }

/** What he sees before he presses, and exactly what his press will approve. */
export interface Draft<C> {
  subject: string; student?: string; thing: string; day: string; recipient: string;
  content: C;
  /** The other side as it was read, as text; "" when there is nothing yet. `baseDigest` makes the effect's `base`. */
  base: string;
  /** Why the button is off, as codes of the table of words. Empty: he may press. `fromPress` refuses with the first. */
  stops: string[];
  /** What a text rests on; empty for what is no text. `fromPress` refuses a press that does not name each told one. */
  decisions: readonly Behind[];
  /** The tests behind a text, by key (R48); empty for what is no text. Like the decisions, a press must name each. */
  sittings: readonly string[];
  /** What `view` shows beside the draft and his press does NOT approve: evidence, the last record, lines he may take. Never in the digest. */
  beside?: unknown;
}

/** The effect as the runner has it: from the store, with the content parsed and the settings of the host. */
export interface Sending<C> {
  subject: string; thing: string; day: string; recipient: string; content: C;
  /** Digest of the other side as he saw it, from the effect. */
  base: string;
  /** The LMS number of the pupil; "" where no pupil is meant. */
  lms: string;
  /** A new, empty directory for the files of this one attempt or look, readable for the worker of edu-ops. */
  dir: string;
  /** Where the files of the plan lie that went out (`plan_dir`): `dir` itself while it is carried out, "" when they are gone or never were. */
  plan: string;
  /** The digest edu-ops got as approval, by which its ledgers know the call; the runner has it from its journal. "" when unknown. */
  approve: string;
  /** Addresses and accounts by name, such as `printer:bench`. Never in the store, never in this repository. */
  settings: Readonly<Record<string, string>>;
  /** Is this test marked in our store (`sitting:<key>` is `graded`)? The live look before a report or message asks it (R48). */
  graded: (sitting: string) => boolean;
}
/** What the preparing calls found, directly before the effect. */
export type Found =
  /** `base` is text, as in the draft; `carryOut` makes the digest. `approve` is the digest that edu-ops wants to have back; "" where it has no gate. */
  | { is: "ready"; base: string; approve: string }
  | { is: "no_row" }
  /** An earlier press, never settled, had done it after all. */
  | { is: "there"; trace: Trace }
  /** `there`: the text on the other side, when he must see both (R49). */
  | { is: "stop"; code: string; there?: string };
/** What a look found. Whatever is not proven is `cannot_tell`: then he is asked. */
export type Seen =
  | { is: "there"; trace: Trace }
  /** `ledger`: a ledger of sends says it, so one look is enough (R14); without it a second look must say the same. */
  | { is: "not_there"; ledger?: true }
  | { is: "cannot_tell"; why: string }
  /** The other side as it is now, as text: `not_there` when it is what he saw before his press, else nobody can tell. */
  | { is: "as_before"; base: string }
  /** The ledger will know it a little later, or the printer still prints (`still_printing`) or does not answer (`printer_not_reachable`). */
  | { is: "again"; code: string };

export interface JobEffect<C> {
  kind: EffectKind;
  rule: EffectRule;
  content: z.ZodType<C>;
  /** What must hold on this host before the first call: the code of a refusal, or null. */
  host?: (e: Sending<C>) => string | null;
  /** Files of the service that must lie in `dir`, each with the digest he approved. The runner puts them there and compares. */
  places?: (e: Sending<C>) => readonly { name: string; sha256: string }[];
  /** Written into `dir` before the first call. */
  files?: (e: Sending<C>) => Readonly<Record<string, string>>;
  /** The calls that make the fresh plan, in order. They change nothing outside. One that needs an earlier answer is a function. */
  prepare: (e: Sending<C>) => readonly (Call | ((answers: readonly unknown[]) => Call | null))[];
  found: (answers: readonly unknown[], e: Sending<C>) => Found;
  act: (e: Sending<C>, approve: string) => Call;
  /** What is kept of a good answer (effect/trace.ts). Null: the number is missing, so it is not proven. */
  gave: (answer: unknown, e: Sending<C>) => Trace | null;
  /** The readings after an uncertain call or a restore. Empty: only he can tell. Never a call that writes. */
  look: (e: Sending<C>) => readonly Call[];
  looked: (seen: readonly Outcome[], e: Sending<C>) => Seen;
  /**
   * After his word: what the ledger of edu-ops must hear, or it refuses the next save. Made from the answers of a new look. Null: it holds
   * our attempt open and printed no digest, so it cannot hear him yet (R38).
   */
  tell?: (seen: readonly Outcome[], happened: boolean, e: Sending<C>) => readonly Call[] | null;
}

export const FIXTURE_NAMES = ["ok", "refused", "drift", "unverified"] as const;
export type OutcomeName = (typeof FIXTURE_NAMES)[number];
export interface Fixture<I, F, E> {
  input: I; facts: F; edits: E;
  /** Codes the draft must stop with. */
  stops: readonly string[];
  /** Which effect of the job is carried out, against the false edu-ops in the mode of the fixture's name. */
  effect?: EffectKind;
  world?: Partial<World>;
  /** Where the effect ends; for a job without one, what the answer to his press is. */
  ends: EffectState | "kept" | "question" | "not_kept" | "stopped";
}

export interface JobKind<I = unknown, F = unknown, E = unknown, C = unknown> {
  id: JobKindId;
  /** What the page gives: whom, which day, which paper. */
  input: z.ZodType<I>;
  /** `dir` is a new directory for this one draft. */
  reads: (i: I, dir: string, e: E) => readonly Read[];
  facts: z.ZodType<F>;
  /** What he can change on the draft. */
  edits: z.ZodType<E>;
  /** Pure: the same input, facts and edits give the same draft, on the page as in the service. */
  derive: (i: I, f: F, e: E) => Draft<C>;
  /** Facts shown beside the draft that never enter `digest`, `base`, `saw` or the press. */
  beside?: (d: Draft<C>, f: F) => Record<string, unknown> | undefined;
  /** Schema that validates what `beside` returns. */
  besideShape?: z.ZodType;
  effects: readonly JobEffect<never>[];
  /** Pages of at most ten blocks, four on the phone, and five presses in all. Everything he approves stands on them at both sizes (R49). */
  view: (d: Draft<C>, size: "pc" | "phone") => View;
  /**
   * Paths of the content that no view shows, such as `form.dayKey` or `files.*.sha256`: only 64 hex digits, a number of the LMS, a key of
   * the store or a fixed word of the contract, and what it names is shown by its name (R49). `conform` compares all other paths.
   */
  unseen?: readonly string[];
  /** The press of the main button, without tap id, time and the pages that were in sight, which the page adds. */
  press: (i: I, d: Draft<C>, f: F) => PressOf & { sees: readonly string[] };
  fixtures: Readonly<Record<OutcomeName, Fixture<I, F, E>>>;
}
export type PressOf = PlannedPress extends infer P ? (P extends unknown ? Omit<P, "tap" | "device" | "decided" | "pages_shown"> : never) : never;

/** Keeps the types of one job together while it is written, and forgets them for the list of all jobs. */
export function job<I, F, E, C>(j: Omit<JobKind<I, F, E, C>, "effects"> & { effects: readonly JobEffect<C>[] }): JobKind {
  return j as unknown as JobKind;
}
/**
 * Evaluates a kind's `beside(draft, facts)` and validates it with `besideShape` when given.
 * Over `BOUNDS.beside` bytes of canonical JSON, `beside` is omitted and `code` is `"beside_too_long"`.
 */
export function besideOf(j: JobKind, d: Draft<unknown>, facts: unknown, reading = false): { beside?: Record<string, unknown>; code?: "beside_too_long" } {
  if (!j.beside) return {};
  let raw: unknown;
  if (reading) {
    try { raw = j.beside(d as Draft<never>, facts); } catch { return {}; }
  } else {
    raw = j.beside(d as Draft<never>, facts);
  }
  if (raw === undefined || raw === null) return {};
  const parsed = j.besideShape ? j.besideShape.safeParse(raw) : { success: true as const, data: raw };
  if (!parsed.success || typeof parsed.data !== "object" || parsed.data === null || Array.isArray(parsed.data)) return {};
  const beside = parsed.data as Record<string, unknown>;
  if (bytesIn(canonical(beside)) > BOUNDS.beside) return { code: "beside_too_long" };
  return { beside };
}
/** For a job whose effects have contents of their own form. */
export const effect = <C>(e: JobEffect<C>): JobEffect<never> => e as unknown as JobEffect<never>;
/** A kind of work that has its name and nothing else yet: it takes no input, carries out nothing, and says so to whoever asks. */
export function unbuilt(id: JobKindId, rule: string): JobKind {
  const no = (): never => notBuilt(`${id}, ${rule}`);
  return { id, input: z.never(), facts: z.never(), edits: z.never(), effects: [], reads: no, derive: no, view: no, press: no, get fixtures(): never { return no(); } };
}
