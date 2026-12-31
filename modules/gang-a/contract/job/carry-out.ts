/**
 * The one way an effect is carried out, whatever its kind: prepare, compare, write `sending`, call, judge, look.
 * It decides nothing and keeps nothing: every step is told, and only a `true` lets it go on. The runner tells
 * the store (`eventOf`, then `move` of effect/store.ts), the tests a list. Queue, sixty seconds and restart are the runner's.
 * No lock is held here: every command of edu-ops takes the lock of the account itself, and would wait for ours.
 */
import { baseDigest } from "../effect/approval.ts";
import { LEDGER_OF_SENDS } from "../effect/rules.ts";
import type { Effect, EffectEvent, FreshPlan, Trace } from "../effect/states.ts";
import { traceFits } from "../effect/trace.ts";
import { buildArgv, judge, type Ended, type OpId, type Outcome, type Program } from "../ops/table.ts";
import type { EffectKind } from "../vocabulary.ts";
import type { Call, JobEffect, Seen, Sending } from "./kind.ts";

export type Told =
  | { name: "no_row" }
  /** `base` is a digest already. The caller adds digest and revisions as they are now, keeps `dir` and writes `approve` into its journal; `false` when the machine says plan_differs. `there`: the other side as text, for the `refuse` that follows then. */
  | { name: "begin"; base: string; dir: string; approve: string; there: string }
  /** Somebody else held the account or the printer: the call never began. Back to the queue, and all of it anew. */
  | { name: "not_begun"; code: string }
  | { name: "there_already"; trace: Trace }
  | { name: "refuse"; code: string; there?: string }
  | { name: "confirm"; trace: Trace }
  | { name: "unclear"; code: string }
  | { name: "not_there"; ledger: boolean }
  | { name: "cannot_tell"; why: string }
  /** Nothing was learnt and nothing is changed: the same again a little later. */
  | { name: "busy"; code: string };
export type Tell = (t: Told) => Promise<boolean> | boolean;
export type Run = (program: Program, argv: readonly string[], timeoutS: number) => Promise<Ended>;

export interface Tools {
  run: Run; tell: Tell; unlocked: ReadonlySet<EffectKind>;
  writeFile: (path: string, text: string) => void;
  readFile: (path: string) => string;
  /** Puts the file with this digest at `path`, and says no when there is none or when it is another one now. */
  place: (sha256: string, path: string) => boolean;
}

/** One call and what it means; used for the reads of a draft as well (gather.ts). */
export async function call(c: Call, t: Pick<Tools, "run" | "unlocked" | "readFile">): Promise<Outcome> {
  const b = buildArgv(c.op, c.input, t.unlocked);
  // Not a word went out: an argument that the table refuses is a refusal, never an uncertainty.
  if (!b.ok) return { is: "refused", code: b.code };
  const o = judge(c.op as OpId, await t.run(b.program, b.argv, b.timeoutS));
  if (o.is !== "ok" || c.gives !== "text") return o;
  try { return { is: "ok", data: { ...(o.data as Record<string, unknown>), text: t.readFile(String(c.input["out"])) } }; } catch { return { is: "refused", code: "read_failed", away: true }; }
}

export async function carryOut<C>(x: JobEffect<C>, e: Sending<C>, t: Tools): Promise<void> {
  // Taken in by name only: the LMS cannot be asked about him yet, so there is no row either (R13).
  if (x.rule.waitsForRow && e.lms === "") { await t.tell({ name: "no_row" }); return; }
  const off = x.host?.(e);
  if (off) { await t.tell({ name: "refuse", code: off }); return; }
  for (const f of x.places?.(e) ?? []) if (!t.place(f.sha256, `${e.dir}/${f.name}`)) { await t.tell({ name: "refuse", code: "file_missing" }); return; }
  for (const [name, text] of Object.entries(x.files?.(e) ?? {})) t.writeFile(`${e.dir}/${name}`, text);
  const answers: unknown[] = [];
  for (const p of x.prepare(e)) {
    const c = typeof p === "function" ? p(answers) : p;
    if (!c) { answers.push(null); continue; }
    const o = await call(c, t);
    // A kind that waits for a row asks for the row first and lets `found` read the answer.
    if (o.is === "refused" && o.code === "no_record_on_date" && x.rule.waitsForRow) { await t.tell({ name: "no_row" }); return; }
    if (o.is === "busy") { await t.tell({ name: "busy", code: o.code }); return; }
    // An earlier print that nobody has counted: which one and how many sheets it had stands in `there`, for him to read and for `came_out` (R39).
    const earlier = o.is === "refused" ? o.earlier : undefined;
    if (o.is !== "ok") { await t.tell({ name: "refuse", code: o.code, ...(earlier ? { there: earlier.map((x) => `${x.print}: ${x.sheets}`).join("\n") } : {}) }); return; }
    answers.push(o.data);
  }
  const f = x.found(answers, e);
  if (f.is === "no_row") { await t.tell({ name: "no_row" }); return; }
  if (f.is === "stop") { await t.tell({ name: "refuse", code: f.code, ...(f.there === undefined ? {} : { there: f.there }) }); return; }
  if (f.is === "there") { await t.tell({ name: "there_already", trace: f.trace }); return; }
  if (!(await t.tell({ name: "begin", base: baseDigest(f.base), dir: e.dir, approve: f.approve, there: f.base }))) return;
  const done = await call(x.act(e, f.approve), t);
  if (done.is === "ok") {
    const trace = x.gave(done.data, e);
    // Done, says the answer, but the number is not in it: a look finds it, a second press would make a second one.
    await t.tell(trace && traceFits(x.kind, trace) ? { name: "confirm", trace } : { name: "unclear", code: "trace_wrong" });
    return;
  }
  if (done.is === "uncertain") { await t.tell({ name: "unclear", code: done.code }); return; }
  await t.tell({ name: done.is === "busy" ? "not_begun" : "refuse", code: done.code });
}

/** A plan that is gone means: look without it. The runner gives the directory it stored and need not know which file is in it. */
function withPlan<C>(e: Sending<C>, t: Tools): Sending<C> {
  try { if (e.plan) t.readFile(`${e.plan}/plan.json`); return e; } catch { return { ...e, plan: "" }; }
}

async function look<C>(x: JobEffect<C>, e: Sending<C>, t: Tools): Promise<Outcome[] | { code: string }> {
  const seen: Outcome[] = [];
  for (const c of x.look(e)) {
    const o = await call(c, t);
    if (o.is === "busy" || (o.is === "refused" && o.away)) return { code: o.code };
    seen.push(o);
  }
  return seen;
}

/** Sheets may still come for a while after the call ended; a reading before that says nothing (R51). */
export const PRINTER_RESTS_MS = 60_000;
export interface Looking {
  /** Ten minutes of looking have told nothing, so now he is asked. */
  last: boolean;
  /** How long ago the call ended, or the runner found that nobody waits for it any more. */
  sinceCallMs: number;
  /** Held after a restore, and the journal proves that no call of it ever went out (`neverBegan`). It decides where the look cannot tell. */
  neverBegan: boolean;
}
/**
 * One reading of an uncertain effect, or of one that is held after a restore. The second comes at least a minute later;
 * the machine counts.
 */
export async function lookAgain<C>(x: JobEffect<C>, e: Sending<C>, t: Tools, how: Looking): Promise<void> {
  const absent: Told = { name: "not_there", ledger: false };
  // No reading finds a sheet, so for a print the journal is asked first and not after ten minutes of an empty tray.
  if (x.rule.sheets && how.neverBegan) { await t.tell(absent); return; }
  if (x.rule.sheets && how.sinceCallMs < PRINTER_RESTS_MS && !how.last) { await t.tell({ name: "busy", code: "still_printing" }); return; }
  e = withPlan(e, t);
  const cannot = (why: string): Told => (how.neverBegan ? absent : { name: "cannot_tell", why });
  const later = (code: string): Told => (how.last ? cannot(x.rule.sheets ? "printer_may_still_print" : "look_failed") : { name: "busy", code });
  const seen = await look(x, e, t);
  if (!Array.isArray(seen)) { await t.tell(later(x.rule.sheets ? "printer_not_reachable" : seen.code)); return; }
  const s: Seen = seen.length ? x.looked(seen, e) : { is: "cannot_tell", why: x.rule.sheets ? "printer_may_still_print" : "not_known_there" };
  if (s.is === "again") await t.tell(later(s.code));
  else if (s.is === "as_before") await t.tell(baseDigest(s.base) === e.base ? absent : cannot("not_known_there"));
  // A printer that says "done" does not say how many sheets lie there; only his count does.
  else if (s.is === "there" && x.rule.sheets) await t.tell(cannot("how_many_sheets"));
  else if (s.is === "there") await t.tell(traceFits(x.kind, s.trace) ? { name: "confirm", trace: s.trace } : { name: "cannot_tell", why: "trace_wrong" });
  // Only the ledger of sends may say "not there" of a send; whoever read it elsewhere has read nothing (R14).
  else if (s.is === "not_there") await t.tell(s.ledger ? { name: "not_there", ledger: true } : LEDGER_OF_SENDS.has(x.kind) ? cannot("not_known_there") : absent);
  else await t.tell(cannot(s.why));
}

/** One attempt as every `reconcile` over the ledger of sends lists it. */
export interface Attempt { attemptId: string; state: string; reason?: string | undefined; serverKey?: string | null | undefined; planSha256?: string | null | undefined }
/** The ledger could not decide yet and takes no word of his either: a send of a moment ago, a list of messages that was not read to its end. A later look may. */
const LATER: readonly string[] = ["not_found_yet", "alimtalk_list_cut"];
/**
 * What the ledger of sends says of our call (R14), the same for every kind that has one. Ours is the attempt whose plan is the digest
 * that edu-ops got as approval. `trace` makes the trace of a confirmed one; `sameContent`: the ledger lists only attempts of the very
 * content he approved (a paper, a pool), so one of another plan is this very thing, unless an attempt of it is still open.
 */
export function ledgerSays(attempts: readonly Attempt[], approve: string, trace: (serverKey: string) => Trace, sameContent = false): Seen {
  const ours = attempts.filter((a) => approve !== "" && a.planSha256 === approve), closed = ours.find((a) => a.state === "confirmed" && a.serverKey);
  if (closed) return { is: "there", trace: trace(closed.serverKey!) };
  const open = (sameContent ? attempts : ours).find((a) => a.state === "uncertain");
  const same = sameContent && !open ? attempts.find((a) => a.state === "confirmed" && a.serverKey) : undefined;
  if (same) return { is: "there", trace: trace(same.serverKey!) };
  if (open) return LATER.includes(open.reason ?? "") ? { is: "again", code: open.reason! } : { is: "cannot_tell", why: "not_known_there" };
  const said = ours.at(-1)?.state;
  return said === "not_found" || said === "not_sent" ? { is: "not_there", ledger: true } : { is: "cannot_tell", why: "not_known_there" };
}

/**
 * After `his_word`: tells the ledger of edu-ops, which else refuses the next save of the same thing. True when nothing is
 * left to tell; false also while the ledger cannot hear it. It may be repeated without harm: what is told already is no longer open in the new look.
 */
export async function tellLedger<C>(x: JobEffect<C>, e: Sending<C>, happened: boolean, t: Tools): Promise<boolean> {
  if (!x.tell) return true;
  e = withPlan(e, t);
  const seen = await look(x, e, t);
  if (!Array.isArray(seen)) return false;
  const words = x.tell(seen, happened, e);
  if (words === null) return false;
  for (const c of words) if ((await call(c, t)).is !== "ok") return false;
  return true;
}

/** What was told as an event of the machine; null when nothing changes. `now` is what the runner read of the store at this moment. */
export function eventOf(t: Told, e: Effect, now: Omit<FreshPlan, "base">): EffectEvent | null {
  switch (t.name) {
    case "busy": return null;
    case "begin": return { name: "begin", plan: { ...now, base: t.base }, dir: t.dir };
    // Asked already, and by nothing new. Once the printer has ended, a later silence of it does not bring the harder question back.
    case "cannot_tell": return e.askHim && (e.askWhy === t.why || (e.askWhy === "how_many_sheets" && t.why === "printer_may_still_print")) ? null : t;
    // Held after a restore, one look is enough: whatever went out before the dump has had its time.
    case "not_there": return e.held ? { name: "checked_absent" } : t;
    default: return t;
  }
}
