import { Database } from 'bun:sqlite';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { buildSshArgv, powershellEncodedCommand } from '../../edu-ops-pdf/src/index.ts';
import { DEFAULT_PDF_ENV_FILE, resolvePdfEnv } from '../../edu-ops-pdf/src/cli.ts';
import { releaseKernelLock, tryKernelLock } from '../../../../../apps/academy/dc-gang-a/src/lms/kernelLock.ts';
import { RASTER_DPI, rasterizePdf, type CommandRunner } from './raster-pdf.ts';
import { URF_FORMAT, pdfToUrf, urfTurnsBack } from './raster-urf.ts';
import {
  buildApplyNextStep,
  buildBatchPaperStatuses,
  buildPrintPlanJobs,
  classifyJobPaperOutcome,
  effectiveFileOptions,
  finalizePrintPlanJobPaths,
  jobDisplayFiles,
  normalizeFileOptions,
  planJobsForHash,
  validatePlanJobsIntegrity,
  validatePrintPaper,
  validatePrintTray,
  type PrintFileOptionInput,
  type PrintJobOptions,
  type PrintPaperStatus,
  type PrintPlanJob,
} from './print-join.ts';
import { refuse } from './types.ts';
export type { PrintFileOptionInput, PrintJobOptions, PrintPaperStatus, PrintPlanJob } from './print-join.ts';

/**
 * `edu-ops print plan|apply|status` (specs/edu-ops/lesson-and-print.md R6..R14): local PDFs to an IPP printer, through the
 * teacher PC (the printer sits on the network the PC is on; the host reaches the PC over Tailscale SSH with the
 * pc-executor identity and pinned host key). Every PDF is rasterized first (300 dpi JPEG pages in an image-only PDF), one
 * approval covers one batch (planSha256 over printer, options and every file's source and raster sha256), and a persistent
 * host-side queue (SQLite in the edu-ops store) sends one job at a time, retries 0x0507 server-error-busy with backoff,
 * polls the printer's job-state to completed/aborted/canceled, resumes after a restart, and never resends a completed job.
 * No address, key or secret lives in this file: the printer is found (printers.ts, R12) or comes from config
 * (`EDU_OPS_PRINT_PRINTER_HOST` or `/etc/agent-platform/edu-ops-print.env`), the PC target, identity and known_hosts from the pc-executor config.
 */

export const PRINT_PLAN_SCHEMA = 'edu-ops.print-plan/1' as const;
export const PRINT_ENV_FILE = '/etc/agent-platform/edu-ops-print.env' as const;
export const PRINT_PLAN_TTL_MS = 15 * 60 * 1000;
export const PRINT_SIDES = ['one-sided', 'two-sided-long-edge', 'two-sided-short-edge'] as const;
export const PRINT_COLORS = ['color', 'monochrome'] as const;
export const PDF_FORMAT = 'application/pdf' as const;
/** What the printer is sent: the approved image-only PDF, or the same pages as Apple raster for a printer that takes no PDF. */
export type PrintDocumentFormat = typeof PDF_FORMAT | typeof URF_FORMAT;
export type PrintSides = (typeof PRINT_SIDES)[number];
export type PrintColor = (typeof PRINT_COLORS)[number];
/** Teacher defaults (2026-12-14): both sides along the long edge, in color. */
export const DEFAULT_PRINT_OPTIONS = { sides: 'two-sided-long-edge' as PrintSides, color: 'color' as PrintColor, copies: 1 };
export const MAX_PRINT_FILES = 40;
export const MAX_PRINT_COPIES = 20;
export const MAX_RASTER_BYTES = 64 * 1024 * 1024;

// IPP operation and status codes (RFC 8011).
export const IPP_OK = 0x0000;
export const IPP_OK_IGNORED_OR_SUBSTITUTED = 0x0001;
export const IPP_OK_CONFLICTING_ATTRIBUTES = 0x0002;
export const IPP_PRINT_JOB = 0x0002;
export const IPP_GET_JOBS = 0x000a;
export const IPP_GET_PRINTER_ATTRIBUTES = 0x000b;
export const IPP_SERVER_ERROR_BUSY = 0x0507;
export const IPP_SERVER_ERROR_JOB_CANCELED = 0x0508;
export const IPP_JOB_STATES: Readonly<Record<number, string>> = {
  3: 'pending',
  4: 'pending-held',
  5: 'processing',
  6: 'processing-stopped',
  7: 'canceled',
  8: 'aborted',
  9: 'completed',
};
const TERMINAL_JOB_STATES = new Set([7, 8, 9]);

// ---- config -------------------------------------------------------------------------------------------

export interface PrinterAddress {
  printerHost: string;
  printerPort: number;
  printerPath: string;
}
export interface PrintConfig extends PrinterAddress {
  pc: { target: string; identityFile: string; knownHostsFile: string } | null;
}
/** The host's setting: a PC, and a default printer if one is set (a printer may also be found, R12). */
export interface PrintSetting extends Omit<PrintConfig, 'printerHost'> {
  printerHost: string | null;
}

const HOST_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const PATH_RE = /^\/[A-Za-z0-9/_.-]{0,62}$/;
const PC_TARGET_RE = /^[A-Za-z0-9._-]{1,64}@[A-Za-z0-9.-]{1,253}$/;

function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trimStart().startsWith('#')) out[m[1]!] = m[2]!.replace(/^['"]|['"]$/g, '');
  }
  return out;
}

/**
 * Resolves the print endpoint: flags, then `EDU_OPS_PRINT_*` variables, then the root-owned env file `PRINT_ENV_FILE`; the PC
 * from `EDU_OPS_PRINT_PC_*` or else the pc-executor's `EDU_OPS_PDF_PC_*` (and its env file, via edu-ops-pdf resolvePdfEnv).
 */
export function resolvePrintConfig(...args: Parameters<typeof resolvePrintSetting>): PrintConfig {
  return withDefaultPrinter(resolvePrintSetting(...args));
}

export function withDefaultPrinter(setting: PrintSetting): PrintConfig {
  const { printerHost } = setting;
  if (!printerHost) {
    return refuse('invalid_input', 'print_printer_not_configured', ['EDU_OPS_PRINT_PRINTER_HOST', PRINT_ENV_FILE], `Set EDU_OPS_PRINT_PRINTER_HOST in ${PRINT_ENV_FILE} (root-owned, 0644) or pass --printer-host.`);
  }
  return { ...setting, printerHost };
}

export function resolvePrintSetting(
  flags: { printerHost?: string; printerPort?: string; printerPath?: string; pcTarget?: string; pcIdentity?: string; pcKnownHosts?: string },
  envIn: Record<string, string | undefined>,
  options: { envFilePath?: string | null; usePdfEnvFile?: boolean } = {},
): PrintSetting {
  const env: Record<string, string | undefined> = { ...envIn };
  const envFile = options.envFilePath === undefined ? PRINT_ENV_FILE : options.envFilePath;
  if (envFile && existsSync(envFile)) {
    try {
      for (const [k, v] of Object.entries(parseEnvFile(readFileSync(envFile, 'utf8')))) if (!env[k]) env[k] = v;
    } catch {
      // unreadable: flags and variables still apply
    }
  }
  const pdfEnv =
    options.usePdfEnvFile === false
      ? env
      : (resolvePdfEnv({ env: env as NodeJS.ProcessEnv, envFilePath: env.EDU_OPS_PDF_ENV_FILE?.trim() || DEFAULT_PDF_ENV_FILE }).env as Record<string, string | undefined>);
  const host = (flags.printerHost ?? env.EDU_OPS_PRINT_PRINTER_HOST) || null;
  if (host !== null && !HOST_RE.test(host)) refuse('invalid_input', 'print_printer_invalid', ['printer-host'], 'Printer host must be a hostname or IPv4 address.');
  const portRaw = flags.printerPort ?? env.EDU_OPS_PRINT_PRINTER_PORT ?? '631';
  if (!/^[0-9]{1,5}$/.test(portRaw) || Number(portRaw) < 1 || Number(portRaw) > 65535) {
    refuse('invalid_input', 'print_printer_invalid', ['printer-port'], 'Printer port must be 1..65535.');
  }
  const path = flags.printerPath ?? env.EDU_OPS_PRINT_PRINTER_PATH ?? '/ipp/print';
  if (!PATH_RE.test(path)) refuse('invalid_input', 'print_printer_invalid', ['printer-path'], 'Printer path must look like /ipp/print.');
  const target = flags.pcTarget ?? env.EDU_OPS_PRINT_PC_TARGET ?? pdfEnv.EDU_OPS_PDF_PC_TARGET;
  const identity = flags.pcIdentity ?? env.EDU_OPS_PRINT_PC_IDENTITY ?? pdfEnv.EDU_OPS_PDF_PC_IDENTITY;
  const knownHosts = flags.pcKnownHosts ?? env.EDU_OPS_PRINT_PC_KNOWN_HOSTS ?? pdfEnv.EDU_OPS_PDF_PC_KNOWN_HOSTS;
  let pc: PrintConfig['pc'] = null;
  if (target && identity && knownHosts) {
    if (!PC_TARGET_RE.test(target) || !isAbsolute(identity) || !isAbsolute(knownHosts)) {
      refuse('invalid_input', 'print_pc_invalid', ['pc-target'], 'PC target must be user@host and the identity and known_hosts paths absolute.');
    }
    pc = { target, identityFile: identity, knownHostsFile: knownHosts };
  }
  return { printerHost: host, printerPort: Number(portRaw), printerPath: path, pc };
}

export const printerUriOf = (c: PrinterAddress): string => `ipp://${c.printerHost}:${c.printerPort}${c.printerPath}`;

export function printerAddressOf(uri: string): PrinterAddress {
  const m = /^ipp:\/\/([^/:]+):(\d{1,5})(\/.*)$/.exec(uri);
  if (!m || !HOST_RE.test(m[1]!) || !PATH_RE.test(m[3]!)) return refuse('invalid_input', 'print_plan_invalid', ['printer'], 'The plan names no valid printer; plan again.');
  return { printerHost: m[1]!, printerPort: Number(m[2]), printerPath: m[3]! };
}

// ---- IPP encoding ---------------------------------------------------------------------------------------

export type IppValue = string | number;
export interface IppAttr {
  tag: number;
  name: string;
  values: IppValue[];
}
const TAG_OPERATION = 0x01;
const TAG_JOB = 0x02;
const TAG_END = 0x03;
const TAG_PRINTER = 0x04;
const TAG_UNSUPPORTED = 0x05;
export const TAG = { integer: 0x21, boolean: 0x22, enum: 0x23, begCollection: 0x34, endCollection: 0x37, text: 0x41, name: 0x42, keyword: 0x44, uri: 0x45, charset: 0x47, language: 0x48, mime: 0x49, memberAttrName: 0x4a } as const;

const utf8 = (s: string) => new TextEncoder().encode(s);

function encodeAttr(out: number[], attr: IppAttr): void {
  attr.values.forEach((value, idx) => {
    const name = idx === 0 ? utf8(attr.name) : new Uint8Array(0);
    let v: Uint8Array;
    if (attr.tag === TAG.integer || attr.tag === TAG.enum) {
      const n = Number(value) | 0;
      v = new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
    } else if (attr.tag === TAG.boolean) {
      v = new Uint8Array([value ? 1 : 0]);
    } else {
      v = utf8(String(value));
    }
    out.push(attr.tag, name.length >> 8, name.length & 255, ...name, v.length >> 8, v.length & 255, ...v);
  });
}

/** One IPP/2.0 request: operation attributes (charset, language, printer-uri first), then optional job attributes. */
export function encodeIppRequest(operation: number, requestId: number, printerUri: string, operationAttrs: IppAttr[], jobAttrs: IppAttr[] = []): Uint8Array {
  const out: number[] = [2, 0, operation >> 8, operation & 255, (requestId >>> 24) & 255, (requestId >>> 16) & 255, (requestId >>> 8) & 255, requestId & 255];
  out.push(TAG_OPERATION);
  encodeAttr(out, { tag: TAG.charset, name: 'attributes-charset', values: ['utf-8'] });
  encodeAttr(out, { tag: TAG.language, name: 'attributes-natural-language', values: ['en'] });
  encodeAttr(out, { tag: TAG.uri, name: 'printer-uri', values: [printerUri] });
  for (const a of operationAttrs) encodeAttr(out, a);
  if (jobAttrs.length > 0) {
    out.push(TAG_JOB);
    for (const a of jobAttrs) encodeAttr(out, a);
  }
  out.push(TAG_END);
  return new Uint8Array(out);
}

export interface IppGroup {
  tag: number;
  attrs: Record<string, IppValue[]>;
}
export interface IppResponse {
  status: number;
  requestId: number;
  groups: IppGroup[];
}

/** No prototype: an attribute may be named `constructor` by whoever answers. */
const newGroup = (tag: number): IppGroup => ({ tag, attrs: Object.create(null) as IppGroup['attrs'] });

/** True when every length of the answer stays inside it and it ends with the end tag. */
export function ippAnswerIsWhole(buf: Uint8Array): boolean {
  let i = 8;
  while (i < buf.length) {
    const tag = buf[i++]!;
    if (tag === TAG_END) return true;
    if (tag < 0x10) continue;
    for (let part = 0; part < 2; part++) {
      if (i + 2 > buf.length) return false;
      i += 2 + ((buf[i]! << 8) | buf[i + 1]!);
    }
  }
  return false;
}

/** Parses an IPP response into its status, request id and attribute groups (each job of Get-Jobs is its own group). */
export function parseIppResponse(buf: Uint8Array): IppResponse {
  if (buf.length < 9) refuse('parser_drift', 'ipp_response_invalid', ['ipp'], 'IPP response is shorter than its header.');
  const status = (buf[2]! << 8) | buf[3]!;
  const requestId = ((buf[4]! << 24) | (buf[5]! << 16) | (buf[6]! << 8) | buf[7]!) >>> 0;
  const groups: IppGroup[] = [];
  let group: IppGroup | null = null;
  let last = '';
  let i = 8;
  const dec = new TextDecoder();
  while (i < buf.length) {
    const tag = buf[i++]!;
    if (tag === TAG_END) break;
    if (tag < 0x10) {
      group = newGroup(tag);
      groups.push(group);
      continue;
    }
    if (i + 2 > buf.length) break;
    const nl = (buf[i]! << 8) | buf[i + 1]!;
    i += 2;
    const name = dec.decode(buf.subarray(i, i + nl));
    i += nl;
    if (i + 2 > buf.length) break;
    const vl = (buf[i]! << 8) | buf[i + 1]!;
    i += 2;
    const raw = buf.subarray(i, i + vl);
    i += vl;
    // textWithLanguage (0x35) and nameWithLanguage (0x36): 2-byte language length, language, 2-byte text length, text.
    if ((tag === 0x35 || tag === 0x36) && vl >= 4) {
      const ll = (raw[0]! << 8) | raw[1]!;
      const tl = vl >= 4 + ll ? (raw[2 + ll]! << 8) | raw[3 + ll]! : 0;
      if (name) last = name;
      if (!group) {
        group = newGroup(TAG_OPERATION);
        groups.push(group);
      }
      (group.attrs[last] ??= []).push(dec.decode(raw.subarray(4 + ll, 4 + ll + tl)));
      continue;
    }
    const value: IppValue =
      (tag === TAG.integer || tag === TAG.enum) && vl === 4
        ? ((raw[0]! << 24) | (raw[1]! << 16) | (raw[2]! << 8) | raw[3]!) | 0
        : tag === TAG.boolean
          ? raw[0] ?? 0
          : dec.decode(raw);
    if (name) last = name;
    if (!group) {
      group = newGroup(TAG_OPERATION);
      groups.push(group);
    }
    (group.attrs[last] ??= []).push(value);
  }
  return { status, requestId, groups };
}

const firstOf = (r: IppResponse, tag: number, name: string): IppValue | undefined =>
  r.groups.find((g) => g.tag === tag && g.attrs[name] !== undefined)?.attrs[name]?.[0];

function unsupportedAttrsOf(r: IppResponse): string[] {
  const names: string[] = [];
  for (const g of r.groups) {
    if (g.tag !== TAG_UNSUPPORTED) continue;
    for (const name of Object.keys(g.attrs)) {
      if (name && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

function ippErrorTag(status: number, unsupported: readonly string[]): string {
  const hex = `ipp_0x${status.toString(16).padStart(4, '0')}`;
  return unsupported.length > 0 ? `${hex}:${unsupported.join(',')}` : hex;
}

export interface IppJobRow {
  jobId: number;
  state: number;
  stateName: string;
  name: string | null;
  reasons: string[];
  impressionsDone?: number;
  sheetsDone?: number;
  createdAtSec?: number;
  processingAtSec?: number;
}
/** Every job name that print plan gives: `-<n>` one file, `-j<n>` joined files, `-<n>-c<k>of<m>` one copy of a file (R15). */
export const OWN_JOB_NAME_RE = /^edu-ops-[a-f0-9]{12}-(?:j\d+|\d+(?:-c\d+of\d+)?)$/;
const nonNegInt = (v: IppValue | undefined): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined);
const posInt = (v: IppValue | undefined): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined);

const IPP_KEYWORD_RE = /^[A-Za-z0-9][A-Za-z0-9._+/-]{0,63}$/;
const MAX_KEYWORDS = 64;

export function jobsOf(r: IppResponse): IppJobRow[] {
  return r.groups
    .filter((g) => g.tag === TAG_JOB && typeof g.attrs['job-id']?.[0] === 'number')
    .map((g) => {
      const state = Number(g.attrs['job-state']?.[0] ?? 0);
      const impressionsDone = nonNegInt(g.attrs['job-impressions-completed']?.[0]);
      const sheetsDone = nonNegInt(g.attrs['job-media-sheets-completed']?.[0]);
      const createdAtSec = posInt(g.attrs['time-at-creation']?.[0]);
      const processingAtSec = posInt(g.attrs['time-at-processing']?.[0]);
      const reasons = (g.attrs['job-state-reasons'] ?? [])
        .filter((v): v is string => typeof v === 'string' && IPP_KEYWORD_RE.test(v))
        .slice(0, MAX_KEYWORDS);
      return {
        jobId: Number(g.attrs['job-id']![0]),
        state,
        stateName: IPP_JOB_STATES[state] ?? 'unknown',
        name: typeof g.attrs['job-name']?.[0] === 'string' ? (g.attrs['job-name']![0] as string) : null,
        reasons,
        ...(impressionsDone !== undefined ? { impressionsDone } : {}),
        ...(sheetsDone !== undefined ? { sheetsDone } : {}),
        ...(createdAtSec !== undefined ? { createdAtSec } : {}),
        ...(processingAtSec !== undefined ? { processingAtSec } : {}),
      };
    });
}

export interface RedactedJobRow {
  jobId: number;
  state: number;
  stateName: string;
  name: string | null;
  reasons: string[];
  foreign?: true;
  impressionsDone?: number;
  sheetsDone?: number;
  ageSeconds?: number;
}
/** Redacts other senders' job names and adds relative age computed from printer uptime seconds. */
export function redactJobRow(j: IppJobRow, upTimeSeconds?: number | null): RedactedJobRow {
  const own = j.name !== null && OWN_JOB_NAME_RE.test(j.name);
  const ageSeconds =
    typeof upTimeSeconds === 'number' && upTimeSeconds > 0 && typeof j.createdAtSec === 'number' && j.createdAtSec > 0
      ? Math.max(0, upTimeSeconds - j.createdAtSec)
      : undefined;
  return {
    jobId: j.jobId,
    state: j.state,
    stateName: j.stateName,
    name: own ? j.name : null,
    reasons: j.reasons,
    ...(!own ? { foreign: true as const } : {}),
    ...(j.impressionsDone !== undefined ? { impressionsDone: j.impressionsDone } : {}),
    ...(j.sheetsDone !== undefined ? { sheetsDone: j.sheetsDone } : {}),
    ...(ageSeconds !== undefined ? { ageSeconds } : {}),
  };
}

// ---- transport ----------------------------------------------------------------------------------------

/** Sends one IPP request (and, for Print-Job, the document after it) to the printer and answers the raw IPP response. */
export interface IppTransport {
  post(body: Uint8Array, documentPath?: string): Promise<Uint8Array>;
  /** The copied documents left in the PC's home directory (a cleanup that could not run); PC transports only. */
  pcLeftovers?(): Promise<PcLeftover[]>;
}
export interface PcLeftover {
  name: string;
  bytes: number | null;
  lastWriteUtc: string | null;
}
const REMOTE_NAME_RE = /^edu-ops-print-[a-f0-9]{24}\.pdf$/;

export const PRINTER_URL_RE = /^http:\/\/[A-Za-z0-9.-]+:[0-9]{1,5}\/[A-Za-z0-9/_.-]*$/;
export const printerUrlOf = (a: PrinterAddress): string => `http://${a.printerHost}:${a.printerPort}${a.printerPath}`;

export interface SshRunner {
  (cmd: 'ssh' | 'scp', args: readonly string[], timeoutMs: number): { status: number | null; stdout: string; stderr: string };
}
export const defaultSshRunner: SshRunner = (cmd, args, timeoutMs) => {
  const res = spawnSync(cmd, [...args], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
  return { status: res.status, stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
};

/** The PowerShell the PC runs: reads the document the host copied (if any), posts header+document to the printer, answers B64:<response>. */
export function buildIppPowerShell(printerUrl: string, headerB64: string, remoteName: string | null): string {
  if (!PRINTER_URL_RE.test(printerUrl) || !/^[A-Za-z0-9+/=]*$/.test(headerB64)) {
    refuse('invalid_input', 'print_transport_invalid', ['printer-url'], 'Printer URL or header encoding is invalid.');
  }
  if (remoteName !== null && !REMOTE_NAME_RE.test(remoteName)) {
    refuse('invalid_input', 'print_transport_invalid', ['remote-name'], 'Remote document name is invalid.');
  }
  const body =
    remoteName === null
      ? '$b=$h;'
      : `$f=Join-Path $HOME '${remoteName}'; try { $d=[IO.File]::ReadAllBytes($f) } finally { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }; $b=New-Object byte[] ($h.Length+$d.Length); [Array]::Copy($h,0,$b,0,$h.Length); [Array]::Copy($d,0,$b,$h.Length,$d.Length);`;
  const timeoutSec = remoteName === null ? 20 : 120;
  return (
    "$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'; " +
    `$h=[Convert]::FromBase64String('${headerB64}'); ${body} ` +
    `try { $r=Invoke-WebRequest -Uri '${printerUrl}' -Method Post -ContentType 'application/ipp' -Body $b -UseBasicParsing -TimeoutSec ${timeoutSec}; 'B64:'+[Convert]::ToBase64String($r.Content) } catch { 'ERR:'+$_.Exception.GetType().Name }`
  );
}

/** Best-effort removal of one copied document on the PC (after a failed scp, ssh or PowerShell); answers REMOVED or LEFT. */
export function buildPcCleanupPowerShell(remoteName: string): string {
  if (!REMOTE_NAME_RE.test(remoteName)) refuse('invalid_input', 'print_transport_invalid', ['remote-name'], 'Remote document name is invalid.');
  return (
    "$ProgressPreference='SilentlyContinue'; " +
    `$f=Join-Path $HOME '${remoteName}'; Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue; if (Test-Path -LiteralPath $f) { 'LEFT' } else { 'REMOVED' }`
  );
}

/** Lists the copied documents still in the PC's home directory (names only match edu-ops-print-<24 hex>.pdf). */
export const PC_LEFTOVERS_POWERSHELL =
  "$ProgressPreference='SilentlyContinue'; Get-ChildItem -LiteralPath $HOME -Filter 'edu-ops-print-*.pdf' -File -ErrorAction SilentlyContinue | ForEach-Object { 'F:'+$_.Name+'|'+$_.Length+'|'+$_.LastWriteTimeUtc.ToString('o') }; 'END'";

export function parsePcLeftovers(stdout: string): PcLeftover[] {
  const out: PcLeftover[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^F:([^|]+)\|(\d*)\|(.*)$/.exec(line.trim());
    if (!m || !REMOTE_NAME_RE.test(m[1]!)) continue;
    out.push({ name: m[1]!, bytes: m[2] ? Number(m[2]) : null, lastWriteUtc: m[3] || null });
  }
  return out;
}

/**
 * IPP over the teacher PC: the document goes by `scp` (PowerShell stdin over SSH never sees EOF), then one `ssh` runs
 * PowerShell `Invoke-WebRequest` against the printer (exact bytes: IPP header + document) and returns the response in base64.
 */
export function createPcIppTransport(config: PrintConfig, run: SshRunner = defaultSshRunner): IppTransport {
  if (!config.pc) {
    refuse('invalid_input', 'print_pc_not_configured', ['EDU_OPS_PDF_PC_TARGET'], 'The PC target, identity and known_hosts are not configured (pc-executor config).');
  }
  const pc = config.pc;
  const sshOpts = buildSshArgv({ connectTimeoutSec: 5, identityFile: pc.identityFile, knownHostsFile: pc.knownHostsFile });
  const url = printerUrlOf(config);
  return {
    async post(body, documentPath) {
      let remoteName: string | null = null;
      // Every failure path after the copy may have started removes the copied document (best effort, one ssh call);
      // the PowerShell of a run that reached ReadAllBytes removes it itself. What stays is listed by print status --printer.
      const cleanup = (): string => {
        if (!remoteName) return 'none';
        try {
          const r = run('ssh', [...sshOpts, '-T', pc.target, powershellEncodedCommand(buildPcCleanupPowerShell(remoteName))], 60_000);
          return /REMOVED/.test(r.stdout) ? 'removed' : 'left';
        } catch {
          return 'left';
        }
      };
      if (documentPath) {
        remoteName = `edu-ops-print-${randomBytes(12).toString('hex')}.pdf`;
        let copy: ReturnType<SshRunner>;
        try {
          copy = run('scp', [...sshOpts, '-q', documentPath, `${pc.target}:${remoteName}`], 300_000);
        } catch {
          refuse('system_error', 'print_pc_unreachable', ['scp', `pc_cleanup:${cleanup()}`], 'Copying the document to the PC failed (scp).');
        }
        // A partial scp can leave part of the file behind.
        if (copy.status !== 0) refuse('system_error', 'print_pc_unreachable', ['scp', `pc_cleanup:${cleanup()}`], 'Copying the document to the PC failed (scp).');
      }
      const script = buildIppPowerShell(url, Buffer.from(body).toString('base64'), remoteName);
      let res: ReturnType<SshRunner>;
      try {
        res = run('ssh', [...sshOpts, '-T', pc.target, powershellEncodedCommand(script)], 300_000);
      } catch (error) {
        cleanup();
        throw error;
      }
      const m = /B64:([A-Za-z0-9+/=]+)/.exec(res.stdout);
      if (!m) {
        const err = /ERR:([A-Za-z0-9_.]+)/.exec(res.stdout)?.[1];
        const cleaned = cleanup();
        refuse('system_error', res.status === 255 ? 'print_pc_unreachable' : 'printer_unreachable', ['ipp', err ?? 'no_answer', `pc_cleanup:${cleaned}`], 'The printer gave no IPP answer through the PC.');
      }
      return new Uint8Array(Buffer.from(m[1]!, 'base64'));
    },
    async pcLeftovers() {
      const r = run('ssh', [...sshOpts, '-T', pc.target, powershellEncodedCommand(PC_LEFTOVERS_POWERSHELL)], 60_000);
      if (r.status !== 0 || !/END/.test(r.stdout)) refuse('system_error', 'print_pc_unreachable', ['ssh', 'pc_leftovers'], 'The PC did not answer the leftover listing.');
      return parsePcLeftovers(r.stdout);
    },
  };
}

// ---- IPP operations -------------------------------------------------------------------------------------

let requestCounter = 1;
const nextRequestId = () => (requestCounter = (requestCounter % 0x7ffffff0) + 1);

export interface PrinterInk {
  name: string;
  /** Percent, or null when the printer does not say. */
  percent: number | null;
}
export interface PrinterAttributes {
  /** Neutral and the same at every address: a hash of what the printer calls itself. Null: it says nothing about itself. */
  id: string | null;
  /** What `id` was made of: only a UUID tells two printers of one model apart. */
  idFrom: 'uuid' | 'names' | null;
  name: string | null;
  state: string | null;
  reasons: string[];
  makeModel: string | null;
  formats: string[];
  sides: string[];
  urf: string[];
  sheetCollate: string[];
  color: boolean | null;
  accepting: boolean | null;
  queuedJobs?: number | null;
  upTimeSeconds?: number | null;
  ink: PrinterInk[];
}

const PRINTER_ATTRIBUTE_NAMES = [
  'printer-state', 'printer-state-reasons', 'printer-make-and-model', 'document-format-supported', 'sides-supported', 'urf-supported', 'sheet-collate-supported',
  'printer-uuid', 'printer-dns-sd-name', 'printer-info', 'printer-name', 'color-supported', 'printer-is-accepting-jobs',
  'queued-job-count', 'printer-up-time', 'marker-names', 'marker-levels',
];
export const printerAttributesRequest = (uri: string): Uint8Array =>
  encodeIppRequest(IPP_GET_PRINTER_ATTRIBUTES, nextRequestId(), uri, [{ tag: TAG.keyword, name: 'requested-attributes', values: PRINTER_ATTRIBUTE_NAMES }]);

/**
 * A text of a printer as one plain line of at most 80 characters: without control, direction or invisible characters, and with
 * `_` for what a shell would act on, because a name shown here is pasted back as `--printer <name>`.
 */
export function plainText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const line = value.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}\uFFFD]/gu, ' ').replace(/[`$\\"'!;|&<>()*]/g, '_').replace(/\s+/g, ' ').trim();
  return [...line].slice(0, 80).join('').trim() || null;
}

/** The keywords of one attribute; what is no keyword is dropped, and when nothing remains of what was said the answer is broken. */
function keywordsOf(values: IppValue[] | undefined): string[] {
  const all = values ?? [];
  const good = all.filter((v): v is string => typeof v === 'string' && IPP_KEYWORD_RE.test(v)).slice(0, MAX_KEYWORDS);
  if (all.length > 0 && good.length === 0) refuse('parser_drift', 'ipp_response_invalid', ['Get-Printer-Attributes'], 'The printer described itself in words that are none.');
  return good;
}

const boolOf = (v: IppValue | undefined): boolean | null => (typeof v === 'number' ? v !== 0 : null);

/** Reads the answer to Get-Printer-Attributes; every text in it is untrusted. */
export function printerAttributesOf(answer: Uint8Array): PrinterAttributes {
  const res = parseIppResponse(answer);
  if (res.status > 0x00ff) refuse('system_error', 'printer_refused', ['Get-Printer-Attributes', `0x${res.status.toString(16).padStart(4, '0')}`], 'The printer refused Get-Printer-Attributes.');
  const g = res.groups.find((x) => x.tag === TAG_PRINTER)?.attrs ?? {};
  const text = (name: string) => plainText(g[name]?.[0]);
  const stateNo = Number(g['printer-state']?.[0] ?? 0);
  const makeModel = text('printer-make-and-model');
  const uuid = /^urn:uuid:([0-9a-f-]{36})$/i.exec(String(g['printer-uuid']?.[0] ?? ''))?.[1]?.toLowerCase();
  const names = [makeModel, text('printer-dns-sd-name'), text('printer-name')];
  // The hash, not the UUID: a UUID often holds the network card's address.
  const basis = uuid ? `uuid:${uuid}` : names.some(Boolean) ? stableJson(names) : null;
  const levels = g['marker-levels'] ?? [];
  return {
    id: basis === null ? null : `p-${sha256Hex(basis).slice(0, 8)}`,
    idFrom: uuid ? 'uuid' : basis === null ? null : 'names',
    name: text('printer-dns-sd-name') ?? text('printer-info') ?? text('printer-name') ?? makeModel,
    state: ({ 3: 'idle', 4: 'processing', 5: 'stopped' } as Record<number, string>)[stateNo] ?? null,
    reasons: keywordsOf(g['printer-state-reasons']),
    makeModel,
    formats: keywordsOf(g['document-format-supported']),
    sides: keywordsOf(g['sides-supported']),
    urf: keywordsOf(g['urf-supported']),
    // Only --collate needs it: a printer that answers it with something else stays usable for every other print.
    sheetCollate: (g['sheet-collate-supported'] ?? []).filter((v): v is string => v === 'collated' || v === 'uncollated'),
    color: boolOf(g['color-supported']?.[0]),
    accepting: boolOf(g['printer-is-accepting-jobs']?.[0]),
    ...(nonNegInt(g['queued-job-count']?.[0]) !== undefined ? { queuedJobs: nonNegInt(g['queued-job-count']?.[0])! } : {}),
    ...(posInt(g['printer-up-time']?.[0]) !== undefined ? { upTimeSeconds: posInt(g['printer-up-time']?.[0])! } : {}),
    ink: (g['marker-names'] ?? []).slice(0, 16).map((n, i) => {
      const level = levels[i];
      return { name: plainText(n) ?? '?', percent: typeof level === 'number' && level >= 0 && level <= 100 ? level : null };
    }),
  };
}

export async function getPrinterAttributes(t: IppTransport, uri: string): Promise<PrinterAttributes> {
  return printerAttributesOf(await t.post(printerAttributesRequest(uri)));
}

/** What a plan holds of its printer (its sha covers it) and apply reads again: who it is and what it can do, not its state or ink. */
export type PrinterShown = Pick<PrinterAttributes, 'id' | 'idFrom' | 'makeModel' | 'formats' | 'sides' | 'urf' | 'color'>;
export const shownOf = (a: PrinterAttributes): PrinterShown => ({
  id: a.id,
  idFrom: a.idFrom,
  makeModel: a.makeModel,
  formats: [...a.formats].sort(),
  sides: [...a.sides].sort(),
  urf: [...a.urf].sort(),
  color: a.color,
});

/**
 * The format this printer is sent (R11), from what it said at plan time: PDF when it takes PDF or names no format, else Apple
 * raster when it takes that and its back side is known. Null: neither, so nothing may be sent.
 */
export function documentFormatFor(state: unknown, sides: PrintSides): { format: PrintDocumentFormat; turnBack: boolean } | null {
  const s = (state ?? {}) as Partial<PrinterAttributes>;
  const formats = Array.isArray(s.formats) ? s.formats : [];
  if (formats.length === 0 || formats.includes(PDF_FORMAT)) return { format: PDF_FORMAT, turnBack: false };
  const turnBack = urfTurnsBack(Array.isArray(s.urf) ? s.urf : [], sides);
  return formats.includes(URF_FORMAT) && turnBack !== null ? { format: URF_FORMAT, turnBack } : null;
}

const FORMAT_UNSUPPORTED = 'This printer takes neither PDF nor Apple raster with these sides; choose another printer or --sides one-sided.';

/** The file to send for one approved print copy; an Apple raster is derived from it anew, beside it, and removed by `done`. */
function documentToSend(rasterPath: string, state: unknown, options: Pick<PrintJobOptions, 'sides' | 'color'>, run?: CommandRunner): { path: string; format: PrintDocumentFormat; done: () => void } {
  const choice = documentFormatFor(state, options.sides);
  if (!choice) return refuse('invalid_input', 'print_format_unsupported', ['document-format-supported'], FORMAT_UNSUPPORTED);
  if (choice.format === PDF_FORMAT) return { path: rasterPath, format: PDF_FORMAT, done: () => {} };
  const path = `${rasterPath}.urf`;
  rmSync(path, { force: true });
  writeFileExclusive(path, pdfToUrf(rasterPath, { sides: options.sides, gray: options.color === 'monochrome', turnBack: choice.turnBack, tmpRoot: dirname(rasterPath), run }));
  return { path, format: URF_FORMAT, done: () => rmSync(path, { force: true }) };
}

const GET_JOBS_ATTRIBUTE_NAMES = [
  'job-id', 'job-state', 'job-name', 'job-state-reasons',
  'job-impressions-completed', 'job-media-sheets-completed', 'time-at-creation', 'time-at-processing',
];
export const getJobsRequest = (uri: string, which: 'completed' | 'not-completed'): Uint8Array =>
  encodeIppRequest(IPP_GET_JOBS, nextRequestId(), uri, [
    { tag: TAG.name, name: 'requesting-user-name', values: ['edu-ops'] },
    { tag: TAG.keyword, name: 'which-jobs', values: [which] },
    { tag: TAG.keyword, name: 'requested-attributes', values: GET_JOBS_ATTRIBUTE_NAMES },
  ]);

export async function getJobs(t: IppTransport, uri: string, which: 'completed' | 'not-completed'): Promise<IppJobRow[]> {
  const res = parseIppResponse(await t.post(getJobsRequest(uri, which)));
  if (res.status > 0x00ff) refuse('system_error', 'printer_refused', ['Get-Jobs', `0x${res.status.toString(16).padStart(4, '0')}`], 'The printer refused Get-Jobs.');
  return jobsOf(res);
}

export function printJobRequest(
  uri: string,
  jobName: string,
  options: { sides: PrintSides; color: PrintColor; copies: number; tray?: string; paper?: string; collate?: boolean },
  documentFormat: PrintDocumentFormat = PDF_FORMAT,
): Uint8Array {
  const jobAttrs: IppAttr[] = [
    { tag: TAG.keyword, name: 'sides', values: [options.sides] },
    { tag: TAG.keyword, name: 'print-color-mode', values: [options.color] },
    { tag: TAG.integer, name: 'copies', values: [options.copies] },
  ];
  if (options.collate) {
    jobAttrs.push({ tag: TAG.keyword, name: 'sheet-collate', values: ['collated'] });
  }
  // PWG 5100.7-2023: never supply both `media` and `media-col` in the same request.
  // When a tray is requested, put `media-source` (and `media-size-name` if paper is set) inside `media-col`;
  // send `media` only when no tray is set.
  if (options.tray) {
    jobAttrs.push(
      { tag: TAG.begCollection, name: 'media-col', values: [''] },
      { tag: TAG.memberAttrName, name: '', values: ['media-source'] },
      { tag: TAG.keyword, name: '', values: [options.tray] },
      ...(options.paper
        ? [
            { tag: TAG.memberAttrName, name: '', values: ['media-size-name'] },
            { tag: TAG.keyword, name: '', values: [options.paper] },
          ]
        : []),
      { tag: TAG.endCollection, name: '', values: [''] },
    );
  } else if (options.paper) {
    jobAttrs.push({ tag: TAG.keyword, name: 'media', values: [options.paper] });
  }
  return encodeIppRequest(
    IPP_PRINT_JOB,
    nextRequestId(),
    uri,
    [
      { tag: TAG.name, name: 'requesting-user-name', values: ['edu-ops'] },
      { tag: TAG.name, name: 'job-name', values: [jobName] },
      // RFC 8011 (Print-Job): require exact fidelity so unsupported tray/paper/sides/copies refuse before printing.
      { tag: TAG.boolean, name: 'ipp-attribute-fidelity', values: [1] },
      { tag: TAG.mime, name: 'document-format', values: [documentFormat] },
    ],
    jobAttrs,
  );
}

// ---- plan ---------------------------------------------------------------------------------------------

export interface PrintPlanFile {
  index: number;
  file: string;
  bytes: number;
  sha256: string;
  pages: number;
  sheets: number;
  rasterPath: string;
  rasterSha256: string;
  rasterBytes: number;
  rasterPages: number;
  jobName: string;
  jobOptions?: Partial<PrintJobOptions>;
}
/** `uri` alone: a plan made without an answer of the printer (an older one, or a host without a PC). */
export interface PlanPrinter {
  uri: string;
  name?: string | null;
  /** `setting`: nobody chose, so apply also refuses when the setting has changed since. */
  from?: 'setting' | 'choice';
  shown?: PrinterShown;
}
export interface EarlierPrint {
  /** The name of that print as it stood when the teacher counted (`printNameOf`). */
  print: string;
  sheetsCameOut: number;
}
/** A job of another batch that was sent with one of these papers. */
export interface SentPrint {
  print: string;
  papers: string[];
  outcome: 'completed' | 'unknown';
}
export interface PrintPlan {
  schema: typeof PRINT_PLAN_SCHEMA;
  planSha256: string;
  createdAt: string;
  /** Per-plan random nonce: a new plan of identical files is a new batch (new sha, new job names). */
  nonce: string;
  expiresAt: string;
  printer: PlanPrinter;
  /** What the teacher said of earlier unclear prints of these papers on another printer (R14). */
  earlier?: EarlierPrint[];
  /** What the teacher could know when they approved: every print of these papers until then. A later one stops the send (R14). */
  sentBefore?: SentPrint[];
  options: { sides: PrintSides; color: PrintColor; copies: number; rasterDpi: number; tray?: string; paper?: string; collate?: boolean; separateCopies?: boolean };
  files: PrintPlanFile[];
  jobs?: PrintPlanJob[];
  totals: { files: number; pages: number; sheets: number };
  printerState?: unknown;
}

const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The approval hash of a print batch: created time, nonce, printer, options, single files in order, and joined jobs. */
export function printPlanSha256(plan: Pick<PrintPlan, 'createdAt' | 'nonce' | 'printer' | 'options' | 'files' | 'jobs' | 'earlier' | 'sentBefore'>): string {
  return sha256Hex(
    stableJson({
      schema: PRINT_PLAN_SCHEMA,
      ...(plan.jobs ? { jobs: planJobsForHash(plan.jobs) } : {}),
      ...(plan.files.some((f) => f.jobOptions) ? { fileOptions: plan.files.map((f) => f.jobOptions ?? null) } : {}),
      createdAt: plan.createdAt,
      nonce: plan.nonce,
      printer: plan.printer,
      ...(plan.earlier ? { earlier: plan.earlier } : {}),
      ...(plan.sentBefore ? { sentBefore: plan.sentBefore } : {}),
      options: plan.options,
      files: plan.files.map((f) => ({ sha256: f.sha256, pages: f.pages, rasterSha256: f.rasterSha256, rasterPages: f.rasterPages, jobName: f.jobName })),
    }),
  );
}

export interface PrintStoreLayout {
  dir: string;
  sqlitePath: string;
  spoolDir: string;
  lockPath: string;
}
export function printStoreLayout(storeDir: string): PrintStoreLayout {
  const dir = join(storeDir, 'edu-ops-print');
  return { dir, sqlitePath: join(dir, 'print-queue.sqlite'), spoolDir: join(dir, 'spool'), lockPath: join(dir, 'print-queue.lock') };
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.isSymbolicLink() || (st.mode & 0o077) !== 0 || st.uid !== process.getuid?.()) {
    refuse('permission_block', 'print_store_unqualified', [dir], 'The print store directory must be a private (0700) directory of this user.');
  }
}

function writeFileExclusive(path: string, data: Uint8Array | string, mode = 0o600): void {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
  try {
    const body = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    let off = 0;
    while (off < body.length) off += writeSync(fd, body, off, body.length - off);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export interface PrintDeps {
  transport?: IppTransport;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  run?: CommandRunner;
  /** The ssh and scp of the PC (tests: a false PC). */
  ssh?: SshRunner;
  /** Which printer the plan is for, asked once the files are known to be good (printers.ts choosePrinter). */
  choosePrinter?: () => Promise<ChosenPrinter>;
  /** Tests: skip the printer-state read in plan. */
  skipPrinterState?: boolean;
  /** Tests: the per-plan nonce (default 8 random bytes, hex). */
  nonce?: () => string;
}

export interface ChosenPrinter {
  address: PrinterAddress;
  name: string | null;
  from: 'setting' | 'choice';
  attributes: PrinterAttributes;
}

export interface PrintPlanInput {
  files: string[];
  sides?: string;
  color?: string;
  copies?: number;
  planOut?: string;
  storeDir: string;
  /** The default printer; not needed with `deps.choosePrinter`. */
  config?: PrintConfig;
  /** `<batch>-<job>-<state>=<sheets>`: what the teacher counted of an earlier unclear print (R14). */
  cameOut?: readonly string[];
  /** Shows the printer's address in the answer. */
  verbose?: boolean;
  tray?: string;
  paper?: string;
  collate?: boolean;
  separateCopies?: boolean;
  fileOptions?: Array<PrintFileOptionInput | undefined>;
}

/** Refuses what the printer said it cannot do, before the teacher approves it; what it did not say is left to the printer (R8). */
function refuseUnfit(state: unknown, options: Pick<PrintJobOptions, 'sides' | 'color' | 'collate'>): void {
  if (!documentFormatFor(state, options.sides)) refuse('invalid_input', 'print_format_unsupported', ['document-format-supported'], FORMAT_UNSUPPORTED);
  const stateObj = (state ?? {}) as Partial<PrinterAttributes> & { unavailable?: unknown };
  const { sides, color, sheetCollate } = stateObj;
  if (sides?.length && !sides.includes(options.sides)) {
    refuse('invalid_input', 'print_sides_unsupported', ['--sides', ...sides], 'This printer cannot print these sides; choose --sides one-sided or another printer.');
  }
  if (color === false && options.color === 'color') {
    refuse('invalid_input', 'print_color_unsupported', ['--color'], 'This printer has no color; choose --color monochrome or another printer.');
  }
  if (options.collate && state !== undefined && stateObj.unavailable === undefined && !sheetCollate?.includes('collated')) {
    refuse(
      'invalid_input',
      'print_collate_unsupported',
      ['--collate', ...(Array.isArray(sheetCollate) ? sheetCollate : [])],
      'This printer does not report sheet-collate-supported=collated; use --separate-copies instead (sends copies=1 per job).',
    );
  }
}

/**
 * Never by the address: another printer may have it since, on another network or by a new lease. Nor by an id made of names
 * alone: two printers of one model share it.
 */
const samePrinter = (a: PlanPrinter, b: PlanPrinter): boolean => !!a.shown?.id && a.shown.id === b.shown?.id && a.shown.idFrom === 'uuid' && b.shown.idFrom === 'uuid';

/** Names a job as it stands: sent again, or seen again by its printer (including completed_short), it has another name, so what was said of it before no longer fits. */
const printNameOf = (row: PrintJobRow): string =>
  `${row.batch_sha.slice(0, 12)}-${row.seq}-${sha256Hex(`${row.state === 'submitting' ? 'uncertain' : row.state}:${row.attempts}${row.last_error?.startsWith('completed_short:') ? `:${row.last_error}` : ''}`).slice(0, 4)}`;

interface OtherPrint extends SentPrint {
  sheets: number;
  samePrinter: boolean;
}
type Papers = ReadonlyArray<Pick<PrintPlanFile, 'sha256' | 'rasterSha256'>>;

/** The jobs of other batches that were sent, or may have been, with one of these papers. */
function sentByOthers(store: PrintQueueStore, printer: PlanPrinter, papers: Papers, ownBatch: string | null): OtherPrint[] {
  // Also by the raster: the same paper made again has another PDF hash and the same pages.
  const hashes = new Set(papers.flatMap((f) => [f.sha256, f.rasterSha256]));
  return store.sentBatches().flatMap((sha) => {
    const other = sha === ownBatch ? null : store.batchPlan(sha);
    if (!other) return [];
    const rows = store.jobs(sha);
    return rows.flatMap((row) => {
      const planned = other.jobs?.find((pj) => pj.index === row.seq);
      const fileIndices = planned ? planned.fileIndices : [row.seq];
      const files = other.files.filter((f) => fileIndices.includes(f.index));
      const outcome = classifyJobPaperOutcome(row.state, row.last_status, row.last_error, row.ipp_job_id).state;
      if (outcome === 'not_sent' || !files.some((f) => hashes.has(f.sha256) || hashes.has(f.rasterSha256))) return [];
      const sheets = planned && planned.fileIndices.length === 1 ? planned.sheets : files.reduce((n, f) => n + f.sheets, 0);
      return [{ print: printNameOf(row), papers: files.map((f) => basename(f.file)), outcome, sheets, samePrinter: samePrinter(other.printer, printer) }];
    });
  });
}

/** Why papers may not be sent. */
interface Blocked {
  reasonCode: 'print_earlier_unclear' | 'print_paper_sent_since';
  checked: string[];
  nextAction: string;
}

/** R14: an unclear print goes to no other printer before the teacher has said how many of its sheets came out. */
function unclearWithoutCount(others: readonly OtherPrint[], said: readonly EarlierPrint[]): Blocked | null {
  const missing = others.filter((o) => o.outcome === 'unknown' && !o.samePrinter && !said.some((e) => e.print === o.print));
  if (missing.length === 0) return null;
  return {
    reasonCode: 'print_earlier_unclear',
    checked: missing.map((o) => `${o.print}: ${o.papers.join(', ')} (${o.sheets} sheets)`),
    nextAction: `Nobody knows what came out of an earlier print of these papers on another printer, or on one that is not known to be this one. Ask the teacher how many sheets came out (a count from before that print last changed is out of date), leave out what is complete, and plan again with: ${missing.map((o) => `--came-out ${o.print}=<sheets>`).join(' ')}`,
  };
}

/**
 * Whether these papers of a plan may be sent now, by what other batches sent of them: nothing may be unclear elsewhere without a
 * count, and nothing may have been sent, or have got another outcome, since the plan was made, because the teacher approved it
 * without knowing that. A plan that does not say what it knew (an older one) knew of nothing.
 */
function blockedBy(store: PrintQueueStore, plan: PrintPlan, papers: Papers): Blocked | null {
  const others = sentByOthers(store, plan.printer, papers, plan.planSha256);
  const unclear = unclearWithoutCount(others, plan.earlier ?? []);
  if (unclear) return unclear;
  const since = others.filter((o) => !plan.sentBefore?.some((b) => b.print === o.print));
  if (since.length === 0) return null;
  return {
    reasonCode: 'print_paper_sent_since',
    checked: since.map((o) => `${o.print}: ${o.papers.join(', ')} (${o.outcome})`),
    nextAction: 'Another batch sent these papers, or its outcome changed, and this plan does not know of it. They were not sent again. Look at what came out and make a new plan only for papers that are still missing.',
  };
}

const refuseBlocked = (b: Blocked | null): void => {
  if (b) refuse('invalid_input', b.reasonCode, b.checked, b.nextAction);
};

/** What a new plan keeps of earlier prints of its papers; refuses while one is unclear elsewhere and not counted. */
function earlierPrints(store: PrintQueueStore, plan: Pick<PrintPlan, 'printer' | 'files'>, said: readonly EarlierPrint[]): { earlier: EarlierPrint[]; sentBefore: SentPrint[] } {
  const others = sentByOthers(store, plan.printer, plan.files, null);
  refuseBlocked(unclearWithoutCount(others, said));
  const earlier = said.map((e) => {
    const of = others.find((o) => o.print === e.print && o.outcome === 'unknown' && !o.samePrinter);
    if (!of) return refuse('invalid_input', 'print_came_out_invalid', ['--came-out'], NO_SUCH_PRINT);
    if (e.sheetsCameOut > of.sheets) refuse('invalid_input', 'print_came_out_invalid', ['--came-out'], `That print has only ${of.sheets} sheets.`);
    return e;
  });
  return { earlier, sentBefore: others.map(({ print, papers, outcome }) => ({ print, papers, outcome })) };
}

const NO_SUCH_PRINT = 'No unclear print of these papers on another printer has that name now.';

function parseCameOut(raw: readonly string[]): EarlierPrint[] {
  const said = raw.map((text) => {
    const m = /^([a-f0-9]{12}-\d{1,3}-[a-f0-9]{4})=(\d{1,4})$/.exec(text);
    if (!m) return refuse('invalid_input', 'print_came_out_invalid', ['--came-out'], 'Pass --came-out <batch>-<job>-<state>=<sheets> as the refusal print_earlier_unclear names it.');
    return { print: m[1]!, sheetsCameOut: Number(m[2]) };
  });
  if (new Set(said.map((e) => e.print)).size < said.length) refuse('invalid_input', 'print_came_out_invalid', ['--came-out'], 'One print is counted twice.');
  return said;
}

/** Reads the queue only if there is one: planning creates no store. */
function withQueue<T>(sqlitePath: string, none: T, use: (store: PrintQueueStore) => T): T {
  if (!existsSync(sqlitePath)) return none;
  const store = new PrintQueueStore(sqlitePath);
  try {
    return use(store);
  } finally {
    store.close();
  }
}

export async function runPrintPlan(input: PrintPlanInput, deps: PrintDeps = {}): Promise<Record<string, unknown>> {
  if (input.files.length === 0) refuse('invalid_input', 'print_file_required', ['--file'], 'Pass --file <pdf> at least once.');
  if (input.files.length > MAX_PRINT_FILES) refuse('invalid_input', 'print_too_many_files', ['--file'], `At most ${MAX_PRINT_FILES} files per batch.`);
  const sides = (input.sides ?? DEFAULT_PRINT_OPTIONS.sides) as PrintSides;
  if (!(PRINT_SIDES as readonly string[]).includes(sides)) refuse('invalid_input', 'print_sides_invalid', ['--sides'], `Use --sides ${PRINT_SIDES.join('|')}.`);
  const color = (input.color ?? DEFAULT_PRINT_OPTIONS.color) as PrintColor;
  if (!(PRINT_COLORS as readonly string[]).includes(color)) refuse('invalid_input', 'print_color_invalid', ['--color'], 'Use --color color|monochrome.');
  const copies = input.copies ?? DEFAULT_PRINT_OPTIONS.copies;
  if (!Number.isInteger(copies) || copies < 1 || copies > MAX_PRINT_COPIES) refuse('invalid_input', 'print_copies_invalid', ['--copies'], `Copies 1..${MAX_PRINT_COPIES}.`);
  const collate = input.collate === true;
  const separateCopies = input.separateCopies === true;
  if (collate && separateCopies) {
    refuse(
      'invalid_input',
      'print_collate_conflict',
      ['--collate', '--separate-copies'],
      'Choose either --collate or --separate-copies, not both (--separate-copies sends copies=1 per job so sheet-collate is redundant).',
    );
  }
  const now = deps.now ?? Date.now;
  const layout = printStoreLayout(input.storeDir);
  ensurePrivateDir(layout.dir);
  ensurePrivateDir(layout.spoolDir);
  const tray = validatePrintTray(input.tray);
  const paper = validatePrintPaper(input.paper);
  const normalizedFileOptions = normalizeFileOptions(input.fileOptions, input.files.length);
  const cameOut = parseCameOut(input.cameOut ?? []);

  const seen = new Set<string>();
  const staged = join(layout.spoolDir, `.staging-${randomBytes(8).toString('hex')}`);
  let spooled: string | null = null;
  ensurePrivateDir(staged);
  const files: PrintPlanFile[] = [];
  try {
    const checked = input.files.map((raw) => {
      const file = resolve(raw);
      let st;
      try {
        st = lstatSync(file);
      } catch {
        refuse('invalid_input', 'print_file_unreadable', [file], 'The file does not exist.');
      }
      if (!st.isFile() || st.size < 5) refuse('invalid_input', 'print_file_unreadable', [file], 'Pass regular PDF files.');
      const bytes = new Uint8Array(readFileSync(file));
      if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') refuse('invalid_input', 'print_file_not_pdf', [file], 'The file is not a PDF.');
      const sha256 = sha256Hex(bytes);
      if (seen.has(sha256)) refuse('invalid_input', 'print_duplicate_file', [file], 'The same PDF is listed twice; use --copies instead.');
      seen.add(sha256);
      return { file, bytes: bytes.length, sha256 };
    });
    // Before the rasters, which take long, and after the files: a printer is asked only for papers that can be printed.
    const chosen = await deps.choosePrinter?.();
    let printerState: unknown = chosen?.attributes;
    for (const [index, { file, bytes, sha256 }] of checked.entries()) {
      const raster = rasterizePdf(file, { dpi: RASTER_DPI, gray: color === 'monochrome', tmpRoot: staged, run: deps.run });
      if (raster.pdf.length > MAX_RASTER_BYTES) refuse('invalid_input', 'print_raster_too_large', [file], 'The rasterized PDF exceeds 64 MiB; split the file.');
      const rasterSha256 = sha256Hex(raster.pdf);
      writeFileExclusive(join(staged, `${index + 1}.pdf`), raster.pdf);
      files.push({
        index: index + 1,
        file,
        bytes,
        sha256,
        pages: raster.pages,
        sheets: Math.ceil(raster.pages / (sides === 'one-sided' ? 1 : 2)) * copies,
        rasterPath: '',
        rasterSha256,
        rasterBytes: raster.pdf.length,
        rasterPages: raster.pages,
        jobName: '',
      });
    }
    const address = chosen?.address ?? input.config;
    if (!address) return refuse('invalid_input', 'print_printer_not_configured', ['--printer'], 'No printer is set and none was chosen; see edu-ops print printers.');
    const printer: PlanPrinter = { uri: printerUriOf(address) };
    if (!chosen && !deps.skipPrinterState && deps.transport) {
      try {
        printerState = await getPrinterAttributes(deps.transport, printer.uri);
      } catch (error) {
        printerState = { unavailable: (error as { reasonCode?: string }).reasonCode ?? 'printer_unreachable' };
      }
    }
    if (chosen) Object.assign(printer, { name: chosen.name, from: chosen.from, shown: shownOf(chosen.attributes) } satisfies Partial<PlanPrinter>);
    const options = {
      sides,
      color,
      copies,
      rasterDpi: RASTER_DPI,
      ...(tray !== undefined ? { tray } : {}),
      ...(paper !== undefined ? { paper } : {}),
      ...(collate ? { collate: true } : {}),
      ...(separateCopies ? { separateCopies: true } : {}),
    };
    if (normalizedFileOptions) {
      for (let i = 0; i < files.length; i++) {
        const f = files[i]!;
        const fOpt = normalizedFileOptions[i];
        if (!fOpt) continue;
        f.jobOptions = fOpt;
        const eff = effectiveFileOptions(options, f);
        if (eff.color !== color) {
          const reraster = rasterizePdf(f.file, { dpi: RASTER_DPI, gray: eff.color === 'monochrome', tmpRoot: staged, run: deps.run });
          if (reraster.pdf.length > MAX_RASTER_BYTES) refuse('invalid_input', 'print_raster_too_large', [f.file], 'The rasterized PDF exceeds 64 MiB; split the file.');
          unlinkSync(join(staged, `${f.index}.pdf`));
          writeFileExclusive(join(staged, `${f.index}.pdf`), reraster.pdf);
          f.rasterSha256 = sha256Hex(reraster.pdf);
          f.rasterBytes = reraster.pdf.length;
          f.rasterPages = reraster.pages;
        }
        f.sheets = Math.ceil(f.rasterPages / (eff.sides === 'one-sided' ? 1 : 2)) * eff.copies;
      }
    }
    // Only now: a color of its own changes the raster of a file, and apply compares the final ones.
    const { earlier, sentBefore } = withQueue(layout.sqlitePath, { earlier: [], sentBefore: [] }, (store) => earlierPrints(store, { printer, files }, cameOut));
    if (earlier.length < cameOut.length) refuse('invalid_input', 'print_came_out_invalid', ['--came-out'], NO_SUCH_PRINT);
    // Job names carry a hash of this plan (content, created time and nonce) so a resumed batch finds its own jobs on the
    // printer, and a later plan of the same files is a new batch with new names (printable again after a completed batch).
    const createdAt = new Date(now()).toISOString();
    const nonce = deps.nonce?.() ?? randomBytes(8).toString('hex');
    if (!/^[a-f0-9]{8,64}$/.test(nonce)) refuse('invalid_input', 'print_plan_invalid', ['nonce'], 'The plan nonce must be hex.');
    const contentSha = sha256Hex(stableJson({ createdAt, nonce, printer, options, files: files.map((f) => [f.sha256, f.rasterSha256]) }));
    for (const f of files) f.jobName = `edu-ops-${contentSha.slice(0, 12)}-${f.index}`;
    const jobs = buildPrintPlanJobs({ files, defaults: options, stagedDir: staged, contentSha, maxBytes: MAX_RASTER_BYTES, ...(separateCopies ? { separateCopies: true } : {}), run: deps.run });
    if (printerState !== undefined) for (const j of jobs) refuseUnfit(printerState, j.options);
    const partial = { createdAt, nonce, printer, options, files, jobs, ...(earlier.length > 0 ? { earlier } : {}), sentBefore };
    const planSha256 = printPlanSha256(partial);
    const finalDir = join(layout.spoolDir, planSha256);
    if (!existsSync(finalDir)) {
      renameSync(staged, finalDir);
      spooled = finalDir;
    } else {
      rmSync(staged, { recursive: true, force: true });
    }
    for (const f of files) f.rasterPath = join(finalDir, `${f.index}.pdf`);
    finalizePrintPlanJobPaths(jobs, finalDir);
    const plan: PrintPlan = {
      schema: PRINT_PLAN_SCHEMA,
      planSha256,
      createdAt,
      nonce,
      expiresAt: new Date(now() + PRINT_PLAN_TTL_MS).toISOString(),
      printer,
      ...(earlier.length > 0 ? { earlier } : {}),
      sentBefore,
      options,
      files,
      totals: { files: files.length, pages: files.reduce((s, f) => s + f.pages, 0) * copies, sheets: files.reduce((s, f) => s + f.sheets, 0) },
    };
    if (printerState !== undefined) plan.printerState = printerState;
    plan.jobs = jobs;
    if (normalizedFileOptions) {
      plan.totals = {
        files: files.length,
        pages: files.reduce((s, f) => s + f.pages * effectiveFileOptions(options, f).copies, 0),
        sheets: files.reduce((s, f) => s + f.sheets, 0),
      };
    }
    const planOut = input.planOut ?? join(layout.dir, `plan-${planSha256.slice(0, 16)}.json`);
    if (!existsSync(planOut)) writeFileExclusive(planOut, JSON.stringify(plan, null, 2) + '\n');
    else {
      const prior = JSON.parse(readFileSync(planOut, 'utf8')) as { planSha256?: string };
      if (prior.planSha256 !== planSha256) refuse('invalid_input', 'output_exists', [planOut], 'The plan file exists for another plan; pass a new --plan-out.');
    }
    const { uri, ...named } = printer;
    return { status: 'planned', ...plan, printer: input.verbose ? { uri, ...named } : named, plan: planOut, nextStep: `Show the teacher the printer, files, pages, sheets and options${sentBefore.length > 0 ? ', and that these papers were sent before (sentBefore)' : ''}; on approval run: edu-ops print apply --plan ${planOut} --approve ${planSha256}` };
  } catch (error) {
    // A refused plan leaves no copy of a paper behind.
    for (const d of [staged, spooled]) if (d) rmSync(d, { recursive: true, force: true });
    throw error;
  }
}

// ---- queue --------------------------------------------------------------------------------------------

export type PrintJobState = 'queued' | 'submitting' | 'submitted' | 'completed' | 'aborted' | 'canceled' | 'failed' | 'uncertain' | 'gone' | 'substituted';

export class PrintQueueStore {
  readonly #db: Database;
  constructor(readonly sqlitePath: string) {
    this.#db = new Database(sqlitePath, { create: true });
    try {
      chmodSync(sqlitePath, 0o600);
    } catch {
      // filesystem without chmod
    }
    this.#db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS print_batch (
        batch_sha TEXT PRIMARY KEY, created_at TEXT NOT NULL, approved_at TEXT NOT NULL, plan_json TEXT NOT NULL, state TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS print_job (
        batch_sha TEXT NOT NULL, seq INTEGER NOT NULL, file_sha256 TEXT NOT NULL, raster_sha256 TEXT NOT NULL, raster_path TEXT NOT NULL,
        pages INTEGER NOT NULL, job_name TEXT NOT NULL, state TEXT NOT NULL, ipp_job_id INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
        busy_retries INTEGER NOT NULL DEFAULT 0, last_status INTEGER, last_error TEXT, submitted_at TEXT, finished_at TEXT, updated_at TEXT NOT NULL,
        PRIMARY KEY (batch_sha, seq)
      );`);
  }
  close(): void {
    this.#db.close();
  }
  batch(sha: string): { batch_sha: string; state: string; created_at: string; approved_at: string } | null {
    return (this.#db.query('SELECT batch_sha, state, created_at, approved_at FROM print_batch WHERE batch_sha = ?').get(sha) as never) ?? null;
  }
  batches(limit = 20): Array<{ batch_sha: string; state: string; created_at: string; approved_at: string }> {
    return this.#db.query('SELECT batch_sha, state, created_at, approved_at FROM print_batch ORDER BY approved_at DESC LIMIT ?').all(limit) as never;
  }
  batchPlan(sha: string): PrintPlan | null {
    const row = this.#db.query('SELECT plan_json FROM print_batch WHERE batch_sha = ?').get(sha) as { plan_json?: string } | null;
    if (!row?.plan_json) return null;
    try {
      return JSON.parse(row.plan_json) as PrintPlan;
    } catch {
      return null;
    }
  }
  /** The batches of which at least one Print-Job was begun. */
  sentBatches(): string[] {
    return (this.#db.query('SELECT batch_sha FROM print_batch b WHERE EXISTS (SELECT 1 FROM print_job j WHERE j.batch_sha = b.batch_sha AND j.attempts > 0) ORDER BY approved_at').all() as Array<{ batch_sha: string }>).map((b) => b.batch_sha);
  }
  enqueue(plan: PrintPlan, nowIso: string): void {
    const tx = this.#db.transaction(() => {
      this.#db.query('INSERT INTO print_batch (batch_sha, created_at, approved_at, plan_json, state) VALUES (?, ?, ?, ?, ?)').run(plan.planSha256, plan.createdAt, nowIso, JSON.stringify(plan), 'open');
      if (plan.jobs && plan.jobs.length > 0) {
        for (const j of plan.jobs) {
          const memberShas = j.fileIndices.map((idx) => plan.files.find((f) => f.index === idx)?.sha256 ?? '');
          const fileSha = memberShas.length === 1 ? memberShas[0]! : sha256Hex(stableJson(memberShas));
          this.#db
            .query('INSERT INTO print_job (batch_sha, seq, file_sha256, raster_sha256, raster_path, pages, job_name, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(plan.planSha256, j.index, fileSha, j.joinedSha256, j.joinedPath, j.joinedPages, j.jobName, 'queued', nowIso);
        }
      } else {
        for (const f of plan.files) {
          this.#db
            .query('INSERT INTO print_job (batch_sha, seq, file_sha256, raster_sha256, raster_path, pages, job_name, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(plan.planSha256, f.index, f.sha256, f.rasterSha256, f.rasterPath, f.rasterPages, f.jobName, 'queued', nowIso);
        }
      }
    });
    tx();
  }
  jobs(sha: string): PrintJobRow[] {
    return this.#db.query('SELECT * FROM print_job WHERE batch_sha = ? ORDER BY seq').all(sha) as never;
  }
  /**
   * The only way to `submitting`, and so to a Print-Job: what may stop it is read, and the mark set, in one transaction, so no
   * other batch or runner comes between. Answers what stopped it, or null: marked, send now.
   */
  claimSend(row: Pick<PrintJobRow, 'batch_sha' | 'seq' | 'state' | 'attempts'>, busyRetries: number, nowIso: string, blocked: () => Blocked | null): Blocked | { reasonCode: 'print_queue_busy' } | null {
    return this.#db
      .transaction(() => {
        const stop = blocked();
        if (stop) return stop;
        const { changes } = this.#db
          .query("UPDATE print_job SET state = 'submitting', ipp_job_id = NULL, last_error = NULL, attempts = attempts + 1, busy_retries = ?, updated_at = ? WHERE batch_sha = ? AND seq = ? AND state = ? AND attempts = ?")
          .run(busyRetries, nowIso, row.batch_sha, row.seq, row.state, row.attempts);
        return changes === 1 ? null : { reasonCode: 'print_queue_busy' as const };
      })
      .immediate();
  }
  update(sha: string, seq: number, patch: Partial<Omit<PrintJobRow, 'batch_sha' | 'seq' | 'state' | 'attempts'>> & { state?: Exclude<PrintJobState, 'submitting'> }, nowIso: string): void {
    const keys = Object.keys(patch);
    if (keys.length === 0) return;
    this.#db
      .query(`UPDATE print_job SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE batch_sha = ? AND seq = ?`)
      .run(...(keys.map((k) => (patch as Record<string, unknown>)[k] ?? null) as never[]), nowIso, sha, seq);
  }
  setBatchState(sha: string, state: string): void {
    this.#db.query('UPDATE print_batch SET state = ? WHERE batch_sha = ?').run(state, sha);
  }
}

export interface PrintJobRow {
  batch_sha: string;
  seq: number;
  file_sha256: string;
  raster_sha256: string;
  raster_path: string;
  pages: number;
  job_name: string;
  state: PrintJobState;
  ipp_job_id: number | null;
  attempts: number;
  busy_retries: number;
  last_status: number | null;
  last_error: string | null;
  submitted_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

/**
 * One queue runner per host: a kernel advisory lock (flock(2), LOCK_EX | LOCK_NB) on a file that is never removed.
 * The kernel releases it when the holder's file description closes or its process dies, so no pid is judged and no stale
 * lock can remain.
 */
function acquireQueueLock(lockPath: string): () => void {
  const fd = openSync(lockPath, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || (st.mode & 0o077) !== 0 || st.uid !== process.getuid?.()) {
      refuse('permission_block', 'print_store_unqualified', [lockPath], 'The print queue lock file must be a private (0600) regular file of this user.');
    }
    if (!tryKernelLock(fd)) {
      refuse('system_error', 'print_queue_busy', [lockPath], 'Another print apply is running; wait for it or check edu-ops print status.');
    }
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  return () => {
    try {
      releaseKernelLock(fd);
    } finally {
      closeSync(fd);
    }
  };
}

export interface PrintApplyInput {
  planPath: string;
  approve: string;
  storeDir: string;
  config: PrintSetting;
  resendUncertain?: boolean;
  /** Bounds (tests shorten them). */
  busyBackoffMs?: number[];
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
}

export const DEFAULT_BUSY_BACKOFF_MS = [5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000];

function loadPlan(path: string): PrintPlan {
  let plan: PrintPlan;
  try {
    plan = JSON.parse(readFileSync(path, 'utf8')) as PrintPlan;
  } catch {
    return refuse('invalid_input', 'print_plan_invalid', [path], 'The plan file cannot be read as JSON.');
  }
  if (plan?.schema !== PRINT_PLAN_SCHEMA || !Array.isArray(plan.files) || plan.files.length === 0) {
    refuse('invalid_input', 'print_plan_invalid', [path], 'Not an edu-ops print plan.');
  }
  return plan;
}

function recordPrintJobResponse(
  store: PrintQueueStore,
  batchSha: string,
  seq: number,
  res: IppResponse,
  wasUncertain: boolean,
  ts: string,
): { stopped: { reasonCode: string; seq: number } | null } {
  const jobId = Number(firstOf(res, TAG_JOB, 'job-id') ?? 0) || null;
  if (res.status === IPP_SERVER_ERROR_JOB_CANCELED) {
    // RFC 8011 B.1.5.9: job canceled while transmitting; job-id may have been created and partial output may exist.
    store.update(batchSha, seq, { state: 'canceled', ipp_job_id: jobId, last_status: res.status, last_error: ippErrorTag(res.status, unsupportedAttrsOf(res)), finished_at: ts }, ts);
    return { stopped: { reasonCode: 'print_job_canceled', seq } };
  }
  if (res.status > 0x00ff) {
    // Only a 4xx client-error with no job-id and no prior uncertain attempt proves refusal before job creation.
    const refusedBeforeJob = !wasUncertain && jobId === null && res.status >= 0x0400 && res.status < 0x0500;
    store.update(batchSha, seq, { state: refusedBeforeJob ? 'failed' : 'uncertain', ipp_job_id: jobId, last_status: res.status, last_error: ippErrorTag(res.status, unsupportedAttrsOf(res)) }, ts);
    return { stopped: { reasonCode: refusedBeforeJob ? 'printer_refused' : 'print_job_uncertain', seq } };
  }
  if (res.status !== IPP_OK) {
    // RFC 8011: 0x0001/0x0002 means the printer accepted the job while deviating from approved options.
    store.update(
      batchSha,
      seq,
      { state: 'substituted', ipp_job_id: jobId, last_status: res.status, last_error: ippErrorTag(res.status, unsupportedAttrsOf(res)), submitted_at: ts, finished_at: ts },
      ts,
    );
    return { stopped: { reasonCode: 'printer_attributes_substituted', seq } };
  }
  store.update(batchSha, seq, { state: 'submitted', ipp_job_id: jobId, last_status: res.status, submitted_at: ts }, ts);
  return { stopped: null };
}

interface Stopped {
  reasonCode: string;
  seq: number;
  /** What was found that forbids the send, and what to do instead (R14). */
  blocked?: Blocked;
}

/**
 * Matches a printer job row to our queue row (shared printers can reset job-ids on reboot or keep an older job of the same name on resend):
 * when an id is known, require that exact id (and matching name whenever the printer gives one); without an id, require the exact job_name.
 */
function matchesJob(j: Pick<IppJobRow, 'jobId' | 'name'>, jobName: string, ippJobId: number | null): boolean {
  const hasName = j.name !== null && j.name !== '';
  if (ippJobId !== null) return j.jobId === ippJobId && (!hasName || j.name === jobName);
  return hasName && j.name === jobName;
}

function errorTagOf(error: unknown): { reasonCode: string; lastError: string } {
  const err = error as { reasonCode?: string; checked?: string[] };
  const reasonCode = err?.reasonCode ?? 'printer_unreachable';
  const detail = Array.isArray(err?.checked) ? err.checked.find((c) => /^[A-Za-z0-9_.]+$/.test(c) && c !== 'ipp' && c !== 'ssh') : undefined;
  return { reasonCode, lastError: detail ? `${reasonCode}:${detail}` : reasonCode };
}

/** The one place that sends a Print-Job: of a new, a resumed and a resent job alike. */
async function submitJob(params: {
  store: PrintQueueStore;
  plan: PrintPlan;
  papers: Papers;
  row: PrintJobRow;
  uri: string;
  jobOptions: PrintJobOptions;
  printerState: unknown;
  run?: CommandRunner;
  transport: IppTransport;
  backoff: readonly number[];
  sleep: (ms: number) => Promise<void>;
  iso: () => string;
  wasUncertain: boolean;
}): Promise<{ stopped: Stopped | null }> {
  const { store, plan, papers, uri, jobOptions, transport, backoff, sleep, iso, wasUncertain } = params;
  const batchSha = plan.planSha256;
  let current = params.row;
  if (!existsSync(current.raster_path) || sha256Hex(new Uint8Array(readFileSync(current.raster_path))) !== current.raster_sha256) {
    store.update(batchSha, current.seq, { state: wasUncertain ? 'uncertain' : 'failed', last_error: 'print_raster_changed' }, iso());
    return { stopped: { reasonCode: 'print_raster_changed', seq: current.seq } };
  }
  // Before the durable 'submitting' mark: a copy that cannot be made was certainly not sent.
  let doc: ReturnType<typeof documentToSend>;
  try {
    doc = documentToSend(current.raster_path, params.printerState, jobOptions, params.run);
  } catch (error) {
    const reasonCode = (error as { reasonCode?: string }).reasonCode ?? 'raster_failed';
    store.update(batchSha, current.seq, { state: wasUncertain ? 'uncertain' : 'failed', last_error: reasonCode }, iso());
    return { stopped: { reasonCode, seq: current.seq } };
  }
  try {
    const priorJobId = wasUncertain ? params.row.ipp_job_id : null;
    let busy = 0;
    for (;;) {
      const stop = store.claimSend(current, busy, iso(), () => blockedBy(store, plan, papers));
      if (stop) return { stopped: { reasonCode: stop.reasonCode, seq: current.seq, ...('nextAction' in stop ? { blocked: stop } : {}) } };
      let res: IppResponse;
      try {
        // Sent once; without an answer the job stays 'submitting', which the next run resolves by its name. A copy that never reached the PC (scp) makes it 'failed'.
        res = parseIppResponse(await transport.post(printJobRequest(uri, current.job_name, jobOptions, doc.format), doc.path));
      } catch (error) {
        // Record the failure class and check Get-Jobs once by exact name (ignoring any prior attempt's id) so a lost answer keeps only this attempt's id.
        const { reasonCode, lastError } = errorTagOf(error);
        let foundId: number | null = null;
        if (reasonCode !== 'print_pc_unreachable') {
          try {
            const all = [...(await getJobs(transport, uri, 'not-completed')), ...(await getJobs(transport, uri, 'completed'))];
            foundId = all.find((j) => j.name === current.job_name && (priorJobId === null || j.jobId !== priorJobId))?.jobId ?? null;
          } catch {
            // Keep submitting with no id when Get-Jobs also fails.
          }
        }
        const beforeSend = lastError === 'print_pc_unreachable:scp' && !wasUncertain;
        store.update(batchSha, current.seq, { ...(beforeSend ? { state: 'failed' } : {}), last_error: lastError, ipp_job_id: foundId }, iso());
        return { stopped: { reasonCode, seq: current.seq } };
      }
      if (res.status === IPP_SERVER_ERROR_BUSY) {
        const idleState = wasUncertain ? 'uncertain' : 'queued';
        if (busy >= backoff.length) {
          store.update(batchSha, current.seq, { state: idleState, last_status: res.status, busy_retries: busy, last_error: 'server_error_busy' }, iso());
          return { stopped: { reasonCode: 'printer_busy', seq: current.seq } };
        }
        store.update(batchSha, current.seq, { state: idleState, last_status: res.status, busy_retries: busy + 1 }, iso());
        await sleep(backoff[busy]!);
        busy++;
        current = { ...current, state: idleState, attempts: current.attempts + 1 };
        continue;
      }
      return recordPrintJobResponse(store, batchSha, current.seq, res, wasUncertain, iso());
    }
  } finally {
    doc.done();
  }
}

/** Jobs for which a resumed batch still sends something or reads an outcome: both only from the printer of the plan. */
const OPEN_JOB_STATES: ReadonlySet<PrintJobState> = new Set(['queued', 'submitting', 'uncertain', 'submitted']);

/** The printer at the plan's address must still be the one the teacher approved, and able to do the same (R13). */
async function refuseChangedPrinter(transport: IppTransport, plan: PrintPlan): Promise<PrinterAttributes | null> {
  if (!plan.printer.shown) return null;
  const live = await getPrinterAttributes(transport, plan.printer.uri);
  const now = shownOf(live);
  if (stableJson(now) !== stableJson(plan.printer.shown)) {
    refuse('invalid_input', 'print_printer_changed', ['printer'], 'Another printer answers now, or this one can do something else than when it was planned. Nothing was sent; see edu-ops print printers and plan again.');
  }
  return live;
}

/** Never "run it again": the batch would stop at the same paper, and a new plan takes over what it did not send. */
function blockedNextStep(blocked: Blocked, papers: ReturnType<typeof buildBatchPaperStatuses>): string {
  const named = (state: string) => papers.filter((p) => p.state === state).map((p) => p.file).join(', ');
  const [unsent, unknown] = [named('not_sent'), named('unknown')];
  return [
    blocked.nextAction,
    ...(unsent ? [`Not sent by this batch: ${unsent}. Do not run this print apply again; one new plan takes those that are still missing.`] : []),
    ...(unknown ? [`Nobody knows what came out of this batch for: ${unknown}. Look at its printer.`] : []),
  ].join(' ');
}

export async function runPrintApply(input: PrintApplyInput, deps: PrintDeps = {}): Promise<Record<string, unknown>> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const iso = () => new Date(now()).toISOString();
  if (!/^[a-f0-9]{64}$/.test(input.approve)) refuse('invalid_input', 'user_approval_required', ['--approve'], 'Pass --approve <planSha256> as the teacher approved it.');
  const plan = loadPlan(input.planPath);
  const recomputed = printPlanSha256(plan);
  if (recomputed !== plan.planSha256 || input.approve !== plan.planSha256) {
    refuse('invalid_input', 'approval_plan_mismatch', ['--approve', '--plan'], 'The approved sha does not match this plan; plan again and ask again.');
  }
  const address = printerAddressOf(plan.printer.uri);
  if (plan.printer.from !== 'choice' && plan.printer.uri !== printerUriOf(withDefaultPrinter(input.config))) {
    refuse('invalid_input', 'print_printer_changed', ['printer'], 'The configured printer differs from the plan; plan again.');
  }
  const layout = printStoreLayout(input.storeDir);
  ensurePrivateDir(layout.dir);
  const transport = deps.transport ?? createPcIppTransport({ ...input.config, ...address }, deps.ssh);
  const release = acquireQueueLock(layout.lockPath);
  const store = new PrintQueueStore(layout.sqlitePath);
  let stopped: Stopped | null = null;
  try {
    if (!store.batch(plan.planSha256)) {
      // A new batch: the approval must be fresh and every file unchanged; nothing is sent before all of them check.
      if (now() > Date.parse(plan.expiresAt)) refuse('invalid_input', 'approval_expired', ['--plan'], 'The plan is older than 15 minutes; plan again and ask again.');
      for (const f of plan.files) {
        if (!existsSync(f.file) || sha256Hex(new Uint8Array(readFileSync(f.file))) !== f.sha256) {
          refuse('invalid_input', 'print_file_changed', [f.file], 'A planned file changed or vanished; plan again.');
        }
        if (!existsSync(f.rasterPath) || sha256Hex(new Uint8Array(readFileSync(f.rasterPath))) !== f.rasterSha256) {
          refuse('invalid_input', 'print_raster_changed', [f.rasterPath], 'A rasterized copy changed or vanished; plan again.');
        }
      }
      if (plan.jobs) {
        validatePlanJobsIntegrity(plan.files.length, plan.jobs, plan.options.separateCopies === true);
        for (const j of plan.jobs) {
          if (!existsSync(j.joinedPath) || sha256Hex(new Uint8Array(readFileSync(j.joinedPath))) !== j.joinedSha256) {
            refuse('invalid_input', 'print_raster_changed', [j.joinedPath], 'A joined print copy changed or vanished; plan again.');
          }
        }
      }
      // Each send asks this again (submitJob); here so that a new batch with one such paper sends none of them.
      refuseBlocked(blockedBy(store, plan, plan.files));
      const live = await refuseChangedPrinter(transport, plan);
      // Do not enqueue a new batch while the printer reports it is not accepting jobs (never applied on resume).
      if (live?.accepting === false) {
        // A refusal, not a failure: a caller that reads only the status must know that nothing was sent.
        refuse('invalid_input', 'printer_busy', ['printer-is-accepting-jobs'], 'The printer is not accepting jobs now. Nothing was sent or queued; try again once it is ready.');
      }
      store.enqueue(plan, iso());
    } else {
      const open = store.jobs(plan.planSha256).find((j) => OPEN_JOB_STATES.has(j.state));
      // Another printer may have got the address since, with jobs of the same numbers. The papers are reported, so no refusal.
      if (open) {
        try {
          await refuseChangedPrinter(transport, plan);
        } catch (error) {
          stopped = { reasonCode: (error as { reasonCode?: string }).reasonCode ?? 'printer_unreachable', seq: open.seq };
        }
      }
    }
    const backoff = input.busyBackoffMs ?? DEFAULT_BUSY_BACKOFF_MS;
    const pollMs = input.pollIntervalMs ?? 3_000;
    const pollTimeout = input.pollTimeoutMs ?? 15 * 60_000;
    const uri = plan.printer.uri;

    const plannedSheetsOf = (seq: number): number | null => {
      const pj = plan.jobs?.find((j) => j.index === seq);
      if (pj) return pj.sheets;
      const pf = plan.files.find((f) => f.index === seq);
      return pf ? pf.sheets : null;
    };

    const pollToEnd = async (row: PrintJobRow): Promise<PrintJobState | 'timeout'> => {
      const started = now();
      const plannedSheets = plannedSheetsOf(row.seq);
      for (;;) {
        const open = await getJobs(transport, uri, 'not-completed');
        const mine = open.find((j) => matchesJob(j, row.job_name, row.ipp_job_id));
        if (!mine) {
          const done = (await getJobs(transport, uri, 'completed')).find((j) => matchesJob(j, row.job_name, row.ipp_job_id));
          let state: PrintJobState = !done ? 'gone' : done.state === 9 ? 'completed' : done.state === 8 ? 'aborted' : done.state === 7 ? 'canceled' : 'gone';
          let lastError: string | undefined;
          if (state === 'completed' && row.last_status !== 0 && plannedSheets !== null && typeof done?.sheetsDone === 'number' && done.sheetsDone < plannedSheets) {
            state = 'uncertain';
            lastError = `completed_short:${done.sheetsDone}/${plannedSheets}`;
          } else if (done && state !== 'completed') {
            const reasons = done.reasons.filter((r) => r && r !== 'none');
            if (reasons.length > 0) lastError = reasons.join(',');
          }
          store.update(
            plan.planSha256,
            row.seq,
            { state, ...(state !== 'uncertain' ? { finished_at: iso() } : {}), ...(lastError ? { last_error: lastError } : {}) },
            iso(),
          );
          return state;
        }
        if (TERMINAL_JOB_STATES.has(mine.state)) {
          let state: PrintJobState = mine.state === 9 ? 'completed' : mine.state === 8 ? 'aborted' : 'canceled';
          let lastError: string | undefined;
          if (state === 'completed' && row.last_status !== 0 && plannedSheets !== null && typeof mine.sheetsDone === 'number' && mine.sheetsDone < plannedSheets) {
            state = 'uncertain';
            lastError = `completed_short:${mine.sheetsDone}/${plannedSheets}`;
          } else if (state !== 'completed') {
            const reasons = mine.reasons.filter((r) => r && r !== 'none');
            if (reasons.length > 0) lastError = reasons.join(',');
          }
          store.update(
            plan.planSha256,
            row.seq,
            { state, ...(state !== 'uncertain' ? { finished_at: iso() } : {}), ...(lastError ? { last_error: lastError } : {}) },
            iso(),
          );
          return state;
        }
        if (now() - started > pollTimeout) return 'timeout';
        await sleep(pollMs);
      }
    };

    for (const row of stopped ? [] : store.jobs(plan.planSha256)) {
      if (row.state === 'completed' || row.state === 'aborted' || row.state === 'canceled' || row.state === 'gone' || row.state === 'substituted' || row.state === 'failed') continue;
      let current = row;
      let wasUncertain = false;
      let resendNow = false;
      if (current.state === 'submitting' || current.state === 'uncertain') {
        wasUncertain = true;
        // A completed_short job already returned a terminal short count: stay uncertain without bouncing unless the teacher passes --resend-uncertain.
        if (current.state === 'uncertain' && current.last_error?.startsWith('completed_short:') && !input.resendUncertain) {
          stopped = { reasonCode: 'print_job_uncertain', seq: current.seq };
          break;
        }
        // A crash between the durable 'submitting' mark and the answer: look for our job name (or job-id) before any resend.
        let open: IppJobRow[];
        let done: IppJobRow[];
        try {
          open = await getJobs(transport, uri, 'not-completed');
          done = await getJobs(transport, uri, 'completed');
        } catch (error) {
          stopped = { reasonCode: (error as { reasonCode?: string }).reasonCode ?? 'printer_unreachable', seq: current.seq };
          break;
        }
        // While the printer still has a job of this name in work it is ours, whatever id or error we hold: never send beside it.
        const live = open.find((j) => j.name === current.job_name && !TERMINAL_JOB_STATES.has(j.state));
        // A printer may have numbered our job anew and finished it since: with the id gone, a finished job of our exact name is ours too (the newest stands first).
        const found = live ?? [...open, ...done].find((j) => matchesJob(j, current.job_name, current.ipp_job_id)) ?? done.find((j) => j.name === current.job_name);
        if (found && (live || !(current.state === 'uncertain' && current.last_error?.startsWith('completed_short:') && input.resendUncertain))) {
          store.update(plan.planSha256, current.seq, { state: 'submitted', ipp_job_id: found.jobId }, iso());
        } else if (!found && !input.resendUncertain) {
          store.update(plan.planSha256, current.seq, { state: 'uncertain', ipp_job_id: null, last_error: current.last_error ?? 'job_not_found_after_restart' }, iso());
          stopped = { reasonCode: 'print_job_uncertain', seq: current.seq };
          break;
        } else {
          resendNow = true;
        }
        current = store.jobs(plan.planSha256).find((r) => r.seq === row.seq)!;
      }
      if (current.state === 'queued' || resendNow) {
        const plannedJob = plan.jobs?.find((j) => j.index === current.seq);
        const papers = plan.files.filter((f) => (plannedJob ? plannedJob.fileIndices.includes(f.index) : f.index === current.seq));
        if ((plan.jobs && !plannedJob) || papers.length === 0) {
          store.update(plan.planSha256, current.seq, { state: wasUncertain ? 'uncertain' : 'failed', last_error: 'print_plan_invalid' }, iso());
          stopped = { reasonCode: 'print_plan_invalid', seq: current.seq };
          break;
        }
        const sub = await submitJob({
          store,
          plan,
          papers,
          row: current,
          uri,
          jobOptions: plannedJob?.options ?? plan.options,
          // A plan from before joined jobs did not read the formats: it is sent as the PDF it is.
          printerState: plannedJob ? (plan.printer.shown ?? plan.printerState) : undefined,
          run: deps.run,
          transport,
          backoff,
          sleep,
          iso,
          wasUncertain,
        });
        if (sub.stopped) {
          stopped = sub.stopped;
          break;
        }
        current = store.jobs(plan.planSha256).find((r) => r.seq === row.seq)!;
      }
      if (current.state === 'submitted') {
        if (!current.ipp_job_id) {
          store.update(plan.planSha256, current.seq, { state: 'gone', finished_at: iso(), last_error: 'no_job_id' }, iso());
          stopped = { reasonCode: 'print_job_gone', seq: current.seq };
          break;
        }
        let end: PrintJobState | 'timeout';
        try {
          end = await pollToEnd(current);
        } catch (error) {
          stopped = { reasonCode: (error as { reasonCode?: string }).reasonCode ?? 'printer_unreachable', seq: current.seq };
          break;
        }
        if (end === 'timeout') {
          stopped = { reasonCode: 'print_job_still_running', seq: current.seq };
          break;
        }
        if (end === 'aborted' || end === 'canceled' || end === 'gone') {
          stopped = { reasonCode: `print_job_${end}`, seq: current.seq };
          break;
        }
        if (end === 'uncertain') {
          stopped = { reasonCode: 'print_job_uncertain', seq: current.seq };
          break;
        }
      }
    }
    const jobs = store.jobs(plan.planSha256);
    const papers = buildBatchPaperStatuses(plan.files, plan.jobs, jobs);
    const allDone = jobs.every((j) => j.state === 'completed');
    store.setBatchState(plan.planSha256, allDone ? 'completed' : stopped ? 'stopped' : 'open');
    return {
      status: allDone ? 'printed' : 'incomplete',
      planSha256: plan.planSha256,
      ...(plan.printer.shown ? { printer: { id: plan.printer.shown.id, name: plan.printer.name } } : {}),
      ...(stopped ? { stoppedAt: { reasonCode: stopped.reasonCode, seq: stopped.seq, ...(stopped.blocked ? { checked: stopped.blocked.checked } : {}) } } : {}),
      papers,
      jobs: jobs.map((j) => {
        const planned = plan.jobs?.find((pj) => pj.index === j.seq);
        if (planned) {
          const names = planned.fileIndices.map((idx) => basename(plan.files.find((f) => f.index === idx)?.file ?? ''));
          const disp = jobDisplayFiles(names);
          return {
            seq: j.seq,
            file: disp.file,
            files: disp.files,
            fileIndices: planned.fileIndices,
            options: planned.options,
            blankPagesAdded: planned.blankPagesAdded,
            pages: j.pages,
            state: j.state,
            ippJobId: j.ipp_job_id,
            attempts: j.attempts,
            busyRetries: j.busy_retries,
            lastError: j.last_error,
          };
        }
        return { seq: j.seq, file: basename(plan.files.find((f) => f.index === j.seq)?.file ?? ''), pages: j.pages, state: j.state, ippJobId: j.ipp_job_id, attempts: j.attempts, busyRetries: j.busy_retries, lastError: j.last_error };
      }),
      nextStep:
        stopped?.reasonCode === 'print_printer_changed'
          ? 'Another printer answers at the address of this batch now, or the printer can do something else than when it was planned. Nothing was sent and no outcome was read. Run the same edu-ops print apply again when the printer of this batch is back; for papers whose state is unknown look at that printer first.'
          : stopped?.blocked
            ? blockedNextStep(stopped.blocked, papers)
            : buildApplyNextStep(papers, allDone, jobs),
    };
  } finally {
    store.close();
    release();
  }
}

const PRINTER_OF_BATCH = {
  same: 'This is the printer the batch went to.',
  another: 'Another printer answers at the address of this batch now; its jobs are not shown, and they say nothing of this batch.',
  not_known: 'It is not known whether this is the printer the batch went to: one of the two showed no id of its own.',
} as const;

function whetherSame(then: PrinterShown | undefined, now: PrinterAttributes): keyof typeof PRINTER_OF_BATCH {
  // An id made of names changes with the name, and with a UUID shown now and not then: only two UUIDs tell.
  if (!then?.id || !now.id || then.idFrom !== 'uuid' || now.idFrom !== 'uuid') return 'not_known';
  return then.id === now.id ? 'same' : 'another';
}

export async function runPrintStatus(input: { storeDir: string; batch?: string; config?: PrintSetting | null; printer?: boolean }, deps: PrintDeps = {}): Promise<Record<string, unknown>> {
  const layout = printStoreLayout(input.storeDir);
  const out: Record<string, unknown> = { store: layout.sqlitePath };
  if (existsSync(layout.sqlitePath)) {
    const store = new PrintQueueStore(layout.sqlitePath);
    try {
      const batches = input.batch ? [store.batch(input.batch)].filter(Boolean) : store.batches();
      out.batches = batches.map((b) => {
        const plan = store.batchPlan(b!.batch_sha);
        const jobRows = store.jobs(b!.batch_sha);
        return {
          ...b!,
          ...(plan?.printer.shown ? { printer: { id: plan.printer.shown.id, name: plan.printer.name } } : {}),
          ...(plan ? { papers: buildBatchPaperStatuses(plan.files, plan.jobs, jobRows) } : {}),
          jobs: jobRows.map((j) => {
            const planned = plan?.jobs?.find((pj) => pj.index === j.seq);
            const legacyFile = plan && !planned ? plan.files.find((f) => f.index === j.seq) : undefined;
            const memberNames = planned
              ? planned.fileIndices.map((idx) => basename(plan!.files.find((f) => f.index === idx)?.file ?? ''))
              : legacyFile
                ? [basename(legacyFile.file)]
                : null;
            const disp = memberNames ? jobDisplayFiles(memberNames) : null;
            return {
              seq: j.seq,
              ...(disp ? { file: disp.file, files: disp.files } : {}),
              ...(planned ? { fileIndices: planned.fileIndices, options: planned.options } : legacyFile ? { fileIndices: [legacyFile.index] } : {}),
              state: j.state,
              ippJobId: j.ipp_job_id,
              pages: j.pages,
              attempts: j.attempts,
              busyRetries: j.busy_retries,
              lastError: j.last_error,
            };
          }),
        };
      });
    } finally {
      store.close();
    }
  } else out.batches = [];
  const batchUnknown = !!input.batch && (out.batches as unknown[]).length === 0;
  if (batchUnknown) out.batchUnknown = 'No batch of this sha is in the queue; pass the whole planSha256. No printer was asked.';
  if (input.printer && input.config && !batchUnknown) {
    // With a batch, the printer that batch went to; else the setting's.
    const planned = input.batch ? withQueue(layout.sqlitePath, null, (store) => store.batchPlan(input.batch!)) : null;
    const config: PrintConfig = planned ? { ...input.config, ...printerAddressOf(planned.printer.uri) } : withDefaultPrinter(input.config);
    const transport = deps.transport ?? createPcIppTransport(config, deps.ssh);
    const uri = printerUriOf(config);
    const there = await getPrinterAttributes(transport, uri);
    out.printer = there;
    const is = input.batch ? whetherSame(planned?.printer.shown, there) : null;
    if (is) out.printerOfBatch = { is, text: PRINTER_OF_BATCH[is] };
    // Jobs of other senders (the teacher's own prints) keep their id and state; their names (file names) are not shown.
    const own = (j: IppJobRow) => redactJobRow(j, there.upTimeSeconds);
    // The jobs of another printer say nothing of this batch, and its numbers can be the same.
    if (is !== 'another') {
      out.printerJobs = {
        notCompleted: (await getJobs(transport, uri, 'not-completed')).map(own),
        completed: (await getJobs(transport, uri, 'completed')).slice(0, 10).map(own),
      };
    }
    // Copied documents a failed cleanup left on the PC (names only; the teacher or a later run removes them).
    if (transport.pcLeftovers) {
      try {
        out.pcLeftovers = await transport.pcLeftovers();
      } catch (error) {
        out.pcLeftovers = { unavailable: (error as { reasonCode?: string }).reasonCode ?? 'print_pc_unreachable' };
      }
    }
  }
  return out;
}

