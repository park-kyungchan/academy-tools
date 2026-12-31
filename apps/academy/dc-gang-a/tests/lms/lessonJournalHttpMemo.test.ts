import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import * as journalHttp from '../../src/lms/lessonJournalHttp';

const target: journalHttp.JournalHttpTarget = {
  studentName: 'Invented Learner',
  date: '2099-01-05',
  groupId: '3',
  teacherKey: '99001',
  studentKey: '77001',
  courseKey: '5',
  recordKey: '13',
  membershipKey: '88001',
};

const baseMemoState = () => ({
  target,
  fields: {
    progress: 'old progress',
    homework: 'old homework',
    lessonMemo: 'old lesson memo',
    attendance: 'Y',
    studentMemo: '이전 지속 사항',
    dailyTestAssessment: '-1',
    previousHomeworkAssessment: '-1',
  },
  previousRecordKey: '12',
  previousDate: '2099-01-02',
  wireDigest: 'a'.repeat(64),
});

test('contract keeps six fields separate and adds studentMemo wire metadata and updated scope', () => {
  expect(journalHttp.journalHttpFields).toEqual([
    'progress',
    'homework',
    'lessonMemo',
    'attendance',
    'dailyTestAssessment',
    'previousHomeworkAssessment',
  ]);
  expect((journalHttp as Record<string, unknown>).JOURNAL_HTTP_MEMO_FIELD).toBe('studentMemo');
  expect((journalHttp as Record<string, unknown>).JOURNAL_MEMO_HANDLER_SHA256).toBe(
    '6e16a18c9b069d835d94f25f32db9e5e3e65fc1315ee9f11695610117d0b3b53',
  );
  expect((journalHttp.JOURNAL_HTTP_SOURCE_CONTRACT.fields as Record<string, unknown>).studentMemo).toEqual({
    method: 'GET',
    path: '/servlet/controller.cct.tutor.DayRecordServlet',
    selector: 'udtStuMemo',
    valueParameter: 'stu_memo_txt',
    target: 'pupil_and_course',
  });
  expect(journalHttp.JOURNAL_HTTP_SOURCE_CONTRACT.scope).not.toContain('no persistent memo');
});

test('digest of an old six-field action without restores is unchanged', () => {
  const oldAction: journalHttp.JournalHttpAction = {
    attemptId: 'invented-once',
    target,
    field: 'progress',
    effectRecordKey: '13',
    before: '',
    after: 'Invented mapped unit inspection.',
    wireDigest: 'a'.repeat(64),
  };
  expect(Object.keys(oldAction)).toEqual([
    'attemptId',
    'target',
    'field',
    'effectRecordKey',
    'before',
    'after',
    'wireDigest',
  ]);
  expect(journalHttp.journalHttpActionDigest(oldAction)).toBe(
    'fa8d4897386c55200f780104b392fc50569e45a2e5e944825d48ea14139f602a',
  );
});

test('memo handler pin checks raw UTF-8 SHA-256 and refuses null, empty, or changed text', () => {
  const check = (journalHttp as Record<string, unknown>).assertJournalMemoHandlerQualified as (
    memoHandler: string | null,
    expectedSha256?: string,
  ) => void;
  const fakeFn = 'function onFoStuMemo(i,s,c){return "한글";}';
  const fakeSha = createHash('sha256').update(fakeFn, 'utf8').digest('hex');
  expect(() => check(fakeFn, fakeSha)).not.toThrow();
  expect(() => check(fakeFn + ' ', fakeSha)).toThrow('journal_memo_wire_not_qualified');
  expect(() => check(null, fakeSha)).toThrow('journal_memo_wire_not_qualified');
  expect(() => check('', fakeSha)).toThrow('journal_memo_wire_not_qualified');
  expect(() => check(fakeFn)).toThrow('journal_memo_wire_not_qualified');
});

test('studentMemo validation checks courseKey, clearing, width 400/401, line breaks/control chars, and restores up to 2000', () => {
  const base = {
    attemptId: 'memo-once',
    target,
    field: 'studentMemo' as journalHttp.JournalHttpField,
    effectRecordKey: target.courseKey,
    before: '이전 지속 사항',
    after: '새 지속 사항',
    wireDigest: 'a'.repeat(64),
  };
  expect(() => journalHttp.validateJournalHttpAction(base)).not.toThrow();
  expect(() => journalHttp.validateJournalHttpAction({ ...base, effectRecordKey: target.recordKey })).toThrow(
    'journal_http_effect_record_conflict',
  );
  // Empty clearing passes
  expect(() => journalHttp.validateJournalHttpAction({ ...base, after: '' })).not.toThrow();
  // 400 units pass, 401 refused
  expect(() => journalHttp.validateJournalHttpAction({ ...base, after: 'a'.repeat(400) })).not.toThrow();
  expect(() => journalHttp.validateJournalHttpAction({ ...base, after: '가'.repeat(200) })).not.toThrow();
  expect(() => journalHttp.validateJournalHttpAction({ ...base, after: 'a'.repeat(401) })).toThrow(
    'journal_http_text_too_long',
  );
  // Line breaks and control chars refused without restores
  for (const bad of ['첫줄\n둘째줄', '첫줄\r둘째줄', 'tab\there', 'nul\u0000byte', 'del\u007fchar']) {
    expect(() => journalHttp.validateJournalHttpAction({ ...base, after: bad })).toThrow(
      'journal_http_memo_line_rejected',
    );
  }
  // restores with 1200 units and line break passes and alters digest
  const restoreSha = 'c'.repeat(64);
  const longRestore = '가'.repeat(599) + '\n' + 'b'; // 599*2 + 1 + 1 = 1200
  const restored = { ...base, after: longRestore, restores: restoreSha } as journalHttp.JournalHttpAction;
  expect(() => journalHttp.validateJournalHttpAction(restored)).not.toThrow();
  expect(journalHttp.journalHttpActionDigest({ ...base, restores: restoreSha } as journalHttp.JournalHttpAction)).not.toBe(
    journalHttp.journalHttpActionDigest(base),
  );
  expect(() =>
    journalHttp.validateJournalHttpAction({ ...base, after: 'a'.repeat(2000), restores: restoreSha } as journalHttp.JournalHttpAction),
  ).not.toThrow();
  expect(() =>
    journalHttp.validateJournalHttpAction({ ...base, after: 'a'.repeat(2001), restores: restoreSha } as journalHttp.JournalHttpAction),
  ).toThrow('journal_http_text_too_long');
  // restores disallowed on non-memo fields and requires 64 hex
  expect(() =>
    journalHttp.validateJournalHttpAction({
      ...base,
      field: 'progress',
      effectRecordKey: target.recordKey,
      after: 'valid',
      restores: restoreSha,
    } as journalHttp.JournalHttpAction),
  ).toThrow('journal_http_action_rejected');
  expect(() =>
    journalHttp.validateJournalHttpAction({ ...base, restores: 'short' } as journalHttp.JournalHttpAction),
  ).toThrow('journal_http_action_rejected');
  expect(() =>
    journalHttp.validateJournalHttpAction({ ...base, restores: undefined } as journalHttp.JournalHttpAction),
  ).toThrow('journal_http_action_rejected');
});

test('applyJournalHttpAction enforces courseKey in verifiedState, before drift, collateral conflict, and uncertain readback', async () => {
  const action = {
    attemptId: 'memo-apply',
    target,
    field: 'studentMemo' as journalHttp.JournalHttpField,
    effectRecordKey: target.courseKey,
    before: '이전 지속 사항',
    after: '새 메모',
    wireDigest: 'a'.repeat(64),
  };

  // verifiedState refuses wrong effectRecordKey even if validate were bypassed (simulated by drifting state courseKey)
  const driftedTargetState = baseMemoState();
  driftedTargetState.target = { ...target, courseKey: '99' };
  let writes = 0;
  const approve = async (a: journalHttp.JournalHttpAction) => ({
    status: 'verified' as const,
    actionDigest: journalHttp.journalHttpActionDigest(a),
  });
  await expect(
    journalHttp.applyJournalHttpAction(action, {
      read: async () => structuredClone(driftedTargetState),
      write: async () => { writes++; },
      consumeApproval: approve,
    }),
  ).rejects.toThrow('journal_http_source_drift');
  expect(writes).toBe(0);

  // Before drift sends nothing
  const driftedMemo = baseMemoState();
  driftedMemo.fields.studentMemo = 'changed elsewhere';
  await expect(
    journalHttp.applyJournalHttpAction(action, {
      read: async () => structuredClone(driftedMemo),
      write: async () => { writes++; },
      consumeApproval: approve,
    }),
  ).rejects.toThrow('journal_http_before_drift');
  expect(writes).toBe(0);

  // Collateral field change -> conflict
  const collateral = baseMemoState();
  const conflictRes = await journalHttp.applyJournalHttpAction(action, {
    read: async () => structuredClone(collateral),
    write: async () => {
      collateral.fields.studentMemo = action.after;
      collateral.fields.progress = 'collateral drift';
    },
    consumeApproval: approve,
  });
  expect(conflictRes.status).toBe('conflict');

  // Uncertain send that arrived -> persisted, 1 write, 2 reads, no retry
  const uncertain = baseMemoState();
  let uWrites = 0;
  let uReads = 0;
  const uncertainRes = await journalHttp.applyJournalHttpAction(action, {
    read: async () => {
      uReads++;
      return structuredClone(uncertain);
    },
    write: async () => {
      uWrites++;
      uncertain.fields.studentMemo = action.after;
      throw Error('synthetic-timeout');
    },
    consumeApproval: approve,
  });
  expect(uncertainRes.status).toBe('persisted');
  expect(uncertainRes.transport).toBe('uncertain');
  expect(uncertainRes.automaticRetryAllowed).toBe(false);
  expect(uWrites).toBe(1);
  expect(uReads).toBe(2);

  // Clearing (empty text) persists
  const clearState = baseMemoState();
  const clearRes = await journalHttp.applyJournalHttpAction(
    { ...action, attemptId: 'memo-clear', after: '' },
    {
      read: async () => structuredClone(clearState),
      write: async (a) => {
        clearState.fields.studentMemo = a.after;
      },
      consumeApproval: approve,
    },
  );
  expect(clearRes.status).toBe('persisted');
  expect(clearState.fields.studentMemo).toBe('');
});
