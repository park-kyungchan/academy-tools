import { afterAll, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT_OK, EXIT_REFUSED, EXIT_UNAVAILABLE } from '../src/types.ts';
import { LATER, newDir, records, removeDirs, run, type Json } from './send-attempts-jobs.ts';
import { BY_HAND, HOUR, LISTED, NEXT_DAY, PLAN, RECONCILE, change, killedResend, lostNotice, planOf } from './send-attempts-notices.ts';
import { DATE, STUDENT, ledgerPathOf, readServer, type ListedRow, type Odd, type ServerState } from './send-attempts-world.ts';

// spec: specs/edu-ops/send-attempts.md
// The list gives its newest 20 rows of one month and does not turn the page, so it is read back to the day that counts month by month and pupil by pupil.
// A reserved notice stands in the month it is reserved for, so the reading begins at the next month, or at that of our own reservation.
afterAll(removeDirs);

const DAY = 24 * HOUR;
/** `n` newer notices of other pupils at `at`, newest first: 20 of them fill the page as it opens. */
const others = (n: number, at: string): ListedRow[] => Array.from({ length: n }, (_, i) => ({ key: 9500 + n - i, at, name: `Student Beta${i}` }));
/** `n` newer notices of the pupil of another kind: they stand in no way and fill the pupil's own month. */
const prestudy = (n: number, at: string): ListedRow[] => Array.from({ length: n }, (_, i) => ({ key: 9500 + n - i, at, kind: '예습영상 Ai분석' }));
/** The notice of this report that somebody sent by hand. */
const K1: ListedRow = { key: 9400, at: '2031-03-04 18:00' };
const BUSY = [...others(20, '2031-03-04 18:01'), K1];
const world = (next: Partial<ServerState>): string => {
  const dir = newDir();
  change(dir, next);
  return dir;
};
/** The list requests that `act` made. */
async function asked<T>(dir: string, act: () => Promise<T>): Promise<{ out: T; lists: string[] }> {
  change(dir, { listAsked: [] });
  const out = await act();
  return { out, lists: readServer(dir).listAsked };
}
const OWN = `2031-03 ${STUDENT.name}`;
/** The month after the current one, asked for once for all pupils. */
const NEXT = '2031-04';

describe('dailyrecord_alimtalk_r5_the_list_is_read_back_to_the_day_of_the_report', () => {
  /** A plan approved while the list was short, for a send once it is as `next`. */
  async function approved(next: Partial<ServerState>, afterMs = NEXT_DAY): Promise<{ dir: string; send: string[] }> {
    const dir = newDir();
    const sha = (await planOf(dir, afterMs)).body.data.planSha256 as string;
    change(dir, next);
    return { dir, send: ['alimtalk', 'send', '--plan', join(dir, 'plan.json'), '--approve', sha] };
  }

  test('a notice behind 20 newer rows refuses at the plan and right before the send', async () => {
    const { dir, send } = await approved({ listed: BUSY });
    for (const argv of [PLAN, send]) {
      const { out, lists } = await asked(dir, () => run(dir, argv, {}, NEXT_DAY));
      expect({ exitCode: out.exitCode, reasonCode: out.body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: 'alimtalk_other_notice_unexplained' });
      expect(out.body.nextAction).toContain(`--other-notice "${K1.at}"`);
      expect(lists).toEqual(['first', NEXT, OWN]);
    }
    expect(readServer(dir).sends.notice).toBe(0);
  });

  test('of the months up to now one page is enough when its oldest row is old enough, or when it is the whole month of the day', async () => {
    const old = [...others(19, '2031-03-04 18:01'), { key: 9100, at: '2031-03-02 18:00', name: 'Student Beta' }, ...others(5, '2031-03-01 18:00').map((r) => ({ ...r, key: r.key - 1000 }))];
    for (const listed of [[], others(20, '2031-03-04 18:01').slice(1), old]) {
      const dir = world({ listed });
      const { out, lists } = await asked(dir, () => planOf(dir, NEXT_DAY));
      expect(out.exitCode).toBe(EXIT_OK);
      expect(lists).toEqual(['first', NEXT]);
    }
  });

  test('a page that does not come newest first is not taken to go back beyond the day', async () => {
    const listed = [{ key: 7001, at: '2031-03-01 18:00', name: 'Student Beta' }, ...others(19, '2031-03-04 18:01'), K1];
    expect((await planOf(world({ listed }), NEXT_DAY)).body.reasonCode).toBe('alimtalk_other_notice_unexplained');
  });

  test('over the turn of a month the earlier months are read too', async () => {
    const cases: [number, string, string[]][] = [
      [30, '2031-03-30 18:00', ['first', '2031-05', OWN]],
      [250, '2031-11-01 18:00', ['first', '2031-12', ...['10', '09', '08', '07', '06', '05', '04', '03'].map((m) => `2031-${m} ${STUDENT.name}`)]],
    ];
    for (const [days, at, lists] of cases) {
      const dir = world({ listed: [{ key: 9400, at }] });
      const got = await asked(dir, () => planOf(dir, days * DAY));
      // 250 days on, the notice of November stands on the page as it opens.
      expect(got.out.body.reasonCode).toBe('alimtalk_other_notice_unexplained');
      expect(got.lists).toEqual(lists);
    }
    const quiet = world({ listed: [{ key: 9400, at: '2031-03-30 18:00', name: 'Student Beta' }] });
    expect((await planOf(quiet, 30 * DAY)).exitCode).toBe(EXIT_OK);
  });

  const cut: [string, Partial<ServerState>, number, string, string[]][] = [
    ['the next month fails', { listed: [], odd: { list: 'refused', listFrom: 2 } }, NEXT_DAY, 'a page of it failed', ['first', NEXT]],
    ['a page fails', { listed: BUSY, odd: { list: 'refused', listFrom: 3 } }, NEXT_DAY, 'a page of it failed', ['first', NEXT, OWN]],
    ['a page is no list', { listed: BUSY, odd: { list: 'garbled', listFrom: 3 } }, NEXT_DAY, 'a page of it failed', ['first', NEXT, OWN]],
    ['rows move, and move again', { listed: [K1, ...others(20, '2031-03-04 17:00')], odd: { listMoves: 'always' } }, NEXT_DAY, 'its rows changed', ['first', NEXT, OWN, 'first', NEXT, OWN]],
    ['it needs eleven pages', { listed: others(1, '2031-12-02 18:00') }, 280 * DAY, 'more than 10 pages', ['first']],
    ['the pupil has more notices in the month than a page holds', { listed: prestudy(21, '2031-03-04 18:01') }, NEXT_DAY, 'more notices in one month', ['first', NEXT, OWN]],
    ['the first page writes the name otherwise than the send page', { listed: [{ ...K1, name: 'StudentAlpha' }, ...others(20, '2031-03-04 17:00')] }, NEXT_DAY, "writes the pupil's name otherwise", ['first', NEXT]],
    ['the page is not of the pupil asked for', { listed: BUSY, odd: { listOdd: 'name_ignored' } }, NEXT_DAY, 'did not answer the month and pupil', ['first', NEXT, OWN]],
    ['the page does not say whether there are more', { listed: BUSY, odd: { listOdd: 'no_pager' } }, NEXT_DAY, 'did not answer the month and pupil', ['first']],
  ];
  test.concurrent.each(cut)('when %s the list is cut: the plan and the send refuse as for an unreadable one, with 0 POSTs', async (_what, next, afterMs, why, lists) => {
    const { dir, send } = await approved({}, afterMs === NEXT_DAY ? afterMs : 0);
    change(dir, next);
    for (const argv of afterMs === NEXT_DAY ? [PLAN, send, [...PLAN, '--allow-resend']] : [PLAN]) {
      const got = await asked(dir, () => run(dir, argv, {}, afterMs));
      expect({ exitCode: got.out.exitCode, reasonCode: got.out.body.reasonCode }).toEqual({ exitCode: EXIT_UNAVAILABLE, reasonCode: 'alimtalk_list_unreadable' });
      expect(got.out.body.nextAction).toContain(why);
      expect(got.out.raw).not.toContain('Student');
      expect(got.lists).toEqual(lists);
    }
    expect(readServer(dir).sends.notice).toBe(0);
  });

  test('when rows moved once the list is read again from the first page, and then decides', async () => {
    const listed = [K1, ...others(20, '2031-03-04 17:00')];
    const dir = world({ listed, odd: { listMoves: 'once' } });
    const { out, lists } = await asked(dir, () => planOf(dir, NEXT_DAY));
    expect(out.body.reasonCode).toBe('alimtalk_other_notice_unexplained');
    expect(lists).toEqual(['first', NEXT, OWN, 'first', NEXT, OWN]);
  });

  test('an ordinary send that the send page already refuses asks for no further page', async () => {
    const dir = world({ alimKey: 9100, noticeAt: `${DATE} 18:00`, listed: others(20, '2031-03-04 18:01') });
    const { out, lists } = await asked(dir, () => planOf(dir, NEXT_DAY));
    expect(out.body.reasonCode).toBe('alimtalk_already_sent');
    expect(lists).toEqual(['first']);
  });

  test('a notice reserved by hand for next month refuses at the plan and right before the send, while the send page names none', async () => {
    const BY_HAND_AHEAD: ListedRow = { key: 9400, at: '2031-04-01 09:00', state: '예약' };
    // Behind 20 others of that month it is found under the pupil's name.
    for (const [listed, lists] of [[[BY_HAND_AHEAD], ['first', NEXT]], [[...others(20, '2031-04-02 09:00'), BY_HAND_AHEAD], ['first', NEXT, `${NEXT} ${STUDENT.name}`]]] as const) {
      const { dir, send } = await approved({ listed: [...listed] });
      for (const argv of [PLAN, send]) {
        const got = await asked(dir, () => run(dir, argv, {}, NEXT_DAY));
        expect({ exitCode: got.out.exitCode, reasonCode: got.out.body.reasonCode }).toEqual({ exitCode: EXIT_REFUSED, reasonCode: 'alimtalk_other_notice_unexplained' });
        expect(got.out.body.nextAction).toContain(`scheduled at ${BY_HAND_AHEAD.at}`);
        expect(got.lists).toEqual([...lists]);
      }
      expect(readServer(dir).sends.notice).toBe(0);
    }
  });

  test('on the first day of a month, before any notice stands in it, an ordinary first send goes', async () => {
    const dir = world({ noticeAt: '2031-04-01 18:00' });
    const sha = (await planOf(dir, 29 * DAY)).body.data.planSha256 as string;
    const { out, lists } = await asked(dir, () => run(dir, ['alimtalk', 'send', '--plan', join(dir, 'plan.json'), '--approve', sha], {}, 29 * DAY));
    expect(out.body.data.attempt.state).toBe('confirmed');
    // The last one is the readback.
    expect(lists).toEqual(['first', '2031-05', OWN, 'first']);
    expect(readServer(dir).sends.notice).toBe(1);
  });

  test('the send page is read again after the list: a notice sent by hand meanwhile refuses with 0 POSTs', async () => {
    const { dir, send } = await approved({ odd: { sentMeanwhile: 9400 } });
    expect((await run(dir, send, {}, NEXT_DAY)).body.reasonCode).toBe('alimtalk_already_sent');
    expect(readServer(dir).sends.notice).toBe(0);
    expect(records(dir)).toEqual([]);
  });

  test('named by the teacher, a notice behind 20 newer rows goes, and is recorded', async () => {
    const dir = world({ listed: BUSY });
    const { body } = await run(dir, [...PLAN, '--other-notice', K1.at, '--out', join(dir, 'plan.json')], {}, NEXT_DAY);
    await run(dir, ['alimtalk', 'send', '--plan', join(dir, 'plan.json'), '--approve', body.data.planSha256 as string], {}, NEXT_DAY);
    expect(readServer(dir).sends.notice).toBe(1);
    expect(records(dir).at(-1)!.namedByTeacher).toEqual([{ alimKey: '9400', at: K1.at }]);
  });
});

describe('send_attempts_r12_the_list_is_read_back_to_the_day_of_the_send', () => {
  test('a notice behind 20 newer rows keeps the attempt uncertain and is named', async () => {
    const p = await lostNotice(BUSY);
    const { out, lists } = await asked(p.dir, p.settle);
    expect(out.attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_list_shows_a_notice', shown: [{ alimKey: '9400', at: K1.at }] }]);
    expect(lists).toEqual(['first', NEXT, OWN]);
    expect(readServer(p.dir).sends.notice).toBe(1);
  });

  test('20 newer rows and no notice of the pupil since the send: it is not there', async () => {
    const p = await lostNotice(others(21, '2031-03-04 18:01'));
    const { out, lists } = await asked(p.dir, p.settle);
    expect(out.attempts).toMatchObject([{ state: 'not_found' }]);
    expect(lists).toEqual(['first', NEXT, OWN]);
  });

  test('the word given before a notice stood behind 20 newer rows does not close a resend, and the refusal names that notice', async () => {
    const p = await killedResend();
    change(p.dir, { alimKey: 0, listed: [BY_HAND] });
    const before = (await p.settle()).attempts[0] as Json;
    expect(before.shown).toBeUndefined();
    change(p.dir, { listed: [...BUSY, BY_HAND] });
    const refused = await p.abandon(before.abandonSha256);
    expect(refused.body.reasonCode).toBe('attempt_abandon_target_invalid');
    expect(refused.body.nextAction).toContain('"alimKey":"9400"');
    expect(records(p.dir).at(-1)!.state).toBe('open');
    expect(readServer(p.dir).sends.notice).toBe(1);
  }, 60_000);

  test('sent on the last day of a month and settled on the first of the next, the month of the send is read too', async () => {
    const lastDay = 28 * DAY;
    for (const [listed, state] of [[[{ key: 9400, at: '2031-03-31 18:00' }], 'uncertain'], [[], 'not_found']] as [ListedRow[], string][]) {
      const p = await lostNotice(listed, lastDay);
      const { out, lists } = await asked(p.dir, () => run(p.dir, RECONCILE, {}, lastDay + DAY));
      expect(out.body.data.attempts).toMatchObject([{ state }]);
      expect(lists).toEqual(['first', '2031-05', OWN]);
    }
  });

  // The last member: no later read goes further, so the teacher is not sent back to the same command.
  const cut: [string, ListedRow[], Odd, boolean][] = [
    ['a page fails', BUSY, { list: 'refused', listFrom: 2 }, false],
    ['rows move, and move again', [K1, ...others(20, '2031-03-04 18:00').map((r) => ({ ...r, key: r.key - 200 }))], { listMoves: 'always' }, false],
    ['the pupil has more notices in the month than a page holds', prestudy(21, '2031-03-04 18:01'), {}, true],
    ['the page does not say whether there are more', BUSY, { listOdd: 'no_pager' }, false],
  ];
  test.concurrent.each(cut)('when %s the list is cut: reconcile stays uncertain without a digest, and --abandon with an earlier one refuses', async (_what, listed, odd, lasts) => {
    const p = await lostNotice([K1]);
    const { attemptId, abandonSha256 } = (await p.settle()).attempts[0] as Json;
    expect(abandonSha256).toBeString();
    change(p.dir, { listed, odd });
    const { attempts, nextAction } = await p.settle();
    expect(attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_list_cut' }]);
    expect(attempts[0].abandonSha256).toBeUndefined();
    expect(nextAction).toContain('could not be read back to the day of the send');
    expect(nextAction.includes('Run the same command again later')).toBe(!lasts);
    expect(nextAction).toContain('ook in the LMS with the teacher whether the notice went out. As long as the list is not read the attempt stays blocked');
    const words = await run(p.dir, [...RECONCILE, '--abandon', attemptId, '--approve', abandonSha256], {}, NEXT_DAY + LATER);
    expect(words.body.reasonCode).toBe('attempt_abandon_target_invalid');
    expect(words.body.nextAction).toContain('alimtalk_list_cut');
    expect(words.body.nextAction).toContain(nextAction);
    expect((await run(p.dir, p.send, {}, NEXT_DAY + LATER)).exitCode).not.toBe(EXIT_OK);
    expect(records(p.dir).at(-1)!.state).toBe('open');
    expect(readServer(p.dir).sends.notice).toBe(1);
  });

  test('settled eleven months later it would need eleven pages: cut after the first', async () => {
    const p = await lostNotice([]);
    const { out, lists } = await asked(p.dir, () => run(p.dir, RECONCILE, {}, 305 * DAY));
    expect(out.body.data.attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_list_cut' }]);
    expect(lists).toEqual(['first']);
  });
});

describe('send_attempts_r12_a_reserved_notice_is_looked_for_in_the_month_it_is_reserved_for', () => {
  /** The last day of the month, 18:00 in Seoul; the notice is reserved for the next morning. */
  const LAST_DAY = 28 * DAY;
  const RESERVED: ListedRow = { key: 9101, at: '2031-04-01 09:00', state: '예약' };
  /** Sent at LAST_DAY with a reservation, and the answer is lost: the send page still names none, and the list shows `listed`. */
  async function lostReservation(at: string, listed: ListedRow[], more: string[] = [], first: Partial<ServerState> = {}) {
    const dir = world(first);
    const sha = (await run(dir, [...PLAN, ...more, '--reserve', at, '--out', join(dir, 'plan.json')], {}, LAST_DAY)).body.data.planSha256 as string;
    const send = ['alimtalk', 'send', '--plan', join(dir, 'plan.json'), '--approve', sha];
    await run(dir, send, { answerLost: true }, LAST_DAY);
    expect(records(dir).at(-1)).toMatchObject({ step: 'write_dispatched', reserveDay: at.slice(0, 10) });
    change(dir, { alimKey: 0, listed });
    const later = (argv: string[]) => run(dir, argv, {}, LAST_DAY + LATER);
    return { dir, later, settle: async () => (await later(RECONCILE)).body.data as Json, again: () => later(send) };
  }

  test('a lost notice reserved for the next month keeps the attempt uncertain, is named, and no second one goes out', async () => {
    const p = await lostReservation(RESERVED.at, [RESERVED]);
    const { out, lists } = await asked(p.dir, p.settle);
    expect(out.attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_list_shows_a_notice', shown: [{ alimKey: '9101', at: RESERVED.at, reserved: true }] }]);
    expect(lists).toEqual(['first', NEXT]);
    expect((await p.again()).exitCode).toBe(EXIT_REFUSED);
    expect(readServer(p.dir).sends.notice).toBe(1);
  });

  test('the word given before the reserved notice was listed does not close a resend, and the refusal names that notice', async () => {
    const p = await lostReservation(RESERVED.at, [BY_HAND], ['--allow-resend'], LISTED);
    const { attemptId, abandonSha256, shown } = (await p.settle()).attempts[0] as Json;
    expect(abandonSha256).toBeString();
    expect(shown).toBeUndefined();
    change(p.dir, { listed: [RESERVED, BY_HAND] });
    const refused = await p.later([...RECONCILE, '--abandon', attemptId, '--approve', abandonSha256]);
    expect(refused.body.reasonCode).toBe('attempt_abandon_target_invalid');
    expect(refused.body.nextAction).toContain('"alimKey":"9101"');
    expect(records(p.dir).at(-1)!.state).toBe('open');
    expect((await p.again()).body.ok).not.toBe(true);
    expect(readServer(p.dir).sends.notice).toBe(1);
  });

  test('a reservation further ahead is looked for in its own month', async () => {
    const p = await lostReservation('2031-05-02 09:00', [{ ...RESERVED, at: '2031-05-02 09:00' }]);
    const { out, lists } = await asked(p.dir, p.settle);
    expect(out.attempts).toMatchObject([{ state: 'uncertain', shown: [{ alimKey: '9101' }] }]);
    expect(lists).toEqual(['first', '2031-05', NEXT]);
  });

  test('a record that does not say what the notice was reserved for has the next month read as well; one that says it in no day is invalid', async () => {
    const p = await lostReservation(RESERVED.at, [RESERVED]);
    const saying = (reserveDay: unknown): void => writeFileSync(ledgerPathOf(p.dir), records(p.dir).map((r) => JSON.stringify({ ...r, reserveDay }) + '\n').join(''));
    saying('soon');
    expect((await p.later(RECONCILE)).body.reasonCode).toBe('ledger_unavailable');
    saying(undefined);
    expect((await p.settle()).attempts).toMatchObject([{ state: 'uncertain', reason: 'alimtalk_list_shows_a_notice' }]);
  });

  test('a notice that was to go out at once is recorded as such, and is not there when no month shows it', async () => {
    const p = await lostNotice([], LAST_DAY);
    expect(records(p.dir).at(-1)!.reserveDay).toBeNull();
    const { out, lists } = await asked(p.dir, p.settle);
    expect(out.attempts).toMatchObject([{ state: 'not_found' }]);
    expect(lists).toEqual(['first', NEXT]);
  });
});
