import { expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { AcademyHttpClient } from '../../src/lms/academyHttpClient';
import * as journalHttp from '../../src/lms/lessonJournalHttp';

const loginHtml =
  '<form id="loginForm" name="loginForm" method="post">' +
  '<input name="p_process"><input name="p_prino"><input name="p_groupno">' +
  '<input name="userpwd"><input name="userid"><input name="cf_pc">' +
  '<input name="cf_user"><input name="autoLoginCheck"><input name="autoLoginKey">' +
  '</form><script>' +
  'document.loginForm.action = "/servlet/controller.login.LoginServlet";' +
  'document.loginForm.p_process.value = "c_login";' +
  '</script>';

const principalHtml =
  '<a href="/logout">Invented Teacher- [로그아웃]</a>' +
  '<form name="userForm"><input name="pri_no" value="99001"></form>' +
  '<form name="form1"><input name="g_pri_no" value="99001">' +
  '<input name="g_clg_no" value="88001"><input name="g_mem_type" value="teacher"></form>';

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

const FAKE_MEMO_FN = `function onFoStuMemo(idx, stu_pri_no, course_seq) {
  var val = document.getElementById("stu_memo_txt" + idx).value;
  var url = "/servlet/controller.cct.tutor.DayRecordServlet?reqCmd=udtStuMemo&stu_memo_txt=" + val;
  return url;
}`;
const FAKE_MEMO_FN_CHANGED = FAKE_MEMO_FN.replace('var val =', 'var next =');
const FAKE_MEMO_SHA = createHash('sha256').update(FAKE_MEMO_FN, 'utf8').digest('hex');

const sixFieldScripts = [
  ['onAttn', 'udtAttn'],
  ['onFoPrg', 'udtPrg'],
  ['onFoHw', 'udtHw'],
  ['onFoMm', 'udtMemo'],
  ['setDailyTest', 'SetDailyTest'],
  ['openHomeWorkRate', 'SetHomeWorkRate'],
]
  .map(([name, selector]) => `function ${name}(){request("/fixed?reqCmd=${selector}");}`)
  .join('\n');

const popupScript = 'var g_param = "";\n$("#homework_confirm").click(function(){send("/fixed",g_param);});';

const optionHtml = Object.entries(journalHttp.JOURNAL_HTTP_SOURCE_CONTRACT.assessmentLabels)
  .flatMap(([field, values]) =>
    Object.entries(values).map(([value, label]) => `<td><input name="${field}" value="${value}">${label}</td>`),
  )
  .join('');

function buildDayRecordPage(memoFn: string | null): string {
  const rowHtml =
    `<table><tbody><tr>` +
    `<td><a onclick="onOpenDaysMain(13);">Invented Learner</a></td>` +
    `<td><input name="stu_memo_txt0" value="" onfocusout="onFoStuMemo(0,77001,5)"></td>` +
    `<td><input name="attn0" value="Y" onchange="onAttn(0,5,77001,13,88001)"></td>` +
    `<td><button onclick="setDailyTest(13,88001,0)"></button><input name="h_daily_test" type="hidden" value="-1"></td>` +
    `<td><button onclick="openHomeWorkRate(12,88001,0)"></button><input name="h_homework_rate" type="hidden" value="3"></td>` +
    `<td><input name="prg0" value="Invented progress" onfocusout="onFoPrg(0,5,77001,13,88001)"></td>` +
    `<td><input name="hw0" value="Invented homework" onfocusout="onFoHw(0,5,77001,13,88001)"></td>` +
    `<td><input name="mm0" value="Invented memo" onfocusout="onFoMm(0,5,77001,13,88001)"></td>` +
    `</tr></tbody></table>`;
  return (
    `<html><body>` +
    `<script>\n${sixFieldScripts}\n${memoFn ?? ''}\n${popupScript}\n</script>` +
    `<table><tr>${optionHtml}</tr></table>` +
    rowHtml +
    `</body></html>`
  );
}

const prevXml =
  '<records><record>' +
  ['1', '2099-01-02', '5', 'x', target.studentName, 'x', 'x', 'x', 'x', 'x', '12', '77001', '88001'].join('!') +
  '</record></records>';

interface MockState {
  progress: string;
  homework: string;
  lessonMemo: string;
  attendance: string;
  persistentMemo: string;
  memoFn: string | null;
}

async function makeClient(
  initial: Partial<MockState> = {},
  onWrite?: (url: URL, init: RequestInit, state: MockState) => Response | void | never,
) {
  const state: MockState = {
    progress: 'Invented progress',
    homework: 'Invented homework',
    lessonMemo: 'Invented memo',
    attendance: 'Y',
    persistentMemo: '이전 지속 사항',
    memoFn: FAKE_MEMO_FN,
    ...initial,
  };
  const sentWrites: { url: URL; method: string; params: [string, string][] }[] = [];
  let authStep = 0;

  const client = new AcademyHttpClient(
    { teacherLabel: 'Invented Teacher', teacherKey: '99001', collegeKey: '88001' },
    async (rawUrl, init) => {
      authStep++;
      if (authStep <= 3) return new Response(authStep === 1 ? loginHtml : principalHtml);
      const url = new URL(String(rawUrl));
      const method = String(init?.method ?? 'GET').toUpperCase();
      if (url.pathname === '/servlet/controller.cct.tutor.CourseScheduleServlet') {
        return new Response(prevXml);
      }
      if (url.pathname === '/servlet/controller.cct.tutor.DayRecordServlet' && method === 'POST') {
        return new Response(buildDayRecordPage(state.memoFn));
      }
      if (url.pathname === '/servlet/controller.cct.tutor.DayRecordServlet' && method === 'GET') {
        sentWrites.push({ url, method, params: [...url.searchParams.entries()] });
        if (onWrite) {
          const res = onWrite(url, init as RequestInit, state);
          if (res) return res;
        }
        const cmd = url.searchParams.get('reqCmd');
        if (cmd === 'udtStuMemo') state.persistentMemo = url.searchParams.get('stu_memo_txt') ?? '';
        if (cmd === 'udtPrg') state.progress = url.searchParams.get('prg_txt') ?? '';
        return new Response('ok');
      }
      throw new Error(`unexpected_request:${method}:${url.pathname}`);
    },
  );

  await client.authenticate({ username: 'inventedUser', password: 'inventedPassword' });
  client.execute = (async () => ({
    dayRecords: [
      {
        ...target,
        fields: {
          progress: state.progress,
          homework: state.homework,
          lessonMemo: state.lessonMemo,
          attendance: state.attendance,
          persistentMemo: state.persistentMemo,
        },
      },
    ],
  })) as never;

  const wireSpy = spyOn(journalHttp, 'assertJournalWireQualified').mockImplementation(() => {});
  const pinSpy = spyOn(journalHttp, 'journalMemoHandlerSha256').mockReturnValue(FAKE_MEMO_SHA);
  const approveAll = {
    consumeApproval: async (a: journalHttp.JournalHttpAction) => ({
      status: 'verified' as const,
      actionDigest: journalHttp.journalHttpActionDigest(a),
    }),
  };

  return {
    client,
    state,
    sentWrites,
    approveAll,
    restore: () => {
      wireSpy.mockRestore();
      pinSpy.mockRestore();
      client.close();
    },
  };
}

test('contract keeps six fields separate and adds studentMemo with exact wire metadata and scope', () => {
  expect(journalHttp.journalHttpFields).toEqual([
    'progress',
    'homework',
    'lessonMemo',
    'attendance',
    'dailyTestAssessment',
    'previousHomeworkAssessment',
  ]);
  expect(journalHttp.JOURNAL_HTTP_MEMO_FIELD).toBe('studentMemo');
  expect(journalHttp.JOURNAL_MEMO_HANDLER_SHA256).toBe(
    '6e16a18c9b069d835d94f25f32db9e5e3e65fc1315ee9f11695610117d0b3b53',
  );
  expect(journalHttp.JOURNAL_HTTP_SOURCE_CONTRACT.fields.studentMemo).toEqual({
    method: 'GET',
    path: '/servlet/controller.cct.tutor.DayRecordServlet',
    selector: 'udtStuMemo',
    valueParameter: 'stu_memo_txt',
    target: 'pupil_and_course',
  });
  expect(journalHttp.JOURNAL_HTTP_SOURCE_CONTRACT.scope).not.toContain('no persistent memo');
});

test('digest of an old six-field action without restores is byte-identical to pre-change baseline', () => {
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

test('studentMemo action validates effectRecordKey=courseKey, width<=400, no line break/control char, and restores rules', () => {
  const base = {
    attemptId: 'memo-once',
    target,
    field: 'studentMemo' as journalHttp.JournalHttpField,
    effectRecordKey: target.courseKey,
    before: 'old',
    after: '새 메모',
    wireDigest: 'a'.repeat(64),
  };
  expect(() => journalHttp.validateJournalHttpAction(base)).not.toThrow();
  expect(() => journalHttp.validateJournalHttpAction({ ...base, effectRecordKey: target.recordKey })).toThrow(
    'journal_http_effect_record_conflict',
  );
  // Empty clearing passes
  expect(() => journalHttp.validateJournalHttpAction({ ...base, after: '' })).not.toThrow();
  // Width 400 passes, 401 refused
  expect(() => journalHttp.validateJournalHttpAction({ ...base, after: 'a'.repeat(400) })).not.toThrow();
  expect(() => journalHttp.validateJournalHttpAction({ ...base, after: 'a'.repeat(401) })).toThrow(
    'journal_http_text_too_long',
  );
  // Line break and control chars refused without restores
  for (const bad of ['첫줄\n둘째줄', '첫줄\r둘째줄', 'tab\there', 'nul\u0000byte', 'del\u007fchar']) {
    expect(() => journalHttp.validateJournalHttpAction({ ...base, after: bad })).toThrow(
      'journal_http_memo_line_rejected',
    );
  }
  // restores with 1200 units and line break passes, and changes digest
  const restoreSha = 'c'.repeat(64);
  const longRestore = '가'.repeat(599) + '\n' + 'b'; // 599*2 + 1 + 1 = 1200 wire units
  const restored: journalHttp.JournalHttpAction = { ...base, after: longRestore, restores: restoreSha };
  expect(() => journalHttp.validateJournalHttpAction(restored)).not.toThrow();
  const shortA = journalHttp.journalHttpActionDigest(base);
  const shortB = journalHttp.journalHttpActionDigest({ ...base, restores: restoreSha });
  expect(shortB).not.toBe(shortA);
  // restores over 2000 refused
  expect(() =>
    journalHttp.validateJournalHttpAction({
      ...base,
      after: 'a'.repeat(2001),
      restores: restoreSha,
    }),
  ).toThrow('journal_http_text_too_long');
  // restores on any non-memo field refused
  expect(() =>
    journalHttp.validateJournalHttpAction({
      ...base,
      field: 'progress',
      effectRecordKey: target.recordKey,
      after: 'valid',
      restores: restoreSha,
    }),
  ).toThrow('journal_http_action_rejected');
  // malformed restores sha refused
  expect(() =>
    journalHttp.validateJournalHttpAction({
      ...base,
      restores: 'not-hex',
    }),
  ).toThrow('journal_http_action_rejected');
});

test('inspectDayRecordWire exposes memoHandler outside functions and keeps six-field journalWireDigest identical', async () => {
  const withMemo = await makeClient({ memoFn: FAKE_MEMO_FN });
  // The cutter of the six handlers reads up to the next `function`, so the page without the memo keeps a neighbour there.
  const withoutMemo = await makeClient({ memoFn: 'function neighbour(){}' });
  try {
    const req = {
      family: 'day_record',
      teacherLabel: 'Invented Teacher',
      date: target.date,
      groupIds: [target.groupId],
      studentNames: [target.studentName],
    };
    const [w1] = await withMemo.client.inspectDayRecordWire(req);
    const [w2] = await withoutMemo.client.inspectDayRecordWire(req);
    expect(w1!.memoHandler).toBe(FAKE_MEMO_FN);
    expect(w2!.memoHandler).toBeNull();
    expect(Object.hasOwn(w1!.functions, 'onFoStuMemo')).toBe(false);
    expect(journalHttp.journalWireDigest(w1!)).toBe(journalHttp.journalWireDigest(w2!));
  } finally {
    withMemo.restore();
    withoutMemo.restore();
  }
});

test('journalState with {memo:true} pins raw UTF-8 SHA-256 and renames persistentMemo to studentMemo; without option stays unchanged', async () => {
  const f = await makeClient({ persistentMemo: '  지속 사항\r\n원본  ' });
  try {
    const plain = await f.client.journalState(target);
    expect(plain.fields.persistentMemo).toBe('  지속 사항\r\n원본  ');
    expect(Object.hasOwn(plain.fields, 'studentMemo')).toBe(false);

    const withMemo = await f.client.journalState(target, { memo: true });
    expect(withMemo.fields.studentMemo).toBe('  지속 사항\r\n원본  ');
    expect(Object.hasOwn(withMemo.fields, 'persistentMemo')).toBe(false);

    // Production pin without spy rejects the made-up function
    f.restore();
    const unmocked = await makeClient({ memoFn: FAKE_MEMO_FN });
    const restorePinSpyOnly = spyOn(journalHttp, 'journalMemoHandlerSha256').mockReturnValue(
      '6e16a18c9b069d835d94f25f32db9e5e3e65fc1315ee9f11695610117d0b3b53',
    );
    try {
      await expect(unmocked.client.journalState(target, { memo: true })).rejects.toThrow(
        'journal_memo_wire_not_qualified',
      );
    } finally {
      restorePinSpyOnly.mockRestore();
      unmocked.restore();
    }
  } finally {
    f.restore();
  }
});

test('applyJournalAction sends exact GET parameter order, Hangul decoded equal, no record_seq or cm_seq, and supports clearing', async () => {
  const f = await makeClient({ persistentMemo: '기존 메모' });
  try {
    const before = await f.client.journalState(target, { memo: true });
    const memoText = '한글 지속 사항 메모';
    const action: journalHttp.JournalHttpAction = {
      attemptId: 'memo-save-1',
      target,
      field: 'studentMemo',
      effectRecordKey: target.courseKey,
      before: before.fields.studentMemo!,
      after: memoText,
      wireDigest: before.wireDigest,
    };
    const res = await f.client.applyJournalAction(action, f.approveAll);
    expect(res.status).toBe('persisted');
    expect(res.transport).toBe('returned');
    expect(f.sentWrites).toHaveLength(1);
    const sent = f.sentWrites[0]!;
    expect(sent.method).toBe('GET');
    expect(sent.url.pathname).toBe('/servlet/controller.cct.tutor.DayRecordServlet');
    expect(sent.params.map(([k]) => k)).toEqual([
      'reqCmd',
      'stu_memo_txt',
      'stu_pri_no',
      'tut_pri_no',
      'course_seq',
      'dummy',
    ]);
    expect(sent.url.searchParams.get('reqCmd')).toBe('udtStuMemo');
    expect(sent.url.searchParams.get('stu_memo_txt')).toBe(memoText);
    expect(sent.url.searchParams.get('stu_pri_no')).toBe(target.studentKey);
    expect(sent.url.searchParams.get('tut_pri_no')).toBe(target.teacherKey);
    expect(sent.url.searchParams.get('course_seq')).toBe(target.courseKey);
    expect(sent.url.searchParams.has('record_seq')).toBe(false);
    expect(sent.url.searchParams.has('cm_seq')).toBe(false);
    expect(sent.url.searchParams.get('dummy')).toBeTruthy();

    // Clearing (empty text is sent too)
    const clearAction: journalHttp.JournalHttpAction = {
      attemptId: 'memo-clear-1',
      target,
      field: 'studentMemo' as journalHttp.JournalHttpField,
      effectRecordKey: target.courseKey,
      before: memoText,
      after: '',
      wireDigest: before.wireDigest,
    };
    const cleared = await f.client.applyJournalAction(clearAction, f.approveAll);
    expect(cleared.status).toBe('persisted');
    expect(f.sentWrites).toHaveLength(2);
    expect(f.sentWrites[1]!.url.searchParams.has('stu_memo_txt')).toBe(true);
    expect(f.sentWrites[1]!.url.searchParams.get('stu_memo_txt')).toBe('');
  } finally {
    f.restore();
  }
});

test('changed onFoStuMemo refuses only studentMemo before any send while progress still saves', async () => {
  const f = await makeClient({ memoFn: FAKE_MEMO_FN_CHANGED });
  try {
    const plain = await f.client.journalState(target);
    const memoAction: journalHttp.JournalHttpAction = {
      attemptId: 'memo-drift-handler',
      target,
      field: 'studentMemo' as journalHttp.JournalHttpField,
      effectRecordKey: target.courseKey,
      before: '이전 지속 사항',
      after: '새 메모',
      wireDigest: plain.wireDigest,
    };
    await expect(f.client.applyJournalAction(memoAction, f.approveAll)).rejects.toThrow(
      'journal_memo_wire_not_qualified',
    );
    expect(f.sentWrites).toHaveLength(0);

    const progressAction: journalHttp.JournalHttpAction = {
      attemptId: 'progress-ok',
      target,
      field: 'progress',
      effectRecordKey: target.recordKey,
      before: plain.fields.progress!,
      after: 'Updated progress',
      wireDigest: plain.wireDigest,
    };
    const progressRes = await f.client.applyJournalAction(progressAction, f.approveAll);
    expect(progressRes.status).toBe('persisted');
    expect(f.sentWrites).toHaveLength(1);
    expect(f.sentWrites[0]!.url.searchParams.get('reqCmd')).toBe('udtPrg');
  } finally {
    f.restore();
  }
});

test('memo before drift sends nothing; collateral drift is conflict; uncertain send that arrived is persisted', async () => {
  const drift = await makeClient({ persistentMemo: 'server-changed' });
  try {
    const state = await drift.client.journalState(target, { memo: true });
    await expect(
      drift.client.applyJournalAction(
        {
          attemptId: 'memo-before-drift',
          target,
          field: 'studentMemo',
          effectRecordKey: target.courseKey,
          before: 'stale-draft',
          after: '새 메모',
          wireDigest: state.wireDigest,
        },
        drift.approveAll,
      ),
    ).rejects.toThrow('journal_http_before_drift');
    expect(drift.sentWrites).toHaveLength(0);
  } finally {
    drift.restore();
  }

  const collateral = await makeClient({ persistentMemo: 'old' }, (url, _init, state) => {
    state.persistentMemo = url.searchParams.get('stu_memo_txt') ?? '';
    state.progress = 'changed-elsewhere';
    return new Response('ok');
  });
  try {
    const state = await collateral.client.journalState(target, { memo: true });
    const res = await collateral.client.applyJournalAction(
      {
        attemptId: 'memo-collateral',
        target,
        field: 'studentMemo',
        effectRecordKey: target.courseKey,
        before: 'old',
        after: 'new',
        wireDigest: state.wireDigest,
      },
      collateral.approveAll,
    );
    expect(res.status).toBe('conflict');
  } finally {
    collateral.restore();
  }

  const uncertain = await makeClient({ persistentMemo: 'old' }, (url, _init, state) => {
    state.persistentMemo = url.searchParams.get('stu_memo_txt') ?? '';
    throw new Error('synthetic_reset_after_commit');
  });
  try {
    const state = await uncertain.client.journalState(target, { memo: true });
    const res = await uncertain.client.applyJournalAction(
      {
        attemptId: 'memo-uncertain',
        target,
        field: 'studentMemo',
        effectRecordKey: target.courseKey,
        before: 'old',
        after: 'arrived-memo',
        wireDigest: state.wireDigest,
      },
      uncertain.approveAll,
    );
    expect(res.status).toBe('persisted');
    expect(res.transport).toBe('uncertain');
    expect(res.automaticRetryAllowed).toBe(false);
    expect(uncertain.sentWrites).toHaveLength(1);
  } finally {
    uncertain.restore();
  }
});
