import {canonicalJson,sha256Hex} from './gatedWriteLedger';

/**
 * DailyRecord -> StudyReport (`SetDailyReportData`) -> Parent KakaoTalk/Alimtalk
 * (`send_studyreport_alimtalk.jsp`, `sendMultiStudyReport`, `cancelAlimtalk`, `AlimtalkList`)
 * pinned wire protocol for `academy-ops-v4-cli-ontology` (specs/edu-ops/dailyrecord-alimtalk.md).
 *
 * Design guarantees:
 * - Strict 14-field `#dailyForm` validation for `SetDailyReportData`.
 * - Single deterministic `--dry-run` plan (`planSha256`) + single approval gate (no split `*_review` tokens).
 * - Pre-send idempotency gate refusing `alimtalk_already_sent` on `sent_alim_key > 0` OR any live `AlimtalkList` row of the pupil since the day
 *   of the report that nothing shows to be another report's, unless the teacher names that row (`otherNotices`) or approves
 *   `allowResend: true`; both are bound into `planSha256`.
 * - Fresh auth on every mutating call, 0 auto-retries on uncertain transport, mandatory post-send readback.
 * - Zero student names, phone numbers, or message text in errors, plans, or ledger summaries (I6).
 */

export const COURSE_COMMON_SERVLET_PATH = '/servlet/controller.cct.common.CourseCommonServlet';
export const SEND_STUDYREPORT_ALIMTALK_PATH = '/alimtalk/send_studyreport_alimtalk.jsp';
export const ALIMTALK_SERVLET_PATH = '/servlet/controller.appui.alimtalk.AlimtalkServlet';

export const DAILY_REPORT_SAVE_CMD = 'SetDailyReportData';
export const DAILY_REPORT_VIEW_CMD = 'DailyReportView';
export const ALIMTALK_SEND_PROCESS = 'sendMultiStudyReport';
export const ALIMTALK_CANCEL_PROCESS = 'cancelAlimtalk';
export const ALIMTALK_LIST_PROCESS = 'AlimtalkList';

export const ALIMTALK_SEND_PATH = `${ALIMTALK_SERVLET_PATH}?p_process=${ALIMTALK_SEND_PROCESS}`;
export const ALIMTALK_CANCEL_PATH = `${ALIMTALK_SERVLET_PATH}?p_process=${ALIMTALK_CANCEL_PROCESS}`;
export const ALIMTALK_LIST_PATH = `${ALIMTALK_SERVLET_PATH}?p_process=${ALIMTALK_LIST_PROCESS}`;

export const ALIMTALK_PLAN_TTL_MS = 15 * 60 * 1000;

export const DAILY_REPORT_FORM_FIELDS = [
  'reqCmd',
  'tutor_pri_no',
  'the_date',
  'report_seq',
  'stu_pri_no',
  'record_seq',
  'cm_seq',
  'clg_name_out',
  'progress_class',
  'homework_rate',
  'daily_test',
  'today_homework',
  'word_delivere',
  'total_eval',
] as const;

export type DailyReportFormField = typeof DAILY_REPORT_FORM_FIELDS[number];

export type AlimtalkRefusalCode =
  | 'daily_report_form_invalid'
  | 'daily_report_save_failed'
  | 'daily_report_response_unreadable'
  | 'daily_report_view_unverified'
  | 'alimtalk_target_page_unreadable'
  | 'alimtalk_list_unreadable'
  | 'alimtalk_already_sent'
  | 'alimtalk_resend_not_needed'
  | 'alimtalk_other_notice_unmatched'
  | 'report_input_mismatch'
  | 'alimtalk_not_cancellable'
  | 'alimtalk_cancel_failed'
  | 'alimtalk_send_failed'
  | 'alimtalk_reserve_datetime_invalid'
  | 'alimtalk_plan_invalid'
  | 'alimtalk_target_not_found'
  | 'user_approval_required'
  | 'approval_plan_mismatch'
  | 'approval_expired'
  | 'authentication_required'
  | 'dispatch_fenced'
  | 'reconcile_blocks_retry';

export class DailyReportAlimtalkRefusal extends Error {
  constructor(
    readonly code: AlimtalkRefusalCode,
    readonly metadata?: Readonly<Record<string, string | number | boolean | null | readonly (string | number)[]>>,
  ) {
    const detail = typeof metadata?.conflictSummary === 'string' && metadata.conflictSummary
      ? `${code}: ${metadata.conflictSummary}`
      : code;
    super(detail);
    this.name = 'DailyReportAlimtalkRefusal';
  }
}

export interface HttpResponseLike {
  status: number;
  body: string;
}

export interface DailyReportAlimtalkTransport {
  /** Must run a fresh authentication check before any write-class HTTP request. */
  requireFreshAuth(): Promise<void>;
  /** Read-only GET (e.g., DailyReportView, send_studyreport_alimtalk.jsp, AlimtalkList). */
  get(path: string): Promise<HttpResponseLike>;
  /** Write POST with `application/x-www-form-urlencoded; charset=UTF-8` body (`SetDailyReportData`). */
  postForm(path: string, body: string, headers: Readonly<Record<string, string>>): Promise<HttpResponseLike>;
  /** Write POST with `application/json; charset=utf-8` body (`sendMultiStudyReport`, `cancelAlimtalk`). */
  postJson(path: string, body: string, headers: Readonly<Record<string, string>>): Promise<HttpResponseLike>;
}

export interface AlimtalkLedgerFence {
  /** Durable pre-write fence recorded before any `sendMultiStudyReport` POST. Throw `DailyReportAlimtalkRefusal('dispatch_fenced' | 'reconcile_blocks_retry')` if open. */
  beginDispatch(context: {
    planSha256: string;
    reportDate: string;
    targetReportSeqs: readonly string[];
    /** Per-target `(student, report_seq)` pairs the ledger fences. */
    targets?: ReadonlyArray<{reportSeq: string; studentKey: string | null}>;
    /** The teacher approved a second notice (`--allow-resend`). */
    resend: boolean;
    /** The notices that these reports may already have right before the send: `sent_alim_key` of the page, and for a resend the listed ones too. */
    priorAlimKeys?: readonly number[];
    /** The listed notices that this send passed on the teacher's word alone. */
    namedByTeacher?: readonly ListedNotice[];
    reserveDateTime: string;
  }): Promise<void>;
  /** The server answered `result: OK`; called before the readback, so a run that dies in between leaves the acknowledgement on record. */
  acknowledged?(context: {planSha256: string}): Promise<void>;
  markUncertain?(context: {planSha256: string; reasonCode: string}): Promise<void>;
  settleDispatch?(context: {
    planSha256: string;
    outcome: 'sent_confirmed' | 'scheduled_confirmed' | 'unverified';
    sentAlimKeys: readonly number[];
  }): Promise<void>;
}

// ---- Validation primitives ------------------------------------------------------------------------

const POSITIVE_KEY = /^[1-9][0-9]{0,14}$/;
const ISO_DATE = /^(20\d{2})-(\d{2})-(\d{2})$/;
const RESERVE_DATETIME = /^(20\d{2})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
// eslint-disable-next-line no-control-regex
const NULL_OR_CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const LOGIN_PAGE_RE = /normal_session_error\.jsp|세션이\s*만료|webUserPass|<input[^>]+type\s*=\s*["']?password["']?/i;
const ERRFORM_REDIRECT_RE = /<form\b[^>]*\baction\s*=\s*['"]?\/error\/error\.jsp\b/i;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_ALIMTALK_LIST_ROWS = 1000;
const ALIMTALK_NO_DATA_RE = /^(?:조회된\s*데이터가\s*없습니다|데이터가\s*없습니다|검색\s*결과가\s*없습니다|내역이\s*없습니다|no\s*data)\.?$/i;
const MASKED_PHONE_RE = /^0\d{1,2}[-.\s*]?\d{3,4}[-.\s*]?[\d*-]{3,4}$|^01\d[\d*-]{4,}$/;

export type AlimtalkNoticeKind = 'study_report' | 'prestudy_ai_analysis';

export const STUDY_REPORT_ALIMTALK_KIND: AlimtalkNoticeKind = 'study_report';
export const STUDY_REPORT_TEMPLATE_TITLE = '스터디 리포트';

function isMaskedPhoneLike(value: string): boolean {
  return MASKED_PHONE_RE.test(value.trim());
}

function sanitizeTemplateTitle(raw: string | null | undefined, studentName?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed === '-') return null;
  if (isMaskedPhoneLike(trimmed)) return null;
  if (studentName && trimmed === studentName.trim()) return null;
  return trimmed.slice(0, 80);
}

function extractCleanSentAt(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m = /(20\d{2})[-./](\d{2})[-./](\d{2})(?:\s+(\d{2}:\d{2}(?::\d{2})?))?/.exec(trimmed);
  if (!m) return null;
  return m[4] ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}` : `${m[1]}-${m[2]}-${m[3]}`;
}

/**
 * Classifies an Alimtalk template title into a known notice kind, or `null` when empty or unrecognized.
 * Fail-closed: unknown/renamed templates return `null` so dedup never treats them as safe to bypass.
 */
export function normalizeAlimtalkKind(raw: string | null | undefined): AlimtalkNoticeKind | null {
  const clean = sanitizeTemplateTitle(raw);
  if (!clean) return null;
  const compact = clean.replace(/\s+/g, '').toLowerCase();
  if (
    compact === '스터디리포트'
    || compact === '학습리포트'
    || compact === 'studyreport'
    || compact === 'study_report'
    || compact === 'study-report'
  ) {
    return 'study_report';
  }
  if (
    compact === '예습영상ai분석'
    || compact === 'prestudyaianalysis'
    || compact === 'prestudy_ai_analysis'
    || compact === 'prestudy-ai-analysis'
    || compact === 'prestudyai'
    || compact === 'prestudy_ai'
  ) {
    return 'prestudy_ai_analysis';
  }
  return null;
}

/**
 * Returns true when two notice kinds must be treated as the same for duplicate blocking.
 * Empty or unknown kinds on either side count as the same (fail-closed).
 */
export function alimtalkKindsConflict(
  targetKind: string | null | undefined,
  existingKind: string | null | undefined,
): boolean {
  const normalizedTarget = normalizeAlimtalkKind(targetKind);
  const normalizedExisting = normalizeAlimtalkKind(existingKind);
  if (normalizedTarget === null || normalizedExisting === null) return true;
  return normalizedTarget === normalizedExisting;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidIsoDate(value: string): boolean {
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function validateReserveDateTime(value: string): string {
  if (value === '') return '';
  const m = RESERVE_DATETIME.exec(value);
  if (!m) throw new DailyReportAlimtalkRefusal('alimtalk_reserve_datetime_invalid');
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]), hour = Number(m[4]), minute = Number(m[5]);
  if (hour > 23 || minute > 59) throw new DailyReportAlimtalkRefusal('alimtalk_reserve_datetime_invalid');
  const d = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (
    d.getUTCFullYear() !== year
    || d.getUTCMonth() !== month - 1
    || d.getUTCDate() !== day
    || d.getUTCHours() !== hour
    || d.getUTCMinutes() !== minute
  ) {
    throw new DailyReportAlimtalkRefusal('alimtalk_reserve_datetime_invalid');
  }
  return value;
}

function normalizePositiveKey(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && POSITIVE_KEY.test(value.trim())) return value.trim();
  return null;
}

function normalizeNonNegativeInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^[0-9]{1,15}$/.test(value.trim())) return Number(value.trim());
  return null;
}

function validateSafeText(value: unknown, maxLen: number, allowEmpty: boolean): string {
  if (typeof value !== 'string') throw new DailyReportAlimtalkRefusal('daily_report_form_invalid');
  if (!allowEmpty && value.trim().length === 0) throw new DailyReportAlimtalkRefusal('daily_report_form_invalid');
  if (value.length > maxLen || NULL_OR_CTRL.test(value)) throw new DailyReportAlimtalkRefusal('daily_report_form_invalid');
  return value;
}

function assertNotLoginHtml(html: string): void {
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
  }
  if (LOGIN_PAGE_RE.test(html) || (html.length <= 512 && ERRFORM_REDIRECT_RE.test(html))) {
    throw new DailyReportAlimtalkRefusal('authentication_required');
  }
}

// ---- 1. StudyReport Save (`SetDailyReportData`) & Preview (`DailyReportView`) ---------------------

export interface DailyReportFormInput {
  reqCmd?: 'SetDailyReportData';
  tutor_pri_no: string;
  the_date: string;
  report_seq?: string;
  stu_pri_no: string;
  record_seq: string;
  cm_seq: string;
  clg_name_out: string;
  progress_class: string;
  homework_rate: string;
  daily_test: string;
  today_homework: string;
  word_delivere: string;
  total_eval: string;
}

export type DailyReportFormPayload = Record<DailyReportFormField, string> & {
  reqCmd: typeof DAILY_REPORT_SAVE_CMD;
};

/** Validates and builds the exact 14 `#dailyForm` fields for `SetDailyReportData`. */
export function buildDailyReportForm(input: DailyReportFormInput): DailyReportFormPayload {
  if (!isRecord(input)) throw new DailyReportAlimtalkRefusal('daily_report_form_invalid');
  const allowed = new Set<string>(DAILY_REPORT_FORM_FIELDS);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new DailyReportAlimtalkRefusal('daily_report_form_invalid', {field: key});
  }
  if (input.reqCmd !== undefined && input.reqCmd !== DAILY_REPORT_SAVE_CMD) {
    throw new DailyReportAlimtalkRefusal('daily_report_form_invalid', {field: 'reqCmd'});
  }
  const tutorPriNo = normalizePositiveKey(input.tutor_pri_no);
  const stuPriNo = normalizePositiveKey(input.stu_pri_no);
  const recordSeq = normalizePositiveKey(input.record_seq);
  const cmSeq = normalizePositiveKey(input.cm_seq);
  if (!tutorPriNo || !stuPriNo || !recordSeq || !cmSeq) {
    throw new DailyReportAlimtalkRefusal('daily_report_form_invalid');
  }
  if (typeof input.the_date !== 'string' || !isValidIsoDate(input.the_date)) {
    throw new DailyReportAlimtalkRefusal('daily_report_form_invalid', {field: 'the_date'});
  }
  let reportSeq = '';
  if (input.report_seq !== undefined && input.report_seq !== '' && input.report_seq !== '0') {
    const normalized = normalizePositiveKey(input.report_seq);
    if (!normalized) throw new DailyReportAlimtalkRefusal('daily_report_form_invalid', {field: 'report_seq'});
    reportSeq = normalized;
  } else if (input.report_seq === '0') {
    reportSeq = '0';
  }
  return {
    reqCmd: DAILY_REPORT_SAVE_CMD,
    tutor_pri_no: tutorPriNo,
    the_date: input.the_date,
    report_seq: reportSeq,
    stu_pri_no: stuPriNo,
    record_seq: recordSeq,
    cm_seq: cmSeq,
    clg_name_out: validateSafeText(input.clg_name_out, 120, false),
    progress_class: validateSafeText(input.progress_class, 2000, true),
    homework_rate: validateSafeText(input.homework_rate, 100, true),
    daily_test: validateSafeText(input.daily_test, 100, true),
    today_homework: validateSafeText(input.today_homework, 2000, true),
    word_delivere: validateSafeText(input.word_delivere, 2000, true),
    total_eval: validateSafeText(input.total_eval, 4000, true),
  };
}

/** Encodes the 14 `#dailyForm` fields as `application/x-www-form-urlencoded` in canonical order. */
export function encodeDailyReportFormBody(form: DailyReportFormPayload): string {
  const params = new URLSearchParams();
  for (const field of DAILY_REPORT_FORM_FIELDS) {
    params.set(field, form[field]);
  }
  return params.toString();
}

/** Read-only preview URL for `CourseCommonServlet?reqCmd=DailyReportView`. */
export function buildDailyReportViewUrl(params: {reportSeq: string; clgNameOut: string; baseUrl?: string}): string {
  const reportSeq = normalizePositiveKey(params.reportSeq);
  if (!reportSeq) throw new DailyReportAlimtalkRefusal('daily_report_form_invalid', {field: 'report_seq'});
  const clgNameOut = validateSafeText(params.clgNameOut, 120, false);
  const query = new URLSearchParams({
    reqCmd: DAILY_REPORT_VIEW_CMD,
    report_seq: reportSeq,
    clg_name_out: clgNameOut,
  });
  const path = `${COURSE_COMMON_SERVLET_PATH}?${query.toString()}`;
  if (!params.baseUrl) return path;
  return params.baseUrl.replace(/\/+$/, '') + path;
}

/** Strictly parses `SetDailyReportData` JSON `{result: "OK", report_seq}` and refuses anything else. */
export function parseSetDailyReportDataResponse(body: string): {result: 'OK'; report_seq: string} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new DailyReportAlimtalkRefusal('daily_report_response_unreadable');
  }
  // An answer without a `result` says neither yes nor no; only one that names another result says no.
  if (!isRecord(parsed) || typeof parsed.result !== 'string') throw new DailyReportAlimtalkRefusal('daily_report_response_unreadable');
  if (parsed.result !== 'OK') {
    throw new DailyReportAlimtalkRefusal('daily_report_save_failed');
  }
  const reportSeq = normalizePositiveKey(parsed.report_seq);
  if (!reportSeq) {
    throw new DailyReportAlimtalkRefusal('daily_report_response_unreadable');
  }
  return {result: 'OK', report_seq: reportSeq};
}

export type SaveDailyReportResult =
  | {
    status: 'saved';
    effectStatus: 'confirmed';
    reportSeq: string;
    viewUrl: string;
    viewVerified: boolean;
    formSha256: string;
    writesAttempted: 1;
    automaticRetryAllowed: false;
  }
  | {
    status: 'uncertain';
    effectStatus: 'uncertain';
    reasonCode: 'transport_uncertain' | 'daily_report_view_unverified';
    reportSeq: string | null;
    viewUrl: string | null;
    viewVerified: false;
    formSha256: string;
    writesAttempted: 1;
    automaticRetryAllowed: false;
  };

/**
 * Persists a StudyReport via `POST /servlet/controller.cct.common.CourseCommonServlet` (`SetDailyReportData`).
 * Requires fresh authentication, performs 0 auto-retries, strictly requires `{result: "OK", report_seq}`,
 * and verifies read-only `DailyReportView` unless `verifyView: false`.
 */
export async function saveDailyReport(
  transport: DailyReportAlimtalkTransport,
  input: DailyReportFormInput,
  options: {verifyView?: boolean} = {},
): Promise<SaveDailyReportResult> {
  const form = buildDailyReportForm(input);
  const formSha256 = sha256Hex(canonicalJson(form));
  try {
    await transport.requireFreshAuth();
  } catch (error) {
    if (error instanceof DailyReportAlimtalkRefusal) throw error;
    throw new DailyReportAlimtalkRefusal('authentication_required');
  }
  const body = encodeDailyReportFormBody(form);
  let response: HttpResponseLike;
  try {
    response = await transport.postForm(COURSE_COMMON_SERVLET_PATH, body, {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    });
  } catch {
    return {
      status: 'uncertain',
      effectStatus: 'uncertain',
      reasonCode: 'transport_uncertain',
      reportSeq: null,
      viewUrl: null,
      viewVerified: false,
      formSha256,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }
  if (response.status < 200 || response.status >= 300) {
    throw new DailyReportAlimtalkRefusal('daily_report_save_failed', {httpStatus: response.status});
  }
  const saved = parseSetDailyReportDataResponse(response.body);
  const viewUrl = buildDailyReportViewUrl({reportSeq: saved.report_seq, clgNameOut: form.clg_name_out});
  if (options.verifyView === false) {
    return {
      status: 'saved',
      effectStatus: 'confirmed',
      reportSeq: saved.report_seq,
      viewUrl,
      viewVerified: false,
      formSha256,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }
  try {
    const viewResp = await transport.get(viewUrl);
    if (viewResp.status < 200 || viewResp.status >= 300 || !viewResp.body.trim() || LOGIN_PAGE_RE.test(viewResp.body)) {
      return {
        status: 'uncertain',
        effectStatus: 'uncertain',
        reasonCode: 'daily_report_view_unverified',
        reportSeq: saved.report_seq,
        viewUrl,
        viewVerified: false,
        formSha256,
        writesAttempted: 1,
        automaticRetryAllowed: false,
      };
    }
  } catch {
    return {
      status: 'uncertain',
      effectStatus: 'uncertain',
      reasonCode: 'daily_report_view_unverified',
      reportSeq: saved.report_seq,
      viewUrl,
      viewVerified: false,
      formSha256,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }
  return {
    status: 'saved',
    effectStatus: 'confirmed',
    reportSeq: saved.report_seq,
    viewUrl,
    viewVerified: true,
    formSha256,
    writesAttempted: 1,
    automaticRetryAllowed: false,
  };
}

// ---- 2. Target Discovery (`send_studyreport_alimtalk.jsp`) & `AlimtalkList` Parsing ---------------

export interface AlimtalkTargetEntry {
  report_seq: string;
  stu_pri_no: string | null;
  /** Used strictly for in-memory dedup matching; never emitted into errors or PII-free summaries. */
  student_name: string | null;
  sent_alim_key: number;
  sent_is_reserve: boolean;
  sent_datetime: string | null;
  /** Preserves the exact raw target object from `allList` so `targetData` keeps every required field. */
  raw: Readonly<Record<string, unknown>>;
}

export interface SendStudyReportAlimtalkPage {
  schoolKey: string;
  sendUserKey: string;
  reportDate: string;
  allList: AlimtalkTargetEntry[];
}

export function buildSendStudyReportPagePath(params: {
  allReportSeqList: readonly string[];
  targetReportSeqList: readonly string[];
  reportDate: string;
}): string {
  if (!isValidIsoDate(params.reportDate)) {
    throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid', {field: 'reportDate'});
  }
  if (params.allReportSeqList.length === 0 || params.targetReportSeqList.length === 0) {
    throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid', {field: 'reportSeqList'});
  }
  const allNorm = params.allReportSeqList.map(s => {
    const k = normalizePositiveKey(s);
    if (!k) throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid', {field: 'allReportSeqList'});
    return k;
  });
  const targetNorm = params.targetReportSeqList.map(s => {
    const k = normalizePositiveKey(s);
    if (!k) throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid', {field: 'targetReportSeqList'});
    return k;
  });
  const query = new URLSearchParams({
    all_report_seq_list: allNorm.join(','),
    target_report_seq_list: targetNorm.join(','),
    report_date: params.reportDate,
  });
  return `${SEND_STUDYREPORT_ALIMTALK_PATH}?${query.toString()}`;
}

function extractBalancedJsonArray(source: string, openIndex: number): string | null {
  if (source[openIndex] !== '[') return null;
  let depth = 0;
  let inString: '"' | "'" | null = null;
  let escaped = false;
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
    } else if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) return source.slice(openIndex, i + 1);
    }
  }
  return null;
}

function extractJsScalarVar(html: string, names: readonly string[]): string | null {
  for (const name of names) {
    const re = new RegExp(`(?:\\b(?:var|let|const)\\s+${name}|\\b${name})\\s*=\\s*(?:"([^"\\r\\n]*)"|'([^'\\r\\n]*)'|([0-9A-Za-z_-]+))\\s*;`);
    const m = re.exec(html);
    if (m) {
      const val = (m[1] ?? m[2] ?? m[3] ?? '').trim();
      if (val) return val;
    }
    const inputRe = new RegExp(`<input[^>]+(?:name|id)\\s*=\\s*["']${name}["'][^>]+value\\s*=\\s*["']([^"']+)["']`, 'i');
    const im = inputRe.exec(html);
    if (im && im[1]!.trim()) return im[1]!.trim();
    const inputRevRe = new RegExp(`<input[^>]+value\\s*=\\s*["']([^"']+)["'][^>]+(?:name|id)\\s*=\\s*["']${name}["']`, 'i');
    const irm = inputRevRe.exec(html);
    if (irm && irm[1]!.trim()) return irm[1]!.trim();
  }
  return null;
}

function parseReserveFlag(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1;
  if (typeof value === 'string') {
    const norm = value.trim().toUpperCase();
    return norm === 'Y' || norm === '1' || norm === 'TRUE';
  }
  return false;
}

/**
 * Parses `allList`, `schoolKey`, `sendUserKey`, and `reportDate` from `GET /alimtalk/send_studyreport_alimtalk.jsp`.
 */
export function parseSendStudyReportAlimtalkPage(html: string): SendStudyReportAlimtalkPage {
  assertNotLoginHtml(html);
  const schoolKey = extractJsScalarVar(html, ['schoolKey', 'school_key']);
  const sendUserKey = extractJsScalarVar(html, ['sendUserKey', 'send_user_key']);
  const reportDate = extractJsScalarVar(html, ['reportDate', 'report_date']);
  if (!schoolKey || !sendUserKey || !reportDate || !isValidIsoDate(reportDate)) {
    throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
  }

  let rawAllList: unknown = null;
  const jsonParseMatch = /\ballList\s*=\s*JSON\.parse\(\s*(["'])([\s\S]*?)\1\s*\)/.exec(html);
  if (jsonParseMatch) {
    try {
      const unescaped = jsonParseMatch[1] === '"'
        ? JSON.parse(`"${jsonParseMatch[2]!}"`)
        : jsonParseMatch[2]!.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
      rawAllList = JSON.parse(unescaped);
    } catch {
      throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
    }
  } else {
    const assignMatch = /\ballList\s*=\s*\[/.exec(html);
    if (!assignMatch) {
      throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
    }
    const arrayOpen = assignMatch.index + assignMatch[0].length - 1;
    const arrayLiteral = extractBalancedJsonArray(html, arrayOpen);
    if (!arrayLiteral) {
      throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
    }
    try {
      rawAllList = JSON.parse(arrayLiteral);
    } catch {
      throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
    }
  }

  if (!Array.isArray(rawAllList) || rawAllList.length > 500) {
    throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
  }

  const allList: AlimtalkTargetEntry[] = rawAllList.map(item => {
    if (!isRecord(item)) throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
    const reportSeq = normalizePositiveKey(item.report_seq);
    if (!reportSeq) throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
    // The live page names it for every report, 0 when nothing was sent. A page without it cannot say "not sent": reading it so would send twice.
    if (item.sent_alim_key === undefined) throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
    const sentAlimKey = item.sent_alim_key === null || item.sent_alim_key === ''
      ? 0
      : normalizeNonNegativeInt(item.sent_alim_key);
    if (sentAlimKey === null) throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
    const stuPriNo = item.stu_pri_no !== undefined && item.stu_pri_no !== null && item.stu_pri_no !== ''
      ? normalizePositiveKey(item.stu_pri_no)
      : item.student_pri_no !== undefined && item.student_pri_no !== null && item.student_pri_no !== ''
        ? normalizePositiveKey(item.student_pri_no)
        : item.student_key !== undefined && item.student_key !== null && item.student_key !== ''
          ? normalizePositiveKey(item.student_key)
          : null;
    const studentName = typeof item.student_name === 'string' && item.student_name.trim()
      ? item.student_name.trim()
      : null;
    const sentDatetime = typeof item.sent_datetime === 'string' && item.sent_datetime.trim()
      ? item.sent_datetime.trim()
      : null;
    return {
      report_seq: reportSeq,
      stu_pri_no: stuPriNo,
      student_name: studentName,
      sent_alim_key: sentAlimKey,
      sent_is_reserve: parseReserveFlag(item.sent_is_reserve),
      sent_datetime: sentDatetime,
      raw: Object.freeze({...item}),
    };
  });

  return {schoolKey, sendUserKey, reportDate, allList};
}

export interface AlimtalkListRow {
  alimKey: number | null;
  reportSeq: string | null;
  studentKey: string | null;
  studentName: string | null;
  sentAt: string | null;
  reportDate: string | null;
  templateTitle: string | null;
  /** The 4th cell as parsed. Live rows carry the template title here (`스터디 리포트`), not a delivery state. */
  status: string | null;
  isReserved: boolean;
  /** The row's own words let `alimtalk cancel` cancel it. Narrower than `isReserved`, which doubts in favour of a live notice; here a doubt refuses. */
  mayCancel: boolean;
  /**
   * `attr`: `data-report-date` of the row, the day of the report. `sent_at`: the date of the sent/reserved datetime cell, which live rows alone
   * carry and which is NOT the day of the report: ask `listedAs` what a row says about a report, never compare this day with one.
   */
  reportDateSource?: 'attr' | 'sent_at' | null;
  isCancelled: boolean;
  /** The row has the word for cancelled, and not in a way that says whether it is the state or a control (`cancellationOf`). It counts as live. */
  cancellationUnread: boolean;
  sender: string | null;
  cells: string[];
}

function cleanCell(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b(?:jsessionid|cookie|user_jumin)\s*[=:]\s*\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  );
}

const CANCEL_WORD_RE = /취소|cancel/i;
/** A tag, its attributes read with their quotes so that a `>` inside one does not end it; else text. */
const MARKUP_RE = /<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>|<[^>]*>|[^<]+|</gi;
const LABEL_ATTR_RE = /\b(?:value|alt|title|aria-label)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const VOID_TAG_RE = /^<(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)\b/i;

/** The control that cancels a reserved notice: `onCancel(key)` in the script of the live page, which posts `cancelAlimtalk`. */
const CANCEL_CALL_RE = /(?:cancelAlimtalk|onCancel)\s*\(/i;

/**
 * The one meaning of "cancelled" for a row of AlimtalkList: the check before a send, the settling of a send and `alimtalk list` all ask here.
 * `offersCancel`: the row still has a control that cancels it (a call of `CANCEL_CALL_RE`, or an element of its own with such a label), so the
 * notice is still going out. `isCancelled`: no such control, and a cell says so in its plain text; the name of a pupil says nothing.
 * `unread`: the word stands in an element that calls nothing, or beside a control, so it may be the state or a label; the row counts as live.
 *
 * Read live on 2026-12-24: eight cells, no attribute on row or cell, every state the plain text of its cell
 * (all said `발송됨`, "sent"), and the last cell, for the control, empty. No row was cancelled and none still reserved, so how the page writes
 * those is not known. Hence the safe side: a cancelled notice taken for a live one costs the teacher a look, the other way round a parent gets two.
 */
export function cancellationOf(rowInnerHtml: string): {isCancelled: boolean; offersCancel: boolean; unread: boolean} {
  let plain = '';
  let inElements = '';
  const visible = rowInnerHtml.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');
  [...visible.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].forEach((td, column) => {
    let depth = 0;
    for (const [part] of td[1]!.matchAll(MARKUP_RE)) {
      if (part.startsWith('<') && part.length > 1) {
        inElements += ` ${[...part.matchAll(LABEL_ATTR_RE)].map(m => m[0]).join(' ')} `;
        if (part.startsWith('</')) depth = Math.max(0, depth - 1);
        else if (!VOID_TAG_RE.test(part)) depth++;
      } else if (depth > 0) inElements += part;
      else if (column !== 1) plain += part;
    }
    plain += ' ';
    inElements += ' ';
  });
  const calls = CANCEL_CALL_RE.test(rowInnerHtml);
  const labelled = CANCEL_WORD_RE.test(decodeHtmlEntities(inElements));
  const said = CANCEL_WORD_RE.test(decodeHtmlEntities(plain));
  const offersCancel = calls || labelled;
  return {offersCancel, isCancelled: !offersCancel && said, unread: said ? offersCancel : labelled && !calls};
}

function readTagAttr(tagOpen: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tagOpen);
  if (!m) return null;
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '').trim() || null;
}

/** Parses `GET /servlet/controller.appui.alimtalk.AlimtalkServlet?p_process=AlimtalkList` HTML table rows (zero external DOM deps). */
export function parseAlimtalkListHtml(html: string): AlimtalkListRow[] {
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    throw new DailyReportAlimtalkRefusal('alimtalk_list_unreadable');
  }
  if (LOGIN_PAGE_RE.test(html)) {
    throw new DailyReportAlimtalkRefusal('authentication_required');
  }
  const tableMatches = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  if (tableMatches.length === 0) {
    throw new DailyReportAlimtalkRefusal('alimtalk_list_unreadable');
  }
  const rows: AlimtalkListRow[] = [];
  for (const tableMatch of tableMatches) {
    const tableBody = tableMatch[1] ?? '';
    const trMatches = [...tableBody.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)];
    let headerTemplateIdx = -1;
    let headerPhoneIdx = -1;
    for (const trMatch of trMatches) {
      const trAttrs = trMatch[1] ?? '';
      const trInner = trMatch[2] ?? '';
      const thMatches = [...trInner.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)];
      if (thMatches.length > 0 && headerTemplateIdx === -1 && headerPhoneIdx === -1) {
        const headers = thMatches.map(th => cleanCell(stripTags(th[1] ?? '')));
        headerTemplateIdx = headers.findIndex(
          h => /템플릿|template|제목|title|유형|종류|구분/i.test(h) && !/상태|status/i.test(h),
        );
        headerPhoneIdx = headers.findIndex(h => /phone|연락처|전화|휴대폰|수신번호/i.test(h));
      }
      const tdMatches = [...trInner.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)];
      if (tdMatches.length === 0) continue;
      if (tdMatches.length === 1) {
        const colspan = Number(readTagAttr(tdMatches[0]![1] ?? '', 'colspan') ?? '1');
        const txt = cleanCell(stripTags(tdMatches[0]![2] ?? ''));
        if (colspan > 1 || !txt || ALIMTALK_NO_DATA_RE.test(txt)) continue;
      }
      const cells = tdMatches.map(td => cleanCell(stripTags(td[2] ?? '')));
      if (cells.every(c => !c)) continue;
      if (rows.length >= MAX_ALIMTALK_LIST_ROWS) {
        throw new DailyReportAlimtalkRefusal('alimtalk_list_unreadable');
      }
      const alimKeyAttr = readTagAttr(trAttrs, 'data-alim-key')
        ?? /cancelAlimtalk\(\s*['"]?([1-9][0-9]{0,14})['"]?\s*\)/.exec(trInner)?.[1]
        ?? /alim_key["']?\s*[:=]\s*["']?([1-9][0-9]{0,14})/.exec(trInner)?.[1]
        ?? null;
      const alimKey = alimKeyAttr ? normalizeNonNegativeInt(alimKeyAttr) : null;
      const reportSeqAttr = readTagAttr(trAttrs, 'data-report-seq')
        ?? /report_seq["']?\s*[:=]\s*["']?([1-9][0-9]{0,14})/.exec(trInner)?.[1]
        ?? null;
      const reportSeq = reportSeqAttr ? normalizePositiveKey(reportSeqAttr) : null;
      const studentKeyAttr = readTagAttr(trAttrs, 'data-stu-pri-no')
        ?? /stu_pri_no["']?\s*[:=]\s*["']?([1-9][0-9]{0,14})/.exec(trInner)?.[1]
        ?? null;
      const studentKey = studentKeyAttr ? normalizePositiveKey(studentKeyAttr) : null;

      const sentCellIdx = cells.findIndex(c => /\b20\d{2}[-./]\d{2}[-./]\d{2}\b/.test(c));
      const sentAt = sentCellIdx >= 0 ? cells[sentCellIdx]! : null;
      const dateMatch = sentAt ? /(20\d{2})[-./](\d{2})[-./](\d{2})/.exec(sentAt) : null;
      const reportDateAttr = readTagAttr(trAttrs, 'data-report-date');
      const reportDate = reportDateAttr
        ?? (dateMatch ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}` : null);
      const reportDateSource = reportDateAttr ? 'attr' as const : dateMatch ? 'sent_at' as const : null;
      const studentName = cells[1] || null;
      const templateAttr = readTagAttr(trAttrs, 'data-template-kind') ?? readTagAttr(trAttrs, 'data-template-title');
      const isLiveLayout =
        headerPhoneIdx === 2
        || isMaskedPhoneLike(cells[2] ?? '')
        || (cells.length >= 6 && sentCellIdx >= 4);
      let rawTemplate: string | null;
      if (templateAttr) {
        rawTemplate = templateAttr;
      } else if (headerTemplateIdx >= 0 && headerTemplateIdx < cells.length) {
        rawTemplate = cells[headerTemplateIdx] || null;
      } else {
        rawTemplate = (isLiveLayout ? cells[3] : cells[2]) || null;
      }
      const templateTitle = sanitizeTemplateTitle(rawTemplate, studentName);
      const status = cells[3] || null;
      const sender = cells[4] || null;
      const statusJoined = `${status ?? ''} ${cells.join(' ')}`;
      const cancellation = cancellationOf(trInner);
      const isCancelled = cancellation.isCancelled && CANCEL_WORD_RE.test(statusJoined);
      const saysReserved = /예약|reserve|scheduled|발송대기/i.test(statusJoined);
      const isReserved = !isCancelled && (cancellation.offersCancel || saysReserved);
      // Another question than `isReserved`: a control alone, or the word for cancelled anywhere but in it, does not let us cancel.
      const besideControl = stripTags(trInner.replace(/<([a-z]+)\b[^>]*cancelAlimtalk\s*\([^>]*>[\s\S]*?<\/\1>/gi, ' '));
      const mayCancel = saysReserved && !(CANCEL_WORD_RE.test(besideControl) && CANCEL_WORD_RE.test(statusJoined));

      rows.push({
        alimKey,
        reportSeq,
        studentKey,
        studentName,
        sentAt,
        reportDate,
        templateTitle,
        status,
        isReserved,
        mayCancel,
        isCancelled,
        cancellationUnread: cancellation.unread,
        reportDateSource,
        sender,
        cells,
      });
    }
  }
  return rows;
}

/**
 * Whether a list row is the dispatch `alimKey`: the key the row's markup names (`data-alim-key`, the cancel
 * control), or, when the markup names none (a delivered row has no cancel control), a cell that is exactly the key.
 */
export function alimtalkListRowHasKey(row: AlimtalkListRow, alimKey: number): boolean {
  if (row.alimKey !== null) return row.alimKey === alimKey;
  return row.cells.includes(String(alimKey));
}

/** The latest day that a row names in any cell: when its notice went out, or will. Never the day of its report. */
function listedDay(row: AlimtalkListRow): string | null {
  const days = row.cells.flatMap(c => [...c.matchAll(/\b(20\d{2})[-./](\d{2})[-./](\d{2})\b/g)].map(m => `${m[1]}-${m[2]}-${m[3]}`));
  return days.sort().at(-1) ?? null;
}

/** A name in comparable form: its letters, without a remark in brackets. */
const lettersOf = (name: string): string => name.normalize('NFC').replace(/[([（［][^)\]）］]*[)\]）］]/g, '').replace(/[^\p{L}]/gu, '').toLowerCase();
const MASKED_NAME_RE = /[*＊●○?\uFFFD…]/;

/** Whether a cell names the pupil: the name alone, or the name and, after a space, more about them, such as the grade. */
function namesPupil(cell: string, wanted: string): boolean {
  if (wanted === '') return false;
  const words = cell.split(/\s+/);
  return words.some((_, i) => lettersOf(words.slice(0, i + 1).join(' ')) === wanted);
}

/** What a row is compared with. Without a name (the send page did not give it) any row may be this pupil's. */
export type AlimtalkPupil = Pick<AlimtalkTargetEntry, 'report_seq' | 'stu_pri_no' | 'student_name'>;

/** Whether a row may be this pupil's. Live rows name the pupil by name alone: one that cannot be compared may be anybody's. */
function mayBePupil(row: AlimtalkListRow, target: AlimtalkPupil): boolean {
  if (target.stu_pri_no !== null && row.studentKey !== null) return row.studentKey === target.stu_pri_no;
  const wanted = lettersOf(target.student_name ?? '');
  const listed = row.studentName ?? '';
  if (!wanted || !lettersOf(listed) || MASKED_NAME_RE.test(listed)) return true;
  return row.cells.some(c => namesPupil(c, wanted));
}

/**
 * What a list row says about one report. `report`: it names this report, or this pupil and the day of the report. `pupil`: a notice of this
 * pupil, and nothing in the row says of which day's report, which is all that a live row ever says. null: cancelled, of another known kind,
 * another pupil's, or another report's.
 */
function listedAs(row: AlimtalkListRow, target: AlimtalkPupil, reportDate: string, targetKind: string | null): 'report' | 'pupil' | null {
  if (row.isCancelled || !alimtalkKindsConflict(targetKind, row.templateTitle)) return null;
  if (row.reportSeq !== null && row.reportSeq === target.report_seq) return 'report';
  if (!mayBePupil(row, target)) return null;
  if (row.reportDateSource === 'attr') return row.reportDate === reportDate ? 'report' : null;
  return row.reportSeq === null ? 'pupil' : null;
}

const isOneOf = (row: AlimtalkListRow, alimKeys: readonly string[]): boolean => alimKeys.some(key => alimtalkListRowHasKey(row, Number(key)));

/** A list row as it may be shown and stored: keys, times and the kind; no name, no phone. */
export interface ListedNotice {
  alimKey: string | null;
  at: string | null;
  kind: string;
  reserved: boolean;
}
const listedKey = (row: AlimtalkListRow): number | null => row.alimKey ?? normalizeNonNegativeInt(row.cells[0]);
function listedNotice(row: AlimtalkListRow): ListedNotice {
  const key = listedKey(row);
  return {
    alimKey: key === null ? null : String(key),
    at: extractCleanSentAt(row.sentAt),
    kind: normalizeAlimtalkKind(row.templateTitle) ?? row.templateTitle ?? 'unknown',
    reserved: row.isReserved,
  };
}

/**
 * For whoever settles a send that began on `sendDay`: the rows that may be its notice. A row whose report is not named counts by the day it went
 * out or is reserved for, because a notice cannot go out before it was sent. `explainedKeys`: notices that are known to belong to other sends.
 */
export function noticesSinceSend(
  targets: readonly AlimtalkPupil[],
  reportDate: string,
  rows: readonly AlimtalkListRow[],
  sendDay: string,
  explainedKeys: readonly string[],
): ListedNotice[] {
  return rows
    .filter(row => !isOneOf(row, explainedKeys) && targets.some(target => {
      const as = listedAs(row, target, reportDate, STUDY_REPORT_ALIMTALK_KIND);
      const day = listedDay(row);
      return as === 'report' || (as === 'pupil' && (day === null || day >= sendDay));
    }))
    .map(listedNotice);
}

/** Whether rows, newest first, go back beyond `day`: then no notice made since that day can stand behind them. */
function reachesBefore(rows: readonly AlimtalkListRow[], day: string): boolean {
  const newestFirst = <T extends number | string>(values: readonly (T | null)[]): boolean =>
    values.every((v, i) => v !== null && (i === 0 || v <= values[i - 1]!));
  const days = rows.map(listedDay);
  return days.some(d => d !== null && d < day) && (newestFirst(rows.map(listedKey)) || newestFirst(days));
}

/** One answer of the list: its rows, what it says it was asked for, and whether further pages stand behind it (null: it does not say). */
interface AlimtalkListPage {
  rows: AlimtalkListRow[];
  month: string | null;
  studentName: string | null;
  more: boolean | null;
}
function parseAlimtalkListPage(html: string): AlimtalkListPage {
  const rows = parseAlimtalkListHtml(html);
  const field = (id: string): string | null => {
    const tag = [...html.matchAll(/<input\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)].map(m => m[0]).find(t => readTagAttr(t, 'id') === id);
    return tag === undefined ? null : readTagAttr(tag, 'value') ?? '';
  };
  const month = field('send_month');
  const pager = /<div\b[^>]*\bclass\s*=\s*["']?page-list\b[^>]*>([\s\S]*?)<\/div>/i.exec(html)?.[1];
  return {
    rows,
    month: month !== null && /^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month) ? month : null,
    studentName: field('student_name'),
    more: pager === undefined ? null : /\bgoPage\s*\(/.test(pager),
  };
}

/**
 * The list of one month for one pupil, asked for as the form of the live page does (`onReload`): the month, and the name in Base64 of UTF-8,
 * which the server compares with the beginning of the listed names.
 */
function alimtalkListPathOf(month: string, studentName: string): string {
  const name = encodeURIComponent(Buffer.from(studentName, 'utf8').toString('base64'));
  return `${ALIMTALK_LIST_PATH}&template_code=&send_month=${month}&student_name=${name}&tutor_pri_no=0&page_no=1`;
}

/** The months from `newest` back to `oldest`; empty when `oldest` is the later one. */
function monthsBack(newest: string, oldest: string): string[] {
  const months: string[] = [];
  for (let [y, m] = newest.split('-').map(Number) as [number, number]; ; m === 1 ? (y--, m = 12) : m--) {
    const month = `${y}-${String(m).padStart(2, '0')}`;
    if (month < oldest) return months;
    months.push(month);
  }
}

const monthAfter = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/** The most requests for one reading of the list, and the time after which no further one is begun. Other commands wait 45 seconds for the account. */
export const ALIMTALK_LIST_MAX_REQUESTS = 10;
export const ALIMTALK_LIST_MAX_MS = 30_000;

/** Why a list was not read back to the day that counts. */
export type AlimtalkListCut =
  | 'page_failed'
  /** The page is not the one asked for, or does not say whether more stand behind it. */
  | 'page_not_as_asked'
  /** More notices of one pupil in one month than a page holds. */
  | 'month_over_one_page'
  | 'too_many_requests'
  | 'too_slow'
  | 'pupil_name_unknown'
  /** The first page lists the pupil under a name that asking for the name of the send page would not find. */
  | 'name_listed_otherwise'
  | 'rows_moved';
/** The rows read. With `cut`, a notice made since the day may stand where nothing was read: what is absent proves nothing. */
export interface AlimtalkListRead {
  rows: AlimtalkListRow[];
  cut: AlimtalkListCut | null;
}

/** The name to ask the list for: without a remark in brackets, which the listed name may not have. */
const askedName = (name: string | null): string | null => {
  const plain = (name ?? '').normalize('NFC').replace(/[([（［][^)\]）］]*[)\]）］]/g, ' ').replace(/\s+/g, ' ').trim();
  return /\p{L}/u.test(plain) && !MASKED_NAME_RE.test(plain) ? plain : null;
};
const contentOf = (row: AlimtalkListRow): string => JSON.stringify([row.alimKey, row.cells]);

/**
 * Reads the list of notices back to `day` for these pupils; whoever decides by the list asks here. `firstHtml` is the page as it opens: the
 * newest 20 rows of all pupils in the current month.
 *
 * It begins ahead of that page, because a reserved notice stands in the month it is reserved for: at the month after the current one, where a
 * reservation made by hand may be, or at that of our own reservation (`reserveDay`) when it is later. No first page stands in for those months.
 * Each is asked for without a name first, one request for all pupils, and by name only when that page is not the whole month.
 *
 * Then back: when the first page goes back beyond the day, or is the whole of the month of that day, nothing more is asked. Else each month back
 * to that day is asked for each pupil by name, because the live server does not turn the page: read on 2026-12-24, it answered page 1 to `page_no`
 * 2, 3 and 4, and the page calls a `goPage` that neither it nor the site's scripts define. A pupil's own month
 * fitted on one page, where the month of all took several.
 *
 * Whole is only an answer that names the month and pupil asked for and shows no link to a further page; a month without a notice is one too (read
 * live the same day: the head of the table, no row, and a pager without any page). A row of the pupil on the page of all that their own list lacks or
 * shows otherwise, or a key that stands there twice, means that rows moved between two answers: read once more from the first.
 */
export async function readAlimtalkListBackTo(
  transport: Pick<DailyReportAlimtalkTransport, 'get'>,
  input: {firstHtml: string; day: string; reserveDay?: string | null; pupils: readonly AlimtalkPupil[]; clock?: () => number},
): Promise<AlimtalkListRead> {
  const clock = input.clock ?? (() => performance.now());
  const begun = clock();
  const oldest = input.day.slice(0, 7);
  const names = [...new Set(input.pupils.map(p => askedName(p.student_name)))];
  let requests = 1;
  const pageAt = async (path: string): Promise<AlimtalkListPage | AlimtalkListCut> => {
    if (requests >= ALIMTALK_LIST_MAX_REQUESTS) return 'too_many_requests';
    if (clock() - begun > ALIMTALK_LIST_MAX_MS) return 'too_slow';
    requests++;
    try {
      const {status, body} = await transport.get(path);
      return status >= 200 && status < 300 ? parseAlimtalkListPage(body) : 'page_failed';
    } catch (error) {
      // A lost session is not a page that failed: the command logs in again, or says so.
      if (error instanceof Error && error.message === 'authentication_required') throw error;
      return 'page_failed';
    }
  };
  /** One month under one name, or of all pupils (''). */
  const monthOf = async (month: string, name: string): Promise<AlimtalkListPage | AlimtalkListCut> => {
    const answer = await pageAt(alimtalkListPathOf(month, name));
    if (typeof answer === 'string') return answer;
    return answer.month === month && answer.studentName === name && answer.more !== null ? answer : 'page_not_as_asked';
  };

  let first: AlimtalkListPage | AlimtalkListCut = parseAlimtalkListPage(input.firstHtml);
  for (let again = false; ; again = true) {
    if (again) {
      const before = (first as AlimtalkListPage).rows;
      first = await pageAt(ALIMTALK_LIST_PATH);
      if (typeof first === 'string') return {rows: before, cut: first};
    }
    const page = first as AlimtalkListPage;
    const rows = [...page.rows];
    const reaches = reachesBefore(page.rows, input.day);
    // Without its month the page does not say which month is the next one.
    if (page.month === null || (!reaches && page.more === null)) return {rows, cut: 'page_not_as_asked'};
    const next = monthAfter(page.month);
    const ahead = monthsBack([next, oldest, input.reserveDay?.slice(0, 7) ?? ''].sort().at(-1)!, next);
    const back = reaches ? [] : monthsBack(page.month, oldest).filter(month => page.more || month !== page.month);
    /** Why these months cannot be asked for by name, `more` further requests included. */
    const cannotAsk = (months: readonly string[], more: number): AlimtalkListCut | null => {
      if (months.length > 0 && (names.length === 0 || names.includes(null))) return 'pupil_name_unknown';
      return requests + more + months.length * names.length > ALIMTALK_LIST_MAX_REQUESTS ? 'too_many_requests' : null;
    };
    const early = cannotAsk(back, ahead.length);
    if (early !== null) return {rows, cut: early};

    const seen = new Set(rows.map(contentOf));
    let moved = false;
    const take = (answer: AlimtalkListPage): void => {
      const keys = answer.rows.map(listedKey);
      moved ||= keys.some((k, i) => k !== null && keys.indexOf(k) !== i);
      // Within one answer two rows that look the same stay two; a row of an earlier one is not added again.
      rows.push(...answer.rows.filter(row => !seen.has(contentOf(row))));
      answer.rows.forEach(row => seen.add(contentOf(row)));
    };

    const ofAll = new Map([[page.month, page]]);
    for (const month of ahead) {
      const all = await monthOf(month, '');
      if (typeof all === 'string') return {rows, cut: all};
      take(all);
      ofAll.set(month, all);
    }
    const byName = [...ahead.filter(month => ofAll.get(month)!.more), ...back];
    const late = cannotAsk(byName, 0);
    if (late !== null) return {rows, cut: late};
    for (const name of byName.length > 0 ? names as string[] : []) {
      const isPupil = (row: AlimtalkListRow): boolean => namesPupil(row.studentName ?? '', lettersOf(name));
      // The server compares the beginning of the listed name, spaces and all; where that misses a row that we see, an empty answer says nothing.
      if (rows.some(row => isPupil(row) && !row.studentName!.startsWith(name))) return {rows, cut: 'name_listed_otherwise'};
      for (const month of byName) {
        const own = await monthOf(month, name);
        if (typeof own === 'string') return {rows, cut: own};
        const listed = new Set(own.rows.map(contentOf));
        const oldestKey = own.more ? Math.min(...own.rows.map(row => listedKey(row) ?? Infinity)) : 0;
        moved ||= (ofAll.get(month)?.rows ?? []).some(row => isPupil(row) && (listedKey(row) ?? Infinity) >= oldestKey && !listed.has(contentOf(row)));
        take(own);
        if (own.more && !(month === oldest && reachesBefore(own.rows, input.day))) return {rows, cut: 'month_over_one_page'};
      }
    }
    if (!moved) return {rows, cut: null};
    if (again) return {rows, cut: 'rows_moved'};
  }
}

// ---- 3. Strict Pre-Send Idempotency Gate ----------------------------------------------------------

const seoulMsOf = (dateTime: string): number => Date.parse(`${dateTime.replace(' ', 'T')}+09:00`);

/** What shows that a listed notice is of another report than the one to be sent. */
export type NoticeExplanation =
  /** The send page of another report day names the notice for that day's report of the pupil. */
  | {by: 'send_page'; reportDate: string; reportSeq: string}
  /** A confirmed send of ours for another report day made it. */
  | {by: 'our_send'; reportDate: string}
  /** The teacher said so of exactly this row. */
  | {by: 'teacher'};
/** A listed notice that stands in the way of a send, and what explains it; null: nothing does. */
export interface OtherNotice extends ListedNotice {
  explainedBy: NoticeExplanation | null;
}
/** A report of another day, whose send page may explain a listed notice. */
export interface OtherReport {
  reportDate: string;
  reportSeq: string;
}

/** What the caller knows beside the send page of the report and the list. */
export interface PreSendKnowledge {
  /** By the key of the notice. */
  explained?: ReadonlyMap<string, NoticeExplanation>;
  /** The rows that the teacher named, as they were listed then. */
  named?: readonly ListedNotice[];
}

/**
 * Whether a list row stands in the way of the notice of one report. `report`: the row names this very report, or this pupil and its day; nothing
 * explains that away. `pupil`: a notice of this pupil that went out, or will, on or after the day of the report, or on a day the row does not
 * say. Which report it was for no live row says, so it may be this one. Wider than `listedAs`, which settles a send: a message to a parent
 * cannot be taken back, so a key or report number in the row that differs is no explanation here when the name fits.
 */
function standsInTheWay(row: AlimtalkListRow, target: AlimtalkTargetEntry, reportDate: string, targetKind: string | null): 'report' | 'pupil' | null {
  const as = listedAs(row, target, reportDate, targetKind);
  if (as === 'report') return as;
  if (row.isCancelled || !alimtalkKindsConflict(targetKind, row.templateTitle)) return null;
  const wanted = lettersOf(target.student_name ?? '');
  const named = target.student_name !== null && row.cells.some(c => c === target.student_name || namesPupil(c, wanted));
  if (!named && !mayBePupil(row, target)) return null;
  if (row.reportDateSource === 'attr') return row.reportDate === reportDate ? 'report' : null;
  const days = [listedDay(row), row.reportDate].filter((d): d is string => d !== null);
  return days.length === 0 || days.some(d => d >= reportDate) ? 'pupil' : null;
}

const sameNotice = (a: ListedNotice, b: ListedNotice): boolean =>
  a.alimKey === b.alimKey && a.at === b.at && a.kind === b.kind && a.reserved === b.reserved;

/**
 * The rows that stand in the way of these reports without naming one of them, each with what explains it. The notice that the send page names for
 * a report itself is not among them: it blocks by the page.
 */
function othersInTheWay(
  targets: readonly AlimtalkTargetEntry[],
  reportDate: string,
  rows: readonly AlimtalkListRow[],
  targetKind: string | null,
  known: PreSendKnowledge,
): {row: AlimtalkListRow; notice: OtherNotice}[] {
  const found = rows
    .filter(row => !targets.some(target => target.sent_alim_key > 0 && alimtalkListRowHasKey(row, target.sent_alim_key)))
    .filter(row => targets.some(target => standsInTheWay(row, target, reportDate, targetKind) === 'pupil'))
    .map(row => ({row, notice: listedNotice(row)}));
  return found.map(({row, notice}) => {
    const byKey = [...(known.explained ?? [])].find(([key]) => alimtalkListRowHasKey(row, Number(key)))?.[1];
    // The teacher's word is for one row. Two that look the same are one more than was named.
    const byWord = (known.named ?? []).some(n => sameNotice(n, notice)) && found.filter(f => sameNotice(f.notice, notice)).length === 1;
    return {row, notice: {...notice, explainedBy: byKey ?? (byWord ? {by: 'teacher' as const} : null)}};
  });
}

/** How `--other-notice` names a row: its time as listed, or its key where the time names none or more than one; null: it cannot be named. */
function wordsFor(notice: ListedNotice, among: readonly ListedNotice[]): string | null {
  if (notice.at !== null && among.filter(n => n.at === notice.at).length === 1) return notice.at;
  return notice.alimKey !== null && among.filter(n => n.alimKey === notice.alimKey).length === 1 ? notice.alimKey : null;
}

/** The rows that the teacher's words name. Each must name exactly one. */
function namedNotices(words: readonly string[], among: readonly ListedNotice[]): ListedNotice[] {
  return words.map(word => {
    const at = extractCleanSentAt(word);
    const named = among.filter(n => (at !== null ? n.at === at : n.alimKey !== null && n.alimKey === word.trim()));
    if (named.length !== 1) {
      throw new DailyReportAlimtalkRefusal('alimtalk_other_notice_unmatched', {
        named: word.slice(0, 40),
        matches: named.length,
        listed: among.map(n => wordsFor(n, among) ?? 'a row without a time or key of its own'),
      });
    }
    return named[0]!;
  });
}

export interface AlimtalkDedupConflict {
  reportSeq: string;
  studentKey: string | null;
  /** `alimtalk_list_unexplained`: a notice of this pupil since the day of the report, and nothing shows of which report. */
  source: 'allList_sent_alim_key' | 'alimtalk_list_match' | 'alimtalk_list_unexplained';
  existingAlimKey: number | null;
  isReserved: boolean;
  /** PII-free template title observed on the conflicting notice, or `null` when empty/absent. */
  existingTemplateTitle: string | null;
  /** Canonical notice kind (`study_report`, `prestudy_ai_analysis`, or `unknown`). */
  existingKind: AlimtalkNoticeKind | 'unknown';
  /** Clean date/datetime when the conflicting notice was sent or scheduled, or `null` when absent. */
  existingSentAt: string | null;
  /** Of an unexplained row: how `--other-notice` names it, or null when it cannot. */
  otherNotice?: string | null;
  /** The listed row may be cancelled, and its markup does not say so (`cancellationOf`). */
  cancellationUnread?: true;
}

export function formatAlimtalkConflictKind(conflict: AlimtalkDedupConflict): string {
  if (conflict.existingKind !== 'unknown') {
    return conflict.existingTemplateTitle
      ? `${conflict.existingTemplateTitle} (${conflict.existingKind})`
      : conflict.existingKind;
  }
  return conflict.existingTemplateTitle
    ? `unknown (${conflict.existingTemplateTitle})`
    : 'unknown (empty)';
}

export function formatAlimtalkConflictSummary(
  conflicts: readonly AlimtalkDedupConflict[],
  reportDate?: string,
): string {
  return conflicts
    .map(c => {
      const kind = formatAlimtalkConflictKind(c);
      const verb = c.isReserved ? 'scheduled' : 'sent';
      const when = c.existingSentAt ?? (reportDate ? `unknown time on ${reportDate}` : 'unknown time');
      return `report_seq ${c.reportSeq}: ${kind} ${verb} at ${when}${c.cancellationUnread ? ' (a row whose cancellation cannot be read)' : ''}`;
    })
    .join('; ');
}

function buildAlreadySentRefusal(
  conflicts: readonly AlimtalkDedupConflict[],
  reportDate: string,
): DailyReportAlimtalkRefusal {
  const conflictSummary = formatAlimtalkConflictSummary(conflicts, reportDate);
  return new DailyReportAlimtalkRefusal('alimtalk_already_sent', {
    conflictReportSeqs: conflicts.map(c => c.reportSeq),
    conflictCount: conflicts.length,
    conflictKinds: conflicts.map(c => formatAlimtalkConflictKind(c)),
    conflictSentAts: conflicts.map(c => c.existingSentAt ?? 'unknown'),
    unexplainedOnly: conflicts.every(c => c.source === 'alimtalk_list_unexplained'),
    otherNotices: [...new Set(conflicts.flatMap(c => c.otherNotice ?? []))],
    unnameable: conflicts.some(c => c.otherNotice === null),
    cancellationUnread: conflicts.some(c => c.cancellationUnread),
    conflictStudentKeys: [...new Set(conflicts.flatMap(c => c.studentKey ?? []))],
    conflictSummary,
  });
}

/**
 * Evaluates pre-send idempotency against BOTH `send_studyreport_alimtalk.jsp` (`sent_alim_key > 0`)
 * and live `AlimtalkList` rows (excluding cancelled rows), comparing the notice kind (template) as well.
 * An empty or unknown kind on either side counts as the same (fail-closed). Returns PII-free conflicts.
 *
 * The page names the notice of its own report. A live row says only that a notice of this pupil went out, or will, on some day, so each one
 * since the day of the report blocks, however old it is, until something shows that it is another report's (`NoticeExplanation`).
 */
export function detectAlimtalkDuplicates(
  targets: readonly AlimtalkTargetEntry[],
  reportDate: string,
  alimtalkListRows: readonly AlimtalkListRow[],
  targetKind: string | null = STUDY_REPORT_ALIMTALK_KIND,
  known: PreSendKnowledge = {},
): AlimtalkDedupConflict[] {
  const conflicts: AlimtalkDedupConflict[] = [];
  const activeRows = alimtalkListRows.filter(row => !row.isCancelled);

  for (const target of targets) {
    if (target.sent_alim_key > 0) {
      const matchedListRow = activeRows.find(row => alimtalkListRowHasKey(row, target.sent_alim_key));
      const rawTitle = sanitizeTemplateTitle(matchedListRow?.templateTitle, target.student_name) ?? STUDY_REPORT_TEMPLATE_TITLE;
      const normalized = normalizeAlimtalkKind(rawTitle);
      const sentAt = extractCleanSentAt(target.sent_datetime)
        ?? extractCleanSentAt(matchedListRow?.sentAt)
        ?? extractCleanSentAt(matchedListRow?.reportDate);
      conflicts.push({
        reportSeq: target.report_seq,
        studentKey: target.stu_pri_no,
        source: 'allList_sent_alim_key',
        existingAlimKey: target.sent_alim_key,
        isReserved: target.sent_is_reserve,
        existingTemplateTitle: rawTitle,
        existingKind: normalized ?? 'study_report',
        existingSentAt: sentAt,
        ...(matchedListRow?.cancellationUnread ? {cancellationUnread: true as const} : {}),
      });
      continue;
    }
    const itself = alimtalkListRows.find(row => standsInTheWay(row, target, reportDate, targetKind) === 'report');
    const others = othersInTheWay(targets, reportDate, alimtalkListRows, targetKind, known);
    const notices = others.map(o => o.notice);
    const unexplained = others.filter(o => o.notice.explainedBy === null && standsInTheWay(o.row, target, reportDate, targetKind) === 'pupil');
    for (const {row, notice} of itself ? [{row: itself, notice: null}] : unexplained) {
      const rawTitle = sanitizeTemplateTitle(row.templateTitle, target.student_name);
      conflicts.push({
        reportSeq: target.report_seq,
        studentKey: target.stu_pri_no,
        source: notice ? 'alimtalk_list_unexplained' : 'alimtalk_list_match',
        existingAlimKey: row.alimKey,
        isReserved: row.isReserved,
        existingTemplateTitle: rawTitle,
        existingKind: normalizeAlimtalkKind(rawTitle) ?? 'unknown',
        existingSentAt: extractCleanSentAt(row.sentAt) ?? extractCleanSentAt(row.reportDate),
        ...(notice ? {otherNotice: wordsFor(notice, notices)} : {}),
        ...(row.cancellationUnread ? {cancellationUnread: true as const} : {}),
      });
    }
  }

  return conflicts;
}

/**
 * The notices that the send pages of other report days name for reports of these pupils. A page that cannot be read, that is of another day than
 * asked, or that names another pupil explains nothing.
 */
async function noticesOfOtherReports(
  transport: Pick<DailyReportAlimtalkTransport, 'get'>,
  targets: readonly AlimtalkTargetEntry[],
  reportDate: string,
  reports: readonly OtherReport[],
): Promise<Map<string, NoticeExplanation>> {
  const byDay = new Map<string, Set<string>>();
  for (const r of reports) {
    if (r.reportDate === reportDate || targets.some(t => t.report_seq === r.reportSeq)) continue;
    byDay.set(r.reportDate, (byDay.get(r.reportDate) ?? new Set()).add(r.reportSeq));
  }
  const explained = new Map<string, NoticeExplanation>();
  for (const [day, seqs] of byDay) {
    const list = [...seqs];
    const resp = await transport.get(buildSendStudyReportPagePath({allReportSeqList: list, targetReportSeqList: list, reportDate: day}));
    if (resp.status < 200 || resp.status >= 300) continue;
    let page: SendStudyReportAlimtalkPage;
    try {
      page = parseSendStudyReportAlimtalkPage(resp.body);
    } catch (error) {
      if (error instanceof DailyReportAlimtalkRefusal && error.code === 'alimtalk_target_page_unreadable') continue;
      throw error;
    }
    if (page.reportDate !== day) continue;
    for (const entry of page.allList) {
      const ofPupil = entry.stu_pri_no !== null && targets.some(t => t.stu_pri_no === entry.stu_pri_no);
      if (entry.sent_alim_key > 0 && seqs.has(entry.report_seq) && ofPupil) {
        explained.set(String(entry.sent_alim_key), {by: 'send_page', reportDate: day, reportSeq: entry.report_seq});
      }
    }
  }
  return explained;
}

/**
 * The list as the check before a send needs it: from the month after this one, or that of the reservation, back to the day of the report. A list
 * that is cut refuses as one that cannot be read does. When the send page itself names a notice, an ordinary send is refused whatever the list
 * says, so nothing more is asked than the first page.
 */
async function listBeforeSend(
  transport: Pick<DailyReportAlimtalkTransport, 'get'>,
  firstHtml: string,
  reportDate: string,
  targets: readonly AlimtalkTargetEntry[],
  {allowResend, reserveDateTime}: {allowResend: boolean; reserveDateTime: string},
): Promise<AlimtalkListRow[]> {
  if (!allowResend && targets.some(t => t.sent_alim_key > 0)) return parseAlimtalkListHtml(firstHtml);
  const {rows, cut} = await readAlimtalkListBackTo(transport, {firstHtml, day: reportDate, reserveDay: reserveDateTime.slice(0, 10) || null, pupils: targets});
  if (cut !== null) throw new DailyReportAlimtalkRefusal('alimtalk_list_unreadable', {cut, reportDate});
  return rows;
}

/** A reserved notice goes out later than now. One reserved for a day before its send could not be found again by its day. */
function assertReserveAhead(reserveDateTime: string, nowMs: number): void {
  if (reserveDateTime !== '' && seoulMsOf(reserveDateTime) <= nowMs) throw new DailyReportAlimtalkRefusal('alimtalk_reserve_datetime_invalid');
}

// ---- 4. Plan (`--dry-run`) & Execute (`sendMultiStudyReport`) & Cancel (`cancelAlimtalk`) ---------

export interface PlanAlimtalkDispatchRequest {
  allReportSeqList: readonly string[];
  targetReportSeqList: readonly string[];
  reportDate: string;
  /** `""` for immediate send, or `"yyyy-MM-dd HH:mm"` in KST for scheduled send. */
  reserveDateTime?: string;
  /** Explicit override allowing re-dispatch even if `sent_alim_key > 0` or `AlimtalkList` has an existing send. */
  allowResend?: boolean;
  now?: number;
  /** Notices that confirmed sends of ours made for other report days, by key. */
  ourOtherNotices?: ReadonlyMap<string, NoticeExplanation>;
  /** Reports of these pupils of other days, whose send pages are read to explain a listed notice. */
  otherReports?: readonly OtherReport[];
  /** The teacher's words for listed notices that belong to another report: the time as listed, or the key. */
  otherNotices?: readonly string[];
}

export interface AlimtalkTargetSummary {
  reportSeq: string;
  studentKey: string | null;
  priorSentAlimKey: number;
  priorIsReserve: boolean;
  priorSentDatetime: string | null;
}

export interface SendMultiStudyReportPayload {
  schoolKey: string;
  sendUserKey: string;
  targetData: Readonly<Record<string, unknown>>[];
  reserveDateTime: string;
  reportDate: string;
}

export interface AlimtalkDispatchPlan {
  protocol: 'studyreport_alimtalk_v4';
  planSha256: string;
  mode: 'immediate' | 'scheduled';
  schoolKey: string;
  sendUserKey: string;
  reportDate: string;
  reserveDateTime: string;
  allowResend: boolean;
  allReportSeqList: string[];
  targetReportSeqList: string[];
  targetSummary: AlimtalkTargetSummary[];
  sendPayload: SendMultiStudyReportPayload;
  /** The notices of these pupils since the day of the report, and what shows that each is another report's. Bound into the digest. */
  otherNotices?: OtherNotice[];
  createdAt: string;
  expiresAt: string;
  writesAttempted: 0;
  automaticRetryAllowed: false;
}

/** Deterministic plan digest bound to the single teacher approval gate (includes 15-minute `expiresAt`). */
export function computeAlimtalkPlanSha256(plan: {
  schoolKey: string;
  sendUserKey: string;
  reportDate: string;
  reserveDateTime: string;
  allowResend: boolean;
  targetReportSeqList: readonly string[];
  targetData: readonly Readonly<Record<string, unknown>>[];
  otherNotices?: readonly OtherNotice[];
  expiresAt: string;
}): string {
  return sha256Hex(canonicalJson({
    protocol: 'studyreport_alimtalk_v4',
    schoolKey: plan.schoolKey,
    sendUserKey: plan.sendUserKey,
    reportDate: plan.reportDate,
    reserveDateTime: plan.reserveDateTime,
    allowResend: plan.allowResend,
    targetReportSeqList: [...plan.targetReportSeqList],
    targetDataSha256: sha256Hex(canonicalJson(plan.targetData)),
    ...(plan.otherNotices?.length ? {otherNotices: plan.otherNotices} : {}),
    expiresAt: plan.expiresAt,
  }));
}

/**
 * Refuses a plan file that carries `reportInput`, whatever its value: an earlier release bound a StudyReport form there and saved it before the
 * notice. Nothing here saves it, and `planSha256` no longer covers the member, so without this the parents would get a notice of the old report.
 */
export function refusePlanWithReportInput(plan: unknown): void {
  if (isRecord(plan) && 'reportInput' in plan) throw new DailyReportAlimtalkRefusal('report_input_mismatch');
}

/**
 * Verifies an Alimtalk dispatch plan's approval digest (including bound `expiresAt`) and TTL
 * strictly offline (0 HTTP calls). Shared by `edu-ops alimtalk send` (before opening any write
 * session) and `executeAlimtalkDispatch`.
 */
export function verifyAlimtalkPlanApproval(
  plan: AlimtalkDispatchPlan,
  approvedPlanSha256: string | undefined,
  nowMs: number = Date.now(),
): void {
  refusePlanWithReportInput(plan);
  if (!approvedPlanSha256 || typeof approvedPlanSha256 !== 'string' || !SHA256_HEX.test(approvedPlanSha256)) {
    throw new DailyReportAlimtalkRefusal('user_approval_required');
  }
  if (
    !isRecord(plan) ||
    plan.protocol !== 'studyreport_alimtalk_v4' ||
    typeof plan.planSha256 !== 'string' ||
    !SHA256_HEX.test(plan.planSha256) ||
    typeof plan.expiresAt !== 'string' ||
    typeof plan.schoolKey !== 'string' ||
    typeof plan.sendUserKey !== 'string' ||
    typeof plan.reportDate !== 'string' ||
    typeof plan.reserveDateTime !== 'string' ||
    typeof plan.allowResend !== 'boolean' ||
    !Array.isArray(plan.targetReportSeqList) ||
    !isRecord(plan.sendPayload) ||
    !Array.isArray(plan.sendPayload.targetData) ||
    (plan.otherNotices !== undefined && !(Array.isArray(plan.otherNotices) && plan.otherNotices.every(isRecord)))
  ) {
    throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid');
  }
  validateReserveDateTime(plan.reserveDateTime);
  if (plan.sendPayload.reserveDateTime !== plan.reserveDateTime ||
      plan.sendPayload.schoolKey !== plan.schoolKey ||
      plan.sendPayload.sendUserKey !== plan.sendUserKey ||
      plan.sendPayload.reportDate !== plan.reportDate) {
    throw new DailyReportAlimtalkRefusal('approval_plan_mismatch');
  }
  const expiresMs = Date.parse(plan.expiresAt);
  if (!Number.isFinite(expiresMs)) {
    throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid');
  }
  const recomputed = computeAlimtalkPlanSha256({
    schoolKey: plan.schoolKey,
    sendUserKey: plan.sendUserKey,
    reportDate: plan.reportDate,
    reserveDateTime: plan.reserveDateTime,
    allowResend: plan.allowResend,
    targetReportSeqList: plan.targetReportSeqList,
    targetData: plan.sendPayload.targetData,
    otherNotices: plan.otherNotices,
    expiresAt: plan.expiresAt,
  });
  if (plan.planSha256 !== recomputed || approvedPlanSha256 !== recomputed) {
    throw new DailyReportAlimtalkRefusal('approval_plan_mismatch');
  }
  if (nowMs > expiresMs) {
    throw new DailyReportAlimtalkRefusal('approval_expired');
  }
  assertReserveAhead(plan.reserveDateTime, nowMs);
}

/**
 * `--dry-run` preview for StudyReport Alimtalk send/schedule.
 * Performs 0 write requests, checks pre-send idempotency against both `send_studyreport_alimtalk.jsp`
 * and `AlimtalkList`, and emits a deterministic `planSha256` for single teacher approval.
 */
export async function planAlimtalkDispatch(
  transport: Pick<DailyReportAlimtalkTransport, 'get'>,
  request: PlanAlimtalkDispatchRequest,
): Promise<AlimtalkDispatchPlan> {
  const nowMs = request.now ?? Date.now();
  const reserveDateTime = validateReserveDateTime(request.reserveDateTime ?? '');
  assertReserveAhead(reserveDateTime, nowMs);
  const allowResend = request.allowResend === true;
  const pagePath = buildSendStudyReportPagePath({
    allReportSeqList: request.allReportSeqList,
    targetReportSeqList: request.targetReportSeqList,
    reportDate: request.reportDate,
  });

  const [pageResp, listResp] = await Promise.all([
    transport.get(pagePath),
    transport.get(ALIMTALK_LIST_PATH),
  ]);
  if (pageResp.status < 200 || pageResp.status >= 300) {
    throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable', {httpStatus: pageResp.status});
  }
  if (listResp.status < 200 || listResp.status >= 300) {
    throw new DailyReportAlimtalkRefusal('alimtalk_list_unreadable', {httpStatus: listResp.status});
  }

  const page = parseSendStudyReportAlimtalkPage(pageResp.body);

  if (page.reportDate !== request.reportDate) {
    throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
  }

  const normalizedTargets = [...new Set(request.targetReportSeqList.map(s => normalizePositiveKey(s)!))];
  const normalizedAll = [...new Set(request.allReportSeqList.map(s => normalizePositiveKey(s)!))];
  const bySeq = new Map(page.allList.map(entry => [entry.report_seq, entry]));
  const selectedTargets: AlimtalkTargetEntry[] = [];
  for (const seq of normalizedTargets) {
    const found = bySeq.get(seq);
    if (!found) {
      // The page lists only the reports of all_report_seq_list on that date; a student or record key lands here.
      throw new DailyReportAlimtalkRefusal('alimtalk_target_not_found', {missingReportSeq: seq});
    }
    selectedTargets.push(found);
  }
  const listRows = await listBeforeSend(transport, listResp.body, page.reportDate, selectedTargets, {allowResend, reserveDateTime});

  const kind = STUDY_REPORT_ALIMTALK_KIND;
  const inTheWay = othersInTheWay(selectedTargets, page.reportDate, listRows, kind, {}).map(o => o.notice);
  const known: PreSendKnowledge = {
    explained: new Map([
      ...(await noticesOfOtherReports(transport, selectedTargets, page.reportDate, inTheWay.length > 0 ? request.otherReports ?? [] : [])),
      ...(request.ourOtherNotices ?? []),
    ]),
    named: namedNotices(request.otherNotices ?? [], inTheWay),
  };
  const conflicts = detectAlimtalkDuplicates(selectedTargets, page.reportDate, listRows, kind, known);
  if (conflicts.length > 0 && !allowResend) {
    throw buildAlreadySentRefusal(conflicts, page.reportDate);
  }
  if (allowResend && conflicts.length === 0) {
    throw new DailyReportAlimtalkRefusal('alimtalk_resend_not_needed', {
      reportDate: page.reportDate,
      targetReportSeqs: normalizedTargets,
    });
  }

  const targetData = selectedTargets.map(t => t.raw);
  const sendPayload: SendMultiStudyReportPayload = {
    schoolKey: page.schoolKey,
    sendUserKey: page.sendUserKey,
    targetData,
    reserveDateTime,
    reportDate: page.reportDate,
  };
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ALIMTALK_PLAN_TTL_MS).toISOString();
  const otherNotices = othersInTheWay(selectedTargets, page.reportDate, listRows, kind, known).map(o => o.notice);
  const planSha256 = computeAlimtalkPlanSha256({
    schoolKey: page.schoolKey,
    sendUserKey: page.sendUserKey,
    reportDate: page.reportDate,
    reserveDateTime,
    allowResend,
    targetReportSeqList: normalizedTargets,
    targetData,
    otherNotices,
    expiresAt,
  });
  const targetSummary: AlimtalkTargetSummary[] = selectedTargets.map(t => ({
    reportSeq: t.report_seq,
    studentKey: t.stu_pri_no,
    priorSentAlimKey: t.sent_alim_key,
    priorIsReserve: t.sent_is_reserve,
    priorSentDatetime: t.sent_datetime,
  }));

  return {
    protocol: 'studyreport_alimtalk_v4',
    planSha256,
    mode: reserveDateTime === '' ? 'immediate' : 'scheduled',
    schoolKey: page.schoolKey,
    sendUserKey: page.sendUserKey,
    reportDate: page.reportDate,
    reserveDateTime,
    allowResend,
    allReportSeqList: normalizedAll,
    targetReportSeqList: normalizedTargets,
    targetSummary,
    sendPayload,
    ...(otherNotices.length > 0 ? {otherNotices} : {}),
    createdAt,
    expiresAt,
    writesAttempted: 0,
    automaticRetryAllowed: false,
  };
}

export interface ExecuteAlimtalkDispatchParams {
  plan: AlimtalkDispatchPlan;
  approvedPlanSha256?: string;
  /** The time, asked for before the first request and again right before the POST; `now` is one that stands still. */
  clock?: () => number;
  now?: number;
  ourOtherNotices?: PlanAlimtalkDispatchRequest['ourOtherNotices'];
  ledgerFence?: AlimtalkLedgerFence;
  updateCache?: (rows: readonly {alimKey: number; studentKey: string; reportSeq: string; reportDate: string; isReserve: boolean}[]) => void;
}

export type ExecuteAlimtalkDispatchResult =
  | {
    status: 'sent_confirmed' | 'scheduled_confirmed';
    effectStatus: 'confirmed';
    planSha256: string;
    mode: 'immediate' | 'scheduled';
    sentAlimKeys: number[];
    readbackVerified: true;
    writesAttempted: 1;
    automaticRetryAllowed: false;
  }
  | {
    status: 'unverified' | 'uncertain';
    effectStatus: 'uncertain';
    planSha256: string;
    mode: 'immediate' | 'scheduled';
    reasonCode: 'transport_uncertain' | 'alimtalk_send_failed' | 'alimtalk_response_unreadable' | 'readback_unconfirmed';
    sentAlimKeys: number[];
    readbackVerified: false;
    writesAttempted: 1;
    automaticRetryAllowed: false;
  };

/**
 * Executes a single teacher-approved Alimtalk dispatch (`sendMultiStudyReport`).
 * - Verifies `approvedPlanSha256` matches recomputed `planSha256` and expiry BEFORE any HTTP call.
 * - Requires fresh auth.
 * - Re-checks live dedup (`send_studyreport_alimtalk.jsp` + `AlimtalkList`) before POST; the send page is read once more after the list, last of
 *   all, and only then are the expiry of the approval and the time of a reservation judged for good.
 * - Sends ONE JSON UTF-8 POST with 0 auto-retries; transport or response uncertainty returns `effectStatus: "uncertain"`.
 * - Performs post-send readback to confirm server-assigned `sent_alim_key` / `AlimtalkList` row.
 */
export async function executeAlimtalkDispatch(
  transport: DailyReportAlimtalkTransport,
  params: ExecuteAlimtalkDispatchParams,
): Promise<ExecuteAlimtalkDispatchResult> {
  const {plan, approvedPlanSha256, ledgerFence} = params;
  const clock = params.clock ?? (() => params.now ?? Date.now());
  verifyAlimtalkPlanApproval(plan, approvedPlanSha256, clock());

  try {
    await transport.requireFreshAuth();
  } catch (error) {
    if (error instanceof DailyReportAlimtalkRefusal) throw error;
    throw new DailyReportAlimtalkRefusal('authentication_required');
  }

  // Live pre-send dedup re-check immediately before POST
  const pagePath = buildSendStudyReportPagePath({
    allReportSeqList: plan.allReportSeqList,
    targetReportSeqList: plan.targetReportSeqList,
    reportDate: plan.reportDate,
  });
  const targetsOf = (response: HttpResponseLike): AlimtalkTargetEntry[] => {
    if (response.status < 200 || response.status >= 300) {
      throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable', {httpStatus: response.status});
    }
    const bySeq = new Map(parseSendStudyReportAlimtalkPage(response.body).allList.map(e => [e.report_seq, e]));
    return plan.targetReportSeqList.map(seq => {
      const entry = bySeq.get(seq);
      if (!entry) throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid', {missingReportSeq: seq});
      return entry;
    });
  };
  const [prePageResp, preListResp] = await Promise.all([
    transport.get(pagePath),
    transport.get(ALIMTALK_LIST_PATH),
  ]);
  const listedTargets = targetsOf(prePageResp);
  if (preListResp.status < 200 || preListResp.status >= 300) {
    throw new DailyReportAlimtalkRefusal('alimtalk_list_unreadable', {httpStatus: preListResp.status});
  }
  const preList = await listBeforeSend(transport, preListResp.body, plan.reportDate, listedTargets, plan);

  // What explained a row at the plan is read again now; the teacher's word is taken from the approved plan, for exactly the rows it names.
  const planned = plan.otherNotices ?? [];
  const known: PreSendKnowledge = {
    explained: new Map([
      ...(await noticesOfOtherReports(transport, listedTargets, plan.reportDate, planned.flatMap(n => n.explainedBy?.by === 'send_page' ? [n.explainedBy] : []))),
      ...(params.ourOtherNotices ?? []),
    ]),
    named: planned.filter(n => n.explainedBy?.by === 'teacher'),
  };
  const assertMaySend = (targets: readonly AlimtalkTargetEntry[]): void => {
    const conflicts = detectAlimtalkDuplicates(targets, plan.reportDate, preList, STUDY_REPORT_ALIMTALK_KIND, known);
    if (!plan.allowResend && conflicts.length > 0) throw buildAlreadySentRefusal(conflicts, plan.reportDate);
    if (plan.allowResend && conflicts.length === 0) {
      throw new DailyReportAlimtalkRefusal('alimtalk_resend_not_needed', {
        reportDate: plan.reportDate,
        targetReportSeqs: plan.targetReportSeqList,
      });
    }
  };
  assertMaySend(listedTargets);

  // The list takes up to ten requests. A notice sent by hand meanwhile stands on the send page first, so that page is read last.
  const preTargets = targetsOf(await transport.get(pagePath));
  if (preTargets.some((t, i) => t.stu_pri_no !== listedTargets[i]!.stu_pri_no || t.student_name !== listedTargets[i]!.student_name)) {
    // The list was read for the pupils that the page named before.
    throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable');
  }
  assertMaySend(preTargets);
  verifyAlimtalkPlanApproval(plan, approvedPlanSha256, clock());

  // The page may name a notice only after the list does, so for a resend an older listed one is no more the new notice than the page's own.
  const priorAlimKeys = new Set(preTargets.map(t => t.sent_alim_key));
  if (plan.allowResend) {
    for (const row of preList) {
      if (preTargets.some(t => standsInTheWay(row, t, plan.reportDate, STUDY_REPORT_ALIMTALK_KIND) !== null)) priorAlimKeys.add(listedKey(row) ?? 0);
    }
  }
  priorAlimKeys.delete(0);

  if (ledgerFence) {
    await ledgerFence.beginDispatch({
      planSha256: plan.planSha256,
      reportDate: plan.reportDate,
      targetReportSeqs: plan.targetReportSeqList,
      // The pupils of the live page: `targetSummary` of a plan file is outside the approved digest.
      targets: preTargets.map(t => ({reportSeq: t.report_seq, studentKey: t.stu_pri_no})),
      resend: plan.allowResend,
      priorAlimKeys: [...priorAlimKeys],
      namedByTeacher: othersInTheWay(preTargets, plan.reportDate, preList, STUDY_REPORT_ALIMTALK_KIND, known)
        .flatMap(o => o.notice.explainedBy?.by === 'teacher' ? [o.notice] : []),
      reserveDateTime: plan.reserveDateTime,
    });
  }

  // Single POST, 0 auto-retries
  let postResp: HttpResponseLike;
  try {
    postResp = await transport.postJson(
      ALIMTALK_SEND_PATH,
      JSON.stringify(plan.sendPayload),
      {'Content-Type': 'application/json; charset=utf-8'},
    );
  } catch {
    await ledgerFence?.markUncertain?.({planSha256: plan.planSha256, reasonCode: 'transport_uncertain'});
    return {
      status: 'uncertain',
      effectStatus: 'uncertain',
      planSha256: plan.planSha256,
      mode: plan.mode,
      reasonCode: 'transport_uncertain',
      sentAlimKeys: [],
      readbackVerified: false,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(postResp.body);
  } catch {
    await ledgerFence?.markUncertain?.({planSha256: plan.planSha256, reasonCode: 'alimtalk_response_unreadable'});
    return {
      status: 'uncertain',
      effectStatus: 'uncertain',
      planSha256: plan.planSha256,
      mode: plan.mode,
      reasonCode: 'alimtalk_response_unreadable',
      sentAlimKeys: [],
      readbackVerified: false,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }
  if (postResp.status < 200 || postResp.status >= 300 || !isRecord(parsedBody) || parsedBody.result !== 'OK') {
    const reasonCode = isRecord(parsedBody) && typeof parsedBody.fail_message === 'string'
      ? 'alimtalk_send_failed' as const
      : 'alimtalk_response_unreadable' as const;
    await ledgerFence?.markUncertain?.({planSha256: plan.planSha256, reasonCode});
    return {
      status: 'uncertain',
      effectStatus: 'uncertain',
      planSha256: plan.planSha256,
      mode: plan.mode,
      reasonCode,
      sentAlimKeys: [],
      readbackVerified: false,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }

  await ledgerFence?.acknowledged?.({planSha256: plan.planSha256});

  // Post-send readback
  try {
    const [postPageResp, postListResp] = await Promise.all([
      transport.get(pagePath),
      transport.get(ALIMTALK_LIST_PATH),
    ]);
    if (postPageResp.status < 200 || postPageResp.status >= 300 || postListResp.status < 200 || postListResp.status >= 300) {
      return {
        status: 'unverified',
        effectStatus: 'uncertain',
        planSha256: plan.planSha256,
        mode: plan.mode,
        reasonCode: 'readback_unconfirmed',
        sentAlimKeys: [],
        readbackVerified: false,
        writesAttempted: 1,
        automaticRetryAllowed: false,
      };
    }
    const postPage = parseSendStudyReportAlimtalkPage(postPageResp.body);
    const postList = parseAlimtalkListHtml(postListResp.body);
    const postBySeq = new Map(postPage.allList.map(e => [e.report_seq, e]));
    const sentAlimKeys: number[] = [];
    const cacheRows: Array<{alimKey: number; studentKey: string; reportSeq: string; reportDate: string; isReserve: boolean}> = [];
    let allConfirmed = postPage.reportDate === plan.reportDate;
    // Keyed on the server-assigned `sent_alim_key` of the target page and the one live list row that carries
    // that key. The list has no delivery-state text (its 4th cell is the template title), so an immediate send
    // is confirmed by the row's presence, not cancelled and not reserved; a scheduled one by a reserved row.
    for (const seq of plan.targetReportSeqList) {
      const entry = postBySeq.get(seq);
      const target = plan.targetSummary.find(t => t.reportSeq === seq);
      const key = entry?.sent_alim_key ?? 0;
      const rows = key > 0 ? postList.filter(r => alimtalkListRowHasKey(r, key)) : [];
      const row = rows.length === 1 && !rows[0]!.isCancelled ? rows[0] : undefined;
      const reserved = plan.mode === 'scheduled';
      if (!entry || !target?.studentKey || entry.stu_pri_no !== target.studentKey ||
          entry.sent_alim_key <= 0 || (plan.allowResend && priorAlimKeys.has(entry.sent_alim_key)) ||
          entry.sent_is_reserve !== reserved || !row || row.isReserved !== reserved ||
          (row.reportSeq !== null && row.reportSeq !== seq) ||
          (row.studentKey !== null && row.studentKey !== target.studentKey) ||
          (row.reportDateSource === 'attr' && row.reportDate !== plan.reportDate)) {
        allConfirmed = false;
        continue;
      }
      sentAlimKeys.push(entry.sent_alim_key);
      cacheRows.push({alimKey: entry.sent_alim_key, studentKey: target.studentKey, reportSeq: seq, reportDate: plan.reportDate, isReserve: reserved});
    }

    if (!allConfirmed) {
      return {
        status: 'unverified',
        effectStatus: 'uncertain',
        planSha256: plan.planSha256,
        mode: plan.mode,
        reasonCode: 'readback_unconfirmed',
        sentAlimKeys,
        readbackVerified: false,
        writesAttempted: 1,
        automaticRetryAllowed: false,
      };
    }

    const confirmedStatus = plan.mode === 'scheduled' ? 'scheduled_confirmed' as const : 'sent_confirmed' as const;
    params.updateCache?.(cacheRows);
    await ledgerFence?.settleDispatch?.({planSha256: plan.planSha256, outcome: confirmedStatus, sentAlimKeys});
    return {
      status: confirmedStatus,
      effectStatus: 'confirmed',
      planSha256: plan.planSha256,
      mode: plan.mode,
      sentAlimKeys,
      readbackVerified: true,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  } catch {
    return {
      status: 'unverified',
      effectStatus: 'uncertain',
      planSha256: plan.planSha256,
      mode: plan.mode,
      reasonCode: 'readback_unconfirmed',
      sentAlimKeys: [],
      readbackVerified: false,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }
}

export interface CancelAlimtalkPlan {
  protocol: 'cancel_alimtalk_v4';
  planSha256: string;
  alimKey: number;
  reportDate?: string;
  allReportSeqList?: string[];
  targetReportSeqList?: string[];
}

export function planCancelAlimtalk(input: {
  alimKey: number | string;
  reportDate?: string;
  allReportSeqList?: readonly string[];
  targetReportSeqList?: readonly string[];
}): CancelAlimtalkPlan {
  const alimKey = normalizeNonNegativeInt(input.alimKey);
  if (alimKey === null || alimKey <= 0) {
    throw new DailyReportAlimtalkRefusal('alimtalk_plan_invalid', {field: 'alimKey'});
  }
  const canonical = {
    protocol: 'cancel_alimtalk_v4' as const,
    alimKey,
    ...(input.reportDate ? {reportDate: input.reportDate} : {}),
    ...(input.targetReportSeqList ? {targetReportSeqList: [...input.targetReportSeqList]} : {}),
  };
  return {
    protocol: 'cancel_alimtalk_v4',
    planSha256: sha256Hex(canonicalJson(canonical)),
    alimKey,
    ...(input.reportDate ? {reportDate: input.reportDate} : {}),
    ...(input.allReportSeqList ? {allReportSeqList: [...input.allReportSeqList]} : {}),
    ...(input.targetReportSeqList ? {targetReportSeqList: [...input.targetReportSeqList]} : {}),
  };
}

export interface CancelScheduledAlimtalkParams {
  alimKey: number | string;
  approvedPlanSha256?: string;
  reportDate?: string;
  allReportSeqList?: readonly string[];
  targetReportSeqList?: readonly string[];
}

export type CancelScheduledAlimtalkResult =
  | {
    status: 'cancelled_confirmed';
    effectStatus: 'confirmed';
    alimKey: number;
    readbackVerified: true;
    writesAttempted: 1;
    automaticRetryAllowed: false;
  }
  | {
    status: 'unverified' | 'uncertain';
    effectStatus: 'uncertain';
    alimKey: number;
    reasonCode: 'transport_uncertain' | 'alimtalk_cancel_failed' | 'readback_unconfirmed';
    readbackVerified: false;
    writesAttempted: 1;
    automaticRetryAllowed: false;
  };

/**
 * Cancels a scheduled Alimtalk (`POST /servlet/controller.appui.alimtalk.AlimtalkServlet?p_process=cancelAlimtalk`).
 * Verifies the dispatch is scheduled (`sent_is_reserve`) before posting (refuses `alimtalk_not_cancellable`
 * for already-delivered dispatches with 0 POSTs), verifies `{result: "OK"}`, and confirms via readback.
 */
export async function cancelScheduledAlimtalk(
  transport: DailyReportAlimtalkTransport,
  params: CancelScheduledAlimtalkParams,
): Promise<CancelScheduledAlimtalkResult> {
  const plan = planCancelAlimtalk(params);
  if (!params.approvedPlanSha256 || !SHA256_HEX.test(params.approvedPlanSha256)) {
    throw new DailyReportAlimtalkRefusal('user_approval_required');
  }
  if (params.approvedPlanSha256 !== plan.planSha256) {
    throw new DailyReportAlimtalkRefusal('approval_plan_mismatch');
  }

  try {
    await transport.requireFreshAuth();
  } catch (error) {
    if (error instanceof DailyReportAlimtalkRefusal) throw error;
    throw new DailyReportAlimtalkRefusal('authentication_required');
  }

  // Verify the dispatch is currently a scheduled (reserved) Alimtalk before sending cancel POST
  const listResp = await transport.get(ALIMTALK_LIST_PATH);
  if (listResp.status < 200 || listResp.status >= 300) {
    throw new DailyReportAlimtalkRefusal('alimtalk_list_unreadable', {httpStatus: listResp.status});
  }
  const listRows = parseAlimtalkListHtml(listResp.body);
  let verifiedReserved = listRows.some(r => r.alimKey === plan.alimKey && r.mayCancel);
  let explicitlyNonCancellable = listRows.some(r => r.alimKey === plan.alimKey && !r.mayCancel);

  if (plan.reportDate && plan.allReportSeqList?.length && plan.targetReportSeqList?.length) {
    const pagePath = buildSendStudyReportPagePath({
      allReportSeqList: plan.allReportSeqList,
      targetReportSeqList: plan.targetReportSeqList,
      reportDate: plan.reportDate,
    });
    const pageResp = await transport.get(pagePath);
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new DailyReportAlimtalkRefusal('alimtalk_target_page_unreadable', {httpStatus: pageResp.status});
    }
    const page = parseSendStudyReportAlimtalkPage(pageResp.body);
    const matchingEntry = page.allList.find(e => e.sent_alim_key === plan.alimKey);
    if (matchingEntry) {
      if (matchingEntry.sent_is_reserve) verifiedReserved = true;
      else explicitlyNonCancellable = true;
    }
  }

  if (explicitlyNonCancellable || !verifiedReserved) {
    throw new DailyReportAlimtalkRefusal('alimtalk_not_cancellable', {alimKey: plan.alimKey});
  }

  let postResp: HttpResponseLike;
  try {
    postResp = await transport.postJson(
      ALIMTALK_CANCEL_PATH,
      JSON.stringify({alim_key: plan.alimKey}),
      {'Content-Type': 'application/json; charset=utf-8'},
    );
  } catch {
    return {
      status: 'uncertain',
      effectStatus: 'uncertain',
      alimKey: plan.alimKey,
      reasonCode: 'transport_uncertain',
      readbackVerified: false,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(postResp.body);
  } catch {
    return {
      status: 'uncertain',
      effectStatus: 'uncertain',
      alimKey: plan.alimKey,
      reasonCode: 'alimtalk_cancel_failed',
      readbackVerified: false,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }
  if (postResp.status < 200 || postResp.status >= 300 || !isRecord(parsed) || parsed.result !== 'OK') {
    return {
      status: 'uncertain',
      effectStatus: 'uncertain',
      alimKey: plan.alimKey,
      reasonCode: 'alimtalk_cancel_failed',
      readbackVerified: false,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }

  // Post-cancel readback
  try {
    const afterListResp = await transport.get(ALIMTALK_LIST_PATH);
    if (afterListResp.status < 200 || afterListResp.status >= 300) {
      return {
        status: 'unverified',
        effectStatus: 'uncertain',
        alimKey: plan.alimKey,
        reasonCode: 'readback_unconfirmed',
        readbackVerified: false,
        writesAttempted: 1,
        automaticRetryAllowed: false,
      };
    }
    const afterRows = parseAlimtalkListHtml(afterListResp.body);
    const matchingAfter = afterRows.filter(r => r.alimKey === plan.alimKey);
    if (matchingAfter.length !== 1 || !matchingAfter[0]!.isCancelled) {
      return {
        status: 'unverified',
        effectStatus: 'uncertain',
        alimKey: plan.alimKey,
        reasonCode: 'readback_unconfirmed',
        readbackVerified: false,
        writesAttempted: 1,
        automaticRetryAllowed: false,
      };
    }
    return {
      status: 'cancelled_confirmed',
      effectStatus: 'confirmed',
      alimKey: plan.alimKey,
      readbackVerified: true,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  } catch {
    return {
      status: 'unverified',
      effectStatus: 'uncertain',
      alimKey: plan.alimKey,
      reasonCode: 'readback_unconfirmed',
      readbackVerified: false,
      writesAttempted: 1,
      automaticRetryAllowed: false,
    };
  }
}
