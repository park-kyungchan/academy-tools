import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { AcademyHttpFailure, type SourceTransport } from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import {
  GatedWriteLedger,
  GatedWriteRefusal,
  canonicalJson,
  latestAttempts,
  sha256Hex,
  stepsOf,
  type AttemptRecord,
  type LedgerLock,
  type SendLedgerTool,
  type SettledBy,
} from '../../../../../apps/academy/dc-gang-a/src/lms/gatedWriteLedger.ts';
import { EXIT_UNAVAILABLE, EduOpsError, refuse } from './types.ts';

/**
 * The durable record of one send that the server cannot take back or tell apart from its repetition
 * (specs/edu-ops/send-attempts.md). It is the ledger of the clinic writes (`GatedWriteLedger`: append-only, synced, 0600, one lock)
 * with a file of its own beside it, for the reason given at `SEND_LEDGER_TOOLS`.
 *
 *   before_write      made before the first request of the command. Alone it proves that nothing was sent.
 *   write_dispatched  made right before the write request. From here on the effect is unknown.
 *   response_received the server acknowledged the send (and named its key, where it has one); the readback is still missing.
 *   response_unparsed the server answered, and the answer says neither yes nor no: any HTTP error status, or a page that cannot be read.
 *   reconciled        closed: `persisted`, or `absent` with what proved it (`settledBy`).
 *
 * This module knows no job: a job gives its target and reads the server (studyreport-attempt.ts, exam-attempt.ts, alimtalk-attempt.ts). What a
 * read may settle is decided here, in `verdictOf`, for all of them.
 */
export const DEFAULT_ATTEMPT_LEDGER_PATH = '/var/lib/academy-gated-writes/attempts.jsonl' as const;
/** A request may still be on its way when its process dies: "not there" counts only when the send is older than this. */
export const SETTLE_NOT_FOUND_AFTER_MS = 60_000;

export type SendState = 'not_sent' | 'uncertain' | 'confirmed' | 'not_found' | 'abandoned';

export interface AttemptLedgerOptions {
  /** Undefined: the worker's ledger. Tests pass their own. */
  ledgerPath?: string | null;
  now?: () => number;
}

export interface SendTarget {
  tool: SendLedgerTool;
  /** What may be sent once: the pupil and day, the digest of the paper, or the paper of an assignment. */
  scopeKey: string;
  day: string;
  planSha256: string;
  contentSha256: string;
  studentKey?: string;
  /** The pupils of an assignment (`iden!priNo!gradeNo!classNo`) or the reports of a notice (`report_seq!priNo`), sorted; only attempts that share a pupil meet. */
  targets?: readonly string[];
  /** The teacher approved a second notice (Alimtalk). */
  resend?: boolean;
  /** The day the notice is reserved for, null for one that goes out at once (Alimtalk). */
  reserveDay?: string | null;
  /** Notices of these reports that the server showed before this send (Alimtalk resend). */
  priorKeys?: readonly string[];
  /** Listed notices that this send passed on the teacher's word that they belong to another report (Alimtalk). */
  namedByTeacher?: AttemptRecord['namedByTeacher'];
}

export interface BeginSendRules {
  checked: readonly string[];
  /** The read-only command that settles this earlier attempt; an attempt of another plan may need the plan that made it. */
  reconcileCommand: (attempt: AttemptRecord) => string;
  /** The refusal for one confirmed attempt of this target (newest first); null: go on (the server itself shows the effect before the write). */
  onConfirmed: (attempt: AttemptRecord) => { reasonCode: string; nextAction: string } | null;
}

/** `notRecorded` of a send whose record still says only that it left: the one case in which a later reconcile must not be trusted. */
export const UNRECORDED_ANSWER =
  'What happened after the send could not be written to the attempt record; it is tried once more when this run ends. If that fails too, a later reconcile may read this send as not there: before any new send of this target, look in the LMS with the teacher.';
const UNRECORDED_SETTLEMENT = 'The result could not be written to the attempt record; the attempt stays open until reconcile reads it.';

/** The new output member of the four commands: the record of this run, and an earlier one it closed as never sent. */
export interface SendAttemptView {
  attemptId: string;
  state: SendState;
  closedNotSent?: string[];
  /** A record of this run that could not be written after the send, and what that means. */
  notRecorded?: string;
}

export function sendStateOf(attempt: AttemptRecord): SendState {
  if (attempt.state === 'persisted') return 'confirmed';
  if (attempt.state !== 'open') return attempt.settledBy === 'teacher' ? 'abandoned' : attempt.settledBy === 'readback' ? 'not_found' : 'not_sent';
  // Step A of a paper only reserves a number and lists items under it; the paper exists with step B, its save.
  return attempt.step === 'before_write' || (attempt.step === 'write_dispatched' && attempt.examStep === 'A') ? 'not_sent' : 'uncertain';
}

export const serverKeyOf = (attempt: AttemptRecord): string | null => attempt.paperKeys?.[0] ?? attempt.testno ?? null;

const pupilsOf = (targets: readonly string[] | undefined): string[] => (targets ?? []).map((t) => t.split('!')[1]!);

export function sameSendTarget(attempt: AttemptRecord, target: Pick<SendTarget, 'tool' | 'scopeKey' | 'targets'>): boolean {
  if (attempt.tool !== target.tool || attempt.scopeKey !== target.scopeKey) return false;
  if (!target.targets) return true;
  const pupils = new Set(pupilsOf(target.targets));
  return pupilsOf(attempt.targets).some((p) => pupils.has(p));
}

/** The ledger's own refusals as answers of a command; any other error as it is. */
function namedError(error: unknown, checked: readonly string[]): unknown {
  if (!(error instanceof GatedWriteRefusal)) return error;
  if (error.code === 'attempt_already_open') {
    return new EduOpsError(EXIT_UNAVAILABLE, 'system_error', error.code, checked, 'Another edu-ops send or reconcile is still running; wait until it ends, then run this command again. Nothing was sent.');
  }
  return new EduOpsError(EXIT_UNAVAILABLE, 'system_error', error.code, checked, 'The attempt record cannot be read or written, so nothing was sent. Run through edu-ops (the uid 10000 worker) and check /var/lib/academy-gated-writes; for a line of it that is torn see R13 of specs/edu-ops/send-attempts.md.');
}

/** Every attempt of the ledger, in the order it was begun, each as its latest record. */
const attemptsIn = (ledger: GatedWriteLedger): AttemptRecord[] => [...latestAttempts(ledger.read()).values()];

/**
 * The confirmed sends of one kind, for a command that wants to know what is already explained. A ledger that is not there or cannot be read
 * explains nothing; only the commands that send refuse for it.
 */
export function confirmedSends(opts: AttemptLedgerOptions, tool: SendLedgerTool): AttemptRecord[] {
  const path = opts.ledgerPath === undefined ? DEFAULT_ATTEMPT_LEDGER_PATH : opts.ledgerPath;
  if (path === null || !existsSync(path)) return [];
  try {
    return attemptsIn(new GatedWriteLedger(path)).filter((a) => a.tool === tool && sendStateOf(a) === 'confirmed');
  } catch (error) {
    if (error instanceof GatedWriteRefusal) return [];
    throw error;
  }
}

/** A record keeps at most this many server keys (`validRecord` of the ledger). */
const MAX_KEYS = 200;
const keysRecord = (serverKey: string | null, alsoKeys: readonly string[] = []): Partial<AttemptRecord> =>
  serverKey ? { paperKeys: [...new Set([serverKey, ...alsoKeys])].slice(0, MAX_KEYS) } : {};

const closing = (last: AttemptRecord, at: string, state: 'persisted' | 'absent', settledBy: SettledBy, extra: Partial<AttemptRecord> = {}): AttemptRecord => ({
  ...last,
  step: 'reconciled',
  state,
  settledBy,
  at,
  ...extra,
});

/** One running send. The ledger's lock is held until `end()`, so no other run judges this attempt while it lives. */
export class SendAttempt {
  #last: AttemptRecord;
  #lock: LedgerLock | null;
  #failure: unknown = null;
  /** From `dispatching` until the wire takes it: the next request is the one that creates something. */
  #creatingNext = false;
  #heard = false;
  #unrecorded: AttemptRecord | null = null;

  constructor(
    private readonly ledger: GatedWriteLedger,
    first: AttemptRecord,
    lock: LedgerLock,
    private readonly now: () => number,
    private readonly checked: readonly string[],
    private readonly closedNotSent: readonly string[],
  ) {
    this.#lock = lock;
    this.#last = first;
  }

  get attemptId(): string {
    return this.#last.attemptId;
  }

  get state(): SendState {
    return sendStateOf(this.#last);
  }

  view(): SendAttemptView {
    const lost = this.#unrecorded;
    return {
      attemptId: this.attemptId,
      state: this.state,
      ...(this.closedNotSent.length ? { closedNotSent: [...this.closedNotSent] } : {}),
      // A record that still says only "dispatched" is what a later read may close as "not there".
      ...(lost ? { notRecorded: this.#last.step === 'write_dispatched' && lost.state !== 'absent' ? UNRECORDED_ANSWER : UNRECORDED_SETTLEMENT } : {}),
    };
  }

  #at = (): string => new Date(this.now()).toISOString();

  #append(record: AttemptRecord): void {
    this.ledger.append(record);
    this.#last = record;
    this.#unrecorded = null;
  }

  /** A record that follows the write: if it fails, the attempt stays open, the output says so, and `end` tries once more. */
  #appendAfterSend(record: AttemptRecord): void {
    try {
      this.#append(record);
    } catch {
      this.#unrecorded = record;
    }
  }

  /** Durable right before a write request leaves; throws when it cannot be made or when this write was sent before. */
  dispatching(step: { examStep?: 'A' | 'B'; testno?: string } = {}): void {
    try {
      const sentBefore = this.#last.step !== 'before_write' && !(this.#last.step === 'write_dispatched' && this.#last.examStep === 'A' && step.examStep === 'B');
      if (sentBefore) refuse('permission_block', 'reconcile_blocks_retry', this.checked, 'This run already sent its one write request; it is never repeated.');
      this.#append({ ...this.#last, step: 'write_dispatched', at: this.#at(), ...step });
      // Step A of a paper creates nothing yet; what it is answered does not matter (`sendStateOf`).
      this.#creatingNext = step.examStep !== 'A';
    } catch (error) {
      // The LMS libraries answer "uncertain" for any error of a write call; `assertRecorded` tells that this one was never made.
      this.#failure = namedError(error, this.checked);
      throw this.#failure;
    }
  }

  /** After the library returned: a write that was held back because its record failed is a refusal, not an uncertain send. */
  assertRecorded(): void {
    if (this.#failure) throw this.#failure;
  }

  /** True once, for the request that creates something (`hearingTransport`). */
  claimCreatingRequest(): boolean {
    const claimed = this.#creatingNext;
    this.#creatingNext = false;
    return claimed;
  }

  /**
   * The server answered the creating request. An HTTP error status is an answer, not a silence: the server may have done the work before it
   * failed, turned the session away or sent the request elsewhere, so no read ever closes such an attempt as "not there".
   */
  heard(status: number): void {
    this.#heard = true;
    if (status < 200 || status >= 300) this.answeredUnreadably();
  }

  /** The command got an error instead of an answer: if one had come, it was refused unread (a login page, an empty page). */
  answerNotRead(): void {
    if (this.#heard) this.answeredUnreadably();
  }

  /** The server acknowledged the send; null when its answer names no key. */
  answered(serverKey: string | null): void {
    if (this.#last.step === 'write_dispatched') this.#appendAfterSend({ ...this.#last, step: 'response_received', ...(serverKey ? { paperKeys: [serverKey] } : {}), at: this.#at() });
  }

  /** The server answered, but not in words that say yes or no: it may well have done the work. */
  answeredUnreadably(): void {
    if (this.#last.step === 'write_dispatched') this.#appendAfterSend({ ...this.#last, step: 'response_unparsed', at: this.#at() });
  }

  /** The save read its effect back. `alsoKeys`: the other keys of a send that made several things. */
  confirm(serverKey: string | null, alsoKeys: readonly string[] = []): void {
    if (this.#last.state === 'open') this.#appendAfterSend(closing(this.#last, this.#at(), 'persisted', 'save', keysRecord(serverKey, alsoKeys)));
  }

  /** The port proves that the dispatched request never left. */
  neverLeft(): void {
    if (this.#last.state === 'open') this.#appendAfterSend(closing(this.#last, this.#at(), 'absent', 'not_sent'));
  }

  /** Closes an attempt that sent nothing and gives the lock back. An uncertain one stays open. */
  end(): void {
    if (!this.#lock) return;
    // Written now, an answer that could not be written before keeps the attempt from being closed as "not there".
    if (this.#unrecorded) this.#appendAfterSend(this.#unrecorded);
    if (this.#last.state === 'open' && this.state === 'not_sent') this.neverLeft();
    this.#lock.release();
    this.#lock = null;
  }
}

/**
 * The wire of a command, under every layer that turns an answer into an error of its own (a stale session, a refused page): the send whose
 * creating request this is hears its status.
 */
export function hearingTransport(inner: SourceTransport, sends: () => readonly (SendAttempt | null)[]): SourceTransport {
  return async (url, init) => {
    const send = sends().find((s) => s?.claimCreatingRequest());
    const response = await inner(url, init);
    send?.heard(response.status);
    return response;
  };
}

/**
 * Records the attempt before the first request. An earlier attempt of the same target that never sent is closed here (its process is
 * dead: the lock was free); one whose effect is unknown refuses `reconcile_blocks_retry` with its settling command, and 0 requests.
 */
export function beginSend(opts: AttemptLedgerOptions, target: SendTarget, rules: BeginSendRules): SendAttempt {
  const now = opts.now ?? Date.now;
  const ledger = new GatedWriteLedger(opts.ledgerPath === undefined ? DEFAULT_ATTEMPT_LEDGER_PATH : opts.ledgerPath);
  const runId = randomUUID();
  let lock: LedgerLock | null = null;
  try {
    lock = ledger.acquireLock(runId, true, now) as LedgerLock;
    const earlier = attemptsIn(ledger).filter((a) => sameSendTarget(a, target));
    const uncertain = earlier.find((a) => sendStateOf(a) === 'uncertain');
    if (uncertain) {
      const key = serverKeyOf(uncertain);
      const otherPlan = uncertain.reviewToken === target.planSha256 ? '' : `, made by another plan, planSha256 ${uncertain.reviewToken}`;
      refuse(
        'permission_block',
        'reconcile_blocks_retry',
        [...rules.checked, 'attempt ' + uncertain.attemptId],
        `An earlier send of this target is uncertain (attempt ${uncertain.attemptId}, ${uncertain.at}${key ? ', server key ' + key : ''}${otherPlan}). Nothing was sent now. Settle it by reading the server: ${rules.reconcileCommand(uncertain)}`,
      );
    }
    for (const confirmed of earlier.filter((a) => sendStateOf(a) === 'confirmed').reverse()) {
      const refusal = rules.onConfirmed(confirmed);
      if (refusal) refuse('permission_block', refusal.reasonCode, [...rules.checked, 'attempt ' + confirmed.attemptId], refusal.nextAction);
    }
    const at = new Date(now()).toISOString();
    const neverSent = earlier.filter((a) => a.state === 'open');
    for (const a of neverSent) ledger.append(closing(a, at, 'absent', 'not_sent'));
    const first: AttemptRecord = {
      kind: 'attempt',
      attemptId: randomUUID(),
      tool: target.tool,
      reviewToken: target.planSha256,
      changeSha256: target.contentSha256,
      ...(target.studentKey ? { studentKey: target.studentKey } : {}),
      ...(target.targets ? { targets: [...target.targets] } : {}),
      ...(target.resend !== undefined ? { resend: target.resend } : {}),
      ...(target.reserveDay !== undefined ? { reserveDay: target.reserveDay } : {}),
      ...(target.priorKeys?.length ? { priorKeys: [...target.priorKeys] } : {}),
      ...(target.namedByTeacher?.length ? { namedByTeacher: [...target.namedByTeacher] } : {}),
      scopeKey: target.scopeKey,
      day: target.day,
      step: 'before_write',
      state: 'open',
      at,
      runId,
    };
    ledger.append(first);
    return new SendAttempt(ledger, first, lock, now, rules.checked, neverSent.map((a) => a.attemptId));
  } catch (error) {
    lock?.release();
    throw namedError(error, rules.checked);
  }
}

// ---- reconcile ------------------------------------------------------------------------------------------------------

/**
 * What a read of the server says about one attempt.
 *   not_found  the read was complete and readable, and the effect is not there. A list that was cut, a page or a candidate that could not be
 *              opened, a missing field, or something alike under another name is never this.
 *   unclear    the read was made and does not decide; `shown` names what stands there and may be the effect (keys and times, no name).
 *   unread     the read that could decide was not made, or not to its end; `next`, or `howToRead` of the command, says how to make it, or what to do
 *              when it cannot be made. `shown` as above.
 */
export type Observation =
  | { seen: 'found'; serverKey: string; alsoKeys?: readonly string[] }
  | { seen: 'not_found' }
  | { seen: 'unclear'; reason: string; shown?: Shown }
  | { seen: 'unread'; reason: string; shown?: Shown; next?: string };
export type Shown = readonly Readonly<Record<string, unknown>>[];

export type Verdict =
  | { state: 'confirmed'; serverKey: string }
  | { state: 'not_found' }
  /** `open`: what comes next: the same read later, the read that was not made, or the teacher. */
  | { state: 'uncertain'; reason: string; open: 'too_recent' | 'unread' | 'teacher' };

/**
 * The one rule by which a read closes an uncertain attempt; every kind of send passes through it. "Not there" frees a second send, so it
 * needs all three: the server never acknowledged this one, the read was complete and readable, and it was begun long enough after the send.
 * Everything else stays uncertain with its reason, and only what a read begun late enough left undecided is offered to the teacher to close.
 */
export function verdictOf(attempt: Pick<AttemptRecord, 'step' | 'at'>, seen: Observation, readBegunMs: number): Verdict {
  if (seen.seen === 'found') return { state: 'confirmed', serverKey: seen.serverKey };
  if (seen.seen === 'unread') return { state: 'uncertain', reason: seen.reason, open: 'unread' };
  if (!(readBegunMs - Date.parse(attempt.at) >= SETTLE_NOT_FOUND_AFTER_MS)) {
    return { state: 'uncertain', reason: seen.seen === 'unclear' ? seen.reason : 'not_found_yet', open: 'too_recent' };
  }
  if (seen.seen === 'unclear') return { state: 'uncertain', reason: seen.reason, open: 'teacher' };
  if (attempt.step === 'write_dispatched') return { state: 'not_found' };
  return { state: 'uncertain', reason: attempt.step === 'response_received' ? 'acknowledged_but_not_shown' : 'answer_unreadable_and_not_shown', open: 'teacher' };
}

/** The reason when the server answered a read with an error of its own; null when it was not reached or is out of service: a later read can settle. */
export const refusedPage = (httpStatus: number): string | null =>
  httpStatus === 500 || (httpStatus >= 400 && httpStatus < 500 && ![401, 403, 408, 429].includes(httpStatus)) ? `page_refused_http_${httpStatus}` : null;

const UNREADABLE_CODE = /^[a-z0-9_]{1,80}_(?:absent_or_refused|conflict|drift|empty|invalid|not_echoed|too_large|unqualified|unreadable|unverified)$/;

/**
 * The reason when a page was answered but could not be read (the parsers refuse with a fixed code); null for every other error, such as a lost
 * connection or a failed login. Both leave the attempt uncertain; the first is told as its reason, the second fails the command.
 */
export function unreadablePage(error: unknown): string | null {
  if (error instanceof EduOpsError) return error.causeClass === 'parser_drift' ? error.reasonCode : null;
  if (error instanceof AcademyHttpFailure) return refusedPage(error.httpStatus);
  return error instanceof Error && UNREADABLE_CODE.test(error.message) ? error.message : null;
}

export interface ReconcileInput {
  checked: readonly string[];
  matches: (attempt: AttemptRecord) => boolean;
  /**
   * Read only, and a read of its own: an answer from before this call says nothing. Called for an uncertain attempt only.
   * `confirmed`: the other sends of this kind, of any target, that are confirmed by now: what they made is not this attempt's.
   */
  observe: (attempt: AttemptRecord, confirmed: readonly AttemptRecord[]) => Promise<Observation>;
  /** For an `unread` attempt: how to make the read that can settle it. */
  howToRead?: (attempt: AttemptRecord) => string;
  abandon?: string;
  approve?: string;
  /** This command as the teacher's session typed it, without --abandon. */
  command: string;
  /** What to say when no attempt of this target is recorded. */
  noneRecorded?: string;
}

export interface ReconciledAttempt {
  attemptId: string;
  kind: string;
  state: SendState;
  /** Why an uncertain attempt stays uncertain, and what stands on the server that may be it. */
  reason?: string;
  shown?: Shown;
  day: string | null;
  studentKeys: string[];
  serverKey: string | null;
  planSha256: string;
  contentSha256: string;
  openedAt: string;
  updatedAt: string;
  /** Only when a read begun late enough left the attempt undecided, or the plan it needs is lost. */
  abandonSha256?: string;
}

/** The digest the teacher approves to close one uncertain attempt: it binds the attempt's last record and what the server showed. */
export const abandonSha256Of = (attempt: AttemptRecord, reason: string, shown?: Shown): string =>
  sha256Hex(canonicalJson({ schema: 'edu-ops.attempt-abandon/1', attempt, reason, ...(shown ? { shown } : {}) }));

/**
 * Settles the attempts of one target by reading the server, as `verdictOf` decides. Only `abandon` with the digest printed for that very
 * attempt closes one that stays uncertain. 0 LMS writes.
 */
export async function reconcileSends(opts: AttemptLedgerOptions, input: ReconcileInput): Promise<Record<string, unknown>> {
  if ((input.abandon === undefined) !== (input.approve === undefined)) {
    refuse('invalid_input', 'attempt_abandon_target_invalid', ['--abandon', '--approve'], 'Pass --abandon <attemptId> together with --approve <its abandonSha256>.');
  }
  const now = opts.now ?? Date.now;
  const ledger = new GatedWriteLedger(opts.ledgerPath === undefined ? DEFAULT_ATTEMPT_LEDGER_PATH : opts.ledgerPath);
  let lock: LedgerLock | null = null;
  try {
    lock = ledger.acquireLock(randomUUID(), true, now) as LedgerLock;
    const records = ledger.read();
    const matching = [...latestAttempts(records).values()].filter(input.matches);
    // Every open attempt, and the newest closed one so that a settled target still names its state.
    const newestClosed = matching.findLast((a) => a.state !== 'open');
    const attempts: ReconciledAttempt[] = [];
    const next = new Set<string>();
    let abandoned: string | null = null;
    let standsNow = '';
    for (const open of matching.filter((a) => a.state === 'open' || a === newestClosed)) {
      let last = open;
      let reason: string | undefined;
      let shown: Shown | undefined;
      let openFor: 'too_recent' | 'unread' | 'teacher' | undefined;
      let toRead: string | undefined;
      const settle = (state: 'persisted' | 'absent', by: SettledBy, extra: Partial<AttemptRecord> = {}): void => {
        last = closing(last, new Date(now()).toISOString(), state, by, extra);
        ledger.append(last);
      };
      if (last.state === 'open' && sendStateOf(last) === 'not_sent') settle('absent', 'not_sent');
      if (sendStateOf(last) === 'uncertain') {
        const readBegunMs = now();
        let seen: Observation;
        try {
          const others = attemptsIn(ledger).filter((a) => a.tool === open.tool && a.attemptId !== open.attemptId);
          seen = await input.observe(last, others.filter((a) => sendStateOf(a) === 'confirmed'));
        } catch (error) {
          const unreadable = unreadablePage(error);
          if (unreadable === null) throw error;
          seen = { seen: 'unclear', reason: unreadable };
        }
        const verdict = verdictOf(last, seen, readBegunMs);
        if (verdict.state === 'confirmed') settle('persisted', 'readback', keysRecord(verdict.serverKey, seen.seen === 'found' ? seen.alsoKeys : []));
        else if (verdict.state === 'not_found') settle('absent', 'readback');
        else {
          reason = verdict.reason;
          shown = (seen.seen === 'unclear' || seen.seen === 'unread') && seen.shown?.length ? seen.shown : undefined;
          openFor = verdict.open;
          toRead = seen.seen === 'unread' ? (seen.next ?? input.howToRead?.(last)) : undefined;
        }
      }
      const abandonSha256 = reason && openFor === 'teacher' ? abandonSha256Of(last, reason, shown) : undefined;
      if (reason && input.abandon === last.attemptId) standsNow = ` The server answers for this attempt now: ${reason}${shown ? ', shown ' + JSON.stringify(shown) : ''}.${toRead ? ' ' + toRead : ''}`;
      if (abandonSha256 && input.abandon === last.attemptId) {
        if (input.approve !== abandonSha256) break;
        settle('absent', 'teacher', { abandonSha256 });
        abandoned = last.attemptId;
      }
      const state = sendStateOf(last);
      attempts.push({
        attemptId: last.attemptId,
        kind: last.tool.replace(/^academy_/, ''),
        state,
        ...(state === 'uncertain' ? { reason: reason!, ...(shown ? { shown } : {}) } : {}),
        day: last.day ?? null,
        studentKeys: last.studentKey ? [last.studentKey] : pupilsOf(last.targets),
        serverKey: serverKeyOf(last),
        planSha256: last.reviewToken,
        contentSha256: last.changeSha256,
        openedAt: stepsOf(records, last.attemptId)[0]!.at,
        updatedAt: last.at,
        ...(state === 'uncertain' && abandonSha256 ? { abandonSha256 } : {}),
      });
      if (state === 'uncertain') next.add(toRead ?? nextOfUncertain(openFor!, input, shown !== undefined));
    }
    if (input.abandon !== undefined && abandoned === null) {
      refuse('invalid_input', 'attempt_abandon_target_invalid', ['--abandon', '--approve'], `Only an attempt for which this command prints an abandonSha256 is closed, with exactly that digest; it prints none within ${SETTLE_NOT_FOUND_AFTER_MS / 1000} seconds of the send, nor before the read that can settle the attempt was made: ${input.command}.${standsNow}`);
    }
    return {
      status: 'reconciled',
      attempts,
      uncertainCount: attempts.filter((a) => a.state === 'uncertain').length,
      ...(abandoned ? { abandoned } : {}),
      lmsWrites: 0,
      automaticRetryAllowed: false,
      nextAction: next.size ? [...next].join(' ') : attempts.length === 0 && input.noneRecorded ? input.noneRecorded : nextOfSettled(attempts),
    };
  } catch (error) {
    throw namedError(error, input.checked);
  } finally {
    lock?.release();
  }
}

function nextOfUncertain(open: 'too_recent' | 'unread' | 'teacher', input: ReconcileInput, shown: boolean): string {
  if (open === 'too_recent') {
    return `The request is too recent to say that it was lost; run the same command again after ${SETTLE_NOT_FOUND_AFTER_MS / 1000} seconds: ${input.command}`;
  }
  return `The server's answer does not settle the attempt.${shown ? ' What may be it is named in its shown.' : ''} Look at it in the LMS with the teacher; only on the teacher's explicit word that it did not land: ${input.command} --abandon <attemptId> --approve <its abandonSha256> (a local record only, 0 LMS writes).`;
}

function nextOfSettled(attempts: readonly ReconciledAttempt[]): string {
  const newest = attempts.at(-1);
  if (!newest) return 'No attempt of this target is recorded: edu-ops sent nothing for it since it keeps this record.';
  return newest.state === 'confirmed'
    ? `The send reached the server${newest.serverKey ? ' (server key ' + newest.serverKey + ')' : ''}; do not send it again.`
    : `Nothing of this target is open (${newest.state === 'abandoned' ? 'the teacher closed the last attempt' : 'the last send left no effect'}); a new send needs a valid approval of the teacher.`;
}
