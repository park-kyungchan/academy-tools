/**
 * Runs the invented class and its day against any store that answers like `ont`. The test gives the memory
 * store, `schema/try/rules.ts` the real engine on a scratch directory.
 */
import { approvalDigest, canonical } from "../effect/approval.ts";
import { batchOf, effectFromStore, move, revisionsNow } from "../effect/store.ts";
import { contentNow } from "../store/content.ts";
import type { Drawn, PressContext } from "../messages/context.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import type { Batch, BatchAnswer, StoredObject } from "../store/memory.ts";
import { press as pressSchema, type Press } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import type { Effect } from "../effect/states.ts";
import type { EffectKind, JobKindId } from "../vocabulary.ts";
import { SEED, SEED_TIME, TEACHER } from "./class.ts";
import { DAY, timeAt, type DayStep } from "./day.ts";

/** What the day needs of a store. `now` is a wish: the real engine has a clock of its own. */
export interface PlayStore {
  batch(b: Batch, now: string): BatchAnswer;
  get(type: string, key: string): StoredObject | null;
  /** The same as it stood at an earlier revision. */
  was(type: string, key: string, revision: string): StoredObject | null;
  /** A function by its name, as `ont fn`. */
  fn(name: string, args: Record<string, unknown>): unknown;
  /** Has this decision been corrected? */
  corrected(decision: string): boolean;
}

export function seed(s: PlayStore): void {
  for (const b of SEED) {
    const r = s.batch({ request_id: b.name, actions: b.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
    if (!r.ok) throw new Error(`${b.name}, action ${r.item + 1} ${b.actions[r.item]?.action_type}: ${r.code} ${r.failed.join(" ")}`);
  }
}

/** What the service adds to a press from its own readings, where it has read nothing. Whoever has a store asks that one instead. */
export const NOTHING_READ: Pick<PressContext, "was" | "ask" | "shown" | "there" | "offered"> = { was: () => null, ask: () => [], shown: () => null, there: () => null, offered: () => null };
const split = (id: string): [string, string] => [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
/** The press as the page would send it: with the revisions it saw, those of what it writes over included, and the digest it was shown. */
export function complete(step: Extract<DayStep, { by: "teacher" }>, revisionOf: (id: string) => string): Press {
  const saw = Object.fromEntries([...step.sees, ...writesOver(step.press as Press, TEACHER)].map((id) => [id, revisionOf(id)]));
  const p = { ...step.press, at: timeAt(step.min), saw } as Record<string, unknown>;
  if (p["do"] === "approve_text" || p["do"] === "request_effect") p["pages_shown"] ??= 1;
  if (p["do"] === "approve_text") p["digest"] = approvalDigest({ ...(p as unknown as Parameters<typeof approvalDigest>[0]), thing: "" });
  if (p["do"] === "request_effect") p["digest"] = approvalDigest(p as unknown as Parameters<typeof approvalDigest>[0]);
  return pressSchema.parse(p);
}

/** The job that carries out a kind of effect; on the invented day each kind has one. */
export const jobWith = (kind: EffectKind): JobKindId => (kind === "exam_assign" ? "exam_paper" : kind === "drive" ? "book_report" : kind);
/** The draft behind a press of the day: just what he presses, unless the step says what else there is to it. */
export function draftOf(step: Extract<DayStep, { by: "teacher" }>, p: Press): Drawn | null {
  if (step.draft === null) return null;
  return { digest: "digest" in p ? p.digest : "", stops: [], decisions: p.do === "approve_text" ? p.decisions : [], sittings: p.do === "approve_text" ? p.sittings : [], job: p.do === "approve_text" || p.do === "request_effect" ? jobWith(p.kind) : "homework_check", pages: 1, ...step.draft };
}

/** What the machine and the store must say alike after an event. Times are left out: the real engine has a clock of its own. */
const KEPT = ["state", "held", "askHim", "askWhy", "reason", "sheetsOut", "replacedBy"] as const;
export const apart = (machine: Effect, stored: Effect): string[] => KEPT.filter((k) => machine[k] !== stored[k]).map((k) => `${k}: machine ${JSON.stringify(machine[k])}, store ${JSON.stringify(stored[k])}`);

export interface Played { step: number; why: string; got: string; wrong: string[] }

/** Plays every step; `wrong` holds what is not as the day says. `before` sees each press with what the service knows, before it is made. */
export function play(s: PlayStore, steps: readonly DayStep[] = DAY, before: (p: Press, c: PressContext) => void = () => {}): Played[] {
  const morning = new Map<string, string>();
  for (const st of steps) if (st.by === "teacher") for (const id of st.sees) if (!morning.has(id)) morning.set(id, s.get(...split(id))?.revision ?? "");
  /** The same tap sends the same bytes again, whatever has changed since. */
  const sent = new Map<string, Press>();
  /** By `<tap> <id>`: how it stood when that press was kept, for the pages that slept since then. */
  const after = new Map<string, string>();
  return steps.map((st, i) => {
    const now = timeAt(st.min), wrong: string[] = [];
    const id = `day-${String(i + 1).padStart(3, "0")}-${st.by}`;
    let got = "";
    if (st.by === "teacher") {
      const p = sent.get(st.press.tap) ?? complete(st, (x) => (typeof st.old === "string" ? after.get(`${st.old} ${x}`) : st.old ? morning.get(x) : s.get(...split(x))?.revision) ?? "");
      sent.set(p.tap, p);
      const c: PressContext = { teacher: TEACHER, now, find: (t, k) => s.get(t, k), ...NOTHING_READ, was: (t, k, r) => s.was(t, k, r), ask: (fn, args) => s.fn(fn, args), there: () => st.there ?? null, ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: (x) => draftOf(st, x) };
      before(p, c);
      const made = fromPress(p, c);
      const a = answerTo(p.tap, made.ok ? s.batch(made.batch, now) : made, i);
      for (const x of steps) if (x.by === "teacher" && x.old === p.tap) for (const id of x.sees) after.set(`${p.tap} ${id}`, s.get(...split(id))?.revision ?? "");
      got = a.is + ("code" in a ? ` ${a.code}` : "") + (a.is === "kept" && a.again ? " again" : "");
      if (a.is !== st.gives.is || ("code" in a && a.code !== st.gives.code)) wrong.push(`answer is ${got}`);
      if (st.gives.again !== undefined && !(a.is === "kept" && a.again === st.gives.again)) wrong.push(`again is not ${st.gives.again}`);
    } else if ("keeps" in st) {
      const a = s.batch({ request_id: id, actions: [{ ...st.keeps, request_id: "1" }] }, now);
      got = a.ok ? "kept" : `refused ${a.failed[0] ?? a.code}`;
      if (!a.ok) wrong.push(got);
    } else {
      const o = s.get("effect", st.effect);
      if (!o) return { step: i + 1, why: st.why, got: "no effect", wrong: ["effect missing"] };
      const e = effectFromStore(st.effect, o.props);
      const event = st.event.name === "begin"
        ? { ...st.event, plan: { digest: approvalDigest({ ...e, content: contentNow({ ...e, content: JSON.parse(String(o.props["content"])) as unknown }, (t, k) => s.get(t, k)) }), base: e.base, ...st.plan, revisions: revisionsNow(e, (t, k) => s.get(t, k)?.revision ?? null, (d) => s.corrected(d)) } }
        : st.event;
      const m = move(e, event, st.by, EFFECT_RULES[e.kind as keyof typeof EFFECT_RULES], Date.parse(now), (t, k) => s.get(t, k));
      got = m.ok ? `${e.state} -> ${m.effect.state}` : `refused ${m.code}`;
      if ((m.ok ? undefined : m.code) !== st.refused) wrong.push(`machine: ${got}`);
      if (m.ok && m.action) {
        const a = s.batch(batchOf(m, id)!, now);
        if (a.ok ? st.kept !== undefined : !a.failed.includes(st.kept ?? "")) wrong.push(`store: ${a.ok ? "kept" : a.failed.join(" ") || a.code}`);
        const after = s.get("effect", st.effect);
        if (!a.ok) got = `refused ${a.failed.join(" ")}`;
        if (a.ok && after) wrong.push(...apart(m.effect, effectFromStore(st.effect, after.props)));
      }
    }
    for (const [ref, props] of Object.entries(st.then ?? {})) {
      const o = s.get(...split(ref));
      for (const [k, v] of Object.entries(props)) if (o?.props[k] === undefined || canonical(o.props[k]) !== canonical(v)) wrong.push(`${ref}.${k} is ${JSON.stringify(o?.props[k])}, not ${JSON.stringify(v)}`);
    }
    return { step: i + 1, why: st.why, got, wrong };
  });
}
