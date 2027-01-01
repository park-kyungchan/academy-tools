/** The one process between his pages and the store. It puts the parts together, answers HTTP and keeps the beat. */
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { connect, isIP } from "node:net";
import { join } from "node:path";
import { sha256 } from "../contract/effect/approval.ts";
import type { PressContext } from "../contract/store/from-press.ts";
import { tapId } from "../contract/keys.ts";
import { asideAsk, boardAsk, HTTP_OF, jobAsk, readAsk, settings as lookSettings, type Board, type BookUnit, type PressAnswer } from "../contract/messages/api.ts";
import { OFFLINE, onlyOnPc, press as pressSchema, PRESS_NAMES, type Press } from "../contract/messages/press.ts";
import { ruleId, ruleName, silentRows, snapshotRows, type SeenRow } from "../contract/rules.ts";
import { unlockedFor } from "../contract/job/unbuilt.ts";
import { EFFECT_KINDS, type ProposingRule } from "../contract/vocabulary.ts";
import { Beside, type Wish } from "./beside.ts";
import { Boards } from "./boards.ts";
import { ClinicItems } from "./clinic-items.ts";
import { Effects } from "./effects.ts";
import { Events, type Scope } from "./events.ts";
import { bodyOf, HEADERS, teacherOf, TooLarge } from "./gate.ts";
import { BadAsk, Jobs, nobodyAnswers, type OpAnswers } from "./jobs.ts";
import { Journal } from "./journal.ts";
import { Kept } from "./kept.ts";
import { pageVersion, readPage } from "./page.ts";
import { keepPhoto, photoOf, photoPath, pictureType } from "./photos.ts";
import { Presses } from "./presses.ts";
import { Proposals } from "./proposals.ts";
import { Restored } from "./restored.ts";
import { Results } from "./results.ts";
import { Rules } from "./rules.ts";
import { runnerSays, type ServiceSettings } from "./settings.ts";
import { OntStore, StoreAway, type Store } from "./store.ts";
import { noWording, type Wording } from "./wording.ts";
import { WorkLog } from "./work-log.ts";

const KB = 1024, LIMITS = { press: 256 * KB, outbox: 4096 * KB, job: 256 * KB, look: 64 * KB, photo: 15 * KB * KB };
/** Refused because the LMS has a test that our store does not know: it is read at once, so that he can mark it (contract R48). */
const KNOWN_DO: ReadonlySet<string> = new Set(PRESS_NAMES), KNOWN_EFFECT_KINDS: ReadonlySet<string> = new Set(EFFECT_KINDS);
const WANTS_READING: ReadonlySet<string> = new Set(["score_not_marked", "decision_changed", "read_failed"]);
const PAGES = 32, PING_MS = 15_000, /** Beats in a row that may meet a press before all is read anew. */ MET = 3;

export interface Parts {
  store?: Store; ops?: OpAnswers; wording?: Wording;
  /** Tests only: a clock, a faster beat, a resting beat, and a port of the loopback address instead of the socket. */
  now?: () => Date; beatMs?: number; restMs?: number; port?: number;
  /** Tests only: the draft behind a press that no view was opened for. */
  draft?: PressContext["draft"] | undefined;
  /** Tests only: what stands on the LMS, without a reading of it. */
  there?: PressContext["there"] | undefined;
  /** Tests only: derive draft content with `edits: {}` when no view was opened (Q8). */
  draftEmpty?: ((p: Press) => Promise<unknown | null>) | undefined;
  /** Tests only: another rule that can be run again (Q11 to Q13). */
  replayable?: PressContext["replayable"] | undefined;
}
export interface Service { readonly url: string; readonly presses: Presses; readonly events: Events; readonly jobs: Jobs; stop(): Promise<void> }

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, "content-type": "application/json; charset=utf-8" } });
/** Named by a digest or the key of an item, so it is the same for ever; only his own browser keeps it. */
const picture = (b: Uint8Array | null): Response => {
  const type = b && pictureType(b);
  return b && type ? new Response(b as Uint8Array<ArrayBuffer>, { headers: { ...HEADERS, "content-type": type, "cache-control": "private, max-age=31536000, immutable" } }) : nothing(404);
};
const nothing = (status: number): Response => new Response(null, { status, headers: HEADERS });
/** Whole or not at all, also when the host goes down. */
export function writeWhole(path: string, text: string): void { writeFileSync(`${path}.next`, text, { mode: 0o600, flush: true }); renameSync(`${path}.next`, path); }

async function freeSocket(path: string): Promise<void> {
  if (!existsSync(path)) return;
  if (!lstatSync(path).isSocket()) throw new Error(`${path} is no socket`);
  const answers = await new Promise<boolean>((done) => { const c = connect(path, () => { c.destroy(); done(true); }).on("error", () => done(false)); });
  if (answers) throw new Error(`another service answers on ${path}`);
  unlinkSync(path);
}

export async function startService(s: ServiceSettings, parts: Parts = {}): Promise<Service> {
  const now = parts.now ?? (() => new Date()), beatMs = parts.beatMs ?? 3000, restMs = parts.restMs ?? beatMs * 10;
  const store = parts.store ?? new OntStore({ ont: s.ont, dir: s.store, ...(parts.now ? { now: parts.now } : {}) }), ops = parts.ops ?? nobodyAnswers, wording = parts.wording ?? noWording;
  // The socket first: a second service must not touch the taps of the first.
  if (parts.port === undefined) await freeSocket(s.socket);
  mkdirSync(s.state, { recursive: true, mode: 0o700 });
  const photos = join(s.state, "photos");

  // ---- Which page is served, and since which event ----
  const page = readPage(s.page), version = pageVersion(page), versionFile = join(s.state, "version.json");
  const last = (existsSync(versionFile) ? JSON.parse(readFileSync(versionFile, "utf8")) : { version: "", since: 0 }) as { version: string; since: number };
  const today = (): string => new Intl.DateTimeFormat("sv-SE", { timeZone: s.zone }).format(now());
  const events = new Events(Math.max(Date.now(), last.since + 1), today());
  const live = last.version === version ? last : { version, since: events.seq };
  if (live !== last) writeWhole(versionFile, JSON.stringify(live));

  // ---- The parts ----
  const log = new WorkLog(join(s.state, "work.jsonl"), now), journal = await Journal.open(join(s.state, "taps.jsonl"), now), kept = await Kept.open(s.presses ?? join(s.state, "presses"), now);
  const jobs = new Jobs({ store, ops, now: () => now().getTime(), dir: join(s.state, "views"), ready: (kind, input) => events.tell({ is: "job", kind, input }), results: (student) => results.rows.find((r) => r.student === student) ?? null, prestudy: (student) => results.prestudyOf(student) });
  const boards = new Boards(store, events, now), effects = new Effects(store, events, now, (e) => { log.end(e); jobs.changed(e); if (e.state === "refused" && WANTS_READING.has(e.reason)) results.want([e.subject], { first: true, fresh: true }); }, () => tellBeside());
  boards.onNext = (sc) => { beginPart(sc); tellBoard(sc); };
  const results = new Results({ store, now: () => now().getTime(), ask: ops.results?.bind(ops), films: ops.films?.bind(ops), filmsRead: (student) => jobs.filmsRead(student), file: join(s.state, "results.json"), write: writeWhole, read: (student, more) => { tellBeside(); if (more) { jobs.changed({ student }); refresh(false, false, new Set()); } }, changed: () => tellBeside() });
  const uncounted: ReadonlySet<string> | undefined = s.clinic_from_wrong_counts ? undefined : new Set(["clinic_from_wrong"]);
  const rules = new Rules(store, (n) => { own += n; }, uncounted), restored = new Restored({ store, kept, journal: s.journal, now });
  const teachers = [...new Set(Object.values(s.logins))];
  const shownDays = (): string[] => [today(), ...boards.days].sort(), lists = new Beside({ store, rules, students: () => boards.students, from: () => shownDays()[0]!, until: () => shownDays().at(-1)!, changed: () => tellBeside(), today: () => today(), first_day: () => s.first_day, teachers });
  const proposals = new Proposals({ store, rules: () => rules.rows, today: () => today(), rows: () => boards.rowsOn(today()), days: () => lists.days, changed: () => tellBeside(), clinicCounts: () => s.clinic_from_wrong_counts, byHand: () => s.by_hand, now });
  const RULE_OF_PRESS: Partial<Record<Press["do"], ProposingRule>> = { set_homework: "homework_amount", choose_clinic: "clinic_from_wrong", judge_section: "done_all_solved", judge_item: "done_all_solved" };
  const silentFor = (p: Press, at: string): readonly SeenRow[] => {
    const wanted = RULE_OF_PRESS[p.do];
    if (!wanted) return [];
    const target = p.do === "set_homework" || p.do === "choose_clinic" ? `student:${p.student}` : p.do === "judge_section" ? `section_state:${p.section_state}` : p.do === "judge_item" ? `attempt_item:${p.attempt_item}` : "";
    const hit = proposals.silent.find((x) => x.object === target && ruleName(x.rule) === wanted);
    if (p.do !== "set_homework" && p.do !== "judge_section") return hit ? silentRows(hit.rule, hit.value, at) : [];
    try {
      const found = proposals.snapshot(target, wanted);
      const namedRule = "decided" in p && p.decided.rule !== undefined;
      const ruleKey = hit?.rule ?? found?.snap.rule ?? ruleId(wanted, rules.rows.find((r) => r.key === wanted)?.version);
      const readRow: SeenRow = { what: "rule.read", key: ruleKey, revision: "1/1", value: found ? `${found.snap.read_at}|${found.stale ? "stale" : "fresh"}` : "none", read_at: at };
      // When the press names the rule, `ruleRows` already adds value and basis.
      if (namedRule) return [readRow];
      const stopped = rules.rows.find((r) => r.key === wanted)?.state === "stopped";
      if (hit || (stopped && found?.snap.value !== null && found?.snap.value !== undefined)) {
        return snapshotRows("silent", hit?.rule ?? found!.snap.rule, hit?.value ?? found!.snap.value, found?.snap.basis ?? null, readRow, at);
      }
      if (!found) return [readRow];
      if (found.snap.value !== null) return snapshotRows("unasked", found.snap.rule, found.snap.value, found.snap.basis, readRow, at);
      return snapshotRows("nothing", found.snap.rule, found.snap.why ?? "rule_says_nothing", found.snap.basis, readRow, at);
    } catch (e) {
      console.error(`snapshot: ${e instanceof Error ? e.message : String(e)}`);
      return hit ? silentRows(hit.rule, hit.value, at) : [];
    }
  };
  const clinicItems = new ClinicItems({ store, ops, seen: jobs.seen, rows: () => boards.rowsOn(today()), wrote: (n) => { own += n; refresh(false, false, new Set(["paper", "attempt_item"])); } });
  let lms: Board["lms"] = "away", told = "";
  /** The store's sequence at the last reading, and how many of the actions since are our own. */
  let seen = -1, own = 0, most = -1;
  /** Beats one after the other that met a press of ours on its way. */
  let met = 0;
  /** A short absence is looked at again at once, but only once: a store that reads and does not write would be asked for ever. */
  let soon = true, stopping = false;
  const presses = new Presses({
    store, journal, kept, now, seq: () => events.seq, draft: parts.draft ?? jobs.draft, there: parts.there ?? jobs.seen.there, shown: jobs.seen.shown, offered: (object, rule, value) => proposals.offered(object, rule, value), onAnswer: (p, a, ms) => log.press(p, a, ms),
    silent: silentFor, draftEmpty: parts.draftEmpty ?? jobs.draftEmpty, ...(parts.replayable ? { replayable: parts.replayable } : {}), ...(uncounted ? { uncounted } : {}),
    onKept: (types, actions, p, objects) => {
      own += actions; soon = true; jobs.changed(p);
      // He took a pupil in, or changed the class or the calendar: then others may sit on this board.
      refresh(types.has("enrollment") || types.has("student") || types.has("calendar_day"), types.has("effect"), types, objects);
      if (types.has("effect")) void ops.wake?.()?.catch(() => {});
      if (resting && (types.has("effect") || presses.waiting > 0)) beatIn(beatMs, false);
      // Only a press that names a rule, the outcome of one, or adopts a rule setting asks the store anything here (contract R47, Q13).
      void rules.after(p).then((changed) => { if (changed) { void proposals.look(); lists.tell(); } }, (e: unknown) => console.error(`rules: ${e instanceof Error ? e.message : String(e)}`));
    },
    onAway: () => { health(); beatIn(soon ? Math.min(300, beatMs) : beatMs); soon = false; },
    onAside: () => tellBeside(),
  });
  const says = (): Board["store"] => (presses.restored ? "restored" : presses.away ? "away" : "here");
  const health = (): void => events.tell({ is: "health", store: says(), lms });

  // ---- Reading again after a change: one reading at a time, and one more when something came in between ----
  let wanted: { roster: boolean; effects: boolean; lists: Wish } | null = null, reading: Promise<void> | null = null;
  let readFails = 0, readFailWait = 0, failedAtSeq = -1;
  function refresh(roster: boolean, withEffects: boolean, types: Wish, objects?: readonly string[]): void {
    boards.wrote(objects);
    wanted = { roster: roster || (wanted?.roster ?? false), effects: withEffects || (wanted?.effects ?? false), lists: types === "all" || wanted?.lists === "all" ? "all" : new Set([...types, ...(wanted?.lists ?? [])]) };
    if (!reading) read();
  }
  /** What is derived from the rows, after they are told and with nobody waiting. */
  function lookFurther(resetProposals = false): void { void proposals.look(resetProposals); void clinicItems.look(); }
  /** A wish that comes just when the loop has ended would find it still marked as running; so it is looked at once more. */
  function read(): void { reading = readAgain().finally(() => { reading = null; if (wanted && !stopping) read(); else if (!stopping && resting && busy()) beatIn(beatMs, false); }); }
  async function readAgain(): Promise<void> {
    while (wanted) {
      const w = wanted;
      wanted = null;
      try { await Promise.all([boards.refresh(w.roster), w.effects ? effects.refresh() : undefined]); await lists.refresh(w.lists); readFails = readFailWait = 0; failedAtSeq = -1; lookFurther(w.lists === "all" || w.lists.has("lesson_record")); } catch (e) {
        console.error(`reading the board: ${e instanceof Error ? e.message : String(e)}`);
        // What was not read is read with a later beat that finds the store; repeated failures at the same seq back off instead of reading at every beat.
        if (failedAtSeq === most) readFails++; else { failedAtSeq = most; readFails = 1; }
        readFailWait = Math.min(2 ** readFails, 64);
        seen = -1;
        return;
      }
    }
  }

  /** A lesson part of today begins when its board is opened first: then its pupils are read, one after the other (contract R57). */
  const begun = new Set<string>();
  function beginPart(sc: Scope): void {
    const part = `${sc.day}|${sc.part}`;
    // On a day without a lesson the pupils of the next one are on it; they are read when he opens one of them.
    if (sc.day !== today() || begun.has(part) || !boards.lessonOn(sc)) return;
    begun.add(part);
    results.want(boards.whoIn(sc));
  }
  /** A board that nobody has asked for yet brings pupils and days whose lists were not read. */
  async function boardOf(sc: Scope): Promise<void> {
    const first = boards.since(sc) === null;
    await boards.get(sc);
    beginPart(sc);
    // A first board brings pupils, and after midnight a new day.
    if (first) { await lists.refresh(new Set(["calendar_day", "left_out", "outcome", "lesson_record"])); lookFurther(); }
  }

  // ---- The books: they change only with a new edition, so each is read once, and anew after somebody else has written ----
  const books = new Map<string, Promise<BookUnit[]>>();
  const bookOf = (edition: string): Promise<BookUnit[]> => {
    const read = books.get(edition) ?? (store.fn("sql_book", { edition }) as Promise<BookUnit[]>);
    // Neither a failure nor an edition nobody knows is kept: an address with any word in it must not fill the memory.
    const forget = (): void => { if (books.get(edition) === read) books.delete(edition); };
    books.set(edition, read);
    void read.then((units) => { if (units.length === 0) forget(); }, forget);
    return read;
  };

  // ---- The beat ----
  const busy = (): boolean => events.pages > 0 || presses.waiting > 0 || effects.open > 0 || presses.away;
  let timer: ReturnType<typeof setTimeout> | undefined, resting = false, fromRest = false, inFlight: Promise<void> | null = null;
  const beatIn = (ms: number, isRest = false): void => { clearTimeout(timer); resting = isRest; if (!stopping) timer = setTimeout(() => void runBeat(), ms); };
  const runBeat = (): Promise<void> => {
    if (inFlight) return inFlight;
    clearTimeout(timer);
    fromRest ||= resting;
    resting = false;
    inFlight = beat().finally(() => { inFlight = null; void (reading ?? Promise.resolve()).finally(() => { fromRest = false; }); });
    return inFlight;
  };
  /** After a rest the first board waits for one beat, for what it holds may be half a minute old. Without a rest nobody waits. */
  const ensureFresh = async (): Promise<void> => {
    if (!resting && !fromRest) return;
    readFailWait = 0;
    await (inFlight ?? (resting ? runBeat() : undefined));
    if (reading) await reading;
  };
  /** A press waits for no beat: the store itself refuses what was pressed on an older row. */
  const stir = (): void => { if (resting) void runBeat(); };
  async function beat(): Promise<void> {
    try {
      const mine = own, seq = await store.lastSeq(), was = presses.away, before = says();
      // A batch of ours on its way: nobody can tell whether this number counts it already. Taken for one of ours it could hide what somebody else writes next.
      const unsure = presses.waiting > 0 || own !== mine;
      // It answers again, holds less than expected after our own writes, or was announced: before anything is taken, is it the store that we know (contract R52)?
      const expected = (seen >= 0 ? seen : most) + mine;
      if ((was || seq < most || seq < expected || (unsure && met + 1 >= MET) || restored.announced()) && (await restored.look())) { results.forget(); presses.gone("store_restored", true); }
      else if (was) { await rules.begin(); presses.here(); }
      if (says() !== before) health();
      most = seq;
      // So the next beat decides, with both numbers left as they are; only when he presses without a pause, or the store was away, is all read again at once.
      met = unsure ? met + 1 : 0;
      // A restored store takes no press until the runner has worked out what was lost; that can last, and at the same number nothing in it is new.
      const waits = before === "restored" && says() === "restored";
      const changed = (was && !waits) || (unsure ? met >= MET : seq !== seen + own);
      const backoff = !was && !unsure && seen === -1 && seq === failedAtSeq && readFailWait > 0;
      if (backoff) readFailWait--;
      else if (changed) { seen = unsure ? -1 : seq; own = met = 0; books.clear(); refresh(true, true, "all"); } else if (!unsure) boards.confirm();
      // A page that came while the store was away has no board yet.
      if (was) for (const sc of events.scopes()) if (boards.since(sc) === null) void boardOf(sc).then(() => tellBoard(sc), () => {});
    } catch (e) {
      if (!(e instanceof StoreAway)) console.error(`beat: ${e instanceof Error ? e.message : String(e)}`);
      presses.gone(e instanceof StoreAway ? e.code : "store_failure");
    }
    effects.tick();
    turnDay();
    hearRunner();
    if (lms === "here") results.look();
    const idle = !busy();
    beatIn(idle ? restMs : beatMs, idle);
  }
  /** A page that stays open over midnight shows the new day in the morning, not yesterday's class. */
  function turnDay(): void {
    for (const sc of events.turn(today())) void boardOf(sc).then(() => tellBoard(sc), () => {});
  }
  function hearRunner(): void {
    if (s.runner_says === undefined) return;
    let text: string;
    try { text = readFileSync(s.runner_says, "utf8"); } catch { text = ""; }
    if (text === told) return;
    const r = runnerSays.safeParse(text === "" ? { lms: "away" } : (() => { try { return JSON.parse(text) as unknown; } catch { return null; } })());
    if (!r.success) return;
    told = text;
    if (r.data.lms !== lms) { lms = r.data.lms; health(); if (lms === "here") results.again(); }
    for (const p of r.data.progress) events.tell({ is: "progress", ...p });
  }
  const ping = setInterval(() => events.beat(), PING_MS);

  /** The board as it is at this moment, or null when it was never read. */
  const boardNow = (sc: Scope, teacher: string): Board | null => { const b = boards.held(sc); return b && { ...b, effects_waiting: effects.open, ...beside(teacher), wording: wording.here ? "here" : "not_here", store: says(), lms }; };
  /** What stands on every board and is no row of it. With `effects` off every kind is locked, so no gate is told (contract R17). */
  function beside(teacher: string): Pick<Board, "strays" | "aside" | "gates" | "restores" | "rules_stopped" | "results" | "proposals" | "effects" | "days" | "left_out" | "records_open" | "day_reasons" | "class_notices" | "unfinished" | "decisions_due" | "doubts"> {
    const { strays, gates, restores, days, left_out, class_notices, records_open, day_reasons } = lists, { unfinished, decisions_due, doubts } = lists.of(teacher);
    return { strays, aside: presses.aside, gates: s.effects === "on" ? gates : [], restores, rules_stopped: rules.stopped, results: results.rows, proposals: proposals.list, effects: effects.common, days, left_out, class_notices, records_open, day_reasons, unfinished, decisions_due, doubts };
  }
  function tellBeside(): void { for (const t of teachers) events.tell({ is: "beside", ...beside(t) }, undefined, t); }
  function tellBoard(sc: Scope): void { for (const t of teachers) { const board = boardNow(sc, t); if (board) events.tell({ is: "board", board }, sc, t); } }
  const scopeOf = (url: URL): (Scope & { after?: number | undefined; named: boolean }) | null => { const q = boardAsk.safeParse(Object.fromEntries(url.searchParams)); return q.success ? { day: q.data.day ?? today(), part: q.data.part, after: q.data.after, named: q.data.day !== undefined } : null; };

  // ---- What a page may ask ----
  /** Null when not even the tap id can be read, so that there is nothing to answer to. */
  function take(raw: unknown, teacher: string, outbox = false): Promise<PressAnswer> | null {
    const p = pressSchema.safeParse(raw);
    if (!p.success) {
      const tap = tapId.safeParse((raw as { tap?: unknown } | null)?.tap);
      return tap.success ? Promise.resolve({ is: "refused", tap: tap.data, code: "input_invalid", field: p.error.issues[0]?.path.join(".") ?? "" }) : null;
    }
    const no = (code: string): Promise<PressAnswer> => Promise.resolve({ is: "refused", tap: p.data.tap, code });
    // A tap that is known has its answer already; what was locked since does not change it.
    if (journal.taps.has(p.data.tap)) return presses.submit(p.data, teacher, outbox);
    if (outbox && !OFFLINE.has(p.data.do)) return no("not_allowed_here");
    if (onlyOnPc(p.data) && p.data.device === "phone") return no("ready_for_pc");
    if ((p.data.do === "approve_text" || p.data.do === "request_effect") && !(s.effects === "on" && unlockedFor([p.data.kind]).has(p.data.kind))) return no("kind_locked");
    if (p.data.do === "keep_photo" && !existsSync(photoPath(photos, p.data.digest))) return no("file_missing");
    return presses.submit(p.data, teacher, outbox);
  }
  async function stream(req: Request, url: URL, teacher: string): Promise<Response> {
    turnDay();
    const sc = scopeOf(url), was = req.headers.get("last-event-id"), after = was !== null && /^[0-9]{1,16}$/.test(was) ? Number(was) : sc?.after;
    if (!sc) return json({ code: "input_invalid" }, 400);
    if (events.pages >= PAGES) return nothing(503);
    await ensureFresh();
    try { await boardOf(sc); } catch (e) { if (!(e instanceof StoreAway)) throw e; }
    // From here to the opened line nothing waits: an event told in between would be in neither of the two.
    const board = boardNow(sc, teacher), since = boards.since(sc), missed = after !== undefined && since !== null && after >= since ? events.missed(after, sc, teacher, !sc.named) : null, first = missed ?? [];
    if (after !== undefined && after < live.since && page.size > 0) first.unshift(events.frame({ is: "reload", version }));
    if (!missed) first.push(events.frame(board ? { is: "board", board } : { is: "health", store: says(), lms }));
    first.push(...effects.lines().map((line) => events.frame({ is: "effect", line })));
    const streamBody = events.open({ day: sc.day, part: sc.part }, teacher, first, !sc.named);
    if (resting) beatIn(beatMs, false);
    return new Response(streamBody, { headers: { ...HEADERS, "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" } });
  }
  const lookFile = (teacher: string): string => join(s.state, `look-${sha256(teacher).slice(0, 16)}.json`);
  const body = async (req: Request, most: number): Promise<unknown> => { const b = await bodyOf(req, most); try { return JSON.parse(b.toString("utf8")); } catch { return undefined; } };
  const logPress = (req: Request, raw: unknown, result: string, code?: string): void => {
    const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    const tap = obj && tapId.safeParse(obj["tap"]).success ? String(obj["tap"]) : "-";
    const doRaw = obj && typeof obj["do"] === "string" && KNOWN_DO.has(obj["do"]) ? obj["do"] : "-";
    const subKind = obj && (doRaw === "approve_text" || doRaw === "request_effect") && typeof obj["kind"] === "string" && KNOWN_EFFECT_KINDS.has(obj["kind"]) ? `:${obj["kind"]}` : "";
    const addr = (req.headers.get("x-forwarded-for") ?? "").split(",").map((p) => p.trim().split(/\s+/)[0] ?? "").filter((p) => isIP(p) !== 0).join(",").slice(0, 64) || "-";
    const ua = [...(req.headers.get("user-agent") ?? "").replace(/[\x00-\x1f\x7f\u2028\u2029]/g, "")].slice(0, 80).join("").trim() || "-";
    console.log(JSON.stringify({ ev: "press", at: now().toISOString().replace(/\.\d{3}Z$/, "Z"), tap, kind: `${doRaw}${subKind}`, result, ...(code ? { code } : {}), addr, ua }));
  };

  async function answer(req: Request): Promise<Response> {
    const url = new URL(req.url), { pathname } = url;
    const teacher = teacherOf(req, s);
    if (teacher === null) {
      if (req.method === "POST" && (pathname === "/api/press" || pathname === "/api/outbox")) logPress(req, null, "refused", "forbidden");
      return nothing(403);
    }
    switch (`${req.method} ${pathname}`) {
      case "GET /api/board": {
        const sc = scopeOf(url);
        if (!sc) return json({ code: "input_invalid" }, 400);
        await ensureFresh();
        await boardOf(sc);
        return json(boardNow(sc, teacher));
      }
      case "GET /api/events": return stream(req, url, teacher);
      case "POST /api/press": {
        stir();
        let raw: unknown;
        try { raw = await body(req, LIMITS.press); } catch (e) { if (e instanceof TooLarge) logPress(req, null, "refused", "too_large"); throw e; }
        const a = await take(raw, teacher);
        logPress(req, raw, a ? a.is : "refused", a ? ("code" in a ? a.code : undefined) : "input_invalid");
        return a ? json(a, HTTP_OF[a.is]) : json({ code: "input_invalid" }, 400);
      }
      case "POST /api/outbox": {
        stir();
        let raw: unknown;
        try { raw = await body(req, LIMITS.outbox); } catch (e) { if (e instanceof TooLarge) logPress(req, null, "refused", "too_large"); throw e; }
        const taps = (raw as { taps?: unknown } | undefined)?.taps;
        if (!Array.isArray(taps) || taps.length < 1 || taps.length > 200) {
          logPress(req, null, "refused", "input_invalid");
          return json({ code: "input_invalid" }, 400);
        }
        // Each is looked at alone: one bad tap must not keep the others on the phone for ever.
        const all = taps.map((t) => {
          const p = take(t, teacher, true);
          if (!p) { logPress(req, t, "refused", "input_invalid"); return null; }
          return p.then((a) => { logPress(req, t, a.is, "code" in a ? a.code : undefined); return a; });
        });
        return json({ answers: (await Promise.all(all)).filter((a) => a !== null) });
      }
      case "POST /api/aside": {
        const r = asideAsk.safeParse(await body(req, LIMITS.look));
        if (!r.success) return json({ code: "input_invalid" }, 400);
        await presses.settle(r.data.tap, r.data.then);
        // One that is gone was settled on another page: what is left is the whole answer.
        return json({ aside: presses.aside });
      }
      case "GET /api/settings": return json(lookSettings.parse(existsSync(lookFile(teacher)) ? JSON.parse(readFileSync(lookFile(teacher), "utf8")) : {}));
      case "PUT /api/settings": {
        const r = lookSettings.safeParse(await body(req, LIMITS.look));
        if (!r.success) return json({ code: "input_invalid", field: r.error.issues[0]?.path.join(".") ?? "" }, 422);
        writeWhole(lookFile(teacher), JSON.stringify(r.data));
        return json(r.data);
      }
      case "POST /api/read": {
        const r = readAsk.safeParse(await body(req, LIMITS.look));
        if (!r.success) return json({ code: "input_invalid" }, 400);
        if (r.data.student !== undefined) results.want([r.data.student], { first: true, fresh: r.data.again === true, ...(r.data.again === true ? { press: true } : {}) });
        else { const parts = ([1, 2] as const).map((part) => ({ day: today(), part })); for (const sc of parts) await boards.get(sc); results.want(parts.flatMap((sc) => boards.whoIn(sc)), { fresh: true, press: true }); }
        // Nobody waits for the LMS: the board says when it is there.
        return json({ results: results.rows });
      }
      case "GET /api/health": return json({ store: says(), lms, waiting: presses.waiting, aside: presses.aside.length, pages: events.pages, seq: events.seq, version, wording: wording.here ? "here" : "not_here" });
    }
    const [, api, what, name] = pathname.split("/");
    if (api === "api" && req.method === "POST" && what === "job" && name) {
      const r = jobAsk.safeParse(await body(req, LIMITS.job));
      if (!r.success) return json({ code: "input_invalid", field: r.error.issues[0]?.path.join(".") ?? "" }, 422);
      const v = await jobs.view(name, r.data, teacher);
      if (v?.press) log.begin(v.press);
      return v ? json(v) : nothing(404);
    }
    if (api === "api" && req.method === "GET" && what === "book" && name) {
      let edition: string;
      try { edition = decodeURIComponent(name); } catch { return json({ code: "input_invalid" }, 400); }
      return edition.length > 200 ? json({ code: "input_invalid" }, 400) : json({ edition, units: await bookOf(edition) });
    }
    if (api === "api" && req.method === "PUT" && what === "photo" && name) {
      const kept = keepPhoto(photos, name, await bodyOf(req, LIMITS.photo));
      return kept === "kept" ? json({ digest: name }) : json({ code: kept }, 422);
    }
    if (api === "api" && req.method === "GET" && name) {
      if (what === "photo") return picture(photoOf(photos, name));
      const n = pathname.split("/")[4] ?? "";
      if (what === "page" && /^[0-9a-f]{64}$/.test(name) && /^[1-9][0-9]{0,2}$/.test(n)) return picture((await ops.picture?.({ digest: name, n: Number(n) })) ?? null);
      if (what === "card" && /^[0-9]{1,20}$/.test(name)) return picture((await ops.picture?.({ item: name })) ?? null);
    }
    const file = req.method === "GET" ? page.get(pathname) : undefined;
    if (!file) return nothing(404);
    // The page may keep a file, but asks each time whether it is still the one.
    const headers = { ...HEADERS, "cache-control": "no-cache", etag: file.tag, "content-type": file.type };
    return req.headers.get("if-none-match") === file.tag ? new Response(null, { status: 304, headers }) : new Response(new Uint8Array(file.body), { headers });
  }

  // A store that hangs must not keep the taps out; a store that answers should be there before the first press.
  await Promise.race([runBeat(), Bun.sleep(1000)]);
  const fetch = async (req: Request): Promise<Response> => {
    try { return await answer(req); } catch (e) {
      if (e instanceof TooLarge) return nothing(413);
      if (e instanceof BadAsk) return json({ code: "input_invalid", field: e.field }, 422);
      if (e instanceof StoreAway) return json({ code: "store_away" }, 503);
      console.error(`${req.method} ${new URL(req.url).pathname}: ${e instanceof Error ? e.message : String(e)}`);
      return nothing(500);
    }
  };
  // An open line has long silences. `server.timeout(request, 0)` holds only until the next write, then ten seconds
  // count again; `idleTimeout` holds, on a socket too, though its type names it for ports alone.
  const common = { fetch, idleTimeout: 255, maxRequestBodySize: LIMITS.photo + KB };
  const mask = process.umask(0o177);
  let server: Bun.Server<undefined>;
  try { server = Bun.serve(parts.port === undefined ? ({ ...common, unix: s.socket } as unknown as Bun.Serve.Options<undefined>) : { ...common, hostname: "127.0.0.1", port: parts.port }); } finally { process.umask(mask); }
  if (parts.port === undefined) chmodSync(s.socket, 0o600);

  return {
    url: parts.port === undefined ? "http://gang-a" : `http://127.0.0.1:${server.port}`, presses, events, jobs,
    async stop() {
      stopping = true;
      clearTimeout(timer); clearInterval(ping); results.stop(); proposals.stop(); clinicItems.stop();
      // No new request; those on their way are answered, the batch in the store is waited for.
      const quiet = server.stop();
      events.close();
      await presses.stop();
      await Promise.race([quiet, Bun.sleep(2000)]);
      await server.stop(true);
      await reading;
      await journal.close(); await kept.close(); await log.flush();
      if (parts.port === undefined && existsSync(s.socket)) unlinkSync(s.socket);
    },
  };
}
