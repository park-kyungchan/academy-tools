import { isVendorReportRequest, TESTPAGE_SELECT_EX_PATH } from '../../../../../apps/academy/dc-gang-a/src/lms/lmsRouteRegistry.ts';
import {
  assertReadModeRequest,
  requestEffect,
  runInRequestMode,
} from '../../../../../apps/academy/dc-gang-a/src/lms/readModeGuard.ts';

export const EDU_OPS_VERSION = '4.0.0' as const;
export const SCHEMA_VERSION = 'academy.edu-ops/4' as const;
export const ACADEMY_READ_SCHEMA_VERSION = 3 as const;

export const EXIT_OK = 0 as const;
export const EXIT_REFUSED = 2 as const;
export const EXIT_UNAVAILABLE = 3 as const;

export type ExitCode = typeof EXIT_OK | typeof EXIT_REFUSED | typeof EXIT_UNAVAILABLE;
export type OutputFormat = 'json' | 'table';
export type CacheTier = 'tier0_immutable' | 'tier1_watermark' | 'tier2_live';
export type CauseClass =
  | 'invalid_input'
  | 'permission_block'
  | 'no_data'
  | 'parser_drift'
  | 'system_error';

export interface CacheMeta {
  tier: CacheTier | 'none';
  hit: boolean;
  source: 'local_cache' | 'lms_live' | 'hybrid_incremental';
  lmsCalls: number;
  latencyMs: number;
  watermark?: string | null;
  stale?: boolean;
}

export interface CliSuccess<T = Record<string, unknown>> {
  ok: true;
  status: 'ok';
  schemaVersion: typeof SCHEMA_VERSION;
  command: string;
  cache?: CacheMeta;
  data: T;
}

export interface CliRefusal {
  ok: false;
  status: 'refused' | 'unavailable';
  schemaVersion: typeof SCHEMA_VERSION;
  exitCode: typeof EXIT_REFUSED | typeof EXIT_UNAVAILABLE;
  causeClass: CauseClass;
  reasonCode: string;
  checked: string[];
  nextAction: string;
  /** `pdf` failures: the PC router's structural detail, as academy-mcp answers it (no student value, no remote output). */
  executor?: string;
  pcCleanup?: string;
  pcDiagnostic?: Record<string, unknown>;
  evidenceLocator?: string;
  /** Set when an effect failed strictly before any write was attempted. */
  nothingWritten?: true;
}

export type CliResult<T = Record<string, unknown>> = CliSuccess<T> | CliRefusal;

export class EduOpsError extends Error {
  constructor(
    readonly exitCode: typeof EXIT_REFUSED | typeof EXIT_UNAVAILABLE,
    readonly causeClass: CauseClass,
    readonly reasonCode: string,
    readonly checked: readonly string[],
    readonly nextAction: string,
    readonly detail: Pick<CliRefusal, 'executor' | 'pcCleanup' | 'pcDiagnostic' | 'evidenceLocator' | 'nothingWritten'> = {},
  ) {
    super(reasonCode);
    this.name = 'EduOpsError';
  }

  toRefusal(): CliRefusal {
    return {
      ok: false,
      status: this.exitCode === EXIT_REFUSED ? 'refused' : 'unavailable',
      schemaVersion: SCHEMA_VERSION,
      exitCode: this.exitCode,
      causeClass: this.causeClass,
      reasonCode: this.reasonCode,
      checked: [...this.checked],
      nextAction: this.nextAction,
      ...this.detail,
    };
  }
}

export function refuse(
  causeClass: CauseClass,
  reasonCode: string,
  checked: readonly string[],
  nextAction: string,
): never {
  const exitCode =
    causeClass === 'invalid_input' || causeClass === 'permission_block'
      ? EXIT_REFUSED
      : EXIT_UNAVAILABLE;
  throw new EduOpsError(exitCode, causeClass, reasonCode, checked, nextAction);
}

export function toRefusal(error: unknown, checked: readonly string[] = ['edu-ops']): CliRefusal {
  if (error instanceof EduOpsError) {
    return error.toRefusal();
  }
  const rawMessage = error instanceof Error ? error.message : 'unknown_error';
  const name = error instanceof Error ? error.constructor.name : '';

  if (
    rawMessage === 'write_forbidden' ||
    rawMessage === 'write_forbidden_direct_read' ||
    rawMessage === 'direct_mobile_redirect_forbidden' ||
    rawMessage === 'drive_read_forbidden'
  ) {
    return {
      ok: false,
      status: 'refused',
      schemaVersion: SCHEMA_VERSION,
      exitCode: EXIT_REFUSED,
      causeClass: 'permission_block',
      reasonCode: rawMessage === 'write_forbidden_direct_read' ? 'write_forbidden' : rawMessage,
      checked: [...checked],
      nextAction: 'Read-only edu-ops commands strictly forbid write routes and Drive operational reads.',
    };
  }

  if (
    name === 'StaleSessionError' ||
    rawMessage === 'authentication_required' ||
    /^direct_(stale_session|http_auth_failure|session_result_code)$/.test(rawMessage)
  ) {
    return {
      ok: false,
      status: 'unavailable',
      schemaVersion: SCHEMA_VERSION,
      exitCode: EXIT_UNAVAILABLE,
      causeClass: 'system_error',
      reasonCode: 'authentication_required',
      checked: [...checked],
      nextAction: 'Re-run inside the sanctioned uid 10000 account environment.',
    };
  }

  if (rawMessage === 'owner_account_busy') {
    return {
      ok: false,
      status: 'unavailable',
      schemaVersion: SCHEMA_VERSION,
      exitCode: EXIT_UNAVAILABLE,
      causeClass: 'system_error',
      reasonCode: 'owner_account_busy',
      checked: [...checked],
      nextAction: 'Another LMS worker holds the canonical account lock; retry after it releases.',
    };
  }

  if (
    /^(source_envelope_drift|direct_unexpected_content_type|source_drift|day_record_scope_conflict|test_pool_selector_default_unqualified)$/.test(
      rawMessage,
    ) ||
    error instanceof SyntaxError
  ) {
    return {
      ok: false,
      status: 'unavailable',
      schemaVersion: SCHEMA_VERSION,
      exitCode: EXIT_UNAVAILABLE,
      causeClass: 'parser_drift',
      reasonCode: error instanceof SyntaxError ? 'direct_json_drift' : rawMessage,
      checked: [...checked],
      nextAction: 'Report the upstream format drift; do not retry unchanged.',
    };
  }

  const safeCode = /^[A-Za-z0-9_]{1,80}$/.test(rawMessage) ? rawMessage : 'lms_read_unavailable';
  return {
    ok: false,
    status: 'unavailable',
    schemaVersion: SCHEMA_VERSION,
    exitCode: EXIT_UNAVAILABLE,
    causeClass: 'system_error',
    reasonCode: safeCode,
    checked: [...checked],
    nextAction: 'Inspect edu-ops doctor output and resolve the runtime condition before retrying.',
  };
}

/** Classifies an error as `toRefusal` does and marks it `nothingWritten: true`. */
export function beforeAnyWrite(error: unknown, checked: readonly string[] = ['edu-ops']): EduOpsError {
  const r = toRefusal(error, checked);
  const detail: ConstructorParameters<typeof EduOpsError>[5] = {
    ...(error instanceof EduOpsError ? error.detail : {}),
    nothingWritten: true,
  };
  return new EduOpsError(r.exitCode, r.causeClass, r.reasonCode, r.checked, r.nextAction, detail);
}

export const KEY_DIGITS = /^[1-9][0-9]{0,15}$/;
export const ISO_DATE = /^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
export const ISO_MONTH = /^20[0-9]{2}-(0[1-9]|1[0-2])$/;
export const UNIT_CODE = /^[0-9]{1,3}(?:-[0-9]{1,3}){0,2}$/;

function normalizeUnitCode(code: string): string {
  return code
    .split('-')
    .map((part) => String(Number(part)))
    .join('-');
}

/** Every unit from start to end, or [] when they lie in different chapters or have another form. "4-1~3" ends at 4-3. */
function expandUnitRange(start: string, end: string): string[] {
  const a = start.split('-').map(Number);
  const b = end.split('-').map(Number);
  if (b.length === 1 && a.length > 1) b.unshift(...a.slice(0, -1));
  if (a.length !== b.length || a.slice(0, -1).some((n, i) => n !== b[i])) return [];
  const from = a.at(-1)!;
  const to = b.at(-1)!;
  if (to < from || to - from > 100) return [];
  return Array.from({ length: to - from + 1 }, (_, i) => [...a.slice(0, -1), from + i].join('-'));
}

const CODE = '[0-9]{1,3}(?:-[0-9]{1,3}){0,2}';
const DASHED = '[0-9]{1,3}(?:-[0-9]{1,3}){1,2}';
const FIRST_UNIT = new RegExp(`^(${CODE})(?=$|\\s|\\.|단원|~|/|\\))`);
/** "5-1-2 " before another number: the edition of the book, when a unit follows it. */
const EDITION = new RegExp(`^${DASHED}\\s+(?=[0-9])`);
const UNIT_AFTER_EDITION = new RegExp(`^(?:${DASHED}|[0-9]{1,3}(?:단원|\\.\\s))`);
/** A further unit of the title: a code with "-" after "~" or "/", or any number after "~". */
const NEXT_UNIT = new RegExp(`([~/])\\s*(${DASHED})|(~)\\s*([0-9]{1,3})`, 'g');

/** The unit(s) at the head of a text: one, those joined with "/", or one range with "~". Anything else that names more gives []. */
function unitsAtHead(text: string): string[] {
  const head = FIRST_UNIT.exec(text);
  if (!head) return [];
  const first = normalizeUnitCode(head[1]!);
  const more = [...text.slice(head[0].length).matchAll(NEXT_UNIT)].map((m) => ({ sign: m[1] ?? m[3]!, code: m[2] ?? m[4]! }));
  if (more.length === 1 && more[0]!.sign === '~') return expandUnitRange(first, more[0]!.code);
  return more.every((m) => m.sign === '/') ? [first, ...more.map((m) => normalizeUnitCode(m.code))] : [];
}

/**
 * The unit code(s) that a textbook section title names, normalized. [] when they cannot be read for sure: the caller counts
 * such a row, so a title that names more than was understood gives [] and never its first code alone.
 */
export function unitOfTitle(title: string): string[] {
  let rest = title.trim().replace(/^(?:\[[^\]]*\]\s*)+/, '');
  // "[activity] [brand] 5-1-2 1-2 name". After "5-1-2 " a bare number may be a chapter or a part of the name: not readable.
  const edition = EDITION.exec(rest);
  if (edition) {
    rest = rest.slice(edition[0].length);
    if (!UNIT_AFTER_EDITION.test(rest)) return [];
  }
  // "01. chapter(1-3 name)" is 1-3 when the chapter agrees.
  const paren = /^([0-9]{1,3})\.[^()]*\(\s*(([0-9]{1,3})-[0-9][^()]*)/.exec(rest);
  return unitsAtHead(paren && Number(paren[1]) === Number(paren[3]) ? paren[2]! : rest);
}

/** True when `unit` equals `wanted` or begins with `wanted + "-"`. */
export function inUnit(unit: string, wanted: string): boolean {
  const n = normalizeUnitCode(unit);
  const w = normalizeUnitCode(wanted);
  return n === w || n.startsWith(`${w}-`);
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export function seoulDateString(nowMs: number): string {
  return new Date(nowMs + 9 * 3600_000).toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
}

export function resolveDateInput(value: string | undefined, nowMs: number, fallback: string): string {
  const today = seoulDateString(nowMs);
  if (value === undefined || value === '') {
    return fallback === 'today' ? today : fallback;
  }
  if (value === 'today') return today;
  if (value === 'yesterday') return addDays(today, -1);
  if (!isValidIsoDate(value)) {
    refuse('invalid_input', 'invalid_date', ['date'], 'Provide YYYY-MM-DD, "today", or "yesterday".');
  }
  return value;
}

const SENSITIVE_KEY =
  /^(user_jumin|jsessionid|cookie|set-cookie|password|passwd|userpwd|webuserpass|token|secret|access_token|auth_token|api_key|archive_key|file_path|parent_?(?:phone|hp|mobile|tel))$/i;

/** Strips credential-like and private fields recursively without mutating input. */
export function redactSensitive<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(redactSensitive) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([k]) => !SENSITIVE_KEY.test(k))
      .map(([k, v]) => [k, redactSensitive(v)]);
    return Object.fromEntries(entries) as T;
  }
  return value;
}

const FORBIDDEN_DRIVE_PATTERNS = [
  /googleapis\.com\/drive/i,
  /drive\.google\.com/i,
  /docs\.google\.com/i,
  /^gdrive:\/\//i,
];

/** R11: Operational reads and syncs must never read from Google Drive. */
export function assertNoDriveOperationalRead(target: string): void {
  if (FORBIDDEN_DRIVE_PATTERNS.some((re) => re.test(target))) {
    refuse(
      'permission_block',
      'drive_read_forbidden',
      ['operational_read_boundary'],
      'Google Drive is strictly restricted to PDF deliverables and 90-day cold archives.',
    );
  }
}

/** R10: Refuses TestpageSelectExServlet condition JSON if any create flag is 1. */
export function assertNoTestpageCreateFlags(conditionRaw: unknown): void {
  let obj: unknown = conditionRaw;
  if (typeof conditionRaw === 'string') {
    try {
      obj = JSON.parse(conditionRaw);
    } catch {
      return;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
  const rec = obj as Record<string, unknown>;
  for (const key of ['incorrect', 'similar', 'advance', 'report']) {
    const section = rec[key];
    if (section && typeof section === 'object' && !Array.isArray(section)) {
      const createVal = (section as Record<string, unknown>).create;
      if (createVal === 1 || createVal === '1' || createVal === true) {
        refuse(
          'permission_block',
          'write_forbidden',
          ['TestpageSelectExServlet.condition'],
          `Condition ${key}.create=1 is forbidden on read-only commands.`,
        );
      }
    }
  }
}

/** R10: Strict read-only guard wrapping LMS execution in read mode. */
export async function executeInStrictReadMode<T>(fn: () => Promise<T>): Promise<T> {
  return runInRequestMode('read', fn);
}

/** Verifies an outbound URL + init satisfies R10 (read-only) and R11 (no Drive). */
export function guardReadOnlyRequest(url: string, init: RequestInit = {}): void {
  assertNoDriveOperationalRead(url);
  const parsed = new URL(url);
  const effect = requestEffect(init.method, parsed, init.body);
  if (effect !== 'read') {
    refuse(
      'permission_block',
      'write_forbidden',
      [parsed.pathname],
      'Write-classed LMS route refused by read-only guard.',
    );
  }
  // Check TestpageSelectExServlet condition create flags in query or form body.
  const conditions: string[] = [...parsed.searchParams.getAll('condition')];
  if (typeof init.body === 'string') {
    const form = new URLSearchParams(init.body);
    conditions.push(...form.getAll('condition'));
  } else if (init.body instanceof URLSearchParams) {
    conditions.push(...init.body.getAll('condition'));
  }
  // The vendor's report request exactly as probed (one form body condition, isVendorReportRequest) is the one create flag a read
  // may send: `edu-ops report formative` (readReportItem). Every other condition with a create flag 1 is refused.
  const formOnly = parsed.searchParams.getAll('condition').length === 0 && conditions.length === 1;
  let vendorReport = false;
  if (formOnly && parsed.pathname === TESTPAGE_SELECT_EX_PATH) {
    const form = typeof init.body === 'string' ? new URLSearchParams(init.body) : (init.body as URLSearchParams);
    try {
      vendorReport = isVendorReportRequest(form.get('p_process') ?? '', JSON.parse(conditions[0]!));
    } catch {
      vendorReport = false;
    }
  }
  if (!vendorReport) {
    for (const c of conditions) {
      assertNoTestpageCreateFlags(c);
    }
  }
  assertReadModeRequest(init.method, parsed, init.body);
}
