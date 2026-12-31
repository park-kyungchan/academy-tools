import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AcademyCredential,
  AcademyPrincipal,
  SourceTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { INVENTED_PAGE_PINS, selectedInputProgram, usageTabProgram } from '../../../../../apps/academy/dc-gang-a/tests/lms/inventedPagePrograms.ts';
import { requestEffect } from '../../../../../apps/academy/dc-gang-a/src/lms/readModeGuard.ts';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import { computeItemCardPreviews, computeItemCardUrl, setItemsOfPage } from '../src/item-bank.ts';
import { EXIT_OK, EXIT_REFUSED } from '../src/types.ts';

// All identities and payloads below are invented.
const PRINCIPAL: AcademyPrincipal = { teacherLabel: 'Synthetic Teacher', teacherKey: '99001', collegeKey: '88001' };
const credential = (): AcademyCredential => ({ username: 'synthetic-teacher', password: ['syn', 'pw'].join('-') });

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

const loader=`var loadPaperOptions = function() {
 var param={p_process:"getTestOption",stage_id:"",ass_type:""};
 $.ajax({type:"GET",url:"/servlet/controller.common.TestpageSelectExServlet",data:param,success:function(data){invented.show(data);},error:function(){}});
};`;
const tab='<script>var inputPath="'+'/common/testpage/testpage_lecture_input_hwp.jsp'+'";'+loader+'globalThis.nativePaperScriptExecuted=true;fetch("https://fictional.invalid/never");</script>';

const selectedInput='<script>'+selectedInputProgram+'</script>';

interface Req { method: string; path: string; process: string | null; pageSize: string | null; effect: 'read' | 'write' }

function fakeLms() {
  const requests: Req[] = [];
  const cookie = ['JSESSIONID', 'syn-session-cookie'].join('=') + '; Path=/';
  const html = (b: string, extra: Record<string, string> = {}) =>
    new Response(b, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...extra } });
  const transport: SourceTransport = async (url, init) => {
    const u = new URL(url);
    requests.push({
      method: (init.method ?? 'GET').toUpperCase(),
      path: u.pathname,
      process: u.searchParams.get('p_process'),
      pageSize: u.searchParams.get('rows') ?? u.searchParams.get('pageSize'),
      effect: requestEffect(init.method, u, init.body),
    });
    if (u.pathname === '/c_login.jsp' || u.pathname === '/') return html(LOGIN_HTML, { 'Set-Cookie': cookie });
    if (u.pathname === '/servlet/controller.login.LoginServlet') return html(PRINCIPAL_HTML, { 'Set-Cookie': cookie });
    if (u.pathname === '/common/main.jsp' || u.pathname.includes('MainFrame')) return html(PRINCIPAL_HTML);
    if (u.pathname === '/common/etest_pool.jsp') return html(tab.replace('</script>', usageTabProgram + '</script>').replace('<script>', '<form name="regist_form"><input name="keyword_title"></form><script>'));
    if (u.pathname === '/common/testpage/testpage_lecture_input_hwp.jsp') return html(selectedInput);
    if (u.pathname === '/common/testpage/testpage_select_hwp.jsp') return html(SELECTOR_HTML);
    if (u.pathname === '/servlet/controller.coursemanage.CourseManageServlet') return html(PRINCIPAL_HTML);
    const proc = u.searchParams.get('p_process');
    if (u.pathname === '/servlet/controller.common.TestPageShowServlet' && proc === 'CategoryList') {
      return Response.json([
        { key: '101', title: 'Synthetic Unit 1', cl1: 3, cl2: 10, cl3: 0, cl4: 0, isFolder: true, isLazy: true },
        { key: '102', title: 'Synthetic Unit 2', cl1: 3, cl2: 11, cl3: 0, cl4: 0, isFolder: true, isLazy: true },
      ]);
    }
    if (u.pathname === '/servlet/controller.common.TestPageShowExServlet') {
      if (proc === 'GetTypeTotal') {
        return html(
          '<html><body>##START_DATA##' +
            JSON.stringify({ result: 'OK', pat_list: [{ pat_no: 23, pat_name: 'Pattern Alpha', cnt: 12 }] }) +
            '##END_DATA##</body></html>',
        );
      }
      if (proc === 'GetExamList') {
        return Response.json({
          page: 1, total: 1, records: 1,
          rows: [{
            lecture_key: 1234567, outer_lecture_key: 'OUT-1', pat_no: 23, pat_name: 'Pattern Alpha',
            unit_name: 'Synthetic Unit 1', difficulty: '3', answer: '4', use_cnt: 5,
            obj_option: 'Y', sbj_option: 'N', des_option: 'D',
          }],
        });
      }
      if (proc === 'GetLectureListLog') return new Response('<response><result>result_fail</result><lectureList></lectureList></response>');
      if (proc === 'GetLectureList') {
        return Response.json({
          result: 'OK',
          rows: [{
            id: 1234567, lecture_key: 1234567, outer_lecture_key: 9234567, answer: '4',
            unit_name: 'Synthetic Unit 1', pat_name: 'Pattern Alpha', difficulty: 3, play_seconds: 120,
            obj_option: 'Y', des_option: 'D',
          }],
        });
      }
    }
    return new Response('not found', { status: 404 });
  };
  return { transport, requests };
}

const dirs: string[] = [];
const tempStore = () => {
  const d = mkdtempSync(join(tmpdir(), 'edu-ops-ib-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

// spec: specs/edu-ops/item-cache-and-routing.md#R23
describe('edu_ops_item_cache_r23_list_names_split_sets', () => {
  test('a set cut by the limit is named, live and from the cache', async () => {
    const storeDir = tempStore();
    const lms = fakeLms();
    const row = (lecture_key: number, examtext_key: number) => ({
      lecture_key, outer_lecture_key: `OUT-${lecture_key}`, pat_no: 23, pat_name: 'Pattern Alpha', unit_name: 'Synthetic Unit 1',
      difficulty: '3', answer: '4', use_cnt: 5, obj_option: 'Y', sbj_option: 'N', des_option: 'D', examtext_key,
    });
    const rows = [row(900001, 5501), row(900003, 0), row(900002, 5501)];
    const transport: SourceTransport = async (url, init) =>
      new URL(url).searchParams.get('p_process') === 'GetExamList'
        ? Response.json({ page: 1, total: 1, records: rows.length, rows })
        : lms.transport(url, init);
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential, transport };
    const list = async (...args: string[]) => {
      const res = await runCli(['item-bank', 'list', '--cl1', '3', '--cl2', '10', ...args, '--store-dir', storeDir], o);
      expect(res.exitCode).toBe(EXIT_OK);
      return JSON.parse(res.stdout).data;
    };
    const type = ['--cl3', '101', '--pat-no', '23'];
    const cut = {
      scope: 'page', sets: [{ examtextKey: '5501', lectureKeys: ['900001', '900002'], notShown: ['900002'] }],
      splitSetItems: 1, passageUnknown: [],
    };

    expect((await list(...type, '--limit', '2')).setItems).toEqual(cut);
    const requestsAfterFill = lms.requests.length;
    expect((await list(...type, '--limit', '2')).setItems).toEqual(cut);
    // Whole on this page is not whole: the set can go on on another page or under another type.
    expect((await list(...type)).setItems).toEqual({
      scope: 'page', sets: [{ examtextKey: '5501', lectureKeys: ['900001', '900002'], notShown: [] }],
      splitSetItems: null, passageUnknown: [],
    });

    // The local slice keeps no passage key: unknown, never whole.
    const local = (await list()).setItems;
    expect(local.passageUnknown).toHaveLength(3);
    expect(local.splitSetItems).toBeNull();

    // A table names the same below its rows: live, from the cache and from the local slice.
    const table = async (dir: string, ...args: string[]) => {
      const res = await runCli(['item-bank', 'list', '--cl1', '3', '--cl2', '10', ...args, '--format', 'table', '--store-dir', dir], { ...o, storeDir: dir });
      expect(res.exitCode).toBe(EXIT_OK);
      const [rowsPart, notes] = res.stdout.split('\nsetItems:\n');
      expect(rowsPart).toContain('| 900001 |');
      return notes;
    };
    const cutNotes = Object.entries(cut).map(([field, value]) => `- ${field}: ${JSON.stringify(value)}\n`).join('');
    expect(await table(storeDir, ...type, '--limit', '2')).toContain(cutNotes);
    const localNotes = await table(storeDir);
    expect(localNotes).toContain('- splitSetItems: null\n');
    expect(localNotes).toContain(`- passageUnknown: ${JSON.stringify(local.passageUnknown)}\n`);
    expect(lms.requests).toHaveLength(requestsAfterFill);
    expect(await table(tempStore(), ...type, '--limit', '2')).toContain(cutNotes);
    expect(lms.requests.length).toBeGreaterThan(requestsAfterFill);
  });

  test('a missing key is unknown, 0 is no set, an unshown set is left out', () => {
    const item = (lectureKey: string, sourceFields?: Record<string, unknown>) => ({ lectureKey, sourceFields });
    const a = item('900001', { examtext_key: '5501' });
    const b = item('900002', { examtext_key: 5501 });
    const plain = item('900003', { examtext_key: '0' });
    expect(setItemsOfPage([], [])).toEqual({ scope: 'page', sets: [], splitSetItems: 0, passageUnknown: [] });
    expect(setItemsOfPage([plain], [a, b, plain])).toEqual({ scope: 'page', sets: [], splitSetItems: 0, passageUnknown: [] });
    // One set cut and one whole on the page: the cut is named, the count stays unknown.
    const c = item('900005', { examtext_key: 5502 });
    const mixed = setItemsOfPage([a, c], [a, b, c, plain]);
    expect(mixed.sets.map((s) => s.notShown)).toEqual([['900002'], []]);
    expect(mixed.splitSetItems).toBeNull();
    for (const old of [item('900004'), item('900004', {}), item('900004', { examtext_key: null }), item('900004', { examtext_key: '' })]) {
      const got = setItemsOfPage([a], [a, b, old]);
      expect(got.passageUnknown).toEqual(['900004']);
      expect(got.splitSetItems).toBeNull();
      expect(got.sets).toEqual([{ examtextKey: '5501', lectureKeys: ['900001', '900002'], notShown: ['900002'] }]);
    }
  });
});

// spec: specs/edu-ops/cli-and-cache.md#R4
describe('edu_ops_r4_item_bank_reads_and_card_urls', () => {
  test('successful reads and card URLs', async () => {
    const storeDir = tempStore();
    const { transport, requests } = fakeLms();
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential, transport, expectedPagePins: INVENTED_PAGE_PINS };
    const run = (args: string[]) => runCli(['item-bank', ...args, '--store-dir', storeDir], o);

    // Deterministic card URL formula.
    expect(computeItemCardUrl('1234567', 'obj')).toBe(
      'https://storage.studyq.net/data/contents/exam/d6-001/d4-23/d2-45/ek-1234567/1234567-examcard-obj.png',
    );
    expect(computeItemCardUrl('1234567', 'des')).toMatch(
      /^https:\/\/storage\.studyq\.net\/data\/contents\/exam\/.+-examcard-des\.png$/,
    );
    expect(
      computeItemCardPreviews('12345678', { obj_option: 'Y', sbj_option: 'N', des_option: 'D' }).map((p) => p.url),
    ).toEqual([
      'https://storage.studyq.net/data/contents/exam/d6-012/d4-34/d2-56/ek-12345678/12345678-examcard-obj.png',
      'https://storage.studyq.net/data/contents/exam/d6-012/d4-34/d2-56/ek-12345678/12345678-examcard-des.png',
    ]);

    const cat = await run(['categories', '--cl1', '3']);
    expect(cat.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(cat.stdout).data.categories).toHaveLength(2);

    const totals = await run(['totals', '--cl1', '3', '--cl2', '10', '--cl3', '101']);
    expect(totals.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(totals.stdout).data.types).toHaveLength(1);

    const list = await run(['list', '--cl1', '3', '--cl2', '10', '--cl3', '101', '--pat-no', '23']);
    expect(list.exitCode).toBe(EXIT_OK);
    const items = JSON.parse(list.stdout).data.items;
    expect(items).toHaveLength(1);
    expect(items[0].cardUrl).toBe(
      'https://storage.studyq.net/data/contents/exam/d6-001/d4-23/d2-45/ek-1234567/1234567-examcard-obj.png',
    );

    const lectures = await run(['lectures', '1234567']);
    expect(lectures.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(lectures.stdout).data.items[0].cardUrl).toBe(items[0].cardUrl);

    const usage = await run(['usage', '--date', '2026-10-19', '--memo', 'x', '1234567']);
    expect(usage.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(usage.stdout).data.histories).toHaveLength(1);

    expect(Object.fromEntries(['CategoryList', 'GetTypeTotal', 'GetExamList', 'GetLectureList', 'GetLectureListLog'].map(
      (process) => [process, requests.filter((r) => r.process === process).length],
    ))).toEqual({ CategoryList: 1, GetTypeTotal: 2, GetExamList: 1, GetLectureList: 1, GetLectureListLog: 1 });
    expect(requests.find((r) => r.process === 'GetExamList')?.pageSize).toBe('50');
    expect(requests.filter((r) => r.effect === 'write')).toHaveLength(0);
  });

  test('refusals send zero requests', async () => {
    const storeDir = tempStore();
    const { transport, requests } = fakeLms();
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential, transport, expectedPagePins: INVENTED_PAGE_PINS };
    const run = (args: string[]) => runCli(['item-bank', ...args, '--store-dir', storeDir], o);

    const cases: Array<[string[], string]> = [
      [['list', '--cl1', '3', '--cl2', '10', '--limit', '51'], 'limit_invalid'],
      [['lectures', 'abc'], 'lecture_key_invalid'],
      [['lectures', '1234567', '--cache-only'], 'cache_miss'],
      [['usage', '--date', '2026-10-19', '--memo', 'x', '1234567', '--cache-only'], 'cache_miss'],
      [['usage', '--date', 'not-a-date', '--memo', 'x', '1234567'], 'invalid_date'],
      [['usage', '--date', '2026-10-19', '--memo', ' ', '1234567'], 'memo_required'],
      [['usage', '--date', '2026-10-19', '--memo', 'x', 'abc'], 'lecture_key_invalid'],
    ];
    for (const [args, code] of cases) {
      const res = await run(args);
      expect(res.exitCode).toBe(EXIT_REFUSED);
      expect(res.stdout + res.stderr).toContain(code);
    }
    expect(requests).toHaveLength(0);
  });
});
