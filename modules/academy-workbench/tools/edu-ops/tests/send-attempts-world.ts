import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AcademyPrincipal, SourceTransport } from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { FA_FORM_MEMBERS, examPageSha256 } from '../../../../../apps/academy/dc-gang-a/src/lms/examPaperWrite.ts';
import { INVENTED_PAGE_PINS, poolMainProgram, poolTabProgram } from '../../../../../apps/academy/dc-gang-a/tests/lms/inventedPagePrograms.ts';
import { emptyListPage, listPageEnd } from '../../../../../apps/academy/dc-gang-a/tests/alimtalkListPage.ts';
import type { CliRuntimeOverrides } from '../src/cli.ts';

/**
 * An invented LMS for the send attempts (specs/edu-ops/send-attempts.md). Its state is a file, so what a killed run did to the server is still
 * there for the next run. Every name, key and title is invented.
 */
export const BASE_TIME = Date.parse('2031-03-03T09:00:00Z');
export const DATE = '2031-03-03';
export const STUDENT = { key: '77001', name: 'Student Alpha' };
export const REPORT_SEQ = '6601';
export const PAPER_NO = '881234';
export const POOL_NO = '7001';
export const ALIM_KEY = '9101';
const PRINCIPAL: AcademyPrincipal = { teacherLabel: 'Synthetic Teacher', teacherKey: '99001', collegeKey: '88001' };

/** The one write of each command that must never happen twice. */
export type Send = 'report' | 'paper' | 'pool' | 'assign' | 'notice';
/**
 * Where the process dies: at its first request; after the paper's items were listed (step A); right before the send reaches the server; when the
 * server has done it and not answered; at the first request after the answer.
 */
export type KillPoint = 'first_request' | 'after_step_a' | 'before_send' | 'before_answer' | 'before_readback';

export interface ServerState {
  requests: number;
  sends: Record<Send, number>;
  reportSeq: string | null;
  stagedItems: number;
  paperName: string | null;
  pool: { title1: string; title2: string; rows: { lecture_key: string; outer_lecture_key: string; sel_type: string }[] } | null;
  assigned: boolean;
  /** `sent_alim_key` of the report on the send page; with it the list shows that notice too, dated `noticeAt`. */
  alimKey: number;
  noticeAt: string;
  /** Further rows of the list of notices, newest first. */
  listed: ListedRow[];
  /** What the list was asked for, in order: `first` for the page as it opens, else the month, and the name behind a space. */
  listAsked: string[];
  /** The pupil's reports of other days: each has a DayRecord row, and its send page names `alimKey` (0: none sent). */
  others: OtherDay[];
  odd: Odd;
}
export interface OtherDay {
  day: string;
  reportSeq: string;
  alimKey: number;
  /** The send page of that day names another pupil for the report. */
  pupil?: string;
}
/** A row of the list as the live page gives it: the pupil by name, the day the notice went out or is reserved for, and neither report nor its day. */
export interface ListedRow {
  key: number;
  at: string;
  name?: string;
  kind?: string;
  state?: '예약' | '예약취소';
  /** The markup of one more cell; without it a reserved row has the button that cancels it. */
  control?: string;
}
/** What the server may answer besides the plain truth; each makes a page or a candidate unreadable, cut or different. */
export interface Odd {
  /** `AutoModify` without the name field, as after a change of the page. */
  noNameField?: boolean;
  /** `getPool` refuses, or answers something that is no item list. */
  getPool?: 'ERROR' | 'garbled';
  /** The day of the older pool: a list that ends without going back beyond the send. */
  oldPoolDay?: string;
  /** The send page without `sent_alim_key`. */
  noAlimKeyField?: boolean;
  /** The list of notices is a page without a list, or an HTTP 500; with `listFrom` only from that answer of a run on (1: the first). */
  list?: 'garbled' | 'refused';
  listFrom?: number;
  /** The list of one pupil lacks the pupil's newest notice, which the first page shows: once in a run, or always. */
  listMoves?: 'once' | 'always';
  /** The list does not heed the pupil's name, or has no pager: nothing says that it is whole. */
  listOdd?: 'name_ignored' | 'no_pager';
  /** The key of a notice that somebody sends by hand while a run reads the list: the send page names it from then on. */
  sentMeanwhile?: number;
  /** The DayRecord page names another day. */
  otherDay?: boolean;
  /** The DayRecord page names no day at all. */
  noDay?: boolean;
}
const statePath = (dir: string): string => join(dir, 'server.json');
export function readServer(dir: string): ServerState {
  if (existsSync(statePath(dir))) return JSON.parse(readFileSync(statePath(dir), 'utf8')) as ServerState;
  return { requests: 0, sends: { report: 0, paper: 0, pool: 0, assign: 0, notice: 0 }, reportSeq: null, stagedItems: 0, paperName: null, pool: null, assigned: false, alimKey: 0, noticeAt: `${DATE} 18:00`, listed: [], listAsked: [], others: [], odd: {} };
}
export const writeServer = (dir: string, state: ServerState): void => writeFileSync(statePath(dir), JSON.stringify(state));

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
const CREATION_HTML =
  '<!doctype html><html><body><form name="form1">' +
  FA_FORM_MEMBERS.filter((n) => n !== 'testgubun' && n !== 'makecollege')
    .map((n) => `<input name="${n}" value="${n === 'p_original_testno' ? PAPER_NO : n === 'objectviews' ? '1' : ''}" />`)
    .join('') +
  '<select name="testgubun"><option value="1161">월말평가</option></select><select name="makecollege"><option value="301" selected>Branch Alpha</option></select></form>' +
  '<script>function validationTestInfo() { return true; } function requestSave() { return true; } function onSaveButtonClick() { return true; }</script></body></html>';
const ASSIGNMENT_HTML =
  '<!doctype html><html><body><script>function validate() { return true; } function onSave() { return true; } function showSaveResult() { return true; }</script></body></html>';
const WIRE_HASHES = { fa: { creation: examPageSha256('creation', CREATION_HTML)!, assignment: examPageSha256('assignment', ASSIGNMENT_HTML)! } };
const POOL_TAB_HTML =
  '<form name="regist_form">' +
  ['title1', 'title2', 'search_word1', 'search_word2', 'keyword_title'].map((n) => `<input name="${n}">`).join('') +
  `</form><button onclick="javascript:onSaveETestPoolButtonClick();">재사용을 위해 입력된 정보 저장</button><script>${poolTabProgram}</script>`;

function dayRecordHtml(iso: string, reportSeq: string | null, named = true, hasRow = iso === DATE): string {
  const keys = `'3001','${STUDENT.key}','5501','3101'`;
  const cell = (handler: string, value: string): string => `<td><textarea onfocusout="${handler}(0,${keys})">${value}</textarea></td>`;
  const row =
    !hasRow
      ? ''
      : `<tr><td><a onclick="onOpenDaysMain('${STUDENT.key}')">${STUDENT.name}</a></td>` +
        `<td><select onchange="onAttn(0,${keys})"><option value="Y" selected>Y</option></select></td>` +
        cell('onFoPrg', '- Synthetic Book 1-1 completed') + cell('onFoHw', '- Synthetic Book 1-2 p.10-12') + cell('onFoMm', '- Steady focus today.') +
        `<td><button onclick="setDailyTest('5501','3101',1)">0</button></td>` +
        `<td><table><tr><td><a onclick="openHomeWorkRate('5500','3101',1)">4</a></td></tr></table></td>` +
        `<td><img onclick="javascript:onDailyReport(${reportSeq ?? '0'},${STUDENT.key},5501,3101);" /></td></tr>`;
  return `<!doctype html><html><body>${named ? `<input name="std_date" value="${iso}">` : ''}<input name="teacher_pri_no" value="99001"><table>${row}</table><script>function onDailyReport(report_seq,stu_pri_no,record_seq,cm_seq){}</script></body></html>`;
}

/** The pool list as `paper pools` and the save's own readback read it; an older pool of another title is always there. */
function poolListHtml(state: ServerState): string {
  const row = (no: string, title: string, sub: string, count: number, madeOn: string): string =>
    `<tr><td class="txt-left pl-5"><p><span class="list-sub-content">(가상) 초9</span></p><p><span class="txt-link" onclick="popup_etest_pool('${no}','${title}','${sub}','','')">${title}</span></p></td>` +
    `<td>${count}</td><td>Synthetic Teacher</td><td>${madeOn}</td><td><span onclick="javascript:onDel('${no}');">삭제</span></td>` +
    '<td><div class="list-tooltip"><span><table class="list-tooltip-table w-300"><tr><th>시험지 작은 제목</td><th>검색어1</th><th>검색어2</th></tr>' +
    `<tr><td>${sub}</td><td></td><td></td></tr></table></span></div></td></tr>`;
  const rows =
    (state.pool ? row(POOL_NO, state.pool.title1, state.pool.title2, state.pool.rows.length, DATE) : '') + row('6000', '가상 확인지', '가상 단원', 2, state.odd.oldPoolDay ?? '2031-01-05');
  return (
    `<script>${poolMainProgram}</script><form id="form1" name="form1" method="post"><input name="search_word" type="text" value=""/><div class="content-list">` +
    '<table class="content-table thin"><thead><tr><th>학년 / 시험지 제목 </th><th>문항수</th><th>제작선생님</th><th>제작일</th><th></th><th>부가정보</th></tr></thead>' +
    `<tbody>${rows}</tbody></table></div><div class="page-list"><span class='o2-page-link o2-page-select-box'>1</span></div></form>`
  );
}

/** Dies as a run is killed: no `finally`, no exit handler. */
async function die(): Promise<never> {
  process.kill(process.pid, 'SIGKILL');
  return new Promise<never>(() => {});
}

export interface ServerOptions {
  kill?: KillPoint;
  /** The connection breaks after the server did the send: the run lives and does not know. */
  answerLost?: boolean;
  /** The LMS answers nothing at all. */
  down?: boolean;
  /** The server takes the send and answers a page that says neither yes nor no. */
  answerGarbled?: boolean;
  /** The server takes the send and answers it with this HTTP error status. */
  answerStatus?: number;
  /** The body of that error answer. */
  answerBody?: string;
  /** Runs when the server has taken the send, before it answers. */
  onSend?: () => void;
  /** The first DayRecord page of this run is from before the send. */
  firstRowOld?: boolean;
}

function sendPageHtml(state: ServerState, day: string): string {
  const others = state.others.filter((o) => o.day === day).map((o) => ({ report_seq: o.reportSeq, stu_pri_no: o.pupil ?? STUDENT.key, student_name: STUDENT.name, sent_alim_key: o.alimKey, sent_is_reserve: 'N', sent_datetime: '' }));
  const entry = { report_seq: REPORT_SEQ, stu_pri_no: STUDENT.key, student_name: STUDENT.name, ...(state.odd.noAlimKeyField ? {} : { sent_alim_key: state.alimKey }), sent_is_reserve: 'N', sent_datetime: state.alimKey ? state.noticeAt : '' };
  return `<html><body><script>var schoolKey = "88001"; var sendUserKey = "99001"; var reportDate = "${day}"; var allList = ${JSON.stringify(day === DATE ? [entry, ...others] : others)};</script></body></html>`;
}
/** Rows of one page of the live list. */
const LIST_PAGE = 20;
/**
 * The live layout: no `data-*` attribute, the key in a cell of its own, a masked phone, the template title, no report and no day of a report.
 * As the live server (2026-12-24): one month, the current one when none is asked for; the names that begin with the one asked for (Base64); the
 * newest 20 rows, and the same 20 whichever `page_no` is asked for. A reserved notice stands in the month it is reserved for.
 */
function noticeListHtml(state: ServerState, thisMonth: string, ask: (name: string) => string | null, lacksNewest: boolean): string {
  const row = ({ key, at, name = STUDENT.name, kind = '스터디 리포트', state: mark, control = mark === '예약' ? `<button onclick="cancelAlimtalk(${key})">취소</button>` : '' }: ListedRow): string =>
    `<tr><td>${key}</td><td>${name}</td><td>0100000----</td><td>${kind}</td><td>Synthetic Teacher</td><td>${at}${mark ? ' ' + mark : ''}</td>` +
    `${control ? `<td>${control}</td>` : ''}</tr>`;
  const month = ask('send_month') || thisMonth;
  const asked = Buffer.from(ask('student_name') ?? '', 'base64').toString('utf8');
  const all = [...(state.alimKey ? [{ key: state.alimKey, at: state.noticeAt }] : []), ...state.listed, { key: 8000, at: '2031-02-20 18:00', name: 'Student Omega' }];
  const rows = all
    .filter((r: ListedRow) => (/^\d{4}-\d{2}/.exec(r.at)?.[0] ?? thisMonth) === month && (state.odd.listOdd === 'name_ignored' || (r.name ?? STUDENT.name).startsWith(asked)))
    .slice(lacksNewest ? 1 : 0);
  if (rows.length === 0 && !state.odd.listOdd) return emptyListPage(month, asked);
  const end = listPageEnd(month, state.odd.listOdd === 'name_ignored' ? '' : asked, Math.ceil(rows.length / LIST_PAGE));
  return `<html><body><table><tr><th>No</th><th>Student</th><th>Phone</th><th>Template</th><th>Sender</th><th>Sent</th></tr>${rows.slice(0, LIST_PAGE).map(row).join('')}</table>${state.odd.listOdd === 'no_pager' ? '' : end}</body></html>`;
}

export function serverTransport(dir: string, opts: ServerOptions = {}, nowMs = BASE_TIME): SourceTransport {
  const cookie = ['JSESSIONID', 'syn-cookie-val'].join('=') + '; Path=/';
  const page = (body: string, type = 'text/html'): Response => new Response(body, { status: 200, headers: { 'Content-Type': `${type}; charset=utf-8`, 'Set-Cookie': cookie } });
  const errorPage = (status: number, body = '<html><body>Synthetic error</body></html>'): Response => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  let answered = false;
  let rowsRead = 0;
  let listsRead = 0;
  let moved = false;
  return async (rawUrl, init) => {
    const url = new URL(rawUrl);
    const method = (init.method ?? 'GET').toUpperCase();
    const form = typeof init.body === 'string' && !init.body.startsWith('{') ? new URLSearchParams(init.body) : new URLSearchParams();
    const ask = (name: string): string | null => form.get(name) ?? url.searchParams.get(name);
    const servlet = url.pathname.split('.').at(-1)!;
    const state = readServer(dir);
    state.requests += 1;
    writeServer(dir, state);
    if (opts.kill === 'first_request' || answered) await die();
    if (opts.down) throw new Error('ECONNREFUSED');

    /** The one send of a command: the server takes it (`apply`), then answers. */
    const send = async (kind: Send, apply: () => void, answer: () => Response): Promise<Response> => {
      if (opts.kill === 'before_send') await die();
      state.sends[kind] += 1;
      apply();
      writeServer(dir, state);
      opts.onSend?.();
      if (opts.kill === 'before_answer') await die();
      if (opts.answerLost) throw new Error('ECONNRESET');
      answered = opts.kill === 'before_readback';
      if (opts.answerStatus) return opts.answerStatus === 302 ? new Response(null, { status: 302, headers: { Location: '/c_login.jsp' } }) : errorPage(opts.answerStatus, opts.answerBody);
      return opts.answerGarbled ? page('<html><body>Synthetic notice</body></html>') : answer();
    };

    if (servlet === 'LoginServlet') return page(PRINCIPAL_HTML);
    if (url.pathname === '/c_login.jsp' || url.pathname === '/') return page(LOGIN_HTML);
    if (url.pathname === '/common/etest_pool.jsp') return page(POOL_TAB_HTML);
    if (servlet === 'RegAppCommandServlet') {
      return Response.json({ result: 'OK', student_list: [{ user_key: STUDENT.key, user_name: STUDENT.name, grade_name: 'M1', user_jumin: '000000-0000000' }] });
    }
    if (servlet === 'DayRecordServlet') {
      const ymd = ask('std_ymd') ?? DATE.replaceAll('-', '');
      rowsRead += 1;
      const day = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
      const other = day === DATE ? undefined : state.others.find((o) => o.day === day);
      if (other) return page(dayRecordHtml(day, other.reportSeq, true, true));
      return page(dayRecordHtml(state.odd.otherDay ? '2031-03-09' : day, opts.firstRowOld && rowsRead === 1 ? null : state.reportSeq, !state.odd.noDay));
    }
    if (url.pathname === '/alimtalk/send_studyreport_alimtalk.jsp') {
      return page(sendPageHtml(state.odd.sentMeanwhile && listsRead > 0 ? { ...state, alimKey: state.odd.sentMeanwhile } : state, ask('report_date') ?? DATE));
    }
    if (servlet === 'AlimtalkServlet') {
      if (ask('p_process') === 'AlimtalkList') {
        const ofPupil = Boolean(ask('student_name'));
        listsRead += 1;
        state.listAsked.push(ask('send_month') ? `${ask('send_month')} ${Buffer.from(ask('student_name') ?? '', 'base64').toString('utf8')}`.trim() : 'first');
        writeServer(dir, state);
        if (state.odd.list && listsRead >= (state.odd.listFrom ?? 1)) return state.odd.list === 'refused' ? errorPage(500) : page('<html><body>Synthetic notice</body></html>');
        const lacksNewest = ofPupil && (state.odd.listMoves === 'always' || (state.odd.listMoves === 'once' && !moved));
        moved ||= lacksNewest;
        return page(noticeListHtml(state, new Date(nowMs + 9 * 3_600_000).toISOString().slice(0, 7), ask, lacksNewest));
      }
      return send('notice', () => (state.alimKey = Number(ALIM_KEY) + state.sends.notice - 1), () => page(JSON.stringify({ result: 'OK' })));
    }
    if (servlet === 'CourseCommonServlet') {
      if (method === 'POST' && ask('reqCmd') === 'SetDailyReportData') {
        return send('report', () => (state.reportSeq = REPORT_SEQ), () => page(JSON.stringify({ result: 'OK', report_seq: REPORT_SEQ })));
      }
      return page('<html><body><div>StudyReport Preview OK</div></body></html>');
    }
    if (servlet === 'TestPageRegServlet') {
      if (method === 'POST') {
        const name = String((init.body as FormData).get('testname'));
        return send('paper', () => (state.paperName = name), () => page('<script>alert("UPLOAD_OK");</script>'));
      }
      if (ask('p_process') === 'Auto') return page(CREATION_HTML);
      if (ask('reqCmd') === 'CheckMunhang') return page(`<root><count>${state.stagedItems}</count></root>`);
      // The number of a paper that was only reserved has a form without a name.
      return page(`<form name="form1"><input name="p_original_testno" value="${ask('p_original_testno')}" />${state.odd.noNameField ? '' : `<input name="testname" value="${state.paperName ?? ''}" />`}</form>`);
    }
    if (servlet === 'TestpageSelectExServlet') {
      return Response.json({ result: 'OK', exam_list: Array.from({ length: state.stagedItems }, (_, i) => ({ lecture_key: i + 1, outer_lecture_key: 300001 + i, sel_type: 'obj' })) });
    }
    if (servlet === 'TestpageSelectServlet' && method === 'GET') {
      state.stagedItems = ask('exam_list')!.split('|,|').length;
      writeServer(dir, state);
      answered = opts.kill === 'after_step_a';
      return page(
        `<root><result>result_ok</result><start_bunit_no>1</start_bunit_no><start_munit_no>1</start_munit_no><end_bunit_no>2</end_bunit_no><end_munit_no>2</end_munit_no><total_cnt>${state.stagedItems}</total_cnt><total_object>${state.stagedItems}</total_object><total_subject>0</total_subject><total_descript>0</total_descript><book_no>701</book_no><subject_no>2</subject_no><grade_no>8</grade_no></root>`,
      );
    }
    if (servlet === 'TestpageSelectServlet') {
      const list = (name: string): string[] => ask(name)!.split(',');
      const [title1, title2] = ask('pool_value')!.split('|,|') as [string, string];
      const [keys, outer, types] = [list('lecture_list'), list('outer_lecture_list'), list('exam_type_list')];
      const rows = keys.map((k, i) => ({ lecture_key: k, outer_lecture_key: outer[i]!, sel_type: types[i]!, pat_no: '41' }));
      return send('pool', () => (state.pool = { title1, title2, rows }), () => page(`<response><poolno>${POOL_NO}</poolno></response>`, 'application/xml'));
    }
    if (servlet === 'TestPoolServlet') {
      if (ask('reqCmd') !== 'getPool') return page(poolListHtml(state));
      if (state.odd.getPool === 'garbled') return page('<html><body>Synthetic notice</body></html>');
      return state.odd.getPool !== 'ERROR' && ask('pool_no') === POOL_NO && state.pool ? Response.json({ result: 'OK', rows: state.pool.rows }) : Response.json({ result: 'ERROR' });
    }
    if (servlet === 'TestHangServlet') {
      if (ask('p_process') === 'Main') return page(ASSIGNMENT_HTML);
      if (ask('reqCmd') === 'Validate') return page(`<root><result>${state.assigned ? STUDENT.name : 'success'}</result></root>`);
      return send('assign', () => (state.assigned = true), () => page('<root><result>success</result></root>'));
    }
    return page(PRINCIPAL_HTML);
  };
}

export const ledgerPathOf = (dir: string): string => join(dir, 'ledger', 'attempts.jsonl');

export function worldOverrides(dir: string, opts: ServerOptions = {}, nowMs = BASE_TIME): CliRuntimeOverrides {
  mkdirSync(join(dir, 'ledger'), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, 'store'), { recursive: true, mode: 0o700 });
  return {
    principal: PRINCIPAL,
    credential: () => ({ username: 'synthetic-teacher', password: ['syn', 'pw'].join('-') }),
    transport: serverTransport(dir, opts, nowMs),
    storeDir: join(dir, 'store'),
    spoolDir: join(dir, 'store', 'spool'),
    attemptLedgerPath: ledgerPathOf(dir),
    expectedExamWireHashes: WIRE_HASHES,
    expectedPagePins: INVENTED_PAGE_PINS,
    now: () => nowMs,
  };
}
