import {describe,expect,test} from 'bun:test';
import {
  ALIMTALK_CANCEL_PATH,
  ALIMTALK_LIST_PATH,
  ALIMTALK_SEND_PATH,
  COURSE_COMMON_SERVLET_PATH,
  DAILY_REPORT_FORM_FIELDS,
  DailyReportAlimtalkRefusal,
  buildDailyReportForm,
  buildDailyReportViewUrl,
  buildSendStudyReportPagePath,
  cancelScheduledAlimtalk,
  detectAlimtalkDuplicates,
  encodeDailyReportFormBody,
  executeAlimtalkDispatch,
  parseAlimtalkListHtml,
  parseSendStudyReportAlimtalkPage,
  parseSetDailyReportDataResponse,
  planAlimtalkDispatch,
  planCancelAlimtalk,
  readAlimtalkListBackTo,
  saveDailyReport,
  alimtalkKindsConflict,
  type AlimtalkListRow,
  type DailyReportAlimtalkTransport,
  type DailyReportFormInput,
  type HttpResponseLike,
} from '../src/lms/dailyReportAlimtalkProtocol';
import {emptyListPage,listAnswer,listPageEnd} from './alimtalkListPage';

const BASE_TIME = Date.UTC(2031, 2, 3, 12, 0, 0);

function validDailyReportInput(overrides: Partial<DailyReportFormInput> = {}): DailyReportFormInput {
  return {
    tutor_pri_no: '800001',
    the_date: '2031-03-03',
    report_seq: '',
    stu_pri_no: '9000001',
    record_seq: '7000101',
    cm_seq: '6000201',
    clg_name_out: 'Academy Branch Alpha',
    progress_class: 'Unit 2 Rational Numbers',
    homework_rate: 'A',
    daily_test: '90',
    today_homework: 'Workbook p.12-15',
    word_delivere: 'Steady concentration in class',
    total_eval: 'Good mastery of core concepts',
    ...overrides,
  };
}

function buildSendPageHtml(options: {
  schoolKey?: string;
  sendUserKey?: string;
  reportDate?: string;
  allList: Record<string, unknown>[];
  useJsonParse?: boolean;
}): string {
  const schoolKey = options.schoolKey ?? '4100';
  const sendUserKey = options.sendUserKey ?? '800001';
  const reportDate = options.reportDate ?? '2031-03-03';
  const listExpr = options.useJsonParse
    ? `JSON.parse(${JSON.stringify(JSON.stringify(options.allList))})`
    : JSON.stringify(options.allList);
  return `<!doctype html><html><body><script>
    var schoolKey = "${schoolKey}";
    var sendUserKey = "${sendUserKey}";
    var reportDate = "${reportDate}";
    var allList = ${listExpr};
  </script></body></html>`;
}

function buildAlimtalkListHtml(rows: {
  alimKey?: number;
  reportSeq?: string;
  studentKey?: string;
  sentAt: string;
  studentName: string;
  templateTitle: string;
  status: string;
  sender: string;
}[]): string {
  const trs = rows.map(r => {
    const attrs = [
      r.alimKey ? `data-alim-key="${r.alimKey}"` : '',
      r.reportSeq ? `data-report-seq="${r.reportSeq}"` : '',
      r.studentKey ? `data-stu-pri-no="${r.studentKey}"` : '',
    ].filter(Boolean).join(' ');
    // Only a notice that is still going out has the control; a row that has one is never read as cancelled.
    const cancelBtn = r.alimKey && /예약/.test(r.status) && !/취소/.test(r.status) ? `<button onclick="cancelAlimtalk(${r.alimKey})">cancel</button>` : '';
    return `<tr ${attrs}><td>${r.sentAt}</td><td>${r.studentName}</td><td>${r.templateTitle}</td><td>${r.status} ${cancelBtn}</td><td>${r.sender}</td></tr>`;
  }).join('\n');
  return `<!doctype html><html><body><table>
    <thead><tr><th>일시</th><th>학생</th><th>템플릿</th><th>상태</th><th>발신자</th></tr></thead>
    <tbody>${trs || '<tr><td colspan="5">조회된 데이터가 없습니다.</td></tr>'}</tbody>
  </table>${listPageEnd('2031-03')}</body></html>`;
}

interface RecordedCall {
  kind: 'auth' | 'get' | 'postForm' | 'postJson';
  path?: string;
  body?: string;
  headers?: Readonly<Record<string, string>>;
}

function createMockTransport(handlers: {
  requireFreshAuth?: () => Promise<void>;
  get?: (path: string, callIndex: number) => Promise<HttpResponseLike>;
  postForm?: (path: string, body: string, headers: Readonly<Record<string, string>>) => Promise<HttpResponseLike>;
  postJson?: (path: string, body: string, headers: Readonly<Record<string, string>>) => Promise<HttpResponseLike>;
}) {
  const calls: RecordedCall[] = [];
  let getIdx = 0;
  const transport: DailyReportAlimtalkTransport = {
    async requireFreshAuth() {
      calls.push({kind: 'auth'});
      if (handlers.requireFreshAuth) await handlers.requireFreshAuth();
    },
    async get(path) {
      const idx = getIdx++;
      calls.push({kind: 'get', path});
      if (!handlers.get) throw new Error(`unexpected GET ${path}`);
      return handlers.get(path, idx);
    },
    async postForm(path, body, headers) {
      calls.push({kind: 'postForm', path, body, headers});
      if (!handlers.postForm) throw new Error(`unexpected postForm ${path}`);
      return handlers.postForm(path, body, headers);
    },
    async postJson(path, body, headers) {
      calls.push({kind: 'postJson', path, body, headers});
      if (!handlers.postJson) throw new Error(`unexpected postJson ${path}`);
      return handlers.postJson(path, body, headers);
    },
  };
  return {transport, calls};
}

describe('dailyReportAlimtalkProtocol — StudyReport Save (SetDailyReportData)', () => {
  test('validates all 14 #dailyForm fields, encodes canonical form body, and builds DailyReportView URL', () => {
    const form = buildDailyReportForm(validDailyReportInput());
    expect(Object.keys(form)).toEqual([...DAILY_REPORT_FORM_FIELDS]);
    expect(Object.keys(form).length).toBe(14);
    expect(form.reqCmd).toBe('SetDailyReportData');

    const encoded = encodeDailyReportFormBody(form);
    const params = new URLSearchParams(encoded);
    expect([...params.keys()]).toEqual([...DAILY_REPORT_FORM_FIELDS]);
    expect(params.get('stu_pri_no')).toBe('9000001');
    expect(params.get('word_delivere')).toBe('Steady concentration in class');

    const viewUrl = buildDailyReportViewUrl({reportSeq: '551234', clgNameOut: 'Academy Branch Alpha'});
    expect(viewUrl).toBe(
      '/servlet/controller.cct.common.CourseCommonServlet?reqCmd=DailyReportView&report_seq=551234&clg_name_out=Academy+Branch+Alpha',
    );
  });

  test('refuses invalid #dailyForm inputs and non-OK SetDailyReportData responses with 0 retries', async () => {
    expect(() => buildDailyReportForm({...validDailyReportInput(), the_date: '2031-02-30'})).toThrow(DailyReportAlimtalkRefusal);
    expect(() => buildDailyReportForm({...validDailyReportInput(), stu_pri_no: '0'})).toThrow(DailyReportAlimtalkRefusal);
    expect(() => buildDailyReportForm({...validDailyReportInput(), extra_field: 'x'} as DailyReportFormInput)).toThrow(DailyReportAlimtalkRefusal);

    expect(() => parseSetDailyReportDataResponse('{"result":"FAIL","report_seq":0}')).toThrow('daily_report_save_failed');
    expect(() => parseSetDailyReportDataResponse('{"result":"OK","report_seq":0}')).toThrow('daily_report_response_unreadable');
    expect(() => parseSetDailyReportDataResponse('<html>error</html>')).toThrow('daily_report_response_unreadable');

    const {transport, calls} = createMockTransport({
      async postForm() {
        return {status: 200, body: JSON.stringify({result: 'OK', report_seq: 551234})};
      },
      async get() {
        return {status: 200, body: '<html><body><div>StudyReport Preview</div></body></html>'};
      },
    });
    const res = await saveDailyReport(transport, validDailyReportInput());
    expect(res.status).toBe('saved');
    if (res.status === 'saved') {
      expect(res.reportSeq).toBe('551234');
      expect(res.viewVerified).toBe(true);
      expect(res.writesAttempted).toBe(1);
      expect(res.automaticRetryAllowed).toBe(false);
    }
    expect(calls.map(c => c.kind)).toEqual(['auth', 'postForm', 'get']);
    expect(calls[1]!.path).toBe(COURSE_COMMON_SERVLET_PATH);
  });

  test('SetDailyReportData marks effectStatus uncertain with 0 auto-retries on transport error', async () => {
    const {transport, calls} = createMockTransport({
      async postForm() {
        throw new Error('ECONNRESET');
      },
    });
    const res = await saveDailyReport(transport, validDailyReportInput());
    expect(res.status).toBe('uncertain');
    expect(res.effectStatus).toBe('uncertain');
    expect(res.automaticRetryAllowed).toBe(false);
    expect(calls.filter(c => c.kind === 'postForm').length).toBe(1);
  });
});

describe('dailyReportAlimtalkProtocol — Target Discovery, Dedup, Send/Schedule, Cancel', () => {
  test('parses send_studyreport_alimtalk.jsp (array literal and JSON.parse forms) and AlimtalkList HTML', () => {
    const html1 = buildSendPageHtml({
      schoolKey: '4100',
      sendUserKey: '800001',
      reportDate: '2031-03-03',
      allList: [
        {
          report_seq: 551001,
          stu_pri_no: '9000001',
          student_name: 'Student A',
          sent_alim_key: 0,
          sent_is_reserve: 'N',
          sent_datetime: '',
          clg_name_out: 'Academy Branch Alpha',
        },
        {
          report_seq: 551002,
          stu_pri_no: '9000002',
          student_name: 'Student B',
          sent_alim_key: 778899,
          sent_is_reserve: 'Y',
          sent_datetime: '2031-03-03 21:00',
        },
      ],
    });
    const parsed1 = parseSendStudyReportAlimtalkPage(html1);
    expect(parsed1.schoolKey).toBe('4100');
    expect(parsed1.sendUserKey).toBe('800001');
    expect(parsed1.reportDate).toBe('2031-03-03');
    expect(parsed1.allList.length).toBe(2);
    expect(parsed1.allList[0]!.sent_alim_key).toBe(0);
    expect(parsed1.allList[0]!.sent_is_reserve).toBe(false);
    expect(parsed1.allList[1]!.sent_alim_key).toBe(778899);
    expect(parsed1.allList[1]!.sent_is_reserve).toBe(true);

    const html2 = buildSendPageHtml({
      allList: [{report_seq: '551001', stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0}],
      useJsonParse: true,
    });
    const parsed2 = parseSendStudyReportAlimtalkPage(html2);
    expect(parsed2.allList[0]!.report_seq).toBe('551001');

    const rows = parseAlimtalkListHtml(buildAlimtalkListHtml([
      {
        alimKey: 778899,
        reportSeq: '551002',
        studentKey: '9000002',
        sentAt: '2031-03-03 21:00',
        studentName: 'Student B',
        templateTitle: '학습리포트',
        status: '예약대기',
        sender: 'Teacher T1',
      },
    ]));
    expect(rows.length).toBe(1);
    expect(rows[0]!.alimKey).toBe(778899);
    expect(rows[0]!.isReserved).toBe(true);
    expect(rows[0]!.isCancelled).toBe(false);
  });

  test('blocks duplicate dispatch with alimtalk_already_sent when sent_alim_key > 0 (0 write calls)', async () => {
    const pageHtml = buildSendPageHtml({
      allList: [
        {
          report_seq: 551001,
          stu_pri_no: '9000001',
          student_name: 'Student A',
          sent_alim_key: 880011,
          sent_is_reserve: 'N',
          sent_datetime: '2031-03-03 18:05',
        },
      ],
    });
    const {transport, calls} = createMockTransport({
      async get(path) {
        if (path.startsWith('/alimtalk/')) return {status: 200, body: pageHtml};
        return {status: 200, body: listAnswer(path, buildAlimtalkListHtml([]))};
      },
    });
    await expect(
      planAlimtalkDispatch(transport, {
        allReportSeqList: ['551001'],
        targetReportSeqList: ['551001'],
        reportDate: '2031-03-03',
        now: BASE_TIME,
      }),
    ).rejects.toThrow('alimtalk_already_sent');
    expect(calls.filter(c => c.kind === 'postJson').length).toBe(0);
  });

  test('blocks duplicate dispatch when AlimtalkList has an active send for the same target+date, ignores cancelled rows', async () => {
    const pageHtml = buildSendPageHtml({
      allList: [
        {report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0, sent_is_reserve: 'N'},
      ],
    });
    const activeListHtml = buildAlimtalkListHtml([
      {
        alimKey: 880012,
        studentKey: '9000001',
        sentAt: '2031-03-03 18:10',
        studentName: 'Student A',
        templateTitle: '학습리포트',
        status: '발송완료',
        sender: 'Teacher T1',
      },
    ]);
    const {transport} = createMockTransport({
      async get(path) {
        return {status: 200, body: path.startsWith('/alimtalk/') ? pageHtml : listAnswer(path, activeListHtml)};
      },
    });
    await expect(
      planAlimtalkDispatch(transport, {
        allReportSeqList: ['551001'],
        targetReportSeqList: ['551001'],
        reportDate: '2031-03-03',
        now: BASE_TIME,
      }),
    ).rejects.toThrow('alimtalk_already_sent');

    // Cancelled row in AlimtalkList does NOT block a fresh send
    const cancelledListHtml = buildAlimtalkListHtml([
      {
        alimKey: 880013,
        studentKey: '9000001',
        sentAt: '2031-03-03 18:10',
        studentName: 'Student A',
        templateTitle: '학습리포트',
        status: '예약취소',
        sender: 'Teacher T1',
      },
    ]);
    const {transport: transport2} = createMockTransport({
      async get(path) {
        return {status: 200, body: path.startsWith('/alimtalk/') ? pageHtml : listAnswer(path, cancelledListHtml)};
      },
    });
    const plan = await planAlimtalkDispatch(transport2, {
      allReportSeqList: ['551001'],
      targetReportSeqList: ['551001'],
      reportDate: '2031-03-03',
      now: BASE_TIME,
    });
    expect(plan.writesAttempted).toBe(0);
    expect(plan.planSha256).toMatch(/^[a-f0-9]{64}$/);
    // Zero PII in targetSummary
    expect(JSON.stringify(plan.targetSummary)).not.toContain('Student A');
  });

  test('allowResend: true override permits re-dispatch and changes planSha256', async () => {
    const beforePage = buildSendPageHtml({
      allList: [
        {report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 880011, sent_is_reserve: 'N'},
      ],
    });
    const afterPage = buildSendPageHtml({
      allList: [
        {report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 880099, sent_is_reserve: 'N'},
      ],
    });
    let sent = false;
    const {transport, calls} = createMockTransport({
      async get(path) {
        if (path.startsWith('/alimtalk/')) return {status: 200, body: sent ? afterPage : beforePage};
        return {
          status: 200,
          body: listAnswer(path, buildAlimtalkListHtml(
            sent
              ? [{alimKey: 880099, reportSeq: '551001', studentKey: '9000001', sentAt: '2031-03-03 19:00', studentName: 'Student A', templateTitle: '학습리포트', status: '발송완료', sender: 'Teacher T1'}]
              : [],
          )),
        };
      },
      async postJson() {
        sent = true;
        return {status: 200, body: JSON.stringify({result: 'OK'})};
      },
    });

    const plan = await planAlimtalkDispatch(transport, {
      allReportSeqList: ['551001'],
      targetReportSeqList: ['551001'],
      reportDate: '2031-03-03',
      allowResend: true,
      now: BASE_TIME,
    });
    expect(plan.allowResend).toBe(true);

    const exec = await executeAlimtalkDispatch(transport, {
      plan,
      approvedPlanSha256: plan.planSha256,
      now: BASE_TIME + 1000,
    });
    expect(exec.status).toBe('sent_confirmed');
    expect(exec.effectStatus).toBe('confirmed');
    expect(exec.sentAlimKeys).toEqual([880099]);
    expect(calls.filter(c => c.kind === 'postJson').length).toBe(1);
  });

  test('executes immediate and scheduled sendMultiStudyReport with exact JSON UTF-8 body and post-send readback', async () => {
    for (const reserveDateTime of ['', '2031-03-03 21:30']) {
      let sent = false;
      const beforePage = buildSendPageHtml({
        schoolKey: '4100',
        sendUserKey: '800001',
        reportDate: '2031-03-03',
        allList: [
          {
            report_seq: 551001,
            stu_pri_no: '9000001',
            student_name: 'Student A',
            sent_alim_key: 0,
            sent_is_reserve: 'N',
            clg_name_out: 'Academy Branch Alpha',
          },
        ],
      });
      const afterPage = buildSendPageHtml({
        schoolKey: '4100',
        sendUserKey: '800001',
        reportDate: '2031-03-03',
        allList: [
          {
            report_seq: 551001,
            stu_pri_no: '9000001',
            student_name: 'Student A',
            sent_alim_key: 990101,
            sent_is_reserve: reserveDateTime ? 'Y' : 'N',
            sent_datetime: reserveDateTime || '2031-03-03 18:30',
            clg_name_out: 'Academy Branch Alpha',
          },
        ],
      });
      const {transport, calls} = createMockTransport({
        async get(path) {
          if (path.startsWith('/alimtalk/')) return {status: 200, body: sent ? afterPage : beforePage};
          return {
            status: 200,
            body: listAnswer(path, buildAlimtalkListHtml(
              sent
                ? [{
                  alimKey: 990101,
                  reportSeq: '551001',
                  studentKey: '9000001',
                  sentAt: reserveDateTime || '2031-03-03 18:30',
                  studentName: 'Student A',
                  templateTitle: '학습리포트',
                  status: reserveDateTime ? '예약대기' : '발송완료',
                  sender: 'Teacher T1',
                }]
                : [],
            )),
          };
        },
        async postJson() {
          sent = true;
          return {status: 200, body: JSON.stringify({result: 'OK'})};
        },
      });

      const plan = await planAlimtalkDispatch(transport, {
        allReportSeqList: ['551001'],
        targetReportSeqList: ['551001'],
        reportDate: '2031-03-03',
        reserveDateTime,
        now: BASE_TIME,
      });
      expect(plan.mode).toBe(reserveDateTime ? 'scheduled' : 'immediate');

      const result = await executeAlimtalkDispatch(transport, {
        plan,
        approvedPlanSha256: plan.planSha256,
        now: BASE_TIME + 5000,
      });
      expect(result.status).toBe(reserveDateTime ? 'scheduled_confirmed' : 'sent_confirmed');
      expect(result.effectStatus).toBe('confirmed');
      expect(result.sentAlimKeys).toEqual([990101]);
      expect(result.readbackVerified).toBe(true);
      expect(result.writesAttempted).toBe(1);
      expect(result.automaticRetryAllowed).toBe(false);

      const post = calls.find(c => c.kind === 'postJson')!;
      expect(post.path).toBe(ALIMTALK_SEND_PATH);
      expect(post.headers?.['Content-Type']).toBe('application/json; charset=utf-8');
      const sentJson = JSON.parse(post.body!);
      expect(sentJson.schoolKey).toBe('4100');
      expect(sentJson.sendUserKey).toBe('800001');
      expect(sentJson.reportDate).toBe('2031-03-03');
      expect(sentJson.reserveDateTime).toBe(reserveDateTime);
      expect(sentJson.targetData.length).toBe(1);
      expect(sentJson.targetData[0].report_seq).toBe(551001);
    }
  });

  test('refuses missing, mismatched, or expired planSha256 with 0 HTTP requests', async () => {
    const pageHtml = buildSendPageHtml({
      allList: [{report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0}],
    });
    const {transport: planTransport} = createMockTransport({
      async get(path) {
        return {status: 200, body: path.startsWith('/alimtalk/') ? pageHtml : listAnswer(path, buildAlimtalkListHtml([]))};
      },
    });
    const plan = await planAlimtalkDispatch(planTransport, {
      allReportSeqList: ['551001'],
      targetReportSeqList: ['551001'],
      reportDate: '2031-03-03',
      now: BASE_TIME,
    });

    const planLater = await planAlimtalkDispatch(planTransport, {
      allReportSeqList: ['551001'],
      targetReportSeqList: ['551001'],
      reportDate: '2031-03-03',
      now: BASE_TIME + 60_000,
    });
    expect(planLater.planSha256).not.toBe(plan.planSha256);

    const {transport: execTransport, calls} = createMockTransport({});
    await expect(executeAlimtalkDispatch(execTransport, {plan, now: BASE_TIME})).rejects.toThrow('user_approval_required');
    await expect(
      executeAlimtalkDispatch(execTransport, {plan, approvedPlanSha256: '0'.repeat(64), now: BASE_TIME}),
    ).rejects.toThrow('approval_plan_mismatch');
    await expect(
      executeAlimtalkDispatch(execTransport, {plan, approvedPlanSha256: plan.planSha256, now: BASE_TIME + 20 * 60 * 1000}),
    ).rejects.toThrow('approval_expired');
    // Editing expiresAt forward in an expired plan invalidates planSha256 (0 HTTP calls).
    const extendedPlan = {...plan, expiresAt: new Date(BASE_TIME + 2 * 60 * 60 * 1000).toISOString()};
    await expect(
      executeAlimtalkDispatch(execTransport, {
        plan: extendedPlan,
        approvedPlanSha256: plan.planSha256,
        now: BASE_TIME + 20 * 60 * 1000,
      }),
    ).rejects.toThrow('approval_plan_mismatch');
    expect(calls.length).toBe(0);
  });

  test('marks effectStatus uncertain with 0 auto-retries when sendMultiStudyReport transport throws', async () => {
    const pageHtml = buildSendPageHtml({
      allList: [{report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0}],
    });
    let uncertainNotified = false;
    const {transport, calls} = createMockTransport({
      async get(path) {
        return {status: 200, body: path.startsWith('/alimtalk/') ? pageHtml : listAnswer(path, buildAlimtalkListHtml([]))};
      },
      async postJson() {
        throw new Error('ETIMEDOUT');
      },
    });
    const plan = await planAlimtalkDispatch(transport, {
      allReportSeqList: ['551001'],
      targetReportSeqList: ['551001'],
      reportDate: '2031-03-03',
      now: BASE_TIME,
    });
    const result = await executeAlimtalkDispatch(transport, {
      plan,
      approvedPlanSha256: plan.planSha256,
      now: BASE_TIME + 1000,
      ledgerFence: {
        async beginDispatch() {},
        async markUncertain() {
          uncertainNotified = true;
        },
      },
    });
    expect(result.status).toBe('uncertain');
    expect(result.effectStatus).toBe('uncertain');
    expect(result.automaticRetryAllowed).toBe(false);
    expect(uncertainNotified).toBe(true);
    expect(calls.filter(c => c.kind === 'postJson').length).toBe(1);
  });

  test('cancelScheduledAlimtalk cancels reserved Alimtalk and refuses already-delivered Alimtalk with 0 POSTs', async () => {
    let cancelled = false;
    const {transport, calls} = createMockTransport({
      async get(path) {
        expect(path).toBe(ALIMTALK_LIST_PATH);
        return {
          status: 200,
          body: buildAlimtalkListHtml([
            {
              alimKey: 778899,
              reportSeq: '551002',
              studentKey: '9000002',
              sentAt: '2031-03-03 21:00',
              studentName: 'Student B',
              templateTitle: '학습리포트',
              status: cancelled ? '예약취소' : '예약대기',
              sender: 'Teacher T1',
            },
          ]),
        };
      },
      async postJson(path, body) {
        expect(path).toBe(ALIMTALK_CANCEL_PATH);
        expect(JSON.parse(body)).toEqual({alim_key: 778899});
        cancelled = true;
        return {status: 200, body: JSON.stringify({result: 'OK'})};
      },
    });

    const cancelPlan = planCancelAlimtalk({alimKey: 778899});
    const cancelRes = await cancelScheduledAlimtalk(transport, {
      alimKey: 778899,
      approvedPlanSha256: cancelPlan.planSha256,
    });
    expect(cancelRes.status).toBe('cancelled_confirmed');
    expect(cancelRes.effectStatus).toBe('confirmed');
    expect(cancelRes.readbackVerified).toBe(true);
    expect(calls.filter(c => c.kind === 'postJson').length).toBe(1);

    // Already delivered -> refused with alimtalk_not_cancellable and 0 POSTs
    const {transport: deliveredTransport, calls: deliveredCalls} = createMockTransport({
      async get() {
        return {
          status: 200,
          body: buildAlimtalkListHtml([
            {
              alimKey: 778900,
              reportSeq: '551003',
              studentKey: '9000003',
              sentAt: '2031-03-03 18:00',
              studentName: 'Student C',
              templateTitle: '학습리포트',
              status: '발송완료',
              sender: 'Teacher T1',
            },
          ]),
        };
      },
    });
    const deliveredPlan = planCancelAlimtalk({alimKey: 778900});
    await expect(
      cancelScheduledAlimtalk(deliveredTransport, {
        alimKey: 778900,
        approvedPlanSha256: deliveredPlan.planSha256,
      }),
    ).rejects.toThrow('alimtalk_not_cancellable');
    expect(deliveredCalls.filter(c => c.kind === 'postJson').length).toBe(0);
  });

  test('buildSendStudyReportPagePath builds exact query parameters', () => {
    const path = buildSendStudyReportPagePath({
      allReportSeqList: ['551001', '551002'],
      targetReportSeqList: ['551001'],
      reportDate: '2031-03-03',
    });
    expect(path).toBe('/alimtalk/send_studyreport_alimtalk.jsp?all_report_seq_list=551001%2C551002&target_report_seq_list=551001&report_date=2031-03-03');
  });

  test('errform /error/error.jsp check is bounded to <= 512 bytes so full pages are not misclassified as login', () => {
    const shortErrForm = "<html><body onload='document.errform.submit()'><form name=errform action='/error/error.jsp' method=post></form></body></html>";
    expect(shortErrForm.length).toBeLessThanOrEqual(512);
    expect(() => parseSendStudyReportAlimtalkPage(shortErrForm)).toThrow('authentication_required');

    // A full valid page (>512 bytes) that happens to contain a form posting to /error/error.jsp parses normally.
    const fullPage = buildSendPageHtml({
      allList: [{report_seq: '551001', stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0}],
    }) + '<!-- ' + 'x'.repeat(600) + ' --><form action="/error/error.jsp" method="post"></form>';
    expect(fullPage.length).toBeGreaterThan(512);
    const parsed = parseSendStudyReportAlimtalkPage(fullPage);
    expect(parsed.allList).toHaveLength(1);
    expect(parsed.allList[0]!.report_seq).toBe('551001');
  });

  test('live AlimtalkList layout parses templateTitle from the template column (never the masked phone) and distinguishes pre-study notices from StudyReport', async () => {
    const liveHtml = `<!doctype html><html><body><table>
      <tr><th>No</th><th>Student</th><th>Phone</th><th>Template</th><th>Sender</th><th>Sent</th></tr>
      <tr><td>500101</td><td>Student A</td><td>0100000----</td><td>예습영상 Ai분석</td><td>Teacher T1</td><td>2031-03-03 15:20</td></tr>
    </table>${listPageEnd('2031-03')}</body></html>`;
    const parsedRows = parseAlimtalkListHtml(liveHtml);
    expect(parsedRows).toHaveLength(1);
    expect(parsedRows[0]!.templateTitle).toBe('예습영상 Ai분석');
    expect(parsedRows[0]!.templateTitle).not.toContain('0100000');

    const pageHtml = buildSendPageHtml({
      allList: [
        {report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0, sent_is_reserve: 'N'},
      ],
    });
    const {transport} = createMockTransport({
      async get(path) {
        return {status: 200, body: path.startsWith('/alimtalk/') ? pageHtml : listAnswer(path, liveHtml)};
      },
    });
    // Pre-study AI notice on the same day does NOT block StudyReport
    const plan = await planAlimtalkDispatch(transport, {
      allReportSeqList: ['551001'],
      targetReportSeqList: ['551001'],
      reportDate: '2031-03-03',
      now: BASE_TIME,
    });
    expect(plan.allowResend).toBe(false);
    expect(plan.writesAttempted).toBe(0);

    // Same student + same date with BOTH pre-study notice AND StudyReport blocks on the StudyReport row, naming kind & time
    const bothLiveHtml = `<!doctype html><html><body><table>
      <tr><th>No</th><th>Student</th><th>Phone</th><th>Template</th><th>Sender</th><th>Sent</th></tr>
      <tr><td>500101</td><td>Student A</td><td>0100000----</td><td>예습영상 Ai분석</td><td>Teacher T1</td><td>2031-03-03 15:20</td></tr>
      <tr><td>500102</td><td>Student A</td><td>0100000----</td><td>스터디 리포트</td><td>Teacher T1</td><td>2031-03-03 17:38</td></tr>
    </table>${listPageEnd('2031-03')}</body></html>`;
    const {transport: transport2} = createMockTransport({
      async get(path) {
        return {status: 200, body: path.startsWith('/alimtalk/') ? pageHtml : listAnswer(path, bothLiveHtml)};
      },
    });
    let caught: unknown;
    try {
      await planAlimtalkDispatch(transport2, {
        allReportSeqList: ['551001'],
        targetReportSeqList: ['551001'],
        reportDate: '2031-03-03',
        now: BASE_TIME,
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(DailyReportAlimtalkRefusal);
    const ref = caught as DailyReportAlimtalkRefusal;
    expect(ref.code).toBe('alimtalk_already_sent');
    expect(ref.message).toContain('스터디 리포트');
    expect(ref.message).toContain('2031-03-03 17:38');
    expect(ref.message).not.toContain('Student A');
    expect(ref.message).not.toContain('0100000');
  });

  test('no row that refused a send under the earlier rule (the day in the cell is the day of the report) passes now', () => {
    const reportDate = '2031-03-03';
    const target = parseSendStudyReportAlimtalkPage(buildSendPageHtml({
      reportDate,
      allList: [{report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0, sent_is_reserve: 'N'}],
    })).allList;
    const refusedBefore = (row: AlimtalkListRow): boolean =>
      !/취소|cancel/i.test(`${row.status ?? ''} ${row.cells.join(' ')}`)
      && ((row.reportSeq !== null && row.reportSeq === '551001')
        || (row.reportDate === reportDate && (row.studentKey === '9000001' || row.cells.some(c => c === 'Student A'))))
      && alimtalkKindsConflict('study_report', row.templateTitle);
    const attrs = ['', 'data-report-seq="551001"', 'data-report-seq="551999"', 'data-stu-pri-no="9000001"', 'data-stu-pri-no="9000002"',
      'data-report-date="2031-03-03"', 'data-report-date="2031-03-02"', 'data-stu-pri-no="9000002" data-report-date="2031-03-03"', 'data-report-seq="551999" data-report-date="2031-03-03"'];
    const times = ['2031-03-02 18:00', '2031-03-03 00:01', '2031-03-03 17:00', '2031-03-03 2031-02-01', '2031-03-04 09:00', '-'];
    const ends = ['', ' 예약', ' 예약취소', '</td><td><!-- 취소 -->', '</td><td><button onclick="cancelAlimtalk(500102)">취소</button>', '</td><td><a href="javascript:cancelAlimtalk(\'500102\')">취소</a>',
      ' 예약</td><td><span class="btn">예약취소</span>', ' 예약취소</td><td><a href="javascript:cancelAlimtalk(\'500102\')">취소</a>', ' <b>예약취소</b>', '</td><td><input type="button" value="예약취소">',
      '</td><td>발송됨</td><td>', '</td><td>-</td><td><button onclick="onCancel(500102)">취소</button>', '</td><td>발송됨</td><td><img onclick="onCancel(500102)">'];
    let before = 0;
    for (const attr of attrs) for (const name of ['Student A', 'Student A 중2', 'Student B', 'S***', '']) for (const kind of ['스터디 리포트', '예습영상 Ai분석', '출결 안내', '']) for (const time of times) for (const end of ends) {
      const html = `<table><tr ${attr}><td>500102</td><td>${name}</td><td>0100000----</td><td>${kind}</td><td>Teacher T1</td><td>${time}${end}</td></tr></table>`;
      const rows = parseAlimtalkListHtml(html);
      if (!refusedBefore(rows[0]!)) continue;
      before++;
      if (detectAlimtalkDuplicates(target, reportDate, rows).length === 0) throw new Error(`refused before and passes now: ${html}`);
    }
    expect(before).toBeGreaterThan(300);
  });

  test('a row that still offers to be cancelled is a live reservation, whatever element holds the control; only the plain words of a cell say cancelled', () => {
    const rowOf = (name: string, end: string): AlimtalkListRow =>
      parseAlimtalkListHtml(`<table><tr><td>500102</td><td>${name}</td><td>0100000----</td><td>스터디 리포트</td><td>Teacher T1</td><td>2031-03-04 21:00${end}</td></tr></table>`)[0]!;
    for (const end of [
      ' 예약</td><td><a href="javascript:cancelAlimtalk(\'500102\')">예약취소</a>', '</td><td><button onclick="cancelAlimtalk(500102)">취소</button>', '</td><td><button class="b">예약취소</button>',
      '</td><td><span class="btn">예약취소</span>', '</td><td><a href="#" title="a > b">예약 취소</a>', '</td><td><div>1<br><span>&#52712;&#49548;</span></div>', '</td><td><input type="button" value="예약취소">',
      ' 예약취소</td><td><img alt="" onclick="cancelAlimtalk(500102)">', ' 예약취소</td><td><span class="btn">취소</span>',
    ]) expect({end, ...rowOf('Student A', end)}).toMatchObject({end, isReserved: true, isCancelled: false});
    for (const end of [' 예약취소', '<br>예약취소', '</td><td>취소', '</td><td><span>발송</span> 취소']) expect({end, ...rowOf('Student A', end)}).toMatchObject({end, isReserved: false, isCancelled: true});
    expect(rowOf('Student A (취소)', '')).toMatchObject({isReserved: false, isCancelled: false});
  });

  // The shape of the live page as read on 2026-12-24 (every row sent); every value here is invented.
  const liveList = (...rows: {key: number; reserve?: string; state: string; action?: string}[]): string =>
    `<table><tr>${['no', '학생이름', '부모님 번호', '알림톡 종류', '예약', '발송시간', '상태', 'action'].map(h => `<th width="10%">${h}</th>`).join('')}</tr>${rows
      .map(r => `<tr><td>${r.key}</td><td>Student A</td><td>0100000----</td><td>스터디 리포트</td><td>${r.reserve ?? '-'}</td><td>2031-03-03 17:00</td><td>${r.state}</td><td>${r.action ?? ''}</td></tr>`).join('')}</table>`;

  test('the live layout: a state is the plain text of its cell, and the control of the page is onCancel(key)', () => {
    const readings: [Parameters<typeof liveList>[0], Partial<AlimtalkListRow>][] = [
      [{key: 50101, state: '발송됨'}, {isCancelled: false, isReserved: false, cancellationUnread: false}],
      [{key: 50102, reserve: '예약', state: '발송됨'}, {isCancelled: false, cancellationUnread: false}],
      // Not seen on the live page: neither kind of row stood in it. A cell in the manner of the others reads, every other form is live.
      [{key: 50103, reserve: '예약', state: '취소됨'}, {isCancelled: true, isReserved: false, cancellationUnread: false}],
      [{key: 50104, reserve: '예약', state: '<font color="red">취소됨</font>'}, {isCancelled: false, isReserved: true, cancellationUnread: true}],
      [{key: 50105, reserve: '예약', state: '-', action: '<button type="button" onclick="onCancel(50105)">취소</button>'}, {isCancelled: false, isReserved: true, cancellationUnread: false}],
      [{key: 50106, reserve: '예약', state: '취소됨', action: '<img src="x.png" onclick="onCancel(50106)">'}, {isCancelled: false, isReserved: true, cancellationUnread: true}],
    ];
    for (const [row, reading] of readings) expect({key: row.key, ...parseAlimtalkListHtml(liveList(row))[0]!}).toMatchObject({key: row.key, templateTitle: '스터디 리포트', ...reading});
  });

  test('a row that offers to be cancelled counts as live, and is still not ours to cancel unless its own words say reserved', async () => {
    const cancel = async (cells: string): Promise<{posts: number; code: string | null}> => {
      let posts = 0;
      const transport: DailyReportAlimtalkTransport = {
        async requireFreshAuth() {},
        async get() { return {status: 200, body: `<table><tr data-alim-key="500102"><td>500102</td><td>Student A</td><td>0100000----</td><td>스터디 리포트</td><td>Teacher T1</td>${cells}</tr></table>`}; },
        async postForm() { throw new Error('unexpected'); },
        async postJson() { posts++; return {status: 200, body: JSON.stringify({result: 'OK'})}; },
      };
      try {
        await cancelScheduledAlimtalk(transport, {alimKey: 500102, approvedPlanSha256: planCancelAlimtalk({alimKey: 500102}).planSha256});
        return {posts, code: null};
      } catch (error) {
        return {posts, code: (error as DailyReportAlimtalkRefusal).code};
      }
    };
    const at = '2031-03-03 17:00', refused = {posts: 0, code: 'alimtalk_not_cancellable'};
    for (const cells of [
      `<td>${at}</td><td>발송됨</td><td><button onclick="cancelAlimtalk(500102)">취소</button></td>`, `<td>${at}</td><td><a onclick="cancelAlimtalk(500102)">취소</a></td>`,
      `<td>${at}</td><td><span>취소</span></td>`, `<td>${at} 예약취소</td><td><a onclick="cancelAlimtalk(500102)">X</a></td>`, `<td>${at}</td><td><span>예약취소</span></td>`, `<td>${at} 예약취소</td>`,
    ]) expect({cells, ...(await cancel(cells))}).toEqual({cells, ...refused});
    expect(await cancel(`<td>${at} 예약</td><td><button onclick="cancelAlimtalk(500102)">취소</button></td>`)).toEqual({posts: 1, code: null});
  });

  test('empty or unknown notice kind on either side counts as the same and refuses with kind and timestamp', async () => {
    const pageHtml = buildSendPageHtml({
      allList: [
        {report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0, sent_is_reserve: 'N'},
      ],
    });
    // 1. Existing row has empty template cell
    const emptyKindHtml = `<!doctype html><html><body><table>
      <tr><th>No</th><th>Student</th><th>Phone</th><th>Template</th><th>Sender</th><th>Sent</th></tr>
      <tr><td>500103</td><td>Student A</td><td>0100000----</td><td></td><td>Teacher T1</td><td>2031-03-03 16:05</td></tr>
    </table>${listPageEnd('2031-03')}</body></html>`;
    const {transport: tEmpty} = createMockTransport({
      async get(path) {
        return {status: 200, body: path.startsWith('/alimtalk/') ? pageHtml : listAnswer(path, emptyKindHtml)};
      },
    });
    let errEmpty: unknown;
    try {
      await planAlimtalkDispatch(tEmpty, {
        allReportSeqList: ['551001'],
        targetReportSeqList: ['551001'],
        reportDate: '2031-03-03',
        now: BASE_TIME,
      });
    } catch (e) {
      errEmpty = e;
    }
    expect(errEmpty).toBeInstanceOf(DailyReportAlimtalkRefusal);
    expect((errEmpty as DailyReportAlimtalkRefusal).code).toBe('alimtalk_already_sent');
    expect((errEmpty as DailyReportAlimtalkRefusal).message).toContain('unknown');
    expect((errEmpty as DailyReportAlimtalkRefusal).message).toContain('2031-03-03 16:05');

    // 2. Existing row has unknown template kind
    const unknownKindHtml = `<!doctype html><html><body><table>
      <tr><th>No</th><th>Student</th><th>Phone</th><th>Template</th><th>Sender</th><th>Sent</th></tr>
      <tr><td>500104</td><td>Student A</td><td>0100000----</td><td>출결 안내</td><td>Teacher T1</td><td>2031-03-03 16:15</td></tr>
    </table>${listPageEnd('2031-03')}</body></html>`;
    const {transport: tUnknown} = createMockTransport({
      async get(path) {
        return {status: 200, body: path.startsWith('/alimtalk/') ? pageHtml : listAnswer(path, unknownKindHtml)};
      },
    });
    let errUnknown: unknown;
    try {
      await planAlimtalkDispatch(tUnknown, {
        allReportSeqList: ['551001'],
        targetReportSeqList: ['551001'],
        reportDate: '2031-03-03',
        now: BASE_TIME,
      });
    } catch (e) {
      errUnknown = e;
    }
    expect(errUnknown).toBeInstanceOf(DailyReportAlimtalkRefusal);
    expect((errUnknown as DailyReportAlimtalkRefusal).code).toBe('alimtalk_already_sent');
    expect((errUnknown as DailyReportAlimtalkRefusal).message).toContain('출결 안내');
    expect((errUnknown as DailyReportAlimtalkRefusal).message).toContain('2031-03-03 16:15');

    // 3. Target side has empty or unknown kind -> even a pre-study AI notice counts as a conflict
    const parsedPage = parseSendStudyReportAlimtalkPage(pageHtml);
    const prestudyRows = parseAlimtalkListHtml(`<!doctype html><html><body><table>
      <tr><th>No</th><th>Student</th><th>Phone</th><th>Template</th><th>Sender</th><th>Sent</th></tr>
      <tr><td>500105</td><td>Student A</td><td>0100000----</td><td>예습영상 Ai분석</td><td>Teacher T1</td><td>2031-03-03 15:20</td></tr>
    </table>${listPageEnd('2031-03')}</body></html>`);
    for (const badTargetKind of ['', null, '신규 템플릿'] as const) {
      const conflicts = detectAlimtalkDuplicates(parsedPage.allList, '2031-03-03', prestudyRows, badTargetKind);
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]!.existingKind).toBe('prestudy_ai_analysis');
      expect(conflicts[0]!.existingSentAt).toBe('2031-03-03 15:20');
    }

    // 4. sent_alim_key > 0 refusal also states kind and sent_datetime
    const sentPageHtml = buildSendPageHtml({
      allList: [
        {report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 880011, sent_is_reserve: 'N', sent_datetime: '2031-03-03 18:05'},
      ],
    });
    const {transport: tSentKey} = createMockTransport({
      async get(path) {
        return {status: 200, body: path.startsWith('/alimtalk/') ? sentPageHtml : listAnswer(path, buildAlimtalkListHtml([]))};
      },
    });
    let errSentKey: unknown;
    try {
      await planAlimtalkDispatch(tSentKey, {
        allReportSeqList: ['551001'],
        targetReportSeqList: ['551001'],
        reportDate: '2031-03-03',
        now: BASE_TIME,
      });
    } catch (e) {
      errSentKey = e;
    }
    expect(errSentKey).toBeInstanceOf(DailyReportAlimtalkRefusal);
    expect((errSentKey as DailyReportAlimtalkRefusal).code).toBe('alimtalk_already_sent');
    expect((errSentKey as DailyReportAlimtalkRefusal).message).toContain('스터디 리포트');
    expect((errSentKey as DailyReportAlimtalkRefusal).message).toContain('2031-03-03 18:05');
  });

  test('allowResend: true refuses alimtalk_resend_not_needed when nothing blocks (empty list or pre-study-only list)', async () => {
    const pageHtml = buildSendPageHtml({
      allList: [
        {report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0, sent_is_reserve: 'N'},
      ],
    });
    const prestudyListHtml = `<!doctype html><html><body><table>
      <tr><th>No</th><th>Student</th><th>Phone</th><th>Template</th><th>Sender</th><th>Sent</th></tr>
      <tr><td>500101</td><td>Student A</td><td>0100000----</td><td>예습영상 Ai분석</td><td>Teacher T1</td><td>2031-03-03 15:20</td></tr>
    </table>${listPageEnd('2031-03')}</body></html>`;

    for (const listBody of [buildAlimtalkListHtml([]), prestudyListHtml]) {
      const {transport, calls} = createMockTransport({
        async get(path) {
          return {status: 200, body: path.startsWith('/alimtalk/') ? pageHtml : listAnswer(path, listBody)};
        },
      });
      await expect(
        planAlimtalkDispatch(transport, {
          allReportSeqList: ['551001'],
          targetReportSeqList: ['551001'],
          reportDate: '2031-03-03',
          allowResend: true,
          now: BASE_TIME,
        }),
      ).rejects.toThrow('alimtalk_resend_not_needed');
      expect(calls.filter(c => c.kind === 'postJson')).toHaveLength(0);
    }

    // Headerless live table also parses templateTitle from column 4 (never masked phone)
    const headerlessLive = parseAlimtalkListHtml(
      '<table><tr><td>500199</td><td>Student A</td><td>0100000----</td><td>예습영상 Ai분석</td><td>Teacher T1</td><td>2031-03-03 15:25</td></tr></table>',
    );
    expect(headerlessLive).toHaveLength(1);
    expect(headerlessLive[0]!.templateTitle).toBe('예습영상 Ai분석');

    // executeAlimtalkDispatch with allowResend: true refuses alimtalk_resend_not_needed if nothing blocks at send time (0 POSTs)
    let conflictCleared = false;
    const conflictPage = buildSendPageHtml({
      allList: [
        {report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 880011, sent_is_reserve: 'Y', sent_datetime: '2031-03-03 21:00'},
      ],
    });
    const {transport: execTransport, calls: execCalls} = createMockTransport({
      async get(path) {
        if (path.startsWith('/alimtalk/')) return {status: 200, body: conflictCleared ? pageHtml : conflictPage};
        return {status: 200, body: listAnswer(path, buildAlimtalkListHtml([]))};
      },
      async postJson() {
        return {status: 200, body: JSON.stringify({result: 'OK'})};
      },
    });
    const resendPlan = await planAlimtalkDispatch(execTransport, {
      allReportSeqList: ['551001'],
      targetReportSeqList: ['551001'],
      reportDate: '2031-03-03',
      allowResend: true,
      now: BASE_TIME,
    });
    conflictCleared = true;
    await expect(
      executeAlimtalkDispatch(execTransport, {
        plan: resendPlan,
        approvedPlanSha256: resendPlan.planSha256,
        now: BASE_TIME + 1000,
      }),
    ).rejects.toThrow('alimtalk_resend_not_needed');
    expect(execCalls.filter(c => c.kind === 'postJson')).toHaveLength(0);
  });

  test('the list is read for at most half a minute, only under a readable name, and a lost session is no cut list', async () => {
    const day = '2031-03-03';
    const row = (key: number, name: string): string => `<tr><td>${key}</td><td>${name}</td><td>0100000----</td><td>스터디 리포트</td><td>-</td><td>2031-04-02 09:00</td><td>발송됨</td><td></td></tr>`;
    const listOf = (month: string, name: string, rows = ''): string => `<table>${rows}</table>${listPageEnd(month, name)}`;
    const firstHtml = listOf('2031-05', '', row(500200, 'Student B'));
    const pupil = (student_name: string | null) => ({report_seq: '551001', stu_pri_no: '9000001', student_name});
    const read = async (pupils: ReturnType<typeof pupil>[], more: {clock?: () => number; get?: () => Promise<HttpResponseLike>; opens?: string; day?: string; reserveDay?: string} = {}) => {
      const paths: URLSearchParams[] = [];
      const {transport} = createMockTransport({
        async get(path) {
          const q = new URL(path, 'https://lms.example.test').searchParams;
          paths.push(q);
          const name = Buffer.from(q.get('student_name')!, 'base64').toString('utf8');
          return more.get?.() ?? {status: 200, body: name === '' ? emptyListPage(q.get('send_month')!) : listOf(q.get('send_month')!, name, row(500100 + paths.length, 'Student A'))};
        },
      });
      const {rows, cut} = await readAlimtalkListBackTo(transport, {firstHtml: more.opens ?? firstHtml, day: more.day ?? day, reserveDay: more.reserveDay, pupils, clock: more.clock});
      return {cut, rows: rows.length, asked: paths.map(q => `${q.get('send_month')} ${Buffer.from(q.get('student_name')!, 'base64').toString('utf8')}`.trim())};
    };
    // A remark in brackets is not asked for; two pupils of one name are asked for once.
    expect(await read([pupil('Student A (중2)'), pupil('Student A')])).toEqual({cut: null, rows: 3, asked: ['2031-06', '2031-04 Student A', '2031-03 Student A']});
    let now = 0;
    expect(await read([pupil('Student A')], {clock: () => (now += 12_000)})).toEqual({cut: 'too_slow', rows: 2, asked: ['2031-06', '2031-04 Student A']});
    for (const name of [null, '', 'S***']) expect(await read([pupil(name)])).toEqual({cut: 'pupil_name_unknown', rows: 1, asked: []});
    expect((await read(['A', 'B', 'C', 'D', 'E'].map(x => pupil(`Student ${x}`)))).cut).toBe('too_many_requests');
    await expect(read([pupil('Student A')], {get: () => Promise.reject(new Error('authentication_required'))})).rejects.toThrow('authentication_required');
    expect((await read([pupil('Student A')], {get: () => Promise.reject(new Error('ECONNRESET'))})).cut).toBe('page_failed');
    // Over the turn of the year, and as far ahead as the reservation; the next month is read also when the name of no pupil is known.
    const december = {opens: emptyListPage('2031-12'), day: '2031-12-31'};
    expect(await read([pupil(null)], december)).toEqual({cut: null, rows: 0, asked: ['2032-01']});
    expect(await read([pupil(null)], {...december, reserveDay: '2032-03-02'})).toEqual({cut: null, rows: 0, asked: ['2032-03', '2032-02', '2032-01']});
    // An empty page is whole only as the answer to what was asked.
    for (const other of [emptyListPage('2031-12'), emptyListPage('2032-01', 'Student B'), '<table></table>']) {
      expect((await read([pupil(null)], {...december, get: async () => ({status: 200, body: other})})).cut).toBe('page_not_as_asked');
    }
  });

  test('the send page is read last, right before the POST, and only then are the approval and the reservation judged for good', async () => {
    const pageHtml = buildSendPageHtml({allList: [{report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 0}]});
    const target = {allReportSeqList: ['551001'], targetReportSeqList: ['551001'], reportDate: '2031-03-03', now: BASE_TIME};
    /** 21:05 in Seoul is five minutes after the plan. `perList`: how long the server takes for each answer of the list. */
    const send = async (reserveDateTime: string, perList: number, lastPage = pageHtml) => {
      let time = BASE_TIME;
      let pages = 0;
      const {transport, calls} = createMockTransport({
        async get(path) {
          if (path.startsWith('/alimtalk/')) return {status: 200, body: ++pages >= 3 ? lastPage : pageHtml};
          time += perList;
          return {status: 200, body: listAnswer(path, buildAlimtalkListHtml([]))};
        },
        async postJson() { throw new Error('ETIMEDOUT'); },
      });
      const plan = await planAlimtalkDispatch(transport, {...target, reserveDateTime});
      time = BASE_TIME;
      calls.length = 0;
      const code = await executeAlimtalkDispatch(transport, {plan, approvedPlanSha256: plan.planSha256, clock: () => time}).then(r => r.status, (e: DailyReportAlimtalkRefusal) => e.code);
      return {code, order: calls.map(c => c.kind === 'get' ? (c.path!.startsWith('/alimtalk/') ? 'page' : 'list') : c.kind)};
    };
    const read = ['auth', 'page', 'list', 'list', 'page'];
    expect(await send('', 1000)).toEqual({code: 'uncertain', order: [...read, 'postJson']});
    expect(await send('2031-03-03 21:05', 60_000)).toEqual({code: 'uncertain', order: [...read, 'postJson']});
    expect(await send('', 8 * 60_000)).toEqual({code: 'approval_expired', order: read});
    expect(await send('2031-03-03 21:05', 3 * 60_000)).toEqual({code: 'alimtalk_reserve_datetime_invalid', order: read});
    expect(await send('', 1000, buildSendPageHtml({allList: [{report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student A', sent_alim_key: 880011}]}))).toEqual({code: 'alimtalk_already_sent', order: read});
    expect(await send('', 1000, buildSendPageHtml({allList: [{report_seq: 551001, stu_pri_no: '9000001', student_name: 'Student B', sent_alim_key: 0}]}))).toEqual({code: 'alimtalk_target_page_unreadable', order: read});
  });
});
