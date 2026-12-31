import { expect } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.ts';
import { SETTLE_NOT_FOUND_AFTER_MS } from '../src/attempt-ledger.ts';
import { EXIT_OK } from '../src/types.ts';
import {
  ALIM_KEY, BASE_TIME, DATE, PAPER_NO, POOL_NO, REPORT_SEQ, STUDENT, ledgerPathOf, readServer, worldOverrides,
  type KillPoint, type Send, type ServerOptions,
} from './send-attempts-world.ts';

/** The runs and the five jobs of the send attempts, for the test files of specs/edu-ops/send-attempts.md. */
const DRIVER = join(import.meta.dir, 'send-attempts-driver.ts');
const dirs: string[] = [];
/** For `afterAll` of the test file. */
export const removeDirs = (): void => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
};
export const newDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'edu-ops-send-attempts-'));
  dirs.push(dir);
  return dir;
};

export type Json = Record<string, any>;
export async function run(dir: string, argv: string[], opts: ServerOptions = {}, afterMs = 0): Promise<{ exitCode: number; body: Json; raw: string }> {
  const out = await runCli(argv, worldOverrides(dir, opts, BASE_TIME + afterMs));
  return { exitCode: out.exitCode, body: JSON.parse(out.stdout) as Json, raw: out.stdout };
}
/** Two at a time: the tests stand side by side, a small machine does not. */
let running = 0;
/** The run in a process of its own, killed with SIGKILL at the point. */
export async function runKilled(dir: string, argv: string[], kill: KillPoint, afterMs = 0): Promise<void> {
  while (running >= 2) await Bun.sleep(20);
  running += 1;
  try {
    const child = Bun.spawn([process.execPath, DRIVER, dir, kill, String(BASE_TIME + afterMs), ...argv], { stdout: 'ignore', stderr: 'pipe' });
    const errors = await new Response(child.stderr).text();
    await child.exited;
    expect({ signal: child.signalCode, errors }).toEqual({ signal: 'SIGKILL', errors: '' });
  } finally {
    running -= 1;
  }
}
export const records = (dir: string): Json[] =>
  existsSync(ledgerPathOf(dir)) ? readFileSync(ledgerPathOf(dir), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Json) : [];

export interface Prepared { dir: string; plan: string; save: string[]; reconcile: string[] }
export interface Job { send: Send; key: string; repeated: string; prepare: (dir: string) => Promise<Prepared> }

async function planned(dir: string, plan: string, argv: string[]): Promise<string> {
  const { exitCode, body } = await run(dir, argv);
  expect({ exitCode, reasonCode: body.reasonCode }).toEqual({ exitCode: EXIT_OK, reasonCode: undefined });
  expect(existsSync(plan)).toBe(true);
  return body.data.planSha256 as string;
}
async function draft(dir: string, items: Json[]): Promise<string> {
  const [candidates, out] = [join(dir, 'candidates.json'), join(dir, 'draft.json')];
  writeFileSync(candidates, JSON.stringify(items));
  const made = await run(dir, ['exam', 'draft', '--test-name', 'Synthetic Exam', '--test-gubun', '1161', '--candidates', candidates, '--preserve-order', '--out', out]);
  expect(made.exitCode).toBe(EXIT_OK);
  return out;
}
const item = (i: number, type: string, points: number): Json => ({ key: String(300001 + i), outerLectureKey: String(500300001 + i), type, unitName: `Unit ${i % 3}`, difficulty: '2', points });
const paperItems = (): Json[] => Array.from({ length: 4 }, (_, i) => item(i, 'obj', 25));
/** 30 rows: also the proof of R9 that a pool of another count than 24 goes the whole way. */
const poolItems = (): Json[] => Array.from({ length: 30 }, (_, i) => item(i, i < 25 ? 'sbj' : 'des', i < 20 ? 3 : 4));

export const JOBS: Record<string, Job> = {
  'studyreport save': {
    send: 'report', key: REPORT_SEQ, repeated: 'approval_already_used',
    prepare: async (dir) => {
      const [plan, input] = [join(dir, 'report-plan.json'), join(dir, 'report-input.json')];
      writeFileSync(input, JSON.stringify({ clg_name_out: 'Synthetic Academy Branch' }));
      const sha = await planned(dir, plan, ['studyreport', 'plan', '--date', DATE, '--student', STUDENT.key, '--total-eval', 'A', '--report-input', input, '--out', plan]);
      return { dir, plan, save: ['studyreport', 'save', '--plan', plan, '--approve', sha], reconcile: ['studyreport', 'reconcile', '--date', DATE, '--student', STUDENT.key] };
    },
  },
  'exam save': {
    send: 'paper', key: PAPER_NO, repeated: 'exam_paper_already_saved',
    prepare: async (dir) => {
      const [plan, file] = [join(dir, 'save-plan.json'), await draft(dir, paperItems())];
      const sha = await planned(dir, plan, ['exam', 'save', '--draft', file, '--dry-run', '--plan-out', plan]);
      return { dir, plan, save: ['exam', 'save', '--draft', file, '--plan', plan, '--approve', sha], reconcile: ['exam', 'reconcile', '--plan', plan] };
    },
  },
  'exam pool-save': {
    send: 'pool', key: POOL_NO, repeated: 'exam_pool_already_saved',
    prepare: async (dir) => {
      const [plan, file] = [join(dir, 'pool-plan.json'), await draft(dir, poolItems())];
      const args = ['exam', 'pool-save', '--draft', file, '--title2', 'Synthetic Units'];
      const sha = await planned(dir, plan, [...args, '--dry-run', '--plan-out', plan]);
      return { dir, plan, save: [...args, '--plan', plan, '--dispatch-out', join(dir, 'dispatch.json'), '--approve', sha], reconcile: ['exam', 'reconcile', '--plan', plan] };
    },
  },
  'exam assign': {
    send: 'assign', key: PAPER_NO, repeated: 'assign_duplicate',
    prepare: async (dir) => {
      const [plan, file] = [join(dir, 'assign-plan.json'), await draft(dir, paperItems())];
      const target = JSON.stringify({ studentName: STUDENT.name, studentKey: STUDENT.key, gradeNo: '8', clsNo: '1', iden: 1 });
      const sha = await planned(dir, plan, ['exam', 'assign', '--paper-no', PAPER_NO, '--draft', file, '--target-json', target, '--start', '2031-03-10T15:00', '--end', '2031-03-11T23:00', '--minutes', '50', '--dry-run', '--plan-out', plan]);
      return { dir, plan, save: ['exam', 'assign', '--plan', plan, '--approve', sha], reconcile: ['exam', 'reconcile', '--plan', plan] };
    },
  },
};
export const commands = Object.entries(JOBS);
/** The notice to parents: recorded right before its one POST, after the live check of the send page, not before the first request. */
export const NOTICE: Job = {
  send: 'notice', key: ALIM_KEY, repeated: 'alimtalk_already_sent',
  prepare: async (dir) => {
    const plan = join(dir, 'notice-plan.json');
    const sha = await planned(dir, plan, ['alimtalk', 'plan', '--date', DATE, '--target', REPORT_SEQ, '--out', plan]);
    return { dir, plan, save: ['alimtalk', 'send', '--plan', plan, '--approve', sha], reconcile: ['alimtalk', 'reconcile', '--date', DATE] };
  },
};
export const everySend: [string, Job][] = [...commands, ['alimtalk send', NOTICE]];
export const LATER = SETTLE_NOT_FOUND_AFTER_MS + 1000;
