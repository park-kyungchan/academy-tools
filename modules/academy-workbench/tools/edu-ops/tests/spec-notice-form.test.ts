import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT_OK, EXIT_REFUSED } from '../src/types.ts';
import {
  computeAlimtalkPlanSha256, executeAlimtalkDispatch, verifyAlimtalkPlanApproval, type AlimtalkDispatchPlan, type DailyReportAlimtalkTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/dailyReportAlimtalkProtocol.ts';
import { digestWithForm, plansThatCarryAForm } from './form-bound-plan.ts';
import { NOTICE, newDir, records, removeDirs, run } from './send-attempts-jobs.ts';
import { BASE_TIME, DATE, REPORT_SEQ, readServer } from './send-attempts-world.ts';

// spec: specs/edu-ops/dailyrecord-alimtalk.md#R18 with specs/edu-ops/send-attempts.md#R10 and #R12
// Plan files that carry a StudyReport form, on the command line and below it. `spec-alimtalk-send.test.ts` has the same refusal in `runAlimtalkSend`.
afterAll(removeDirs);

const planOf = (path: string): AlimtalkDispatchPlan => JSON.parse(readFileSync(path, 'utf8')) as AlimtalkDispatchPlan;

describe('alimtalk_r18_r12_a_plan_with_a_form_leaves_nothing_behind', () => {
  test('the command line refuses it, live and dry, before any request and any record, and says what to do instead', async () => {
    const p = await NOTICE.prepare(newDir());
    const before = readServer(p.dir).requests;
    for (const [name, plan, approve] of plansThatCarryAForm(planOf(p.plan))) {
      writeFileSync(p.plan, JSON.stringify(plan));
      for (const mode of [['--approve', approve], ['--dry-run']]) {
        const { exitCode, body } = await run(p.dir, ['alimtalk', 'send', '--plan', p.plan, ...mode]);
        expect({ name, mode, exitCode, reasonCode: body.reasonCode }).toEqual({ name, mode, exitCode: EXIT_REFUSED, reasonCode: 'report_input_mismatch' });
        for (const words of ['edu-ops studyreport plan, then edu-ops studyreport save', 'plan again without one']) expect(body.nextAction).toContain(words);
      }
    }
    expect(readServer(p.dir).requests).toBe(before);
    expect(records(p.dir)).toEqual([]);
    expect((await run(p.dir, p.reconcile)).body.data.attempts).toEqual([]);

    // Nothing is left that blocks the plan which the refusal asks for.
    const again = join(p.dir, 'again.json');
    const planned = await run(p.dir, ['alimtalk', 'plan', '--date', DATE, '--target', REPORT_SEQ, '--out', again]);
    const sent = await run(p.dir, ['alimtalk', 'send', '--plan', again, '--approve', planned.body.data.planSha256]);
    expect([sent.exitCode, sent.body.data.attempt.state]).toEqual([EXIT_OK, 'confirmed']);
    expect(readServer(p.dir).sends).toMatchObject({ report: 0, notice: 1 });
  });

  test('the dispatch itself refuses it before the login, for a caller that does not come through edu-ops', async () => {
    const p = await NOTICE.prepare(newDir());
    const asked: string[] = [];
    const ask = (what: string) => async (): Promise<never> => { asked.push(what); throw new Error(what); };
    const transport: DailyReportAlimtalkTransport = { requireFreshAuth: ask('login'), get: ask('get'), postForm: ask('postForm'), postJson: ask('postJson') };
    for (const [name, plan, approvedPlanSha256] of plansThatCarryAForm(planOf(p.plan))) {
      const refusal = await executeAlimtalkDispatch(transport, { plan, approvedPlanSha256, now: BASE_TIME }).then(() => 'sent', (e: any) => e.code);
      expect([name, refusal]).toEqual([name, 'report_input_mismatch']);
    }
    expect(asked).toEqual([]);
  });
});

describe('alimtalk_r18_old_plans_are_read_as_before_or_refused', () => {
  const targetData = [{ report_seq: '6601', stu_pri_no: '77001' }];
  const shared = { schoolKey: '88001', sendUserKey: '99001', reportDate: DATE, reserveDateTime: '', allowResend: false, targetReportSeqList: ['6601'], expiresAt: '2031-03-03T09:15:00.000Z' };
  const reportInput = { formSha256: 'ab'.repeat(32), reportSeq: '6601', studentKey: '77001' };
  const otherNotices = [{ alimKey: '9300', at: '2031-03-03 19:00', kind: 'StudyReport', reserved: false, explainedBy: { by: 'teacher' as const } }];
  const file = (digest: string, members: object): AlimtalkDispatchPlan =>
    ({ protocol: 'studyreport_alimtalk_v4', ...shared, sendPayload: { schoolKey: '88001', sendUserKey: '99001', targetData, reserveDateTime: '', reportDate: DATE }, planSha256: digest, ...members }) as unknown as AlimtalkDispatchPlan;
  const verdict = (plan: AlimtalkDispatchPlan, digest: string): string => {
    try { verifyAlimtalkPlanApproval(plan, digest, BASE_TIME); return 'approved'; } catch (e: any) { return e.code; }
  };

  // Every digest here is written down as the release that made such plans computed it.
  test.each([
    ['neither member', {}, '753692174c8cfaea647f2bae84111ef84487b8406f4a8a73b07e68e48e655c46'],
    ['other notices', { otherNotices }, '1c24c9609e9b1a8b0508054d9748b6749d6ef27516e803472c08b2e4414c0847'],
  ])('a plan with %s keeps its digest, and loses it with the member taken out', (_name, members, digest) => {
    expect(computeAlimtalkPlanSha256({ ...shared, targetData, ...members })).toBe(digest);
    expect(verdict(file(digest, members), digest)).toBe('approved');
    for (const member of Object.keys(members)) expect(verdict(file(digest, { ...members, [member]: undefined }), digest)).toBe('approval_plan_mismatch');
  });

  test.each([
    ['a form', {}, 'fb5458c223efaabc49206f6477fdc95656ba825844ce9296165b25a3f850f4f2'],
    ['a form and other notices', { otherNotices }, '3ddaed8f7b8d518d9e6961737685988a3491c304c2f027984e793b2a686de3fd'],
  ])('a plan with %s is refused with its right digest, and as another plan once the form is cut out', (_name, members, digest) => {
    // Holds the digests that the other tests make to the real ones.
    expect(digestWithForm(file(digest, members), reportInput)).toBe(digest);
    expect(verdict(file(digest, { ...members, reportInput }), digest)).toBe('report_input_mismatch');
    expect(verdict(file(digest, members), digest)).toBe('approval_plan_mismatch');
  });
});
