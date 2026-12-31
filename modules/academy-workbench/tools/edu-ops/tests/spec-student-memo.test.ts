import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  sourceDomParser,
  type AcademyCredential,
  type AcademyPrincipal,
  type SourceTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { currentDayRecordColumns } from '../../../../../apps/academy/dc-gang-a/src/lms/dayRecordColumnContract.ts';
import {
  DAY_RECORD_HISTORY_FIELDS,
  parseDayRecordHistoryPage,
} from '../../../../../apps/academy/dc-gang-a/src/lms/dayRecordReadProtocol.ts';
import {
  COURSE_COMMON_SERVLET_PATH,
  type DailyReportAlimtalkTransport,
  type HttpResponseLike,
} from '../../../../../apps/academy/dc-gang-a/src/lms/dailyReportAlimtalkProtocol.ts';
import { listAnswer, listPageEnd } from '../../../../../apps/academy/dc-gang-a/tests/alimtalkListPage.ts';
import { AcademyReadCache } from '../src/cache.ts';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import { DAILYRECORD_FIELDS, TEXT_FIELDS } from '../src/dailyrecord-rules.ts';
import { readBrief, readDailyRecord } from '../src/readers.ts';
import { formatCliOutput } from '../src/format.ts';
import { EXIT_OK, SCHEMA_VERSION } from '../src/types.ts';

// Strictly invented synthetic test identities (zero real student PII, zero real credentials).
const DATE = '2031-03-03';
const BASE_TIME = Date.parse('2031-03-03T09:00:00Z');
const PRINCIPAL: AcademyPrincipal = {
  teacherLabel: 'Synthetic Teacher',
  teacherKey: '99001',
  collegeKey: '88001',
};
const SYNTHETIC_CREDENTIAL = (): AcademyCredential => ({
  username: 'synthetic-teacher',
  password: ['syn', 'pw'].join('-'),
});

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

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'student-memo-spec-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

interface MemoRowFixture {
  studentKey: string;
  studentName: string;
  courseKey: string;
  courseLabel: string;
  recordKey: string;
  membershipKey: string;
  memoArgs?: [string, string, string];
  memoValue?: string;
  memoControl?: 'textarea' | 'input';
  omitMemo?: boolean;
  reportSeq?: string;
  attendance?: string;
  progress?: string;
  homework?: string;
  lessonMemo?: string;
  dailyTest?: string;
  homeworkRate?: string;
}

function escapeAttr(v: string): string {
  return v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function escapeText(v: string): string {
  return v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** Real 13-column DayRecord table shape matching currentDayRecordColumns (memo in col 2, core handlers in cols 8-12). */
function renderRealOrderDayRecordHtml(rows: MemoRowFixture[], iso = DATE, teacherKey = PRINCIPAL.teacherKey): string {
  const headers = currentDayRecordColumns.headerRows!
    .map((row) => '<tr>' + row.map((cell) => `<th colspan="${cell.colSpan}" rowspan="${cell.rowSpan}">${cell.text}</th>`).join('') + '</tr>')
    .join('');
  const body = rows
    .map((r) => {
      const [mi, mp, mc] = r.memoArgs ?? ['0', r.studentKey, r.courseKey];
      const val = r.memoValue ?? '';
      const memoCell = r.omitMemo
        ? ''
        : r.memoControl === 'input'
          ? `<input type="text" onfocusout="onFoStuMemo(${mi},${mp},${mc})" value="${escapeAttr(val)}">`
          : `<textarea onfocusout="onFoStuMemo(${mi},${mp},${mc})">${escapeText(val)}</textarea>`;
      const core = (name: string) => `${name}(0,${r.courseKey},${r.studentKey},${r.recordKey},${r.membershipKey})`;
      const reportSeq = r.reportSeq ?? '0';
      const cells = [
        `<a onclick="onOpenDaysMain(${r.studentKey})">${r.studentName}</a>`,
        r.courseLabel,
        memoCell,
        '2031-03-01',
        'Prev progress',
        `<a onclick="openHomeWorkRate(5400,3000,1)">${r.homeworkRate ?? '4'}</a>`,
        'Prev memo',
        `<a onclick="onDailyReport(${reportSeq},${r.studentKey},${r.recordKey},${r.membershipKey})">Report</a>`,
        `<select onchange="${core('onAttn')}"><option value="${r.attendance ?? 'Y'}" selected>${r.attendance ?? 'Y'}</option></select>`,
        `<a onclick="setDailyTest(${r.recordKey},${r.membershipKey},1)">${r.dailyTest ?? '0'}</a>`,
        `<input value="${escapeAttr(r.progress ?? 'Unit 1-1')}" onfocusout="${core('onFoPrg')}">`,
        `<input value="${escapeAttr(r.homework ?? 'Page 1-2')}" onfocusout="${core('onFoHw')}">`,
        `<textarea onfocusout="${core('onFoMm')}">${escapeText(r.lessonMemo ?? 'Lesson note.')}</textarea>`,
      ];
      return '<tr>' + cells.map((c) => `<td>${c}</td>`).join('') + '</tr>';
    })
    .join('\n');
  return (
    `<!doctype html><html><body>` +
    `<input name="std_date" value="${iso}">` +
    `<input name="teacher_pri_no" value="${teacherKey}">` +
    `<table><thead>${headers}</thead><tbody>${body}</tbody></table>` +
    `<script>function onFoStuMemo(i,stu_pri_no,course_seq){}</script>` +
    `</body></html>`
  );
}

function createSyntheticTransport(dayRecordHtmlFor: (iso: string) => string): SourceTransport {
  const syntheticCookie = ['JSESSIONID', 'syn-cookie'].join('=') + '; Path=/';
  return async (url, init) => {
    const parsed = new URL(url);
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? init.body : '';
    if (parsed.pathname === '/c_login.jsp' || parsed.pathname === '/') {
      return new Response(LOGIN_HTML, { status: 200, headers: { 'Set-Cookie': syntheticCookie } });
    }
    if (parsed.pathname === '/servlet/controller.login.LoginServlet') {
      return new Response(PRINCIPAL_HTML, { status: 200, headers: { 'Set-Cookie': syntheticCookie } });
    }
    if (parsed.pathname === '/common/main.jsp' || parsed.pathname.includes('MainFrame')) {
      return new Response(PRINCIPAL_HTML, { status: 200 });
    }
    const form = new URLSearchParams(body);
    const reqCmd = form.get('reqCmd') ?? parsed.searchParams.get('reqCmd');
    if (parsed.pathname === '/servlet/controller.coursemanage.CourseManageServlet' && reqCmd === 'StudyCourse') {
      return new Response(PRINCIPAL_HTML, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    if (parsed.pathname === '/servlet/controller.first.RegAppCommandServlet' && reqCmd === 'getStudentList') {
      return Response.json({
        result: 'OK',
        student_list: [{ user_key: '77001', user_name: 'Student Alpha', grade_name: 'M1', user_jumin: '000000-0000000' }],
      });
    }
    if (parsed.pathname === '/servlet/controller.cct.tutor.DayRecordServlet') {
      const ymd = form.get('std_ymd') ?? DATE.replaceAll('-', '');
      const iso = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
      return new Response(dayRecordHtmlFor(iso), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (parsed.pathname === COURSE_COMMON_SERVLET_PATH && method === 'GET' && reqCmd === 'DailyReport') {
      return new Response(
        `<!doctype html><html><body><form id="dailyForm"><input name="clg_name_out" value="Synthetic Branch"></form></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }
    if (parsed.pathname === '/servlet/controller.first.RegAppCommandServlet' && reqCmd === 'getCourseList') {
      return Response.json({ result: 'OK', course_list: [] });
    }
    if (parsed.pathname === '/servlet/controller.cct.tutor.PreStudyServlet') {
      return new Response('<html><body></body></html>', { status: 200 });
    }
    if (parsed.pathname === '/servlet/controller.first.TestpageSelectExServlet') {
      return Response.json({ result: 'OK', list: [] });
    }
    return new Response('not found', { status: 404 });
  };
}

function listFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

describe('studentMemo reading contract (teacher-only lasting memo)', () => {
  test('real column order reads memo with line breaks and outer spaces unchanged; fields[] keeps exactly six names', async () => {
    const storeDir = makeTempDir();
    const cache = new AcademyReadCache({ storeDir, now: () => BASE_TIME });
    const rawValue = '  keep line 1\nkeep line 2  ';
    const html = renderRealOrderDayRecordHtml([
      {
        studentKey: '77001',
        studentName: 'Student Alpha',
        courseKey: '3001',
        courseLabel: 'Synthetic Math A',
        recordKey: '5501',
        membershipKey: '3101',
        memoValue: rawValue,
        memoControl: 'textarea',
      },
    ]);
    const res = await readDailyRecord(
      { cache, principal: PRINCIPAL, credential: SYNTHETIC_CREDENTIAL, transport: createSyntheticTransport(() => html), noSessionCache: true },
      { studentKey: '77001', date: DATE, forWrite: true },
    );

    expect(res.data.studentMemo).toEqual({
      state: 'read',
      audience: 'teacher',
      observedAt: new Date(BASE_TIME).toISOString(),
      courses: [
        {
          courseKey: '3001',
          course: 'Synthetic Math A',
          value: rawValue,
          control: 'textarea',
        },
      ],
    });
    const records = res.data.records as Array<{ fields: Array<{ field: string }> }>;
    expect(records).toHaveLength(1);
    expect(records[0]!.fields.map((f) => f.field)).toEqual([...DAY_RECORD_HISTORY_FIELDS]);
    expect(DAY_RECORD_HISTORY_FIELDS).toHaveLength(6);
    expect(DAILYRECORD_FIELDS).toHaveLength(6);
    expect(TEXT_FIELDS).toEqual(['progress', 'homework', 'lessonMemo']);
  });

  test('swapped pupil and course in onFoStuMemo marks drift without leaking value and still reads all six fields', async () => {
    const html = renderRealOrderDayRecordHtml([
      {
        studentKey: '77001',
        studentName: 'Student Alpha',
        courseKey: '3001',
        courseLabel: 'Synthetic Math A',
        recordKey: '5501',
        membershipKey: '3101',
        memoArgs: ['0', '3001', '77001'], // swapped!
        memoValue: 'SECRET_OTHER_PUPIL_MEMO',
        memoControl: 'textarea',
      },
    ]);
    const page = parseDayRecordHistoryPage(html, sourceDomParser.parseFromString);
    expect(page.rows).toHaveLength(1);
    const row = page.rows[0]!;
    expect(row.persistentMemo).toEqual({
      state: 'drift',
      courseKey: '3001',
      course: 'Synthetic Math A',
      value: null,
      control: null,
    });
    expect(row.fields.map((f) => f.field)).toEqual([...DAY_RECORD_HISTORY_FIELDS]);
    expect(row.fields.every((f) => f.present)).toBe(true);
    expect(JSON.stringify(row)).not.toContain('SECRET_OTHER_PUPIL_MEMO');
  });

  test('two rows of one course: same value deduplicates, different values mark drift for that course', async () => {
    const storeSame = makeTempDir();
    const cacheSame = new AcademyReadCache({ storeDir: storeSame, now: () => BASE_TIME });
    const sameHtml = renderRealOrderDayRecordHtml([
      { studentKey: '77001', studentName: 'Student Alpha', courseKey: '3001', courseLabel: 'Math A', recordKey: '5501', membershipKey: '3101', memoValue: '  shared  ', memoControl: 'input' },
      { studentKey: '77001', studentName: 'Student Alpha', courseKey: '3001', courseLabel: 'Math A', recordKey: '5502', membershipKey: '3101', memoValue: '  shared  ', memoControl: 'input' },
    ]);
    const sameRes = await readDailyRecord(
      { cache: cacheSame, principal: PRINCIPAL, credential: SYNTHETIC_CREDENTIAL, transport: createSyntheticTransport(() => sameHtml), noSessionCache: true },
      { studentKey: '77001', date: DATE, forWrite: true },
    );
    expect(sameRes.data.studentMemo).toEqual({
      state: 'read',
      audience: 'teacher',
      observedAt: new Date(BASE_TIME).toISOString(),
      courses: [{ courseKey: '3001', course: 'Math A', value: '  shared  ', control: 'input' }],
    });

    const storeDiff = makeTempDir();
    const cacheDiff = new AcademyReadCache({ storeDir: storeDiff, now: () => BASE_TIME });
    const diffHtml = renderRealOrderDayRecordHtml([
      { studentKey: '77001', studentName: 'Student Alpha', courseKey: '3001', courseLabel: 'Math A', recordKey: '5501', membershipKey: '3101', memoValue: 'version one', memoControl: 'textarea' },
      { studentKey: '77001', studentName: 'Student Alpha', courseKey: '3001', courseLabel: 'Math A', recordKey: '5502', membershipKey: '3101', memoValue: 'version two', memoControl: 'textarea' },
      { studentKey: '77001', studentName: 'Student Alpha', courseKey: '3002', courseLabel: 'Math B', recordKey: '5503', membershipKey: '3102', memoValue: 'stable note', memoControl: 'input' },
    ]);
    const diffRes = await readDailyRecord(
      { cache: cacheDiff, principal: PRINCIPAL, credential: SYNTHETIC_CREDENTIAL, transport: createSyntheticTransport(() => diffHtml), noSessionCache: true },
      { studentKey: '77001', date: DATE, forWrite: true },
    );
    expect(diffRes.data.studentMemo).toEqual({
      state: 'read',
      audience: 'teacher',
      observedAt: new Date(BASE_TIME).toISOString(),
      courses: [
        { courseKey: '3001', course: 'Math A', state: 'drift', value: null, control: null },
        { courseKey: '3002', course: 'Math B', value: 'stable note', control: 'input' },
      ],
    });
  });

  test('no row returns state no_row; cached copy returns not_read with --for-write command; envelope and spool hold no memo', async () => {
    const emptyStore = makeTempDir();
    const emptyCache = new AcademyReadCache({ storeDir: emptyStore, now: () => BASE_TIME });
    const noRowRes = await readDailyRecord(
      {
        cache: emptyCache,
        principal: PRINCIPAL,
        credential: SYNTHETIC_CREDENTIAL,
        transport: createSyntheticTransport(() => renderRealOrderDayRecordHtml([])),
        noSessionCache: true,
      },
      { studentKey: '77001', date: DATE, forWrite: true },
    );
    expect(noRowRes.data.studentMemo).toEqual({ state: 'no_row', audience: 'teacher' });

    const storeDir = makeTempDir();
    const cache = new AcademyReadCache({ storeDir, now: () => BASE_TIME });
    const secretMemo = 'SYNTH_PRIVATE_TEACHER_MEMO_9911';
    const html = renderRealOrderDayRecordHtml([
      { studentKey: '77001', studentName: 'Student Alpha', courseKey: '3001', courseLabel: 'Math A', recordKey: '5501', membershipKey: '3101', memoValue: secretMemo, memoControl: 'textarea' },
    ]);
    const live = await readDailyRecord(
      { cache, principal: PRINCIPAL, credential: SYNTHETIC_CREDENTIAL, transport: createSyntheticTransport(() => html), noSessionCache: true },
      { studentKey: '77001', date: DATE },
    );
    expect(live.cache.hit).toBe(false);
    expect(JSON.stringify(live.data.studentMemo)).toContain(secretMemo);

    // Stored envelope must hold NO memo text and NO studentMemo/persistentMemo keys.
    const env = cache.getEnvelope(`dailyrecord:v2:77001:${PRINCIPAL.teacherKey}:${DATE}`);
    expect(env).not.toBeNull();
    expect(JSON.stringify(env!.payload)).not.toContain(secretMemo);
    expect(JSON.stringify(env!.payload)).not.toContain('studentMemo');
    expect(JSON.stringify(env!.payload)).not.toContain('persistentMemo');

    // Spool files must hold NO memo text.
    for (const file of listFilesRecursive(cache.spoolDir)) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toContain(secretMemo);
      expect(content).not.toContain('studentMemo');
      expect(content).not.toContain('persistentMemo');
    }

    // Cached copy of dailyrecord get returns not_read with the full --for-write command.
    const copy = await readDailyRecord(
      { cache, principal: PRINCIPAL, credential: SYNTHETIC_CREDENTIAL, transport: createSyntheticTransport(() => html), noSessionCache: true },
      { studentKey: '77001', date: DATE },
    );
    expect(copy.cache.hit).toBe(true);
    expect(copy.data.studentMemo).toEqual({
      state: 'not_read',
      audience: 'teacher',
      next: `edu-ops dailyrecord get 77001 --date ${DATE} --for-write`,
    });

    // Cached path of brief returns not_read with the exact same full command.
    const briefCopy = await readBrief(
      { cache, principal: PRINCIPAL, credential: SYNTHETIC_CREDENTIAL, transport: createSyntheticTransport(() => html), noSessionCache: true, cacheOnly: true },
      { studentKey: '77001', date: DATE },
    );
    expect(briefCopy.cache.hit).toBe(true);
    expect(briefCopy.data.studentMemo).toEqual({
      state: 'not_read',
      audience: 'teacher',
      next: `edu-ops dailyrecord get 77001 --date ${DATE} --for-write`,
    });
  });

  test('no memo appears in a StudyReport plan or an Alimtalk plan', async () => {
    const dir = makeTempDir();
    const secretMemo = 'SYNTH_NEVER_SEND_TO_PARENT_7788';
    const html = renderRealOrderDayRecordHtml([
      {
        studentKey: '77001',
        studentName: 'Student Alpha',
        courseKey: '3001',
        courseLabel: 'Math A',
        recordKey: '5501',
        membershipKey: '3101',
        memoValue: secretMemo,
        memoControl: 'textarea',
        reportSeq: '0',
      },
    ]);
    const clgHtmlPath = join(dir, 'clg.html');
    writeFileSync(
      clgHtmlPath,
      `<!doctype html><html><body><form id="dailyForm"><input name="tutor_pri_no" value="${PRINCIPAL.teacherKey}"><input name="report_seq" value="6600"><input name="clg_name_out" value="Synthetic Branch"></form></body></html>`,
    );
    const srOut = join(dir, 'sr-plan.json');
    const alimtalkTransport: DailyReportAlimtalkTransport = {
      async requireFreshAuth() {},
      async get(path: string): Promise<HttpResponseLike> {
        if (path.startsWith('/alimtalk/send_studyreport_alimtalk.jsp')) {
          const entries = [{ report_seq: '551001', stu_pri_no: '77001', student_name: 'Student Alpha', sent_alim_key: 0, sent_is_reserve: 'N', sent_datetime: '' }];
          return {
            status: 200,
            body: `<html><body><script>var schoolKey = "88001"; var sendUserKey = "99001"; var reportDate = "${DATE}"; var allList = ${JSON.stringify(entries)};</script></body></html>`,
          };
        }
        if (path.includes('p_process=AlimtalkList')) {
          return {
            status: 200,
            body: listAnswer(path, `<html><body><table><thead><tr><th>D</th><th>S</th><th>T</th><th>St</th><th>Se</th></tr></thead><tbody><tr><td colspan="5">조회된 데이터가 없습니다</td></tr></tbody></table>${listPageEnd('2031-03')}</body></html>`),
          };
        }
        return { status: 404, body: '' };
      },
      async postForm() {
        return { status: 400, body: '' };
      },
      async postJson() {
        return { status: 400, body: '' };
      },
    };
    const overrides: CliRuntimeOverrides = {
      storeDir: dir,
      principal: PRINCIPAL,
      credential: SYNTHETIC_CREDENTIAL,
      transport: createSyntheticTransport(() => html),
      alimtalkTransport,
      attemptLedgerPath: join(dir, 'attempts.jsonl'),
      now: () => BASE_TIME,
    };

    const srRes = await runCli(
      ['studyreport', 'plan', '--date', DATE, '--student', '77001', '--total-eval', 'A', '--clg-from-html', clgHtmlPath, '--out', srOut],
      overrides,
    );
    expect(srRes.exitCode).toBe(EXIT_OK);
    expect(srRes.stdout).not.toContain(secretMemo);
    expect(srRes.stdout).not.toContain('studentMemo');
    expect(readFileSync(srOut, 'utf8')).not.toContain(secretMemo);
    expect(readFileSync(srOut, 'utf8')).not.toContain('studentMemo');

    const atOut = join(dir, 'at-plan.json');
    const atRes = await runCli(['alimtalk', 'plan', '--date', DATE, '--target', '551001', '--out', atOut], overrides);
    expect(atRes.exitCode).toBe(EXIT_OK);
    expect(atRes.stdout).not.toContain(secretMemo);
    expect(atRes.stdout).not.toContain('studentMemo');
    expect(readFileSync(atOut, 'utf8')).not.toContain(secretMemo);
    expect(readFileSync(atOut, 'utf8')).not.toContain('studentMemo');
  });

  test('refused page returns state refused (never no_row) with datesRefused', async () => {
    const storeDir = makeTempDir();
    const cache = new AcademyReadCache({ storeDir, now: () => BASE_TIME });
    const refusedHtml =
      `<!doctype html><html><body>` +
      `<input name="std_date" value="${DATE}">` +
      `<input name="teacher_pri_no" value="99002">` +
      `<p>권한이 없습니다.</p></body></html>`;
    const res = await readDailyRecord(
      { cache, principal: PRINCIPAL, credential: SYNTHETIC_CREDENTIAL, transport: createSyntheticTransport(() => refusedHtml), noSessionCache: true },
      { studentKey: '77001', date: DATE, teacherKey: '99002', forWrite: true },
    );
    expect(res.data.studentMemo).toEqual({
      state: 'refused',
      audience: 'teacher',
      datesRefused: [DATE],
    });
  });

  test('refused and read day together returns state read with datesRefused', async () => {
    const DATE_2 = '2031-03-04';
    const storeDir = makeTempDir();
    const cache = new AcademyReadCache({ storeDir, now: () => BASE_TIME });
    const readHtml = renderRealOrderDayRecordHtml(
      [
        {
          studentKey: '77001',
          studentName: 'Student Alpha',
          courseKey: '3001',
          courseLabel: 'Synthetic Math A',
          recordKey: '5501',
          membershipKey: '3101',
          memoValue: 'SYNTH_MIXED_DAY_MEMO',
          memoControl: 'textarea',
        },
      ],
      DATE,
      '99002',
    );
    const refusedHtml =
      `<!doctype html><html><body>` +
      `<input name="std_date" value="${DATE_2}">` +
      `<input name="teacher_pri_no" value="99002">` +
      `<p>권한이 없습니다.</p></body></html>`;
    const res = await readDailyRecord(
      {
        cache,
        principal: PRINCIPAL,
        credential: SYNTHETIC_CREDENTIAL,
        transport: createSyntheticTransport((iso) => (iso === DATE ? readHtml : refusedHtml)),
        noSessionCache: true,
      },
      { studentKey: '77001', dates: [DATE, DATE_2], teacherKey: '99002', forWrite: true },
    );
    expect(res.data.studentMemo).toEqual({
      state: 'read',
      audience: 'teacher',
      observedAt: new Date(BASE_TIME).toISOString(),
      datesRefused: [DATE_2],
      courses: [
        {
          courseKey: '3001',
          course: 'Synthetic Math A',
          value: 'SYNTH_MIXED_DAY_MEMO',
          control: 'textarea',
        },
      ],
    });
  });

  test('observed row without memo control reports course drift with value null (never empty list)', async () => {
    const storeDir = makeTempDir();
    const cache = new AcademyReadCache({ storeDir, now: () => BASE_TIME });
    const html = renderRealOrderDayRecordHtml([
      {
        studentKey: '77001',
        studentName: 'Student Alpha',
        courseKey: '3001',
        courseLabel: 'Synthetic Math A',
        recordKey: '5501',
        membershipKey: '3101',
        omitMemo: true,
      },
    ]);
    const res = await readDailyRecord(
      { cache, principal: PRINCIPAL, credential: SYNTHETIC_CREDENTIAL, transport: createSyntheticTransport(() => html), noSessionCache: true },
      { studentKey: '77001', date: DATE, forWrite: true },
    );
    expect(res.data.studentMemo).toEqual({
      state: 'read',
      audience: 'teacher',
      observedAt: new Date(BASE_TIME).toISOString(),
      courses: [
        {
          courseKey: '3001',
          course: null,
          state: 'drift',
          value: null,
          control: null,
        },
      ],
    });
  });

  test('dropped memo control (two record keys in enclosing tr) marks course drift with value null', async () => {
    const secretMemo = 'SYNTH_DROPPED_CONTROL_MEMO_5544';
    const html =
      `<!doctype html><html><body>` +
      `<input name="std_date" value="${DATE}">` +
      `<input name="teacher_pri_no" value="${PRINCIPAL.teacherKey}">` +
      `<table><tbody><tr>` +
      `<td><textarea onfocusout="onFoStuMemo(0,77001,3001)">${secretMemo}</textarea></td>` +
      `<td><select onchange="onAttn(0,3001,77001,5501,3101)"><option value="Y" selected>Y</option></select></td>` +
      `<td><input value="P1" onfocusout="onFoPrg(0,3001,77001,5501,3101)"></td>` +
      `<td><input value="H1" onfocusout="onFoHw(0,3001,77001,5501,3101)"></td>` +
      `<td><textarea onfocusout="onFoMm(0,3001,77001,5501,3101)">M1</textarea></td>` +
      `<td><select onchange="onAttn(0,3002,77002,5502,3102)"><option value="Y" selected>Y</option></select></td>` +
      `<td><input value="P2" onfocusout="onFoPrg(0,3002,77002,5502,3102)"></td>` +
      `<td><input value="H2" onfocusout="onFoHw(0,3002,77002,5502,3102)"></td>` +
      `<td><textarea onfocusout="onFoMm(0,3002,77002,5502,3102)">M2</textarea></td>` +
      `</tr></tbody></table></body></html>`;
    const page = parseDayRecordHistoryPage(html, sourceDomParser.parseFromString);
    const alphaRow = page.rows.find((r) => r.studentKey === '77001');
    expect(alphaRow?.persistentMemo).toEqual({
      state: 'drift',
      courseKey: '3001',
      course: null,
      value: null,
      control: null,
    });
    expect(JSON.stringify(page)).not.toContain(secretMemo);

    const storeDir = makeTempDir();
    const cache = new AcademyReadCache({ storeDir, now: () => BASE_TIME });
    const res = await readDailyRecord(
      { cache, principal: PRINCIPAL, credential: SYNTHETIC_CREDENTIAL, transport: createSyntheticTransport(() => html), noSessionCache: true },
      { studentKey: '77001', date: DATE, forWrite: true },
    );
    expect(res.data.studentMemo).toEqual({
      state: 'read',
      audience: 'teacher',
      observedAt: new Date(BASE_TIME).toISOString(),
      courses: [
        {
          courseKey: '3001',
          course: null,
          state: 'drift',
          value: null,
          control: null,
        },
      ],
    });
    expect(JSON.stringify(res)).not.toContain(secretMemo);
  });

  test('data rows inside thead with two header rows read memo, course name, and six fields', async () => {
    const headers = currentDayRecordColumns.headerRows!
      .map((row) => '<tr>' + row.map((cell) => `<th colspan="${cell.colSpan}" rowspan="${cell.rowSpan}">${cell.text}</th>`).join('') + '</tr>')
      .join('');
    const dataRow =
      '<tr>' +
      [
        '<a onclick="onOpenDaysMain(77001)">Student Alpha</a>',
        'Synthetic Math A',
        '<textarea onfocusout="onFoStuMemo(0,77001,3001)">  inside thead  </textarea>',
        '2031-03-01',
        'Prev progress',
        '<a onclick="openHomeWorkRate(5400,3000,1)">4</a>',
        'Prev memo',
        '<a onclick="onDailyReport(0,77001,5501,3101)">Report</a>',
        '<select onchange="onAttn(0,3001,77001,5501,3101)"><option value="Y" selected>Y</option></select>',
        '<a onclick="setDailyTest(5501,3101,1)">0</a>',
        '<input value="Unit 1-1" onfocusout="onFoPrg(0,3001,77001,5501,3101)">',
        '<input value="Page 1-2" onfocusout="onFoHw(0,3001,77001,5501,3101)">',
        '<textarea onfocusout="onFoMm(0,3001,77001,5501,3101)">Lesson note.</textarea>',
      ]
        .map((c) => `<td>${c}</td>`)
        .join('') +
      '</tr>';
    const html =
      `<!doctype html><html><body>` +
      `<input name="std_date" value="${DATE}">` +
      `<input name="teacher_pri_no" value="${PRINCIPAL.teacherKey}">` +
      `<table><thead>${headers}${dataRow}</thead><tbody></tbody></table>` +
      `<script>function onFoStuMemo(i,stu_pri_no,course_seq){}</script>` +
      `</body></html>`;
    const page = parseDayRecordHistoryPage(html, sourceDomParser.parseFromString);
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]!.persistentMemo).toEqual({
      state: 'read',
      courseKey: '3001',
      course: 'Synthetic Math A',
      value: '  inside thead  ',
      control: 'textarea',
    });
    expect(page.rows[0]!.fields.map((f) => f.field)).toEqual([...DAY_RECORD_HISTORY_FIELDS]);
    expect(page.rows[0]!.fields.every((f) => f.present)).toBe(true);
  });

  test('dailyrecord get --out writes studentMemo as not_read with --for-write next command and receipt on stdout', async () => {
    const dir = makeTempDir();
    const outPath = join(dir, 'dr-out.json');
    const secretMemo = 'SYNTHETIC_NEVER_WRITE_TO_OUT_FILE_3322';
    const html = renderRealOrderDayRecordHtml([
      {
        studentKey: '77001',
        studentName: 'Student Alpha',
        courseKey: '3001',
        courseLabel: 'Synthetic Math A',
        recordKey: '5501',
        membershipKey: '3101',
        memoValue: secretMemo,
        memoControl: 'textarea',
      },
    ]);
    const overrides: CliRuntimeOverrides = {
      storeDir: dir,
      principal: PRINCIPAL,
      credential: SYNTHETIC_CREDENTIAL,
      transport: createSyntheticTransport(() => html),
      now: () => BASE_TIME,
    };
    const res = await runCli(['dailyrecord', 'get', '77001', '--date', DATE, '--for-write', '--out', outPath], overrides);
    expect(res.exitCode).toBe(EXIT_OK);
    expect(res.stdout).not.toContain(secretMemo);
    const receipt = JSON.parse(res.stdout) as { ok: boolean; data: { out: string; bytes: number; totalCount: number } };
    expect(receipt.ok).toBe(true);
    expect(receipt.data.out).toBe(outPath);
    expect(receipt.data.totalCount).toBe(1);

    const fileRaw = readFileSync(outPath, 'utf8');
    expect(fileRaw).not.toContain(secretMemo);
    const fileDoc = JSON.parse(fileRaw) as { data: { studentMemo: unknown; totalCount: number } };
    expect(fileDoc.data.totalCount).toBe(1);
    expect(fileDoc.data.studentMemo).toEqual({
      state: 'not_read',
      audience: 'teacher',
      next: `edu-ops dailyrecord get 77001 --date ${DATE} --for-write`,
    });
  });

  test('dailyrecord get --format table says in one line that a memo was read without printing its text', async () => {
    const dir = makeTempDir();
    const secretMemo = 'SYNTH_TABLE_HIDDEN_MEMO_8877';
    const html = renderRealOrderDayRecordHtml([
      {
        studentKey: '77001',
        studentName: 'Student Alpha',
        courseKey: '3001',
        courseLabel: 'Synthetic Math A',
        recordKey: '5501',
        membershipKey: '3101',
        memoValue: secretMemo,
        memoControl: 'textarea',
      },
    ]);
    const overrides: CliRuntimeOverrides = {
      storeDir: dir,
      principal: PRINCIPAL,
      credential: SYNTHETIC_CREDENTIAL,
      transport: createSyntheticTransport(() => html),
      now: () => BASE_TIME,
    };
    const res = await runCli(['dailyrecord', 'get', '77001', '--date', DATE, '--for-write', '--format', 'table'], overrides);
    expect(res.exitCode).toBe(EXIT_OK);
    expect(res.stdout).not.toContain(secretMemo);
    expect(res.stdout).toMatch(/studentMemo.*read.*JSON/i);
    expect(res.stdout).not.toContain('drift');
  });

  test('the table line of the memo names courses in drift and refused days, not a bare "read"', () => {
    const table = (studentMemo: Record<string, unknown>) =>
      formatCliOutput(
        { ok: true, status: 'ok', schemaVersion: SCHEMA_VERSION, command: 'dailyrecord get', data: { records: [], studentMemo } },
        'table',
      );
    const out = table({
      state: 'read',
      audience: 'teacher',
      datesRefused: ['2031-03-01'],
      courses: [
        { courseKey: '3001', course: 'Math A', state: 'drift', value: null, control: null },
        { courseKey: '3002', course: 'Math B', value: 'SYNTH_HIDDEN', control: 'textarea' },
      ],
    });
    expect(out).toContain('studentMemo: read; 1 of 2 courses drift, their text was not read; refused 2031-03-01 (');
    expect(out).not.toContain('SYNTH_HIDDEN');
    expect(table({ state: 'no_row', audience: 'teacher' })).toContain('studentMemo: no_row (');
  });
});
