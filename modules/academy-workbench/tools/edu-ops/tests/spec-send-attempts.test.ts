import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCli } from '../src/cli.ts';
import { DEFAULT_ATTEMPT_LEDGER_PATH } from '../src/attempt-ledger.ts';
import { EXIT_OK, EXIT_REFUSED, EXIT_UNAVAILABLE } from '../src/types.ts';
import { JOBS, LATER, commands, everySend, newDir, records, removeDirs, run, runKilled, type Json } from './send-attempts-jobs.ts';
import { BASE_TIME, DATE, PAPER_NO, REPORT_SEQ, STUDENT, ledgerPathOf, readServer, writeServer } from './send-attempts-world.ts';

// spec: specs/edu-ops/send-attempts.md
afterAll(removeDirs);

describe('send_attempts_r1_record_before_the_first_request', () => {
  test.concurrent.each(commands)('%s killed at its first request leaves "not sent"; the next run closes that and sends for the first time', async (_name, job) => {
    const p = await job.prepare(newDir());
    writeServer(p.dir, { ...readServer(p.dir), requests: 0 });
    await runKilled(p.dir, p.save, 'first_request');
    expect(readServer(p.dir).requests).toBe(1);
    const left = records(p.dir);
    expect(left.map((r) => [r.step, r.state])).toEqual([['before_write', 'open']]);

    const next = await run(p.dir, p.save);
    expect({ exitCode: next.exitCode, attempt: next.body.data?.attempt }).toMatchObject({ exitCode: EXIT_OK, attempt: { state: 'confirmed', closedNotSent: [left[0]!.attemptId] } });
    expect(readServer(p.dir).sends[job.send]).toBe(1);
  }, 60_000);

  test('a ledger that cannot be written stops every command with 0 requests', async () => {
    for (const [, job] of commands) {
      const p = await job.prepare(newDir());
      const before = readServer(p.dir).requests;
      writeFileSync(ledgerPathOf(p.dir), '{"kind":"attempt","torn', { mode: 0o600 });
      const out = await run(p.dir, p.save);
      expect({ exitCode: out.exitCode, reasonCode: out.body.reasonCode }).toEqual({ exitCode: EXIT_UNAVAILABLE, reasonCode: 'ledger_unavailable' });
      expect(readServer(p.dir).requests).toBe(before);
    }
  }, 60_000);
});

describe('send_attempts_r3_uncertain_is_never_repeated', () => {
  test.concurrent.each(everySend)('%s killed after the record and before the server: refused with 0 sends, then "not found" by a read, then sent once', async (name, job) => {
    const p = await job.prepare(newDir());
    await runKilled(p.dir, p.save, 'before_send');
    const { requests } = readServer(p.dir);
    const refused = await run(p.dir, p.save);
    const id = records(p.dir)[0]!.attemptId as string;
    expect({ exitCode: refused.exitCode, reasonCode: refused.body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: 'reconcile_blocks_retry' });
    expect(refused.body.nextAction).toContain(id);
    expect(refused.body.nextAction).toContain('edu-ops ' + p.reconcile.join(' '));
    // The notice asks the live page first; the others are refused by the record alone.
    if (name !== 'alimtalk send') expect(readServer(p.dir).requests).toBe(requests);
    expect(readServer(p.dir).sends[job.send]).toBe(0);

    // The request may still be on its way: a read right after the crash settles nothing.
    const soon = await run(p.dir, p.reconcile);
    expect(soon.body.data).toMatchObject({ uncertainCount: 1, lmsWrites: 0, attempts: [{ attemptId: id, state: 'uncertain', reason: 'not_found_yet' }] });
    expect((await run(p.dir, p.save)).body.reasonCode).toBe('reconcile_blocks_retry');
    const later = await run(p.dir, p.reconcile, {}, LATER);
    expect(later.exitCode).toBe(EXIT_OK);
    expect(later.body.data).toMatchObject({ uncertainCount: 0, lmsWrites: 0, attempts: [{ attemptId: id, state: 'not_found' }] });
    expect(readServer(p.dir).sends[job.send]).toBe(0);

    const saved = await run(p.dir, p.save, {}, LATER);
    expect(saved.body.data?.attempt).toMatchObject({ state: 'confirmed' });
    expect(readServer(p.dir).sends[job.send]).toBe(1);
  }, 60_000);

  test.concurrent.each(everySend.flatMap(([name, job]) => (['before_answer', 'before_readback'] as const).map((kill) => [name, kill, job] as const)))(
    '%s killed %s: no second send, "found" by a read, and the settled send stays the only one',
    async (name, kill, job) => {
      const p = await job.prepare(newDir());
      await runKilled(p.dir, p.save, kill);
      expect(readServer(p.dir).sends[job.send]).toBe(1);
      const refused = await run(p.dir, p.save);
      // A notice that the live page shows already is refused by that page, before the record is asked.
      expect({ exitCode: refused.exitCode, reasonCode: refused.body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: name === 'alimtalk send' ? job.repeated : 'reconcile_blocks_retry' });
      // The key the server named before the crash is in the record already.
      expect(records(p.dir).at(-1)!.step).toBe(kill === 'before_readback' ? 'response_received' : 'write_dispatched');

      const settled = await run(p.dir, p.reconcile);
      expect(settled.body.data).toMatchObject({ uncertainCount: 0, lmsWrites: 0, attempts: [{ state: 'confirmed', serverKey: job.key }] });
      const again = await run(p.dir, p.save);
      expect({ exitCode: again.exitCode, reasonCode: again.body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: job.repeated });
      expect(readServer(p.dir).sends[job.send]).toBe(1);
    },
    60_000,
  );

  test('exam save killed after step A made no paper: the next run says so and saves the one paper', async () => {
    const p = await JOBS['exam save']!.prepare(newDir());
    await runKilled(p.dir, p.save, 'after_step_a');
    expect(records(p.dir).at(-1)).toMatchObject({ step: 'write_dispatched', examStep: 'A', testno: PAPER_NO });
    const next = await run(p.dir, p.save);
    expect(next.body.data.attempt.closedNotSent).toHaveLength(1);
    expect(readServer(p.dir).sends.paper).toBe(1);
  }, 60_000);

  test('an answer that is lost while the run lives gives exit 3, the state and the settling command', async () => {
    for (const [name, job] of everySend) {
      const p = await job.prepare(newDir());
      const out = await run(p.dir, p.save, { answerLost: true });
      expect(out.exitCode).toBe(EXIT_UNAVAILABLE);
      expect(out.body.nextAction).toContain('edu-ops ' + p.reconcile.join(' '));
      expect(out.body.data.attempt.state).toBe('uncertain');
      expect((await run(p.dir, p.save)).body.reasonCode).toBe(name === 'alimtalk send' ? job.repeated : 'reconcile_blocks_retry');
      expect(readServer(p.dir).sends[job.send]).toBe(1);
    }
  });

  test('while a run lives, another one of any target is refused with 0 requests', async () => {
    const p = await JOBS['exam assign']!.prepare(newDir());
    const { requests } = readServer(p.dir);
    writeFileSync(ledgerPathOf(p.dir) + '.lock', JSON.stringify({ pid: process.pid, runId: 'other-run', at: new Date(BASE_TIME).toISOString() }), { mode: 0o600 });
    for (const argv of [p.save, p.reconcile]) {
      const out = await run(p.dir, argv);
      expect({ exitCode: out.exitCode, reasonCode: out.body.reasonCode }).toEqual({ exitCode: EXIT_UNAVAILABLE, reasonCode: 'attempt_already_open' });
    }
    expect(readServer(p.dir).requests).toBe(requests);
  });
});

describe('send_attempts_r5_the_teacher_closes_what_a_read_cannot', () => {
  test('only the exact attempt with the digest printed for it is closed; then a new send is free', async () => {
    const p = await JOBS['exam save']!.prepare(newDir());
    await run(p.dir, p.save, { answerLost: true });
    // The number carries another name now: the read settles nothing.
    writeServer(p.dir, { ...readServer(p.dir), paperName: 'Another Paper' });
    const { data } = (await run(p.dir, p.reconcile, {}, LATER)).body;
    expect(data).toMatchObject({ uncertainCount: 1, attempts: [{ state: 'uncertain', reason: 'paper_name_differs' }] });
    const { attemptId, abandonSha256 } = data.attempts[0] as { attemptId: string; abandonSha256: string };
    expect(data.nextAction).toContain('--abandon');

    const before = records(p.dir).length;
    for (const words of [['--abandon', attemptId], ['--approve', abandonSha256], ['--abandon', attemptId, '--approve', 'f'.repeat(64)], ['--abandon', crypto.randomUUID(), '--approve', abandonSha256]]) {
      const out = await run(p.dir, [...p.reconcile, ...words], {}, LATER);
      expect({ exitCode: out.exitCode, reasonCode: out.body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: 'attempt_abandon_target_invalid' });
    }
    expect(records(p.dir)).toHaveLength(before);
    expect((await run(p.dir, p.save)).body.reasonCode).toBe('reconcile_blocks_retry');

    const closed = await run(p.dir, [...p.reconcile, '--abandon', attemptId, '--approve', abandonSha256], {}, LATER);
    expect(closed.body.data).toMatchObject({ abandoned: attemptId, uncertainCount: 0, lmsWrites: 0, attempts: [{ attemptId, state: 'abandoned' }] });
    expect(records(p.dir).at(-1)).toMatchObject({ settledBy: 'teacher', abandonSha256 });
    expect((await run(p.dir, p.save, {}, LATER)).body.data.attempt.state).toBe('confirmed');
  });

  test('an attempt that a read settles is not abandoned, also with a digest printed before', async () => {
    const p = await JOBS['studyreport save']!.prepare(newDir());
    await run(p.dir, p.save, { answerLost: true });
    const server = readServer(p.dir);
    writeServer(p.dir, { ...server, odd: { otherDay: true } });
    const shown = (await run(p.dir, p.reconcile, {}, LATER)).body.data.attempts[0] as { attemptId: string; abandonSha256: string };
    expect(shown.abandonSha256).toMatch(/^[a-f0-9]{64}$/);
    writeServer(p.dir, server);
    const out = await run(p.dir, [...p.reconcile, '--abandon', shown.attemptId, '--approve', shown.abandonSha256], {}, LATER);
    expect(out.body.reasonCode).toBe('attempt_abandon_target_invalid');
    // The read of that same run did settle it.
    expect(records(p.dir).at(-1)).toMatchObject({ state: 'persisted', settledBy: 'readback', paperKeys: [REPORT_SEQ] });
  });
});

describe('send_attempts_r4_reconcile_only_reads', () => {
  test('a read that fails settles nothing and gives the lock back', async () => {
    for (const [, job] of everySend) {
      const p = await job.prepare(newDir());
      await run(p.dir, p.save, { answerLost: true });
      const before = records(p.dir).length;
      const failed = await run(p.dir, p.reconcile, { down: true }, LATER);
      expect(failed.exitCode).not.toBe(EXIT_OK);
      expect(records(p.dir)).toHaveLength(before);
      expect((await run(p.dir, p.reconcile, {}, LATER)).body.data.attempts[0]).toMatchObject({ state: 'confirmed', serverKey: job.key });
      expect(readServer(p.dir).sends[job.send]).toBe(1);
    }
  });

  test('exam reconcile without a plan lists the open attempts with 0 requests; a changed plan or another file is refused', async () => {
    const p = await JOBS['exam pool-save']!.prepare(newDir());
    await run(p.dir, p.save, { answerLost: true });
    const { requests } = readServer(p.dir);
    const { data } = (await run(p.dir, ['exam', 'reconcile'], {}, LATER)).body;
    expect(data).toMatchObject({ uncertainCount: 1, attempts: [{ kind: 'exam_pool', state: 'uncertain', reason: 'not_read_without_plan', planSha256: p.save.at(-1) }] });
    expect(data.nextAction).toContain('exam reconcile --plan');
    const plan = JSON.parse(readFileSync(p.plan, 'utf8')) as Json;
    const file = join(p.dir, 'other.json');
    for (const [content, code] of [[{ ...plan, title2: 'Changed' }, 'approval_plan_mismatch'], [{ protocol: 'other' }, 'exam_plan_invalid']] as const) {
      writeFileSync(file, JSON.stringify(content));
      expect((await run(p.dir, ['exam', 'reconcile', '--plan', file])).body.reasonCode).toBe(code);
    }
    expect(readServer(p.dir).requests).toBe(requests);
  });

  test('studyreport reconcile takes a name or a plan as well, and needs one target', async () => {
    const p = await JOBS['studyreport save']!.prepare(newDir());
    await run(p.dir, p.save, { answerLost: true });
    for (const words of [[], ['--date', DATE], ['--plan', p.plan, '--student', STUDENT.key]]) {
      expect((await run(p.dir, ['studyreport', 'reconcile', ...words])).body.reasonCode).toBe('studyreport_reconcile_target_required');
    }
    const byName = await run(p.dir, ['studyreport', 'reconcile', '--date', DATE, '--student', STUDENT.name]);
    expect(byName.body.data).toMatchObject({ studentKey: STUDENT.key, attempts: [{ state: 'confirmed', serverKey: REPORT_SEQ }] });
    const byPlan = await run(p.dir, ['studyreport', 'reconcile', '--plan', p.plan]);
    expect(byPlan.body.data).toMatchObject({ uncertainCount: 0, attempts: [{ state: 'confirmed' }] });
  });
});

describe('send_attempts_r6_what_the_record_holds', () => {
  test('keys, digests, times and states only, 0600, in a file of its own beside the clinic ledger', async () => {
    expect(DEFAULT_ATTEMPT_LEDGER_PATH).toBe('/var/lib/academy-gated-writes/attempts.jsonl');
    for (const [name, job] of everySend) {
      const p = await job.prepare(newDir());
      const out = await run(p.dir, p.save);
      expect(out.exitCode).toBe(EXIT_OK);
      expect(out.body.data.attempt).toEqual({ attemptId: records(p.dir)[0]!.attemptId, state: 'confirmed' });
      expect(statSync(ledgerPathOf(p.dir)).mode & 0o777).toBe(0o600);
      expect(readdirSync(join(p.dir, 'ledger'))).toEqual(['attempts.jsonl']);
      const last = records(p.dir).at(-1)!;
      expect(last).toMatchObject({ day: DATE, reviewToken: p.save.at(-1), state: 'persisted', settledBy: 'save', paperKeys: [job.key] });
      expect(last.changeSha256).toMatch(/^[a-f0-9]{64}$/);
      const text = readFileSync(ledgerPathOf(p.dir), 'utf8');
      for (const word of [STUDENT.name, 'Synthetic', 'Steady']) expect({ name, held: text.includes(word) }).toEqual({ name, held: false });
      expect(text.includes(STUDENT.key)).toBe(!['exam save', 'exam pool-save'].includes(name));
    }
  });
});

describe('send_attempts_r7_help_names_the_commands', () => {
  test('the three reconcile commands have a help page, their groups name them', async () => {
    for (const group of ['studyreport', 'exam', 'alimtalk']) {
      expect((await runCli([group, '--help'])).stdout).toContain('reconcile');
      const own = (await runCli([group, 'reconcile', '--help'])).stdout;
      for (const word of ['--abandon', '--approve', '0 LMS writes', 'not_found_yet']) expect(own).toContain(word);
    }
    expect((await runCli(['exam', 'pool-save', '--help'])).stdout).toContain('1 to 60');
  });
});
