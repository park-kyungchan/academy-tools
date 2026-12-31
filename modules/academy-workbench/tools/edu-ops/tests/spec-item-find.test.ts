import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type {
  AcademyCredential,
  AcademyPrincipal,
  SourceTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { requestEffect } from '../../../../../apps/academy/dc-gang-a/src/lms/readModeGuard.ts';
import { AcademyReadCache } from '../src/cache.ts';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import { ITEM_FIND_LOCK_PATH, ITEM_TEXT_LOCK_PATH, delegateToIsolatedWorker } from '../src/delegate.ts';
import { ITEM_ISSUES_ENV, decodeItemIssues, encodeItemIssues } from '../src/item-issues.ts';
import { MAX_ITEM_TEXT_FILL, type VisionExtractor } from '../src/item-text.ts';
import { CANONICAL_LOCK_PATH } from '../src/runner.ts';
import { EXIT_OK, EXIT_REFUSED, EduOpsError } from '../src/types.ts';

// The server, the pupils, the items and the journals below are invented.
const PRINCIPAL: AcademyPrincipal = { teacherLabel: 'Synthetic Teacher', teacherKey: '99001', collegeKey: '88001' };
const credential = (): AcademyCredential => ({ username: 'synthetic-teacher', password: ['syn', 'pw'].join('-') });
const PUPIL = '77001';
const ANSWER = 'INVENTED-ANSWER-4410';

const LOGIN_HTML =
  '<form id="loginForm" name="loginForm" method="post">' +
  '<input name="p_process"><input name="p_prino"><input name="p_groupno">' +
  '<input name="userpwd"><input name="userid"><input name="cf_pc"><input name="cf_user">' +
  '<input name="autoLoginCheck"><input name="autoLoginKey"></form>' +
  '<script>document.loginForm.action = "/servlet/controller.login.LoginServlet"; document.loginForm.p_process.value = "c_login";</script>';
const PRINCIPAL_HTML =
  '<a href="/logout">Synthetic Teacher- [로그아웃]</a>' +
  '<form name="userForm"><input name="pri_no" value="99001"></form>' +
  '<form name="form1"><input name="g_pri_no" value="99001"><input name="g_clg_no" value="88001"><input name="g_mem_type" value="teacher"></form>';
const SELECTOR_HTML =
  '<html><body><input name="category_iden" value="1"><input name="make_school_key" value="88001">' +
  '<input name="test_type" value="0"><script>' +
  'var make_school_key = "88001"; var category_iden = "1"; var categ_type = "1";' +
  '$("#dbExamListGrid").jqGrid({rowNum:50,jsonReader:{root:"rows"}});' +
  'var g_examtype_filter="all"; var searchConditionDifficulty=0; var searchConditionBehAreaNo=0;' +
  'url="/servlet/controller.common.TestPageShowExServlet?p_process=GetTypeTotal&category_iden="+c+"&cl1="+a+"&cl2="+b+"&cl3="+c+"&cl4="+d+"&make_school_key="+s;' +
  'url="/servlet/controller.common.TestPageShowExServlet?p_process=GetExamList&category_iden="+c+"&make_school_key="+s+"&cl1="+a+"&cl2="+b+"&cl3="+c+"&cl4="+d+"&exam_type="+e+"&difficulty="+f+"&pat_no="+p+"&beh_no="+h;' +
  '</script></body></html>';

/** One unit (cl3 101) with four types; item n of type t has the key t*1000+n, the level 1 + n % 3 and, for every fourth, a short answer. */
const TYPES: Record<string, { name: string; count: number }> = {
  '23': { name: 'Pattern Alpha', count: 12 },
  '24': { name: 'Pattern Beta', count: 120 },
  '25': { name: 'Pattern Gamma', count: 40 },
  '26': { name: 'Pattern Delta', count: 40 },
};
const keyOf = (type: number, n: number) => String(type * 1000 + n);
const row = (type: string, n: number) => ({
  lecture_key: Number(keyOf(Number(type), n)), outer_lecture_key: 'OUT-' + n, pat_no: Number(type), pat_name: TYPES[type]!.name,
  unit_name: 'Synthetic Unit 1', difficulty: 1 + (n % 3), answer: ANSWER, examtext_key: 0,
  obj_option: n % 4 === 0 ? 'N' : 'D', sbj_option: n % 4 === 0 ? 'D' : 'N', des_option: 'N',
});

/** A sitting of the invented pupil: `items` null: the LMS has no results; `paper` null: nor the items of its paper. */
interface Sat { no: string; day: string; items: string[] | null; paper: string[] | null; paperNo?: string | null }
/** `fault`: what the invented server does instead of answering one call; a throw stands for a timeout. */
interface History { firstDay: string; sat: Sat[]; fault?: (name: string, form: URLSearchParams) => Response | undefined }

function fakeLms(history: History = { firstDay: '2026-05-04', sat: [] }, listExtra = 0) {
  const paperNo = (s: Sat) => (s.paperNo === undefined ? '5' + s.no : s.paperNo);
  const printOf = (no: number) => {
    const s = history.sat.find((x) => Number(x.no) === no);
    return s?.items
      ? [{ pri_no: Number(PUPIL), sub_title: 'Sitting ' + s.no, exam_list: s.items.map((k, i) => ({ exam_no: i + 1, lecture_key: Number(k), scoring_result: 'O' })) }]
      : [];
  };
  const pupilAnswer = (form: URLSearchParams): Response | null => {
    const cond = JSON.parse(form.get('condition') ?? '{}');
    const name = form.get('reqCmd') ?? form.get('p_process');
    const faulty = name === null ? undefined : history.fault?.(name, form);
    if (faulty) return faulty;
    switch (name) {
      case 'GetTodayClassStudentList': return Response.json({ result: 'OK', total_today_student_list: [] });
      case 'getStudentList': return Response.json({ result: 'OK', student_list: [{ user_key: PUPIL, user_name: 'Synthetic Pupil' }] });
      case 'getUserWorkBookList': return Response.json({ result: 'OK', workbook_list: [] });
      case 'GetStudentClassStatusList': return Response.json({ result: 'OK', student_class_status_list: [] });
      case 'GetMyCourseList': return Response.json({
        result: 'OK', data: { teacher_list: [], course_list: [{ course_key: 1, regist_datetime: '2026-09-01 10:00:00' }, { course_key: 2, regist_datetime: history.firstDay + ' 10:00:00' }] },
      });
      case 'getStudentExamResult': return Response.json({
        result: 'OK', exam_result_list: history.sat.filter((s) => s.day >= form.get('start_date')! && s.day <= form.get('end_date')!)
          .map((s) => ({ ass_no: '1002', p_no: paperNo(s), testing_no: s.no, testing_name: 'Sitting ' + s.no, apply_date: s.day, score: 80, questions: 1 })),
      });
      case 'appTestingList': return Response.json({ result: 'OK', data: { testing_list: [] } });
      case 'actExamofScoreList': return Response.json({ result: 'OK', score_list: [] });
      case 'getTestExamList': return Response.json({
        result: 'OK', exam_list: (history.sat.find((s) => paperNo(s) === form.get('p_no'))?.paper ?? []).map((k) => ({ lecture_key: Number(k), pat_no: 23, sel_type: 'obj' })),
      });
      case 'getStudyResultSingleTestingSingleUser': return Response.json({ result: 'OK', print_list: printOf(cond.testing_no) });
      case 'getStudyResultMultiTestingMultiUser':
        return Response.json({ result: 'OK', print_list: cond.user_list[0].testing_list.flatMap((t: { testing_no: number }) => printOf(t.testing_no)) });
      default: return null;
    }
  };
  const requests: { effect: string; process: string | null; type: string | null; page: string | null }[] = [];
  const cookie = ['JSESSIONID', 'syn-session-cookie'].join('=') + '; Path=/';
  const html = (b: string, extra: Record<string, string> = {}) =>
    new Response(b, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...extra } });
  const transport: SourceTransport = async (url, init) => {
    const u = new URL(url);
    const process = u.searchParams.get('p_process');
    requests.push({ effect: requestEffect(init.method, u, init.body), process, type: u.searchParams.get('pat_no'), page: u.searchParams.get('page') });
    const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
    const own = pupilAnswer(form);
    if (own) return own;
    if (u.pathname === '/c_login.jsp' || u.pathname === '/') return html(LOGIN_HTML, { 'Set-Cookie': cookie });
    if (u.pathname === '/servlet/controller.login.LoginServlet') return html(PRINCIPAL_HTML, { 'Set-Cookie': cookie });
    if (u.pathname === '/common/main.jsp' || u.pathname.includes('MainFrame')) return html(PRINCIPAL_HTML);
    if (u.pathname === '/common/testpage/testpage_select_hwp.jsp') return html(SELECTOR_HTML);
    if (u.pathname === '/servlet/controller.coursemanage.CourseManageServlet') return html(PRINCIPAL_HTML);
    if (process === 'CategoryList') {
      return Response.json([{ key: '101', title: 'Synthetic Unit 1', cl1: 3, cl2: 10, cl3: 101, cl4: 0, isFolder: true, isLazy: true }]);
    }
    if (process === 'GetTypeTotal') {
      const list = Object.entries(TYPES).map(([no, t]) => ({ pat_no: Number(no), pat_name: t.name, cnt: t.count }));
      return html('<html><body>##START_DATA##' + JSON.stringify({ result: 'OK', pat_list: list }) + '##END_DATA##</body></html>');
    }
    if (process === 'GetExamList') {
      const type = u.searchParams.get('pat_no')!;
      const page = Number(u.searchParams.get('page'));
      const count = TYPES[type]!.count + listExtra;
      const all = Array.from({ length: count }, (_, i) => row(type, i + 1));
      return Response.json({ page, total: Math.ceil(count / 50), records: count, rows: all.slice((page - 1) * 50, page * 50) });
    }
    return new Response('not found', { status: 404 });
  };
  return { transport, requests, lists: () => requests.filter((r) => r.process === 'GetExamList').map((r) => `${r.type}p${r.page}`) };
}

function fakeVision(fail?: string) {
  const read: string[] = [];
  return {
    read,
    itemCardFetch: async (url: string) => { read.push(/ek-(\d+)/.exec(url)![1]!); return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]); },
    visionExtractor: (): VisionExtractor => ({
      model: 'fake-vision',
      async transcribe() {
        if (fail) throw new EduOpsError(3, 'permission_block', fail, ['vision'], 'x');
        return { stem: '합성 문제: 수직선 위의 점', choices: ['1', '2'], figure: null, answer: ANSWER, explanation: '' };
      },
    }),
  };
}

const dirs: string[] = [];
const temp = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), name));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** Noon in Seoul; the tests move it by whole days. */
const NOON = Date.parse('2026-10-20T03:00:00Z');
const DAY = 24 * 3600_000;

const SCOPE = ['--cl1', '3', '--cl2', '10', '--cl3', '101'];

const SIXTY: Sat[] = Array.from({ length: 60 }, (_, i) => ({
  no: String(9100 + i), day: new Date(Date.parse('2026-06-14T00:00:00Z') + 2 * i * DAY).toISOString().slice(0, 10), items: [i === 0 ? '23001' : String(80000 + i)], paper: null,
}));

/** A store filled through the real commands, a journal directory without entries, and the count of requests since then. */
async function setup(options: { types?: boolean; pages?: [string, number][]; vision?: ReturnType<typeof fakeVision>; history?: History; listExtra?: number } = {}) {
  const storeDir = temp('edu-ops-find-');
  const journals = temp('edu-ops-find-days-');
  const lms = fakeLms(options.history, options.listExtra);
  const clock = { now: NOON };
  const o: CliRuntimeOverrides = {
    now: () => clock.now, storeDir, principal: PRINCIPAL, credential, transport: lms.transport, env: {},
    ...(options.vision ? { itemCardFetch: options.vision.itemCardFetch, visionExtractor: options.vision.visionExtractor } : {}),
  };
  const ok = async (args: string[]) => {
    const res = await runCli(['item-bank', ...args], o);
    expect({ args, code: res.exitCode, out: res.exitCode === EXIT_OK ? '' : res.stdout }).toEqual({ args, code: EXIT_OK, out: '' });
    return JSON.parse(res.stdout);
  };
  if (options.types !== false) await ok(['types', ...SCOPE]);
  for (const [type, page] of options.pages ?? []) await ok(['list', ...SCOPE, '--pat-no', type, '--page', String(page)]);
  lms.requests.length = 0;
  const find = (...args: string[]) => ok(['find', ...args, '--journals', journals]);
  const cache = <T>(fn: (c: AcademyReadCache) => T): T => {
    const c = new AcademyReadCache({ storeDir, now: () => clock.now });
    try { return fn(c); } finally { c.close(); }
  };
  const run = (args: string[]) => runCli(['item-bank', 'find', ...args, '--journals', journals], o);
  /** Runs a printed `edu-ops ...` command as it stands. */
  const printed = async (command: string) => {
    const res = await runCli(command.split(' ').slice(1).map((a) => a.replace(/^'(.*)'$/, '$1')), o);
    expect({ command, code: res.exitCode, out: res.exitCode === EXIT_OK ? '' : res.stdout }).toEqual({ command, code: EXIT_OK, out: '' });
    return JSON.parse(res.stdout);
  };
  return { storeDir, journals, lms, find, run, cache, ok, clock, printed, raw: (args: string[]) => runCli(args, o) };
}
const ALL_PAGES: [string, number][] = [['23', 1], ['24', 1], ['24', 2], ['24', 3], ['25', 1], ['26', 1]];
const keys = (answer: { data: { items: { key: string }[] } }) => answer.data.items.map((i) => i.key);

/** One graded sitting of a pupil; `items` null: the sitting is listed and its items were never read. */
function sitting(c: AcademyReadCache, no: string, date: string | null, items: { key: string; result: 'O' | 'X'; type?: string }[] | null) {
  if (date !== null || items === null) {
    c.upsertAssessmentResults([{
      student_id: PUPIL, ass_no: '1002', test_gubun: null, testing_no: no, paper_no: '5' + no, paper_title: 'Synthetic section ' + no,
      taken_date: date, score: null, correct_count: null, item_count: null, wrong_ordinals: null, teacher_id: null,
    }]);
  }
  c.upsertAttemptItems((items ?? []).map((i, n) => ({
    student_id: PUPIL, testing_no: no, paper_no: '5' + no, ass_no: '1002', ordinal: n + 1, lecture_key: i.key, outer_lecture_key: null,
    pat_no: i.type ?? null, pat_name: null, item_type: null, difficulty: null, max_score: null, score: null, result: i.result,
    source_call: 'getStudyResultMultiTestingMultiUser' as const, observed_at: '2026-10-20T01:00:00Z',
  })));
}

function paperOf(c: AcademyReadCache, paperNo: string, items: (string | null)[]) {
  c.upsertPaperItems(items.map((lecture_key, i) => ({
    paper_no: paperNo, ordinal: i + 1, lecture_key, outer_lecture_key: null, pat_no: '23', pat_name: null, item_type: null,
    difficulty: null, unit_name: null, max_score: null, observed_at: '2026-10-20T01:00:00Z',
  })));
}

/** As a stored `student show` and a read of all types leave them. */
function pupilRead(c: AcademyReadCache, firstDay: string | null, from: string | null, scope = `${PUPIL}|all|99001`) {
  if (firstDay) {
    c.putEnvelope({
      cacheKey: `student:99001:teacher:${PUPIL}:std:base:`, tier: 'tier1_watermark', entityKind: 'registered_book', scopeKey: PUPIL,
      payload: { mode: 'show', student: { studentKey: PUPIL }, courses: [{ regist_datetime: '2026-09-01 10:00:00' }, { regist_datetime: firstDay + ' 10:00:00' }] },
    });
  }
  if (from) {
    c.putEnvelope({ cacheKey: 'assessment_coverage:v1:' + scope, tier: 'tier1_watermark', entityKind: 'assessment_result', scopeKey: scope, payload: { from, to: '2026-10-20', readAtMs: c.nowMs() } });
  }
}
const metValues = (answer: { data: { items: { met: unknown }[] } }) => [...new Set(answer.data.items.map((i) => i.met))];

const issueLine = (key: string, code: string, impact: string) =>
  JSON.stringify({ kind: 'issue', at: '2026-10-19T01:00:00Z', lecture_key: key, variant: 'obj', code, detail: 'INVENTED-DETAIL', source: `text ${key}`, impact }) + '\n';
function journal(days: string, text: string) {
  mkdirSync(join(days, '20261019'), { recursive: true });
  writeFileSync(join(days, '20261019', 'selection-clinic-a.jsonl'), text, { mode: 0o600 });
}

// spec: specs/edu-ops/cli-and-cache.md#R4c
describe('edu_ops_r4c_item_find_from_cache', () => {
  test('a full cache answers unit, type, level and form with 0 requests and the count after each filter', async () => {
    const { find, lms } = await setup({ pages: ALL_PAGES });
    const unit = await find('--unit', '101', '--count', '8');
    expect(keys(unit)).toEqual(['23001', '24001', '25001', '26001', '23002', '24002', '25002', '26002']);
    expect(unit.data.counts).toEqual([{ after: 'items of these types in the cache', left: 212 }, { after: 'shown (at most 8)', left: 8 }]);
    expect(unit.data.missing.types).toEqual([]);

    const narrow = await find('--type', '23', '--difficulty', '1,3', '--form', 'sbj');
    expect(narrow.data.counts.map((c: { left: number }) => c.left)).toEqual([12, 8, 2, 2]);
    expect(narrow.data.items[0]).toEqual({
      key: '23008', label: 'Pattern Alpha', type: '23', difficulty: '3', form: 'sbj', text: false, defect: 'none',
    });
    expect(narrow.cache).toMatchObject({ hit: true, source: 'local_cache', lmsCalls: 0 });
    expect(JSON.stringify([unit, narrow])).not.toContain(ANSWER);
    expect(lms.requests).toHaveLength(0);
  });

  test('a half full cache sends nothing and names the missing types, their items and the command that fetches just them', async () => {
    const { find, lms, printed, journals } = await setup({ pages: [['23', 1], ['24', 1]] });
    const unit = await find('--unit', '101');
    expect(unit.data.missing.types).toEqual([
      { type: '24', name: 'Pattern Beta', items: 120, cached: 50, unit: '101' },
      { type: '25', name: 'Pattern Gamma', items: 40, cached: 0, unit: '101' },
      { type: '26', name: 'Pattern Delta', items: 40, cached: 0, unit: '101' },
    ]);
    expect(unit.data.missing.nothing).toBe(false);
    // The command names the types that one call can take, never the whole unit.
    expect(unit.data.missing.command).toBe(`edu-ops item-bank find --unit 101 --type 25 --journals '${journals}' --fill`);
    expect(lms.requests).toHaveLength(0);
    await printed(unit.data.missing.command);
    expect(lms.lists()).toEqual(['25p1']);
  });

  test('without the type list of the unit the answer names the read that brings it', async () => {
    const { find, lms } = await setup({ types: false, pages: [['23', 1]] });
    const res = await find(...SCOPE);
    expect(res.data.missing.typeLists).toEqual([{ title: null, command: 'edu-ops item-bank types --cl1 3 --cl2 10 --cl3 101' }]);
    expect(res.data.missing.nothing).toBe(false);
    expect(lms.requests).toHaveLength(0);
  });

  test('--for leaves out what the pupil met in any sitting, with result and day; --keep-met keeps it, marked', async () => {
    const { find, cache, lms } = await setup({ pages: [['23', 1]] });
    cache((c) => {
      sitting(c, '9001', '2026-10-02', [{ key: '23001', result: 'X' }]); // another section, another day
      sitting(c, '9002', '2026-10-09', [{ key: '23001', result: 'O' }, { key: '23002', result: 'O' }]);
      sitting(c, '9003', null, [{ key: '23003', result: 'X' }]);
      pupilRead(c, '2026-10-01', '2026-09-01');
    });
    const res = await find('--type', '23', '--for', PUPIL);
    expect(keys(res)).not.toContain('23001');
    expect(res.data.items.every((i: { met: string }) => i.met === 'no')).toBe(true);
    expect(res.data.leftOut.met).toEqual({
      total: 3,
      items: [
        { key: '23001', type: '23', met: ['O 2026-10-09', 'X 2026-10-02'] },
        { key: '23003', type: '23', met: ['X day not known'] },
        { key: '23002', type: '23', met: ['O 2026-10-09'] },
      ],
    });
    expect(res.data.pupil).toMatchObject({ key: PUPIL, itemsMet: 3, sittings: 3 });
    const kept = await find('--type', '23', '--for', PUPIL, '--keep-met');
    expect(kept.data.items[0]).toMatchObject({ key: '23001', met: ['O 2026-10-09', 'X 2026-10-02'] });
    expect(lms.requests).toHaveLength(0);
  });

  test('what the cache does not know of the pupil is "not known", never "no", and is named as missing', async () => {
    const { find, cache } = await setup({ pages: [['23', 1]] });
    const nobody = await find('--type', '23', '--for', PUPIL);
    expect(nobody.data.items[0].met).toBe('not known');
    expect(nobody.data.missing.attempts).toEqual({ daysNotRead: 'not known', sittingsWithoutItems: 0, command: `edu-ops assessments --student-key ${PUPIL} --fill` });
    // One cached sitting, as `paper --testing-no` leaves it, says nothing about the other days.
    cache((c) => sitting(c, '9001', '2026-10-02', [{ key: '23001', result: 'X' }]));
    const one = await find('--type', '23', '--for', PUPIL);
    expect(metValues(one)).toEqual(['not known']);
    expect(one.data.missing.nothing).toBe(false);
    // The whole time was read, but one listed sitting has no items: it may hold any of them.
    cache((c) => { pupilRead(c, '2026-05-04', '2026-05-04'); sitting(c, '9002', '2026-10-03', null); });
    const gap = await find('--type', '23', '--for', PUPIL);
    expect(metValues(gap)).toEqual(['not known in the days read']);
    expect(gap.data.missing.attempts).toMatchObject({ daysNotRead: [], sittingsWithoutItems: 1 });
  });

  test('"no" needs every day from the first class day to today; other days are named with the range that was read', async () => {
    const { find, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => { sitting(c, '9001', '2026-10-02', [{ key: '23001', result: 'X' }]); pupilRead(c, '2026-05-04', '2026-07-22'); });
    const partly = await find('--type', '23', '--for', PUPIL);
    expect(metValues(partly)).toEqual(['not known in the days read']);
    expect(partly.data.pupil).toMatchObject({ firstClassDay: '2026-05-04', daysRead: [{ from: '2026-07-22', to: '2026-10-20' }] });
    expect(partly.data.missing.nothing).toBe(false);
    expect(partly.data.missing.attempts).toEqual({
      daysNotRead: [{ from: '2026-05-04', to: '2026-07-21' }], sittingsWithoutItems: 0, command: `edu-ops assessments --student-key ${PUPIL} --since 2026-05-04 --fill`,
    });
    cache((c) => pupilRead(c, null, '2026-05-04'));
    const whole = await find('--type', '23', '--for', PUPIL);
    expect(metValues(whole)).toEqual(['no']);
    expect(whole.data.missing.attempts).toBeUndefined();
  });

  test('a read of one type of test or of another pupil proves nothing; a read under another teacher does', async () => {
    const { find, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => { pupilRead(c, '2026-05-04', '2026-05-04', `${PUPIL}|fa|99001`); pupilRead(c, null, '2026-05-04', '770011|all|99001'); });
    expect(metValues(await find('--type', '23', '--for', PUPIL))).toEqual(['not known']);
    cache((c) => pupilRead(c, null, '2026-05-04', `${PUPIL}|all|99002`));
    expect(metValues(await find('--type', '23', '--for', PUPIL))).toEqual(['no']);
  });

  test('a test before the first course moves the first class day back to it', async () => {
    const { find, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => { sitting(c, '9001', '2026-04-20', [{ key: '23001', result: 'X' }]); pupilRead(c, '2026-05-04', '2026-05-04'); });
    const res = await find('--type', '23', '--for', PUPIL);
    expect(res.data.pupil.firstClassDay).toBe('2026-04-20');
    expect(metValues(res)).toEqual(['not known in the days read']);
  });

  test('a sitting without results still says what the pupil met, when its paper is in the cache', async () => {
    const { find, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => {
      pupilRead(c, '2026-05-04', '2026-05-04');
      sitting(c, '9002', '2026-10-03', null);
      c.upsertPaperItems([{
        paper_no: '59002', ordinal: 1, lecture_key: '23001', outer_lecture_key: null, pat_no: '23', pat_name: null, item_type: 'obj', difficulty: 2,
        unit_name: null, max_score: null, observed_at: '2026-10-20T01:00:00Z',
      }]);
    });
    const res = await find('--type', '23', '--for', PUPIL);
    expect(res.data.leftOut.met.items).toEqual([{ key: '23001', type: '23', met: ['result not read 2026-10-03'] }]);
    expect(metValues(res)).toEqual(['no']);
  });

  /** 60 sittings, one every other day since 2026-06-14, more than an ordinary read takes; the first met item 23001 128 days ago. */
  test('the printed command, run once, closes the gap: days and sittings older than 90 days, and more than 50 of them', async () => {
    const { find, cache, lms, printed } = await setup({ pages: [['23', 1]], history: { firstDay: '2026-05-04', sat: SIXTY } });
    // As an ordinary read leaves it: 90 days, and one older sitting listed without items.
    cache((c) => { pupilRead(c, '2026-05-04', '2026-07-22'); sitting(c, '9101', '2026-06-16', null); });
    const before = await find('--type', '23', '--for', PUPIL);
    expect(keys(before)).toContain('23001');
    expect(before.data.items[0]).toMatchObject({ key: '23001', met: 'not known in the days read' });
    const receipt = await printed(before.data.missing.attempts.command);
    expect(receipt.data).toEqual({
      student: { studentKey: PUPIL }, period: { startDate: '2026-05-04', endDate: '2026-10-20' }, firstClassDay: '2026-05-04', sittings: 60, sittingsWithItems: 60,
    });
    const after = await find('--type', '23', '--for', PUPIL);
    expect(after.data.leftOut.met.items).toEqual([{ key: '23001', type: '23', met: ['O 2026-06-14'] }]);
    expect(metValues(after)).toEqual(['no']);
    expect(after.data.missing.attempts).toBeUndefined();
    expect(lms.requests.filter((r) => r.effect === 'write')).toHaveLength(0);
  });

  test('without a known first class day the command reads it too, still in one run', async () => {
    const { find, printed } = await setup({ pages: [['23', 1]], history: { firstDay: '2026-06-01', sat: SIXTY.slice(0, 3) } });
    const before = await find('--type', '23', '--for', PUPIL);
    expect(before.data.pupil).toMatchObject({ firstClassDay: 'not known', daysRead: [] });
    const receipt = await printed(before.data.missing.attempts.command);
    expect(receipt.data).toMatchObject({ firstClassDay: '2026-06-01', sittings: 3 });
    expect(metValues(await find('--type', '23', '--for', PUPIL))).toEqual(['no']);
  });

  test('on the next day the day of the read counts as unread again, and one run closes it', async () => {
    const history: History = { firstDay: '2026-05-04', sat: SIXTY.slice(0, 3) };
    const { find, clock, printed } = await setup({ pages: [['23', 1]], history });
    await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    expect(metValues(await find('--type', '23', '--for', PUPIL))).toEqual(['no']);
    history.sat.push({ no: '9900', day: '2026-10-20', items: ['23002'], paper: null }); // in the evening, after the read
    clock.now += DAY;
    const next = await find('--type', '23', '--for', PUPIL);
    expect(next.data.items[0]).toMatchObject({ key: '23002', met: 'not known in the days read' });
    expect(next.data.missing.attempts.daysNotRead).toEqual([{ from: '2026-10-20', to: '2026-10-21' }]);
    await printed(next.data.missing.attempts.command);
    const after = await find('--type', '23', '--for', PUPIL);
    expect(after.data.leftOut.met.items).toContainEqual({ key: '23002', type: '23', met: ['O 2026-10-20'] });
    expect(metValues(after)).toEqual(['no']);
  });

  test('a sitting without results is read from its paper; one without either is named and never asked for again', async () => {
    const history: History = { firstDay: '2026-05-04', sat: [{ no: '9001', day: '2026-06-01', items: null, paper: ['23001'] }, { no: '9002', day: '2026-06-02', items: null, paper: null }] };
    const { find, printed } = await setup({ pages: [['23', 1]], history });
    const receipt = await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    expect(receipt.data.sittingsWithoutResults).toEqual({ count: 2, testingNos: ['9002', '9001'] });
    const res = await find('--type', '23', '--for', PUPIL);
    expect(res.data.leftOut.met.items).toEqual([{ key: '23001', type: '23', met: ['result not read 2026-06-01'] }]);
    expect(metValues(res)).toEqual(['not known in the days read']);
    expect(res.data.missing.attempts).toEqual({ daysNotRead: [], sittingsWithoutItems: 0, notInLms: { count: 1, sittings: [{ testingNo: '9002', day: '2026-06-02' }] }, command: null });
  });

  test('assessments --fill takes no narrowing flag and no name, and refuses before any request', async () => {
    const { raw, lms } = await setup();
    for (const [args, code] of [
      [['--student-key', PUPIL, '--end-date', '2026-10-01'], 'fill_reads_everything'],
      [['--student-key', PUPIL, '--type', 'fa'], 'fill_reads_everything'],
      [['--student-name', 'Synthetic Pupil'], 'student_key_required'],
    ] as [string[], string][]) {
      const res = await raw(['assessments', ...args, '--fill']);
      expect({ code: res.exitCode, reason: JSON.parse(res.stdout).reasonCode }).toEqual({ code: EXIT_REFUSED, reason: code });
    }
    expect(lms.requests).toHaveLength(0);
  });

  test('--like finds the type of an item, also from an attempt alone, and leaves the item itself out', async () => {
    const { find, cache, lms } = await setup({ pages: [['23', 1], ['25', 1]] });
    cache((c) => sitting(c, '9001', '2026-10-02', [{ key: '91001', result: 'X', type: '25' }]));
    const res = await find('--like', '23002,91001', '--count', '4');
    expect(keys(res)).toEqual(['23001', '25001', '23003', '25002']);
    const unknown = await find('--like', '91999,23002');
    expect(unknown.data.missing.like).toEqual({ keys: ['91999'], command: 'edu-ops item-bank lectures 91999' });
    expect(lms.requests).toHaveLength(0);
  });

  test('items seen on papers count for a type whose bank list is not cached; a type without a known unit says so', async () => {
    const { find, cache } = await setup();
    cache((c) => c.upsertPaperItems([['91001', '25'], ['91002', '77']].map(([key, type], i) => ({
      paper_no: '51', ordinal: i + 1, lecture_key: key!, outer_lecture_key: null, pat_no: type!, pat_name: 'Pattern ' + type, item_type: 'obj' as const,
      difficulty: 2, unit_name: 'Synthetic Unit ' + type, max_score: null, observed_at: '2026-10-20T01:00:00Z',
    }))));
    const res = await find('--type', '25,77');
    expect(res.data.items).toMatchObject([{ key: '91001', seenOn: 'paper' }, { key: '91002', seenOn: 'paper' }]);
    expect(res.data.missing.types[1]).toEqual({ type: '77', name: null, items: 'not known', cached: 0, unit: 'not known', unitOnPapers: 'Synthetic Unit 77' });
    expect(res.data.missing.unitNotKnown).toContain('item-bank types');
  });

  test('--words: matches come first; an item whose text was never read follows, marked, and is no match', async () => {
    const vision = fakeVision();
    const { find, ok } = await setup({ pages: [['23', 1]], vision });
    await ok(['text', '23005', '23006']);
    const res = await find('--type', '23', '--words', '수직선 점', '--count', '3');
    expect(keys(res)).toEqual(['23005', '23006', '23001']);
    expect(res.data.items.map((i: { words?: string }) => i.words)).toEqual([undefined, undefined, 'not known']);
    expect(res.data.counts.slice(1, 3).map((c: { left: number }) => c.left)).toEqual([2, 10]);
    expect(keys(await find('--type', '23', '--words', '원기둥'))).not.toContain('23005');
  });

  test('a defect comes from the journals: excluded items are left out, a caveat is shown, an unreadable journal is "not known"', async () => {
    const { find, journals, lms } = await setup({ pages: [['23', 1]] });
    journal(journals, issueLine('23001', 'wrong_explanation', 'exclude') + issueLine('23002', 'label_mismatch', 'caveat'));
    const res = await find('--type', '23');
    expect(res.data.leftOut.defect.items).toEqual([{ key: '23001', defect: [{ code: 'wrong_explanation', impact: 'exclude' }] }]);
    expect(res.data.items[0]).toMatchObject({ key: '23002', defect: [{ code: 'label_mismatch', impact: 'caveat' }] });
    expect(res.data.items[1].defect).toBe('none');
    expect(JSON.stringify(res)).not.toContain('INVENTED-DETAIL');

    journal(journals, issueLine('23002', 'label_mismatch', 'caveat') + 'not json\n');
    const partly = await find('--type', '23');
    expect(partly.data.items.map((i: { defect: unknown }) => i.defect).slice(0, 2)).toEqual(['not known', [{ code: 'label_mismatch', impact: 'caveat' }]]);
    rmSync(journals, { recursive: true });
    expect((await find('--type', '23')).data.items.every((i: { defect: unknown }) => i.defect === 'not known')).toBe(true);
    expect(lms.requests).toHaveLength(0);
  });

  test('--format table keeps the counts, what was left out, what is missing and the command', async () => {
    const { run, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => sitting(c, '9001', '2026-10-02', [{ key: '23001', result: 'X' }]));
    const out = (await run(['--type', '23,25', '--for', PUPIL, '--format', 'table'])).stdout;
    for (const part of ['| 23002 |', 'left out, met (1)', 'X 2026-10-02', 'missing types', 'Pattern Gamma', 'fetch just that: edu-ops item-bank find --type 23,25']) expect(out).toContain(part);
  });

  test('--format table cuts neither the commands of what is missing nor the days that were read', async () => {
    const { run, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => pupilRead(c, '2026-05-04', '2026-07-22'));
    const args = ['--type', '23', '--count', '40', '--for', PUPIL];
    const json = JSON.parse((await run(args)).stdout).data;
    const out = (await run([...args, '--format', 'table'])).stdout;
    expect(json.missing.text.commands[0].length).toBeGreaterThan(60);
    for (const command of [...json.missing.text.commands, json.missing.attempts.command, '"from":"2026-07-22","to":"2026-10-20"']) expect(out).toContain(command);
  });

  test('refusals send 0 requests', async () => {
    const { run, lms, ok } = await setup({ pages: [['23', 1]] });
    await ok(['categories', '--cl1', '3', '--cl2', '10']);
    lms.requests.length = 0;
    const cases: [string[], string][] = [
      [[], 'find_scope_required'],
      [['--unit', '999'], 'unit_not_cached'],
      [['--unit', '101', ...SCOPE], 'unit_given_twice'],
      [['--cl1', '3', '--cl2', '10'], 'cl3_required'],
      [['--type', 'abc'], 'type_invalid'],
      [['--type', '23', '--difficulty', 'hard'], 'difficulty_invalid'],
      [['--type', '23', '--form', 'pdf'], 'form_invalid'],
      [['--type', '23', '--count', '51'], 'count_invalid'],
      [['--type', '23', '--for', 'Synthetic Pupil'], 'pupil_key_required'],
      [['--type', '23', '--fresh'], 'fresh_not_supported'],
      [['--type', '23', '--store-dir', '/tmp/x'], 'unknown_flag'],
      [['--type', '23', '--fill', '--fill-limit', '101'], 'fill_limit_invalid'],
      [['--unit', '101', '--fill'], 'fill_type_required'],
    ];
    for (const [args, code] of cases) {
      const res = await run(args);
      expect({ args, code: res.exitCode, reason: JSON.parse(res.stdout).reasonCode }).toEqual({ args, code: EXIT_REFUSED, reason: code });
    }
    expect(lms.requests).toHaveLength(0);
  });
});

const timeout = (): Response => { throw new DOMException('synthetic', 'TimeoutError'); };
const http500 = () => new Response('synthetic failure', { status: 500 });
const answered = (body: Record<string, unknown>) => () => Response.json({ result: 'OK', ...body });

// spec: specs/edu-ops/cli-and-cache.md#R4c, #R4f
describe('edu_ops_r4f_a_failed_read_is_not_an_absence', () => {
  /** Two sittings without results; only their papers say what was met. */
  const papersOnly = (): History => ({ firstDay: '2026-05-04', sat: [{ no: '9001', day: '2026-06-01', items: null, paper: ['23001'] }, { no: '9002', day: '2026-06-02', items: null, paper: ['23002'] }] });

  test.each([
    ['an HTTP 500 on the paper', 'getTestExamList', http500],
    ['a timeout on the paper', 'getTestExamList', timeout],
    ['a result that is not OK', 'getTestExamList', () => Response.json({ result: 'FAIL' })],
    ['a paper answer without a list', 'getTestExamList', answered({})],
    ['a paper list of something else than items', 'getTestExamList', answered({ exam_list: [null] })],
    ['an HTTP 500 on the scores of the paper', 'actExamofScoreList', http500],
  ] as [string, string, () => Response][])('%s leaves the sitting without items, with the command that reads it again', async (_, call, fault) => {
    const history = papersOnly();
    // The first paper of the run fails; the run goes on to the next.
    history.fault = (name, form) => (name === call && form.get('p_no') === '59002' ? fault() : undefined);
    const { find, printed } = await setup({ pages: [['23', 1]], history });
    await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    const res = await find('--type', '23', '--for', PUPIL);
    expect(res.data.leftOut.met.items).toEqual([{ key: '23001', type: '23', met: ['result not read 2026-06-01'] }]);
    expect(metValues(res)).toEqual(['not known in the days read']);
    expect(res.data.missing.attempts).toEqual({ daysNotRead: [], sittingsWithoutItems: 1, command: `edu-ops assessments --student-key ${PUPIL} --since 2026-05-04 --fill` });
    history.fault = undefined;
    await printed(res.data.missing.attempts.command);
    const after = await find('--type', '23', '--for', PUPIL);
    expect(after.data.leftOut.met.items).toContainEqual({ key: '23002', type: '23', met: ['result not read 2026-06-02'] });
    expect(metValues(after)).toEqual(['no']);
  });

  test.each([
    ['results without a list', answered({})],
    ['a result page without its items', answered({ print_list: [{ pri_no: Number(PUPIL) }] })],
    ['results of another pupil', answered({ print_list: [{ pri_no: 77999, exam_list: [] }] })],
  ] as [string, () => Response][])('%s are not "no results", although the paper is empty', async (_, fault) => {
    const history: History = { firstDay: '2026-05-04', sat: [{ no: '9002', day: '2026-06-02', items: null, paper: null }] };
    history.fault = (name) => (name === 'getStudyResultSingleTestingSingleUser' ? fault() : undefined);
    const { find, printed } = await setup({ pages: [['23', 1]], history });
    await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    const { attempts } = (await find('--type', '23', '--for', PUPIL)).data.missing;
    expect(attempts).toMatchObject({ sittingsWithoutItems: 1, command: expect.stringContaining('--fill') });
    expect(attempts.notInLms).toBeUndefined();
  });

  test('a mark of "not in the LMS" that an earlier version stored is not believed', async () => {
    const { find, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => {
      pupilRead(c, '2026-05-04', '2026-05-04');
      sitting(c, '9002', '2026-06-02', null);
      c.putEnvelope({ cacheKey: `attempt_items_absent:v1:${PUPIL}|9002`, tier: 'tier1_watermark', entityKind: 'assessment_result', scopeKey: PUPIL, payload: {} });
    });
    const { attempts } = (await find('--type', '23', '--for', PUPIL)).data.missing;
    expect(attempts).toMatchObject({ sittingsWithoutItems: 1, command: expect.stringContaining('--fill') });
    expect(attempts.notInLms).toBeUndefined();
  });

  test.each([
    ['the results list', 'getStudentExamResult', answered({})],
    ['the testing list', 'appTestingList', answered({ data: {} })],
  ] as [string, string, () => Response][])('an answer without %s is refused and no day counts as read', async (_, call, fault) => {
    const history: History = { firstDay: '2026-05-04', sat: SIXTY.slice(0, 1), fault: (name) => (name === call ? fault() : undefined) };
    const { find, raw } = await setup({ pages: [['23', 1]], history });
    const res = await raw(['assessments', '--student-key', PUPIL, '--fill']);
    expect(JSON.parse(res.stdout).reasonCode).toBe('sitting_list_not_understood');
    const after = await find('--type', '23', '--for', PUPIL);
    expect(after.data.pupil.daysRead).toEqual([]);
    expect(metValues(after)).not.toContain('no');
  });

  test.each([
    ['a row without its keys in the results list', 'getStudentExamResult', answered({ exam_result_list: [{ ass_no: '1002', apply_date: '2026-06-01' }] })],
    ['a row without its keys in the testing list', 'appTestingList', answered({ data: { testing_list: [{ ass_no: '1002', date: '2026-06-01' }] } })],
    ['something else than a row in the results list', 'getStudentExamResult', answered({ exam_result_list: [null] })],
    ['something else than a row in the testing list', 'appTestingList', answered({ data: { testing_list: ['9001'] } })],
  ] as [string, string, () => Response][])('%s leaves the days unread, and the receipt names them', async (_, call, fault) => {
    const history: History = { firstDay: '2026-05-04', sat: [], fault: (name) => (name === call ? fault() : undefined) };
    const { find, printed } = await setup({ pages: [['23', 1]], history });
    const receipt = await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    expect(receipt.data.daysNotRead).toEqual([{ from: '2026-05-04', to: '2026-10-20' }]);
    const res = await find('--type', '23', '--for', PUPIL);
    expect(res.data.pupil.daysRead).toEqual([]);
    expect(metValues(res)).toEqual(['not known']);
  });

  test('the receipt of a fill from a later day names the days before it', async () => {
    const { cache, printed } = await setup({ history: { firstDay: '2026-05-04', sat: [] } });
    cache((c) => pupilRead(c, '2026-05-04', null));
    const receipt = await printed(`edu-ops assessments --student-key ${PUPIL} --since 2026-07-01 --fill`);
    expect(receipt.data.daysNotRead).toEqual([{ from: '2026-05-04', to: '2026-06-30' }]);
  });

  test('a course without a readable date leaves the first class day not known', async () => {
    const { find, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => {
      pupilRead(c, null, '2026-05-04');
      c.putEnvelope({
        cacheKey: `student:99001:teacher:${PUPIL}:std:base:`, tier: 'tier1_watermark', entityKind: 'registered_book', scopeKey: PUPIL,
        payload: { mode: 'show', student: { studentKey: PUPIL }, courses: [{ regist_datetime: '' }, { regist_datetime: '2026-09-01 10:00:00' }] },
      });
    });
    const res = await find('--type', '23', '--for', PUPIL);
    expect(res.data.pupil.firstClassDay).toBe('not known');
    expect(metValues(res)).not.toContain('no');
  });

  test('the day of a read counts for 10 minutes: a test sat later that day is not "no"', async () => {
    const history: History = { firstDay: '2026-05-04', sat: SIXTY.slice(0, 3) };
    const { find, clock, printed } = await setup({ pages: [['23', 1]], history });
    await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    clock.now += 9 * 60_000;
    expect(metValues(await find('--type', '23', '--for', PUPIL))).toEqual(['no']);
    history.sat.push({ no: '9900', day: '2026-10-20', items: ['23002'], paper: null });
    clock.now += 8 * 3600_000; // the evening of the same day in Seoul
    const later = await find('--type', '23', '--for', PUPIL);
    expect(later.data.items[0]).toMatchObject({ key: '23002', met: 'not known in the days read' });
    expect(later.data.missing.attempts.daysNotRead).toEqual([{ from: '2026-10-20', to: '2026-10-20' }]);
    await printed(later.data.missing.attempts.command);
    expect((await find('--type', '23', '--for', PUPIL)).data.leftOut.met.items).toContainEqual({ key: '23002', type: '23', met: ['O 2026-10-20'] });
  });

  test('a sitting with an item the cache cannot name is not known, and --fill reads it again', async () => {
    const history: History = { firstDay: '2026-05-04', sat: [{ no: '9001', day: '2026-06-01', items: null, paper: ['23001', '23002'] }] };
    const { find, cache, printed } = await setup({ pages: [['23', 1]], history });
    cache((c) => {
      pupilRead(c, '2026-05-04', '2026-05-04');
      sitting(c, '9001', '2026-06-01', [{ key: '23001', result: 'X' }, { key: null as unknown as string, result: 'O' }]);
    });
    const before = await find('--type', '23', '--for', PUPIL);
    expect(metValues(before)).toEqual(['not known in the days read']);
    const { command } = before.data.missing.attempts;
    expect(before.data.missing.attempts.sittingsWithoutItems).toBe(1);
    await printed(command);
    const after = await find('--type', '23', '--for', PUPIL);
    expect(after.data.leftOut.met.items).toEqual([
      { key: '23001', type: '23', met: ['X 2026-06-01'] }, { key: '23002', type: '23', met: ['result not read 2026-06-01'] },
    ]);
    expect(metValues(after)).toEqual(['no']);
  });

  test('a stored paper with an item without a key is read again by --fill', async () => {
    const history: History = { firstDay: '2026-05-04', sat: [{ no: '9001', day: '2026-06-01', items: null, paper: ['23001', '23002'] }] };
    const { find, cache, printed } = await setup({ pages: [['23', 1]], history });
    cache((c) => {
      pupilRead(c, '2026-05-04', '2026-05-04');
      sitting(c, '9001', '2026-06-01', null);
      paperOf(c, '59001', ['23001', null]);
    });
    const before = await find('--type', '23', '--for', PUPIL);
    expect(metValues(before)).toEqual(['not known in the days read']);
    await printed(before.data.missing.attempts.command);
    expect(metValues(await find('--type', '23', '--for', PUPIL))).toEqual(['no']);
  });

  /** One sitting; `items` are its results and `paper` the items of its paper. */
  const one = (items: string[] | null, paper: string[] | null, more: Partial<Sat> = {}): History => ({ firstDay: '2026-05-04', sat: [{ no: '9001', day: '2026-06-01', items, paper, ...more }] });
  const met = (key: string, how: string) => ({ key, type: '23', met: [how] });

  test('results that name fewer items than the paper: the items of the paper count as met', async () => {
    const { find, printed } = await setup({ pages: [['23', 1]], history: one(['23001'], ['23001', '23002']) });
    await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    const res = await find('--type', '23', '--for', PUPIL);
    expect(res.data.leftOut.met.items).toEqual([met('23001', 'O 2026-06-01'), met('23002', 'result not read 2026-06-01')]);
    expect(metValues(res)).toEqual(['no']);
  });

  test('a sitting is not known by its results while its stored paper has more items, one of them without a key', async () => {
    const { find, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => {
      pupilRead(c, '2026-05-04', '2026-05-04');
      sitting(c, '9001', '2026-06-01', [{ key: '23001', result: 'O' }]);
      paperOf(c, '59001', ['23001', null]);
    });
    const res = await find('--type', '23', '--for', PUPIL);
    expect(metValues(res)).toEqual(['not known in the days read']);
    expect(res.data.missing.attempts).toMatchObject({ sittingsWithoutItems: 1, command: expect.stringContaining('--fill') });
  });

  test('the paper of a sitting that stands in no list counts too', async () => {
    const { find, cache } = await setup({ pages: [['23', 1]] });
    cache((c) => { sitting(c, '9001', null, [{ key: '23001', result: 'O' }]); paperOf(c, '59001', ['23001', '23002']); });
    const res = await find('--type', '23', '--for', PUPIL);
    expect(res.data.leftOut.met.items).toEqual([met('23001', 'O day not known'), met('23002', 'result not read day not known')]);
  });

  /** The results of one item, then something that is no item. */
  const cutResults = answered({ print_list: [{ pri_no: Number(PUPIL), exam_list: [{ exam_no: 1, lecture_key: 23001, scoring_result: 'O' }, null] }] });
  test.each([
    ['are taken from the paper', ['23001', '23002'], [met('23001', 'result not read 2026-06-01'), met('23002', 'result not read 2026-06-01')], ['no'], undefined],
    ['stay unread without a paper', null, undefined, ['not known in the days read'], 1],
  ] as [string, string[] | null, unknown, string[], number | undefined][])('results with an element that is no item %s', async (_, paper, leftOut, values, unread) => {
    const history = one(null, paper);
    history.fault = (name) => (name === 'getStudyResultSingleTestingSingleUser' ? cutResults() : undefined);
    const { find, cache, printed } = await setup({ pages: [['23', 1]], history });
    await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    expect(cache((c) => c.queryAttemptItems({ studentId: PUPIL, testingNo: '9001' }))).toEqual([]);
    const res = await find('--type', '23', '--for', PUPIL);
    expect(res.data.leftOut?.met.items).toEqual(leftOut);
    expect(metValues(res)).toEqual(values);
    expect(res.data.missing.attempts?.sittingsWithoutItems).toBe(unread);
    expect(res.data.missing.attempts?.notInLms).toBeUndefined();
  });

  const cutPaper = answered({ exam_list: [{ lecture_key: 23001, pat_no: 23, sel_type: 'obj' }, null] });
  const cutPoints = answered({ score_list: [null, { score: 5 }] });
  const readers: [string, string[]][] = [
    ['assessments --testing-no', ['assessments', '--student-key', PUPIL, '--since', '2026-05-04', '--testing-no', '9001']],
    ['assessments --testing-no without a pupil', ['assessments', '--testing-no', '9001', '--paper-no', '59001']],
    ['paper', ['paper', '59001']],
  ];
  test.each(readers.flatMap(([name, args]) => [[name, 'items', args, 'getTestExamList', cutPaper], [name, 'points', args, 'actExamofScoreList', cutPoints]] as [string, string, string[], string, () => Response][]))(
    '%s stores nothing of a paper whose list of %s has a gap', async (_, _list, args, call, fault) => {
      const history = one(null, ['23001', '23002']);
      history.fault = (name) => (name === call ? fault() : undefined);
      const { raw, cache } = await setup({ history });
      const res = await raw(args);
      expect({ code: res.exitCode === EXIT_OK, reason: JSON.parse(res.stdout).reasonCode }).toEqual({ code: false, reason: 'paper_list_not_understood' });
      expect(cache((c) => [c.queryPaperItems('59001'), c.queryAttemptItems({ studentId: PUPIL, testingNo: '9001' })])).toEqual([[], []]);
    });

  test.each(['test_info_list', 'multiple_list', 'subjective_list'])('--testing-no stores no result when %s has a gap', async (gap) => {
    const list = (name: string, rows: unknown[]) => ({ [name]: name === gap ? [...rows, null] : rows });
    const detail = answered(list('test_info_list', [{ ...list('multiple_list', [{ answer_result_exp: 'O' }]), ...list('subjective_list', []) }]));
    const history = one(null, ['23001', '23002']);
    history.fault = (name) => (name === 'actTestingResultDetail' ? detail() : undefined);
    const { raw, cache } = await setup({ history });
    const res = JSON.parse((await raw(readers[0]![1])).stdout);
    expect(res.data.attemptDetail).toBeNull();
    expect(res.data.attemptDetailNote).toContain('not understood');
    expect(cache((c) => c.queryAttemptItems({ studentId: PUPIL, testingNo: '9001' }))).toEqual([]);
    // The paper itself was understood, so its items count as met.
    expect(cache((c) => c.pupilItemState(PUPIL).attempts.map((a) => a.lecture_key).sort())).toEqual(['23001', '23002']);
  });

  test.each([[null], ['0']])('a sitting without results whose paper number is %p was never asked for: it is not "not in the LMS"', async (paperNo) => {
    const { find, printed } = await setup({ pages: [['23', 1]], history: one(null, null, { paperNo }) });
    await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    const { attempts } = (await find('--type', '23', '--for', PUPIL)).data.missing;
    expect(attempts).toMatchObject({ sittingsWithoutItems: 1, command: expect.stringContaining('--fill') });
    expect(attempts.notInLms).toBeUndefined();
  });

  test('more than 20 sittings without results: the paper of each is read', async () => {
    const sat = SIXTY.slice(0, 25).map((s) => ({ ...s, items: null, paper: s.items }));
    const { find, printed } = await setup({ pages: [['23', 1]], history: { firstDay: '2026-05-04', sat } });
    await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    const res = await find('--type', '23', '--for', PUPIL);
    // The invented papers give every item type 23. 23001 is of the oldest sitting, the last one asked for.
    expect(res.data.leftOut.met.total).toBe(25);
    expect(keys(res)).not.toContain('23001');
    expect(metValues(res)).toEqual(['no']);
  });

  /** The invented server fails every results request that holds one of the sittings `fails` names; `asked` counts all of them. */
  const failing = (sat: Sat[], fails: (no: string) => boolean) => {
    const asked: string[] = [];
    const history: History = { firstDay: '2026-05-04', sat, fault: (name, form) => {
      if (name === 'getTestExamList') asked.push('paper');
      if (!name?.startsWith('getStudyResult')) return undefined;
      const cond = JSON.parse(form.get('condition')!);
      const nos: string[] = (cond.user_list?.[0].testing_list ?? [cond]).map((t: { testing_no: number }) => String(t.testing_no));
      asked.push(nos.length > 1 ? 'batch' : nos[0]!);
      return nos.some(fails) ? http500() : undefined;
    } };
    return { history, asked };
  };

  test('one results request that fails is named and the run goes on; the next run reads that sitting', async () => {
    const { history } = failing(SIXTY, (no) => no === '9100');
    const { find, printed } = await setup({ pages: [['23', 1]], history });
    const receipt = await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    expect(receipt.data).toMatchObject({ sittings: 60, sittingsWithItems: 59, failedResults: { count: 1, testingNos: ['9100'] } });
    expect(receipt.data.failedResults.stoppedAfterInARow).toBeUndefined();
    const res = await find('--type', '23', '--for', PUPIL);
    expect(metValues(res)).toEqual(['not known in the days read']);
    expect(res.data.missing.attempts.notInLms).toBeUndefined();
    history.fault = undefined;
    await printed(res.data.missing.attempts.command);
    const after = await find('--type', '23', '--for', PUPIL);
    expect(after.data.leftOut.met.items).toEqual([met('23001', 'O 2026-06-14')]);
    expect(metValues(after)).toEqual(['no']);
  });

  test('failures with an answer between them do not stop the run', async () => {
    const { history } = failing(SIXTY, (no) => Number(no) % 3 !== 0); // two of three
    const { printed } = await setup({ history });
    const { data } = await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    expect(data).toMatchObject({ sittingsWithItems: 20, failedResults: { count: 40 } });
    expect(data.failedResults.testingNos).toHaveLength(20);
    expect(data.failedResults.sittingsNotAsked).toBeUndefined();
  });

  test('three failures in a row stop the run: nothing more is asked for, and what was read before stays', async () => {
    const { history, asked } = failing(SIXTY, (no) => Number(no) < 9140); // the newest 20 are answered
    const { printed, cache } = await setup({ history });
    const { data } = await printed(`edu-ops assessments --student-key ${PUPIL} --fill`);
    expect(asked).toEqual(['batch', 'batch', 'batch', '9139', '9138', '9137']);
    expect(data).toMatchObject({ sittingsWithItems: 20, failedResults: { count: 3, testingNos: ['9139', '9138', '9137'], stoppedAfterInARow: 3, sittingsNotAsked: 37 } });
    expect(cache((c) => c.pupilItemState(PUPIL))).toMatchObject({ sittings: 20, withoutItems: { length: 40 } });
  });

  test('a session that the LMS refuses still ends the run', async () => {
    const history: History = { firstDay: '2026-05-04', sat: SIXTY.slice(0, 1), fault: (name) => (name?.startsWith('getStudyResult') ? new Response('', { status: 401 }) : undefined) };
    const { raw } = await setup({ history });
    expect((await raw(['assessments', '--student-key', PUPIL, '--fill'])).exitCode).not.toBe(EXIT_OK);
  });

  test('issues handed over with one that is not understood are not whole', () => {
    const good = { key: '23001', code: 'wrong_explanation', impact: 'exclude' };
    for (const bad of [null, { ...good, key: 'x' }, { ...good, impact: 'maybe' }]) {
      expect(decodeItemIssues(JSON.stringify({ complete: true, issues: [good, bad] }))).toEqual({ complete: false, issues: [good] });
    }
    expect(decodeItemIssues(JSON.stringify({ complete: true, issues: [good] })).complete).toBe(true);
  });

  test('a journal too large to hand over keeps the exclusions and calls the rest "not known"', () => {
    const caveats = Array.from({ length: 4000 }, (_, i) => ({ key: String(30000 + i), code: 'label_mismatch', impact: 'caveat' }));
    const sent = encodeItemIssues({ complete: true, issues: [...caveats, { key: '23001', code: 'wrong_explanation', impact: 'exclude' }] });
    expect(Buffer.byteLength(sent)).toBeLessThanOrEqual(100_000);
    const got = decodeItemIssues(sent);
    expect(got.complete).toBe(false);
    expect(got.issues[0]).toEqual({ key: '23001', code: 'wrong_explanation', impact: 'exclude' });
    expect(got.issues.length).toBeGreaterThan(1000);
  });
});

// spec: specs/edu-ops/cli-and-cache.md#R4d
describe('edu_ops_r4d_item_find_fill_is_limited', () => {
  test('--fill fetches only the missing named types; the second call sends 0 requests', async () => {
    const { find, lms } = await setup({ pages: [['23', 1]] });
    const args = ['--type', '23,25', '--count', '6'];
    const first = await find(...args, '--fill');
    expect(lms.lists()).toEqual(['25p1']);
    expect(lms.requests.filter((r) => r.effect === 'write')).toHaveLength(0);
    expect(first.data.fill).toMatchObject({
      limit: 50, fetchedItems: 40, fetched: [{ type: '25', name: 'Pattern Gamma', page: 1, items: 40 }], left: { items: 0, pages: [] },
    });
    expect(keys(first)).toEqual(['23001', '25001', '23002', '25002', '23003', '25003']);
    expect(first.cache).toMatchObject({ hit: false, source: 'hybrid_incremental' });
    lms.requests.length = 0;
    const second = await find(...args, '--fill');
    expect(lms.requests).toHaveLength(0);
    expect(keys(second)).toEqual(keys(first));
    expect(second.cache.hit).toBe(true);
  });

  test('the limit holds: a page that would pass it stays and is named; a larger limit takes it', async () => {
    const small = await setup();
    const res = await small.find('--type', '25,26', '--fill');
    expect(small.lms.lists()).toEqual(['25p1']);
    expect(res.data.fill.left).toEqual({ items: 40, pages: [{ type: '26', name: 'Pattern Delta', page: 1, items: 40 }] });
    expect(res.data.missing.command).toBe(`edu-ops item-bank find --type 25,26 --journals '${small.journals}' --fill`);
    const large = await setup();
    const both = await large.find('--type', '25,26', '--fill', '--fill-limit', '100');
    expect(large.lms.lists()).toEqual(['25p1', '26p1']);
    expect(both.data.fill.fetchedItems).toBe(80);
    const wide = await setup();
    const most = await wide.find('--type', '24,25,26', '--count', '50', '--difficulty', '1', '--fill', '--fill-limit', '100');
    expect(most.data.fill.fetchedItems).toBeLessThanOrEqual(100);
    expect(most.data.fill.left.items).toBe(200 - most.data.fill.fetchedItems);
  });

  test('a page is asked for only while 50 items of the limit are left, so a list longer than its type says never passes it', async () => {
    // Listed are 40, 12 and 40 items; 50, 22 and 50 come. After the first page 12 are left, which the type of 12 would seem to fit.
    const tight = await setup({ listExtra: 10 });
    const res = await tight.find('--type', '25,23,26', '--fill', '--fill-limit', '62');
    expect(tight.lms.lists()).toEqual(['25p1']);
    expect(res.data.fill).toMatchObject({ limit: 62, fetchedItems: 50, left: { items: 52, pages: [{ type: '23' }, { type: '26' }] } });
    const wide = await setup({ listExtra: 10 });
    expect((await wide.find('--type', '23,25,26', '--fill', '--fill-limit', '100')).data.fill.fetchedItems).toBe(72);
    expect(wide.lms.lists()).toEqual(['23p1', '25p1']);
    // The plan follows the same rule.
    const plan = (await (await setup()).find('--type', '25,23,26', '--fill', '--fill-limit', '62', '--cache-only')).data.fill;
    expect(plan.planned).toMatchObject([{ type: '25' }]);
  });

  test('a further page of a cached type is fetched only while fewer items fit than asked', async () => {
    const { find, lms } = await setup({ pages: [['24', 1]] });
    const enough = await find('--type', '24', '--count', '12', '--fill');
    expect(lms.requests).toHaveLength(0);
    expect(enough.data.fill.fetched).toEqual([]);
    expect(enough.data.missing.types).toMatchObject([{ type: '24', items: 120, cached: 50 }]);
    await find('--type', '24', '--count', '30', '--difficulty', '1', '--fill');
    expect(lms.lists()).toEqual(['24p2']);
  });

  test('the text is read for the shown items only, once; a model that fails costs no item', async () => {
    const vision = fakeVision();
    const { find, lms } = await setup({ pages: [['23', 1]], vision });
    const res = await find('--type', '23', '--count', '5', '--fill');
    expect(vision.read.sort()).toEqual(['23001', '23002', '23003', '23004', '23005']);
    expect(res.data.fill.text).toEqual({ read: 5, failures: [] });
    expect(res.data.items.every((i: { text: boolean }) => i.text)).toBe(true);
    expect(res.data.missing).toMatchObject({ nothing: true, command: null });
    expect(JSON.stringify(res)).not.toContain(ANSWER);
    await find('--type', '23', '--count', '5', '--fill');
    expect(vision.read).toHaveLength(5);
    expect(lms.requests).toHaveLength(0);

    const broken = await setup({ pages: [['23', 1]], vision: fakeVision('vision_auth_refused') });
    const kept = await broken.find('--type', '23', '--count', '5', '--fill');
    expect(kept.data.items).toHaveLength(5);
    expect(kept.data.fill.text).toMatchObject({ read: 0, notRead: 'vision_auth_refused' });
  });

  test('--fill --cache-only names what it would fetch and fetches nothing', async () => {
    const vision = fakeVision();
    const { find, lms } = await setup({ pages: [['23', 1]], vision });
    const res = await find('--type', '23,25', '--count', '2', '--fill', '--cache-only');
    expect(res.data.fill).toEqual({
      limit: 50, planned: [{ type: '25', name: 'Pattern Gamma', page: 1, items: 40 }], plannedText: [{ form: 'obj', keys: ['23001', '23002'] }],
    });
    expect(lms.requests).toHaveLength(0);
    expect(vision.read).toHaveLength(0);
  });

  test('item-bank text reads at most 100 cards anew in one call and names the rest', async () => {
    const vision = fakeVision();
    const { ok, raw } = await setup({ vision });
    const many = Array.from({ length: MAX_ITEM_TEXT_FILL + 3 }, (_, i) => String(500001 + i));
    const first = await ok(['text', ...many]);
    expect(vision.read).toHaveLength(MAX_ITEM_TEXT_FILL);
    expect(first.data.missingKeys).toEqual(many.slice(MAX_ITEM_TEXT_FILL));
    const second = await ok(['text', ...many]);
    expect(second.data.missingKeys).toBeUndefined();
    expect(second.data.items).toHaveLength(many.length);
    const again = await raw(['item-bank', 'text', ...many, '--fresh']);
    expect(JSON.parse(again.stdout).reasonCode).toBe('fresh_keys_too_many');
    expect(vision.read).toHaveLength(many.length);
  });
});

// spec: specs/edu-ops/cli-and-cache.md#R4e
describe('edu_ops_r4e_item_find_as_root', () => {
  type Launch = { args: string[]; lock: string; env: Record<string, string> };
  const uid = process.getuid?.() ?? 0;

  /** The root front with a worker that answers from a script; every launch is kept with its lock and environment. */
  function front(answers: (args: string[]) => unknown) {
    const dir = temp('edu-ops-find-entry-');
    const entry = join(dir, 'edu-ops.mjs');
    writeFileSync(entry, '// synthetic worker\n');
    chmodSync(entry, 0o644);
    const launches: Launch[] = [];
    let grants = 0;
    const call = (argv: string[]) => delegateToIsolatedWorker(argv, { DC_ACADEMY_HTTP_USERNAME: 'synthetic-teacher', DC_ACADEMY_HTTP_PASSWORD: ['syn', 'pw'].join('-') }, {
      entryPath: entry, entryOwnerUid: uid, trustedRoot: dirname(entry), callerCwd: dir,
      visionGrant: () => { grants++; return { token: 'invented-token', project: 'invented-project' }; },
      spawner: (_c, args, opts) => {
        const own = args.slice(args.indexOf('item-bank'));
        launches.push({ args: own, lock: args.find((a) => a.endsWith('.lock'))!, env: opts.env });
        return { status: 0, stdout: JSON.stringify(answers(own)), stderr: '', error: undefined };
      },
    });
    return { dir, launches, call, grants: () => grants };
  }
  const found = (text: boolean, fill?: unknown) => ({
    ok: true, command: 'item-bank find', cache: { tier: 'tier0_immutable', hit: true, source: 'local_cache', lmsCalls: 0, latencyMs: 1 },
    data: { items: [{ key: '23001', form: 'obj', text }], counts: [], missing: { types: [], command: null }, ...(fill ? { fill } : {}) },
  });
  const planned = [{ type: '25', name: 'Pattern Gamma', page: 1, items: 40 }];

  test('a search runs without any credential, under its own lock, with the defect codes of the journals', () => {
    const f = front(() => found(false));
    journal(join(f.dir, 'days'), issueLine('23001', 'wrong_explanation', 'exclude'));
    const res = f.call(['item-bank', 'find', '--type', '23', '--words', '--fill', '--journals', 'days']);
    expect(res.exitCode).toBe(EXIT_OK);
    expect(f.launches).toHaveLength(1);
    const { args, lock, env } = f.launches[0]!;
    // `--fill` is here the value of --words, so nothing is filled.
    expect(args).toEqual(['item-bank', 'find', '--type', '23', '--words', '--fill', '--journals', join(f.dir, 'days'), '--cache-only']);
    expect(lock).toBe(ITEM_FIND_LOCK_PATH);
    expect(Object.keys(env).filter((k) => /PASSWORD|USERNAME|TOKEN/.test(k))).toEqual([]);
    expect(JSON.parse(env[ITEM_ISSUES_ENV]!)).toEqual({ complete: true, issues: [{ key: '23001', code: 'wrong_explanation', impact: 'exclude' }] });
    f.call(['item-bank', 'find', '--type', '23', '--journals', 'absent']);
    expect(JSON.parse(f.launches[1]!.env[ITEM_ISSUES_ENV]!)).toEqual({ complete: false, issues: [] });
  });

  test('--fill gives the LMS pair to the list step only and the model token to the text step only', () => {
    let texts = false;
    const f = front((args) => {
      if (args[1] === 'text') {
        if (args.includes('--cache-only')) return { ok: true, data: { items: [], missingKeys: ['23001'] } };
        texts = true;
        return { ok: true, data: { items: [], transcribed: 1 } };
      }
      if (!args.includes('--fill')) return found(texts);
      if (args.includes('--cache-only')) return found(false, { limit: 50, planned });
      const live = found(false, { limit: 50, fetchedItems: 40, fetched: planned, left: { items: 0, pages: [] }, text: { read: 0, failures: [], notRead: 'no_model_credential' } });
      return { ...live, cache: { ...live.cache, hit: false, source: 'hybrid_incremental', lmsCalls: 5 } };
    });
    const res = JSON.parse(f.call(['item-bank', 'find', '--type', '23,25', '--fill']).stdout);
    const secrets = f.launches.map((l) => [l.lock, Boolean(l.env.DC_ACADEMY_HTTP_PASSWORD), Boolean(l.env.EDU_OPS_VERTEX_TOKEN)]);
    expect(secrets).toEqual([
      [ITEM_FIND_LOCK_PATH, false, false],
      [CANONICAL_LOCK_PATH, true, false],
      [ITEM_TEXT_LOCK_PATH, false, false],
      [ITEM_TEXT_LOCK_PATH, false, true],
      [ITEM_FIND_LOCK_PATH, false, false],
    ]);
    expect(res.data.fill).toMatchObject({ fetchedItems: 40, text: { read: 1, failures: [] } });
    expect(res.data.items[0].text).toBe(true);
    expect(res.cache).toMatchObject({ hit: false, lmsCalls: 5 });
  });

  test('--fill with nothing missing asks for no credential; a missing model grant keeps the found items', () => {
    const warm = front(() => found(true, { limit: 50, planned: [] }));
    warm.call(['item-bank', 'find', '--type', '23', '--fill']);
    expect(warm.launches).toHaveLength(1);
    expect(warm.grants()).toBe(0);
    const f = front((args) => (args[1] === 'text' ? { ok: false, reasonCode: 'vision_unavailable' } : found(false, { limit: 50, planned: [] })));
    const res = JSON.parse(f.call(['item-bank', 'find', '--type', '23', '--fill']).stdout);
    expect(res.data.items).toHaveLength(1);
    expect(res.data.fill.text.notRead).toBe('vision_unavailable');
    expect(f.launches.some((l) => l.env.DC_ACADEMY_HTTP_PASSWORD)).toBe(false);
  });
});

describe('edu_ops_item_cache_r11_find_tag_explanation_and_words_in_flags', () => {
  test('edu_ops_item_cache_r11_find_tag_explanation_and_words_in_flags', async () => {
    const { find, raw, cache, ok } = await setup({ pages: [['23', 1]] });
    cache((c) => {
      c.putEnvelope({
        cacheKey: 'item_bank:text:v4:23001:obj', tier: 'tier0_immutable', entityKind: 'item_bank_text', scopeKey: '23001:obj',
        payload: { lectureKey: '23001', type: 'obj', stem: '1/2 + 1/3', choices: [], figure: '수직선 도형', answer: ANSWER, explanation: '통분\n3/6 + 2/6 = 5/6', model: 'fake', cardSha256: 'a'.repeat(64), extractedAt: '2026-12-20T00:00:00Z' },
      });
      c.putEnvelope({
        cacheKey: 'item_bank:text:v4:23002:obj', tier: 'tier0_immutable', entityKind: 'item_bank_text', scopeKey: '23002:obj',
        payload: { lectureKey: '23002', type: 'obj', stem: '(-3) + 5', choices: [], figure: null, answer: ANSWER, explanation: '', model: 'fake', cardSha256: 'b'.repeat(64), extractedAt: '2026-12-20T00:00:00Z' },
      });
    });
    await ok(['tag', 'recompute-rules']);

    // --words-in stem (default) misses explanation-only words; --words-in all finds them, never searches answer!
    expect(keys(await find('--type', '23', '--words', '통분'))).not.toContain('23001');
    expect(keys(await find('--type', '23', '--words', '통분', '--words-in', 'all'))).toContain('23001');
    expect(keys(await find('--type', '23', '--words', '수직선', '--words-in', 'all'))).toContain('23001');
    expect(keys(await find('--type', '23', '--words', ANSWER, '--words-in', 'all'))).not.toContain('23001');

    // --tag & --explanation filters work offline with 0 HTTP requests.
    const stepRes = await find('--type', '23', '--tag', 'syntax_flags=no_parentheses', '--explanation', 'steps');
    expect(keys(stepRes)).toEqual(['23001']);
    expect(keys(await find('--type', '23', '--explanation', 'blank'))).toEqual(['23002']);

    // missing.command preserves --words-in, --tag, --not-tag, and --explanation verbatim.
    cache((c) => {
      c.putEnvelope({
        cacheKey: 'item_bank:types:3_10_999_0', tier: 'tier0_immutable', entityKind: 'item_bank_entry', scopeKey: '3_10_999_0',
        payload: { scope: { cl1: 3, cl2: 10, cl3: 999, cl4: 0 }, types: [{ nativeId: 24, labelExact: 'Uncached Type', sourceQuestionCountRaw: 5 }] },
      });
    });
    const cmdRes = await find('--type', '24', '--words', '수직선', '--words-in', 'all', '--tag', 'has_diagram=no', '--not-tag', 'syntax_flags=sign_parens', '--explanation', 'steps');
    const cmdStr = String((cmdRes.data.missing as { command: string | null }).command ?? '');
    expect(cmdStr).toContain('--words-in all');
    expect(cmdStr).toContain('--tag has_diagram=no');
    expect(cmdStr).toContain('--not-tag syntax_flags=sign_parens');
    expect(cmdStr).toContain('--explanation steps');

    // Invalid tag/explanation/words-in refuse invalid_input (exit 2).
    for (const args of [
      ['item-bank', 'find', '--type', '23', '--tag', 'bad=val'],
      ['item-bank', 'find', '--type', '23', '--explanation', 'maybe'],
      ['item-bank', 'find', '--type', '23', '--words-in', 'answer'],
    ]) {
      const r = await raw(args);
      expect(r.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(r.stdout).reasonCode).toBe('invalid_input');
    }
  });
});

describe('edu_ops_item_cache_r12_find_separates_unknown_stale_and_unconfirmed', () => {
  test('edu_ops_item_cache_r12_find_separates_unknown_stale_and_unconfirmed', async () => {
    const { find, cache, ok } = await setup({ pages: [['23', 1]] });
    cache((c) => {
      // 23001: fresh v4 text, will have rule tags (has_diagram=no)
      c.putEnvelope({
        cacheKey: 'item_bank:text:v4:23001:obj', tier: 'tier0_immutable', entityKind: 'item_bank_text', scopeKey: '23001:obj',
        payload: { lectureKey: '23001', type: 'obj', stem: '1 + 2', choices: [], figure: null, answer: ANSWER, explanation: '3', model: 'fake', cardSha256: 'c'.repeat(64), extractedAt: '2026-12-20T00:00:00Z' },
      });
      // 23002: stale tag (card_sha256 differs from active item_card / v4 text hash)
      c.putEnvelope({
        cacheKey: 'item_bank:text:v4:23002:obj', tier: 'tier0_immutable', entityKind: 'item_bank_text', scopeKey: '23002:obj',
        payload: { lectureKey: '23002', type: 'obj', stem: '4 + 5', choices: [], figure: null, answer: ANSWER, explanation: '9', model: 'fake', cardSha256: 'd'.repeat(64), extractedAt: '2026-12-20T00:00:00Z' },
      });
    });
    await ok(['tag', 'recompute-rules']);
    // Override 23002's active v4 text hash so existing tag row becomes stale!
    cache((c) => {
      c.putEnvelope({
        cacheKey: 'item_bank:text:v4:23002:obj', tier: 'tier0_immutable', entityKind: 'item_bank_text', scopeKey: '23002:obj',
        payload: { lectureKey: '23002', type: 'obj', stem: '4 + 5', choices: [], figure: null, answer: ANSWER, explanation: '9', model: 'fake', cardSha256: 'e'.repeat(64), extractedAt: '2026-12-20T00:00:00Z' },
      });
      // 23003: has ONLY unconfirmed tag for law_tags=commutative
      c.putEnvelope({
        cacheKey: 'item_bank:text:v4:23003:obj', tier: 'tier0_immutable', entityKind: 'item_bank_text', scopeKey: '23003:obj',
        payload: { lectureKey: '23003', type: 'obj', stem: '교환법칙', choices: [], figure: null, answer: ANSWER, explanation: '', model: 'fake', cardSha256: 'f'.repeat(64), extractedAt: '2026-12-20T00:00:00Z' },
      });
    });
    await ok(['tag', 'recompute-rules', '--keys', '23003']);

    // --not-tag has_diagram=yes MUST match 23001 & 23003 ONLY; stale 23002 and missing 23004..23012 go to unknownTag!
    const notDiag = await find('--type', '23', '--not-tag', 'has_diagram=yes', '--count', '20');
    expect(keys(notDiag)).toEqual(['23001', '23003']);
    const unknownKeys = (notDiag.data.unknownTag as { key: string; status: string }[]).map((u) => u.key);
    expect(unknownKeys).toContain('23002');
    expect(unknownKeys).toContain('23004');
    expect((notDiag.data.unknownTag as { status: string }[]).every((u) => u.status === 'not known')).toBe(true);

    // --tag law_tags=commutative: 23003 only has unconfirmed -> MUST go to unknownTag, NOT items!
    const law = await find('--type', '23', '--tag', 'law_tags=commutative');
    expect(keys(law)).toEqual([]);
    expect((law.data.unknownTag as { key: string }[]).map((u) => u.key)).toContain('23003');

    // Multi-valued partial tags: holding (principle, law, agent_read) does NOT decide principle=procedure!
    cache((c) => {
      c.insertItemTagIfAbsent({
        lecture_key: '23001', variant: 'obj', card_sha256: 'c'.repeat(64),
        tag: 'principle', value: 'law', status: 'agent_read',
        method: 'review', method_version: 'v1', evidence: 'synthetic law', verified_at: '2026-12-20T00:00:00Z',
      });
      c.insertItemTagIfAbsent({
        lecture_key: '23002', variant: 'obj', card_sha256: 'e'.repeat(64),
        tag: 'explanation_quality', value: 'blank', status: 'rejected',
        method: 'review', method_version: 'v1', evidence: 'not blank', verified_at: '2026-12-20T00:00:00Z',
      });
    });
    const procTag = await find('--type', '23', '--tag', 'principle=procedure');
    expect(keys(procTag)).toEqual([]);
    expect((procTag.data.unknownTag as { key: string }[]).map((u) => u.key)).toContain('23001');
    const procNotTag = await find('--type', '23', '--not-tag', 'principle=procedure');
    expect(keys(procNotTag)).toEqual([]);
    expect((procNotTag.data.unknownTag as { key: string }[]).map((u) => u.key)).toContain('23001');

    // Rejected explanation_quality=blank with NO other confirmed value -> unknownTag on --explanation nonblank (not excluded!).
    const rejExp = await find('--type', '23', '--explanation', 'nonblank');
    expect(keys(rejExp)).not.toContain('23002');
    expect((rejExp.data.unknownTag as { key: string }[]).map((u) => u.key)).toContain('23002');
  });
});

describe('edu_ops_item_cache_r13_find_query_time_exclusion_and_no_answer_or_url', () => {
  test('edu_ops_item_cache_r13_find_query_time_exclusion_and_no_answer_or_url', async () => {
    const { find, cache, ok, journals } = await setup({ pages: [['23', 1]] });
    cache((c) => {
      c.putEnvelope({
        cacheKey: 'item_bank:text:v4:23001:obj', tier: 'tier0_immutable', entityKind: 'item_bank_text', scopeKey: '23001:obj',
        payload: { lectureKey: '23001', type: 'obj', stem: '1 + 2', choices: [], figure: null, answer: ANSWER, explanation: '풀이1\n풀이2', model: 'fake', cardSha256: '1'.repeat(64), extractedAt: '2026-12-20T00:00:00Z' },
      });
      c.putEnvelope({
        cacheKey: 'item_bank:text:v4:23002:obj', tier: 'tier0_immutable', entityKind: 'item_bank_text', scopeKey: '23002:obj',
        payload: { lectureKey: '23002', type: 'obj', stem: '3 + 4', choices: [], figure: null, answer: ANSWER, explanation: '풀이1\n풀이2', model: 'fake', cardSha256: '2'.repeat(64), extractedAt: '2026-12-20T00:00:00Z' },
      });
    });
    await ok(['tag', 'recompute-rules']);
    // Journal marks 23002 as blank_explanation caveat (NOT exclude); query-time filter excludes it on --explanation steps!
    const jText = issueLine('23002', 'blank_explanation', 'caveat');
    journal(journals, jText);
    const jPath = join(journals, '20261019', 'selection-clinic-a.jsonl');
    const before = (await import('node:fs')).readFileSync(jPath, 'utf8');

    const res = await find('--type', '23', '--explanation', 'steps');
    expect(keys(res)).toEqual(['23001']);
    expect(JSON.stringify(res)).not.toContain(ANSWER);
    expect(JSON.stringify(res)).not.toContain('card_url');
    expect(JSON.stringify(res)).not.toContain('cardUrl');
    expect(JSON.stringify(res)).not.toContain('storage.studyq.net');
    // Journal file must not be mutated.
    expect((await import('node:fs')).readFileSync(jPath, 'utf8')).toBe(before);
  });
});
