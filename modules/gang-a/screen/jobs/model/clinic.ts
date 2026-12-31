/**
 * The model of `clinic`: everything that is not drawing.
 * `model(o: OpenJob)` returns one plain typed object describing every state, card, key,
 * whether each key is off and why, every word, and the press callbacks.
 * `screen/jobs/clinic.ts` draws exactly that object and decides nothing.
 */
import type {
  ClinicChooserContent,
  ClinicItemView,
  ClinicPaperItem,
  ClinicSourceView,
  StandingClinic,
} from "../../../contract/job/kinds/clinic.ts";
import { FETCH } from "../../../contract/job/search.ts";
import { ITEM_TYPES } from "../../../contract/invented/class.ts";
import { effectKey, paperKey } from "../../../contract/keys.ts";
import type { EffectLine } from "../../../contract/messages/api.ts";
import { SPLIT_ABOVE, checkOn } from "../../../contract/rules.ts";
import { CLINIC_KINDS, CLINIC_OCCASIONS, type ClinicKind } from "../../../contract/vocabulary.ts";
import type { OpenJob } from "../../job.ts";
import { isUnderWay, readingOf } from "../../reading.ts";
import { offered } from "../../verdict.ts";
import type { ItemCard } from "../../views/items.ts";

/** One pressable button in the clinic sheet, fully resolved with its word, state and action. */
export interface ClinicKey {
  readonly key: string;
  readonly id: string;
  readonly text: string;
  readonly tone: "main" | "plain";
  readonly pressed?: boolean;
  readonly off?: string;
  readonly offText?: string;
  readonly offLabel?: string;
  readonly waiting?: string;
  /** He has just settled the choice on this very place: until the finger is away the key stays down and takes no press. */
  readonly calm?: boolean;
  readonly press: () => void;
}

export interface ClinicPaperItemModel {
  readonly key: string;
  readonly itemNumber: string | null;
  readonly paperNumber: number | null;
  readonly picture: string;
  /** The item without its number, which has two: that of the test it comes from and that of the new paper. */
  readonly name: string;
  readonly title: string;
  readonly facts: string;
  readonly met?: string;
  readonly dropped: boolean;
  /** His press on it has not been read back yet: it is drawn as he wants it, and not as stored. */
  readonly laid?: boolean;
  readonly droppedText?: string;
  readonly takeOutKey?: ClinicKey;
}

export interface ClinicChoiceItemModel {
  readonly key: string;
  readonly itemNumber: string | null;
  readonly paperNumber: number | null;
  readonly picture: string;
  readonly name: string;
  readonly label: string;
  readonly reason: string;
  readonly facts: readonly string[];
  readonly met?: string;
  readonly dropped: boolean;
  readonly off?: string;
  readonly offText?: string;
  readonly takeKey: ClinicKey;
  /** One more like this one, beside it; only where a search brought it. */
  readonly moreKey?: ClinicKey;
}

export type ClinicStandingModel =
  | {
    readonly is: "being_made";
    readonly paper: string;
    readonly role: "current" | "older";
    readonly key: string;
    readonly dataN: number;
    readonly title: string;
    readonly sourceLine: string;
    readonly statusText: string | null;
  }
  | {
    readonly is: "out";
    readonly paper: string;
    readonly role: "current" | "older";
    readonly key: string;
    readonly dataN: number;
    readonly title: string;
    readonly sourceLine: string;
    readonly statusText: string;
  }
  | {
    readonly is: "made";
    readonly paper: string;
    readonly role: "current" | "older";
    readonly key: string;
    readonly headDataN: number;
    readonly itemsDataN: number;
    readonly title: string;
    readonly sourceLine: string;
    readonly numberText: string;
    readonly noteText: string;
    readonly printKey: ClinicKey;
    readonly openKey: ClinicKey;
    readonly itemsHeading: string;
    readonly items: readonly ClinicPaperItemModel[];
    readonly emptyText: string | null;
  }
  | {
    readonly is: "chosen_ours";
    readonly paper: string;
    readonly role: "current" | "older";
    readonly key: string;
    readonly headDataN: number;
    readonly itemsDataN: number;
    readonly title: string;
    readonly sourceLine: string;
    readonly countText: string;
    readonly printKey: ClinicKey;
    readonly openKey: ClinicKey;
    readonly changeKey: ClinicKey;
    readonly itemsHeading: string;
    readonly items: readonly ClinicPaperItemModel[];
  }
  | {
    readonly is: "chosen_lms";
    readonly paper: string;
    readonly role: "current" | "older";
    readonly key: string;
    readonly dataN: number;
    readonly title: string;
    readonly sourceLine: string;
    readonly types: readonly { readonly key: string; readonly name: string; readonly levels: string }[];
    readonly makeReason: string | null;
    readonly openKey: ClinicKey | null;
    readonly changeKey: ClinicKey;
  };

export type ClinicLmsSectionModel =
  | {
    readonly key: string;
    readonly dataN: number;
    readonly is: "head";
    readonly heading: string;
    readonly text: string;
    readonly changeKey: ClinicKey | null;
  }
  | {
    readonly key: string;
    readonly dataN: number;
    readonly is: "types";
    readonly heading: string;
    readonly types: readonly { readonly key: string; readonly name: string; readonly levels: string }[];
  }
  | {
    readonly key: string;
    readonly dataN: number;
    readonly is: "wrong";
    readonly heading: string;
    readonly text: string;
  }
  | {
    readonly key: string;
    readonly dataN: number;
    readonly is: "text";
    readonly heading: string;
    readonly text: string;
  };

export interface ClinicSourceRowModel {
  readonly key: string;
  readonly cls: string;
  readonly button: ClinicKey;
  /** The test by its name, and what was wrong in it. */
  readonly name: string;
  readonly about: string;
  readonly meta: string;
}

export interface ClinicMissingWrongModel {
  readonly key: string;
  readonly title: string;
  readonly label: string;
  readonly reason: string | null;
  readonly chooseKey: ClinicKey | null;
}

export interface ClinicLmsChoiceModel {
  readonly key: string;
  readonly title: string;
  readonly countText: string;
  readonly reason: string | null;
  readonly chooseKey: ClinicKey | null;
}

export interface ClinicNoticeModel {
  readonly key: string;
  readonly warn: boolean;
  readonly status: boolean;
  readonly text: string;
}

export interface ClinicItemsSectionModel {
  readonly dataN: number;
  readonly heading: string;
  readonly count: number;
  readonly perTypeKeys: readonly ClinicKey[];
  readonly cards: readonly ItemCard[];
  readonly entries: readonly ClinicChoiceItemModel[];
  readonly cardWords: readonly [take: string, out: string];
  readonly emptyWord: string;
  readonly droppedSet: ReadonlySet<string>;
  readonly blocked: boolean;
  readonly take: (key: string) => void;
  readonly split: {
    readonly heading: string;
    readonly keys: readonly ClinicKey[];
  } | null;
}

export type ClinicModel =
  | {
    readonly is: "error";
    readonly title: string;
    readonly searchAgain: ClinicKey;
  }
  | {
    readonly is: "being_made_lms";
    readonly heading: string;
    readonly statusText: string | null;
  }
  | {
    readonly is: "lms_make";
    readonly sections: readonly ClinicLmsSectionModel[];
  }
  | {
    readonly is: "focused";
    readonly topTrays: readonly ClinicKey[] | null;
    /** Opened on one paper: the way to today's items of this pupil. */
    readonly freshKey: ClinicKey | null;
    readonly paper: ClinicStandingModel;
    readonly older: readonly ClinicStandingModel[];
    readonly others: {
      readonly heading: string;
      readonly keys: readonly ClinicKey[];
    } | null;
  }
  | {
    readonly is: "chooser";
    /** What stands on top of the paper that is being chosen. */
    readonly title: string;
    /** A chosen paper is being chosen anew. */
    readonly replacing: boolean;
    readonly waiting: string | null;
    /** The chosen paper still rests on this device: it comes back whole, or goes out at once and on to the print. */
    readonly moment: { readonly count: number; readonly backKey: ClinicKey; readonly printKey: ClinicKey | null } | null;
    readonly notices: readonly ClinicNoticeModel[];
    readonly trays: {
      readonly dataN: number;
      readonly keys: readonly ClinicKey[];
      readonly hardestNote: string | null;
    } | null;
    readonly blind: {
      readonly dataN: number;
      readonly heading: string;
      readonly fillKey: ClinicKey;
    } | null;
    readonly primaryBar: {
      readonly dataN: number;
      readonly takeKey: ClinicKey;
      readonly cancelKey: ClinicKey | null;
    } | null;
    readonly searchFailed: {
      readonly dataN: number;
      readonly heading: string;
      readonly searchAgainKey: ClinicKey;
    } | null;
    readonly weakUnits: {
      readonly dataN: number;
      readonly heading: string;
      readonly unitKeys: readonly ClinicKey[];
      readonly emptyText: string | null;
      readonly unmappedNote: string | null;
    } | null;
    readonly missingWrong: {
      readonly dataN: number;
      readonly rows: readonly ClinicMissingWrongModel[];
    } | null;
    readonly lmsChoices: {
      readonly dataN: number;
      readonly heading: string;
      readonly rows: readonly ClinicLmsChoiceModel[];
    } | null;
    readonly current: ClinicStandingModel | null;
    readonly older: readonly ClinicStandingModel[];
    readonly standing: readonly ClinicStandingModel[];
    readonly items: ClinicItemsSectionModel | null;
    readonly sources: {
      readonly dataN: number;
      readonly heading: string;
      readonly emptyText: string | null;
      readonly rows: readonly ClinicSourceRowModel[];
    } | null;
    readonly occasion: {
      readonly dataN: number;
      readonly heading: string;
      readonly keys: readonly ClinicKey[];
    };
    /** His results are wanted or being read right now: "no wrong items" is not said meanwhile. */
    readonly beingRead: boolean;
    readonly searchStatus: {
      readonly dataN: number;
      readonly heading: string;
      readonly metText: string;
      readonly metLeftOut: string | null;
      readonly readTodayKey: ClinicKey | null;
      readonly missing: {
        readonly heading: string;
        readonly lines: readonly { readonly key: string; readonly text: string; readonly note: string | null }[];
        readonly fetchKey: ClinicKey | null;
      } | null;
    } | null;
  };

/** Tracks refused `Said` objects already refreshed once via `job.ask()` so we never loop. */
const refreshedRefusals = new WeakSet<object>();
/** Tracks dismissed refused effect keys already forwarded to edits so we never loop. */
const dismissedSeen = new WeakSet<object>();

type TrayId = ClinicKind | "weak_concept";
interface TrayDraft {
  dropped?: string[];
  extra?: string[];
  sources?: string[];
  excluded_sources?: string[];
  with_daily?: string[];
  per_type?: number;
  more?: Record<string, number>;
  occasion?: (typeof CLINIC_OCCASIONS)[number];
  unit?: string;
  words?: string;
}
interface ChoosePayload {
  items: string[];
  dropped: string[];
  sources: string[];
  types: string[];
  section?: string;
  title?: string;
  carried?: readonly string[];
}
interface PendingChoose {
  payload: ChoosePayload;
  /** The sheet that lay there when he pressed: his choice is never kept as one of another kind. */
  sheet: string;
  createdAt: number;
}
const pendingChooses = new WeakMap<OpenJob, PendingChoose>();
/** By tool, the tap of a choice after which he wants the print: it opens as soon as the paper is stored and read anew. */
const printsNext = new WeakMap<OpenJob, string>();
const PENDING_TIMEOUT_MS = 10_000;
/** After "Take these n" its place in the foot takes no press for so long: what comes up there is another key. */
const CALM_MS = 1_500;

const CHOICE_CARRIED_KEYS = ["dropped", "extra", "occasion", "title", "per_type", "more", "replacing", "excluded_sources", "with_daily", "sources", "tray_drafts"] as const;

const trayIdOf = (job: OpenJob, c: ClinicChooserContent): TrayId =>
  (Boolean(job.edits["weak_concept"] ?? c.weak_concept) ? "weak_concept" : ((job.edits["tray"] as ClinicKind | undefined) ?? c.tray));

const readTrayDrafts = (job: OpenJob): Record<string, TrayDraft> => {
  const raw = job.edits["tray_drafts"];
  return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, TrayDraft>) } : {};
};

const liveMore = (job: OpenJob): Readonly<Record<string, number>> => (job.edits["more"] as Record<string, number> | undefined) ?? {};
function snapshotTray(job: OpenJob, c: ClinicChooserContent): TrayDraft {
  const e = job.edits;
  const dropped = Array.isArray(e["dropped"]) ? [...(e["dropped"] as string[])] : [...c.dropped_items];
  const extra = Array.isArray(e["extra"]) ? [...(e["extra"] as string[])] : [];
  const sources = Array.isArray(e["sources"]) ? [...(e["sources"] as string[])] : undefined;
  const excluded_sources = Array.isArray(e["excluded_sources"]) ? [...(e["excluded_sources"] as string[])] : [];
  const with_daily = Array.isArray(e["with_daily"]) ? [...(e["with_daily"] as string[])] : [];
  const per_type = typeof e["per_type"] === "number" ? e["per_type"] : c.per_type;
  const occasion = typeof e["occasion"] === "string" ? (e["occasion"] as (typeof CLINIC_OCCASIONS)[number]) : undefined;
  const unit = typeof e["unit"] === "string" ? e["unit"] : undefined;
  const words = typeof e["words"] === "string" ? e["words"] : undefined;
  return {
    dropped,
    extra,
    ...(sources !== undefined ? { sources } : {}),
    excluded_sources,
    with_daily,
    per_type,
    more: { ...liveMore(job) },
    ...(occasion !== undefined ? { occasion } : {}),
    ...(unit !== undefined ? { unit } : {}),
    ...(words !== undefined ? { words } : {}),
  };
}

const sheetIn = (c: ClinicChooserContent): string => [c.weak_concept ? "weak_concept" : c.tray, c.weak_concept ? c.unit : "", c.replacing?.paper ?? ""].join("|");
/** He has gone to another tray or unit, and its sheet is still on the way: what lies there is that of before. */
const leavesSheet = (job: OpenJob, c: ClinicChooserContent): boolean => !job.ready && (trayIdOf(job, c) !== (c.weak_concept ? "weak_concept" : c.tray) || (c.weak_concept && typeof job.edits["unit"] === "string" && job.edits["unit"] !== c.unit));

function clearPendingChoose(job: OpenJob): void {
  pendingChooses.delete(job);
}

function flushPendingChoose(job: OpenJob): boolean {
  const pending = pendingChooses.get(job);
  if (!pending) return false;
  if (job.desk.clock() - pending.createdAt > PENDING_TIMEOUT_MS) {
    clearPendingChoose(job);
    job.desk.touch();
    return false;
  }
  if (job.desk.sheet?.is === "job" && job.desk.sheet.job !== job) {
    clearPendingChoose(job);
    return false;
  }
  const hard = hardOff(job);
  if (hard && hard !== "reading_lms") {
    clearPendingChoose(job);
    job.desk.touch();
    return false;
  }
  if (!job.ready || !job.answer || job.reading) return false;
  const c = job.answer.content as unknown as ClinicChooserContent | undefined;
  if (!c || !("tray" in c) || sheetIn(c) !== pending.sheet) {
    clearPendingChoose(job);
    job.desk.touch();
    return false;
  }
  clearPendingChoose(job);
  sendChooseClinic(job, c, pending.payload);
  return true;
}

function queuePendingChoose(job: OpenJob, c: ClinicChooserContent, payload: ChoosePayload): void {
  if (pendingChooses.has(job)) return;
  pendingChooses.set(job, { payload, sheet: sheetIn(c), createdAt: job.desk.clock() });
  job.whenReady(() => { flushPendingChoose(job); });
  // The drawing looks again when the time for it is over, and frees the key.
  setTimeout(() => job.desk.touch(), PENDING_TIMEOUT_MS + 10);
  job.desk.touch();
}

function liveDroppedSet(job: OpenJob, c: ClinicChooserContent): Set<string> {
  return Array.isArray(job.edits["dropped"])
    ? new Set(job.edits["dropped"] as string[])
    : new Set(c.dropped_items);
}

function setEdits(job: OpenJob, set: Record<string, unknown>, clear: readonly string[] = []): void {
  // Another sheet lies before him: "Stored" was said of the one before.
  if (job.said?.how === "kept") job.tap = "";
  const cleaned: Record<string, unknown> = { ...job.edits };
  for (const k of clear) delete cleaned[k];
  const defined: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(set)) {
    if (v === undefined) delete cleaned[k];
    else defined[k] = v;
  }
  job.edits = cleaned;
  job.set(defined);
}

function startChangeEdits(p: StandingClinic): { set: Record<string, unknown>; clear: readonly string[] } {
  return {
    set: {
      replacing: p.paper,
      tray: p.kind,
      weak_concept: false,
      dropped: [...p.dropped_items],
      extra: p.kind === "wrong_items" ? [] : [...p.all_items],
      sources: [...p.sources],
      excluded_sources: [],
      with_daily: [...p.sources],
      per_type: p.per_type,
      more: {},
      occasion: p.occasion,
      tray_drafts: {},
    },
    clear: ["paper", "unit", "words", "title"],
  };
}

const formWord = (form: string): string =>
  (form === "obj" ? "clinic.form.obj" : form === "sbj" ? "clinic.form.sbj" : form === "des" ? "clinic.form.des" : "clinic.form_unknown");
const diffText = (desk: OpenJob["desk"], d: string): string =>
  (/^[1-4]$/.test(d.trim()) ? desk.word("clinic.difficulty_n", { n: d.trim() }) : desk.word("clinic.difficulty_unknown"));

function sourceReason(desk: OpenJob["desk"], s: ClinicSourceView): string {
  if (s.taken_on && s.items_total > 0) return desk.word("clinic.wrong_reason", { day: s.taken_on, wrong: s.items_wrong, total: s.items_total });
  if (s.items_total > 0) return desk.word("clinic.wrong_reason_no_day", { wrong: s.items_wrong, total: s.items_total });
  if (s.taken_on) return desk.word("clinic.wrong_reason_unknown", { day: s.taken_on });
  return desk.word("clinic.wrong_reason_plain");
}

function metWordText(desk: OpenJob["desk"], c: ClinicChooserContent): string {
  const m = c.met_word;
  if (m.word === "not_known_days" || m.word === "not_known_tests") return desk.word(m.word, { n: m.n });
  return desk.word(m.word);
}

/** Why keys in this drawer are held right now (R92), or `""` when free. */
function holdReason(job: OpenJob, paper?: string): string {
  const own = job.heldWord();
  if (own) return own;
  const targetPaper = paper ?? (typeof job.input["paper"] === "string" ? job.input["paper"] : "");
  const waitingClinic = job.desk.waitingPresses().some(
    (p) => (p.do === "choose_clinic" && p.student === job.pupil)
      || (p.do === "request_effect" && p.kind === "clinic" && p.student === job.pupil)
      || (p.do === "take_out" && targetPaper !== "" && p.paper === targetPaper),
  );
  if (waitingClinic) return !job.desk.outbox.line || !job.desk.device.online() ? "kept_offline_wait" : "being_kept";
  return "";
}

/** Reasons a press cannot be accepted or queued right now (excluding normal `!job.ready` draft refresh). */
function hardOff(job: OpenJob, paper?: string): string {
  const held = holdReason(job, paper);
  if (held) return held;
  if (!job.answer || job.reading) return "reading_lms";
  if (job.why) return job.why;
  return "";
}

/** Empty only after the draft for current edits is loaded and no press is held (never before reading finishes). */
function pressOff(job: OpenJob, paper?: string): string {
  const hard = hardOff(job, paper);
  if (hard) return hard;
  if (!job.ready) return "being_made_ready";
  return "";
}

/** Finds any live/unread effect line for `paperKey` from `desk.lineAt` or `desk.linesOf`. */
function effectLineFor(job: OpenJob, paperKey: string): EffectLine | undefined {
  if (job.tap) {
    const byTap = job.desk.lineAt(effectKey(job.tap));
    if (byTap && byTap.thing === paperKey && !job.desk.hasRead(byTap.effect)) return byTap;
  }
  const allLines = job.desk.linesOf(job.face, job.subject, {});
  return [...allLines].reverse().find((l) => l.thing === paperKey);
}

export function openPrint(job: OpenJob, paper: string): void {
  if (!paper || pressOff(job, paper)) return;
  void job.desk.openJob("print", job.pupil, { subject: job.pupil, student: job.pupil, day: job.day, thing: paper, papers: [paper] });
}

/** The choice that rests in its six seconds, or null. */
function restingChoice(job: OpenJob): { tap: string; count: number } | null {
  const s = job.said;
  return s && s.press.do === "choose_clinic" && s.how === "waiting" && job.desk.outbox.inMoment(s.press.tap) ? { tap: s.press.tap, count: s.press.items.length } : null;
}
/** By tool, when he pressed "Take these n". */
const settledAt = new WeakMap<OpenJob, number>();
function settledNow(job: OpenJob): void {
  settledAt.set(job, job.desk.clock());
  setTimeout(() => job.desk.touch(), CALM_MS + 10);
}
/** The key that comes up where he has just pressed: it lies pressed down with the word of what he did, and a second press falls on nothing. */
function calmly(job: OpenJob, k: ClinicKey): ClinicKey {
  if (job.desk.clock() - (settledAt.get(job) ?? -CALM_MS) >= CALM_MS) return k;
  const text = job.desk.word("clinic.settled"), offText = job.desk.word("being_kept");
  return { ...k, text, off: "being_kept", offText, offLabel: `${text}. ${offText}`, calm: true, press: () => { /* takes nothing yet */ } };
}
/**
 * A stroke while the choice rests: the choice stays, holds the problems as they stand on the sheet now, and its six seconds begin anew.
 * Without a problem left there is nothing to choose, and the paper is in his hand again.
 */
function amendResting(job: OpenJob, c: ClinicChooserContent, tap: string, dropped: ReadonlySet<string>): void {
  const p = job.desk.outbox.waiting.find((x) => x.tap === tap);
  if (p?.do !== "choose_clinic") return;
  const holds = new Set([...p.items, ...p.dropped]), mine = c.items.filter((x) => holds.has(x.key)), kept = mine.filter((x) => !dropped.has(x.key));
  // What the LMS is to pick, or the part of another section, says nothing of this problem.
  const same = kept.length === p.items.length && kept.every((x) => p.items.includes(x.key));
  if (p.items.length > 0 && !same) {
    if (!job.takeBack()) return;
    if (kept.length > 0) {
      job.edits = { ...job.edits, dropped: [...dropped] };
      sendChooseClinic(job, c, {
        items: kept.map((x) => x.key), dropped: mine.filter((x) => dropped.has(x.key)).map((x) => x.key), sources: [...p.sources],
        types: [...new Set(kept.map((x) => x.type).filter(Boolean))], ...(p.section ? { section: p.section } : {}), title: p.title, decided: { ...p.decided },
      });
    }
  }
  job.set({ dropped: [...dropped] });
}
/** "Print" while the choice still rests: it goes out now, and the print opens when the paper stands. */
export function printAfter(job: OpenJob, tap: string): void {
  printsNext.set(job, tap);
  job.desk.outbox.releaseMoment(tap);
  job.desk.touch();
}
/** Opens the print that he asked for, once; whatever else came of the choice, or another tool in front, ends the wish. */
function followPrint(job: OpenJob): void {
  const tap = printsNext.get(job);
  if (!tap) return;
  const s = job.desk.said.get(tap), sheet = job.desk.sheet;
  if (job.tap !== tap || !s || !["waiting", "asking", "kept"].includes(s.how) || (sheet?.is === "job" ? sheet.job !== job : true)) { printsNext.delete(job); return; }
  const paper = paperKey(tap), c = job.answer?.content as unknown as ClinicChooserContent | undefined;
  if (s.how !== "kept" || pressOff(job, paper) || !c?.standing?.some((x) => x.paper === paper)) return;
  printsNext.delete(job);
  queueMicrotask(() => openPrint(job, paper));
}

export function openStandingPaper(job: OpenJob, paper: string): void {
  if (!paper) return;
  void job.desk.openJob("clinic", job.pupil, { student: job.pupil, day: job.day, paper });
}

export function runOneShot(job: OpenJob, extraEdits: Record<string, unknown>): void {
  if (pressOff(job)) return;
  void job.desk.transport.job("clinic", { input: { ...job.input }, edits: { ...job.edits, ...extraEdits }, size: job.size })
    .then((ans) => { if (ans.answer?.code !== "reading") void job.ask(); })
    .catch(() => { job.desk.touch(); });
}

function describeClinicChange(
  job: OpenJob,
  c: ClinicChooserContent,
  rep: NonNullable<ClinicChooserContent["replacing"]>,
  o: { items: string[] },
): { was: string; now: string } {
  const w = (code: string, fill?: Readonly<Record<string, string | number>>): string => job.desk.word(code, fill);
  const numOf = new Map<string, string>();
  for (const [k, n] of Object.entries(rep.item_numbers)) if (n) numOf.set(k, n);
  for (const it of c.items) {
    const n = it.source_number || it.number_label;
    if (n) numOf.set(it.key, n);
  }
  const labelFor = (k: string): string => {
    const n = numOf.get(k);
    return n ? w("item_n", { n }) : w("clinic.unknown_type");
  };
  const oldSet = new Set(rep.items);
  const newSet = new Set(o.items);
  const removed = rep.items.filter((k) => !newSet.has(k));
  const added = o.items.filter((k) => !oldSet.has(k));
  const parts: string[] = [];
  if (removed.length > 0) parts.push(w("clinic.change_removed", { items: removed.map(labelFor).join(", ") }));
  if (added.length > 0) parts.push(w("clinic.change_added", { items: added.map(labelFor).join(", ") }));

  if (rep.kind !== c.tray) {
    return {
      was: rep.kind,
      now: parts.length > 0 ? `${w(c.tray)} (${parts.join(" · ")})` : c.tray,
    };
  }
  if (parts.length > 0) {
    return { was: "", now: parts.join(" · ") };
  }
  if (rep.per_type !== c.per_type) {
    return { was: w("clinic.per_type_n", { n: rep.per_type }), now: w("clinic.per_type_n", { n: c.per_type }) };
  }
  return { was: "", now: w("clinic.changed_count", { n: o.items.length }) };
}

/** What lay on the sheet when he chose, and what of it he had taken out, by the keys of the items and tests: a copy, as few rows as the keys need. Nobody asks him why. */
function whatLay(job: OpenJob, c: ClinicChooserContent): { what: string; value: string; key: string; revision: string; read_at: string }[] {
  const out = liveDroppedSet(job, c), read_at = job.desk.board?.read_at ?? job.desk.now(), tray = trayIdOf(job, c), excluded = job.edits["excluded_sources"];
  const rows = (what: string, keys: readonly string[]) => {
    const parts: string[] = [];
    for (const k of keys) { const last = parts.at(-1); if (last === undefined || last.length + k.length + 1 > 600) parts.push(k); else parts[parts.length - 1] = `${last} ${k}`; }
    // A decision holds 60 rows at most, the ones of the service among them.
    return parts.slice(0, 12).map((value, i) => ({ what, value, key: tray, revision: `${i + 1}/${parts.length}`, read_at }));
  };
  return [...rows("clinic.shown", c.items.map((x) => x.key)), ...rows("clinic.taken_out", c.items.filter((x) => out.has(x.key)).map((x) => x.key)), ...rows("clinic.sources_out", Array.isArray(excluded) ? (excluded as string[]) : [])];
}

export function sendChooseClinic(
  job: OpenJob,
  c: ClinicChooserContent,
  o: {
    items: string[];
    dropped: string[];
    sources: string[];
    types: string[];
    section?: string;
    title?: string;
    carried?: readonly string[];
    /** The same choice once more with other problems: what was decided with it, a reason among it, stays. */
    decided?: Record<string, unknown>;
  },
): void {
  // The same choice amended rests on the draft that he chose from; only a new one waits for the draft of his last edits.
  if (o.decided ? hardOff(job) : pressOff(job)) return;
  const studentObj = `student:${job.pupil}`;
  const studentRev = job.answer?.saw?.[studentObj] || c.student_revision || "";
  const rep = c.replacing;
  const saw: Record<string, string> = {};
  if (studentRev) saw[studentObj] = studentRev;
  if (rep) saw[`paper:${rep.paper}`] = job.answer?.saw?.[`paper:${rep.paper}`] || rep.revision;

  const offer = !rep ? job.desk.offerFor(studentObj, "clinic_from_wrong") : null;
  const hasClinicOffer = Boolean(offer && offer.rule.startsWith("clinic_from_wrong@"));
  const revealed = job.typed.get("revealed") === "yes";
  const blind = Boolean(hasClinicOffer && offer!.blind && !revealed);
  const title = (o.title ?? c.title).slice(0, 120);
  const section = o.section ?? c.shared_section;

  const decided: Record<string, unknown> = {
    proposal_by: "nobody" as const,
    seen: whatLay(job, c),
    options: [o.items.length > 0 ? "take_these_n" : "clinic.choose_for_lms"],
    blind,
    on_paper_first: false,
    expected: "solved right later",
    check_on: checkOn("choose_clinic", job.day, job.day),
    ...(hasClinicOffer ? offered({ ...offer!, blind }) : {}),
    ...(rep && rep.decision ? { supersedes: rep.decision } : {}),
  };

  const press: Record<string, unknown> = {
    do: "choose_clinic",
    student: job.pupil,
    kind: c.tray,
    occasion: c.occasion,
    title,
    sources: o.sources,
    ...(section ? { section } : {}),
    items: o.items,
    types: o.types,
    ...(c.per_type > 1 ? { per_type: c.per_type } : {}),
    dropped: o.dropped,
    on: job.day,
    ...(rep ? { replaces: rep.paper } : {}),
    decided: o.decided ? { ...o.decided, seen: whatLay(job, c) } : decided,
    saw,
  };

  const carried = o.carried ?? CHOICE_CARRIED_KEYS.filter((k) => Object.hasOwn(job.edits, k));
  const about = [studentObj, ...(rep ? [`paper:${rep.paper}`] : [])];

  // The clinic is a list to choose from: another kind than the first tray is no answer to a proposal, and nobody asks why.
  // R7 / R92: when replacing an existing chosen clinic decision, leave `correction` out so the frame asks why and sends nothing without it.
  const ask = o.decided ? undefined : rep && rep.decision
    ? { is: "correction" as const, ...describeClinicChange(job, c, rep, o) }
    : undefined;

  // A choice can be taken back whole for six seconds (R92); nothing has gone out until then.
  const tap = job.give(press, ask, undefined, carried, about, { moment: true });
  if (!tap) return;
}

/** By tool, the order in which the problems lie on the sheet, as the drawing keeps it. */
export const lay = new WeakMap<OpenJob, readonly string[]>();
/** The paper keeps the order that he sees: the store alone would put what he takes back in behind all others. */
function asSeen(job: OpenJob, all: readonly string[]): string[] {
  const seen = lay.get(job) ?? [];
  return seen.length === all.length && all.every((x) => seen.includes(x)) ? [...seen] : [...all];
}
export function sendTakeOut(job: OpenJob, p: StandingClinic, nextDropped: string[]): void {
  if (pressOff(job, p.paper)) return;
  const paperObj = `paper:${p.paper}`;
  const rev = job.answer?.saw?.[paperObj] || p.revision;
  const tap = job.give(
    { do: "take_out", paper: p.paper, items: asSeen(job, p.all_items), dropped: nextDropped, saw: { [paperObj]: rev } },
    undefined,
    undefined,
    [],
    paperObj,
  );
  if (!tap) return;
}

/** Auto-refresh once when `clinic_chosen_already` or `clinic_made_already` is returned so the standing clinic appears with its keys. */
function handleStandingRefusal(job: OpenJob): void {
  const s = job.said;
  if (!s || s.how !== "refused" || s.answer?.is !== "refused") return;
  if (!["clinic_chosen_already", "clinic_made_already"].includes(s.answer.code)) return;
  if (refreshedRefusals.has(s)) return;
  refreshedRefusals.add(s);
  void job.ask();
}

function itemFacts(desk: OpenJob["desk"], x: { unit_title: string; type_label: string; difficulty: string; form: string }): string[] {
  return [
    ...(x.unit_title ? [x.unit_title] : []),
    ...(x.type_label ? [x.type_label] : []),
    diffText(desk, x.difficulty),
    desk.word(formWord(x.form)),
  ];
}

function makeKey(
  desk: OpenJob["desk"],
  spec: { key?: string; id: string; text: string; tone: "main" | "plain"; pressed?: boolean; off?: string; waiting?: string; withOffLabel?: boolean; press: () => void },
): ClinicKey {
  const off = spec.off || undefined;
  const offText = off ? desk.word(off) : undefined;
  return {
    key: spec.key ?? spec.id,
    id: spec.id,
    text: spec.text,
    tone: spec.tone,
    ...(spec.pressed !== undefined ? { pressed: spec.pressed } : {}),
    ...(off ? { off, offText: offText!, offLabel: `${spec.text}. ${offText!}` } : {}),
    ...(spec.waiting ? { waiting: spec.waiting } : {}),
    press: spec.press,
  };
}

function buildPaperItemModel(
  job: OpenJob,
  p: StandingClinic,
  x: ClinicPaperItem,
  allowTakeOut: boolean,
  blocked: string,
  laid = false,
): ClinicPaperItemModel {
  const { desk } = job;
  const w = (code: string, fill?: Readonly<Record<string, string | number>>): string => desk.word(code, fill);
  const keptCount = p.items.filter((it) => !it.dropped).length;
  const lastKept = !x.dropped && keptCount <= 1;
  const under = blocked !== "" && strokeUnderWay(job, p.paper), off = (under ? "" : blocked) || (lastKept ? "clinic_empty" : "");
  const btnWord = w(x.dropped ? "clinic.take_back_in" : "take_out");
  const itemNumber = x.source_number !== null ? String(x.source_number) : null;
  const numShown = itemNumber ?? (x.paper_number !== null ? String(x.paper_number) : String(x.number));
  return {
    key: x.key,
    itemNumber,
    paperNumber: x.paper_number,
    picture: desk.transport.card(x.key),
    name: x.label,
    title: x.label ? `${w("item_n", { n: numShown })} · ${x.label}` : w("item_n", { n: numShown }),
    facts: itemFacts(desk, x).join(" · "),
    ...(x.met ? { met: w("met_on", { day: x.met }) } : {}),
    dropped: x.dropped,
    ...(laid ? { laid } : {}),
    ...(x.dropped ? { droppedText: w("clinic.dropped_n", { n: 1 }) } : {}),
    ...(allowTakeOut ? {
      takeOutKey: makeKey(desk, {
        id: `take-out:${p.paper}:${x.key}`,
        text: btnWord,
        tone: x.dropped ? "plain" : "main",
        off,
        press: () => {
          if (off) return;
          const cur = new Set(p.dropped_items);
          if (cur.has(x.key)) cur.delete(x.key); else cur.add(x.key);
          if (under) { strikesNext.set(job, { paper: p.paper, dropped: [...cur] }); desk.touch(); } else sendTakeOut(job, p, [...cur]);
        },
      }),
    } : {}),
  };
}

/** By tool, what he wants of a standing paper while an earlier stroke on it is still on its way: it follows as soon as that one is read back. */
const strikesNext = new WeakMap<OpenJob, { paper: string; dropped: string[] }>();
const strokeUnderWay = (job: OpenJob, paper: string): boolean => {
  const s = job.said;
  return s !== undefined && s.press.do === "take_out" && s.press.paper === paper && (s.how === "waiting" || (s.how === "kept" && pressOff(job, paper) !== "")) && !["kept_offline_wait", "not_read_again_yet"].includes(hardOff(job, paper));
};
function followStrikes(job: OpenJob, stored: StandingClinic): void {
  const next = strikesNext.get(job);
  if (!next || next.paper !== stored.paper) return;
  if (job.said?.press.do !== "take_out" || !["waiting", "kept"].includes(job.said.how)) { strikesNext.delete(job); return; }
  if (job.said.how !== "kept" || pressOff(job, stored.paper)) return;
  strikesNext.delete(job);
  const was = new Set(stored.dropped_items);
  if (next.dropped.length !== was.size || next.dropped.some((x) => !was.has(x))) sendTakeOut(job, stored, next.dropped);
}
/** What he has struck out or put back on a standing paper and that has not been read back yet; null when nothing is on its way. */
function strikesOnTheWay(job: OpenJob, p: StandingClinic): ReadonlySet<string> | null {
  const s = job.said, next = strikesNext.get(job);
  if (next?.paper === p.paper) return new Set(next.dropped);
  if (!s || s.press.do !== "take_out" || s.press.paper !== p.paper || !["waiting", "asking", "kept"].includes(s.how)) return null;
  return s.how === "kept" && job.ready ? null : new Set(s.press.dropped);
}

function buildStandingModel(job: OpenJob, stored: StandingClinic, startIdx: number, role: "current" | "older"): ClinicStandingModel {
  followStrikes(job, stored);
  const { desk } = job, strikes = strikesOnTheWay(job, stored);
  const p: StandingClinic = strikes ? { ...stored, items: stored.items.map((x) => ({ ...x, dropped: strikes.has(x.key) })), dropped_items: [...strikes] } : stored;
  const laid = (key: string): boolean => strikes !== null && strikes.has(key) !== stored.dropped_items.includes(key);
  const w = (code: string, fill?: Readonly<Record<string, string | number>>): string => desk.word(code, fill);
  const blocked = pressOff(job, p.paper);
  const effLine = effectLineFor(job, p.paper);
  const effectiveStanding = p.standing === "chosen_lms" && effLine && ["queued", "waiting", "sending", "uncertain", "refused"].includes(effLine.state)
    ? "being_made"
    : p.standing;

  // If a refused effect was dismissed via the frame's Close (`desk.hasRead`), clear it from edits so State 3 returns cleanly.
  if (effectiveStanding === "being_made" && p.effect_state === "refused" && p.effect_key && desk.hasRead(p.effect_key) && !dismissedSeen.has(p)) {
    dismissedSeen.add(p);
    const prev = (job.edits["dismissed_effects"] as string[] | undefined) ?? [];
    if (!prev.includes(p.effect_key)) job.set({ dismissed_effects: [...prev, p.effect_key] });
  }

  const openKey = makeKey(desk, { id: `open-paper:${p.paper}`, text: w("clinic.open_standing"), tone: "plain", press: () => openStandingPaper(job, p.paper) });
  const sourceLine = p.source_labels.length > 0 ? w("clinic.for_test", { test: p.source_labels.join(", ") }) : "";

  if (effectiveStanding === "being_made") {
    const isFootLine = effLine !== undefined && job.line?.effect === effLine.effect;
    const stateText = effLine ? w(effLine.state) : p.effect_state ? w(p.effect_state) : w("queued");
    const reasonText = effLine?.code ? w(effLine.code) : p.effect_code ? w(p.effect_code) : "";
    return {
      is: "being_made",
      paper: p.paper,
      role,
      key: `st-${p.paper}`,
      dataN: startIdx,
      title: p.title,
      sourceLine,
      statusText: isFootLine ? null : [stateText, reasonText].filter(Boolean).join(" · "),
    };
  }

  if (effectiveStanding === "out") {
    const howWord = p.out_how === "drive" ? w("on_drive") : w("printed");
    return {
      is: "out",
      paper: p.paper,
      role,
      key: `st-${p.paper}`,
      dataN: startIdx,
      title: p.title,
      sourceLine,
      statusText: w("clinic.out_when", { how: howWord, when: p.out_when }),
    };
  }

  if (effectiveStanding === "made") {
    const hasItems = p.items.length > 0;
    // He said that it is there and shows no number, and no problem of it was read: nothing can be printed from that (R35).
    const noPrint = blocked || (hasItems || p.lms_number ? "" : "paper_has_no_number");
    return {
      is: "made",
      paper: p.paper,
      role,
      key: `st-${p.paper}`,
      headDataN: startIdx,
      itemsDataN: startIdx + 1,
      title: p.title,
      sourceLine,
      numberText: p.lms_number ? w("clinic.paper_number", { no: p.lms_number }) : w("clinic.number_not_known"),
      noteText: w("clinic.lms_keeps_whole"),
      printKey: makeKey(desk, {
        id: `print-paper:${p.paper}`,
        text: hasItems ? w("clinic.go_print") : w("print_as_is"),
        tone: "main",
        off: noPrint,
        press: () => { if (!noPrint) openPrint(job, p.paper); },
      }),
      openKey,
      itemsHeading: w("items"),
      items: p.items.map((x) => buildPaperItemModel(job, p, x, true, blocked, laid(x.key))),
      emptyText: hasItems ? null : w("clinic.items_pending"),
    };
  }

  if (effectiveStanding === "chosen_ours") {
    return {
      is: "chosen_ours",
      paper: p.paper,
      role,
      key: `st-${p.paper}`,
      headDataN: startIdx,
      itemsDataN: startIdx + 1,
      title: p.title,
      sourceLine,
      countText: w("clinic.count_of_paper", { n: p.items.filter((x) => !x.dropped).length }),
      printKey: calmly(job, makeKey(desk, {
        id: `print-paper:${p.paper}`,
        text: w("clinic.go_print"),
        tone: "main",
        off: blocked,
        press: () => { if (!blocked) openPrint(job, p.paper); },
      })),
      openKey,
      changeKey: makeKey(desk, {
        id: `change-clinic:${p.paper}`,
        text: w("clinic.change_it"),
        tone: "plain",
        off: blocked,
        press: () => {
          if (blocked) return;
          const next = startChangeEdits(p);
          setEdits(job, next.set, next.clear);
        },
      }),
      itemsHeading: w("items"),
      items: p.items.map((x) => buildPaperItemModel(job, p, x, true, blocked, laid(x.key))),
    };
  }

  return {
    is: "chosen_lms",
    paper: p.paper,
    role,
    key: `st-${p.paper}`,
    dataN: startIdx,
    title: p.title,
    sourceLine,
    types: p.types.map((t) => {
      const levels = ([[4, t.d4], [3, t.d3], [2, t.d2], [1, t.d1]] as const)
        .filter(([, n]) => n > 0)
        .map(([level, n]) => w("clinic.level_count", { level, n }));
      return { key: t.type, name: t.name || w("clinic.unknown_type"), levels: levels.join(" · ") };
    }),
    makeReason: p.make_reason ? w(p.make_reason) : null,
    openKey: p.can_make ? makeKey(desk, {
      id: `open-paper:${p.paper}`,
      text: w("clinic.open_standing"),
      tone: "main",
      press: () => openStandingPaper(job, p.paper),
    }) : null,
    changeKey: makeKey(desk, {
      id: `change-clinic:${p.paper}`,
      text: w("clinic.change_it"),
      tone: "plain",
      off: blocked,
      press: () => {
        if (blocked) return;
        const next = startChangeEdits(p);
        setEdits(job, next.set, next.clear);
      },
    }),
  };
}

function buildLmsMakeModel(job: OpenJob): ClinicModel {
  const { desk } = job;
  const w = (code: string, fill?: Readonly<Record<string, string | number>>): string => desk.word(code, fill);
  const blocked = pressOff(job);
  const make = job.answer!.content as
    | { by: "types"; testing: string; types: { type: string; d4: number; d3: number; d2: number; d1: number }[] }
    | { by: "similar"; testing: string; mode: string; count: number }
    | { by: "wrong"; course: string; book: string; testings: string[] };
  const pressObj = job.answer?.press as { paper?: string } | undefined;
  const paperKey = pressObj?.paper ?? (typeof job.input["paper"] === "string" ? job.input["paper"] : "");
  const effLine = paperKey ? effectLineFor(job, paperKey) : undefined;

  if (effLine && ["queued", "waiting", "sending", "uncertain", "refused"].includes(effLine.state)) {
    const isFootLine = job.line?.effect === effLine.effect;
    return {
      is: "being_made_lms",
      heading: w("clinic.current_paper"),
      statusText: isFootLine ? null : [w(effLine.state), effLine.code ? w(effLine.code) : ""].filter(Boolean).join(" · "),
    };
  }

  const allBlocks = job.shown!.view.pages.flatMap((p) => p.blocks);
  const nameFromView = new Map<string, string>();
  for (const b of allBlocks) {
    if (b.is === "list" && b.word === "types") {
      for (const l of b.lines) {
        if (l.key) {
          const cut = l.text.indexOf(" · ");
          nameFromView.set(l.key, cut > 0 ? l.text.slice(0, cut) : l.text);
        }
      }
    }
  }
  const foundTitle = allBlocks.find((b) => b.is === "text" && b.word.startsWith("clinic.lms_make_by_"));
  const titleFromView = foundTitle?.is === "text" ? foundTitle.text : "";

  const sections: ClinicLmsSectionModel[] = allBlocks.map((b, n) => {
    if (n === 0) {
      return {
        key: `lm-${n}`,
        dataN: n,
        is: "head" as const,
        heading: w(b.word),
        text: titleFromView,
        changeKey: paperKey ? makeKey(desk, {
          id: `change-clinic:${paperKey}`,
          text: w("clinic.change_it"),
          tone: "plain",
          off: blocked,
          press: () => {
            if (blocked) return;
            const b = (job.answer as { beside?: { kind?: ClinicKind; sources?: string[]; all_items?: string[]; dropped_items?: string[]; per_type?: number } } | undefined)?.beside;
            setEdits(job, {
              replacing: paperKey,
              weak_concept: false,
              ...(b?.kind ? { tray: b.kind } : {}),
              ...(b?.dropped_items ? { dropped: [...b.dropped_items] } : {}),
              ...(b?.sources ? { sources: [...b.sources], excluded_sources: [], with_daily: [...b.sources] } : {}),
              ...(typeof b?.per_type === "number" ? { per_type: b.per_type } : {}),
              extra: b?.kind && b.kind !== "wrong_items" && b.all_items ? [...b.all_items] : [],
              tray_drafts: {},
            }, ["make", "paper"]);
          },
        }) : null,
      };
    }
    if (b.is === "list" && b.word === "types" && make.by === "types") {
      return {
        key: `lm-${n}`,
        dataN: n,
        is: "types" as const,
        heading: w("clinic.items_to_make"),
        types: make.types.map((t) => {
          const name = nameFromView.get(t.type) || ITEM_TYPES.find((x) => x.key === t.type)?.label || w("clinic.unknown_type");
          const levels = ([[4, t.d4], [3, t.d3], [2, t.d2], [1, t.d1]] as const)
            .filter(([, cnt]) => cnt > 0)
            .map(([level, cnt]) => w("clinic.level_count", { level, n: cnt }));
          const total = t.d4 + t.d3 + t.d2 + t.d1;
          return { key: t.type, name, levels: levels.length ? levels.join(" · ") : w("clinic.items_n", { n: total }) };
        }),
      };
    }
    if (make.by === "wrong" && n === allBlocks.length - 1) {
      return {
        key: `lm-${n}`,
        dataN: n,
        is: "wrong" as const,
        heading: w("clinic.wrong_to_make"),
        text: w("clinic.lms_make_by_wrong"),
      };
    }
    return {
      key: `lm-${n}`,
      dataN: n,
      is: "text" as const,
      heading: w(b.word),
      text: b.is === "text" ? b.text : "",
    };
  });

  return { is: "lms_make", sections };
}

function buildTrayKeys(job: OpenJob, c: ClinicChooserContent, clearPaper: boolean): ClinicKey[] {
  const { desk } = job;
  const w = (code: string): string => desk.word(code);
  // While a choice waits for its draft the sheet stays the one that he chose from.
  const hard = hardOff(job) || (pendingChooses.has(job) ? "being_kept" : "");
  const switchTo = (nextId: TrayId) => {
    if (hard) return;
    const curId = trayIdOf(job, c);
    if (nextId === curId && !clearPaper) return;
    const drafts = readTrayDrafts(job);
    drafts[curId] = snapshotTray(job, c);
    const saved = drafts[nextId];
    const clear: string[] = [];
    if (clearPaper) clear.push("paper", "replacing");
    const next: Record<string, unknown> = {
      tray: nextId === "weak_concept" ? c.tray : nextId,
      weak_concept: nextId === "weak_concept",
      dropped: saved?.dropped ? [...saved.dropped] : [],
      extra: saved?.extra ? [...saved.extra] : [],
      excluded_sources: saved?.excluded_sources ? [...saved.excluded_sources] : [],
      with_daily: saved?.with_daily ? [...saved.with_daily] : [],
      per_type: saved?.per_type ?? 1,
      more: saved?.more ? { ...saved.more } : {},
      tray_drafts: drafts,
    };
    if (saved?.sources !== undefined) next["sources"] = [...saved.sources]; else clear.push("sources");
    if (saved?.occasion !== undefined) next["occasion"] = saved.occasion; else clear.push("occasion");
    if (saved?.unit !== undefined) next["unit"] = saved.unit; else clear.push("unit");
    if (saved?.words !== undefined) next["words"] = saved.words; else clear.push("words");
    setEdits(job, next, clear);
  };
  return [
    ...CLINIC_KINDS.map((k: ClinicKind) => {
      const active = !c.weak_concept && c.tray === k;
      return makeKey(desk, {
        key: k,
        id: `tray:${k}`,
        text: w(k),
        tone: active ? "main" : "plain",
        pressed: active,
        off: hard,
        press: () => switchTo(k),
      });
    }),
    makeKey(desk, {
      key: "weak",
      id: "weak_concept",
      text: w("weak_concept_key"),
      tone: c.weak_concept ? "main" : "plain",
      pressed: c.weak_concept,
      off: hard,
      press: () => switchTo("weak_concept"),
    }),
  ];
}

function buildChooserModel(job: OpenJob, c: ClinicChooserContent): ClinicModel {
  const { desk } = job;
  const w = (code: string, fill?: Readonly<Record<string, string | number>>): string => desk.word(code, fill);
  if (pendingChooses.has(job)) flushPendingChoose(job);
  const hard = hardOff(job);
  const blocked = pressOff(job);
  const pending = pendingChooses.get(job);

  if (c.focused_paper && !c.replacing) {
    const others = c.standing.filter((s) => s.paper !== c.focused_paper!.paper);
    const older = [...others, ...c.standing_elsewhere.filter((s) => s.paper !== c.focused_paper!.paper)].map((st, i) => buildStandingModel(job, st, 2 + i * 2, "older"));
    return {
      is: "focused",
      topTrays: job.input["paper"] ? null : buildTrayKeys(job, c, true),
      freshKey: job.input["paper"] ? makeKey(desk, {
        id: "fresh-clinic",
        text: w("clinic.fresh"),
        tone: "plain",
        press: () => { void desk.openJob("clinic", job.pupil, { student: job.pupil, day: job.day }); },
      }) : null,
      paper: buildStandingModel(job, c.focused_paper, 1, "current"),
      older,
      others: others.length > 0 && c.focused_paper.standing !== "being_made" && c.focused_paper.standing !== "out" ? {
        heading: w("clinic.standing_list"),
        keys: others.map((o) => makeKey(desk, {
          key: o.paper,
          id: `open-paper:${o.paper}`,
          text: o.source_labels[0] || o.title,
          tone: "plain",
          press: () => openStandingPaper(job, o.paper),
        })),
      } : null,
    };
  }

  const offer = !c.replacing ? desk.offerFor(`student:${job.pupil}`, "clinic_from_wrong") : null;
  const hasClinicOffer = Boolean(offer && offer.rule.startsWith("clinic_from_wrong@"));
  const offerKind = typeof offer?.value["kind"] === "string" ? offer.value["kind"] : "wrong_items";
  const revealed = job.typed.get("revealed") === "yes";
  const blind = Boolean(hasClinicOffer && offer!.blind && !revealed && c.tray === offerKind && !c.weak_concept);

  // One list and one number, whichever tray lies in front: the warning, the tab and what lies behind it say the same.
  const visibleStanding = [...c.standing, ...c.standing_elsewhere].filter((s) => s.paper !== c.replacing?.paper);
  const notices: ClinicNoticeModel[] = [];
  if (c.waiting_clinics > 0 && visibleStanding.length > 0) notices.push({ key: "warn-wait", warn: true, status: true, text: w("clinic.waiting_warn", { n: visibleStanding.length }) });
  if (!c.has_lms_number) notices.push({ key: "no-lms", warn: false, status: false, text: w("clinic.no_lms_number") });
  if (c.replacing) notices.push({ key: "rep-note", warn: false, status: false, text: w("clinic.replacing_note", { title: c.replacing.title }) });

  let idx = 0;
  const trays = !c.replacing ? {
    dataN: idx++,
    keys: buildTrayKeys(job, c, false),
    hardestNote: c.without_hardest ? w("clinic.hardest_excluded") : null,
  } : null;

  const waitingWord = pending ? "being_made_ready" : (!job.ready ? "being_made_ready" : (holdReason(job) || null));

  if (blind) {
    return {
      is: "chooser",
      title: c.title,
      replacing: c.replacing !== null,
      waiting: waitingWord,
      moment: null,
      notices,
      trays,
      blind: {
        dataN: idx++,
        heading: w("choose_first"),
        fillKey: makeKey(desk, {
          id: "reveal-proposal",
          text: w("fill"),
          tone: "main",
          off: blocked,
          press: () => {
            if (blocked) return;
            job.typed.set("revealed", "yes");
            const propKind = typeof offer!.value["kind"] === "string" && (CLINIC_KINDS as readonly string[]).includes(offer!.value["kind"])
              ? (offer!.value["kind"] as ClinicKind)
              : c.tray;
            const propSources = Array.isArray(offer!.value["sources"])
              ? offer!.value["sources"].filter((x): x is string => typeof x === "string")
              : undefined;
            const propItems = Array.isArray(offer!.value["items"])
              ? new Set(offer!.value["items"].filter((x): x is string => typeof x === "string"))
              : null;
            const propDropped = propItems
              ? c.items.filter((x) => (!propSources || propSources.includes(x.sitting)) && !propItems.has(x.key)).map((x) => x.key)
              : [];
            job.set({
              tray: propKind,
              weak_concept: false,
              ...(propSources ? { sources: propSources, excluded_sources: [] } : {}),
              dropped: propDropped,
            });
          },
        }),
      },
      primaryBar: null,
      searchFailed: null,
      weakUnits: null,
      missingWrong: null,
      lmsChoices: null,
      current: null,
      older: visibleStanding.map((st, i) => buildStandingModel(job, st, idx + 1 + i * 2, "older")),
      standing: [],
      items: null,
      sources: null,
      occasion: { dataN: idx, heading: "", keys: [] },
      beingRead: false,
      searchStatus: null,
    };
  }

  const droppedSet = liveDroppedSet(job, c);
  const liveKeptItems = c.items.filter((x) => !droppedSet.has(x.key)).map((x) => x.key);
  const liveDroppedItems = c.items.filter((x) => droppedSet.has(x.key)).map((x) => x.key);
  const hasUnchosenItems = c.items.length > 0 || liveKeptItems.length > 0;
  const takeOff = pending
    ? "being_kept"
    : (hard || (leavesSheet(job, c) ? "being_made_ready" : "") || (liveKeptItems.length === 0 ? "clinic_empty" : ""));
  const takeWaiting = pending || (!job.ready && !hard) ? "being_made_ready" : undefined;
  const primaryBar = (hasUnchosenItems || c.replacing) ? {
    dataN: idx++,
    takeKey: makeKey(desk, {
      id: "take-clinic",
      text: w("clinic.take_n", { n: liveKeptItems.length }),
      tone: "main",
      off: takeOff,
      ...(takeWaiting ? { waiting: takeWaiting } : {}),
      press: () => {
        if (takeOff) return;
        settledNow(job);
        const payload: ChoosePayload = {
          items: liveKeptItems,
          dropped: liveDroppedItems,
          sources: c.weak_concept ? [] : c.selected_sources,
          types: [...new Set(c.items.filter((x) => !droppedSet.has(x.key)).map((x) => x.type).filter(Boolean))],
        };
        if (!job.ready) {
          queuePendingChoose(job, c, payload);
          return;
        }
        sendChooseClinic(job, c, payload);
      },
    }),
    cancelKey: c.replacing ? makeKey(desk, {
      id: "cancel-change",
      text: w("clinic.cancel_change"),
      tone: "plain",
      off: hard,
      press: () => {
        if (hard) return;
        clearPendingChoose(job);
        setEdits(job, {
          dropped: [], extra: [], excluded_sources: [], with_daily: [], per_type: 1, more: {}, tray_drafts: {},
        }, ["replacing", "sources", "occasion", "unit", "words", "title"]);
      },
    }) : null,
  } : null;

  const searchFailed = c.search_state === "failed" ? {
    dataN: idx++,
    heading: w("clinic.bank_no_answer"),
    searchAgainKey: makeKey(desk, {
      id: "search-again",
      text: w("clinic.search_again"),
      tone: "main",
      off: blocked,
      press: () => { if (!blocked) void job.ask(true); },
    }),
  } : null;

  const weakUnits = c.weak_concept ? {
    dataN: idx++,
    heading: w("clinic.search_by_unit"),
    unitKeys: c.units.map((u) => makeKey(desk, {
      key: u.key,
      id: `unit:${u.key}`,
      text: u.title,
      tone: c.unit === u.key ? "main" : "plain",
      pressed: c.unit === u.key,
      off: pending ? "being_kept" : "",
      press: () => { if (!pending) job.set({ unit: u.key, dropped: [], extra: [] }); },
    })),
    emptyText: c.units.length === 0 ? w("clinic.unit_items_none") : null,
    unmappedNote: c.weak_unit_unmapped ? w("clinic.unit_no_lms_map") : null,
  } : null;

  const missingWrong = c.missing_wrong_numbers.length > 0 ? {
    dataN: idx++,
    rows: c.missing_wrong_numbers.map((g) => ({
      key: g.sitting,
      title: w("clinic.not_in_bank", { numbers: g.numbers.join(", ") }),
      label: g.label,
      reason: !g.can_lms_make && g.lms_reason ? w(g.lms_reason) : null,
      chooseKey: g.can_lms_make ? makeKey(desk, {
        id: `choose-lms:${g.sitting}`,
        text: w("clinic.lms_makes_whole"),
        tone: "plain",
        off: blocked,
        press: () => {
          if (blocked) return;
          sendChooseClinic(job, c, {
            items: [], dropped: [], sources: [g.sitting], types: [],
            title: `${c.title} ${g.label}`.trim(),
            carried: [],
          });
        },
      }) : null,
    })),
  } : null;

  const lmsChoices = c.search_state === "ok" && c.can_choose_lms_sources.length > 0 ? {
    dataN: idx++,
    heading: w("lms_picks", { n: c.per_type }),
    rows: c.can_choose_lms_sources.map((g) => ({
      key: g.sitting,
      title: g.label,
      countText: w("clinic.types_n", { n: g.count }),
      reason: !g.can_lms_make && g.lms_reason ? w(g.lms_reason) : null,
      chooseKey: g.can_lms_make ? makeKey(desk, {
        id: `choose-lms:${g.sitting}`,
        text: w("clinic.choose_for_lms"),
        tone: "main",
        off: blocked,
        press: () => {
          if (blocked) return;
          sendChooseClinic(job, c, {
            items: [], dropped: [], sources: [g.sitting], types: g.types, section: g.section,
            title: `${c.title} ${g.label}`.trim(),
            carried: [],
          });
        },
      }) : null,
    })),
  } : null;

  const older = visibleStanding.map((st) => {
    const m = buildStandingModel(job, st, idx, "older");
    idx += 2;
    return m;
  });
  const standing = older;

  // While the choice rests he may still strike: the choice takes it over.
  const resting = restingChoice(job);
  // Without a draft that can be read the choice could not go again once it is taken back: then it stays as it is.
  const settingOff = hard || (pending ? "being_kept" : ""), itemHardOff = resting ? (job.reading ? "reading_lms" : job.why) : settingOff;
  const toggleItem = (k: string): void => {
    if (itemHardOff) return;
    const cur = liveDroppedSet(job, c);
    if (cur.has(k)) cur.delete(k); else cur.add(k);
    if (resting) amendResting(job, c, resting.tap, cur); else job.set({ dropped: [...cur] });
  };
  let livePaperPos = 0;
  const entries: ClinicChoiceItemModel[] = c.items.map((x: ClinicItemView) => {
    const isDropped = droppedSet.has(x.key);
    const itemNumber = x.source_number ? x.source_number : null;
    const numShown = itemNumber ?? x.number_label;
    const paperNumber = isDropped ? null : ++livePaperPos;
    const label = numShown ? `${w("item_n", { n: numShown })} · ${x.label}` : x.label;
    const reason = c.weak_concept
      ? w("clinic.weak_reason")
      : c.tray === "similar_items"
        ? w("clinic.similar_reason", { item: x.type_label || x.label })
        : c.tray === "retest"
          ? w("clinic.retest_reason", { item: x.type_label || x.label })
          : (x.day && x.items_total > 0 ? w("clinic.wrong_reason", { day: x.day, wrong: x.items_wrong, total: x.items_total }) : w("clinic.wrong_reason_plain"));
    const facts = itemFacts(desk, x);
    const takeKey = makeKey(desk, {
      id: `take:${x.key}`,
      text: w(isDropped ? "clinic.take_back_in" : "take_out"),
      tone: isDropped ? "main" : "plain",
      pressed: !isDropped,
      off: itemHardOff,
      press: () => toggleItem(x.key),
    });
    const none = x.more_left === 0, moreKey = x.more_left !== undefined && x.for_answer ? makeKey(desk, {
      id: `more:${x.key}`,
      text: w(none ? "clinic.no_more" : "clinic.more"),
      tone: "plain",
      off: settingOff || (none ? "clinic.no_more" : ""),
      press: () => { if (!settingOff && !none) { const more = liveMore(job); job.set({ more: { ...more, [x.for_answer]: Math.min(20, (more[x.for_answer] ?? 0) + 1) } }); } },
    }) : null;
    return {
      key: x.key,
      itemNumber,
      paperNumber,
      picture: desk.transport.card(x.key),
      name: x.label,
      label,
      reason,
      facts,
      ...(x.met ? { met: x.met } : {}),
      dropped: isDropped,
      ...(moreKey ? { moreKey } : {}),
      ...(itemHardOff ? { off: itemHardOff, offText: w(itemHardOff) } : {}),
      takeKey,
    };
  });
  const livePerType = typeof job.edits["per_type"] === "number" ? (job.edits["per_type"] as number) : c.per_type;
  const items: ClinicItemsSectionModel | null = (!c.weak_unit_unmapped && c.search_state !== "failed") ? {
    dataN: idx++,
    heading: w("items"),
    count: liveKeptItems.length,
    perTypeKeys: (c.tray !== "wrong_items" && !c.weak_concept) ? [
      makeKey(desk, {
        id: "per-type-plus",
        text: w("clinic.plus_one"),
        tone: "plain",
        off: settingOff || (livePerType >= 20 ? "clinic_empty" : ""),
        press: () => { if (!settingOff && livePerType < 20) job.set({ per_type: Math.min(20, livePerType + 1) }); },
      }),
      ...(livePerType > 1 ? [makeKey(desk, {
        id: "per-type-minus",
        text: w("clinic.minus_one"),
        tone: "plain",
        off: settingOff,
        press: () => { if (!settingOff) job.set({ per_type: Math.max(1, livePerType - 1) }); },
      })] : []),
    ] : [],
    cards: entries.map((e): ItemCard => ({
      key: e.key,
      label: e.label,
      reason: e.reason,
      facts: e.facts,
      met: e.met,
      ...(e.off ? { off: e.off } : {}),
    })),
    entries,
    cardWords: ["clinic.take_back_in", "take_out"],
    emptyWord: "clinic.search_empty",
    droppedSet,
    blocked: Boolean(itemHardOff),
    take: toggleItem,
    split: c.split.length > 1 ? {
      heading: w("clinic.split_proposed", { max: SPLIT_ABOVE }),
      keys: c.split.map((sg) => makeKey(desk, {
        key: sg.section || "other",
        id: `split:${sg.section}`,
        text: w("clinic.split_one", { section: sg.section_title || w("clinic.unknown_section"), n: sg.items.length }),
        tone: "plain",
        off: blocked,
        press: () => {
          if (blocked) return;
          sendChooseClinic(job, c, {
            items: sg.items, dropped: [], sources: c.selected_sources, types: c.selected_types,
            section: sg.section, title: `${c.title} ${sg.section_title || ""}`.trim(),
          });
        },
      })),
    } : null,
  } : null;

  let sources: { dataN: number; heading: string; emptyText: string | null; rows: readonly ClinicSourceRowModel[] } | null = null;
  if (!c.weak_concept) {
    const state1Regular = c.sources.filter((s) => s.standing_state === "none");
    const state1Daily = c.daily_sources.filter((s) => s.standing_state === "none");
    if (state1Regular.length === 0 && state1Daily.length === 0 && c.standing.every((s) => s.paper === c.replacing?.paper)) {
      sources = { dataN: idx++, heading: w("clinic.sources"), emptyText: w("clinic.no_sources"), rows: [] };
    } else if (state1Regular.length > 0 || state1Daily.length > 0) {
      sources = {
        dataN: idx++,
        heading: w("clinic.sources"),
        emptyText: null,
        rows: [
          ...state1Regular.map((s) => ({
            key: s.sitting,
            cls: s.selected ? "on" : "",
            button: makeKey(desk, {
              id: `source:${s.sitting}`,
              text: s.label,
              tone: s.selected ? "main" : "plain",
              pressed: s.selected,
              off: settingOff,
              press: () => {
                if (settingOff) return;
                if (Array.isArray(job.edits["sources"])) {
                  const next = new Set(job.edits["sources"] as string[]);
                  if (s.selected) next.delete(s.sitting); else next.add(s.sitting);
                  const ex = new Set((job.edits["excluded_sources"] as string[] | undefined) ?? []);
                  ex.delete(s.sitting);
                  job.set({ sources: [...next], excluded_sources: [...ex] });
                } else {
                  const cur = new Set((job.edits["excluded_sources"] as string[] | undefined) ?? []);
                  // An older test that the clinic did not begin with: from here on his choice is the whole list.
                  if (!s.selected && !cur.delete(s.sitting)) { job.set({ sources: [...c.selected_sources, s.sitting], excluded_sources: [...cur] }); return; }
                  if (s.selected) cur.add(s.sitting);
                  setEdits(job, { excluded_sources: [...cur] }, ["sources"]);
                }
              },
            }),
            name: s.label,
            about: `${sourceReason(desk, s)}${s.is_own ? ` · ${w("clinic.no_test_number")}` : ""}`,
            meta: `${sourceReason(desk, s)}${s.is_own ? ` · ${w("clinic.no_test_number")}` : ""}`,
          })),
          ...state1Daily.map((s) => ({
            key: s.sitting,
            cls: s.selected ? "on" : "daily",
            button: makeKey(desk, {
              id: `daily:${s.sitting}`,
              text: w(s.selected ? "clinic.remove_daily_test" : "clinic.add_daily_test"),
              tone: s.selected ? "main" : "plain",
              pressed: s.selected,
              off: settingOff,
              press: () => {
                if (settingOff) return;
                const cur = new Set((job.edits["with_daily"] as string[] | undefined) ?? []);
                if (s.selected) cur.delete(s.sitting); else cur.add(s.sitting);
                const ex = new Set((job.edits["excluded_sources"] as string[] | undefined) ?? []);
                ex.delete(s.sitting);
                if (Array.isArray(job.edits["sources"])) {
                  const next = new Set(job.edits["sources"] as string[]);
                  if (s.selected) next.delete(s.sitting); else next.add(s.sitting);
                  job.set({ sources: [...next], with_daily: [...cur], excluded_sources: [...ex] });
                } else {
                  setEdits(job, { with_daily: [...cur], excluded_sources: [...ex] }, ["sources"]);
                }
              },
            }),
            name: s.label,
            about: sourceReason(desk, s),
            meta: `${s.label} · ${sourceReason(desk, s)}${!s.selected ? ` · ${w("clinic.daily_test_excluded")}` : ""}`,
          })),
        ],
      };
    }
  }

  const occasion = {
    dataN: idx++,
    heading: w("clinic.occasion"),
    keys: CLINIC_OCCASIONS.map((o) => makeKey(desk, {
      key: o,
      id: `occasion:${o}`,
      text: w(o === "weak_concept" ? "clinic.occasion_weak" : o),
      tone: c.occasion === o ? "main" : "plain",
      pressed: c.occasion === o,
      off: pending ? "being_kept" : "",
      press: () => { if (!pending) job.set({ occasion: o }); },
    })),
  };

  const searchStatus = ((c.tray !== "wrong_items" || c.weak_concept || c.missing_types.length > 0 || c.has_attempts_gap) && c.search_state !== "failed" && !c.weak_unit_unmapped) ? {
    dataN: idx++,
    heading: w("clinic.search_status"),
    metText: metWordText(desk, c),
    metLeftOut: c.met_left_out > 0 ? w("clinic.met_left_out", { n: c.met_left_out }) : null,
    readTodayKey: c.has_lms_number ? makeKey(desk, {
      id: "read-today",
      text: w("read_today"),
      tone: "plain",
      off: blocked,
      press: () => {
        if (blocked) return;
        void desk.read(job.pupil, true);
        if (c.has_attempts_gap) runOneShot(job, { read_tests_fill: true });
      },
    }) : null,
    missing: c.missing_types.length > 0 ? {
      heading: w("clinic.missing_types"),
      lines: c.missing_types.map((t) => ({
        key: t.type,
        text: `${t.name || w("clinic.unknown_type")} (${typeof t.items === "number" ? w("clinic.items_n", { n: t.items }) : w("clinic.count_unknown")})`,
        note: t.fetchable ? null : ` · ${w("clinic.missing_unit_note")}`,
      })),
      fetchKey: c.fetchable_types.length > 0 ? makeKey(desk, {
        id: "fetch-50",
        text: w("fetch_n", { n: FETCH }),
        tone: "main",
        off: blocked,
        press: () => { if (!blocked) runOneShot(job, { fetch_types: c.fetchable_types }); },
      }) : null,
    } : null,
  } : null;

  return {
    is: "chooser",
    title: c.title,
    replacing: c.replacing !== null,
    waiting: waitingWord,
    moment: resting ? {
      count: resting.count,
      backKey: makeKey(desk, { id: "choice-back", text: w("clinic.take_back"), tone: "plain", press: () => desk.takeBack() }),
      printKey: resting.count > 0 ? calmly(job, makeKey(desk, { id: "print-now", text: w("clinic.go_print"), tone: "main", press: () => printAfter(job, resting.tap) })) : null,
    } : null,
    notices,
    trays,
    blind: null,
    primaryBar,
    searchFailed,
    weakUnits,
    missingWrong,
    lmsChoices,
    current: null,
    older,
    standing,
    items,
    sources,
    occasion,
    beingRead: isUnderWay(readingOf(desk, job.pupil)),
    searchStatus,
  };
}

/** One plain typed object with every state, card, key, off reason, word and press callback for `clinic`. */
export function model(o: OpenJob): ClinicModel | null {
  handleStandingRefusal(o);
  followPrint(o);
  const ans = o.answer;
  if (!ans || o.reading) return null;
  if (ans.recipient === "lms:clinic") return buildLmsMakeModel(o);
  const content = ans.content as unknown as ClinicChooserContent | undefined;
  if (!content || !("tray" in content)) {
    return {
      is: "error",
      title: o.desk.word("clinic.bank_no_answer"),
      searchAgain: makeKey(o.desk, {
        id: "search-again",
        text: o.desk.word("clinic.search_again"),
        tone: "main",
        press: () => { void o.ask(true); },
      }),
    };
  }
  return buildChooserModel(o, content);
}
