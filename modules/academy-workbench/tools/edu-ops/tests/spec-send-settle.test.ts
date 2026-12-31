import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { runCli } from '../src/cli.ts';
import { shouldDelegateToWorker } from '../src/delegate.ts';
import { beginSend, refusedPage, unreadablePage, verdictOf, type Observation } from '../src/attempt-ledger.ts';
import { EXIT_OK, EXIT_REFUSED } from '../src/types.ts';
import { GatedWriteLedger, SEND_LEDGER_TOOLS } from '../../../../../apps/academy/dc-gang-a/src/lms/gatedWriteLedger.ts';
import { validateNamesAll } from '../../../../../apps/academy/dc-gang-a/src/lms/examPaperWrite.ts';
import { JOBS, LATER, NOTICE, everySend, newDir, records, removeDirs, run, runKilled, type Json, type Prepared } from './send-attempts-jobs.ts';
import { ALIM_KEY, BASE_TIME, DATE, PAPER_NO, REPORT_SEQ, STUDENT, ledgerPathOf, readServer, serverTransport, worldOverrides, writeServer, type Odd, type ServerState } from './send-attempts-world.ts';

// spec: specs/edu-ops/send-attempts.md
afterAll(removeDirs);

const change = (p: Prepared, next: Partial<ServerState>): void => writeServer(p.dir, { ...readServer(p.dir), ...next });
const odd = (p: Prepared, value: Odd): void => change(p, { odd: value });
/** The server no longer shows what it did: a lagging read, a changed page, or a removal by hand. */
const HIDDEN: Partial<ServerState> = { reportSeq: null, paperName: null, assigned: false, alimKey: 0 };
/** After an answer that never came; the run of the command itself is over. */
async function lost(name: string): Promise<Prepared> {
  const p = await JOBS[name]!.prepare(newDir());
  await run(p.dir, p.save, { answerLost: true });
  return p;
}
async function staysUncertain(p: Prepared, reason: string, send: keyof ServerState['sends']): Promise<Json> {
  const { exitCode, body } = await run(p.dir, p.reconcile, {}, LATER);
  expect({ exitCode, attempts: body.data?.attempts?.map((a: Json) => [a.state, a.reason]) }).toEqual({ exitCode: EXIT_OK, attempts: [['uncertain', reason]] });
  const again = await run(p.dir, p.save, {}, LATER);
  expect(again.body.reasonCode).toBe('reconcile_blocks_retry');
  expect(readServer(p.dir).sends[send]).toBe(1);
  return body.data.attempts[0] as Json;
}

describe('send_attempts_r4_one_rule_settles_every_kind', () => {
  const at = new Date(BASE_TIME).toISOString();
  const late = BASE_TIME + LATER;
  const notThere: Observation = { seen: 'not_found' };

  test('not there frees a new send only for a send that was never answered, by a read begun late enough', () => {
    expect(verdictOf({ step: 'write_dispatched', at }, notThere, late)).toEqual({ state: 'not_found' });
    expect(verdictOf({ step: 'write_dispatched', at }, notThere, BASE_TIME + 59_999)).toEqual({ state: 'uncertain', reason: 'not_found_yet', open: 'too_recent' });
    expect(verdictOf({ step: 'write_dispatched', at }, notThere, BASE_TIME - 5000)).toMatchObject({ state: 'uncertain' });
    expect(verdictOf({ step: 'write_dispatched', at: 'no time' }, notThere, late)).toMatchObject({ state: 'uncertain' });
    expect(verdictOf({ step: 'response_received', at }, notThere, late)).toEqual({ state: 'uncertain', reason: 'acknowledged_but_not_shown', open: 'teacher' });
    expect(verdictOf({ step: 'response_unparsed', at }, notThere, late)).toEqual({ state: 'uncertain', reason: 'answer_unreadable_and_not_shown', open: 'teacher' });
  });

  test('a doubt keeps its reason, and is offered to the teacher only when no later read and no other plan can settle it', () => {
    for (const step of ['write_dispatched', 'response_received', 'response_unparsed'] as const) {
      expect(verdictOf({ step, at }, { seen: 'unclear', reason: 'x' }, late)).toEqual({ state: 'uncertain', reason: 'x', open: 'teacher' });
      expect(verdictOf({ step, at }, { seen: 'unclear', reason: 'x' }, BASE_TIME)).toEqual({ state: 'uncertain', reason: 'x', open: 'too_recent' });
      expect(verdictOf({ step, at }, { seen: 'unread', reason: 'x' }, late)).toEqual({ state: 'uncertain', reason: 'x', open: 'unread' });
      expect(verdictOf({ step, at }, { seen: 'found', serverKey: '5' }, BASE_TIME)).toEqual({ state: 'confirmed', serverKey: '5' });
    }
  });

  test('a page that was answered and cannot be read is a doubt; a server that was not reached is a failed read', () => {
    for (const code of ['pool_absent_or_refused', 'pool_items_invalid', 'pool_list_page_drift', 'paper_exam_list_empty', 'alimtalk_target_page_unreadable']) expect(unreadablePage(new Error(code))).toBe(code);
    for (const code of ['academy_transport_failed', 'authentication_required', 'ECONNRESET', 'source_http_failed']) expect(unreadablePage(new Error(code))).toBeNull();
    expect([404, 500].map(refusedPage)).toEqual(['page_refused_http_404', 'page_refused_http_500']);
    expect([401, 403, 408, 429, 502, 503, 504].map(refusedPage)).toEqual(Array(7).fill(null));
  });

  test.concurrent.each(everySend)('%s that the server acknowledged and no longer shows stays uncertain; only the teacher closes it', async (name, job) => {
    const p = await job.prepare(newDir());
    await runKilled(p.dir, p.save, 'before_readback');
    if (job.send === 'pool') odd(p, { getPool: 'ERROR' });
    else change(p, HIDDEN);
    const reason = job.send === 'pool' ? 'pool_absent_or_refused' : 'acknowledged_but_not_shown';
    const shown = await staysUncertain(p, reason, job.send);

    const closed = await run(p.dir, [...p.reconcile, '--abandon', shown.attemptId, '--approve', shown.abandonSha256], {}, LATER);
    expect({ name, closed: closed.body.data.attempts.map((a: Json) => a.state) }).toEqual({ name, closed: ['abandoned'] });
  }, 60_000);

  test.concurrent.each(everySend)('%s answered in words that say neither yes nor no stays uncertain when it is not shown', async (_name, job) => {
    const p = await job.prepare(newDir());
    const out = await run(p.dir, p.save, { answerGarbled: true });
    expect(out.body.data.attempt.state).toBe('uncertain');
    expect(records(p.dir).at(-1)!.step).toBe('response_unparsed');
    change(p, { ...HIDDEN, pool: null });
    await staysUncertain(p, 'answer_unreadable_and_not_shown', job.send);
  }, 60_000);

  // An error status says neither yes nor no: the server may have done the work before it failed. A login page or redirect is one as well.
  const errorAnswers = everySend.flatMap(([name, job]) => [500, 401, 302].map((status) => [name, status, job] as const));
  test.concurrent.each(errorAnswers)('%s answered with HTTP %d stays uncertain when it is not shown', async (_name, status, job) => {
    const p = await job.prepare(newDir());
    await run(p.dir, p.save, { answerStatus: status });
    expect(records(p.dir).at(-1)!.step).toBe('response_unparsed');
    change(p, { ...HIDDEN, pool: null });
    await staysUncertain(p, 'answer_unreadable_and_not_shown', job.send);
  }, 60_000);

  const LOGIN_PAGE = '<form name="loginForm"><input type="password" name="userpwd"></form>';
  test.concurrent.each(everySend)('%s answered with a page that is refused unread stays uncertain', async (_name, job) => {
    const p = await job.prepare(newDir());
    await run(p.dir, p.save, { answerStatus: 200, answerBody: LOGIN_PAGE });
    expect(records(p.dir).at(-1)!.step).toBe('response_unparsed');
    change(p, { ...HIDDEN, pool: null });
    await staysUncertain(p, 'answer_unreadable_and_not_shown', job.send);
  }, 60_000);

  test.concurrent.each(everySend)('%s answered with JSON that names no result stays uncertain', async (_name, job) => {
    const p = await job.prepare(newDir());
    await run(p.dir, p.save, { answerStatus: 200, answerBody: '{}' });
    expect(records(p.dir).at(-1)!.step).toBe('response_unparsed');
    change(p, { ...HIDDEN, pool: null });
    await staysUncertain(p, 'answer_unreadable_and_not_shown', job.send);
  }, 60_000);

  test('exam assign answered with an empty result, which names nobody, stays uncertain', async () => {
    const p = await JOBS['exam assign']!.prepare(newDir());
    await run(p.dir, p.save, { answerStatus: 200, answerBody: '<root><result></result></root>' });
    expect(records(p.dir).at(-1)!.step).toBe('response_unparsed');
  });

  test('alimtalk send answered with HTTP 500 and a failure message stays uncertain too', async () => {
    const p = await NOTICE.prepare(newDir());
    await run(p.dir, p.save, { answerStatus: 500, answerBody: JSON.stringify({ result: 'FAIL', fail_message: 'Synthetic failure' }) });
    expect(records(p.dir).at(-1)!.step).toBe('response_unparsed');
    change(p, HIDDEN);
    await staysUncertain(p, 'answer_unreadable_and_not_shown', 'notice');
  });
});

/** The record file stops taking records, as a full disk would stop it, and takes them again after `mend`. */
function recordFile(path: string): { fail: () => void; mend: () => void } {
  return {
    fail: () => {
      renameSync(path, path + '.aside');
      mkdirSync(path);
    },
    mend: () => {
      rmdirSync(path);
      renameSync(path + '.aside', path);
    },
  };
}

/** A pupil whom the notice of the invented plan does not reach. */
const OTHER_PUPIL = '77002';

describe('send_attempts_r3_a_record_that_cannot_be_written_after_the_send', () => {
  test.concurrent.each(everySend)('%s says so in its output', async (_name, job) => {
    for (const answer of [{}, { answerStatus: 500 }]) {
      const p = await job.prepare(newDir());
      const file = recordFile(ledgerPathOf(p.dir));
      const out = await run(p.dir, p.save, { ...answer, onSend: file.fail });
      file.mend();
      expect(out.body.data.attempt.notRecorded).toContain('look in the LMS');
      // Where the command ends uncertain, its next step must not be the read that may now close the send wrongly.
      if (!out.body.ok) expect(out.body.nextAction).toContain(`Do not trust a not_found of edu-ops ${p.reconcile.slice(0, 2).join(' ')}`);
      if (!out.body.ok) expect(out.body.nextAction).not.toContain('Settle it by reading');
      expect(records(p.dir).at(-1)!.step).toBe('write_dispatched');
    }
  }, 60_000);

  test('it is tried once more when the run ends, and written then it keeps the attempt uncertain', () => {
    const path = join(newDir(), 'attempts.jsonl');
    const send = beginSend(
      { ledgerPath: path },
      { tool: SEND_LEDGER_TOOLS.examSave, scopeKey: 'exam-save:synthetic', day: DATE, planSha256: 'a'.repeat(64), contentSha256: 'b'.repeat(64) },
      { checked: [], reconcileCommand: () => '', onConfirmed: () => null },
    );
    send.dispatching({ examStep: 'B', testno: PAPER_NO });
    const file = recordFile(path);
    file.fail();
    send.answeredUnreadably();
    expect(send.view().notRecorded).toContain('look in the LMS');
    file.mend();
    send.end();
    expect(new GatedWriteLedger(path).read().at(-1)).toMatchObject({ step: 'response_unparsed' });
  });
});

describe('send_attempts_r4_a_doubtful_read_settles_nothing', () => {
  const rows = (p: Prepared) => readServer(p.dir).pool!;
  const poolDoubts: [string, string, (p: Prepared) => void][] = [
    ['a listed pool of this size that the server refuses to open', 'pool_absent_or_refused', (p) => odd(p, { getPool: 'ERROR' })],
    ['a listed pool whose answer is no item list', 'pool_items_invalid', (p) => odd(p, { getPool: 'garbled' })],
    ['a pool of this title and size with another item', 'pool_items_differ', (p) => change(p, { pool: { ...rows(p), rows: rows(p).rows.map((r, i) => (i ? r : { ...r, lecture_key: '399999' })) } })],
    ['a pool of this title with fewer items', 'pool_items_differ', (p) => change(p, { pool: { ...rows(p), rows: rows(p).rows.slice(1) } })],
    ['these items under another title', 'pool_title_differs', (p) => change(p, { pool: { ...rows(p), title1: 'Another Title' } })],
    ['a list that ends before the day of the send', 'pool_list_cut', (p) => change(p, { pool: null, odd: { oldPoolDay: DATE } })],
  ];
  test.concurrent.each(poolDoubts)('exam pool-save: %s is no "not there" (%s)', async (_what, reason, make) => {
    const p = await lost('exam pool-save');
    make(p);
    const shown = await staysUncertain(p, reason, 'pool');
    expect(shown.abandonSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  test('exam pool-save: a pool of another size and title beside it is another pool, and leaves no doubt', async () => {
    const p = await lost('exam pool-save');
    change(p, { pool: { ...rows(p), title1: 'Another Title', rows: rows(p).rows.slice(1) } });
    expect((await run(p.dir, p.reconcile, {}, LATER)).body.data.attempts).toMatchObject([{ state: 'not_found' }]);
  });

  test('exam pool-save: the recorded number that holds other items is not the sent pool', async () => {
    const p = await JOBS['exam pool-save']!.prepare(newDir());
    await runKilled(p.dir, p.save, 'before_readback');
    change(p, { pool: { ...rows(p), rows: rows(p).rows.slice(1) } });
    await staysUncertain(p, 'pool_items_differ', 'pool');
  }, 60_000);

  test('exam assign: a name that stands only inside another pupil\'s name does not name this pupil', () => {
    const pupils = ['Student Al', 'Student Alpha'].map((studentName, i) => ({ studentName, studentKey: String(77001 + i), gradeNo: '8', clsNo: '1' }));
    expect(validateNamesAll('Student Alpha', pupils)).toBe(false);
    expect(validateNamesAll('Student Alpha, Student Al', pupils)).toBe(true);
    expect(validateNamesAll('Student Al, Student Alpha', pupils)).toBe(true);
  });

  test('exam save: a form without its name field, and a paper with another number of items', async () => {
    const drift = await lost('exam save');
    odd(drift, { noNameField: true });
    await staysUncertain(drift, 'exam_readback_unverified', 'paper');
    const fewer = await lost('exam save');
    change(fewer, { stagedItems: 3 });
    await staysUncertain(fewer, 'paper_item_count_differs', 'paper');
  });

  test('exam save: a paper with its name and no items is an empty shell; reconcile says so, writes nothing, and a second save is refused', async () => {
    const shellNo = '6869192';
    const p = await lost('exam save');
    // The invented server reserves one fixed number; the record of the lost save gets the number of the case.
    writeFileSync(ledgerPathOf(p.dir), records(p.dir).map((r) => JSON.stringify(r.testno ? { ...r, testno: shellNo } : r) + '\n').join(''));
    change(p, { stagedItems: 0 });
    const { paperName, sends } = readServer(p.dir);

    const { data } = (await run(p.dir, p.reconcile, {}, LATER)).body;
    expect(data).toMatchObject({ uncertainCount: 1, lmsWrites: 0, attempts: [{ state: 'uncertain', reason: 'empty_shell', serverKey: shellNo, shown: [{ paperNo: shellNo, itemCount: 0 }] }] });
    expect(data.nextAction).toContain(`시험지 ${shellNo}번은 이름만 있고 문항이 하나도 없는 빈 시험지입니다.`);
    expect(data.nextAction).toContain('아무것도 쓰지 않았습니다');
    await staysUncertain(p, 'empty_shell', 'paper');
    expect(readServer(p.dir)).toMatchObject({ paperName, sends, stagedItems: 0 });
  });

  test('studyreport save: another report on the row, and a page of another day', async () => {
    const other = await JOBS['studyreport save']!.prepare(newDir());
    await runKilled(other.dir, other.save, 'before_readback');
    change(other, { reportSeq: '6602' });
    await staysUncertain(other, 'report_seq_differs', 'report');
    const drift = await lost('studyreport save');
    odd(drift, { otherDay: true });
    await staysUncertain(drift, 'day_record_scope_conflict', 'report');
  }, 60_000);

  // Both ways a read could close the attempt: "not there" would free a second send, "there" would rest on a page of an unknown day.
  test.each([['shows no report', null], ['shows a report', REPORT_SEQ]])('studyreport reconcile: a page that names no day and %s settles nothing', async (_what, reportSeq) => {
    const p = await lost('studyreport save');
    change(p, { reportSeq });
    odd(p, { noDay: true });
    await staysUncertain(p, 'day_record_date_missing', 'report');
  });

  test('studyreport save: its own readback of a page that names no day does not confirm the attempt', async () => {
    const p = await JOBS['studyreport save']!.prepare(newDir());
    const { data } = (await run(p.dir, p.save, { onSend: () => odd(p, { noDay: true }) })).body;
    expect(data).toMatchObject({ status: 'unverified', reasonCode: 'studyreport_readback_unconfirmed', attempt: { state: 'uncertain' } });
    await staysUncertain(p, 'day_record_date_missing', 'report');
  });

  test('studyreport reconcile by name: the read that finds the pupil is older than the ledger lock and settles nothing', async () => {
    const p = await lost('studyreport save');
    const out = await run(p.dir, ['studyreport', 'reconcile', '--date', DATE, '--student', STUDENT.name], { firstRowOld: true }, LATER);
    expect(out.body.data.attempts).toMatchObject([{ state: 'confirmed', serverKey: REPORT_SEQ }]);
    expect((await run(p.dir, p.save, {}, LATER)).body.reasonCode).toBe('approval_already_used');
    expect(readServer(p.dir).sends.report).toBe(1);
  });
});

describe('send_attempts_r5_abandon_only_when_no_read_can_settle', () => {
  const otherDays = async (p: Prepared): Promise<{ plan: string; sha: string }> => {
    const first = JSON.parse(readFileSync(p.plan, 'utf8')) as Json;
    const plan = join(p.dir, 'assign-plan-2.json');
    const target = JSON.stringify({ studentName: STUDENT.name, studentKey: STUDENT.key, gradeNo: '8', clsNo: '1', iden: 1 });
    const made = await run(p.dir, ['exam', 'assign', '--paper-no', first.paperNo, '--draft', join(p.dir, 'draft.json'), '--target-json', target, '--start', '2031-03-12T15:00', '--end', '2031-03-13T23:00', '--minutes', '50', '--dry-run', '--plan-out', plan]);
    return { plan, sha: made.body.data.planSha256 as string };
  };

  test('within 60 seconds nothing is offered, whatever the page shows', async () => {
    const p = await lost('exam save');
    change(p, { paperName: 'Another Paper' });
    const { data } = (await run(p.dir, p.reconcile)).body;
    expect(data.attempts).toMatchObject([{ state: 'uncertain', reason: 'paper_name_differs' }]);
    expect(data.attempts[0]).not.toHaveProperty('abandonSha256');
    expect(data.nextAction).toContain('60 seconds');
    expect(data.nextAction).not.toContain('--abandon');
  });

  test('an assignment of another plan names that plan in the refusal and in reconcile, and is not offered for closing', async () => {
    const p = await lost('exam assign');
    const madeBy = p.save.at(-1)!;
    const other = await otherDays(p);
    expect(other.sha).not.toBe(madeBy);
    const refused = await run(p.dir, ['exam', 'assign', '--plan', other.plan, '--approve', other.sha]);
    expect({ exitCode: refused.exitCode, reasonCode: refused.body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: 'reconcile_blocks_retry' });
    expect(refused.body.nextAction).toContain(`edu-ops exam reconcile --plan <the plan file with planSha256 ${madeBy}>`);
    expect(refused.body.nextAction).not.toContain(other.plan);

    const { data } = (await run(p.dir, ['exam', 'reconcile', '--plan', other.plan], {}, LATER)).body;
    expect(data.attempts).toMatchObject([{ state: 'uncertain', reason: 'made_by_another_plan', planSha256: madeBy }]);
    expect(data.attempts[0]).not.toHaveProperty('abandonSha256');
    expect(data.nextAction).toContain(madeBy);
    // The plan that made it settles it by reading.
    expect((await run(p.dir, p.reconcile, {}, LATER)).body.data.attempts).toMatchObject([{ state: 'confirmed' }]);
  });

  test('without a plan nothing is offered; only --plan-lost says that no read is possible', async () => {
    const p = await lost('exam assign');
    const listed = (await run(p.dir, ['exam', 'reconcile'], {}, LATER)).body.data;
    expect(listed.attempts).toMatchObject([{ reason: 'not_read_without_plan' }]);
    expect(listed.attempts[0]).not.toHaveProperty('abandonSha256');
    expect((await run(p.dir, ['exam', 'reconcile', '--plan-lost', '--plan', p.plan])).body.reasonCode).toBe('tool_input_invalid');
    expect((await run(p.dir, ['exam', 'reconcile', '--plan-lost'])).body.data.attempts[0]).not.toHaveProperty('abandonSha256');
    const { attemptId, abandonSha256 } = (await run(p.dir, ['exam', 'reconcile', '--plan-lost'], {}, LATER)).body.data.attempts[0] as Json;
    const words = ['--abandon', attemptId, '--approve', abandonSha256];
    expect((await run(p.dir, ['exam', 'reconcile', ...words], {}, LATER)).body.reasonCode).toBe('attempt_abandon_target_invalid');
    expect((await run(p.dir, ['exam', 'reconcile', '--plan-lost', ...words], {}, LATER)).body.data).toMatchObject({ abandoned: attemptId, uncertainCount: 0 });
  });
});

describe('send_attempts_r11_nothing_below_the_record_repeats_a_send', () => {
  test('exam assign: its Save is a GET, and the runtime does not send it again when a reused connection closes without an answer', async () => {
    const p = await JOBS['exam assign']!.prepare(newDir());
    let saves = 0;
    const lms = createServer((socket) => {
      socket.on('error', () => {});
      socket.on('data', (data) => {
        if (!data.toString().includes('/save')) return void socket.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok');
        saves += 1;
        socket.destroy();
      });
    });
    await new Promise<void>((resolve) => lms.listen(0, '127.0.0.1', resolve));
    try {
      const origin = `http://127.0.0.1:${(lms.address() as AddressInfo).port}`;
      const world = serverTransport(p.dir);
      const out = await runCli(p.save, {
        ...worldOverrides(p.dir),
        transport: async (url, init) => {
          if (!(url.includes('TestHangServlet') && url.includes('reqCmd=Save'))) return world(url, init);
          await (await fetch(`${origin}/read`)).text();
          return fetch(`${origin}/save`, { method: init.method, keepalive: init.keepalive });
        },
      });
      expect(JSON.parse(out.stdout).data.attempt.state).toBe('uncertain');
      expect(saves).toBe(1);
    } finally {
      lms.close();
    }
  });

  test('two runs that both judge the same dead lock do not both get the ledger', () => {
    const path = join(newDir(), 'attempts.jsonl');
    writeFileSync(path + '.lock', JSON.stringify({ pid: 2 ** 22 + 1, runId: 'dead-run', at: new Date(BASE_TIME).toISOString() }), { mode: 0o600 });
    const held: string[] = [];
    const take = (ledger: GatedWriteLedger, runId: string): void => {
      try {
        ledger.acquireLock(runId, true);
        held.push(runId);
      } catch {
        /* the other one has it */
      }
    };
    let nested = false;
    // While the second run judges the dead holder, the first one judges it too, takes the lock and goes on.
    const second = new GatedWriteLedger(path, () => {
      if (!nested) {
        nested = true;
        take(new GatedWriteLedger(path, () => false), 'first');
      }
      return false;
    });
    take(second, 'second');
    expect(held).toHaveLength(1);
  });
});

describe('send_attempts_r10_alimtalk_takes_no_report_input', () => {
  test('plan and send refuse it in every mode, before any request, and name the two commands that make a report', async () => {
    const p = await NOTICE.prepare(newDir());
    // A form of the report that the plan sends: the one a change of an existing report would have taken.
    const form = join(p.dir, 'form.json');
    writeFileSync(form, JSON.stringify({ tutor_pri_no: '99001', the_date: DATE, report_seq: REPORT_SEQ, stu_pri_no: STUDENT.key, record_seq: '5501', cm_seq: '3101', clg_name_out: 'Synthetic Academy Branch', progress_class: '- Synthetic progress', homework_rate: 'A', daily_test: '-', today_homework: '', word_delivere: '', total_eval: '2' }));
    const before = readServer(p.dir).requests;
    for (const argv of [
      [...p.save, '--report-input', form],
      [...p.save, `--report-input=${join(p.dir, 'no-such-file.json')}`],
      [...p.save, '--report-input'],
      ['alimtalk', 'send', '--dry-run', '--plan', p.plan, '--report-input', form],
      ['alimtalk', 'plan', '--date', DATE, '--target', REPORT_SEQ, '--report-input', form],
      // --student reads the DailyRecord row first, so the refusal has to come before that read.
      ['alimtalk', 'plan', '--date', DATE, '--student', STUDENT.key, '--report-input', form],
    ]) {
      const { exitCode, body } = await run(p.dir, argv);
      expect({ argv, exitCode, reasonCode: body.reasonCode }).toEqual({ argv, exitCode: EXIT_REFUSED, reasonCode: 'report_input_removed' });
      expect(body.nextAction).toContain('edu-ops studyreport plan, then edu-ops studyreport save');
    }
    expect(readServer(p.dir).requests).toBe(before);
    expect(records(p.dir)).toEqual([]);
  });

  test('a root caller refuses it itself, whatever file it names; studyreport plan keeps the flag', () => {
    for (const sub of ['plan', 'send']) {
      expect(shouldDelegateToWorker(['alimtalk', sub, '--report-input', '/root/form.json'], 0)).toBe(false);
      expect(shouldDelegateToWorker(['alimtalk', sub, '--date', DATE], 0)).toBe(true);
    }
    expect(shouldDelegateToWorker(['studyreport', 'plan', '--report-input', 'form.json'], 0)).toBe(true);
  });
});

describe('send_attempts_r12_a_notice_to_parents_goes_out_once', () => {
  test('the record names the pupils of the send page, not those a plan file lists beside its approved content', async () => {
    const p = await NOTICE.prepare(newDir());
    const plan = JSON.parse(readFileSync(p.plan, 'utf8')) as Json;
    plan.targetSummary[0].studentKey = OTHER_PUPIL;
    writeFileSync(p.plan, JSON.stringify(plan));
    await run(p.dir, p.save, { answerLost: true });
    expect(records(p.dir).at(-1)!.targets).toEqual([`${REPORT_SEQ}!${STUDENT.key}`]);
  });

  test('a notice whose run died is not sent again while the page does not show it yet', async () => {
    const p = await NOTICE.prepare(newDir());
    await runKilled(p.dir, p.save, 'before_answer');
    // The page lags behind the queue: the live check alone would let the second one through.
    change(p, { alimKey: 0 });
    const again = await run(p.dir, p.save);
    expect({ exitCode: again.exitCode, reasonCode: again.body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: 'reconcile_blocks_retry' });
    expect(again.body.nextAction).toContain('edu-ops ' + p.reconcile.join(' '));
    expect(readServer(p.dir).sends.notice).toBe(1);
    change(p, { alimKey: Number(ALIM_KEY) });
    expect((await run(p.dir, p.reconcile)).body.data).toMatchObject({ reportDate: DATE, lmsWrites: 0, attempts: [{ state: 'confirmed', serverKey: ALIM_KEY, studentKeys: [STUDENT.key] }] });
  }, 60_000);

  test('a page without the sent key, or a list that shows a notice, is no proof that nothing was sent', async () => {
    const p = await NOTICE.prepare(newDir());
    await run(p.dir, p.save, { answerLost: true });
    change(p, { alimKey: 0, odd: { noAlimKeyField: true } });
    expect((await run(p.dir, p.reconcile, {}, LATER)).body.data.attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_target_page_unreadable' }]);
    expect((await run(p.dir, p.save, {}, LATER)).body.reasonCode).toBe('alimtalk_target_page_unreadable');
    change(p, { listed: [{ key: 9000, at: `${DATE} 18:00` }], odd: {} });
    expect((await run(p.dir, p.reconcile, {}, LATER)).body.data.attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_list_shows_a_notice' }]);
    expect(readServer(p.dir).sends.notice).toBe(1);
  });

  test('a resend: one approval is one notice, and one that is not shown stays uncertain beside the older notice', async () => {
    const p = await NOTICE.prepare(newDir());
    change(p, { alimKey: 9000 });
    const plan = join(p.dir, 'resend-plan.json');
    const sha = (await run(p.dir, ['alimtalk', 'plan', '--date', DATE, '--target', REPORT_SEQ, '--allow-resend', '--out', plan])).body.data.planSha256 as string;
    const resend = ['alimtalk', 'send', '--plan', plan, '--approve', sha];
    expect((await run(p.dir, resend)).body.data.attempt.state).toBe('confirmed');
    expect((await run(p.dir, resend)).body.reasonCode).toBe('approval_already_used');
    expect(readServer(p.dir).sends.notice).toBe(1);

    const later = join(p.dir, 'resend-plan-2.json');
    const sha2 = (await run(p.dir, ['alimtalk', 'plan', '--date', DATE, '--target', REPORT_SEQ, '--allow-resend', '--out', later], {}, 1000)).body.data.planSha256 as string;
    await run(p.dir, ['alimtalk', 'send', '--plan', later, '--approve', sha2], { answerLost: true }, 1000);
    change(p, { alimKey: Number(ALIM_KEY) });
    expect((await run(p.dir, p.reconcile, {}, LATER + 1000)).body.data.attempts.at(-1)).toMatchObject({ state: 'uncertain', reason: 'alimtalk_resend_not_shown' });
  });
});
