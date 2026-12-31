/**
 * After the store came back from a dump: what it cannot know. Pure; the runner reads the files and the ledgers, and keeps the answer.
 *
 * Two files of lines know it, and no dump touches them (specs/gang-a/contract.md, R52): the runner's `journal` of calls and the service's
 * `presses`. Three things are compared with the store:
 *   - an open effect of the store whose call went out later -> `restore` with `begun`: it may have happened;
 *   - a call that the store does not have at all, by the journal or by the lists of edu-ops -> a stray (`stray_unseen` in begin_effect);
 *   - a press that the store does not have -> it stands in the `store_restore` of this restore (`restore_unseen`).
 * Of both files only what comes after the last `restored` that the store still knows counts: before that all is dealt with. Each such line
 * names its `store_restore`; a store that lacks it is older than that line, so it was restored once more, and forgot what was dealt with.
 */
import { z } from "zod";
import { cutBytes } from "../bounds.ts";
import { EFFECT_KINDS, type EffectKind, type STRAY_SOURCES } from "../vocabulary.ts";
import { LEDGER_OF_SENDS } from "./rules.ts";
import { EFFECT_STATES, type EffectEvent } from "./states.ts";
import type { StoreAction } from "./store.ts";
import type { StoredObject } from "../store/memory.ts";
import { storeRef } from "../keys.ts";

const at = z.string().refine((s) => !Number.isNaN(Date.parse(s)));
const fresh = z.object({ at, is: z.literal("new") });
/** One call. `approve` is the digest that edu-ops got as approval: its ledgers know the call by it. `state` is where it ended; for `begun` empty. */
const callLine = z.object({ at, is: z.enum(["begun", "ended"]), effect: z.string(), kind: z.enum(EFFECT_KINDS), subject: z.string(), day: z.string(), thing: z.string(), approve: z.string(), dir: z.string(), state: z.union([z.enum(EFFECT_STATES), z.literal("")]) });
/** `restore`: the key of its `store_restore`. Empty in the line of the installation (`--first`), where nothing was restored: never asked about. */
const RESTORED = z.object({ at, is: z.literal("restored"), since: z.string(), restore: z.string().default("") });
const journalLine = z.discriminatedUnion("is", [callLine, RESTORED, z.object({ at, is: z.literal("asked"), tap: z.string() }), fresh]);
const pressLine = z.discriminatedUnion("is", [z.object({ at, is: z.literal("kept"), tap: z.string(), do: z.string(), object: z.string(), student: z.string(), effect: z.string() }), fresh]);
export type JournalLine = z.infer<typeof journalLine>;
export type CallLine = z.infer<typeof callLine>;
export type PressLine = z.infer<typeof pressLine>;
export type KeptLine = Extract<PressLine, { is: "kept" }>;

/**
 * The lines of a file; `text` null when there is none. The last line without its end was torn by a crash before anything went out on it,
 * so it is left out; whoever writes on begins with a new line then. One that cannot be read further up hides what it said: it counts as
 * `new`, as if the file had begun there, with the time of the line after it; with no readable line after it, its time is `""` (unknown)
 * and counts as the latest. Lines of another kind are the writer's own affair.
 */
function linesOf<T extends { at: string }>(text: string | null, form: z.ZodType<T>, kinds: readonly string[]): (T | z.infer<typeof fresh>)[] | null {
  if (text === null) return null;
  const out: (T | z.infer<typeof fresh>)[] = [];
  let hidden = 0;
  for (const raw of text.split("\n").slice(0, -1)) {
    if (raw === "") continue;
    let json: unknown;
    try { json = JSON.parse(raw); } catch { json = null; }
    const other = z.looseObject({ is: z.string() }).safeParse(json);
    if (other.success && !kinds.includes(other.data.is)) continue;
    const line = form.safeParse(json);
    if (!line.success) { hidden++; continue; }
    if (hidden) out.push({ at: line.data.at, is: "new" });
    hidden = 0;
    out.push(line.data);
  }
  if (hidden) out.push({ at: "", is: "new" });
  return out;
}
export const readJournal = (text: string | null): JournalLine[] | null => linesOf(text, journalLine, ["begun", "ended", "restored", "asked", "new"]);
export const readPresses = (text: string | null): PressLine[] | null => linesOf(text, pressLine, ["kept", "new"]);

type Find = (type: string, key: string) => StoredObject | null;
const OVER: readonly unknown[] = ["confirmed", "refused", "replaced", "cancelled"];
const ORDER: Readonly<Record<string, number>> = { queued: 0, waiting: 0, sending: 1, uncertain: 2 };
const ms = (s: string): number => { const t = Date.parse(s); return Number.isNaN(t) ? -Infinity : t; };
const newMs = (s: string): number => { const t = Date.parse(s); return Number.isNaN(t) ? Infinity : t; };
const calls = (journal: readonly JournalLine[]): CallLine[] => journal.filter((l): l is CallLine => l.is === "begun" || l.is === "ended");
const isKept = (l: PressLine): l is KeptLine => l.is === "kept";

/** Does the store still know that this restore was dealt with? */
const stands = (l: z.infer<typeof RESTORED>, find: Find): boolean => l.restore === "" || find("store_restore", l.restore) !== null;
/** Up to where all is dealt with, by the last `restored` that the store still knows: of the journal by its place, of the presses by the time. */
function dealtWith(journal: readonly JournalLine[] | null, find: Find): { place: number; time: number } {
  const place = journal?.findLastIndex((l) => l.is === "restored" && stands(l, find)) ?? -1;
  return { place, time: place < 0 ? -Infinity : ms(journal![place]!.at) };
}
/** A press of the very moment of `restored` is asked about once more: that costs one question, and hides nothing. */
const keptSince = (journal: readonly JournalLine[] | null, presses: readonly PressLine[], find: Find): KeptLine[] => { const { time } = dealtWith(journal, find); return presses.filter(isKept).filter((l) => ms(l.at) >= time); };

/** Does the store lack what this call did? `earlier` is the `begun` before this call of the same effect; `hasBegun` says whether a `begun` preceded an `ended(queued)`. */
function ahead(l: CallLine, earlier: CallLine | undefined, props: Readonly<Record<string, unknown>> | undefined, hasBegun = false): boolean {
  const state = props?.["state"];
  if (state === undefined) return true;
  if (OVER.includes(state)) return false;
  // `ended` in uncertain or queued is still open there; anything the store holds behind that is older.
  if (l.is === "ended") {
    if (OVER.includes(l.state) || ORDER[String(state)]! < (ORDER[l.state] ?? 0)) return true;
    if (ORDER[String(state)]! >= 1 || !hasBegun) return false;
    // `not_begun` (`call_back`) leaves `sending_at` set to the time of its `begin`; a dump from before it lacks that time.
    const sending = String(props?.["sending_at"] ?? "");
    return sending === "" || (earlier !== undefined && ms(sending) <= ms(earlier.at));
  }
  if (ORDER[String(state)]! >= 1) return false;
  // Back in the queue, and the runner died before it wrote `ended`. The store then holds the time of this very `begin`; an older one holds none, or that of an earlier one.
  const sending = String(props?.["sending_at"] ?? "");
  return sending === "" || (earlier !== undefined && ms(sending) <= ms(earlier.at));
}

export interface StoreNow {
  find: Find;
  /** Does the store hold what this press did? By its request id: many presses leave no object of their own. */
  knows: (tap: string) => boolean;
  /** Is there any effect at all? A store without one has nothing that a lost file could hide. */
  anyEffect: boolean;
}
/** Is the store older than the world? Asked at every start and in every round, before anything is sent or taken. `announced`: whoever restored it left word. */
export function wasRestored(announced: boolean, journal: readonly JournalLine[] | null, presses: readonly PressLine[] | null, store: StoreNow): boolean {
  if (announced) return true;
  // It was brought back once more, to a moment before the last restore was dealt with. No press and no call need have come since.
  const last = journal?.findLast((l) => l.is === "restored");
  if (last && !stands(last, store.find)) return true;
  const { place, time } = dealtWith(journal, store.find), after = (journal ?? []).slice(place + 1);
  if (store.anyEffect && (!journal || !presses || after.some((l) => l.is === "new") || presses.some((l) => l.is === "new" && newMs(l.at) > time))) return true;
  const kept = keptSince(journal, presses ?? [], store.find), asked = after.findLast((l) => l.is === "asked")?.tap, from = asked === undefined ? 0 : kept.findLastIndex((l) => l.tap === asked);
  if (kept.slice(Math.max(0, from)).some((l) => !store.knows(l.tap))) return true;
  const all = calls(journal ?? []);
  return [...new Set(calls(after).map((l) => l.effect))].some((effect) => {
    const mine = all.filter((l) => l.effect === effect), last = mine.at(-1)!;
    const bi = mine.findLastIndex((l) => l.is === "begun");
    const earlier = (last.is === "begun" ? mine.slice(0, -1) : bi > 0 ? mine.slice(0, bi) : []).findLast((l) => l.is === "begun");
    return ahead(last, earlier, store.find("effect", effect)?.props, bi >= 0);
  });
}
/** After "false": the line that says up to which press it was asked; null when there is no newer one. */
export function askedLine(now: string, journal: readonly JournalLine[], presses: readonly PressLine[]): JournalLine | null {
  const newest = presses.findLast(isKept)?.tap, asked = journal.findLast((l) => l.is === "asked")?.tap;
  return newest === undefined || newest === asked ? null : { at: now, is: "asked", tap: newest };
}

/**
 * For each open effect, right after a restore. `requestedAt` is the press itself, as in `neverBegan`. A journal that is missing, or a
 * line that nobody can read and may hide a call after that press or after its last `ended(queued)`, counts as begun.
 */
export function restoreEvent(effect: string, journal: readonly JournalLine[] | null, requestedAt: string): EffectEvent {
  if (journal === null) return { name: "restore", begun: true };
  const last = journal.findLastIndex((l) => (l.is === "begun" || l.is === "ended") && l.effect === effect), newest = journal[last] as CallLine | undefined;
  // A call that never began (`not_begun`) ends in the queue: nothing of it is out there.
  const out = newest !== undefined && !(newest.is === "ended" && (newest.state === "queued" || newest.state === "waiting"));
  return { name: "restore", begun: out || journal.slice(last + 1).some((l) => l.is === "new" && newMs(l.at) >= ms(requestedAt)) };
}
/**
 * Does the journal prove that no call of this effect ever went out? Only when it was whole at the press: begun before it, and without a
 * `begun` of it anywhere. `requestedAt` is the press itself, not a later "still yes".
 */
export function neverBegan(effect: string, requestedAt: string, journal: readonly JournalLine[] | null): boolean {
  const from = journal?.findLast((l) => l.is === "new");
  return journal !== null && from !== undefined && newMs(from.at) < ms(requestedAt) && !calls(journal).some((l) => l.effect === effect && l.is === "begun");
}

/** The presses that the store lost, in their order. Here every line since the last `restored` that the store knows is asked about: those before `asked` were there, and may be gone now. */
export const lostPresses = (journal: readonly JournalLine[] | null, presses: readonly PressLine[] | null, store: Pick<StoreNow, "find" | "knows">): KeptLine[] =>
  keptSince(journal, presses ?? [], store.find).filter((l) => !store.knows(l.tap));
/** From when on something may be missing: the earliest of what is known, to the second; "" when nothing names a time. `dump`: when it was made, if that was announced. */
export function sinceOf(newestInStore: string, lost: readonly KeptLine[], dump: string): string {
  const all = [newestInStore, dump, ...lost.map((l) => l.at)].filter((x) => x !== "").map(ms);
  return all.length ? `${new Date(Math.min(...all)).toISOString().slice(0, 19)}Z` : "";
}
const SHOWN = 60;
export const restoreKey = (foundAt: string): string => `r-${foundAt}`;
/**
 * The one `store_restore` of this restore, also when no press is missing: it shows the next restore, because a store that lacks it is older.
 * Its key goes into the line `restored`.
 */
export function noteRestore(foundAt: string, since: string, lost: readonly KeptLine[]): StoreAction {
  return { action_type: "note_restore", parameters: { this: storeRef("store_restore", restoreKey(foundAt)), since, found_at: foundAt, lost: lost.length, presses: lost.slice(-SHOWN).map((l) => ({ at: l.at, do: l.do, object: l.object, student: l.student })) } };
}

export interface Stray { key: string; kind: EffectKind; source: (typeof STRAY_SOURCES)[number]; subject: string; day: string; what: string }

const batches = z.looseObject({ batches: z.array(z.looseObject({ batch_sha: z.string(), state: z.string(), created_at: z.string().optional(), papers: z.array(z.looseObject({ file: z.string() })) })) });
const attempts = z.looseObject({ attempts: z.array(z.looseObject({ attemptId: z.string(), kind: z.string(), state: z.string(), planSha256: z.string().nullish(), day: z.string().nullish(), openedAt: z.string() })) });
const KIND_OF: Readonly<Record<string, EffectKind>> = { exam_save: "exam_paper", exam_pool: "exam_paper", exam_assign: "exam_assign", studyreport: "study_report", alimtalk: "alimtalk" };

/**
 * What went out and stands nowhere in the store. `from`: `sinceOf`; an older call of the two lists is not of our doing. `prints` is the
 * answer of `print.status` without a batch, `sends` that of `exam.reconcile` without a plan, which lists the OPEN attempts of the exam
 * alone: an exam save or an assignment that ended well after the dump stands in neither list. So only prints have a list that holds
 * all; for every other kind, the exam too, only the journal speaks, whatever the time of the line, because the store lacks the effect.
 * A list that could not be read is a stray itself, and so is, for each kind but the print, a journal that is missing or holds a line
 * that nobody can read since the last `restored` that the store knows: silence there must not open the kind again.
 */
const STRAY_WHAT_BYTES = 600;
export function strays(from: string, journal: readonly JournalLine[] | null, find: Find, prints: unknown, sends: unknown): Stray[] {
  const all = calls(journal ?? []), known = new Set(all.map((l) => l.approve).filter(Boolean)), out: Stray[] = [], late = (t: string | undefined): boolean => t === undefined || Number.isNaN(Date.parse(t)) || Date.parse(t) >= ms(from);
  const stray = (source: Stray["source"], id: string, kinds: readonly EffectKind[], day: string, what: string): void => { for (const kind of kinds) out.push({ key: `${source}:${id}${kinds.length > 1 ? `:${kind}` : ""}`, kind, source, subject: "", day, what: cutBytes(what, STRAY_WHAT_BYTES) }); };
  for (const l of new Map(calls((journal ?? []).slice(dealtWith(journal, find).place + 1)).map((x) => [x.effect, x])).values())
    if (!find("effect", l.effect)) out.push({ key: `journal:${l.effect}`, kind: l.kind, source: "journal", subject: l.subject, day: l.day, what: cutBytes(`${l.thing || l.kind} ${l.state || "begun"} ${l.at}`, STRAY_WHAT_BYTES) });
  if (!journal || journal.slice(dealtWith(journal, find).place + 1).some((l) => l.is === "new")) stray("journal", `unread-${from}`, EFFECT_KINDS.filter((k) => k !== "print"), "", `The journal could not be read. ${from}`);
  const printed = batches.safeParse(prints), sent = attempts.safeParse(sends);
  if (!printed.success) stray("print_queue", `unread-${from}`, ["print"], "", `The list could not be read. ${from}`);
  for (const b of printed.data?.batches ?? [])
    if (!known.has(b.batch_sha) && late(b.created_at)) stray("print_queue", b.batch_sha.slice(0, 40), ["print"], "", `${b.papers.map((p) => p.file).join(", ").slice(0, 120)} ${b.state} ${b.created_at ?? ""}`);
  if (!sent.success) stray("attempts", `unread-${from}`, [...LEDGER_OF_SENDS], "", `The list could not be read. ${from}`);
  for (const a of sent.data?.attempts ?? [])
    if (!known.has(a.planSha256 ?? "") && late(a.openedAt)) { const kind = Object.hasOwn(KIND_OF, a.kind) ? KIND_OF[a.kind] : undefined; stray("attempts", a.attemptId, kind ? [kind] : [...LEDGER_OF_SENDS], a.day ?? "", `${a.kind} ${a.state} ${a.openedAt}`); }
  return out;
}
export const noteStray = (s: Stray, now: string): StoreAction =>
  ({ action_type: "note_stray", parameters: { this: storeRef("stray_effect", s.key), kind: s.kind, source: s.source, subject: s.subject, ...(s.day ? { day: s.day } : {}), what: s.what, found_at: now } });
