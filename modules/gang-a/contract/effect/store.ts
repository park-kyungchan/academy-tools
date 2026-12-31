/** Between the machine (states.ts) and its object in the store. The runner and the service both come here. */
import { bytesIn } from "../bounds.ts";
import { canonical } from "../canonical.ts";
import { storeRef, type StoreRef } from "../keys.ts";
import { effectActions } from "../schema/actions.ts";
import type { Batch, StoredObject } from "../store/memory.ts";
import type { EffectKind } from "../vocabulary.ts";
import { EFFECT_RULES, numberMissing } from "./rules.ts";
import { fallsBack, follows, traceFits } from "./trace.ts";
import { step, type Actor, type Effect, type EffectEvent, type EffectRule, type StepRefusal } from "./states.ts";

export interface StoreAction { action_type: string; parameters: Record<string, unknown> }
type Props = Readonly<Record<string, unknown>>;

const ms = (v: unknown): number | null => (typeof v === "string" && v !== "" ? Date.parse(v) : null);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

export function effectFromStore(key: string, p: Props): Effect {
  const uses = (p["uses"] ?? []) as { type: string; key: string; revision: string }[], paper = text((p["paper"] as StoreRef | undefined)?.native_key);
  const papers = ((p["papers"] ?? []) as StoreRef[]).map((x) => x.native_key);
  return {
    id: key, kind: text(p["kind"]), job: text(p["job"]), subject: text(p["subject"]), thing: text(p["thing"]), day: text(p["day"]), recipient: text(p["recipient"]),
    digest: text(p["digest"]), base: text(p["base"]), revisions: Object.fromEntries(uses.map((u) => [`${u.type}:${u.key}`, u.revision])),
    state: p["state"] as Effect["state"], yesAt: ms(p["yes_at"]) ?? 0, turnAt: ms(p["turn_at"]), held: p["held"] === true,
    notThereAt: ms(p["not_there_at"]), askHim: p["ask_him"] === true, askWhy: text(p["ask_why"]),
    // Back in the queue after `not_begun` the time of the call still stands there, but no call went out.
    calls: p["sending_at"] && p["state"] !== "queued" && p["state"] !== "waiting" ? 1 : 0, planDir: text(p["plan_dir"]), paper, sheetsTotal: Number(p["sheets_total"] ?? 0), sheetsOut: p["sheets_out"] === undefined ? null : Number(p["sheets_out"]),
    reason: text(p["reason"]), replacedBy: text(p["replaced_by"]), there: text(p["there"]),
    // A print from before a print could hold several names its one paper alone.
    papers: papers.length || !paper || !EFFECT_RULES[p["kind"] as EffectKind]?.sheets ? papers : [paper],
  };
}

/**
 * What an effect was made from, as it stands now: the `revisions` of the runner's fresh plan. A decision never
 * changes, so for it only a correction counts (`sql_changed_uses` says the same inside the store).
 */
export function revisionsNow(e: Effect, revisionOf: (type: string, key: string) => string | null, corrected: (decision: string) => boolean): Record<string, string> {
  return Object.fromEntries(Object.keys(e.revisions).map((id) => {
    const type = id.slice(0, id.indexOf(":")), key = id.slice(id.indexOf(":") + 1);
    return [id, type === "lesson_decision" ? (corrected(key) ? "corrected" : "") : revisionOf(type, key) ?? "gone"];
  }));
}

export type Moved =
  /** `action` keeps the decision and `also` what follows from it (a paper has its number, sheets are out); both go in one batch. */
  | { ok: true; effect: Effect; action: StoreAction | null; also: StoreAction[] }
  /** `number_missing`: he says that it is on the LMS, but not under which number (R35). */
  | { ok: false; code: StepRefusal | "number_missing" };

const THERE_BYTES = 8000, MARK = " [...]";
/** The text of the other side as the store takes it: cut between two letters, with a mark, so that he sees that it goes on. */
export function cutThere(s: string): string {
  if (bytesIn(s) <= THERE_BYTES) return s;
  let n = 0, out = "";
  for (const c of s) { n += bytesIn(c); if (n > THERE_BYTES - MARK.length) break; out += c; }
  return out + MARK;
}

/**
 * One event: the machine decides, and the actions that keep its decision come back. The store checks the
 * state once more in its own transaction, so two runners cannot both begin. `action` is null when the event
 * changes nothing that is kept (a second `turn`).
 */
export function move(e: Effect, event: EffectEvent, by: Actor, rule: EffectRule, now: number, find: (type: string, key: string) => StoredObject | null): Moved {
  if ((event.name === "confirm" || event.name === "there_already") && !traceFits(e.kind, event.trace)) return { ok: false, code: "trace_wrong" };
  const s = step(e, event, by, rule, now);
  if (!s.ok) return s;
  // A replaced one gives its place to a new approval of the same text, which says itself how that text stands.
  const ended = s.effect.state === "refused" || s.effect.state === "cancelled" ? fallsBack(e, find, storeRef) : [];
  const act = (action_type: string, parameters: Record<string, unknown> = {}, then: StoreAction[] = []): Moved => {
    const also = [...then, ...ended];
    if (!Object.hasOwn(effectActions, action_type)) throw new Error(`no effect action ${action_type}`);
    return { ok: true, effect: s.effect, action: { action_type, parameters: { effect: storeRef("effect", e.id), ...parameters } }, also };
  };
  const his = event.name === "his_word" ? event.number ?? "" : "";
  // Without its number a paper can be neither printed nor assigned; where the LMS may show none, he says so.
  if (event.name === "his_word" && numberMissing(e.kind as EffectKind, event.happened, his, event.no_number)) return { ok: false, code: "number_missing" };
  const time = new Date(now).toISOString().replace(/\.\d+Z$/, "Z");
  const after = (trace: Record<string, unknown> | null): StoreAction[] => follows(e, trace, s.effect.sheetsOut, time, find, storeRef, his);
  switch (event.name) {
    case "turn": return e.turnAt === null ? act("take_turn") : { ok: true, effect: s.effect, action: null, also: [] };
    case "still_yes": return act("still_yes");
    case "replace": return act("replace_effect", { by: event.by });
    case "cancel": return act("cancel_effect");
    case "no_row": return act("wait_for_row");
    case "row_empty": return act("row_is_there");
    case "refuse": return act("refuse_effect", { reason: event.code, ...(event.there === undefined ? {} : { there: cutThere(event.there) }) });
    case "begin": return act("begin_effect", { digest: event.plan.digest, base: event.plan.base, plan_dir: event.dir });
    case "not_begun": return act("call_back", { reason: event.code });
    case "there_already": return act("found_there", { readback: canonical(event.trace) }, after(event.trace));
    case "confirm": return act("confirm_effect", { readback: canonical(event.trace), ...(rule.sheets ? { sheets_out: e.sheetsTotal } : {}) }, after(event.trace));
    case "unclear": return act("doubt_effect", { reason: event.code });
    case "not_there": return s.effect.state === "refused" ? act("give_back", { ledger: event.ledger, reason: s.effect.reason }) : act("note_not_there");
    case "cannot_tell": return act("ask_him", { why: event.why });
    case "his_word": return act("take_his_word", { result: s.effect.state }, event.happened ? after(null) : []);
    case "sheets_counted": return act("count_sheets", { sheets_out: event.sheets, result: s.effect.state, printer_stopped: event.printer_stopped }, event.sheets > 0 ? after(null) : []);
    case "restore": return act(s.effect.state === "uncertain" ? "doubt_restored" : "hold_effect");
    case "checked_absent": return act("refuse_effect", { reason: s.effect.reason });
  }
}

/** The decision and what follows from it as one batch, all or nothing. null when nothing is kept. The id is that of the event: a retry changes nothing. */
export const batchOf = (m: Extract<Moved, { ok: true }>, request_id: string): Batch | null =>
  (m.action ? { request_id, actions: [m.action, ...m.also].map((a, i) => ({ ...a, request_id: String(i + 1) })) } : null);
