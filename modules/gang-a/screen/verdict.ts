/**
 * What the verdict buttons are for the plate in his hand, why one of them is off, and the press each one makes.
 * The rules are the store's (schema/actions.ts); here they only save him a refusal that is certain.
 */
import { newKey } from "../contract/keys.ts";
import type { Press } from "../contract/messages/press.ts";
import { isFinished, type ReasonCode, type Verdict } from "../contract/vocabulary.ts";
import { allItems, sittingOf, standsBy, type Held, type Item, type Own, type Pupil, type Section } from "./model.ts";

export type Mark = "right" | "wrong" | "blank";
export type Does = { is: "verdict"; verdict: Verdict } | { is: "mark"; mark: Mark };
export interface VerdictKey { word: string; does: Does; letter: string; off?: string }

const KEYS: readonly (readonly [Verdict, string])[] = [["done", "D"], ["done_no_working", "N"], ["checked_on_paper", "P"], ["assumed", "A"], ["waived", "W"], ["open", "O"]];
/** On a written answer nobody marked, the places of done, no working and open are the three marks. */
const MARKS: Readonly<Record<string, readonly [Mark, string]>> = { done: ["right", "R"], done_no_working: ["wrong", "X"], open: ["blank", "B"] };

/** Always the same six places, so the hand learns them. */
export function verdictKeys(held: Held | null): VerdictKey[] {
  return KEYS.map(([verdict, letter]) => {
    const mark = held?.is === "item" && held.state === "ungraded" ? MARKS[verdict] : undefined;
    if (mark) return { word: mark[0], does: { is: "mark", mark: mark[0] }, letter: mark[1] };
    const off = held ? whyOff(held, verdict) : undefined;
    return { word: verdict, does: { is: "verdict", verdict }, letter, ...(off ? { off } : {}) };
  });
}

/** What may be said to everything from before his time at once. That each item was solved again is a word for one item. */
export const FOR_ALL: readonly Verdict[] = ["waived", "checked_on_paper"];
export const keysForAll = (): VerdictKey[] => verdictKeys(null).map((k) => (k.does.is === "verdict" && FOR_ALL.includes(k.does.verdict) ? k : { ...k, off: "one_by_one" }));

export function whyOff(held: Held, verdict: Verdict): string | undefined {
  if (held.state === verdict) return "nothing_changed";
  if (held.is === "item") return undefined;
  if (!held.known) return "any_missing";
  if (verdict !== "done" && verdict !== "done_no_working") return undefined;
  const open = allItems(held).filter((i) => i.open);
  return open.some((i) => i.state !== "ungraded") ? "items_open" : open.length ? "answers_unmarked" : undefined;
}

export interface Moment {
  day: string; now: string; device: "pc" | "phone"; readAt: string; tap?: string;
  /** The revision of an object as he sees it now, "" for one that is not there (`Desk.revisionOf`). */
  revisionOf: (object: string) => string;
}
/**
 * What should follow, and in how many days it is looked at: the store takes no verdict without both. A done is looked at
 * after six weeks (DESIGN, "How decisions get better"), work that stays open a week later.
 */
const FOLLOWS: Readonly<Record<Verdict, readonly [string, number]>> = {
  done: ["first tries right later", 42], done_no_working: ["first tries right later", 42], checked_on_paper: ["first tries right later", 42],
  waived: ["not missed later", 42], assumed: ["checked at the next lesson", 7], open: ["solved again at the next lesson", 7],
};
const later = (day: string, days: number): string => new Date(Date.parse(day) + days * 864e5).toISOString().slice(0, 10);

/** What a rule proposed for this object (R5 of jobs.md), and how he met it. */
export interface Offer { rule: string; value: Readonly<Record<string, unknown>>; reason: string; /** It was hidden from him when he pressed. */ blind: boolean }
/** The part of `decided` that names it. The service compares the fields; the page never says whether he agreed. */
export const offered = (o: Offer | null | undefined): object => (o ? { proposal_by: "code" as const, proposal: o.reason || o.rule, proposal_version: o.rule, rule: o.rule, proposed: { ...o.value }, blind: o.blind } : {});
/** Why he corrects, or why he chose against the rule, written into a press that has not gone yet. */
export function withWhy(p: Press, is: "correction" | "reason", code: string): Press {
  if (code === "") return p;
  if (is === "reason") return "decided" in p ? { ...p, decided: { ...p.decided, reason_code: code as ReasonCode } } : p;
  const correction = code as "typo" | "new_fact" | "changed_mind";
  return "decided" in p ? { ...p, decided: { ...p.decided, correction } } : ({ ...p, correction } as Press);
}

/** The same choice pressed anew after a question: what was proposed then, and why he chose otherwise, still belong to it. */
export function carried(p: Press, from: Press | undefined): Press {
  if (!from || !("decided" in p) || !("decided" in from)) return p;
  const { proposal_by, proposal, proposal_version, rule, proposed, blind, on_paper_first, reason_code } = from.decided;
  return { ...p, decided: { ...p.decided, proposal_by, blind, on_paper_first, ...(proposal === undefined ? {} : { proposal }), ...(proposal_version === undefined ? {} : { proposal_version }), ...(rule === undefined ? {} : { rule }), ...(proposed === undefined ? {} : { proposed }), ...(reason_code === undefined ? {} : { reason_code }) } } as Press;
}

/** What stood before him, as a copy: the thing in his hand and the open work beside it (criterion 2). */
function seen(h: Held, section: Section, readAt: string): { what: string; value: string; key: string; revision: string; read_at: string }[] {
  const line = (what: string, x: Held): { what: string; value: string; key: string; revision: string; read_at: string } =>
    ({ what, value: `${x.state || "unknown"}, ${x.days} days`, key: x.key, revision: x.revision, read_at: readAt });
  return [line(h.is, h), ...(h.is === "item" ? [line("section", section)] : []), ...allItems(section).filter((i) => i !== h && i.open).slice(0, 50).map((i) => line("item beside it", i))];
}
/** From open or assumed onward he has learnt something; only what was finished is a change of mind, and there he is asked (R7 of jobs.md). */
export const corrects = (was: string): "new_fact" | "changed_mind" => (isFinished(was as Verdict) ? "changed_mind" : "new_fact");
const standing = (h: Held): string => (standsBy(h.own) ? h.own.decision : h.decision);

export function judge(h: Held, section: Section, verdict: Verdict, m: Moment, more: { supersedes?: string; correction?: "typo" | "new_fact" | "changed_mind"; withItems?: readonly string[]; on?: string; offer?: Offer | null; onPaperFirst?: boolean } = {}): Press {
  const supersedes = more.supersedes ?? standing(h), rests = verdict === "done" || verdict === "done_no_working";
  const base = {
    tap: m.tap ?? newKey("t"), at: m.now, device: m.device, saw: { [h.object]: m.revisionOf(h.object) },
    decided: {
      proposal_by: "nobody" as const, seen: seen(h, section, m.readAt), options: KEYS.map(([v]) => v), blind: false, on_paper_first: more.onPaperFirst ?? false, ...offered(more.offer),
      ...(verdict === "checked_on_paper" ? { reason_code: "checked_on_paper" as const } : {}),
      ...(supersedes ? { supersedes, correction: more.correction ?? corrects(h.state) } : {}),
      expected: FOLLOWS[verdict][0], check_on: later(m.day, FOLLOWS[verdict][1]),
    },
  };
  if (h.is === "item") return { do: "judge_item", ...base, attempt_item: h.key, verdict, solved_again: rests };
  const settles = verdict === "waived" || verdict === "checked_on_paper";
  return { do: "judge_section", ...base, section_state: h.stateKey, verdict, on: more.on ?? m.day, with_items: [...(more.withItems ?? (settles ? allItems(h).filter((i) => i.open).map((i) => i.key) : []))] };
}

/**
 * One word for all of it: a section with its answers where all of it is from then, else each answer alone, so that work of his own time
 * in the same section stays as it is.
 */
export function judgeBefore(p: Pupil, verdict: Verdict, m: Moment): { h: Held; section: Section; press: Press }[] {
  return p.units.flatMap((u) => u.sections.flatMap((s) => {
    const open = s.before.filter((i) => i.open);
    if (open.length === 0) return [];
    // The engine takes 64 actions at once, and a verdict on an item is one of them.
    const whole = s.known && s.early && !s.items.some((i) => i.open) && open.length <= 50;
    return (whole ? [s] : open).map((h: Held) => ({ h, section: s, press: judge(h, s, verdict, m) }));
  }));
}

/** One press back: the state before, named as a slip of the finger, so that nothing is learnt from it. */
export function takeBack(h: Held, section: Section, own: Own, m: Moment): Press | null {
  if (own.mark) return null; // a mark has no way back to "not marked": the desk asks for the right one instead
  const back = own.before.state === "ungraded" || own.before.state === "" ? "open" : (own.before.state as Verdict);
  // Open again since the day it was open before, not since today.
  return judge(h, section, back, m, { on: later(m.day, -own.before.days), supersedes: own.decision, correction: "typo", withItems: own.with });
}

/** All written answers of one test go in one press; until each has its mark, the marks stay on the plates. */
export function unmarkedBeside(p: Pupil, item: Item): Item[] {
  return p.units.flatMap((u) => u.sections.flatMap(allItems)).filter((i) => sittingOf(i.key) === sittingOf(item.key) && i.state === "ungraded");
}
export function markAll(items: readonly Item[], marks: ReadonlyMap<string, Mark>, m: Moment, /** Why it corrects marks that stand there already (contract R42). */ correction?: "typo" | "new_fact" | "changed_mind"): Press {
  return { do: "mark_answers", tap: m.tap ?? newKey("t"), at: m.now, device: m.device, saw: Object.fromEntries(items.map((i) => [i.object, m.revisionOf(i.object)])), sitting: sittingOf(items[0]!.key), answers: items.map((i) => ({ attempt_item: i.key, result: marks.get(i.object)! })), ...(correction ? { correction } : {}) };
}
