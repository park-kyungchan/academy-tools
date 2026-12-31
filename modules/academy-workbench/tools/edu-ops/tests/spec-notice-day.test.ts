import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beginSend } from '../src/attempt-ledger.ts';
import { EXIT_OK, EXIT_REFUSED } from '../src/types.ts';
import { SEND_LEDGER_TOOLS } from '../../../../../apps/academy/dc-gang-a/src/lms/gatedWriteLedger.ts';
import { JOBS, LATER, newDir, records, removeDirs, run, type Json } from './send-attempts-jobs.ts';
import { BY_HAND, HOUR, LISTED, NEXT_DAY, ON_THE_PAGE, PLAN, RECONCILE, change, killedResend, lostNotice, planOf } from './send-attempts-notices.ts';
import { BASE_TIME, DATE, REPORT_SEQ, STUDENT, ledgerPathOf, readServer, worldOverrides, type ListedRow, type ServerState } from './send-attempts-world.ts';

// spec: specs/edu-ops/send-attempts.md
// The list of the LMS gives the day a notice went out or is reserved for, never the day of its report. How far it is read: spec-notice-pages.test.ts.
afterAll(removeDirs);

/** A confirmed notice of ours for the reports `targets` of `day`, with the keys the LMS gave them. */
function confirmedNotice(dir: string, day: string, targets: string[], keys: string[]): void {
  worldOverrides(dir); // makes the directory of the ledger
  const send = beginSend(
    { ledgerPath: ledgerPathOf(dir), now: () => BASE_TIME },
    { tool: SEND_LEDGER_TOOLS.alimtalk, scopeKey: `alimtalk:${day}`, day, planSha256: 'a'.repeat(64), contentSha256: 'b'.repeat(64), targets },
    { checked: [], reconcileCommand: () => '', onConfirmed: () => null },
  );
  send.dispatching();
  send.confirm(keys[0]!, keys);
  send.end();
}

describe('send_attempts_r12_the_day_of_a_listed_notice_is_not_the_day_of_its_report', () => {
  const doubts: [string, ListedRow, Partial<Json>][] = [
    ['sent the day after the report', { key: 9300, at: '2031-03-04 18:00' }, { at: '2031-03-04 18:00', kind: 'study_report', reserved: false }],
    ['reserved for a later day', { key: 9300, at: '2031-03-09 09:00', state: '예약' }, { at: '2031-03-09 09:00', kind: 'study_report', reserved: true }],
    ['of a kind that is not known', { key: 9300, at: '2031-03-04 18:00', kind: '새 안내' }, { kind: '새 안내' }],
    ['of a kind that is not named', { key: 9300, at: '2031-03-04 18:00', kind: '' }, { kind: 'unknown' }],
    ['of a pupil whose name is masked', { key: 9300, at: '2031-03-04 18:00', name: 'S***' }, {}],
    ['of the pupil with a remark behind the name', { key: 9300, at: '2031-03-04 18:00', name: 'Student  Alpha (M1)' }, {}],
    ['of the pupil with the grade behind the name', { key: 9300, at: '2031-03-04 18:00', name: 'Student Alpha 중2' }, {}],
    ['without a day', { key: 9300, at: '-' }, { at: null }],
  ];
  test.concurrent.each(doubts)('a notice %s keeps the attempt uncertain, is named, and no second one goes out', async (_what, row, shown) => {
    const p = await lostNotice([row]);
    const { attempts, nextAction } = await p.settle();
    expect(attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_list_shows_a_notice', shown: [{ alimKey: '9300', ...shown }] }]);
    expect(nextAction).toContain('named in its shown');
    expect(JSON.stringify(attempts)).not.toContain('Student');
    const again = await run(p.dir, p.send, {}, NEXT_DAY + LATER);
    expect(again.exitCode).toBe(EXIT_REFUSED);
    expect(readServer(p.dir).sends.notice).toBe(1);
  });

  const noDoubts: [string, ListedRow][] = [
    ['was cancelled', { key: 9300, at: '2031-03-04 21:00', state: '예약취소' }],
    ['is of another known kind', { key: 9300, at: '2031-03-04 18:00', kind: '예습영상 Ai분석' }],
    ['is of another pupil', { key: 9300, at: '2031-03-04 18:00', name: 'Student Beta' }],
    ['is of another pupil whose name begins alike', { key: 9300, at: '2031-03-04 18:00', name: 'Student Alphabet 중2' }],
    ['went out the day before the send', { key: 7999, at: '2031-03-03 19:00' }],
  ];
  test.concurrent.each(noDoubts)('a notice that %s leaves no doubt', async (_what, row) => {
    const p = await lostNotice([row]);
    expect((await p.settle()).attempts).toMatchObject([{ state: 'not_found' }]);
  });

  test('around midnight the server may have dated the notice the day before the record', async () => {
    const p = await lostNotice([{ key: 9300, at: '2031-03-03 23:59' }], 6 * HOUR + 3 * 60_000);
    expect((await p.settle()).attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_list_shows_a_notice' }]);
  });

  test('a row that another confirmed send of ours made is no doubt, whichever of its pupils it is for', async () => {
    const p = await lostNotice([{ key: 9300, at: '2031-03-04 18:00' }]);
    confirmedNotice(p.dir, '2031-03-04', ['6602!77002', `6603!${STUDENT.key}`], ['9299', '9300']);
    expect((await p.settle()).attempts).toMatchObject([{ state: 'not_found' }]);
  });

  test('the digest for the teacher binds the rows that were shown', async () => {
    const p = await lostNotice([{ key: 9300, at: '2031-03-04 18:00' }]);
    const { attemptId, abandonSha256 } = (await p.settle()).attempts[0] as Json;
    change(p.dir, { listed: [{ key: 9301, at: '2031-03-04 18:30' }] });
    const words = [...RECONCILE, '--abandon', attemptId, '--approve', abandonSha256];
    expect((await run(p.dir, words, {}, NEXT_DAY + LATER)).body.reasonCode).toBe('attempt_abandon_target_invalid');
    change(p.dir, { listed: [{ key: 9300, at: '2031-03-04 18:00' }] });
    expect((await run(p.dir, words, {}, NEXT_DAY + LATER)).body.data).toMatchObject({ abandoned: attemptId });
  });

  test('asked for the day the notice went out, reconcile says which day it needs', async () => {
    const p = await lostNotice([]);
    const { data } = (await run(p.dir, ['alimtalk', 'reconcile', '--date', '2031-03-04'], {}, NEXT_DAY + LATER)).body;
    expect(data.attempts).toEqual([]);
    expect(data.nextAction).toContain('the day of the report, not the day the notice went out');
  });
});

// spec: specs/edu-ops/dailyrecord-alimtalk.md#R5
// Here the report and the clock are of 2031-03-03, 18:00 in Seoul, and the send page of the report names no notice.
describe('dailyrecord_alimtalk_r5_a_listed_notice_refuses_until_it_is_explained', () => {
  const HOUR_AGO: ListedRow = { key: 9300, at: `${DATE} 17:00` };
  const sendOf = (dir: string, sha: string, name = 'plan.json') => ['alimtalk', 'send', '--plan', join(dir, name), '--approve', sha];
  const planNaming = (dir: string, ...words: string[]) => run(dir, [...PLAN, ...words.flatMap((w) => ['--other-notice', w]), '--out', join(dir, 'plan.json')]);
  const world = (next: Partial<ServerState>): string => {
    const dir = newDir();
    change(dir, next);
    return dir;
  };

  const refused: [string, ListedRow][] = [
    ['sent by hand an hour ago', HOUR_AGO],
    ['sent a moment ago', { key: 9300, at: `${DATE} 17:59` }],
    ['reserved for tomorrow', { key: 9300, at: '2031-03-04 09:00', state: '예약' }],
    ['of a kind that is not known', { key: 9300, at: `${DATE} 09:00`, kind: '새 안내' }],
    ['of a pupil whose name is masked', { ...HOUR_AGO, name: 'S***' }],
    ['of a pupil whose name is not given', { ...HOUR_AGO, name: '' }],
    ['of the pupil with the grade behind the name', { ...HOUR_AGO, name: 'Student Alpha 중2' }],
  ];
  test.concurrent.each(refused)('a notice %s refuses at the plan and right before the send, and the refusal names the row and the way on', async (_what, row) => {
    const dir = newDir();
    const sha = (await planOf(dir, 0)).body.data.planSha256 as string;
    change(dir, { listed: [row] });
    for (const argv of [PLAN, sendOf(dir, sha)]) {
      const { exitCode, body, raw } = await run(dir, argv);
      expect({ exitCode, reasonCode: body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: 'alimtalk_other_notice_unexplained' });
      expect(body.nextAction).toContain(`${row.state ? 'scheduled' : 'sent'} at ${row.at}`);
      expect(body.nextAction).toContain(`--other-notice "${row.at}"`);
      expect(raw).not.toContain('Student');
    }
    expect(readServer(dir).sends.notice).toBe(0);
  });

  const passes: [string, ListedRow][] = [
    ['went out before the day of the report', { key: 9300, at: '2031-03-02 21:00' }],
    ['was cancelled', { key: 9300, at: `${DATE} 17:00`, state: '예약취소' }],
    ['is of another known kind', { key: 9300, at: `${DATE} 17:00`, kind: '예습영상 Ai분석' }],
    ['is of another pupil', { key: 9300, at: `${DATE} 17:00`, name: 'Student Beta' }],
    ['is of another pupil whose name begins alike', { key: 9300, at: `${DATE} 17:00`, name: 'Student Alphabet 중2' }],
  ];
  test.concurrent.each(passes)('a notice that %s is not in the way', async (_what, row) => {
    const { exitCode, body } = await planOf(world({ listed: [row] }), 0);
    expect(exitCode).toBe(EXIT_OK);
    expect(body.data.plan.otherNotices).toBeUndefined();
  });

  test('named by the teacher it goes; the word is shown, bound into the digest and recorded', async () => {
    const dir = world({ listed: [HOUR_AGO] });
    const { exitCode, body } = await planNaming(dir, `${DATE} 17:00`);
    expect(exitCode).toBe(EXIT_OK);
    expect(body.data.plan.otherNotices).toEqual([{ alimKey: '9300', at: `${DATE} 17:00`, kind: 'study_report', reserved: false, explainedBy: { by: 'teacher' } }]);
    expect(body.data.note).toContain('Show them to the teacher');
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8')) as Json;
    for (const [name, otherNotices] of [['none.json', undefined], ['other.json', [{ ...plan.otherNotices[0], alimKey: '9301' }]]] as const) {
      writeFileSync(join(dir, name), JSON.stringify({ ...plan, otherNotices }));
      expect((await run(dir, sendOf(dir, body.data.planSha256, name))).body.reasonCode).toBe('approval_plan_mismatch');
    }
    expect((await run(dir, sendOf(dir, body.data.planSha256))).body.data.attempt.state).toBe('confirmed');
    expect(records(dir).map((r) => r.namedByTeacher)).toEqual(records(dir).map(() => [{ alimKey: '9300', at: `${DATE} 17:00` }]));
  });

  const afterwards: [string, ListedRow[], string][] = [
    ['a second row appears', [{ key: 9301, at: `${DATE} 17:58` }, HOUR_AGO], `${DATE} 17:58`],
    ['a second row of the same minute appears', [{ key: 9301, at: HOUR_AGO.at }, HOUR_AGO], '9301'],
    ['another row stands in its place', [{ key: 9301, at: HOUR_AGO.at }], HOUR_AGO.at],
    ['the row is not as it was', [{ ...HOUR_AGO, kind: '새 안내' }], HOUR_AGO.at],
  ];
  test.concurrent.each(afterwards)('one row is named and then %s: refused, naming only what is new', async (_what, listed, word) => {
    const dir = world({ listed: [HOUR_AGO] });
    const sha = (await planNaming(dir, HOUR_AGO.at)).body.data.planSha256 as string;
    change(dir, { listed });
    const { body } = await run(dir, sendOf(dir, sha));
    expect(body.reasonCode).toBe('alimtalk_other_notice_unexplained');
    expect(body.nextAction.match(/--other-notice "[^"]*"/g)).toEqual([`--other-notice "${word}"`]);
    expect(readServer(dir).sends.notice).toBe(0);
  });

  test('a word names exactly one row: the time where it is the only one, else the key', async () => {
    const dir = world({ listed: [HOUR_AGO, { key: 9299, at: HOUR_AGO.at }, { key: 9298, at: '-' }] });
    expect((await run(dir, PLAN)).body.nextAction).toContain('--other-notice "9300" --other-notice "9299" --other-notice "9298"');
    for (const word of [HOUR_AGO.at, `${DATE} 17:01`, DATE, 'yesterday']) {
      const { exitCode, body } = await planNaming(dir, word);
      expect({ exitCode, reasonCode: body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: 'alimtalk_other_notice_unmatched' });
      expect(body.nextAction).toContain('"9300", "9299", "9298"');
    }
    expect((await planNaming(dir, '9300', '9299')).body.nextAction.match(/--other-notice "[^"]*"/g)).toEqual(['--other-notice "9298"']);
    expect((await planNaming(dir, '9300', '9299', '9298')).exitCode).toBe(EXIT_OK);
  });

  const YESTERDAY = { day: '2031-03-02', reportSeq: '6602', alimKey: 9300 };
  test('the notice of yesterday\'s report that went out today goes when the send page of that day names it, now as at the plan', async () => {
    for (const later of [{}, { others: [{ ...YESTERDAY, alimKey: 0 }] }] as Partial<ServerState>[]) {
      const dir = world({ listed: [HOUR_AGO], others: [YESTERDAY] });
      const { exitCode, body } = await planOf(dir, 0);
      expect(exitCode).toBe(EXIT_OK);
      expect(body.data.plan.otherNotices).toMatchObject([{ alimKey: '9300', explainedBy: { by: 'send_page', reportDate: '2031-03-02', reportSeq: '6602' } }]);
      change(dir, later);
      const sent = (await run(dir, sendOf(dir, body.data.planSha256))).body;
      if (later.others) expect(sent.reasonCode).toBe('alimtalk_other_notice_unexplained');
      else expect(sent.data.attempt.state).toBe('confirmed');
      expect(records(dir).some((r) => r.namedByTeacher)).toBe(false);
      expect(readServer(dir).sends.notice).toBe(later.others ? 0 : 1);
    }
  });

  const noProof: [string, Partial<ServerState>][] = [
    ['names another notice', { others: [{ ...YESTERDAY, alimKey: 9200 }] }],
    ['names no notice', { others: [{ ...YESTERDAY, alimKey: 0 }] }],
    ['names another pupil', { others: [{ ...YESTERDAY, pupil: '77002' }] }],
    ['is of the same day', { others: [{ ...YESTERDAY, day: DATE }] }],
  ];
  test.concurrent.each(noProof)('a send page of another report that %s explains nothing', async (_what, next) => {
    expect((await planOf(world({ listed: [HOUR_AGO], ...next }), 0)).body.reasonCode).toBe('alimtalk_other_notice_unexplained');
  });

  test('our own confirmed notice explains its row for a report of another day, never for one of this day', async () => {
    for (const [day, target, exitCode] of [['2031-03-02', '6602', EXIT_OK], [DATE, '6602', EXIT_REFUSED], [DATE, REPORT_SEQ, EXIT_REFUSED]] as const) {
      const dir = world({ listed: [HOUR_AGO] });
      confirmedNotice(dir, day, [`${target}!${STUDENT.key}`], ['9300']);
      const { body, exitCode: got } = await planOf(dir, 0);
      expect(got).toBe(exitCode);
      const sent = exitCode === EXIT_OK ? 1 : 0;
      if (sent) {
        expect(body.data.plan.otherNotices).toMatchObject([{ explainedBy: { by: 'our_send', reportDate: '2031-03-02' } }]);
        expect((await run(dir, sendOf(dir, body.data.planSha256))).body.data.attempt.state).toBe('confirmed');
      }
      expect(readServer(dir).sends.notice).toBe(sent);
    }
  });

  test('the word for another row opens nothing when the send page names the notice of this very report', async () => {
    const dir = world({ alimKey: 9100, listed: [HOUR_AGO] });
    const { body } = await planNaming(dir, HOUR_AGO.at);
    expect(body.reasonCode).toBe('alimtalk_already_sent');
    expect(body.nextAction).not.toContain('--other-notice');
  });

  test('a notice cannot be reserved for a time that has passed, at the plan or at the send', async () => {
    const dir = newDir();
    expect((await run(dir, [...PLAN, '--reserve', `${DATE} 18:00`])).body.reasonCode).toBe('alimtalk_reserve_datetime_invalid');
    const plan = join(dir, 'reserve.json');
    const sha = (await run(dir, [...PLAN, '--reserve', `${DATE} 18:05`, '--out', plan])).body.data.planSha256 as string;
    const late = await run(dir, ['alimtalk', 'send', '--plan', plan, '--approve', sha], {}, 6 * 60_000);
    expect(late.body.reasonCode).toBe('alimtalk_reserve_datetime_invalid');
    expect(late.body.nextAction).toContain('plan again');
    expect(readServer(dir).sends.notice).toBe(0);
  });
});

describe('send_attempts_r12_a_resend_is_never_read_as_lost', () => {
  const NOT_SHOWN = [{ state: 'uncertain', reason: 'alimtalk_resend_not_shown' }];

  const shows: [string, Partial<ServerState>][] = [
    ['the page names no notice and the list only the older one', {}],
    ['the list shows the new one too', { listed: [{ key: 9400, at: '2031-03-04 18:00' }, BY_HAND] }],
    ['the list shows no notice of the pupil', { listed: [] }],
    ['the page names the older one by now', { alimKey: 9300, noticeAt: BY_HAND.at, listed: [] }],
  ];
  test.concurrent.each(shows)('while %s it stays uncertain, and the same approval does not send again', async (_what, next) => {
    const p = await killedResend();
    change(p.dir, { alimKey: 0, ...next });
    expect((await p.settle()).attempts).toMatchObject(NOT_SHOWN);
    expect((await run(p.dir, p.send, {}, NEXT_DAY + LATER)).body.reasonCode).toMatch(/^(reconcile_blocks_retry|alimtalk_resend_not_needed)$/);
    expect(readServer(p.dir).sends.notice).toBe(1);
  }, 60_000);

  const NEW: ListedRow = { key: 9400, at: '2031-03-04 18:00' };
  const silent: [string, Partial<ServerState>, Partial<ServerState>, string][] = [
    ['only the list shows the first notice', LISTED, {}, 'alimtalk_resend_not_shown'],
    ['the page names the first notice', ON_THE_PAGE, {}, 'alimtalk_resend_not_shown'],
    ['the page cannot be read any more', LISTED, { odd: { noAlimKeyField: true } }, 'alimtalk_target_page_unreadable'],
  ];
  test.concurrent.each(silent)('while %s: the word given before a notice was listed does not hold afterwards, and the refusal names that notice', async (_what, first, next, reason) => {
    const p = await killedResend(first);
    change(p.dir, { ...first, ...next });
    const before = (await p.settle()).attempts[0] as Json;
    expect(before).toMatchObject({ state: 'uncertain', reason });
    expect(before.shown).toBeUndefined();
    change(p.dir, { listed: [NEW, ...first.listed!] });
    const refused = await p.abandon(before.abandonSha256);
    expect({ exitCode: refused.exitCode, reasonCode: refused.body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: 'attempt_abandon_target_invalid' });
    expect(refused.body.nextAction).toContain('"alimKey":"9400"');
    expect(refused.raw).not.toContain('Student');
    expect((await run(p.dir, p.send, {}, NEXT_DAY + LATER)).body.ok).not.toBe(true);
    expect(records(p.dir).at(-1)!.state).toBe('open');
    expect(readServer(p.dir).sends.notice).toBe(1);
    // The word that knows of it closes the attempt.
    const after = (await p.settle()).attempts[0] as Json;
    expect(after).toMatchObject({ state: 'uncertain', reason, shown: [{ alimKey: '9400', at: NEW.at }] });
    expect((await p.abandon(after.abandonSha256)).body.data).toMatchObject({ abandoned: after.attemptId });
  }, 60_000);

  test('a notice of another confirmed send of ours is not shown as the resend', async () => {
    const p = await killedResend();
    change(p.dir, { alimKey: 0, listed: [NEW, BY_HAND] });
    confirmedNotice(p.dir, '2031-03-04', [`6603!${STUDENT.key}`], ['9400']);
    const attempt = (await p.settle()).attempts[0] as Json;
    expect(attempt).toMatchObject(NOT_SHOWN[0]!);
    expect(attempt.shown).toBeUndefined();
  }, 60_000);

  test.concurrent.each([['garbled', 'alimtalk_list_unreadable'], ['refused', 'page_refused_http_500']] as const)('while the list is %s there is no digest, and the one from before closes nothing', async (list, reason) => {
    const p = await killedResend();
    change(p.dir, LISTED);
    const { abandonSha256 } = (await p.settle()).attempts[0] as Json;
    change(p.dir, { odd: { list } });
    const { attempts, nextAction } = await p.settle();
    expect(attempts).toMatchObject([{ state: 'uncertain', reason }]);
    expect(attempts[0].abandonSha256).toBeUndefined();
    expect(nextAction).toContain('The list of notices could not be read');
    expect((await p.abandon(abandonSha256)).body).toMatchObject({ reasonCode: 'attempt_abandon_target_invalid', nextAction: expect.stringContaining(reason) });
    expect(records(p.dir).at(-1)!.state).toBe('open');
  }, 60_000);

  test('the page that names a new notice confirms it', async () => {
    const p = await killedResend();
    expect((await p.settle()).attempts).toMatchObject([{ state: 'confirmed', serverKey: String(readServer(p.dir).alimKey) }]);
  }, 60_000);

  test('a record that does not say whether it was a resend counts as one, with or without older keys', async () => {
    for (const drop of [['resend'], ['resend', 'priorKeys']]) {
      const p = await killedResend();
      change(p.dir, { alimKey: 0 });
      writeFileSync(ledgerPathOf(p.dir), records(p.dir).map((r) => JSON.stringify({ ...r, ...Object.fromEntries(drop.map((k) => [k, undefined])) }) + '\n').join(''));
      expect((await p.settle()).attempts).toMatchObject(NOT_SHOWN);
    }
  }, 60_000);

  test('the save itself does not take the older notice for the new one when the page names it only now', async () => {
    const dir = newDir();
    change(dir, { listed: [BY_HAND] });
    const plan = join(dir, 'plan.json');
    const { body } = await run(dir, [...PLAN, '--allow-resend', '--out', plan], {}, NEXT_DAY);
    const late = { onSend: () => change(dir, { alimKey: 9300, noticeAt: BY_HAND.at, listed: [] }) };
    const sent = await run(dir, ['alimtalk', 'send', '--plan', plan, '--approve', body.data.planSha256 as string], late, NEXT_DAY);
    expect(sent.body.data.attempt.state).toBe('uncertain');
    expect((await run(dir, RECONCILE, {}, NEXT_DAY + LATER)).body.data.attempts).toMatchObject(NOT_SHOWN);
  });
});

// spec: specs/edu-ops/dailyrecord-alimtalk.md#R5
describe('dailyrecord_alimtalk_r5_a_row_that_can_still_be_cancelled_is_a_live_reservation', () => {
  // The third member: the markup does not say whether the word is the state or a label, and the refusal says so.
  const controls: [string, Partial<ListedRow>, boolean][] = [
    ['a <button> that calls cancelAlimtalk', { control: '<button onclick="cancelAlimtalk(9300)">취소</button>' }, false],
    ['a <button> that calls onCancel, as the script of the live page does', { control: '<button onclick="onCancel(9300)">취소</button>' }, false],
    ['a <button> with a label alone', { control: '<button class="b">예약취소</button>' }, true],
    ['an <a> that calls cancelAlimtalk', { control: `<a href="javascript:cancelAlimtalk('9300')">예약취소</a>` }, false],
    ['an <a> with a label alone', { control: '<a href="#">예약취소</a>' }, true],
    ['a <span> that calls cancelAlimtalk', { control: '<span onclick="cancelAlimtalk(9300)">취소</span>' }, false],
    ['a <span> with a label alone', { control: '<span class="btn">예약취소</span>' }, true],
    ['cancelAlimtalk beside the word for cancelled', { state: '예약취소', control: '<a onclick="cancelAlimtalk(9300)">X</a>' }, true],
    ['onCancel beside the word for cancelled', { state: '예약취소', control: '<a onclick="onCancel(9300)">X</a>' }, true],
  ];
  test.concurrent.each(controls)('%s: the plan refuses, reconcile doubts, the list says scheduled', async (_what, more, unread) => {
    const row: ListedRow = { key: 9300, at: `${DATE} 21:00`, ...more };
    const dir = newDir();
    change(dir, { listed: [row] });
    const { body } = await run(dir, PLAN);
    expect(body.reasonCode).toBe('alimtalk_other_notice_unexplained');
    expect(body.nextAction).toContain(`scheduled at ${row.at}`);
    expect(body.nextAction.includes('a row whose cancellation cannot be read')).toBe(unread);
    expect(body.nextAction.includes('only if it is cancelled there')).toBe(unread);
    const list = (await run(dir, ['alimtalk', 'list', '--since', DATE])).body.data.rows as Json[];
    expect(list.map((r) => [r.alim_key, r.status, r.is_reserve])).toEqual([['9300', 'scheduled', true]]);
    expect((await (await lostNotice([row], 0)).settle()).attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_list_shows_a_notice', shown: [{ alimKey: '9300', reserved: true }] }]);
  });
});

describe('send_attempts_r4_a_page_without_its_day_starts_no_send', () => {
  test('studyreport plan, studyreport save and alimtalk plan --student refuse it before any send', async () => {
    const p = await JOBS['studyreport save']!.prepare(newDir());
    change(p.dir, { odd: { noDay: true } });
    const planAgain = ['studyreport', 'plan', '--date', DATE, '--student', STUDENT.key, '--total-eval', 'A', '--report-input', join(p.dir, 'report-input.json')];
    expect((await run(p.dir, planAgain)).body.reasonCode).toBe('day_record_date_missing');
    expect((await run(p.dir, p.save)).body.reasonCode).toBe('day_record_date_missing');
    expect(readServer(p.dir).sends.report).toBe(0);
    expect(JSON.parse(readFileSync(ledgerPathOf(p.dir), 'utf8').trim().split('\n').at(-1)!)).toMatchObject({ state: 'absent', settledBy: 'not_sent' });
    change(p.dir, { reportSeq: REPORT_SEQ });
    expect((await run(p.dir, ['alimtalk', 'plan', '--date', DATE, '--student', STUDENT.key])).body.reasonCode).toBe('day_record_date_missing');
    expect((await run(p.dir, ['dailyrecord', 'get', STUDENT.key, '--date', DATE, '--for-write'])).body.reasonCode).toBe('day_record_date_missing');
    expect((await run(p.dir, ['dailyrecord', 'get', STUDENT.key, '--date', DATE])).exitCode).toBe(EXIT_OK);
  });
});
