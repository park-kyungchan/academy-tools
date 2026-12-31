import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { defaultCommandRunner, pdfPageCount, type CommandRunner } from './raster-pdf.ts';
import { refuse } from './types.ts';

/**
 * Neighbor-joining and duplex blank-page padding for `edu-ops print` batches:
 * adjacent single-copy (`copies === 1`) files in approved order with identical effective options
 * `(tray, sides, paper, color)` merge into one IPP PDF job via `pdfunite`, adding a blank page
 * after each non-final odd-page file on duplex. Multi-copy (`copies > 1`) and differing-option
 * files stay separate jobs so exact batch order and `A A B B` copy order hold.
 */

export type PrintJoinSides = 'one-sided' | 'two-sided-long-edge' | 'two-sided-short-edge';
export type PrintJoinColor = 'color' | 'monochrome';

const VALID_SIDES: readonly string[] = ['one-sided', 'two-sided-long-edge', 'two-sided-short-edge'];
const VALID_COLORS: readonly string[] = ['color', 'monochrome'];
const IPP_MEDIA_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DEFAULT_PAGE_SIZE_PT = { widthPt: 595.28, heightPt: 841.89 } as const;
const MAX_PRINT_COPIES_LOCAL = 20;

export interface PrintJobOptions {
  sides: PrintJoinSides;
  color: PrintJoinColor;
  copies: number;
  tray?: string;
  paper?: string;
  collate?: boolean;
}

export interface PrintFileOptionInput {
  sides?: string;
  color?: string;
  copies?: number;
  tray?: string;
  paper?: string;
}

export interface PrintPlanJob {
  index: number;
  jobName: string;
  fileIndices: number[];
  options: PrintJobOptions;
  joinedPath: string;
  joinedSha256: string;
  joinedBytes: number;
  joinedPages: number;
  blankPagesAdded: number;
  sheets: number;
}

export interface JoinablePrintFile {
  index: number;
  sha256: string;
  pages: number;
  sheets: number;
  rasterPath: string;
  rasterSha256: string;
  rasterBytes: number;
  rasterPages: number;
  jobName: string;
  jobOptions?: Partial<PrintJobOptions>;
  copies?: number;
  sides?: PrintJoinSides;
  color?: PrintJoinColor;
  tray?: string;
  paper?: string;
}

const sha256Hex = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
export const isDuplexSides = (sides: PrintJoinSides): boolean => sides !== 'one-sided';

function validateIppToken(value: string | undefined, code: string, field: string, label: string): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!IPP_MEDIA_TOKEN_RE.test(trimmed)) {
    refuse('invalid_input', code, [field], `${label} must be an IPP keyword (1..64 ASCII letters, digits, ., _, -).`);
  }
  return trimmed;
}

export const validatePrintTray = (tray: string | undefined, field = '--tray'): string | undefined =>
  validateIppToken(tray, 'print_tray_invalid', field, 'Tray');

export const validatePrintPaper = (paper: string | undefined, field = '--paper'): string | undefined =>
  validateIppToken(paper, 'print_paper_invalid', field, 'Paper');

export function parseFileOptionsJson(raw: string): Array<PrintFileOptionInput | undefined> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return refuse('invalid_input', 'print_file_options_invalid', ['--file-options'], 'Pass --file-options as a JSON array of option objects.');
  }
  if (!Array.isArray(parsed)) {
    refuse('invalid_input', 'print_file_options_invalid', ['--file-options'], 'Pass --file-options as a JSON array matching --file order.');
  }
  const allowed = new Set(['sides', 'color', 'copies', 'tray', 'paper']);
  return parsed.map((entry, idx) => {
    if (entry === null || entry === undefined) return undefined;
    if (typeof entry !== 'object' || Array.isArray(entry)) {
      refuse('invalid_input', 'print_file_options_invalid', [`--file-options[${idx}]`], 'Each entry in --file-options must be an object or null.');
    }
    for (const k of Object.keys(entry as Record<string, unknown>)) {
      if (!allowed.has(k)) refuse('invalid_input', 'print_file_options_invalid', [`--file-options[${idx}].${k}`], `Unknown per-file print option "${k}".`);
    }
    return entry as PrintFileOptionInput;
  });
}

export function normalizeFileOptions(
  fileOptions: ReadonlyArray<PrintFileOptionInput | undefined> | undefined,
  fileCount: number,
): Array<Partial<PrintJobOptions> | undefined> | undefined {
  if (fileOptions === undefined) return undefined;
  if (fileOptions.length !== fileCount) {
    refuse('invalid_input', 'print_file_options_invalid', ['fileOptions'], `Per-file options length (${fileOptions.length}) must match files length (${fileCount}).`);
  }
  return fileOptions.map((entry, idx) => {
    if (!entry) return undefined;
    const out: Partial<PrintJobOptions> = {};
    if (entry.sides !== undefined) {
      if (!VALID_SIDES.includes(entry.sides)) refuse('invalid_input', 'print_sides_invalid', [`fileOptions[${idx}].sides`], `Use sides ${VALID_SIDES.join('|')}.`);
      out.sides = entry.sides as PrintJoinSides;
    }
    if (entry.color !== undefined) {
      if (!VALID_COLORS.includes(entry.color)) refuse('invalid_input', 'print_color_invalid', [`fileOptions[${idx}].color`], 'Use color color|monochrome.');
      out.color = entry.color as PrintJoinColor;
    }
    if (entry.copies !== undefined) {
      if (!Number.isInteger(entry.copies) || entry.copies < 1 || entry.copies > MAX_PRINT_COPIES_LOCAL) {
        refuse('invalid_input', 'print_copies_invalid', [`fileOptions[${idx}].copies`], `Copies 1..${MAX_PRINT_COPIES_LOCAL}.`);
      }
      out.copies = entry.copies;
    }
    if (entry.tray !== undefined) out.tray = validatePrintTray(entry.tray, `fileOptions[${idx}].tray`);
    if (entry.paper !== undefined) out.paper = validatePrintPaper(entry.paper, `fileOptions[${idx}].paper`);
    return Object.keys(out).length > 0 ? out : undefined;
  });
}

export function effectiveFileOptions(defaults: PrintJobOptions, file: JoinablePrintFile): PrintJobOptions {
  const tray = file.tray ?? file.jobOptions?.tray ?? defaults.tray;
  const paper = file.paper ?? file.jobOptions?.paper ?? defaults.paper;
  return {
    sides: file.sides ?? file.jobOptions?.sides ?? defaults.sides,
    color: file.color ?? file.jobOptions?.color ?? defaults.color,
    copies: file.copies ?? file.jobOptions?.copies ?? defaults.copies,
    ...(tray !== undefined ? { tray } : {}),
    ...(paper !== undefined ? { paper } : {}),
    ...(defaults.collate ? { collate: true } : {}),
  };
}

export const printJobOptionsKey = (opts: PrintJobOptions): string =>
  JSON.stringify([opts.sides, opts.color, opts.copies, opts.tray ?? null, opts.paper ?? null, opts.collate ? true : null]);

/** Minimal deterministic 1-page blank PDF 1.4 with zero fonts and an explicit MediaBox. */
export function buildBlankPdf(widthPt: number, heightPt: number): Uint8Array {
  const w = Number(widthPt.toFixed(2));
  const h = Number(heightPt.toFixed(2));
  if (!(w > 0 && h > 0 && w < 14400 && h < 14400)) {
    refuse('invalid_input', 'raster_page_size_invalid', ['blank-page'], 'Blank page size must be positive and under 200 inches.');
  }
  const content = 'q Q\n';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objs.length; i++) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/** Extracts the last `/MediaBox [0 0 w h]` from a rasterized PDF (falls back to A4). */
export function lastPageMediaBox(pdfBytes: Uint8Array): { widthPt: number; heightPt: number } {
  const text = Buffer.from(pdfBytes).toString('latin1');
  const re = /\/MediaBox\s*\[\s*([0-9.+-]+)\s+([0-9.+-]+)\s+([0-9.+-]+)\s+([0-9.+-]+)\s*\]/g;
  let last: { widthPt: number; heightPt: number } | null = null;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const w = Number(m[3]) - Number(m[1]);
    const h = Number(m[4]) - Number(m[2]);
    if (w > 0 && h > 0 && w < 14400 && h < 14400) last = { widthPt: w, heightPt: h };
  }
  return last ?? { ...DEFAULT_PAGE_SIZE_PT };
}

/** Groups adjacent single-copy files in order with equal options under `maxBytes`; multi-copy files stay separate jobs. */
export function groupAdjacentPrintFiles<T extends JoinablePrintFile>(
  files: readonly T[],
  defaults: PrintJobOptions,
  maxBytes: number,
): Array<{ options: PrintJobOptions; files: T[] }> {
  const groups: Array<{ options: PrintJobOptions; key: string; files: T[]; approxBytes: number }> = [];
  for (const file of files) {
    const options = effectiveFileOptions(defaults, file);
    const key = printJobOptionsKey(options);
    const prev = groups.at(-1);
    const estNext = (prev?.approxBytes ?? 0) + file.rasterBytes + 8192;
    if (prev && prev.key === key && options.copies === 1 && estNext <= maxBytes) {
      prev.files.push(file);
      prev.approxBytes = estNext;
    } else {
      groups.push({ options, key, files: [file], approxBytes: file.rasterBytes });
    }
  }
  return groups.map(({ options, files: grouped }) => ({ options, files: grouped }));
}

function runPdfunite(inputs: readonly string[], outPath: string, expectedPages: number, run: CommandRunner): Uint8Array {
  const res = run('pdfunite', [...inputs, outPath], { timeoutMs: 120_000 });
  if (res.status !== 0 || !existsSync(outPath)) refuse('system_error', 'print_merge_failed', ['pdfunite'], 'pdfunite failed to join the print batch PDFs.');
  try {
    chmodSync(outPath, 0o600);
  } catch {
    // filesystem without chmod
  }
  const actualPages = pdfPageCount(outPath, run);
  if (actualPages !== expectedPages) {
    refuse('system_error', 'print_merge_failed', ['pdfunite'], `pdfunite produced ${actualPages ?? 'unreadable'} pages, expected ${expectedPages}.`);
  }
  return new Uint8Array(readFileSync(outPath));
}

export function buildPrintPlanJobs(params: {
  files: readonly JoinablePrintFile[];
  defaults: PrintJobOptions;
  stagedDir: string;
  contentSha: string;
  maxBytes: number;
  separateCopies?: boolean;
  run?: CommandRunner;
}): PrintPlanJob[] {
  const run = params.run ?? defaultCommandRunner;
  const blankTmpDir = join(params.stagedDir, '.blanks');
  const blankCache = new Map<string, string>();
  const jobs: PrintPlanJob[] = [];

  const blankFileFor = (rasterPath: string): string => {
    const { widthPt, heightPt } = lastPageMediaBox(new Uint8Array(readFileSync(rasterPath)));
    const key = `${widthPt.toFixed(2)}x${heightPt.toFixed(2)}`;
    const existing = blankCache.get(key);
    if (existing) return existing;
    mkdirSync(blankTmpDir, { recursive: true, mode: 0o700 });
    const p = join(blankTmpDir, `blank-${blankCache.size + 1}.pdf`);
    writeFileSync(p, buildBlankPdf(widthPt, heightPt), { mode: 0o600 });
    blankCache.set(key, p);
    return p;
  };

  try {
    const queue = [...groupAdjacentPrintFiles(params.files, params.defaults, params.maxBytes)];
    while (queue.length > 0) {
      const group = queue.shift()!;
      const jobIndex = jobs.length + 1;
      const duplex = isDuplexSides(group.options.sides);

      if (group.files.length === 1) {
        const f = group.files[0]!;
        const singleSheets = Math.ceil(f.rasterPages / (duplex ? 2 : 1));
        if (params.separateCopies && group.options.copies > 1) {
          const totalCopies = group.options.copies;
          for (let c = 1; c <= totalCopies; c++) {
            jobs.push({
              index: jobs.length + 1,
              jobName: `${f.jobName}-c${c}of${totalCopies}`,
              fileIndices: [f.index],
              options: { ...group.options, copies: 1 },
              joinedPath: join(params.stagedDir, `${f.index}.pdf`),
              joinedSha256: f.rasterSha256,
              joinedBytes: f.rasterBytes,
              joinedPages: f.rasterPages,
              blankPagesAdded: 0,
              sheets: singleSheets,
            });
          }
          continue;
        }
        jobs.push({
          index: jobIndex,
          jobName: f.jobName,
          fileIndices: [f.index],
          options: group.options,
          joinedPath: join(params.stagedDir, `${f.index}.pdf`),
          joinedSha256: f.rasterSha256,
          joinedBytes: f.rasterBytes,
          joinedPages: f.rasterPages,
          blankPagesAdded: 0,
          sheets: singleSheets * group.options.copies,
        });
        continue;
      }

      const uniteInputs: string[] = [];
      let expectedPages = 0;
      let blankPagesAdded = 0;
      for (let i = 0; i < group.files.length; i++) {
        const f = group.files[i]!;
        const stagedPath = join(params.stagedDir, `${f.index}.pdf`);
        uniteInputs.push(stagedPath);
        expectedPages += f.rasterPages;
        if (duplex && f.rasterPages % 2 === 1 && i < group.files.length - 1) {
          uniteInputs.push(blankFileFor(stagedPath));
          expectedPages += 1;
          blankPagesAdded += 1;
        }
      }

      const outPath = join(params.stagedDir, `job-${jobIndex}.pdf`);
      const joinedBytesBuf = runPdfunite(uniteInputs, outPath, expectedPages, run);
      if (joinedBytesBuf.length > params.maxBytes) {
        rmSync(outPath, { force: true });
        const splitAt = Math.max(1, Math.floor(group.files.length / 2));
        queue.unshift({ options: group.options, files: group.files.slice(0, splitAt) }, { options: group.options, files: group.files.slice(splitAt) });
        continue;
      }

      jobs.push({
        index: jobIndex,
        jobName: `edu-ops-${params.contentSha.slice(0, 12)}-j${jobIndex}`,
        fileIndices: group.files.map((f) => f.index),
        options: group.options,
        joinedPath: outPath,
        joinedSha256: sha256Hex(joinedBytesBuf),
        joinedBytes: joinedBytesBuf.length,
        joinedPages: expectedPages,
        blankPagesAdded,
        sheets: Math.ceil(expectedPages / (duplex ? 2 : 1)) * group.options.copies,
      });
    }
  } finally {
    rmSync(blankTmpDir, { recursive: true, force: true });
  }
  return jobs;
}

export function finalizePrintPlanJobPaths(jobs: readonly PrintPlanJob[], finalDir: string): void {
  for (const job of jobs) {
    job.joinedPath = job.fileIndices.length === 1 ? join(finalDir, `${job.fileIndices[0]}.pdf`) : join(finalDir, `job-${job.index}.pdf`);
  }
}

export const planJobsForHash = (jobs: readonly PrintPlanJob[]): Array<Record<string, unknown>> =>
  jobs.map((j) => ({
    index: j.index,
    jobName: j.jobName,
    fileIndices: j.fileIndices,
    options: j.options,
    joinedSha256: j.joinedSha256,
    joinedPages: j.joinedPages,
    blankPagesAdded: j.blankPagesAdded,
  }));

export function validatePlanJobsIntegrity(fileCount: number, jobs: readonly PrintPlanJob[], allowRepeatedFile = false): void {
  if (!Array.isArray(jobs) || jobs.length === 0) refuse('invalid_input', 'print_plan_invalid', ['jobs'], 'Print plan jobs list is empty.');
  let expectedFile = 1;
  let prevSingleFile: number | null = null;
  let prevSingleCopies: number | null = null;
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i]!;
    if (job.index !== i + 1 || !Array.isArray(job.fileIndices) || job.fileIndices.length === 0) {
      refuse('invalid_input', 'print_plan_invalid', ['jobs'], 'Print plan job indices are invalid.');
    }
    if (allowRepeatedFile && job.fileIndices.length === 1 && prevSingleFile !== null && job.fileIndices[0] === prevSingleFile) {
      if (job.options?.copies !== 1 || prevSingleCopies !== 1) {
        refuse('invalid_input', 'print_plan_invalid', ['jobs'], 'Repeated single-file jobs require copies=1.');
      }
      continue;
    }
    for (const fi of job.fileIndices) {
      if (fi !== expectedFile) refuse('invalid_input', 'print_plan_invalid', ['jobs'], 'Print plan jobs do not match file order.');
      expectedFile += 1;
    }
    prevSingleFile = job.fileIndices.length === 1 ? job.fileIndices[0]! : null;
    prevSingleCopies = job.fileIndices.length === 1 ? (job.options?.copies ?? null) : null;
  }
  if (expectedFile !== fileCount + 1) refuse('invalid_input', 'print_plan_invalid', ['jobs'], 'Print plan jobs do not cover all planned files.');
}

export function jobDisplayFiles(fileNames: readonly string[]): { file: string; files: string[] } {
  const list = [...fileNames];
  return { file: list.length <= 1 ? (list[0] ?? '') : `${list[0]} (+${list.length - 1})`, files: list };
}

export type PrintPaperOutcome = 'completed' | 'unknown' | 'not_sent';
export type PrintPaperPrinted = 'yes' | 'unknown' | 'no';

export interface PrintPaperStatus {
  fileIndex: number;
  file: string;
  jobSeq: number;
  jobState: string;
  state: PrintPaperOutcome;
  printed: PrintPaperPrinted;
  resentOnResume: boolean;
  /** Only for a paper sent as several jobs (`--separate-copies`): how its copies stand. */
  copies?: { total: number; completed: number; unknown: number; queued: number };
}

export interface QueueRowSummary {
  seq: number;
  state: string;
  ipp_job_id?: number | null;
  last_status: number | null;
  last_error: string | null;
}

/** Local checks and copy failures that end a job before a Print-Job command was sent. */
const PRE_SEND_ERRORS: ReadonlySet<string> = new Set(['print_raster_changed', 'print_plan_invalid', 'raster_failed', 'print_format_unsupported', 'print_pc_unreachable:scp']);

/**
 * Default-safe paper classification:
 * - `completed` -> `completed` (`printed: "yes"`).
 * - `queued` -> `not_sent` (`printed: "no"`, `resentOnResume: true`).
 * - `failed` ONLY with no `ipp_job_id` AND either a 4xx IPP client-error (`0x0400..0x04ff`, refused before job creation)
 *   or a pre-send local check (`print_raster_changed` / `print_plan_invalid`, or the copy could not be made in the printer's format:
 *   `raster_failed` / `print_format_unsupported`, or it never reached the PC: `print_pc_unreachable:scp`) -> `not_sent` (`printed: "no"`, `resentOnResume: false`).
 * - Every other state/error (`0x0508`, any 5xx, any error carrying a `job-id`, `aborted`, `canceled`, `gone`, `substituted`,
 *   `uncertain`, `submitting`, `submitted`) -> `unknown` (`printed: "unknown"`, `resentOnResume: false`).
 */
export function classifyJobPaperOutcome(
  jobState: string,
  lastStatus: number | null,
  lastError: string | null,
  ippJobId: number | null = null,
): { state: PrintPaperOutcome; printed: PrintPaperPrinted; resentOnResume: boolean } {
  if (jobState === 'completed') return { state: 'completed', printed: 'yes', resentOnResume: false };
  if (jobState === 'queued') return { state: 'not_sent', printed: 'no', resentOnResume: true };
  if (
    jobState === 'failed' &&
    ippJobId === null &&
    ((lastStatus !== null && lastStatus >= 0x0400 && lastStatus < 0x0500) || (lastError !== null && PRE_SEND_ERRORS.has(lastError)))
  ) {
    return { state: 'not_sent', printed: 'no', resentOnResume: false };
  }
  return { state: 'unknown', printed: 'unknown', resentOnResume: false };
}

export function buildBatchPaperStatuses(
  files: ReadonlyArray<{ index: number; file: string }>,
  planJobs: ReadonlyArray<PrintPlanJob> | undefined,
  queueRows: ReadonlyArray<QueueRowSummary>,
): PrintPaperStatus[] {
  const rowBySeq = new Map(queueRows.map((r) => [r.seq, r]));
  const jobsByFileIndex = new Map<number, number[]>();
  for (const pj of planJobs ?? []) {
    for (const fi of pj.fileIndices) {
      const list = jobsByFileIndex.get(fi);
      if (list) list.push(pj.index);
      else jobsByFileIndex.set(fi, [pj.index]);
    }
  }
  return files.map((f) => {
    const seqs = jobsByFileIndex.get(f.index) ?? [f.index];
    const outcomes = seqs.map((seq) => {
      const row = rowBySeq.get(seq);
      const jobState = row?.state ?? 'queued';
      return {
        seq,
        jobState,
        ...classifyJobPaperOutcome(jobState, row?.last_status ?? null, row?.last_error ?? null, row?.ipp_job_id ?? null),
      };
    });
    const picked = outcomes.find((o) => o.state === 'unknown') ?? outcomes.find((o) => o.state === 'not_sent') ?? outcomes.at(-1)!;
    const queued = outcomes.filter((o) => o.resentOnResume).length;
    const completed = outcomes.filter((o) => o.state === 'completed').length;
    // One copy came out and another did not: "not sent" would invite printing the whole paper again.
    const mixed = completed > 0 && picked.state === 'not_sent';
    return {
      fileIndex: f.index,
      file: basename(f.file),
      jobSeq: picked.seq,
      jobState: picked.jobState,
      state: mixed ? 'unknown' : picked.state,
      printed: mixed ? 'unknown' : picked.printed,
      resentOnResume: picked.state === 'unknown' ? false : queued > 0,
      ...(outcomes.length > 1 ? { copies: { total: outcomes.length, completed, unknown: outcomes.filter((o) => o.state === 'unknown').length, queued } } : {}),
    };
  });
}

export function buildApplyNextStep(
  papers: readonly PrintPaperStatus[],
  allDone: boolean,
  queueRows?: ReadonlyArray<Pick<QueueRowSummary, 'seq' | 'ipp_job_id' | 'last_error'>>,
): string {
  if (allDone) return 'Every job completed on the printer.';
  const parts: string[] = [];
  const namesOf = (list: readonly PrintPaperStatus[]) => list.map((p) => p.file).join(', ');
  const idBySeq = new Map((queueRows ?? []).map((r) => [r.seq, r.ipp_job_id ?? null]));
  const errBySeq = new Map((queueRows ?? []).map((r) => [r.seq, r.last_error ?? null]));
  let hasShort = false;

  const cut = papers.filter((p) => p.jobState === 'aborted' || p.jobState === 'canceled' || p.jobState === 'gone' || (p.jobState === 'failed' && p.state === 'unknown'));
  if (cut.length > 0) {
    const states = [...new Set(cut.map((p) => p.jobState))].join('/');
    parts.push(
      `These papers were in a job that did not complete (${states}) and their output is unknown: ${namesOf(cut)}. Re-running edu-ops print apply will not resend them; check the printer and create a new print plan only for papers that did not come out.`,
    );
  }
  const substituted = papers.filter((p) => p.jobState === 'substituted');
  if (substituted.length > 0) {
    parts.push(
      `The printer ignored or substituted requested options (0x0001) for: ${namesOf(substituted)}. These papers are not resent automatically; check the printer and verify supported options before creating a new print plan.`,
    );
  }
  const uncertain = papers.filter((p) => p.jobState === 'uncertain' || p.jobState === 'submitting');
  if (uncertain.length > 0) {
    const short = uncertain.filter((p) => errBySeq.get(p.jobSeq)?.startsWith('completed_short:'));
    const rest = uncertain.filter((p) => !short.includes(p));
    const withId = rest.filter((p) => p.jobState === 'submitting' && idBySeq.get(p.jobSeq) !== null && idBySeq.get(p.jobSeq) !== undefined);
    const withoutId = rest.filter((p) => !withId.includes(p));
    if (short.length > 0) {
      hasShort = true;
      const tags = [...new Set(short.map((p) => errBySeq.get(p.jobSeq)))].join(', ');
      parts.push(
        `These papers finished on the printer with fewer sheets than planned (${tags}): ${namesOf(short)}. Re-running edu-ops print apply without --resend-uncertain will not clear this job or send later queued papers; check the sheets and create a new print plan for what is missing (adding --came-out if using another printer).`,
      );
    }
    if (withId.length > 0) {
      const ids = [...new Set(withId.map((p) => idBySeq.get(p.jobSeq)))].join(', ');
      parts.push(
        `The printer has these papers (job id ${ids}): ${namesOf(withId)}. Do not resend; check the printer and re-run edu-ops print apply without --resend-uncertain to record the outcome.`,
      );
    }
    if (withoutId.length > 0) {
      const names = namesOf(withoutId);
      parts.push(`These papers have an uncertain submission state: ${names}. Check the printer before using --resend-uncertain, which will resend every paper in that job (${names}).`);
    }
  }
  const running = papers.filter((p) => p.jobState === 'submitted');
  if (running.length > 0) {
    parts.push(`These papers are still running on the printer: ${namesOf(running)}. Check edu-ops print status --printer before re-running edu-ops print apply.`);
  }
  const refused = papers.filter((p) => p.jobState === 'failed' && p.state === 'not_sent');
  if (refused.length > 0) {
    parts.push(`These papers were refused before printing: ${namesOf(refused)}. Re-running edu-ops print apply will not resend them; fix the options or printer issue and create a new print plan for them.`);
  }
  const queued = papers.filter((p) => p.jobState === 'queued');
  if (queued.length > 0) {
    const names = namesOf(queued);
    parts.push(
      hasShort
        ? `Remaining unsent papers (${names}) stay queued until the short job above is cleared; do not expect a plain re-run to send them.`
        : parts.length > 0
          ? `Remaining unsent papers (${names}) can be sent by re-running the same edu-ops print apply (completed, refused, cut, and substituted jobs are not resent).`
          : `Run the same edu-ops print apply again to resume sending remaining papers (${names}); completed jobs are never resent.`,
    );
  }
  const partly = papers.filter((p) => p.copies && p.copies.queued > 0 && p.copies.queued < p.copies.total);
  if (partly.length > 0) {
    const counts = partly.map((p) => `${p.file}: ${p.copies!.completed} of ${p.copies!.total} completed, ${p.copies!.queued} not sent yet`).join('; ');
    parts.push(`Copies are separate jobs (${counts}): the copies not sent yet stay in this batch and go out when the same edu-ops print apply gets past the jobs before them, so do not also put them in a new print plan.`);
  }
  return parts.length > 0 ? parts.join(' ') : 'Check edu-ops print status --printer before taking action.';
}
