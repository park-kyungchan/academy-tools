import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AcademyCredential,
  AcademyPrincipal,
  SourceTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { requestEffect } from '../../../../../apps/academy/dc-gang-a/src/lms/readModeGuard.ts';
import { testPoolListPath } from '../../../../../apps/academy/dc-gang-a/src/lms/testPoolListProtocol.ts';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import { EXIT_OK, EXIT_REFUSED, EXIT_UNAVAILABLE } from '../src/types.ts';

// All identities, titles, pool numbers and payloads below are invented.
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
const POOL_PATH = '/servlet/controller.tutor.etest.TestPoolServlet';
const ANSWER = 'SYNTHETIC-ANSWER-KEY';

interface Pool { no: number; title: string; sub: string; madeOn: string; count: number }

/** The list page as the server writes it: the popup handler, the nested tooltip table and the page links. */
function listPage(rows: Pool[], page: number, totalPages: number, echo: string, head = '학년 / 시험지 제목'): string {
  const body = rows
    .map(
      (r) =>
        `<tr><td class="txt-left pl-5"><p><span class="list-sub-content">(가상) 초9</span></p><p><span class="txt-link" onclick="popup_etest_pool(${r.no},'${r.title}','${r.sub}','','')">${r.title}</span></p></td>` +
        `<td>${r.count}</td><td>Synthetic Teacher</td><td>${r.madeOn}</td><td><span onclick="javascript:onDel('${r.no}');">삭제</span></td>` +
        '<td><div class="list-tooltip"><span><table class="list-tooltip-table w-300"><tr><th>시험지 작은 제목</td><th>검색어1</th><th>검색어2</th></tr>' +
        `<tr><td>${r.sub}</td><td></td><td></td></tr></table></span></div></td></tr>`,
    )
    .join('');
  const table = rows.length
    ? `<table class="content-table thin"><thead><tr><th>${head} </th><th>문항수</th><th>제작선생님</th><th>제작일</th><th></th><th>부가정보</th></tr></thead><tbody>${body}</tbody></table>`
    : '<table class="content-table thin"><div><img src="/renwal/common/img/no_result.png"/></div></table>';
  const links = Array.from({ length: totalPages }, (_, i) =>
    i + 1 === page ? `<span class='o2-page-link o2-page-select-box'>${page}</span>` : `<a href='javascript:goPage(${i + 1});' class='o2-page-link'>${i + 1}</a>`,
  ).join('');
  return `<form id="form1" name="form1" method="post"><input name="search_word" type="text" value="${echo}"/><div class="content-list">${table}</div><div class="page-list">${rows.length ? links : ''}</div></form>`;
}

/** Newest first: three pages of ten without a word; the exam pools of two months stand on pages 1 and 3. */
const POOLS: Pool[] = Array.from({ length: 30 }, (_, i) => ({
  no: 900130 - i,
  title: i === 4 ? '2031년 12월 9학년 월말평가' : i === 24 ? '2031년 11월 9학년 월말평가' : `가상 확인지 ${String.fromCharCode(65 + (i % 26))}`,
  sub: i === 7 ? '월말평가 대비' : '가상 단원',
  madeOn: i < 12 ? `2031-12-${28 - i}` : `2031-11-${40 - i}`,
  count: 30,
}));

function fakeLms(change: { echo?: (word: string) => string; head?: string; pools?: Pool[]; pool?: unknown } = {}) {
  const requests: { method: string; word: string | null; page: string | null; effect: 'read' | 'write' }[] = [];
  const cookie = ['JSESSIONID', 'syn-session-cookie'].join('=') + '; Path=/';
  const html = (b: string, extra: Record<string, string> = {}) =>
    new Response(b, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...extra } });
  const transport: SourceTransport = async (url, init) => {
    const u = new URL(url);
    if (u.pathname === '/c_login.jsp' || u.pathname === '/') return html(LOGIN_HTML, { 'Set-Cookie': cookie });
    if (u.pathname === '/servlet/controller.login.LoginServlet') return html(PRINCIPAL_HTML, { 'Set-Cookie': cookie });
    if (u.pathname !== POOL_PATH) return html(PRINCIPAL_HTML);
    const word = u.searchParams.get('search_word');
    requests.push({ method: init.method ?? 'GET', word, page: u.searchParams.get('p_pageno'), effect: requestEffect(init.method, u, init.body) });
    if (u.searchParams.get('reqCmd') === 'getPool') {
      return Response.json(
        change.pool ?? {
          result: 'OK',
          rows: [
            { lecture_key: 7000001, outer_lecture_key: 507000001, pat_no: 41, pat_name: '가상 유형 가', unit_name: '9-1 가상 단원', difficulty: 2, sel_type: 'sbj', examtext_key: 0, answer: ANSWER },
            { lecture_key: 7000002, outer_lecture_key: 507000002, pat_no: 42, pat_name: '가상 유형 나', unit_name: '9-1 가상 단원', difficulty: 3, sel_type: 'des', examtext_key: 61, answer: ANSWER },
            { lecture_key: 7000003, outer_lecture_key: 507000003, pat_no: 41, pat_name: '가상 유형 가', unit_name: '9-2 가상 단원', difficulty: 4, sel_type: 'sbj', answer: ANSWER },
          ],
        },
      );
    }
    const page = Number(u.searchParams.get('p_pageno'));
    const hits = (change.pools ?? POOLS).filter((p) => (p.title + '\n' + p.sub).includes(word ?? ''));
    return html(listPage(hits.slice((page - 1) * 10, page * 10), page, Math.ceil(hits.length / 10), (change.echo ?? ((w) => w))(word ?? ''), change.head));
  };
  return { transport, requests };
}

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
function run(argv: string[], lms: ReturnType<typeof fakeLms>) {
  const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-pools-'));
  dirs.push(storeDir);
  const overrides: CliRuntimeOverrides = {
    transport: lms.transport, principal: PRINCIPAL, credential, storeDir, spoolDir: join(storeDir, 'spool'),
    now: () => Date.parse('2031-12-29T03:00:00Z'),
  };
  return runCli(argv, overrides).then((out) => ({ ...out, storeDir }));
}
const storedBytes = (dir: string): string =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), 'utf8'))
    .join('\n');

// spec: specs/edu-ops/cli-and-cache.md#R4b
describe('edu_ops_r4b_paper_pools_live_list_and_items', () => {
  test('Korean text is matched here over the pages and never sent; --since ends the walk', async () => {
    const lms = fakeLms();
    const out = await run(['paper', 'pools', '--query', '월말평가', '--since', '2031-12-01'], lms);
    expect(out.exitCode).toBe(EXIT_OK);
    const { data, cache } = JSON.parse(out.stdout);
    expect(data.pools.map((p: { poolNo: string }) => p.poolNo)).toEqual(['900126', '900123']);
    expect(data.pools[0]).toEqual({ poolNo: '900126', title: '2031년 12월 9학년 월말평가', subTitle: '가상 단원', grade: '(가상) 초9', author: 'Synthetic Teacher', madeOn: '2031-12-24', itemCount: 30 });
    expect(data.state).toBe('found');
    expect(data.hint).toBeNull();
    // Page 2 ends in November, so page 3 (an older exam) is not read.
    expect(data.searched).toMatchObject({ complete: true, stoppedBy: 'since_reached', serverWord: null, pagesRead: 2, totalPages: 3, poolsRead: 20 });
    expect(lms.requests).toEqual([
      { method: 'GET', word: '', page: '1', effect: 'read' },
      { method: 'GET', word: '', page: '2', effect: 'read' },
    ]);
    expect(cache).toMatchObject({ hit: false, source: 'lms_live' });
  });

  test('a digit run of the query goes to the server, and every word is still matched here', async () => {
    const lms = fakeLms();
    const { data } = JSON.parse((await run(['paper', 'pools', '--query', '월말평가 2031년 11월'], lms)).stdout);
    expect(data.pools.map((p: { poolNo: string }) => p.poolNo)).toEqual(['900106']);
    expect(data.searched).toMatchObject({ complete: true, stoppedBy: 'end_of_list', serverWord: '2031', pagesRead: 1 });
    expect(lms.requests.map((r) => r.word)).toEqual(['2031']);
    expect(() => testPoolListPath({ page: 1, searchWord: '월말평가' })).toThrow('pool_search_word_not_ascii');
  });

  test('a list that is not newest first is read past --since', async () => {
    const pools = [...POOLS.slice(12, 22), ...POOLS.slice(0, 12)];
    const { data } = JSON.parse((await run(['paper', 'pools', '--query', '월말평가', '--since', '2031-12-01'], fakeLms({ pools: [POOLS[29]!, ...pools] }))).stdout);
    // The first page is older than --since but out of order, so the walk goes on and finds both.
    expect(data.matchCount).toBe(2);
    expect(data.searched.stoppedBy).toBe('end_of_list');
  });

  test('the page bound is named, with and without a match, in JSON and in a table', async () => {
    const found = JSON.parse((await run(['paper', 'pools', '--query', '월말평가', '--max-pages', '1'], fakeLms())).stdout).data;
    expect(found.state).toBe('found_list_cut');
    expect(found.searched).toMatchObject({ complete: false, stoppedBy: 'page_bound', pagesRead: 1, totalPages: 3 });
    expect(found.hint).toContain('may be missing');
    const args = ['paper', 'pools', '--query', '없는말', '--max-pages', '2'];
    const empty = JSON.parse((await run(args, fakeLms())).stdout).data;
    expect(empty).toMatchObject({ state: 'unknown_list_cut', matchCount: 0, pools: [] });
    expect(empty.hint).toContain('no evidence that there is none');
    const table = (await run([...args, '--format', 'table'], fakeLms())).stdout;
    expect(table).toContain('page_bound');
    expect(table).toContain('no evidence that there is none');
  });

  test('an empty answer is given only for a search that could have found the pool', async () => {
    const none = JSON.parse((await run(['paper', 'pools', '--query', '2099 월말평가'], fakeLms())).stdout).data;
    expect(none).toMatchObject({ state: 'none_in_range', matchCount: 0 });
    expect(none.hint).toContain('A pool under other words is not excluded');
    // The server read the word as other characters: its empty list is refused, not passed on.
    const mangled = await run(['paper', 'pools', '--query', '2099'], fakeLms({ echo: () => '20é99' }));
    expect(mangled.exitCode).toBe(EXIT_UNAVAILABLE);
    expect(JSON.parse(mangled.stdout || mangled.stderr)).toMatchObject({ causeClass: 'parser_drift', reasonCode: 'pool_search_word_not_echoed' });
    const blank = await run(['paper', 'pools', '--query', '월말평가'], fakeLms({ pools: [] }));
    expect(JSON.parse(blank.stdout || blank.stderr)).toMatchObject({ causeClass: 'parser_drift', reasonCode: 'pool_list_unexpectedly_empty' });
    const drift = await run(['paper', 'pools', '--query', '월말평가'], fakeLms({ head: '다른 제목' }));
    expect(JSON.parse(drift.stdout || drift.stderr)).toMatchObject({ causeClass: 'parser_drift', reasonCode: 'pool_list_page_drift' });
  });

  test('paper pool gives the items without the answer key, and the commands that read their text', async () => {
    const lms = fakeLms();
    const out = await run(['paper', 'pool', '--pool-no', '900126'], lms);
    expect(out.exitCode).toBe(EXIT_OK);
    const { data } = JSON.parse(out.stdout);
    expect(data).toMatchObject({ poolNo: '900126', itemCount: 3, answerKey: 'not_returned' });
    expect(data.items[1]).toEqual({ ordinal: 2, lectureKey: '7000002', outerLectureKey: '507000002', patNo: '42', patName: '가상 유형 나', unitName: '9-1 가상 단원', difficulty: '3', type: 'des', passageKey: '61' });
    expect(data.items[0].passageKey).toBeNull();
    expect(data.itemText).toEqual([
      { type: 'sbj', keyCount: 2, command: 'edu-ops item-bank text 7000001 7000003 --type sbj' },
      { type: 'des', keyCount: 1, command: 'edu-ops item-bank text 7000002 --type des' },
    ]);
    expect(out.stdout).not.toContain(ANSWER);
    expect(lms.requests).toEqual([{ method: 'GET', word: null, page: null, effect: 'read' }]);
    const table = (await run(['paper', 'pool', '900126', '--format', 'table'], fakeLms())).stdout;
    expect(table).toContain('edu-ops item-bank text 7000001 7000003 --type sbj');
    expect(table).not.toContain(ANSWER);
    for (const pool of [{ result: 'OK', rows: [] }, { result: 'ERROR' }]) {
      const absent = await run(['paper', 'pool', '--pool-no', '900999'], fakeLms({ pool }));
      expect(JSON.parse(absent.stdout || absent.stderr)).toMatchObject({ causeClass: 'no_data', reasonCode: 'pool_absent_or_refused' });
    }
    const bad = await run(['paper', 'pool', '--pool-no', '900126'], fakeLms({ pool: { result: 'OK', rows: [{ lecture_key: 7000001, pat_no: 41, sel_type: 'other', answer: ANSWER }] } }));
    expect(JSON.parse(bad.stdout || bad.stderr)).toMatchObject({ causeClass: 'parser_drift', reasonCode: 'pool_items_invalid' });
    expect(bad.stdout + bad.stderr).not.toContain(ANSWER);
  });

  test('titles and answers are never stored, and bad input sends no request', async () => {
    const list = await run(['paper', 'pools', '--query', '월말평가'], fakeLms());
    expect(list.stdout).toContain('9학년 월말평가');
    expect(storedBytes(list.storeDir)).not.toContain('9학년 월말평가');
    const pool = await run(['paper', 'pool', '--pool-no', '900126'], fakeLms());
    expect(storedBytes(pool.storeDir)).not.toMatch(/SYNTHETIC-ANSWER-KEY|7000001/);
    const lms = fakeLms();
    for (const [args, code] of [
      [['pools', '--query', '월말평가', '--cache-only'], 'pool_never_cached'],
      [['pools', '--query', ' '], 'pool_query_empty'],
      [['pools', '--since', '2031-13-01'], 'invalid_date'],
      [['pools', '--since', '2032-01-01'], 'since_in_future'],
      [['pools', '--max-pages', '61'], 'max_pages_invalid'],
      [['pool'], 'pool_no_invalid'],
      [['pool', '--pool-no', '0'], 'pool_no_invalid'],
    ] as const) {
      const out = await run(['paper', ...args], lms);
      expect(out.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(out.stdout || out.stderr).reasonCode).toBe(code);
    }
    expect(lms.requests).toEqual([]);
    // The list page shows a delete button; its route stays a write.
    expect(requestEffect('GET', new URL('https://dc.gang-a.kr' + POOL_PATH + '?reqCmd=Del'))).toBe('write');
  });
});
