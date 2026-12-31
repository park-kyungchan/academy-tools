import { expect } from 'bun:test';
import { join } from 'node:path';
import { LATER, newDir, records, run, runKilled, type Json } from './send-attempts-jobs.ts';
import { DATE, REPORT_SEQ, readServer, writeServer, type ListedRow, type ServerState } from './send-attempts-world.ts';

/** The notice of the report of 2031-03-03 in the states that the list of notices must settle, for the test files of specs/edu-ops/send-attempts.md R12. */
export const HOUR = 3_600_000;
/** The report is of 2031-03-03; its notice is sent the next day at 18:00 in Seoul. */
export const NEXT_DAY = 24 * HOUR;
export const PLAN = ['alimtalk', 'plan', '--date', DATE, '--target', REPORT_SEQ];
export const RECONCILE = ['alimtalk', 'reconcile', '--date', DATE];
export const change = (dir: string, next: Partial<ServerState>): void => writeServer(dir, { ...readServer(dir), ...next });
export const planOf = (dir: string, afterMs: number, name = 'plan.json') => run(dir, [...PLAN, '--out', join(dir, name)], {}, afterMs);

/** A notice sent at `afterMs` whose answer never came, while the send page still says that none was sent; then the list shows `listed`. */
export async function lostNotice(listed: ListedRow[], afterMs = NEXT_DAY, next: Partial<ServerState> = {}): Promise<{ dir: string; send: string[]; settle: () => Promise<Json> }> {
  const dir = newDir();
  const sha = (await planOf(dir, afterMs)).body.data.planSha256 as string;
  const send = ['alimtalk', 'send', '--plan', join(dir, 'plan.json'), '--approve', sha];
  await run(dir, send, { answerLost: true }, afterMs);
  expect(records(dir).at(-1)!.step).toBe('write_dispatched');
  change(dir, { alimKey: 0, listed, ...next });
  return { dir, send, settle: async () => (await run(dir, RECONCILE, {}, afterMs + LATER)).body.data };
}

export const BY_HAND: ListedRow = { key: 9300, at: `${DATE} 17:00` };
/** What the server says of the first notice: it was sent by hand and only the list shows it, or the send page names it too. */
export const LISTED: Partial<ServerState> = { alimKey: 0, listed: [BY_HAND] };
export const ON_THE_PAGE: Partial<ServerState> = { alimKey: BY_HAND.key, noticeAt: BY_HAND.at, listed: [] };
/** The next day the teacher approves a second one, and the run dies when the server has it. */
export async function killedResend(first = LISTED): Promise<{ dir: string; send: string[]; settle: () => Promise<Json>; abandon: (sha: string) => ReturnType<typeof run> }> {
  const dir = newDir();
  change(dir, first);
  const plan = join(dir, 'plan.json');
  const { body } = await run(dir, [...PLAN, '--allow-resend', '--out', plan], {}, NEXT_DAY);
  const send = ['alimtalk', 'send', '--plan', plan, '--approve', body.data.planSha256 as string];
  await runKilled(dir, send, 'before_answer', NEXT_DAY);
  expect(records(dir).at(-1)).toMatchObject({ step: 'write_dispatched', resend: true, priorKeys: ['9300'] });
  expect(readServer(dir).sends.notice).toBe(1);
  return {
    dir, send,
    settle: async () => (await run(dir, RECONCILE, {}, NEXT_DAY + LATER)).body.data,
    abandon: (sha) => run(dir, [...RECONCILE, '--abandon', records(dir).at(-1)!.attemptId as string, '--approve', sha], {}, NEXT_DAY + LATER),
  };
}
