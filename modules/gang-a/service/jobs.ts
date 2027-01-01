/**
 * The view of a job. Which jobs there are stands in the registry of the contract; this file knows none of them.
 * Facts of the store are read here. Facts of the LMS, a PC or a file come from the runner alone (`OpAnswers`),
 * because this process calls no edu-ops; until somebody answers there, the job says that a fact is missing.
 * No page waits for the LMS (contract R58): it is answered with what is known and the code `reading`, and hears when the rest is there.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { canonical } from "../contract/canonical.ts";
import { baseDigest } from "../contract/effect/approval.ts";
import { bytesOf, draftOf, drawn } from "../contract/job/drawn.ts";
import { gather, KEPT_MS, Readings, screenOnly, screenOnlyReads, type Gathered, type Sources } from "../contract/job/gather.ts";
import { besideOf, READ_FAILED, type Call, type Draft, type Facts, type JobKind, type Read } from "../contract/job/kind.ts";
import { jobOf } from "../contract/job/registry.ts";
import type { JobAnswer, jobAsk } from "../contract/messages/api.ts";
import type { Drawn } from "../contract/messages/context.ts";
import type { Press } from "../contract/messages/press.ts";
import type { OpId, Outcome } from "../contract/ops/table.ts";
import { BYTES, cutBytes } from "../contract/bounds.ts";
import { storeRef } from "../contract/keys.ts";
import { evidenceFailed, evidenceOf, evidenceSchema, type BookRow, type EvidenceReading, type PrestudyReading } from "../contract/rules/evidence.ts";
import { dayIn } from "../contract/store/making.ts";
import type { StoredObject } from "../contract/store/memory.ts";
import type { JobKindId } from "../contract/vocabulary.ts";
import type { Answers as OfRunner } from "../runner/ask.ts";
import { Answers, Seen } from "./answers.ts";
import { fillInput } from "./inputs.ts";
import { StoreAway, type Store, type StoreRead, type StoreReadAnswer } from "./store.ts";
import { Views } from "./views.ts";

export interface OpAnswers {
  /** One reading of edu-ops, and what it means. Null: there is nobody to ask. */
  ask(call: Call): Promise<Outcome | null>;
  /** Facts that a job wants and names no read for, by name: rendered files, the printers that were found. */
  others(job: string, input: unknown): Promise<Record<string, unknown>>;
  /** The results of a pupil into the store (contract R57), pictures, and waking the runner when an effect is requested. Left out: nobody reads, shows or wakes them. */
  results?: OfRunner["results"]; films?: OfRunner["films"]; picture?: OfRunner["picture"]; wake?: OfRunner["wake"];
}
export const nobodyAnswers: OpAnswers = { ask: () => Promise.resolve(null), others: () => Promise.resolve({}) };

/** The input or the edits do not have the form this job wants. */
export class BadAsk extends Error { constructor(readonly field: string) { super(field); } }
function fits<T>(schema: z.ZodType<T>, value: unknown, where: string): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new BadAsk([where, ...(r.error.issues[0]?.path ?? [])].join("."));
  return r.data;
}

/** An answer that comes so soon saves the page the second question. */
const SOON_MS = 50;
/** How long a homework check waits for the evidence searches before falling back to evidenceFailed. */
const EVIDENCE_TIMEOUT_MS = 3_000;
/** Why a reading failed is told once, to whoever asks next; nobody asks for ever. */
const FAILED = 200;
/** R97: open views that showed films, remembered per pupil so a later film reading wakes them. */
const FILM_VIEWS = 8, FILM_PUPILS = 40;
/** The facts that come from no reading, asked for like one: in the same line, kept in the same way. */
const OTHERS = "others";
class Miss extends Error {}
/**
 * Verdicts of his, and his word on an effect that has not begun: every reading stands after them. They write in our own store alone, and nothing
 * there that a kept answer was made from: the state of an answer, a section, a homework or a stuck point, the marks of a test and that its paper
 * is marked, while a print is read from the items, numbers and title of a paper. Every view reads the store anew, and a text of ours that goes
 * into a question is part of what its answer is kept by, so a question that a verdict changes is asked anew. The end of an effect that he
 * cancels is told as any other. Most of them name no pupil, and would throw away the readings of all.
 */
export const LEAVES_READINGS: ReadonlySet<unknown> = new Set<Press["do"]>(["judge_item", "judge_section", "check_homework", "uncheck_homework", "mark_answers", "mark_paper", "ask_stuck", "close_stuck", "cancel", "still_yes"]);
const paths = (c: Call): string[] => Object.values(c.input).filter((v): v is string => typeof v === "string" && v.startsWith("/"));
const studentOf = (input: unknown): string => { const s = (input as Readonly<Record<string, unknown>>)["student"]; return typeof s === "string" ? s : ""; };
const teacherOf = (input: unknown): string => { const t = (input as Readonly<Record<string, unknown>>)["teacher"]; return typeof t === "string" ? t : ""; };

const objectCacheKey = (type: string, key: string): string => `${type.length}:${type}:${key}`;
const fnCacheKey = (name: string, args: Record<string, unknown>): string => `${name.length}:${name}:${canonical(args)}`;

/** Evaluates a dynamic `args(facts)` or `key(facts)` only when every earlier read it touches is already settled; null: not yet. */
function ready<T>(
  fn: (facts: Facts) => T,
  facts: Facts,
  settled: ReadonlySet<string>,
  earlierNames: ReadonlySet<string>,
): { is: T } | null {
  let missed = false;
  const proxy = new Proxy(facts, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && earlierNames.has(prop) && !settled.has(prop)) { missed = true; return undefined; }
      return Reflect.get(target, prop, receiver);
    },
    has(target, prop) {
      if (typeof prop === "string" && earlierNames.has(prop) && !settled.has(prop)) { missed = true; return false; }
      return Reflect.has(target, prop);
    },
    ownKeys(target) {
      for (const name of earlierNames) if (!settled.has(name)) { missed = true; break; }
      return Reflect.ownKeys(target);
    },
  });
  try {
    const is = fn(proxy);
    return missed ? null : { is };
  } catch {
    return null;
  }
}

async function getMany(store: Store, ids: readonly { type: string; key: string }[]): Promise<readonly (StoredObject | null)[]> {
  if (ids.length === 0) return [];
  if (ids.length > 1 && store.read) {
    const answers = await store.read(ids.map(({ type, key }) => ({ op: "get" as const, type, key })));
    return answers.map((a) => { if (!a.ok) throw a.error; return a.value as StoredObject | null; });
  }
  return Promise.all(ids.map(({ type, key }) => store.get(type, key)));
}

/** Prefetches independent store reads for one `#read` opening in dependency waves; never lives past that opening. */
class ReadSession {
  readonly #objects = new Map<string, StoreReadAnswer>();
  readonly #fns = new Map<string, StoreReadAnswer>();
  #warmed = false;
  constructor(readonly store: Store) {}

  async warm(reads: readonly Read[]): Promise<void> {
    if (this.#warmed || !this.store.read) return;
    this.#warmed = true;
    const run = async (batch: readonly StoreRead[]): Promise<void> => {
      if (batch.length === 0) return;
      // A list that dies whole says of each of its reads what that read alone would say: gather knows which of them may fail.
      const answers = await this.store.read!(batch).catch((error: unknown) => batch.map((): StoreReadAnswer => ({ ok: false, error })));
      for (let i = 0; i < batch.length; i++) {
        const r = batch[i]!, a = answers[i]!;
        if (r.op === "get") this.#objects.set(objectCacheKey(r.type, r.key), a);
        else this.#fns.set(fnCacheKey(r.name, r.parameters), a);
      }
    };
    const staticBatch: StoreRead[] = [];
    for (const r of reads) {
      if (r.from === "object") staticBatch.push({ op: "get", type: r.type, key: r.key });
      else if (r.from === "store" && typeof r.args !== "function") staticBatch.push({ op: "fn", name: r.fn, parameters: r.args });
    }
    await run(staticBatch);
    for (let wave = 0; wave < reads.length; wave++) {
      const facts: Record<string, unknown> = {}, settled = new Set<string>(), earlier = new Set<string>(), pending: StoreRead[] = [];
      for (const r of reads) {
        if (r.from === "object") {
          const hit = this.#objects.get(objectCacheKey(r.type, r.key));
          if (hit?.ok) { facts[r.name] = hit.value; settled.add(r.name); }
        } else if (r.from === "store") {
          if (typeof r.args !== "function") {
            const hit = this.#fns.get(fnCacheKey(r.fn, r.args));
            if (hit?.ok) { facts[r.name] = hit.value; settled.add(r.name); }
          } else {
            const args = ready(r.args, facts, settled, earlier);
            if (args !== null) {
              const hit = this.#fns.get(fnCacheKey(r.fn, args.is));
              if (hit) { if (hit.ok) { facts[r.name] = hit.value; settled.add(r.name); } }
              else pending.push({ op: "fn", name: r.fn, parameters: args.is });
            }
          }
        } else if (r.from === "object_of") {
          // One object leads to the next (R93): what is known of all chains at once is one list, not one process for each link.
          const key = ready(r.key, facts, settled, earlier);
          if (key?.is === null) { facts[r.name] = null; settled.add(r.name); }
          else if (key) {
            const hit = this.#objects.get(objectCacheKey(r.type, key.is));
            if (hit) { if (hit.ok) { facts[r.name] = hit.value; settled.add(r.name); } }
            else pending.push({ op: "get", type: r.type, key: key.is });
          }
        }
        earlier.add(r.name);
      }
      if (pending.length === 0) break;
      await run(pending);
    }
  }
  object(type: string, key: string): Promise<StoredObject | null> {
    const hit = this.#objects.get(objectCacheKey(type, key));
    if (!hit) return this.store.get(type, key);
    return hit.ok ? Promise.resolve(hit.value as StoredObject | null) : Promise.reject(hit.error);
  }
  fn(name: string, args: Record<string, unknown>): Promise<unknown> {
    const hit = this.#fns.get(fnCacheKey(name, args));
    if (!hit) return this.store.fn(name, args);
    return hit.ok ? Promise.resolve(hit.value) : Promise.reject(hit.error);
  }
}

/** The job with one read more, when it wants facts that it names no read for. */
function whole(j: JobKind): JobKind {
  const shape = j.facts instanceof z.ZodObject ? (j.facts.shape as Record<string, z.ZodType>) : {}, wants = Object.keys(shape).filter((k) => !shape[k]!.safeParse(undefined).success);
  return { ...j, reads: (input, dir, edits) => {
    const reads = j.reads(input, dir, edits), named = new Set(reads.map((r) => r.name));
    return wants.every((k) => named.has(k)) ? reads : [...reads, { name: OTHERS, from: "op", call: { op: OTHERS as OpId, input: { job: j.id, input } } }];
  } } as JobKind;
}
const flat = ({ [OTHERS]: others, ...facts }: Facts): Facts => ({ ...facts, ...(others as Facts | undefined) });

export interface JobsParts {
  store: Store; ops: OpAnswers; now: () => number; /** Where a reading may put its files; each has a directory of its own while it lasts. */ dir: string;
  /** The event `job`, with the input as the page gave it. */
  ready?: (kind: JobKindId, input: Record<string, unknown>) => void;
  /** Row of results.json for a pupil (R57, R94), or null when never read. */
  results?: (student: string) => EvidenceReading | null;
  /** Entry of prestudy.json for a pupil (R97), or null when never read. */
  prestudy?: (student: string) => PrestudyReading | null;
  /** Tests only: time limit for evidence searches (default 3,000 ms). */
  evidenceTimeoutMs?: number;
}
interface Begun { id: string; raw: Record<string, unknown>; j: JobKind; edits: unknown; dirs: Set<string>; sources: Sources; done: PromiseWithResolvers<void>; emptied: number; /** What the other side answered to this reading, by its key. */ heard: Heard; there?: boolean; failed?: string; toldReading: boolean }
type Heard = Map<string, Outcome>;

export class Jobs {
  readonly answers: Answers; readonly seen = new Seen(); readonly views = new Views();
  readonly #readings: Readings;
  readonly #begun = new WeakMap<object, Begun>(); readonly #open = new Map<string, Begun>();
  readonly #failed = new Map<string, string>();
  /**
   * One-shot delivery for finished readings that hold uncached ops (`item_bank.fill`, `read.tests_fill`), never screen-only facts (R61). Only
   * what the other side answered: the store is asked anew, since he goes on writing while it is read.
   */
  readonly #done = new Map<string, { at: number; student: string; heard: Heard }>();
  /** Answers on their way that serve whoever asks the same meanwhile, by what they are kept by. */
  readonly #asking = new Map<string, { emptied: number; o: Promise<Outcome> }>();
  readonly #filmViews = new Map<string, Map<string, { kind: JobKindId; input: Record<string, unknown> }>>();
  #n = 0;
  constructor(readonly o: JobsParts) {
    this.answers = new Answers(o.now);
    rmSync(o.dir, { recursive: true, force: true });
    this.#readings = new Readings({ now: o.now, dir: () => join(o.dir, `view-${process.pid}-${++this.#n}`), ready: (_job, input) => void this.#ready(input as object) });
  }

  /** Null when no job has this name. */
  async view(kind: string, ask: z.infer<typeof jobAsk>, /** Who asks, by the login; a job that wants `teacher` gets this one, whatever the page says. */ teacher = ""): Promise<JobAnswer | null> {
    const j = jobOf(kind), { store } = this.o;
    if (!j) return null;
    // What a refusal is about is named: an item by what he calls it, where it was shown or is kept.
    const none = async (code: string, items: readonly string[] = []): Promise<JobAnswer> => {
      const lines = await Promise.all(items.slice(0, 40).map(async (key) => ({ text: this.seen.shown(key)?.label ?? String((await store.get("item", key).catch(() => null))?.props["label"] ?? `Item ${key}`), key })));
      return { job: j.id, view: { title: j.id, pages: [{ blocks: lines.length ? [{ is: "list", word: "items", lines }] : [] }], presses: [] }, digest: "", base: "", content: {}, recipient: "", code };
    };
    const shape = j.input instanceof z.ZodObject ? (j.input.shape as Record<string, unknown>) : {}, given = teacher && "teacher" in shape ? { ...ask.input, teacher } : ask.input;
    const filled = await fillInput(j, given, store);
    if ("code" in filled) return none(filled.code);
    const input = fits(j.input, filled.input, "input") as object, edits = fits(j.edits, ask.edits, "edits");

    const got = await this.#read(j, ask.input, input, edits, ask.again === true);
    if (got.is === "none") return none(got.code);
    const read = j.facts.safeParse(got.facts), reading = got.is === "reading";
    // Why there are no such facts, when whoever was asked could say it.
    if (!read.success) { const { refused: why, items } = got.facts as { refused?: unknown; items?: string[] }; return none(reading ? "reading" : typeof why === "string" ? why : "not_known_yet", items); }

    const d = draftOf(j, input, read.data, edits) as Draft<Record<string, unknown>>, base = baseDigest(d.base), view = j.view(d as Draft<never>, ask.size);
    const unkept = screenOnlyReads(j, input, "/view", edits, got.facts), secret = unkept.length > 0;
    const b = besideOf(j, d, read.data, reading);
    if ((b.beside as { evidence?: { films?: unknown } } | undefined)?.evidence?.films !== undefined) this.#keepFilmView(studentOf(input), j.id, ask.input);
    const common = { job: j.id, base, content: d.content, recipient: d.recipient, ...(secret ? { screen_only: true as const } : {}), ...(b.beside ? { beside: b.beside } : {}) };
    const { sees, ...bare } = j.press(input, d as Draft<never>, read.data), isEffect = "kind" in bare && "recipient" in bare;
    // What the LMS has is not in it yet: he may read it, and nothing of it can be approved.
    // Carry the revision of the record that this reading actually shows, never a newer stream revision.
    if (reading) {
      const parsed = sees.map((id) => ({ id, type: id.slice(0, id.indexOf(":")), key: id.slice(id.indexOf(":") + 1) }));
      const heldRev = new Map<string, string>();
      const missing: { id: string; type: string; key: string }[] = [];
      for (const s of parsed) {
        const held = Object.values(read.data as Record<string, unknown>).find((v) => v !== null && typeof v === "object" && "key" in v && "revision" in v && (v as { key: unknown }).key === s.key) as { revision: string } | undefined;
        if (held) heldRev.set(s.id, held.revision);
        else missing.push(s);
      }
      const fetched = await getMany(store, missing);
      for (let idx = 0; idx < missing.length; idx++) heldRev.set(missing[idx]!.id, fetched[idx]?.revision ?? "");
      const readSaw = Object.fromEntries(parsed.map((s) => [s.id, heldRev.get(s.id) ?? ""]));
      return { ...common, digest: "", view: { ...view, presses: view.presses.map((p) => ({ ...p, off: "reading" })) }, saw: readSaw, code: "reading" };
    }
    const parsedSees = sees.map((id) => ({ id, type: id.slice(0, id.indexOf(":")), key: id.slice(id.indexOf(":") + 1) }));
    const seeObjects = await getMany(store, parsedSees);
    const objects = parsedSees.map((s, idx) => [s.id, seeObjects[idx]!] as const);
    // The one text that is kept field by field in our own store has a bound of its own there.
    const writing = objects.find(([id]) => id.startsWith("cism_week:"))?.[1]?.props["fields"];
    const digest = drawn(j, input, read.data, edits, ask.size).digest, press = { ...bare, ...(isEffect ? { digest, base } : {}) };
    // Only an approval is derived a second time; nothing else is kept, least of all an answer to an item (R61).
    if (isEffect) this.views.keep(press, { job: j, input: given, facts: Object.fromEntries(Object.entries(read.data as Facts).filter(([name]) => !unkept.includes(name))), edits, size: ask.size });
    return { ...common, view, digest, press, saw: Object.fromEntries(objects.map(([id, o]) => [id, o?.revision ?? ""])), ...(isEffect || writing !== undefined ? { bytes: bytesOf(d, sees, writing) } : {}), ...(b.code ? { code: b.code } : {}) };
  }

  /**
   * The draft behind his press, derived anew (contract R34): what the other side said is the answer he was shown, what our own store
   * says is read again. So a guess that came in between is found, whatever the page knows of it. An answer that was kept nowhere is asked
   * for again.
   */
  readonly draft = async (p: Press): Promise<Drawn | null> => {
    this.#justRead = null;
    const v = this.views.find(p);
    if (!v) return null;
    const filled = await fillInput(v.job, v.input, this.o.store), input = "input" in filled ? v.job.input.safeParse(filled.input) : null;
    if (!input?.success) return null;
    const asked = new Map<string, Promise<unknown>>(), facts = await this.#anew(v, input.data as object, v.edits, asked);
    if (!facts) return null;
    this.#justRead = { tap: p.tap, input: input.data as object, asked };
    const now = v.job.facts.safeParse(facts), size = p.device === "phone" ? "phone" : "pc";
    return now.success ? drawn(v.job, input.data, now.data, v.edits, size) : null;
  };
  /**
   * Q8: derive the content of the view behind `p` with `edits: {}`, for comparing against what he approved. It allows and refuses nothing, so it
   * takes what `draft` has read for this same press a moment before; the next press reads anew.
   */
  readonly draftEmpty = async (p: Press): Promise<unknown | null> => {
    const just = this.#justRead, v = this.views.find(p);
    this.#justRead = null;
    if (!v || just?.tap !== p.tap) return null;
    const emptyEdits = v.job.edits.safeParse({});
    if (!emptyEdits.success) return null;
    const facts = await this.#anew(v, just.input, emptyEdits.data, just.asked), now = facts && v.job.facts.safeParse(facts);
    return now?.success ? draftOf(v.job, just.input, now.data, emptyEdits.data).content : null;
  };
  /** What `draft` read for the press that is being made now: no other press ever sees it. */
  #justRead: { tap: string; input: object; asked: Map<string, Promise<unknown>> } | null = null;
  /**
   * The facts of a view with everything of our own store read anew. What waits for no other fact is asked for at once; each answer is taken
   * in its place, so a failure is met where it would be met one after the other, and one that nobody comes to is no fault.
   */
  async #anew(v: NonNullable<ReturnType<Views["find"]>>, input: object, edits: unknown, asked: Map<string, Promise<unknown>>): Promise<Record<string, unknown> | null> {
    const { store, ops } = this.o, facts: Record<string, unknown> = { ...(v.facts as Facts) }, reads = v.job.reads(input, "/view", edits);
    const once = (id: string, read: () => Promise<unknown>): Promise<unknown> => {
      const before = asked.get(id);
      if (before) return before;
      const now = read();
      now.catch(() => {});
      asked.set(id, now);
      return now;
    };
    const object = (type: string, key: string): Promise<unknown> => once(canonical(["object", type, key]), async () => store.get(type, key));
    const fn = (name: string, args: Record<string, unknown>): Promise<unknown> => once(canonical(["fn", name, args]), async () => store.fn(name, args, true));
    for (const r of reads) if (r.from === "object") void object(r.type, r.key); else if (r.from === "store" && typeof r.args !== "function") void fn(r.fn, r.args);
    for (const r of reads) {
      if (r.from === "object") facts[r.name] = await object(r.type, r.key);
      if (r.from === "object_of") {
        try {
          const key = r.key(facts);
          facts[r.name] = key === null ? null : await object(r.type, key);
        } catch (e) {
          if (!r.may_fail) throw e;
          facts[r.name] = READ_FAILED;
        }
      }
      if (r.from === "store") {
        try {
          facts[r.name] = await fn(r.fn, typeof r.args === "function" ? r.args(facts) : r.args);
        } catch (e) {
          if (!r.may_fail) throw e;
          facts[r.name] = READ_FAILED;
        }
      }
      const c = r.from === "op" ? (typeof r.call === "function" ? r.call(facts) : r.call) : null;
      if (c && screenOnly(c)) {
        const o = await ops.ask(c);
        if (!o || o.is === "busy" || (o.is === "refused" && o.away)) return null;
        facts[r.name] = o.is === "ok" ? o.data : { refused: o.code };
      }
    }
    return facts;
  }
  /** A press was kept, or something outside came to its end: what was read of this pupil may be another now. */
  changed(p: object): void {
    const { student, subject, do: does } = p as { student?: unknown; subject?: unknown; do?: unknown };
    // A press that only keeps what he types changes nothing that was read: a reading of 16 seconds is not made anew for each pause.
    // Nor does an approval for a pupil: the other side is changed by the effect, and its end is told here too. The weekly report belongs to
    // no pupil and is saved field by field: one that stops half way tells no end, and a field that stands there already must not be offered again.
    const who = typeof student === "string" ? student : typeof subject === "string" && !subject.includes(":") ? subject : undefined;
    if (does === "write_record" || LEAVES_READINGS.has(does) || (does === "approve_text" && who !== undefined)) return;
    this.answers.empty(who);
    for (const [k, d] of this.#done) if (who === undefined || d.student === who || d.student === "") this.#done.delete(k);
  }
  /** R97: tell every remembered homework check of this pupil that prestudy.json changed; keep them for later updates. */
  filmsRead(student: string): void {
    const views = this.#filmViews.get(student);
    if (!views) return;
    for (const { kind, input } of views.values()) this.o.ready?.(kind, input);
  }
  #keepFilmView(student: string, kind: JobKindId, input: Record<string, unknown>): void {
    if (!student) return;
    const key = canonical({ kind, input }), views = this.#filmViews.get(student) ?? new Map<string, { kind: JobKindId; input: Record<string, unknown> }>();
    this.#filmViews.delete(student);
    if (views.has(key)) views.delete(key);
    views.set(key, { kind, input });
    while (views.size > FILM_VIEWS) views.delete(views.keys().next().value!);
    this.#filmViews.set(student, views);
    while (this.#filmViews.size > FILM_PUPILS) this.#filmViews.delete(this.#filmViews.keys().next().value!);
  }

  async #read(j: JobKind, raw: Record<string, unknown>, input: object, edits: unknown, again = false): Promise<{ is: "facts" | "reading"; facts: Facts } | { is: "none"; code: string }> {
    const w = whole(j), told = (g: Gathered): { is: "facts"; facts: Facts } | { is: "none"; code: string } => (g.is === "facts" ? { is: "facts", facts: flat(g.facts) } : { is: "none", code: g.code });
    const session = new ReadSession(this.o.store);
    const kept = async (heard?: Heard, from = session): Promise<Gathered | null> => {
      await from.warm(w.reads(input, "/view", edits));
      try { return await gather(w, input, edits, "/view", this.#sources(studentOf(input), null, false, teacherOf(input), heard, from)); } catch (e) { if (e instanceof Miss) return null; throw e; }
    };
    const id = canonical([j.id, input, edits]);
    if (again) { this.#failed.delete(id); this.#done.delete(id); }
    else {
      const now = await kept();
      if (now) return told(now);
      const done = this.#done.get(id);
      if (done) {
        this.#done.delete(id);
        const then = this.o.now() - done.at <= KEPT_MS ? await kept(done.heard) : null;
        if (then) return told(then);
      }
      const failed = this.#failed.get(id);
      if (failed !== undefined) { this.#failed.delete(id); return { is: "none", code: failed }; }
    }
    await session.warm(w.reads(input, "/view", edits));
    const student = studentOf(input), dirs = new Set<string>(), heard: Heard = new Map(), mine: Begun = { id, raw, j: w, edits, dirs, heard, sources: this.#sources(student, dirs, again, teacherOf(input), heard, session), done: Promise.withResolvers<void>(), emptied: this.answers.mark(student).emptied, toldReading: false }, begun = this.#open.get(id) ?? mine;
    if (begun === mine) { this.#open.set(id, mine); this.#begun.set(input, mine); }
    const got = await this.#readings.ask(w, input, edits, mine.sources);
    if (got.is !== "reading") return told(got);
    await Promise.race([begun.done.promise, Bun.sleep(SOON_MS)]);
    if (this.#open.has(id)) { begun.toldReading = true; return { is: "reading", facts: flat(got.facts) }; }
    if (begun.failed !== undefined) { this.#failed.delete(id); return { is: "none", code: begun.failed }; }
    const why = this.#failed.get(id);
    if (why !== undefined) { this.#failed.delete(id); return { is: "none", code: why }; }
    // He has waited: what the store said before that may have changed, and `saw` beside it is read now.
    const now = new ReadSession(this.o.store), there = (await kept(undefined, now)) ?? (begun.there ? await kept(begun.heard, now) : null);
    return there ? told(there) : { is: "reading", facts: flat(got.facts) };
  }
  /** Its answers lie in memory; the page is told, asks again, and gets the draft without a second reading. */
  async #ready(input: object): Promise<void> {
    const b = this.#begun.get(input);
    if (!b) return;
    // Taken out at once: what the next ask gets are the answers kept, which a press in between has emptied.
    const got = await this.#readings.ask(b.j, input, b.edits, b.sources).catch((): Gathered => ({ is: "away", name: "", code: "read_failed" }));
    if (got.is === "busy" || got.is === "away") {
      b.failed = got.code;
      if (b.toldReading) {
        this.#failed.set(b.id, got.code);
        if (this.#failed.size > FAILED) this.#failed.delete(this.#failed.keys().next().value!);
      }
    } else if (got.is === "facts") {
      const student = studentOf(input), secret = screenOnlyReads(b.j, input, "/view", b.edits, got.facts).length > 0;
      if (!secret && this.answers.mark(student).emptied === b.emptied) {
        b.there = true;
        if (b.toldReading) {
          this.#done.set(b.id, { at: this.o.now(), student, heard: b.heard });
          if (this.#done.size > FAILED) this.#done.delete(this.#done.keys().next().value!);
        }
      }
    }
    for (const d of b.dirs) rmSync(d, { recursive: true, force: true });
    this.#open.delete(b.id);
    b.done.resolve();
    if (b.failed === undefined || b.toldReading) this.o.ready?.(b.j.id, b.raw);
  }
  /** `dirs` null: only what is kept in memory; whatever is not there ends the gathering. */
  #sources(student: string, dirs: Set<string> | null, again = false, teacher = "", /** Filled by a reading, and answered from when nothing may be asked. */ heard?: Heard, session?: ReadSession): Sources {
    const { store, ops } = this.o, { answers, seen } = this, texts = new Map<string, string>(), made = new Map<string, string>();
    const room = (path: string): void => { const d = dirname(path); if (dirs && !dirs.has(d)) { mkdirSync(d, { recursive: true, mode: 0o700 }); dirs.add(d); } };
    return {
      writeFile: (path, text) => { texts.set(path, text); if (dirs) { room(path); writeFileSync(path, text, { mode: 0o600 }); } },
      object: (type, key) => (session ? session.object(type, key) : store.get(type, key)),
      fn: (name, args) => (session ? session.fn(name, args) : store.fn(name, args)),
      evidence: async (facts) => {
        const homework = (facts["homework"] ?? null) as StoredObject | null;
        if (!homework) return undefined;
        const hwStudent = homework.props["student"];
        const hwStudentKey = typeof hwStudent === "string" ? hwStudent : hwStudent !== null && typeof hwStudent === "object" && "native_key" in hwStudent && typeof (hwStudent as { native_key: unknown }).native_key === "string" ? (hwStudent as { native_key: string }).native_key : "";
        if (hwStudentKey !== "" && hwStudentKey !== student) return undefined;
        const reading = this.o.results?.(student) ?? null;
        const prestudy = this.o.prestudy?.(student) ?? null;
        if (!store.namingWhole) return evidenceFailed({ homework, reading, prestudy, code: "not_supported" });
        const today = dayIn(new Date(this.o.now()).toISOString());
        const him = storeRef("student", student);
        const limitMs = this.o.evidenceTimeoutMs ?? EVIDENCE_TIMEOUT_MS;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const search = Promise.all([
            store.namingWhole("sitting", "student", him, 1000),
            store.namingWhole("attempt_item", "student", him, 1000),
          ]);
          // Drop late rejections after a timeout so no unhandled rejection escapes.
          search.catch(() => {});
          const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new StoreAway("killed_or_timed_out", false)), limitMs);
          });
          const [sitRes, ansRes] = await Promise.race([search, timeout]);
          const book = Array.isArray(facts["book"]) ? (facts["book"] as readonly BookRow[]) : [];
          const built = evidenceOf({ homework, sittings: sitRes.objects, answers: ansRes.objects, book, reading, prestudy, today, whole: sitRes.whole && ansRes.whole });
          const checked = evidenceSchema.safeParse(built);
          return checked.success ? checked.data : evidenceFailed({ homework, reading, prestudy, code: "read_failed" });
        } catch (e) {
          const raw = e instanceof StoreAway ? e.code : e instanceof Error && e.message ? e.message.replace(/^search:\s*/, "") : "read_failed";
          return evidenceFailed({ homework, reading, prestudy, code: cutBytes(raw.trim(), BYTES.code) || "read_failed" });
        } finally {
          clearTimeout(timer);
        }
      },
      ask: async (c) => {
        // A file that a reading before this one made is known by what made it.
        const key = Answers.key(c, (p) => made.get(p) ?? texts.get(p) ?? "");
        for (const p of paths(c)) if (!texts.has(p) && !made.has(p)) made.set(p, key);
        // An answer to an item is kept nowhere, not even here: it is asked for with each draft that shows it (R61, R81).
        const secret = screenOnly(c), had = again ? null : answers.get(key);
        if (!dirs) { const then = had ?? (secret ? undefined : heard?.get(key)); if (then) return then; if (!secret) throw new Miss(); }
        // One that writes a file is asked again: the runner needs the file for the next, not our memory of it.
        const alone = paths(c).length === 0 || c.once === true;
        if (had && alone) { heard?.set(key, had); return had; }
        const mark = answers.mark(student), running = this.#asking.get(key);
        if (alone && !secret && running?.emptied === mark.emptied) { const o = await running.o; heard?.set(key, o); return o; }
        const asked = (async (): Promise<Outcome> => {
          paths(c).forEach(room);
          let o: Outcome = { is: "refused", code: "not_known_yet", away: true };
          if ((c.op as string) === OTHERS) { const facts = await ops.others(String(c.input["job"]), c.input["input"]); if (typeof facts["code"] === "string") o = { is: "refused", code: facts["code"], ...(facts["away"] === true ? { away: true as const } : {}), ...(Array.isArray(facts["items"]) ? { items: facts["items"] as string[] } : {}) }; else if (Object.keys(facts).length) o = { is: "ok", data: facts }; } else { o = (await ops.ask(c)) ?? o; seen.hear(c, o, student, teacher); }
          if (!secret) { answers.keep(key, student, o, mark, c.op); heard?.set(key, o); }
          return o;
        })();
        if (alone && !secret) this.#asking.set(key, { emptied: mark.emptied, o: asked });
        try { return await asked; } finally { if (this.#asking.get(key)?.o === asked) this.#asking.delete(key); }
      },
    };
  }
}
