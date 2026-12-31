import type { AcademyReadCache } from './cache.ts';
import { LIST_CUT, alimtalkReconcileCommand, alimtalkScope, createAttemptAlimtalkFence, observeAlimtalk, ourNoticesOfOtherDays, type AlimtalkAttemptFence } from './alimtalk-attempt.ts';
import { hearingTransport, reconcileSends, type SendAttemptView } from './attempt-ledger.ts';
import { createHash } from 'node:crypto';
import { ONT_BIN } from './runner.ts';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  ACADEMY_ORIGIN,
  AcademyHttpClient,
  StaleSessionError,
  executeWithOwnerSession,
  isStaleSessionResponse,
  runInRequestMode,
  type AcademyCredential,
  type AcademyPrincipal,
  type OwnerSessionCache,
  type SourceTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import {
  DailyReportAlimtalkRefusal,
  cancelScheduledAlimtalk,
  executeAlimtalkDispatch,
  planAlimtalkDispatch,
  planCancelAlimtalk,
  refusePlanWithReportInput,
  verifyAlimtalkPlanApproval,
  type AlimtalkDispatchPlan,
  type AlimtalkLedgerFence,
  type AlimtalkListCut,
  type CancelAlimtalkPlan,
  type CancelScheduledAlimtalkResult,
  type DailyReportAlimtalkTransport,
  type ExecuteAlimtalkDispatchResult,
  type HttpResponseLike,
  type OtherReport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/dailyReportAlimtalkProtocol.ts';
import {
  EXIT_REFUSED,
  EXIT_UNAVAILABLE,
  EduOpsError,
  beforeAnyWrite,
  executeInStrictReadMode,
  guardReadOnlyRequest,
  redactSensitive,
  refuse,
  seoulDateString,
  type CauseClass,
} from './types.ts';

export interface AlimtalkCommandRuntime {
  principal: AcademyPrincipal;
  credential: () => AcademyCredential;
  transport?: SourceTransport;
  sessionCache?: OwnerSessionCache | null;
  noSessionCache?: boolean;
  alimtalkTransport?: DailyReportAlimtalkTransport;
  ledgerFence?: AlimtalkLedgerFence;
  /** The attempt ledger of a StudyReport creation and of a notice (default DEFAULT_ATTEMPT_LEDGER_PATH). */
  attemptLedgerPath?: string | null;
  /** Reads the DayRecord pages of these days for the reports of these pupils: their send pages may explain a listed notice. */
  reportsOfDays?: (studentKeys: readonly string[], days: readonly string[]) => Promise<OtherReport[]>;
  cache?: () => AcademyReadCache;
  now?: () => number;
}

const INVALID_INPUT_CODES = new Set([
  'daily_report_form_invalid',
  'alimtalk_reserve_datetime_invalid',
  'alimtalk_plan_invalid',
  'alimtalk_target_not_found',
  'alimtalk_resend_not_needed',
  'alimtalk_other_notice_unmatched',
]);

const PERMISSION_BLOCK_CODES = new Set([
  'user_approval_required',
  'approval_plan_mismatch',
  'approval_expired',
  'alimtalk_already_sent',
  'alimtalk_other_notice_unexplained',
  'alimtalk_not_cancellable',
  'dispatch_fenced',
  'reconcile_blocks_retry',
  'report_input_mismatch',
]);

const PARSER_DRIFT_CODES = new Set([
  'alimtalk_target_page_unreadable',
  'alimtalk_list_unreadable',
  'daily_report_response_unreadable',
]);

export function mapAlimtalkRefusal(error: unknown, checked: readonly string[]): never {
  if (error instanceof EduOpsError) throw error;
  if (error instanceof DailyReportAlimtalkRefusal) {
    let causeClass: CauseClass = 'system_error';
    let exitCode: typeof EXIT_REFUSED | typeof EXIT_UNAVAILABLE = EXIT_UNAVAILABLE;
    if (INVALID_INPUT_CODES.has(error.code)) {
      causeClass = 'invalid_input';
      exitCode = EXIT_REFUSED;
    } else if (PERMISSION_BLOCK_CODES.has(error.code)) {
      causeClass = 'permission_block';
      exitCode = EXIT_REFUSED;
    } else if (PARSER_DRIFT_CODES.has(error.code)) {
      causeClass = 'parser_drift';
      exitCode = EXIT_UNAVAILABLE;
    }
    const unexplainedOnly = error.code === 'alimtalk_already_sent' && error.metadata?.unexplainedOnly === true;
    const reasonCode = unexplainedOnly ? 'alimtalk_other_notice_unexplained' : error.code;
    const nextAction =
      error.code === 'report_input_mismatch'
        ? 'This plan file carries a StudyReport form that was to be saved before the notice. edu-ops alimtalk send saves no report, so the parents would get the report as it is in the LMS. Bring it there to what the teacher wants (one that does not exist yet: edu-ops studyreport plan, then edu-ops studyreport save) and plan again without one: edu-ops alimtalk plan --date <YYYY-MM-DD> --target <report_seq> --out <file>. Nothing was saved or sent.'
        : error.code === 'user_approval_required'
        ? 'Run with --dry-run to inspect the planSha256, then pass --approve <planSha256> after teacher approval.'
        : error.code === 'approval_plan_mismatch'
          ? 'Re-run --dry-run and pass the exact matching --approve <planSha256>.'
          : error.code === 'approval_expired'
            ? 'Plan approval expired (>15m); generate a fresh --dry-run plan and obtain approval again.'
            : unexplainedOnly
              ? unexplainedNext(error.metadata!)
            : error.code === 'alimtalk_other_notice_unmatched'
              ? `--other-notice "${String(error.metadata?.named)}" names ${String(error.metadata?.matches)} of the listed notices of these pupils since the day of the report; each must name exactly one. ${(error.metadata?.listed as readonly string[]).length ? `They are: ${(error.metadata?.listed as readonly string[]).map((n) => `"${n}"`).join(', ')}.` : 'There is none, so plan without it.'}`
            : error.code === 'alimtalk_list_unreadable' && typeof error.metadata?.cut === 'string'
              ? cutListNext(error.metadata.cut as AlimtalkListCut, String(error.metadata.reportDate))
            : error.code === 'alimtalk_reserve_datetime_invalid'
              ? 'Give --reserve "YYYY-MM-DD HH:mm" in Korean time, later than now; when the time has passed since the plan, plan again.'
            : error.code === 'alimtalk_already_sent'
              ? (typeof error.metadata?.conflictSummary === 'string' && error.metadata.conflictSummary
                ? `Target report was already sent or scheduled (${error.metadata.conflictSummary}); inspect alimtalk list or pass --allow-resend with explicit teacher approval.`
                : 'Target report was already sent or scheduled; inspect alimtalk list or pass --allow-resend with explicit teacher approval.')
              : error.code === 'alimtalk_resend_not_needed'
                ? 'No conflicting notice blocks this report; remove --allow-resend and run without it so duplicate protection stays active.'
              : error.code === 'alimtalk_target_not_found'
                ? 'No StudyReport with that report_seq on this date. --target takes a report_seq (records[].reportSeq of edu-ops dailyrecord get), not a student or record key; or pass --student <name|key>.'
              : error.code === 'alimtalk_not_cancellable'
                ? 'Only scheduled (reserved) Alimtalk dispatches can be cancelled; already-delivered messages cannot be cancelled.'
                : `Alimtalk protocol refused with ${error.code}; inspect target state before retrying.`;
    throw new EduOpsError(exitCode, causeClass, reasonCode, checked, nextAction);
  }
  throw error;
}

/** A listed notice of the pupil that nothing explains: the row, and the teacher's two ways on. */
function unexplainedNext(metadata: NonNullable<DailyReportAlimtalkRefusal['metadata']>): string {
  const names = metadata.otherNotices as readonly string[];
  return (
    `The list shows a notice of this pupil since the day of the report, and nothing shows which report it was for (${String(metadata.conflictSummary)}). Nothing was sent. Ask the teacher. ` +
    'If it was this report, it is sent or reserved: do not send it again. ' +
    (metadata.cancellationUnread === true
      ? 'A row whose cancellation cannot be read has the word for cancelled where a control may stand as well: look at it in the LMS, and only if it is cancelled there does it count as one of another report. '
      : '') +
    (names.length ? `If it belongs to another report, plan again with ${names.map((n) => `--other-notice "${n}"`).join(' ')}, only on the teacher's word for exactly ${names.length === 1 ? 'this row' : 'these rows'}.` : '') +
    (metadata.unnameable === true ? ' A row without a time or key of its own cannot be named: look in the LMS; --allow-resend only with explicit teacher approval.' : '')
  );
}

/** A list that does not go back to the day of the report: why, and what the teacher can do. */
function cutListNext(cut: AlimtalkListCut, reportDate: string): string {
  const lookThere = 'Look in the LMS with the teacher whether the notice of this report went out.';
  const next = {
    page_failed: 'Plan again in a minute.',
    page_not_as_asked: 'Plan again in a minute; if it stays so, the page has changed.',
    month_over_one_page: lookThere,
    too_many_requests: 'Plan fewer pupils at once; for a report of long ago, or a reservation far ahead, look in the LMS.',
    too_slow: 'Plan again later.',
    pupil_name_unknown: 'Look at the report in the LMS.',
    name_listed_otherwise: lookThere,
    rows_moved: 'Plan again in a minute.',
  }[cut];
  return `The list of notices could not be read back to the day of the report (${reportDate}): ${LIST_CUT[cut].why}. A notice may stand there unseen, so nothing was sent. ${next}`;
}

export function readJsonObjectFile(filePath: string, checked: readonly string[]): Record<string, unknown> {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    refuse('invalid_input', 'input_file_unreadable', checked, `Could not read JSON file: ${filePath}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    refuse('invalid_input', 'input_json_invalid', checked, `File is not valid JSON: ${filePath}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    refuse('invalid_input', 'input_json_invalid', checked, `Expected a JSON object in ${filePath}`);
  }
  return parsed as Record<string, unknown>;
}

function parseCsvList(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const val of values) {
    for (const piece of val.split(',')) {
      const trimmed = piece.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

/**
 * Wraps an authenticated `AcademyHttpClient` + `SourceTransport` as a pinned
 * `DailyReportAlimtalkTransport` bound strictly to `ACADEMY_ORIGIN` (`https://dc.gang-a.kr`).
 */
function buildClientBackedAlimtalkTransport(
  client: AcademyHttpClient,
  baseTransport: SourceTransport,
  readOnly: boolean,
): DailyReportAlimtalkTransport {
  const send = async (
    path: string,
    init: RequestInit,
  ): Promise<HttpResponseLike> => {
    const url = new URL(path, ACADEMY_ORIGIN);
    if (url.origin !== ACADEMY_ORIGIN || url.username || url.password || url.hash) {
      throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid');
    }
    if (readOnly) {
      guardReadOnlyRequest(url.href, init);
    }
    const session = client.exportSessionCookie();
    if (!session) {
      throw new DailyReportAlimtalkRefusal('authentication_required');
    }
    const headers = new Headers(init.headers);
    headers.set('Cookie', `JSESSIONID=${session.jsessionId}`);
    headers.set('Origin', ACADEMY_ORIGIN);
    headers.set('Referer', `${ACADEMY_ORIGIN}/c_login.jsp`);
    const resp = await baseTransport(url.href, {
      ...init,
      // A write gets a connection of its own: on a reused one the runtime may send a request again by itself (academyHttpClient.ts `#request`).
      ...(readOnly ? {} : { keepalive: false }),
      headers,
      redirect: 'manual',
      cache: 'no-store',
      signal: init.signal ?? AbortSignal.timeout(20000),
    });
    const body = await resp.text();
    if (isStaleSessionResponse(resp, body, { emptyBodyIsStale: true, allowHttp500Stale: readOnly })) {
      client.close();
      throw new StaleSessionError('alimtalk_stale_session');
    }
    return { status: resp.status, body };
  };

  return {
    async requireFreshAuth(): Promise<void> {
      if (!client.exportSessionCookie()) {
        throw new DailyReportAlimtalkRefusal('authentication_required');
      }
    },
    async get(path: string): Promise<HttpResponseLike> {
      return send(path, { method: 'GET' });
    },
    async postForm(
      path: string,
      body: string,
      headers: Readonly<Record<string, string>>,
    ): Promise<HttpResponseLike> {
      if (readOnly) {
        refuse('permission_block', 'write_forbidden', [path], 'Write POST forbidden in dry-run/plan mode.');
      }
      return send(path, { method: 'POST', body, headers: { ...headers } });
    },
    async postJson(
      path: string,
      body: string,
      headers: Readonly<Record<string, string>>,
    ): Promise<HttpResponseLike> {
      if (readOnly) {
        refuse('permission_block', 'write_forbidden', [path], 'Write POST forbidden in dry-run/plan mode.');
      }
      return send(path, { method: 'POST', body, headers: { ...headers } });
    },
  };
}

export async function withAlimtalkTransport<T>(
  rt: AlimtalkCommandRuntime,
  mode: 'read' | 'write',
  fn: (transport: DailyReportAlimtalkTransport) => Promise<T>,
): Promise<T> {
  if (rt.alimtalkTransport) {
    if (mode === 'read') {
      const readGuarded: DailyReportAlimtalkTransport = {
        requireFreshAuth: () => rt.alimtalkTransport!.requireFreshAuth(),
        get: (path) => rt.alimtalkTransport!.get(path),
        postForm: async () => {
          refuse('permission_block', 'write_forbidden', ['alimtalk plan'], 'Dry-run plan forbids write POSTs.');
        },
        postJson: async () => {
          refuse('permission_block', 'write_forbidden', ['alimtalk plan'], 'Dry-run plan forbids write POSTs.');
        },
      };
      return fn(readGuarded);
    }
    return fn(rt.alimtalkTransport);
  }

  const baseTransport = rt.transport ?? fetch;
  if (mode === 'read') {
    return executeInStrictReadMode(() =>
      executeWithOwnerSession({
        mode: 'read',
        principal: rt.principal,
        credential: rt.credential,
        transport: baseTransport,
        sessionCache: rt.sessionCache ?? null,
        noSessionCache: rt.noSessionCache ?? !rt.sessionCache,
        run: (client) => fn(buildClientBackedAlimtalkTransport(client, baseTransport, true)),
      }),
    );
  }

  return runInRequestMode('write', () =>
    executeWithOwnerSession({
      mode: 'write',
      principal: rt.principal,
      credential: rt.credential,
      transport: baseTransport,
      sessionCache: null,
      noSessionCache: true,
      run: (client) => fn(buildClientBackedAlimtalkTransport(client, baseTransport, false)),
    }),
  );
}

/**
 * Picks the StudyReport target of one student's DailyRecord rows on one date (`readDailyRecord` records): every observed row
 * must carry the same created report (rows of one student and date may share it), else a refusal that says why.
 */
export function selectReportTarget(
  records: readonly Record<string, unknown>[],
  checked: readonly string[],
): { reportSeq: string; recordKeys: string[] } {
  const observed = records.filter((r) => r.recordStatus === 'observed');
  if (observed.length === 0) {
    const reason = typeof records[0]?.reasonCode === 'string' ? (records[0].reasonCode as string) : 'no_record_on_date';
    refuse(
      reason === 'prior_teacher_scope_forbidden' ? 'permission_block' : 'no_data',
      reason,
      checked,
      'The student has no DailyRecord row on this date for this teacher; check the date and student.',
    );
  }
  const recordKeys = observed.map((r) => String(r.recordKey ?? ''));
  if (observed.some((r) => r.reportState === 'drift')) {
    refuse(
      'parser_drift',
      'report_target_drift',
      checked,
      'A StudyReport control on the DayRecord page does not match its row; open the report from the LMS DayRecord page.',
    );
  }
  const seqs = [...new Set(observed.map((r) => (r.reportState === 'created' && typeof r.reportSeq === 'string' ? r.reportSeq : null)))];
  if (seqs.length === 1 && seqs[0] !== null && /^[1-9][0-9]{0,15}$/.test(seqs[0])) {
    return { reportSeq: seqs[0], recordKeys };
  }
  const states = new Set(observed.map((r) => r.reportState));
  if (observed.length > 1 && !(states.size === 1 && (states.has('not_created') || states.has('no_control')))) {
    const keys = observed.map((r) => `recordKey ${String(r.recordKey)} reportSeq ${String(r.reportSeq ?? 'none')}`);
    refuse(
      'invalid_input',
      'report_target_ambiguous',
      checked,
      `The student has ${observed.length} DailyRecord rows on this date with different reports (${keys.join('; ')}); pass --target <reportSeq> for one of them.`,
    );
  }
  if (states.size === 1 && states.has('not_created')) {
    refuse(
      'no_data',
      'study_report_not_created',
      checked,
      'The StudyReport of this DailyRecord is not created yet (report_seq 0); create it with edu-ops studyreport plan, then edu-ops studyreport save, then plan again.',
    );
  }
  refuse(
    'parser_drift',
    'report_control_missing',
    checked,
    'The DailyRecord row has no StudyReport control on the DayRecord page; check the row in the LMS.',
  );
}

export interface AlimtalkPlanCommandInput {
  reportDate: string;
  targetReportSeqs: readonly string[];
  allReportSeqs?: readonly string[];
  reserveDateTime?: string;
  allowResend?: boolean;
  /** The teacher's words for listed notices that belong to another report. */
  otherNotices?: readonly string[];
  outPath?: string;
  /** Set by `--student`: the send page must name this student for the target, checked before any --out file is written. */
  expectedStudentKey?: string;
}

export interface AlimtalkPlanCommandOutput {
  plan: AlimtalkDispatchPlan;
  planSha256: string;
  mode: 'immediate' | 'scheduled';
  targetCount: number;
  writesAttempted: 0;
  /** Said when the list shows other notices of these pupils since the day of the report (plan.otherNotices). */
  note?: string;
  savedToPath?: string;
}

const OTHER_NOTICES =
  "plan.otherNotices are the listed notices of these pupils since the day of the report. explainedBy says what shows that each is another report's: send_page (the send page of that report day names it), our_send (edu-ops sent it for that day), teacher (only the teacher's word), null (nothing; only a resend passes it). Show them to the teacher before the approval.";

/** How far from the day of the report another report is looked for, before and after it; the days asked for stay at most 13. */
const DAYS_BEFORE = 7;
const DAYS_AFTER = 6;

/**
 * The reports of other days that may explain what a plan was refused for: only listed notices without an explanation, and only when the days can
 * be read. A look that fails explains nothing, so the refusal with its rows and its way on stands.
 */
async function reportsThatMayExplain(rt: AlimtalkCommandRuntime, error: unknown, reportDate: string): Promise<OtherReport[]> {
  if (!rt.reportsOfDays || !(error instanceof DailyReportAlimtalkRefusal) || error.metadata?.unexplainedOnly !== true) return [];
  const pupils = error.metadata.conflictStudentKeys as readonly string[];
  const today = seoulDateString(rt.now?.() ?? Date.now());
  const days: string[] = [];
  for (let i = -DAYS_BEFORE; i <= DAYS_AFTER; i++) {
    const day = new Date(Date.parse(`${reportDate}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
    if (i !== 0 && day <= today) days.push(day);
  }
  if (pupils.length === 0 || days.length === 0) return [];
  try {
    return await rt.reportsOfDays(pupils, days);
  } catch {
    return [];
  }
}

/** `edu-ops alimtalk plan` (--dry-run): 0 write requests, emits deterministic `planSha256`. */
export async function runAlimtalkPlan(
  rt: AlimtalkCommandRuntime,
  input: AlimtalkPlanCommandInput,
): Promise<AlimtalkPlanCommandOutput> {
  const checked = ['alimtalk plan'];
  try {
    const targets = parseCsvList(input.targetReportSeqs);
    const allSeqs =
      input.allReportSeqs && input.allReportSeqs.length > 0
        ? parseCsvList(input.allReportSeqs)
        : targets;
    if (targets.length === 0) {
      refuse(
        'invalid_input',
        'alimtalk_plan_invalid',
        checked,
        'Pass --target <report_seq> (or comma-separated --targets <s1,s2>) and --date YYYY-MM-DD.',
      );
    }

    const planWith = (otherReports: readonly OtherReport[]) =>
      withAlimtalkTransport(rt, 'read', (transport) =>
        planAlimtalkDispatch(transport, {
          allReportSeqList: allSeqs,
          targetReportSeqList: targets,
          reportDate: input.reportDate,
          reserveDateTime: input.reserveDateTime ?? '',
          allowResend: input.allowResend === true,
          now: rt.now?.(),
          ourOtherNotices: ourNoticesOfOtherDays({ ledgerPath: rt.attemptLedgerPath }, input.reportDate),
          otherReports,
          otherNotices: input.otherNotices,
        }),
      );
    let plan: AlimtalkDispatchPlan;
    try {
      plan = await planWith([]);
    } catch (error) {
      const others = await reportsThatMayExplain(rt, error, input.reportDate);
      if (others.length === 0) throw error;
      plan = await planWith(others);
    }

    if (input.expectedStudentKey !== undefined) {
      // A wrong row match must never leave an approvable plan behind: refuse before the --out write.
      const pageStudents = plan.targetSummary.map((t) => t.studentKey);
      if (pageStudents.length !== 1 || pageStudents[0] !== input.expectedStudentKey) {
        refuse(
          'parser_drift',
          'report_target_student_mismatch',
          [...checked, 'send_studyreport_alimtalk.jsp'],
          'The send page does not name the same student for this report_seq; do not send, check the report in the LMS.',
        );
      }
    }

    if (input.outPath) {
      writeFileSync(input.outPath, JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
    }

    return redactSensitive({
      plan,
      planSha256: plan.planSha256,
      mode: plan.mode,
      targetCount: plan.targetReportSeqList.length,
      writesAttempted: 0,
      ...(plan.otherNotices ? { note: OTHER_NOTICES } : {}),
      ...(input.outPath ? { savedToPath: input.outPath } : {}),
    });
  } catch (error) {
    mapAlimtalkRefusal(error, checked);
  }
}

export interface AlimtalkSendCommandInput {
  planPath?: string;
  reportDate?: string;
  targetReportSeqs?: readonly string[];
  allReportSeqs?: readonly string[];
  reserveDateTime?: string;
  allowResend?: boolean;
  dryRun?: boolean;
  approve?: string;
  outPath?: string;
}

export interface AlimtalkSendCommandOutput {
  dryRun: boolean;
  plan?: AlimtalkDispatchPlan;
  planSha256: string;
  dispatch?: ExecuteAlimtalkDispatchResult;
  /** The record of the notice itself. */
  attempt?: SendAttemptView;
  /** The read-only command that settles the notice. */
  reconcileCommand?: string;
}

/**
 * `edu-ops alimtalk send`:
 * - With `--dry-run`: runs `planAlimtalkDispatch` with 0 writes and returns `planSha256`.
 * - Without `--dry-run`: requires `--approve <planSha256>` (single gate, 0 HTTP calls if missing),
 *   executes `sendMultiStudyReport` with live dedup + 0 auto-retries + readback.
 */
export async function runAlimtalkSend(
  rt: AlimtalkCommandRuntime,
  input: AlimtalkSendCommandInput,
): Promise<AlimtalkSendCommandOutput> {
  const checked = ['alimtalk send'];
  try {
    if (input.dryRun) {
      if (input.planPath) {
        const loaded = readJsonObjectFile(input.planPath, checked) as unknown as AlimtalkDispatchPlan;
        // The live send refuses such a plan (verifyAlimtalkPlanApproval), so it is not given back as one to approve.
        refusePlanWithReportInput(loaded);
        if (!loaded || typeof loaded.planSha256 !== 'string' || !Array.isArray(loaded.targetReportSeqList)) {
          refuse('invalid_input', 'alimtalk_plan_invalid', checked, 'Invalid plan JSON file.');
        }
        if (input.allowResend && !loaded.allowResend) {
          throw new DailyReportAlimtalkRefusal('alimtalk_resend_not_needed');
        }
        return redactSensitive({
          dryRun: true,
          plan: loaded,
          planSha256: loaded.planSha256,
        });
      }
      const planned = await runAlimtalkPlan(rt, {
        reportDate: input.reportDate ?? '',
        targetReportSeqs: input.targetReportSeqs ?? [],
        allReportSeqs: input.allReportSeqs,
        reserveDateTime: input.reserveDateTime,
        allowResend: input.allowResend,
        outPath: input.outPath,
      });
      return redactSensitive({
        dryRun: true,
        plan: planned.plan,
        planSha256: planned.planSha256,
      });
    }

    // Fail-closed BEFORE any HTTP call when --approve is omitted or malformed
    if (!input.approve || !/^[a-f0-9]{64}$/.test(input.approve)) {
      throw new DailyReportAlimtalkRefusal('user_approval_required');
    }

    // Live send requires a saved --plan file so the approved expiresAt and targetData are verified offline
    // with 0 HTTP calls (matching dailyrecord apply and studyreport save). Use --dry-run without --plan.
    if (!input.planPath) {
      refuse(
        'invalid_input',
        'alimtalk_plan_invalid',
        checked,
        'Live alimtalk send requires --plan <file> from "edu-ops alimtalk plan --out <file>" so the approved expiresAt is verified with 0 HTTP calls; use --dry-run to preview without --plan.',
      );
    }

    const loaded = readJsonObjectFile(input.planPath, checked);
    if (loaded.protocol !== 'studyreport_alimtalk_v4' || typeof loaded.planSha256 !== 'string') {
      throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid');
    }
    const plan = loaded as unknown as AlimtalkDispatchPlan;

    // Refuse a plan with a StudyReport form (R18), then validate full approval digest (recomputed, including
    // bound expiresAt and sendPayload consistency) and TTL strictly offline BEFORE opening a fresh write session.
    const nowMs = rt.now?.() ?? Date.now();
    verifyAlimtalkPlanApproval(plan, input.approve, nowMs);
    if (input.allowResend && !plan.allowResend) {
      throw new DailyReportAlimtalkRefusal('alimtalk_resend_not_needed', {
        reportDate: plan.reportDate,
        targetReportSeqs: plan.targetReportSeqList,
      });
    }

    const given = rt.ledgerFence ?? defaultLedgerFence();
    const recorded: AlimtalkAttemptFence | null = given ? null : createAttemptAlimtalkFence({ ledgerPath: rt.attemptLedgerPath, now: rt.now }, checked);

    try {
      const wired = { ...rt, transport: hearingTransport(rt.transport ?? fetch, () => [recorded?.current() ?? null]) };
      return await withAlimtalkTransport(wired, 'write', async (transport) => {
        const dispatch = await executeAlimtalkDispatch(transport, {
          plan,
          approvedPlanSha256: input.approve,
          clock: rt.now ?? Date.now,
          ourOtherNotices: ourNoticesOfOtherDays({ ledgerPath: rt.attemptLedgerPath }, plan.reportDate),
          ledgerFence: given ?? recorded!,
          updateCache: (rows) => rt.cache?.().upsertAlimtalkDispatches(rows.map(row => ({
            alim_key: String(row.alimKey), student_id: row.studentKey, report_seq: row.reportSeq,
            report_date: row.reportDate, is_reserve: row.isReserve, sent_datetime: null,
            status: row.isReserve ? 'scheduled_confirmed' : 'sent_confirmed', template_kind: null,
            teacher_id: rt.principal.teacherKey,
          }))),
        });

        return redactSensitive({
          dryRun: false,
          planSha256: plan.planSha256,
          dispatch,
          ...(recorded?.view() ? { attempt: recorded.view()!, reconcileCommand: alimtalkReconcileCommand(plan.reportDate) } : {}),
        });
      });
    } catch (error) {
      // With edu-ops' own fence, recorded.current() stays null until beginSend returns inside beginDispatch, which precedes the single POST in every path.
      if (recorded && recorded.current() === null && !(error instanceof DailyReportAlimtalkRefusal)) {
        throw beforeAnyWrite(error, checked);
      }
      throw error;
    } finally {
      recorded?.end();
    }
  } catch (error) {
    mapAlimtalkRefusal(error, checked);
  }
}

export interface AlimtalkReconcileCommandInput {
  reportDate: string;
  abandon?: string;
  approve?: string;
}

/**
 * `edu-ops alimtalk reconcile --date <d>`: settles the recorded notices of one report day by reading the send page and the list (0 LMS writes).
 * The record names the reports, so no plan is needed.
 */
export async function runAlimtalkReconcile(rt: AlimtalkCommandRuntime, input: AlimtalkReconcileCommandInput): Promise<Record<string, unknown>> {
  const checked = ['alimtalk reconcile'];
  try {
    const { tool, scopeKey } = alimtalkScope(input.reportDate);
    const result = await reconcileSends(
      { ledgerPath: rt.attemptLedgerPath, now: rt.now },
      {
        checked,
        matches: (attempt) => attempt.tool === tool && attempt.scopeKey === scopeKey,
        observe: (attempt, confirmed) => withAlimtalkTransport(rt, 'read', (transport) => observeAlimtalk(transport, attempt, confirmed)),
        abandon: input.abandon,
        approve: input.approve,
        command: alimtalkReconcileCommand(input.reportDate),
        noneRecorded: `No notice for a report of ${input.reportDate} is recorded. --date is the day of the report, not the day the notice went out: for a report of another day give that day.`,
      },
    );
    return { ...result, reportDate: input.reportDate };
  } catch (error) {
    mapAlimtalkRefusal(error, checked);
  }
}

export interface AlimtalkCancelCommandInput {
  alimKey: string;
  reportDate?: string;
  targetReportSeqs?: readonly string[];
  allReportSeqs?: readonly string[];
  dryRun?: boolean;
  approve?: string;
}

export interface AlimtalkCancelCommandOutput {
  dryRun: boolean;
  plan?: CancelAlimtalkPlan;
  planSha256: string;
  cancel?: CancelScheduledAlimtalkResult;
}

/**
 * `edu-ops alimtalk cancel`:
 * - With `--dry-run`: computes deterministic `planSha256` with 0 HTTP requests.
 * - Without `--dry-run`: requires `--approve <planSha256>`, verifies `sent_is_reserve`,
 *   executes `cancelAlimtalk` with 0 auto-retries, and confirms via readback.
 */
export async function runAlimtalkCancel(
  rt: AlimtalkCommandRuntime,
  input: AlimtalkCancelCommandInput,
): Promise<AlimtalkCancelCommandOutput> {
  const checked = ['alimtalk cancel'];
  try {
    const targets = input.targetReportSeqs ? parseCsvList(input.targetReportSeqs) : undefined;
    const allSeqs = input.allReportSeqs ? parseCsvList(input.allReportSeqs) : undefined;

    const plan = planCancelAlimtalk({
      alimKey: input.alimKey,
      ...(input.reportDate ? { reportDate: input.reportDate } : {}),
      ...(allSeqs && allSeqs.length > 0 ? { allReportSeqList: allSeqs } : {}),
      ...(targets && targets.length > 0 ? { targetReportSeqList: targets } : {}),
    });

    if (input.dryRun) {
      return redactSensitive({
        dryRun: true,
        plan,
        planSha256: plan.planSha256,
      });
    }

    if (!input.approve || !/^[a-f0-9]{64}$/.test(input.approve)) {
      throw new DailyReportAlimtalkRefusal('user_approval_required');
    }
    if (input.approve !== plan.planSha256) {
      throw new DailyReportAlimtalkRefusal('approval_plan_mismatch');
    }

    const cancel = await withAlimtalkTransport(rt, 'write', (transport) =>
      cancelScheduledAlimtalk(transport, {
        alimKey: plan.alimKey,
        approvedPlanSha256: input.approve,
        ...(plan.reportDate ? { reportDate: plan.reportDate } : {}),
        ...(plan.allReportSeqList ? { allReportSeqList: plan.allReportSeqList } : {}),
        ...(plan.targetReportSeqList ? { targetReportSeqList: plan.targetReportSeqList } : {}),
      }),
    );

    return redactSensitive({
      dryRun: false,
      planSha256: plan.planSha256,
      cancel,
    });
  } catch (error) {
    mapAlimtalkRefusal(error, checked);
  }
}

// ---- Ontology dispatch ledger (`academy` v2: begin / settle / reconcile) ---------------------------

export type OntActionApplier = (payload: Record<string, unknown>) => { exitCode: number; stderr: string; stdout?: string };

const LEDGER_NAMESPACE = { instance: 'academy://owner', account: 'teacher' } as const;

/** `ont` accepts request ids of `[A-Za-z0-9._-]` only. */
function safeRequestId(id: string): string {
  // `ont` caps request ids at 64 chars: keep a short readable prefix and hash the rest.
  const prefix = id.split(':')[0].replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 20);
  return `${prefix}-${createHash('sha256').update(id).digest('hex').slice(0, 32)}`;
}

function ledgerAttemptKey(studentKey: string, reportDate: string, reportSeq: string, planSha256: string): string {
  return `${studentKey}:${reportDate}:${reportSeq}:${planSha256.slice(0, 16)}`;
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Store dir of the owner `academy` ledger (`<root>.ledger`): `EDU_OPS_LEDGER_STORE_DIR`; undefined when unset (never the read cache store). */
export function defaultLedgerStoreDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.EDU_OPS_LEDGER_STORE_DIR?.trim() || undefined;
}

function defaultLedgerFence(): AlimtalkLedgerFence | undefined {
  const dir = defaultLedgerStoreDir();
  if (!dir) return undefined;
  return createOntAlimtalkLedgerFence(createOntActionApplier(dir, process.env.EDU_OPS_ONT_BIN?.trim() || ONT_BIN));
}

/** Applier that runs `ont --sql-store <dir> action apply` (same call shape as `createCliOntRunner`). */
export function createOntActionApplier(storeDir: string, ontBin = 'ont'): OntActionApplier {
  return payload => {
    const res = spawnSync(ontBin, ['--sql-store', storeDir, 'action', 'apply'], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
    });
    return { exitCode: res.status ?? 1, stderr: res.stderr ?? '', stdout: res.stdout ?? '' };
  };
}

/**
 * Ledger fence applying `begin_alimtalk_dispatch` (durable, before the send POST) and
 * `settle_alimtalk_dispatch` after verified readback. An open attempt for the same
 * (student, report_date, report_seq) refuses `dispatch_fenced`; any other store failure
 * refuses `reconcile_blocks_retry`, in both cases before any HTTP POST.
 */
export function createOntAlimtalkLedgerFence(apply: OntActionApplier, now: () => number = Date.now): AlimtalkLedgerFence {
  const open: Array<{ key: string; reportSeq: string }> = [];
  const studentRef = (studentKey: string) => ({
    object_type: 'student',
    namespace: LEDGER_NAMESPACE,
    native_key: studentKey,
  });
  const attemptRef = (key: string) => ({
    object_type: 'alimtalk_dispatch_attempt',
    namespace: LEDGER_NAMESPACE,
    native_key: key,
  });
  return {
    async beginDispatch(ctx) {
      const targets = ctx.targets ?? ctx.targetReportSeqs.map(reportSeq => ({ reportSeq, studentKey: null }));
      for (const t of targets) {
        if (!t.studentKey) throw new DailyReportAlimtalkRefusal('reconcile_blocks_retry');
        const key = `${ledgerAttemptKey(t.studentKey, ctx.reportDate, t.reportSeq, ctx.planSha256)}:${now()}`; // unique per begin: a reconciled attempt object survives
        const reg = apply({
          action_type: 'register_student',
          request_id: safeRequestId(`alim-reg:${t.studentKey}`),
          parameters: {
            scope: studentRef(t.studentKey),
            source_namespace: 'academy://lms',
            teacher_id: LEDGER_NAMESPACE.account,
            student_id: t.studentKey,
          },
        });
        if (reg.exitCode !== 0) throw new DailyReportAlimtalkRefusal('reconcile_blocks_retry');
        const res = apply({
          action_type: 'begin_alimtalk_dispatch',
          request_id: safeRequestId(`alim-begin:${key}:${now()}`),
          parameters: {
            attempt: attemptRef(key),
            student: studentRef(t.studentKey),
            student_id: t.studentKey,
            report_date: ctx.reportDate,
            report_seq: t.reportSeq,
            ...(ctx.reserveDateTime ? { reserve_datetime: ctx.reserveDateTime } : {}),
            request_ref: `alimtalk-send:${ctx.planSha256}`,
            payload_sha256: ctx.planSha256,
            execution_key: key,
          },
        });
        if (res.exitCode !== 0) {
          throw new DailyReportAlimtalkRefusal(
            /dispatch_fenced|dispatch_attempt_exists/.test(`${res.stdout ?? ''}\n${res.stderr}`) ? 'dispatch_fenced' : 'reconcile_blocks_retry',
          );
        }
        open.push({ key, reportSeq: t.reportSeq });
      }
    },
    async settleDispatch(ctx) {
      if (ctx.outcome === 'unverified') return; // stays open: reconcile against live AlimtalkList
      for (const o of open) {
        const result = apply({
          action_type: 'settle_alimtalk_dispatch',
          request_id: safeRequestId(`alim-settle:${o.key}:${now()}`),
          parameters: {
            attempt: attemptRef(o.key),
            state: ctx.outcome,
            ...(ctx.sentAlimKeys.length === 1 ? { sent_alim_key: String(ctx.sentAlimKeys[0]) } : {}),
            outcome_sha256: sha256Hex(`${ctx.planSha256}:${ctx.outcome}:${ctx.sentAlimKeys.join(',')}`),
          },
        });
        if (result.exitCode !== 0) throw new DailyReportAlimtalkRefusal('reconcile_blocks_retry');
      }
    },
  };
}

/** Closes an open attempt after comparing it with the live `AlimtalkList` (`reconcile_alimtalk_dispatch`). */
export function reconcileAlimtalkDispatch(
  apply: OntActionApplier,
  input: { attemptKey: string; state: 'reconciled_sent' | 'reconciled_not_sent' | 'reconciled_conflict'; sentAlimKey?: number; listEvidence: string },
): { exitCode: number; stderr: string } {
  return apply({
    action_type: 'reconcile_alimtalk_dispatch',
    request_id: safeRequestId(`alim-reconcile:${input.attemptKey}`),
    parameters: {
      attempt: { object_type: 'alimtalk_dispatch_attempt', namespace: LEDGER_NAMESPACE, native_key: input.attemptKey },
      state: input.state,
      ...(input.sentAlimKey ? { sent_alim_key: String(input.sentAlimKey) } : {}),
      reconciliation_sha256: sha256Hex(input.listEvidence),
    },
  });
}
