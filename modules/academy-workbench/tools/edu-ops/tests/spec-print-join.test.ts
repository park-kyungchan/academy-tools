import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import {
  IPP_GET_JOBS,
  IPP_GET_PRINTER_ATTRIBUTES,
  IPP_PRINT_JOB,
  TAG,
  parseIppResponse,
  printJobRequest,
  printPlanSha256,
  type IppTransport,
} from '../src/print.ts';
import {
  buildApplyNextStep,
  buildPrintPlanJobs,
  classifyJobPaperOutcome,
  effectiveFileOptions,
  groupAdjacentPrintFiles,
  type JoinablePrintFile,
} from '../src/print-join.ts';
import { EXIT_OK, EXIT_REFUSED, EXIT_UNAVAILABLE, EduOpsError } from '../src/types.ts';

// Synthetic values only: invented printer hostname, no PC, no network, no host store.
const PRINTER_ENV = { EDU_OPS_PRINT_PRINTER_HOST: 'printer.example' };
const NOW = Date.parse('2031-03-11T01:00:00Z');
const HOST_STORES = ['/var/lib/academy-read/edu-ops-cache.sqlite', '/var/lib/academy-read/edu-ops/edu-ops-cache.sqlite'];
const hostStamp = () => HOST_STORES.map((p) => (existsSync(p) ? `${statSync(p).mtimeMs}:${statSync(p).size}` : 'absent')).join('|');
const HOST_STAMP_AT_LOAD = hostStamp();

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'edu-ops-print-join-'));
  chmodSync(d, 0o700);
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function syntheticPdf(path: string, pages = 1, seed = 0, w = 144, h = 144): void {
  const objs: string[] = [];
  const kids: string[] = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  for (let p = 0; p < pages; p++) {
    const pageNo = 3 + p * 2;
    kids.push(`${pageNo} 0 R`);
    const content = `${((seed + p) % 10) / 10} 0 1 rg ${10 + p * 5} 10 60 60 re f\n`;
    objs[pageNo] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${pageNo + 1} 0 R >>`;
    objs[pageNo + 1] = `<< /Length ${content.length} >>\nstream\n${content}endstream`;
  }
  objs[2] = `<< /Type /Pages /Count ${pages} /Kids [${kids.join(' ')}] >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let n = 1; n < objs.length; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${objs[n]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objs.length; n++) out += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(path, out);
}

function encodeResponse(
  status: number,
  requestId: number,
  groups: Array<{ tag: number; attrs: Array<{ tag: number; name: string; value: string | number }> }>,
): Uint8Array {
  const out: number[] = [2, 0, status >> 8, status & 255, (requestId >>> 24) & 255, (requestId >>> 16) & 255, (requestId >>> 8) & 255, requestId & 255];
  const enc = new TextEncoder();
  for (const g of groups) {
    out.push(g.tag);
    for (const a of g.attrs) {
      const n = enc.encode(a.name);
      const v = typeof a.value === 'number' ? [(a.value >>> 24) & 255, (a.value >>> 16) & 255, (a.value >>> 8) & 255, a.value & 255] : [...enc.encode(a.value)];
      out.push(a.tag, n.length >> 8, n.length & 255, ...n, v.length >> 8, v.length & 255, ...v);
    }
  }
  out.push(3);
  return new Uint8Array(out);
}

interface RecordedJob {
  id: number;
  name: string;
  state: number;
  polls: number;
  docSha: string;
  docPath: string;
  opAttrs: Record<string, Array<string | number>>;
  jobAttrs: Record<string, Array<string | number>>;
  reasons?: string[];
}

interface FakePrinter extends IppTransport {
  jobs: RecordedJob[];
  printJobs: number;
  ops: number[];
  terminalByJob?: Record<number, number | 'gone'>;
  statusByCall?: Record<number, { status: number; unsupported?: string[]; createJob?: boolean; jobState?: number; jobIdOnly?: number }>;
  supportedTrays?: string[];
  dropNext?: boolean;
  busyNext?: number;
  failGetJobs?: 'throw' | number;
  printJobCalls: number;
}

function fakePrinter(): FakePrinter {
  let nextId = 500;
  const p: FakePrinter = {
    jobs: [],
    printJobs: 0,
    ops: [],
    printJobCalls: 0,
    async post(body, documentPath) {
      const req = parseIppResponse(body);
      const op = req.status;
      p.ops.push(op);
      const opAttrs = req.groups.find((g) => g.tag === 1)?.attrs ?? {};
      const jobAttrs = req.groups.find((g) => g.tag === 2)?.attrs ?? {};
      const okOp = { tag: 1, attrs: [{ tag: TAG.charset, name: 'attributes-charset', value: 'utf-8' }] };
      if (op === IPP_GET_PRINTER_ATTRIBUTES) {
        return encodeResponse(0, req.requestId, [okOp, { tag: 4, attrs: [{ tag: TAG.enum, name: 'printer-state', value: 3 }, { tag: TAG.keyword, name: 'printer-state-reasons', value: 'none' }] }]);
      }
      if (op === IPP_GET_JOBS) {
        if (p.failGetJobs === 'throw') throw Object.assign(new Error('printer_unreachable'), { reasonCode: 'printer_unreachable' });
        if (typeof p.failGetJobs === 'number') return encodeResponse(p.failGetJobs, req.requestId, [okOp]);
        const which = String(opAttrs['which-jobs']?.[0] ?? 'not-completed');
        for (const j of p.jobs) {
          if (j.state === 5 && ++j.polls >= 1) {
            const override = p.terminalByJob?.[p.jobs.indexOf(j) + 1];
            if (override === 'gone') j.state = -1;
            else if (typeof override === 'number') {
              j.state = override;
              j.reasons = override === 8 ? ['aborted-by-system'] : override === 7 ? ['job-canceled-by-user'] : undefined;
            } else j.state = 9;
          }
        }
        const list = p.jobs.filter((j) => j.state > 0 && (which === 'completed' ? j.state >= 7 : j.state < 7));
        return encodeResponse(0, req.requestId, [
          okOp,
          ...list.map((j) => ({
            tag: 2,
            attrs: [
              { tag: TAG.integer, name: 'job-id', value: j.id },
              { tag: TAG.enum, name: 'job-state', value: j.state },
              { tag: TAG.name, name: 'job-name', value: j.name },
              ...(j.reasons ?? []).map((r) => ({ tag: TAG.keyword, name: 'job-state-reasons', value: r })),
            ],
          })),
        ]);
      }
      if (op === IPP_PRINT_JOB) {
        p.printJobCalls++;
        if (p.dropNext) {
          p.dropNext = false;
          throw Object.assign(new Error('printer_unreachable'), { reasonCode: 'printer_unreachable' });
        }
        if ((p.busyNext ?? 0) > 0) {
          p.busyNext!--;
          return encodeResponse(0x0507, req.requestId, [okOp]);
        }
        // PWG 5100.7-2023 conformance: supplying both 'media' and 'media-col' MUST be rejected with 0x040e.
        if (jobAttrs.media !== undefined && jobAttrs['media-col'] !== undefined) {
          return encodeResponse(0x040e, req.requestId, [okOp, { tag: 5, attrs: [{ tag: TAG.keyword, name: 'media', value: String(jobAttrs.media[0] ?? '') }] }]);
        }
        const recordJob = (state = 5): RecordedJob => {
          p.printJobs++;
          const docSha = createHash('sha256').update(readFileSync(documentPath!)).digest('hex');
          const job: RecordedJob = { id: ++nextId, name: String(opAttrs['job-name']?.[0]), state, polls: 0, docSha, docPath: documentPath!, opAttrs, jobAttrs };
          p.jobs.push(job);
          return job;
        };
        const forced = p.statusByCall?.[p.printJobCalls];
        if (forced) {
          const groups: Array<{ tag: number; attrs: Array<{ tag: number; name: string; value: string | number }> }> = [okOp];
          if (forced.unsupported?.length) groups.push({ tag: 5, attrs: forced.unsupported.map((u) => ({ tag: 0x10, name: u, value: '' })) });
          if (forced.createJob || forced.status <= 0x00ff) {
            const job = recordJob(forced.jobState ?? 5);
            groups.push({ tag: 2, attrs: [{ tag: TAG.integer, name: 'job-id', value: job.id }, { tag: TAG.enum, name: 'job-state', value: job.state }] });
          } else if (forced.jobIdOnly !== undefined) {
            groups.push({ tag: 2, attrs: [{ tag: TAG.integer, name: 'job-id', value: forced.jobIdOnly }] });
          }
          return encodeResponse(forced.status, req.requestId, groups);
        }
        if (p.supportedTrays && jobAttrs['media-col']) {
          const mc = jobAttrs['media-col'];
          const srcIdx = mc.indexOf('media-source');
          const requestedTray = srcIdx >= 0 ? String(mc[srcIdx + 1] ?? '') : undefined;
          if (requestedTray && !p.supportedTrays.includes(requestedTray)) {
            if (opAttrs['ipp-attribute-fidelity']?.[0] === 1) {
              return encodeResponse(0x040b, req.requestId, [okOp, { tag: 5, attrs: [{ tag: 0x10, name: 'media-col', value: '' }] }]);
            }
            const job = recordJob(5);
            return encodeResponse(0x0001, req.requestId, [
              okOp,
              { tag: 5, attrs: [{ tag: 0x10, name: 'media-col', value: '' }] },
              { tag: 2, attrs: [{ tag: TAG.integer, name: 'job-id', value: job.id }, { tag: TAG.enum, name: 'job-state', value: 5 }] },
            ]);
          }
        }
        const job = recordJob(5);
        return encodeResponse(0, req.requestId, [okOp, { tag: 2, attrs: [{ tag: TAG.integer, name: 'job-id', value: job.id }, { tag: TAG.enum, name: 'job-state', value: 5 }] }]);
      }
      return encodeResponse(0x0501, req.requestId, [{ tag: 1, attrs: [] }]);
    },
  };
  return p;
}

function overrides(store: string, printer: FakePrinter, now = () => NOW): CliRuntimeOverrides {
  return {
    storeDir: store,
    env: { ...PRINTER_ENV },
    now,
    print: { transport: printer, sleep: async () => {}, envFilePath: null, usePdfEnvFile: false, busyBackoffMs: [1, 2], pollIntervalMs: 1, pollTimeoutMs: 60_000 },
  };
}

async function planCli(store: string, printer: FakePrinter, files: string[], extra: string[] = []) {
  const res = await runCli(['print', 'plan', ...files.flatMap((f) => ['--file', f]), ...extra, '--store-dir', store], overrides(store, printer));
  return { res, body: JSON.parse(res.stdout) };
}

async function applyCli(store: string, printer: FakePrinter, planPath: string, sha: string, extra: string[] = []) {
  const res = await runCli(['print', 'apply', '--plan', planPath, '--approve', sha, ...extra, '--store-dir', store], overrides(store, printer));
  return { res, body: JSON.parse(res.stdout) };
}

function makeLegacyPlan(base: string, planPath: string, name = 'legacy-plan.json'): { path: string; sha: string } {
  const legacy = JSON.parse(readFileSync(planPath, 'utf8'));
  delete legacy.jobs;
  legacy.planSha256 = printPlanSha256(legacy);
  const path = join(base, name);
  writeFileSync(path, JSON.stringify(legacy, null, 2));
  return { path, sha: legacy.planSha256 };
}

const pdfImagePages = (p: string): number[] =>
  spawnSync('pdfimages', ['-list', p], { encoding: 'utf8' })
    .stdout.trim()
    .split('\n')
    .slice(2)
    .filter((l) => l.trim().length > 0)
    .map((l) => Number(l.trim().split(/\s+/)[0]));

const pdfPages = (p: string): number => Number(/^Pages:\s+(\d+)/m.exec(spawnSync('pdfinfo', [p], { encoding: 'utf8' }).stdout)?.[1] ?? 0);
const pdfFontCount = (p: string): number => Math.max(0, spawnSync('pdffonts', [p], { encoding: 'utf8' }).stdout.trim().split('\n').length - 2);

describe('edu_ops_print_join_same_option_neighbors', () => {
  test('joins same-option duplex neighbors into one IPP job with blank pages after odd-page docs and 0 fonts', async () => {
    const base = tmp(), store = join(base, 'store'), printer = fakePrinter();
    const files = [
      ['a-1p.pdf', 1, 1],
      ['b-2p.pdf', 2, 2],
      ['c-1p.pdf', 1, 3],
    ].map(([n, pg, s]) => {
      const f = join(base, n as string);
      syntheticPdf(f, pg as number, s as number);
      return f;
    });

    const { res: planRes, body: planBody } = await planCli(store, printer, files);
    expect(planRes.exitCode).toBe(EXIT_OK);
    const plan = planBody.data;
    expect(plan.jobs).toHaveLength(1);
    expect(plan.jobs[0].fileIndices).toEqual([1, 2, 3]);
    expect(plan.jobs[0].joinedPages).toBe(5); // 1 + blank + 2 + 1
    expect(plan.jobs[0].blankPagesAdded).toBe(1);
    expect(plan.jobs[0].sheets).toBe(3);
    expect(existsSync(plan.jobs[0].joinedPath)).toBe(true);
    expect(pdfPages(plan.jobs[0].joinedPath)).toBe(5);
    expect(pdfFontCount(plan.jobs[0].joinedPath)).toBe(0);
    expect(pdfImagePages(plan.jobs[0].joinedPath)).toEqual([1, 3, 4, 5]);

    const { res: applyRes, body: appliedBody } = await applyCli(store, printer, plan.plan, plan.planSha256);
    expect(applyRes.exitCode).toBe(EXIT_OK);
    expect(appliedBody.data.status).toBe('printed');
    expect(printer.printJobs).toBe(1);
    expect(printer.jobs[0]!.docSha).toBe(plan.jobs[0].joinedSha256);
    expect(printer.jobs[0]!.name).toBe(plan.jobs[0].jobName);
    expect(appliedBody.data.jobs).toHaveLength(1);
    expect(appliedBody.data.jobs[0].pages).toBe(5);
  });

  test('pads odd-page docs on two-sided-short-edge, and adds zero blank pages on one-sided', async () => {
    const base = tmp(), store = join(base, 'store'), printer = fakePrinter();
    const [f1, f2, f3] = [
      ['s1.pdf', 3, 1],
      ['s2.pdf', 1, 2],
      ['s3.pdf', 1, 3],
    ].map(([n, pg, s]) => {
      const f = join(base, n as string);
      syntheticPdf(f, pg as number, s as number);
      return f;
    });

    const shortEdge = (await planCli(store, printer, [f1!, f2!], ['--sides', 'two-sided-short-edge'])).body.data;
    expect(shortEdge.jobs).toHaveLength(1);
    expect(shortEdge.jobs[0].joinedPages).toBe(5);
    expect(shortEdge.jobs[0].blankPagesAdded).toBe(1);
    expect(pdfImagePages(shortEdge.jobs[0].joinedPath)).toEqual([1, 2, 3, 5]);

    const oneSided = (await planCli(store, printer, [f1!, f2!, f3!], ['--sides', 'one-sided'])).body.data;
    expect(oneSided.jobs).toHaveLength(1);
    expect(oneSided.jobs[0].joinedPages).toBe(5);
    expect(oneSided.jobs[0].blankPagesAdded).toBe(0);
    expect(pdfImagePages(oneSided.jobs[0].joinedPath)).toEqual([1, 2, 3, 4, 5]);
  });

  test('files with different tray, sides, copies or paper stay their own jobs while batch order holds', async () => {
    const base = tmp(), store = join(base, 'store'), printer = fakePrinter();
    const files = [1, 2, 3, 4, 5].map((n) => {
      const f = join(base, `mix-${n}.pdf`);
      syntheticPdf(f, n % 2 === 1 ? 1 : 2, n);
      return f;
    });
    const fileOptions = [
      { tray: 'tray-1', paper: 'iso_a4_210x297mm' },
      { tray: 'tray-1', paper: 'iso_a4_210x297mm' },
      { tray: 'tray-2', paper: 'iso_a4_210x297mm' },
      { tray: 'tray-1', sides: 'one-sided', copies: 2, paper: 'iso_b5_176x250mm' },
      { tray: 'tray-1', paper: 'iso_a4_210x297mm' },
    ];
    const { res: planRes, body: planBody } = await planCli(store, printer, files, ['--file-options', JSON.stringify(fileOptions)]);
    expect(planRes.exitCode).toBe(EXIT_OK);
    const plan = planBody.data;
    expect(plan.jobs.map((j: { fileIndices: number[] }) => j.fileIndices)).toEqual([[1, 2], [3], [4], [5]]);
    expect(plan.jobs.map((j: { joinedPages: number }) => j.joinedPages)).toEqual([4, 1, 2, 1]);
    expect(plan.jobs.map((j: { blankPagesAdded: number }) => j.blankPagesAdded)).toEqual([1, 0, 0, 0]);

    const { res: applyRes } = await applyCli(store, printer, plan.plan, plan.planSha256);
    expect(applyRes.exitCode).toBe(EXIT_OK);
    expect(printer.printJobs).toBe(4);
    expect(printer.jobs.map((j) => j.docSha)).toEqual(plan.jobs.map((j: { joinedSha256: string }) => j.joinedSha256));
    expect(printer.jobs[0]!.opAttrs['ipp-attribute-fidelity']).toEqual([1]);
    expect(printer.jobs[0]!.jobAttrs.media).toBeUndefined();
    expect(printer.jobs[0]!.jobAttrs['media-col']).toEqual(['', 'media-source', 'tray-1', 'media-size-name', 'iso_a4_210x297mm', '']);
    expect(printer.jobs[1]!.jobAttrs['media-col']).toEqual(['', 'media-source', 'tray-2', 'media-size-name', 'iso_a4_210x297mm', '']);
    expect(printer.jobs[2]!.jobAttrs.sides).toEqual(['one-sided']);
    expect(printer.jobs[2]!.jobAttrs.copies).toEqual([2]);
    expect(printer.jobs[2]!.jobAttrs['media-col']).toEqual(['', 'media-source', 'tray-1', 'media-size-name', 'iso_b5_176x250mm', '']);
    expect(printer.jobs[3]!.jobAttrs.sides).toEqual(['two-sided-long-edge']);
  });

  test('approval planSha256 binds single files, order, options, and the joined file; tampering refuses before IPP', async () => {
    const base = tmp(), store = join(base, 'store'), printer = fakePrinter();
    const f1 = join(base, 'h1.pdf'), f2 = join(base, 'h2.pdf');
    syntheticPdf(f1, 1, 1);
    syntheticPdf(f2, 2, 2);

    const plan = (await planCli(store, printer, [f1, f2], ['--tray', 'tray-1', '--paper', 'iso_a4_210x297mm'])).body.data;
    const rawPlan = JSON.parse(readFileSync(plan.plan, 'utf8'));
    const opsBefore = printer.ops.length;

    const tamperCases: Array<[string, (p: any) => void]> = [
      ['joinedSha256', (p) => { p.jobs[0].joinedSha256 = '0'.repeat(64); }],
      ['fileIndices', (p) => { p.jobs[0].fileIndices = [2, 1]; }],
      ['tray', (p) => { p.jobs[0].options.tray = 'tray-2'; }],
      ['paper', (p) => { p.jobs[0].options.paper = 'na_letter_8.5x11in'; }],
      ['strip-jobs', (p) => { delete p.jobs; }],
      ['swap-files', (p) => { p.files = [p.files[1], p.files[0]]; }],
    ];
    for (const [label, mutate] of tamperCases) {
      const copy = structuredClone(rawPlan);
      mutate(copy);
      const tamperedPath = join(base, `tampered-${label}.json`);
      writeFileSync(tamperedPath, JSON.stringify(copy, null, 2));
      const { res, body } = await applyCli(store, printer, tamperedPath, plan.planSha256);
      expect(res.exitCode).toBe(EXIT_REFUSED);
      expect(body.reasonCode).toBe('approval_plan_mismatch');
    }

    writeFileSync(plan.jobs[0].joinedPath, readFileSync(f1));
    const diskTampered = await applyCli(store, printer, plan.plan, plan.planSha256);
    expect(diskTampered.res.exitCode).toBe(EXIT_REFUSED);
    expect(diskTampered.body.reasonCode).toBe('print_raster_changed');
    expect(printer.ops.length).toBe(opsBefore);
    expect(printer.printJobs).toBe(0);
  });

  test('edge cases: even-then-odd, single file skips pdfunite, blank inherits page size, per-file color splits, and copies > 1 stay separate jobs', async () => {
    const base = tmp(), store = join(base, 'store'), printer = fakePrinter();
    const evenDoc = join(base, 'even-2p.pdf'), oddDoc = join(base, 'odd-1p.pdf');
    syntheticPdf(evenDoc, 2, 10, 144, 216);
    syntheticPdf(oddDoc, 1, 11, 216, 288);

    const evenFirst = (await planCli(store, printer, [evenDoc, oddDoc])).body.data;
    expect(evenFirst.jobs[0].joinedPages).toBe(3);
    expect(evenFirst.jobs[0].blankPagesAdded).toBe(0);

    const oddFirst = (await planCli(store, printer, [oddDoc, evenDoc])).body.data;
    expect(oddFirst.jobs[0].joinedPages).toBe(4);
    expect(oddFirst.jobs[0].blankPagesAdded).toBe(1);
    expect(spawnSync('pdfinfo', ['-f', '2', '-l', '2', oddFirst.jobs[0].joinedPath], { encoding: 'utf8' }).stdout).toMatch(/Page\s+2 size:\s+216 x 288 pts/);

    const solo = (await planCli(store, printer, [oddDoc])).body.data;
    expect(solo.jobs[0].joinedPath).toBe(solo.files[0].rasterPath);
    expect(solo.jobs[0].joinedSha256).toBe(solo.files[0].rasterSha256);

    const colorSplit = (await planCli(store, printer, [oddDoc, evenDoc], ['--file-options', JSON.stringify([{}, { color: 'monochrome' }])])).body.data;
    expect(colorSplit.jobs).toHaveLength(2);
    expect(spawnSync('pdfimages', ['-list', colorSplit.jobs[1].joinedPath], { encoding: 'utf8' }).stdout.trim().split('\n')[2]!.trim().split(/\s+/)[5]).toBe('gray');

    // Note 4: copies > 1 files stay separate jobs (no unbacked copyOrder claim, order stays A A B B).
    const multiCopy = (await planCli(store, printer, [oddDoc, evenDoc], ['--copies', '2'])).body.data;
    expect(multiCopy.jobs).toHaveLength(2);
    expect(multiCopy.jobs.map((j: { fileIndices: number[] }) => j.fileIndices)).toEqual([[1], [2]]);
    expect(multiCopy.jobs[0].blankPagesAdded).toBe(0);
    expect(multiCopy.jobs[0].copyOrder).toBeUndefined();
    expect(multiCopy.nextStep).not.toMatch(/collated/i);
  });

  test('groupAdjacentPrintFiles respects direct per-file fields, maxBytes split, and keeps copies > 1 separate', () => {
    const defaults = { sides: 'two-sided-long-edge' as const, color: 'color' as const, copies: 1 };
    const mk = (index: number, rasterBytes: number, extra: Partial<JoinablePrintFile> = {}): JoinablePrintFile => ({
      index, sha256: String(index).repeat(64).slice(0, 64), pages: 1, sheets: 1, rasterPath: `/synthetic/${index}.pdf`,
      rasterSha256: String(index + 1).repeat(64).slice(0, 64), rasterBytes, rasterPages: 1, jobName: `edu-ops-0123456789ab-${index}`, ...extra,
    });
    const files = [
      mk(1, 1000, { sides: 'two-sided-long-edge', copies: 1 }),
      mk(2, 1000, { sides: 'two-sided-long-edge', copies: 1 }),
      mk(3, 1000, { sides: 'one-sided', copies: 2 }),
      mk(4, 1000, { sides: 'one-sided', copies: 2 }),
      mk(5, 1000, { sides: 'two-sided-long-edge', copies: 1 }),
    ];
    expect(effectiveFileOptions(defaults, files[2]!).sides).toBe('one-sided');
    expect(effectiveFileOptions(defaults, files[2]!).copies).toBe(2);
    expect(groupAdjacentPrintFiles(files, defaults, 64 * 1024 * 1024).map((g) => g.files.map((f) => f.index))).toEqual([[1, 2], [3], [4], [5]]);
    expect(groupAdjacentPrintFiles([mk(1, 20_000), mk(2, 20_000), mk(3, 20_000)], defaults, 35_000).map((g) => g.files.map((f) => f.index))).toEqual([[1], [2], [3]]);
    expect(typeof buildPrintPlanJobs).toBe('function');
  });

  test('legacy plan JSON applies cleanly, and invalid tray/paper/file-options refuse', async () => {
    const base = tmp(), store = join(base, 'store'), printer = fakePrinter();
    const f1 = join(base, 'leg-1.pdf');
    syntheticPdf(f1, 1, 5);
    for (const [args, code] of [
      [['--tray', 'bad tray;rm'], 'print_tray_invalid'],
      [['--paper', '../a4'], 'print_paper_invalid'],
      [['--file-options', 'not-json'], 'print_file_options_invalid'],
      [['--file-options', '[{},{}]'], 'print_file_options_invalid'],
      [['--file-options', '[{"unknown":1}]'], 'print_file_options_invalid'],
    ] as Array<[string[], string]>) {
      const r = await planCli(store, printer, [f1], args);
      expect(r.res.exitCode).toBe(EXIT_REFUSED);
      expect(r.body.reasonCode).toBe(code);
    }
    const planned = (await planCli(store, printer, [f1])).body.data;
    const legacy = makeLegacyPlan(base, planned.plan);
    const applied = await applyCli(store, printer, legacy.path, legacy.sha);
    expect(applied.res.exitCode).toBe(EXIT_OK);
    expect(applied.body.data.status).toBe('printed');
    expect(printer.printJobs).toBe(1);
  });

  test('cut in a joined job (aborted/canceled/gone) reports per-paper outcomes, never resends cut papers, and status lists member files', async () => {
    const base = tmp(), store = join(base, 'store'), printer = fakePrinter();
    const files = [1, 2, 3, 4, 5, 6].map((n) => {
      const f = join(base, `paper-${n}.pdf`);
      syntheticPdf(f, 1, n);
      return f;
    });
    const fileOptions = [{ sides: 'one-sided' }, {}, {}, {}, {}, { sides: 'one-sided' }];
    const plan = (await planCli(store, printer, files, ['--file-options', JSON.stringify(fileOptions)])).body.data;
    expect(plan.jobs.map((j: { fileIndices: number[] }) => j.fileIndices)).toEqual([[1], [2, 3, 4, 5], [6]]);

    printer.terminalByJob = { 1: 9, 2: 8 };
    const applied = (await applyCli(store, printer, plan.plan, plan.planSha256)).body.data;
    expect(applied.status).toBe('incomplete');
    expect(applied.stoppedAt).toEqual({ reasonCode: 'print_job_aborted', seq: 2 });
    expect(applied.papers).toEqual([
      { fileIndex: 1, file: 'paper-1.pdf', jobSeq: 1, jobState: 'completed', state: 'completed', printed: 'yes', resentOnResume: false },
      { fileIndex: 2, file: 'paper-2.pdf', jobSeq: 2, jobState: 'aborted', state: 'unknown', printed: 'unknown', resentOnResume: false },
      { fileIndex: 3, file: 'paper-3.pdf', jobSeq: 2, jobState: 'aborted', state: 'unknown', printed: 'unknown', resentOnResume: false },
      { fileIndex: 4, file: 'paper-4.pdf', jobSeq: 2, jobState: 'aborted', state: 'unknown', printed: 'unknown', resentOnResume: false },
      { fileIndex: 5, file: 'paper-5.pdf', jobSeq: 2, jobState: 'aborted', state: 'unknown', printed: 'unknown', resentOnResume: false },
      { fileIndex: 6, file: 'paper-6.pdf', jobSeq: 3, jobState: 'queued', state: 'not_sent', printed: 'no', resentOnResume: true },
    ]);
    for (const name of ['paper-2.pdf', 'paper-3.pdf', 'paper-4.pdf', 'paper-5.pdf']) expect(applied.nextStep).toContain(name);
    expect(applied.nextStep).toMatch(/not resend/i);
    expect(applied.nextStep).toMatch(/check the printer/i);

    const st = JSON.parse((await runCli(['print', 'status', '--store-dir', store, '--batch', plan.planSha256], overrides(store, printer))).stdout).data;
    expect(st.batches[0].jobs[1].files).toEqual(['paper-2.pdf', 'paper-3.pdf', 'paper-4.pdf', 'paper-5.pdf']);
    expect(st.batches[0].papers).toEqual(applied.papers);

    const rerun = (await applyCli(store, printer, plan.plan, plan.planSha256)).body.data;
    expect(printer.printJobs).toBe(3);
    expect(rerun.status).toBe('incomplete');
    expect(rerun.papers.map((p: { state: string }) => p.state)).toEqual(['completed', 'unknown', 'unknown', 'unknown', 'unknown', 'completed']);
    expect(rerun.nextStep).not.toMatch(/run the same edu-ops print apply again to resume/i);

    for (const [terminal, expectedReason, expectedState] of [
      [7, 'print_job_canceled', 'canceled'],
      ['gone', 'print_job_gone', 'gone'],
    ] as const) {
      const b2 = tmp(), s2 = join(b2, 'store'), p2 = fakePrinter();
      p2.terminalByJob = { 1: terminal };
      const a = join(b2, 'cut-a.pdf'), b = join(b2, 'cut-b.pdf');
      syntheticPdf(a, 1, 21);
      syntheticPdf(b, 1, 22);
      const pl = (await planCli(s2, p2, [a, b])).body.data;
      const ap = (await applyCli(s2, p2, pl.plan, pl.planSha256)).body.data;
      expect(ap.stoppedAt).toEqual({ reasonCode: expectedReason, seq: 1 });
      expect(ap.papers.map((p: { jobState: string; state: string }) => [p.jobState, p.state])).toEqual([[expectedState, 'unknown'], [expectedState, 'unknown']]);
      expect(ap.nextStep).toContain('cut-a.pdf');
      expect(ap.nextStep).toContain('cut-b.pdf');
      expect(ap.nextStep).toMatch(/not resend/i);
    }
  });

  test('printJobRequest obeys PWG 5100.7 media vs media-col mutual exclusion and sets ipp-attribute-fidelity=true', () => {
    const uri = 'ipp://printer.example:631/ipp/print';
    const baseOpts = { sides: 'two-sided-long-edge' as const, color: 'color' as const, copies: 1 };

    const rNone = parseIppResponse(printJobRequest(uri, 'j-none', baseOpts));
    expect(rNone.groups[0]!.attrs['ipp-attribute-fidelity']).toEqual([1]);
    expect(rNone.groups[1]!.attrs.media).toBeUndefined();
    expect(rNone.groups[1]!.attrs['media-col']).toBeUndefined();

    const rPaper = parseIppResponse(printJobRequest(uri, 'j-paper', { ...baseOpts, paper: 'iso_a4_210x297mm' }));
    expect(rPaper.groups[1]!.attrs.media).toEqual(['iso_a4_210x297mm']);
    expect(rPaper.groups[1]!.attrs['media-col']).toBeUndefined();

    const rTray = parseIppResponse(printJobRequest(uri, 'j-tray', { ...baseOpts, tray: 'tray-2' }));
    expect(rTray.groups[1]!.attrs.media).toBeUndefined();
    expect(rTray.groups[1]!.attrs['media-col']).toEqual(['', 'media-source', 'tray-2', '']);

    const rBoth = parseIppResponse(printJobRequest(uri, 'j-both', { ...baseOpts, tray: 'tray-1', paper: 'iso_a4_210x297mm' }));
    expect(rBoth.groups[1]!.attrs.media).toBeUndefined();
    expect(rBoth.groups[1]!.attrs['media-col']).toEqual(['', 'media-source', 'tray-1', 'media-size-name', 'iso_a4_210x297mm', '']);
  });

  test('unsupported options refused (0x040b) stay not_sent and are never auto-resent; 0x0001 stops batch without reporting printed', async () => {
    const baseA = tmp(), storeA = join(baseA, 'store'), printerA = fakePrinter();
    printerA.supportedTrays = ['tray-1', 'tray-2'];
    const fa1 = join(baseA, 'f1.pdf'), fa2 = join(baseA, 'f2.pdf');
    syntheticPdf(fa1, 1, 31);
    syntheticPdf(fa2, 1, 32);
    const planA = (await planCli(storeA, printerA, [fa1, fa2], ['--file-options', JSON.stringify([{ tray: 'tray-9' }, { tray: 'tray-1' }])])).body.data;
    const applyA = (await applyCli(storeA, printerA, planA.plan, planA.planSha256)).body.data;
    expect(applyA.status).toBe('incomplete');
    expect(applyA.stoppedAt).toEqual({ reasonCode: 'printer_refused', seq: 1 });
    expect(printerA.printJobs).toBe(0);
    expect(applyA.jobs[0].state).toBe('failed');
    expect(applyA.jobs[0].lastError).toContain('ipp_0x040b');
    expect(applyA.papers).toEqual([
      { fileIndex: 1, file: 'f1.pdf', jobSeq: 1, jobState: 'failed', state: 'not_sent', printed: 'no', resentOnResume: false },
      { fileIndex: 2, file: 'f2.pdf', jobSeq: 2, jobState: 'queued', state: 'not_sent', printed: 'no', resentOnResume: true },
    ]);
    // Re-running apply does NOT resend failed Job 1 (only sends queued Job 2).
    const callsBefore = printerA.printJobCalls;
    const rerunA = (await applyCli(storeA, printerA, planA.plan, planA.planSha256)).body.data;
    expect(printerA.printJobCalls).toBe(callsBefore + 1);
    expect(rerunA.jobs[0].state).toBe('failed');
    expect(rerunA.jobs[1].state).toBe('completed');

    // Non-conforming printer answering 0x0001 (joined and legacy) stops batch and never reports printed.
    const baseB = tmp(), storeB = join(baseB, 'store'), printerB = fakePrinter();
    printerB.statusByCall = { 1: { status: 0x0001, unsupported: ['media-col'], createJob: true } };
    const fb = [1, 2, 3].map((n) => {
      const f = join(baseB, `sub-${n}.pdf`);
      syntheticPdf(f, 1, 40 + n);
      return f;
    });
    const planB = (await planCli(storeB, printerB, fb, ['--file-options', JSON.stringify([{ tray: 'tray-9' }, { tray: 'tray-9' }, { tray: 'tray-1' }])])).body.data;
    const applyB = (await applyCli(storeB, printerB, planB.plan, planB.planSha256)).body.data;
    expect(applyB.stoppedAt).toEqual({ reasonCode: 'printer_attributes_substituted', seq: 1 });
    expect(applyB.jobs[0].state).toBe('substituted');
    expect(applyB.jobs[0].lastError).toContain('ipp_0x0001:media-col');
    expect(applyB.papers.map((p: { state: string }) => p.state)).toEqual(['unknown', 'unknown', 'not_sent']);
    const rerunB = (await applyCli(storeB, printerB, planB.plan, planB.planSha256)).body.data;
    expect(printerB.printJobs).toBe(2);
    expect(rerunB.status).toBe('incomplete');

    const baseC = tmp(), storeC = join(baseC, 'store'), printerC = fakePrinter();
    printerC.statusByCall = { 1: { status: 0x0001, unsupported: ['sides'], createJob: true } };
    const fc1 = join(baseC, 'leg-sub.pdf');
    syntheticPdf(fc1, 1, 51);
    const legC = makeLegacyPlan(baseC, (await planCli(storeC, printerC, [fc1])).body.data.plan, 'legacy-sub.json');
    const applyC = (await applyCli(storeC, printerC, legC.path, legC.sha)).body.data;
    expect(applyC.stoppedAt).toEqual({ reasonCode: 'printer_attributes_substituted', seq: 1 });
    expect(applyC.jobs[0].state).toBe('substituted');
  });

  test('0x0508 job-canceled and errors with job-id or 5xx stay unknown, keep job-id, and never resend on rerun (joined and legacy)', async () => {
    // Direct classifier & nextStep invariants (even for legacy/old DB rows in state 'failed').
    expect(classifyJobPaperOutcome('failed', 0x0508, 'ipp_0x0508')).toEqual({ state: 'unknown', printed: 'unknown', resentOnResume: false });
    expect(classifyJobPaperOutcome('failed', 0x0504, 'ipp_0x0504')).toEqual({ state: 'unknown', printed: 'unknown', resentOnResume: false });
    expect(classifyJobPaperOutcome('failed', 0x040b, 'ipp_0x040b', 501)).toEqual({ state: 'unknown', printed: 'unknown', resentOnResume: false });
    expect(classifyJobPaperOutcome('failed', 0x040b, 'ipp_0x040b', null)).toEqual({ state: 'not_sent', printed: 'no', resentOnResume: false });
    const oldRowNext = buildApplyNextStep(
      [
        { fileIndex: 1, file: 'a.pdf', jobSeq: 1, jobState: 'failed', state: 'unknown', printed: 'unknown', resentOnResume: false },
        { fileIndex: 2, file: 'b.pdf', jobSeq: 1, jobState: 'failed', state: 'unknown', printed: 'unknown', resentOnResume: false },
      ],
      false,
    );
    expect(oldRowNext).not.toMatch(/refused before printing/i);
    expect(oldRowNext).toMatch(/unknown/i);
    expect(oldRowNext).toMatch(/not resend/i);

    // Joined job: printer creates job (returns job-id) and answers 0x0508 server-error-job-canceled while transmitting.
    const base = tmp(), store = join(base, 'store'), printer = fakePrinter();
    printer.statusByCall = { 1: { status: 0x0508, createJob: true, jobState: 7 } };
    const f1 = join(base, 'c508-a.pdf'), f2 = join(base, 'c508-b.pdf');
    syntheticPdf(f1, 1, 71);
    syntheticPdf(f2, 1, 72);
    const plan = (await planCli(store, printer, [f1, f2])).body.data;
    const first = (await applyCli(store, printer, plan.plan, plan.planSha256)).body.data;
    expect(first.status).toBe('incomplete');
    expect(first.stoppedAt).toEqual({ reasonCode: 'print_job_canceled', seq: 1 });
    expect(first.jobs[0].state).toBe('canceled');
    expect(first.jobs[0].ippJobId).toBe(printer.jobs[0]!.id);
    expect(first.papers).toEqual([
      { fileIndex: 1, file: 'c508-a.pdf', jobSeq: 1, jobState: 'canceled', state: 'unknown', printed: 'unknown', resentOnResume: false },
      { fileIndex: 2, file: 'c508-b.pdf', jobSeq: 1, jobState: 'canceled', state: 'unknown', printed: 'unknown', resentOnResume: false },
    ]);
    expect(first.nextStep).toContain('c508-a.pdf');
    expect(first.nextStep).toContain('c508-b.pdf');
    expect(first.nextStep).toMatch(/not resend/i);
    expect(first.nextStep).not.toMatch(/refused before printing/i);
    // Rerun (with or without --resend-uncertain) MUST NOT send a second Print-Job.
    await applyCli(store, printer, plan.plan, plan.planSha256);
    await applyCli(store, printer, plan.plan, plan.planSha256, ['--resend-uncertain']);
    expect(printer.printJobCalls).toBe(1);

    // Legacy plan with 0x0508 after job creation also keeps job-id and never resends on rerun.
    const baseL = tmp(), storeL = join(baseL, 'store'), printerL = fakePrinter();
    printerL.statusByCall = { 1: { status: 0x0508, createJob: true, jobState: 7 } };
    const fl = join(baseL, 'leg-508.pdf');
    syntheticPdf(fl, 1, 73);
    const leg = makeLegacyPlan(baseL, (await planCli(storeL, printerL, [fl])).body.data.plan, 'legacy-508.json');
    const firstL = (await applyCli(storeL, printerL, leg.path, leg.sha)).body.data;
    expect(firstL.jobs[0].state).toBe('canceled');
    expect(firstL.jobs[0].ippJobId).toBe(printerL.jobs[0]!.id);
    expect(firstL.papers[0].printed).toBe('unknown');
    await applyCli(storeL, printerL, leg.path, leg.sha);
    expect(printerL.printJobCalls).toBe(1);

    // Error with job-id (e.g. 0x0400 with job-id) or 5xx (0x0504) becomes uncertain, keeps job-id, never auto-resends.
    for (const status of [0x0400, 0x0504]) {
      const b2 = tmp(), s2 = join(b2, 'store'), p2 = fakePrinter();
      p2.statusByCall = { 1: { status, jobIdOnly: 777 } };
      const g1 = join(b2, `err-${status}-a.pdf`), g2 = join(b2, `err-${status}-b.pdf`);
      syntheticPdf(g1, 1, 74);
      syntheticPdf(g2, 1, 75);
      const pl = (await planCli(s2, p2, [g1, g2])).body.data;
      const ap = (await applyCli(s2, p2, pl.plan, pl.planSha256)).body.data;
      expect(ap.stoppedAt).toEqual({ reasonCode: 'print_job_uncertain', seq: 1 });
      expect(ap.jobs[0].state).toBe('uncertain');
      expect(ap.jobs[0].ippJobId).toBe(777);
      expect(ap.papers.map((p: { printed: string }) => p.printed)).toEqual(['unknown', 'unknown']);
      const rerun = (await applyCli(s2, p2, pl.plan, pl.planSha256)).body.data;
      expect(rerun.stoppedAt).toEqual({ reasonCode: 'print_job_uncertain', seq: 1 });
      expect(p2.printJobCalls).toBe(1);
    }
  });

  test('uncertain job names all papers, stays unknown after --resend-uncertain busy/raster-changed, and Get-Jobs error still returns papers[]', async () => {
    const base = tmp(), store = join(base, 'store'), printer = fakePrinter();
    const f1 = join(base, 'u-a.pdf'), f2 = join(base, 'u-b.pdf');
    syntheticPdf(f1, 1, 81);
    syntheticPdf(f2, 1, 82);
    const plan = (await planCli(store, printer, [f1, f2])).body.data;

    printer.dropNext = true;
    await applyCli(store, printer, plan.plan, plan.planSha256);
    const unc = (await applyCli(store, printer, plan.plan, plan.planSha256)).body.data;
    expect(unc.stoppedAt).toEqual({ reasonCode: 'print_job_uncertain', seq: 1 });
    expect(unc.papers.map((p: { state: string }) => p.state)).toEqual(['unknown', 'unknown']);
    expect(unc.nextStep).toContain('--resend-uncertain');
    expect(unc.nextStep).toContain('u-a.pdf');
    expect(unc.nextStep).toContain('u-b.pdf');

    // Note 1: after --resend-uncertain, hitting printer_busy keeps state 'uncertain' and papers 'unknown' (never 'not_sent').
    printer.busyNext = 10;
    const busyRes = (await applyCli(store, printer, plan.plan, plan.planSha256, ['--resend-uncertain'])).body.data;
    expect(busyRes.stoppedAt).toEqual({ reasonCode: 'printer_busy', seq: 1 });
    expect(busyRes.jobs[0].state).toBe('uncertain');
    expect(busyRes.papers.map((p: { state: string; printed: string }) => [p.state, p.printed])).toEqual([['unknown', 'unknown'], ['unknown', 'unknown']]);

    // Note 1 (raster changed on --resend-uncertain): also stays 'uncertain' / 'unknown'.
    printer.busyNext = 0;
    writeFileSync(plan.jobs[0].joinedPath, readFileSync(f1));
    const changedRes = (await applyCli(store, printer, plan.plan, plan.planSha256, ['--resend-uncertain'])).body.data;
    expect(changedRes.stoppedAt).toEqual({ reasonCode: 'print_raster_changed', seq: 1 });
    expect(changedRes.jobs[0].state).toBe('uncertain');
    expect(changedRes.papers.map((p: { state: string; printed: string }) => [p.state, p.printed])).toEqual([['unknown', 'unknown'], ['unknown', 'unknown']]);

    // Note 3: Get-Jobs failure while polling returns papers[] and stoppedAt instead of throwing out of runPrintApply.
    const b3 = tmp(), s3 = join(b3, 'store'), p3 = fakePrinter();
    const g1 = join(b3, 'poll-a.pdf'), g2 = join(b3, 'poll-b.pdf');
    syntheticPdf(g1, 1, 83);
    syntheticPdf(g2, 1, 84);
    const pl3 = (await planCli(s3, p3, [g1, g2])).body.data;
    p3.failGetJobs = 'throw';
    const pollErr = await applyCli(s3, p3, pl3.plan, pl3.planSha256);
    expect(pollErr.res.exitCode).toBe(EXIT_OK);
    expect(pollErr.body.data.status).toBe('incomplete');
    expect(pollErr.body.data.stoppedAt).toEqual({ reasonCode: 'printer_unreachable', seq: 1 });
    expect(pollErr.body.data.papers.map((p: { state: string }) => p.state)).toEqual(['unknown', 'unknown']);
    expect(pollErr.body.data.nextStep).toContain('poll-a.pdf');
    expect(hostStamp()).toBe(HOST_STAMP_AT_LOAD);
  });

  test('scp copy failure on a fresh job ends as failed / not_sent; post-command print_pc_unreachable and uncertain jobs stay unclear', async () => {
    const b1 = tmp(), s1 = join(b1, 'store'), p1 = fakePrinter();
    const f1 = join(b1, 'scp-fail.pdf');
    syntheticPdf(f1, 1, 91);
    const pl1 = (await planCli(s1, p1, [f1])).body.data;
    const origPost1 = p1.post.bind(p1);
    p1.post = async (body, docPath) => {
      if (parseIppResponse(body).status === IPP_PRINT_JOB) {
        throw new EduOpsError(EXIT_UNAVAILABLE, 'system_error', 'print_pc_unreachable', ['scp', 'pc_cleanup:removed'], 'Copying the document to the PC failed (scp).');
      }
      return origPost1(body, docPath);
    };
    const r1 = (await applyCli(s1, p1, pl1.plan, pl1.planSha256)).body.data;
    expect(r1.status).toBe('incomplete');
    expect(r1.stoppedAt).toEqual({ reasonCode: 'print_pc_unreachable', seq: 1 });
    expect(r1.jobs[0]).toMatchObject({ state: 'failed', lastError: 'print_pc_unreachable:scp', ippJobId: null });
    expect(r1.papers).toMatchObject([{ fileIndex: 1, jobState: 'failed', state: 'not_sent', printed: 'no', resentOnResume: false }]);
    expect(classifyJobPaperOutcome('failed', null, 'print_pc_unreachable:scp', null)).toEqual({ state: 'not_sent', printed: 'no', resentOnResume: false });

    const b2 = tmp(), s2 = join(b2, 'store'), p2 = fakePrinter();
    const f2 = join(b2, 'ipp-drop.pdf');
    syntheticPdf(f2, 1, 92);
    const pl2 = (await planCli(s2, p2, [f2])).body.data;
    const origPost2 = p2.post.bind(p2);
    p2.post = async (body, docPath) => {
      if (parseIppResponse(body).status === IPP_PRINT_JOB) {
        throw new EduOpsError(EXIT_UNAVAILABLE, 'system_error', 'print_pc_unreachable', ['ipp', 'no_answer', 'pc_cleanup:removed'], 'The printer gave no IPP answer through the PC.');
      }
      return origPost2(body, docPath);
    };
    const r2 = (await applyCli(s2, p2, pl2.plan, pl2.planSha256)).body.data;
    expect(r2.status).toBe('incomplete');
    expect(r2.stoppedAt).toEqual({ reasonCode: 'print_pc_unreachable', seq: 1 });
    expect(r2.jobs[0]).toMatchObject({ state: 'submitting', lastError: 'print_pc_unreachable:no_answer' });
    expect(r2.papers).toMatchObject([{ fileIndex: 1, jobState: 'submitting', state: 'unknown', printed: 'unknown', resentOnResume: false }]);

    // Previously uncertain job whose scp fails stays unclear (never becomes failed / not_sent).
    p2.post = async (body, docPath) => {
      if (parseIppResponse(body).status === IPP_PRINT_JOB) {
        throw new EduOpsError(EXIT_UNAVAILABLE, 'system_error', 'print_pc_unreachable', ['scp', 'pc_cleanup:removed'], 'Copying the document to the PC failed (scp).');
      }
      return origPost2(body, docPath);
    };
    const r3 = (await applyCli(s2, p2, pl2.plan, pl2.planSha256, ['--resend-uncertain'])).body.data;
    expect(r3.jobs[0].state).toBe('submitting');
    expect(r3.papers).toMatchObject([{ fileIndex: 1, state: 'unknown', printed: 'unknown', resentOnResume: false }]);
    expect(hostStamp()).toBe(HOST_STAMP_AT_LOAD);
  });
});
