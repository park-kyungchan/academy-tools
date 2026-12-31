import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AcademyHttpClient,
  runInRequestMode,
  type AcademyCredential,
  type AcademyPrincipal,
  type SourceTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { currentDayRecordColumns } from '../../../../../apps/academy/dc-gang-a/src/lms/dayRecordColumnContract.ts';
import { DAY_RECORD_HISTORY_FIELDS } from '../../../../../apps/academy/dc-gang-a/src/lms/dayRecordReadProtocol.ts';
import * as journalHttp from '../../../../../apps/academy/dc-gang-a/src/lms/lessonJournalHttp.ts';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import {
  DAILYRECORD_APPROVAL_SCHEMA,
  DRAFT_SCHEMA,
  MEMO_RELOAD_NOTE,
  MEMO_SCOPE_NOTE,
  attemptPath,
  draftSha256,
  journalSessionOver,
  type DailyRecordDraft,
  type DraftReaders,
  type JournalOpener,
  type JournalSourcePort,
} from '../src/dailyrecord-g3.ts';
import { CODE_FIELDS, DAILYRECORD_FIELDS, MEMO_FIELD, TEXT_FIELDS } from '../src/dailyrecord-rules.ts';
import { prepareWorkerArgs } from '../src/delegate.ts';
import { EXIT_OK, EXIT_REFUSED, EXIT_UNAVAILABLE } from '../src/types.ts';

// Strictly invented synthetic test data; zero live LMS calls, zero real PII, zero writes outside temp dirs.
const PRINCIPAL: AcademyPrincipal = { teacherLabel: 'Synthetic Teacher', teacherKey: '99001', collegeKey: '88001' };
const credential = (): AcademyCredential => ({ username: 'synthetic-teacher', password: ['syn', 'pw'].join('-') });
const SK = '77001';
const OTHER_SK = '77002';
const NAME = 'Synthetic Pupil';
const COURSE_KEY = '3001';
const OTHER_COURSE_KEY = '3002';
const COURSE_LABEL = 'Synthetic Math Course A';
const DATE = '2031-03-10';
const DATE_2 = '2031-03-12';
const PREV = '2031-03-08';
const NOW = Date.parse('2031-03-10T09:00:00Z'); // 18:00 Asia/Seoul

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

const FAKE_MEMO_FN = `function onFoStuMemo(i, stu_pri_no, course_seq) {
  var val = document.getElementById("stu_memo_txt" + i).value;
  return "/servlet/controller.cct.tutor.DayRecordServlet?reqCmd=udtStuMemo&stu_memo_txt=" + val;
}`;
const FAKE_MEMO_SHA = createHash('sha256').update(FAKE_MEMO_FN, 'utf8').digest('hex');

const sixFieldScripts = [
  ['onAttn', 'i,course_seq,stu_pri_no,record_seq,cm_seq', 'udtAttn'],
  ['onFoPrg', 'i,course_seq,stu_pri_no,record_seq,cm_seq', 'udtPrg'],
  ['onFoHw', 'i,course_seq,stu_pri_no,record_seq,cm_seq', 'udtHw'],
  ['onFoMm', 'i,course_seq,stu_pri_no,record_seq,cm_seq', 'udtMemo'],
  ['setDailyTest', 'record_seq,cm_seq,count', 'SetDailyTest'],
  ['openHomeWorkRate', 'record_seq,cm_seq,count', 'SetHomeWorkRate'],
]
  .map(([name, args, selector]) => `function ${name}(${args}){request("/fixed?reqCmd=${selector}");}`)
  .join('\n') +
  '\nfunction onOpenDaysMain(student_pri_no){}\nfunction onDailyReport(report_seq,stu_pri_no,record_seq,cm_seq){}';

const popupScript = 'var g_param = "";\n$("#homework_confirm").click(function(){send("/fixed",g_param);});';
const optionHtml = Object.entries(journalHttp.JOURNAL_HTTP_SOURCE_CONTRACT.assessmentLabels)
  .flatMap(([field, values]) => Object.entries(values).map(([value, label]) => `<td><input name="${field}" value="${value}">${label}</td>`))
  .join('');

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'edu-ops-memo-write-'));
  chmodSync(d, 0o700);
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function escAttr(v: string): string {
  return v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
function escText(v: string): string {
  return v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

interface FakeRow {
  studentKey: string;
  studentName: string;
  courseKey: string;
  courseLabel: string;
  recordKey: string;
  membershipKey: string;
  memo: string;
  progress: string;
  homework: string;
  lessonMemo: string;
  attendance: string;
  dailyTest: string;
  homeworkRate: string;
}

function renderRealDayRecordPage(iso: string, rows: FakeRow[], groupId = '3', memoFn = FAKE_MEMO_FN): string {
  const headers = currentDayRecordColumns.headerRows!
    .map((row) => '<tr>' + row.map((c) => `<th colspan="${c.colSpan}" rowspan="${c.rowSpan}">${c.text}</th>`).join('') + '</tr>')
    .join('');
  const body = rows
    .map((r) => {
      const core = (name: string) => `${name}(0,${r.courseKey},${r.studentKey},${r.recordKey},${r.membershipKey})`;
      const cells = [
        `<a onclick="onOpenDaysMain(${r.studentKey})">${r.studentName}</a>`,
        r.courseLabel,
        `<textarea onfocusout="onFoStuMemo(0,${r.studentKey},${r.courseKey})">${escText(r.memo)}</textarea>`,
        PREV,
        'prev prog',
        `<a onclick="openHomeWorkRate(5400,${r.membershipKey},1)">${r.homeworkRate}</a><input name="h_homework_rate" type="hidden" value="${r.homeworkRate}">`,
        'prev memo',
        `<a onclick="onDailyReport(0,${r.studentKey},${r.recordKey},${r.membershipKey})">Report</a>`,
        `<select onchange="${core('onAttn')}"><option value="${r.attendance}" selected>${r.attendance}</option></select>`,
        `<a onclick="setDailyTest(${r.recordKey},${r.membershipKey},1)">${r.dailyTest}</a><input name="h_daily_test" type="hidden" value="${r.dailyTest}">`,
        `<input value="${escAttr(r.progress)}" onfocusout="${core('onFoPrg')}">`,
        `<input value="${escAttr(r.homework)}" onfocusout="${core('onFoHw')}">`,
        `<textarea onfocusout="${core('onFoMm')}">${escText(r.lessonMemo)}</textarea>`,
      ];
      return '<tr>' + cells.map((c) => `<td>${c}</td>`).join('') + '</tr>';
    })
    .join('');
  return (
    `<!doctype html><html><body>` +
    `<input name="std_date" value="${iso}">` +
    `<select name="grp_seq"><option value="${groupId}" selected>Group</option></select>` +
    `<input name="teacher_pri_no" value="${PRINCIPAL.teacherKey}">` +
    `<script>\n${sixFieldScripts}\n${memoFn}\n${popupScript}\n</script>` +
    `<table><tr>${optionHtml}</tr></table>` +
    `<table><thead>${headers}</thead><tbody>${body}</tbody></table>` +
    `</body></html>`
  );
}

interface HtmlWorld {
  rowsByDate: Record<string, FakeRow[]>;
  writes: { url: URL; method: string; params: [string, string][] }[];
  onMemoWrite?: (value: string, row: FakeRow) => 'apply' | 'lose' | { truncateTo: string };
}

function makeHtmlOpener(world: HtmlWorld): { opener: JournalOpener; restore: () => void } {
  const wireSpy = spyOn(journalHttp, 'assertJournalWireQualified').mockImplementation(() => {});
  const pinSpy = spyOn(journalHttp, 'journalMemoHandlerSha256').mockReturnValue(FAKE_MEMO_SHA);
  const transport: SourceTransport = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    const method = String(init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : '';
    const form = new URLSearchParams(body);
    if (url.pathname === '/c_login.jsp' || url.pathname === '/') {
      return new Response(LOGIN_HTML, { status: 200, headers: { 'Set-Cookie': ['JSESSIONID', 'syn'].join('=') + '; Path=/' } });
    }
    if (
      url.pathname === '/servlet/controller.login.LoginServlet' ||
      url.pathname === '/servlet/controller.coursemanage.CourseManageServlet' ||
      url.pathname === '/common/main.jsp' ||
      url.pathname.includes('MainFrame')
    ) {
      return new Response(PRINCIPAL_HTML, { status: 200 });
    }
    if (url.pathname === '/servlet/controller.cct.tutor.DayRecordServlet' && method === 'POST') {
      const ymd = form.get('std_ymd') ?? DATE.replaceAll('-', '');
      const iso = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
      const rows = world.rowsByDate[iso] ?? [];
      return new Response(renderRealDayRecordPage(iso, rows), { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    if (url.pathname === '/servlet/controller.cct.tutor.CourseScheduleServlet' && method === 'GET') {
      const recordKey = url.searchParams.get('record_seq') ?? '';
      let iso = recordKey === '5400' ? PREV : DATE;
      let row: FakeRow | undefined;
      for (const [d, list] of Object.entries(world.rowsByDate)) {
        const hit = list.find((r) => r.recordKey === recordKey);
        if (hit) {
          iso = d;
          row = hit;
          break;
        }
      }
      row ??= (world.rowsByDate[iso] ?? world.rowsByDate[DATE] ?? Object.values(world.rowsByDate).flat())[0]!;
      const xml =
        '<records><record>' +
        ['0', iso, row.courseKey, '0', row.studentName, '0', '0', '0', '0', '3', recordKey, row.studentKey, row.membershipKey].join('!') +
        '</record></records>';
      return new Response(xml, { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8' } });
    }
    if (url.pathname === '/servlet/controller.cct.tutor.DayRecordServlet' && method === 'GET') {
      const params = [...url.searchParams.entries()];
      world.writes.push({ url, method, params });
      const cmd = url.searchParams.get('reqCmd');
      if (cmd === 'udtStuMemo') {
        const sk = url.searchParams.get('stu_pri_no');
        const ck = url.searchParams.get('course_seq');
        const val = url.searchParams.get('stu_memo_txt') ?? '';
        const matchingRows = Object.values(world.rowsByDate).flat().filter((r) => r.studentKey === sk && r.courseKey === ck);
        const mode = world.onMemoWrite ? world.onMemoWrite(val, matchingRows[0]!) : 'apply';
        if (mode === 'lose') throw new Error('synthetic_transport_reset');
        const stored = typeof mode === 'object' ? mode.truncateTo : val;
        // A course memo appears on every lesson row of that pupil + course.
        for (const r of matchingRows) r.memo = stored;
        return new Response('ok', { status: 200 });
      }
      return new Response('unexpected', { status: 400 });
    }
    return new Response('not found', { status: 404 });
  };
  const opener: JournalOpener = async (rt, mode, fn) => {
    const client = new AcademyHttpClient(PRINCIPAL, transport);
    try {
      client.discoverDayRecordGroups = (async () => ({ groups: [{ groupId: '3' }] })) as never;
      const resolve = async (sel: { studentKey?: string; studentName?: string }) => ({
        studentKey: sel.studentKey ?? SK,
        studentName: sel.studentName ?? NAME,
      });
      return {
        value: await runInRequestMode(mode, () => fn(journalSessionOver(client as unknown as JournalSourcePort, rt, resolve))),
        lmsCalls: 0,
      };
    } finally {
      client.close();
    }
  };
  return {
    opener,
    restore: () => {
      wireSpy.mockRestore();
      pinSpy.mockRestore();
    },
  };
}

function baseRow(over: Partial<FakeRow> = {}): FakeRow {
  return {
    studentKey: SK,
    studentName: NAME,
    courseKey: COURSE_KEY,
    courseLabel: COURSE_LABEL,
    recordKey: '5501',
    membershipKey: '3101',
    memo: '',
    progress: 'Unit 1-1',
    homework: 'Page 1-2',
    lessonMemo: 'Note.',
    attendance: 'Y',
    dailyTest: '0',
    homeworkRate: '4',
    ...over,
  };
}

function cliOverrides(base: string, opener: JournalOpener, readers?: Partial<DraftReaders>, now: number | (() => number) = NOW): CliRuntimeOverrides {
  return {
    principal: PRINCIPAL,
    credential,
    now: typeof now === 'number' ? () => now : now,
    storeDir: join(base, 'store'),
    dailyrecord: {
      journal: opener,
      ...(readers ? { readers } : {}),
      ledgerPath: null,
      reprintRoot: null,
      ledgerRoot: join(base, 'ledger'),
      legacyStore: null,
    },
  };
}

function writeText(base: string, name: string, text: string): string {
  const p = join(base, name);
  writeFileSync(p, text, 'utf8');
  return p;
}

describe('studentMemo write command (edu-ops dailyrecord memo / apply / reconcile)', () => {
  test('MEMO_FIELD is separate from TEXT_FIELDS, CODE_FIELDS, DAILYRECORD_FIELDS, DAY_RECORD_HISTORY_FIELDS; delegate includes text-file', () => {
    expect(MEMO_FIELD).toBe('studentMemo');
    expect((TEXT_FIELDS as readonly string[]).includes(MEMO_FIELD)).toBe(false);
    expect((CODE_FIELDS as readonly string[]).includes(MEMO_FIELD)).toBe(false);
    expect((DAILYRECORD_FIELDS as readonly string[]).includes(MEMO_FIELD)).toBe(false);
    expect((DAY_RECORD_HISTORY_FIELDS as readonly string[]).includes(MEMO_FIELD)).toBe(false);
    expect(DAILYRECORD_FIELDS).toHaveLength(6);
    expect(DAY_RECORD_HISTORY_FIELDS).toHaveLength(6);

    expect(prepareWorkerArgs(['dailyrecord', 'memo', SK, '--text-file', 'memo.txt'], '/var/lib/academy-read/edu-ops/files')).toEqual([
      'dailyrecord',
      'memo',
      SK,
      '--text-file',
      '/var/lib/academy-read/edu-ops/files/memo.txt',
    ]);
    expect(() => prepareWorkerArgs(['dailyrecord', 'memo', SK, '--text-file', '/root/secret.txt'], '/var/lib/academy-read/edu-ops/files')).toThrow();
  });

  test('help covers dailyrecord memo', async () => {
    const top = await runCli(['dailyrecord', '--help']);
    expect(top.exitCode).toBe(EXIT_OK);
    expect(top.stdout).toContain('memo');
    const sub = await runCli(['dailyrecord', 'memo', '--help']);
    expect(sub.exitCode).toBe(EXIT_OK);
    expect(sub.stdout).toContain('--text-file');
    expect(sub.stdout).toContain('--clear');
    expect(sub.stdout).toContain('--undo');
  });

  test('refuses missing selector, bad date, missing or multiple mode flags, unreadable/empty/too-long/multiline/control text, unchanged', async () => {
    const dir = tmp();
    const world: HtmlWorld = { rowsByDate: { [DATE]: [baseRow({ memo: 'existing note' })] }, writes: [] };
    const { opener, restore } = makeHtmlOpener(world);
    try {
      const ov = cliOverrides(dir, opener);
      const tf = writeText(dir, 'ok.txt', 'new note');

      const noSel = await runCli(['dailyrecord', 'memo', '--clear', '--out', join(dir, 'p0.json')], ov);
      expect(noSel.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(noSel.stdout).reasonCode).toBe('student_selector_required');

      const badDate = await runCli(['dailyrecord', 'memo', SK, '--date', 'bad', '--clear', '--out', join(dir, 'p1.json')], ov);
      expect(badDate.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(badDate.stdout).reasonCode).toBe('date_invalid');

      const noMode = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--out', join(dir, 'p2.json')], ov);
      expect(noMode.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(noMode.stdout).reasonCode).toBe('memo_mode_required');

      for (const extra of [
        ['--text-file', tf, '--clear'],
        ['--clear', '--undo', 'a'.repeat(64)],
        ['--text-file', tf, '--undo', 'a'.repeat(64)],
      ]) {
        const res = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, ...extra, '--out', join(dir, 'pm.json')], ov);
        expect(res.exitCode).toBe(EXIT_REFUSED);
        expect(JSON.parse(res.stdout).reasonCode).toBe('memo_mode_required');
      }

      const missing = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', join(dir, 'missing.txt'), '--out', join(dir, 'p3.json')], ov);
      expect(missing.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(missing.stdout).reasonCode).toBe('memo_text_unreadable');

      const empty = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', writeText(dir, 'empty.txt', '   \n\t  '), '--out', join(dir, 'p4.json')], ov);
      expect(empty.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(empty.stdout).reasonCode).toBe('memo_text_empty');
      expect(empty.stdout).toContain('--clear');

      const tooLong = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', writeText(dir, 'long.txt', '가'.repeat(201)), '--out', join(dir, 'p5.json')], ov);
      expect(tooLong.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(tooLong.stdout).reasonCode).toBe('memo_text_too_long');

      for (const [label, bad] of [['lf', 'a\nb'], ['cr', 'a\rb'], ['tab', 'a\tb'], ['nul', 'a\u0000b'], ['del', 'a\u007fb']] as const) {
        const res = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', writeText(dir, `${label}.txt`, bad), '--out', join(dir, `ps-${label}.json`)], ov);
        expect(res.exitCode).toBe(EXIT_REFUSED);
        expect(JSON.parse(res.stdout).reasonCode).toBe('memo_single_line');
      }

      const same = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', writeText(dir, 'same.txt', '  existing note \n'), '--out', join(dir, 'p6.json')], ov);
      expect(same.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(same.stdout).reasonCode).toBe('memo_unchanged');

      // Clearing when already empty is memo_unchanged.
      world.rowsByDate[DATE]![0]!.memo = '';
      const clearEmpty = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--clear', '--out', join(dir, 'p7.json')], ov);
      expect(clearEmpty.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(clearEmpty.stdout).reasonCode).toBe('memo_unchanged');

      // Lesson writing rules do NOT apply (no "- ", banned word 채점, N문제, old date, exactly 400 units).
      const ruleBreaking = '채점 3문제 12월 3일 ' + '가'.repeat(187); // <= 400 units
      const allowed = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', writeText(dir, 'free.txt', `  ${ruleBreaking}\n`), '--out', join(dir, 'p-free.json')], ov);
      expect(allowed.exitCode).toBe(EXIT_OK);
      expect(JSON.parse(allowed.stdout).data.after).toBe(ruleBreaking);
      expect(world.writes).toHaveLength(0);
    } finally {
      restore();
    }
  });

  test('no row or two rows on the date refuses with message saying pass another lesson date', async () => {
    const dir = tmp();
    const world: HtmlWorld = {
      rowsByDate: {
        [DATE]: [],
        [DATE_2]: [baseRow({ recordKey: '5501' }), baseRow({ recordKey: '5502' })],
      },
      writes: [],
    };
    const { opener, restore } = makeHtmlOpener(world);
    try {
      const ov = cliOverrides(dir, opener);
      const tf = writeText(dir, 'memo.txt', 'single line note');

      const none = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', tf, '--out', join(dir, 'none.json')], ov);
      expect(none.exitCode).toBe(EXIT_REFUSED);
      expect(none.stdout).toContain('pass another lesson date');

      const two = await runCli(['dailyrecord', 'memo', SK, '--date', DATE_2, '--text-file', tf, '--out', join(dir, 'two.json')], ov);
      expect(two.exitCode).toBe(EXIT_REFUSED);
      expect(two.stdout).toContain('pass another lesson date');
    } finally {
      restore();
    }
  });

  test('draft reads only journal ({memo:true}) with zero lesson fact readers; full draft -> apply -> readback with exact GET wire order and no memory/alimtalk commands', async () => {
    const dir = tmp();
    const world: HtmlWorld = {
      rowsByDate: {
        [DATE]: [baseRow({ memo: '' })],
        [DATE_2]: [baseRow({ recordKey: '5502', memo: '' })],
      },
      writes: [],
    };
    const { opener, restore } = makeHtmlOpener(world);
    let readerCalls = 0;
    const forbiddenReaders: Partial<DraftReaders> = {
      readAssessments: (async () => (readerCalls++, {})) as unknown as DraftReaders['readAssessments'],
      readStudent: (async () => (readerCalls++, {})) as unknown as DraftReaders['readStudent'],
      readDailyRecord: (async () => (readerCalls++, {})) as unknown as DraftReaders['readDailyRecord'],
      readPrestudy: (async () => (readerCalls++, {})) as unknown as DraftReaders['readPrestudy'],
    };
    try {
      const ov = cliOverrides(dir, opener, forbiddenReaders);
      const planPath = join(dir, 'memo-plan.json');
      const tf = writeText(dir, 'memo.txt', '한글 지속 사항 메모');
      const draftRes = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', tf, '--out', planPath], ov);
      expect(draftRes.exitCode).toBe(EXIT_OK);
      expect(readerCalls).toBe(0);
      expect(world.writes).toHaveLength(0);

      const receipt = JSON.parse(draftRes.stdout).data;
      expect(receipt).toMatchObject({
        studentKey: SK,
        studentName: NAME,
        courseKey: COURSE_KEY,
        course: COURSE_LABEL,
        before: '',
        after: '한글 지속 사항 메모',
        mode: 'set',
        scopeNote: MEMO_SCOPE_NOTE,
        flags: [],
      });
      expect(receipt.planSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(Date.parse(receipt.expiresAt) - NOW).toBe(15 * 60 * 1000);

      const plan = JSON.parse(readFileSync(planPath, 'utf8')) as DailyRecordDraft;
      expect(plan.schema).toBe(DRAFT_SCHEMA);
      expect(plan.changes).toEqual([
        {
          field: MEMO_FIELD,
          before: '',
          after: '한글 지속 사항 메모',
          effectRecordKey: COURSE_KEY,
          source: 'teacher_notes',
        },
      ]);

      // Apply mutates nothing in the six lesson fields; even if all six change before apply, memo apply succeeds (skips 6-field drift and untouched checks).
      world.rowsByDate[DATE]![0]!.progress = 'CHANGED PROGRESS';
      world.rowsByDate[DATE]![0]!.homework = 'CHANGED HOMEWORK';
      world.rowsByDate[DATE]![0]!.lessonMemo = 'CHANGED LESSON MEMO';
      world.rowsByDate[DATE]![0]!.attendance = 'L';
      world.rowsByDate[DATE]![0]!.dailyTest = '9';
      world.rowsByDate[DATE]![0]!.homeworkRate = '2';

      const applyRes = await runCli(['dailyrecord', 'apply', '--plan', planPath, '--approve', plan.planSha256], ov);
      expect(applyRes.exitCode).toBe(EXIT_OK);
      const applyData = JSON.parse(applyRes.stdout).data;
      expect(applyData.status).toBe('saved');
      expect(applyData.courseKey).toBe(COURSE_KEY);
      expect(applyData.unchangedFieldsChanged).toBeUndefined();
      expect(applyData.memory).toBeUndefined();
      expect(applyData.next).toBeUndefined();
      expect(applyData.note).toBe(MEMO_RELOAD_NOTE);
      expect(applyRes.stdout).not.toContain('edu-academy-memory');
      expect(applyRes.stdout).not.toContain('alimtalk');

      // Exact wire contract: GET DayRecordServlet with exact param order, no record_seq or cm_seq.
      expect(world.writes).toHaveLength(1);
      const sent = world.writes[0]!;
      expect(sent.method).toBe('GET');
      expect(sent.url.pathname).toBe('/servlet/controller.cct.tutor.DayRecordServlet');
      expect(sent.params.map(([k]) => k)).toEqual(['reqCmd', 'stu_memo_txt', 'stu_pri_no', 'tut_pri_no', 'course_seq', 'dummy']);
      expect(sent.url.searchParams.get('reqCmd')).toBe('udtStuMemo');
      expect(sent.url.searchParams.get('stu_memo_txt')).toBe('한글 지속 사항 메모');
      expect(sent.url.searchParams.get('stu_pri_no')).toBe(SK);
      expect(sent.url.searchParams.get('tut_pri_no')).toBe(PRINCIPAL.teacherKey);
      expect(sent.url.searchParams.get('course_seq')).toBe(COURSE_KEY);
      expect(sent.url.searchParams.has('record_seq')).toBe(false);
      expect(sent.url.searchParams.has('cm_seq')).toBe(false);

      // Approval record stores memo { courseKey, before, after }.
      const approvalRecord = JSON.parse(readFileSync(join(dir, 'ledger', 'approvals', plan.planSha256 + '.json'), 'utf8'));
      expect(approvalRecord.schema).toBe(DAILYRECORD_APPROVAL_SCHEMA);
      expect(approvalRecord.memo).toEqual({ courseKey: COURSE_KEY, before: '', after: '한글 지속 사항 메모' });

      // Clear sends empty stu_memo_txt and flags old_text_not_kept.
      const clearPath = join(dir, 'clear-plan.json');
      const clearDraft = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--clear', '--out', clearPath], ov);
      expect(clearDraft.exitCode).toBe(EXIT_OK);
      const clearReceipt = JSON.parse(clearDraft.stdout).data;
      expect(clearReceipt.mode).toBe('clear');
      expect(clearReceipt.flags).toContain('old_text_not_kept');
      const clearApply = await runCli(['dailyrecord', 'apply', '--plan', clearPath, '--approve', clearReceipt.planSha256], ov);
      expect(clearApply.exitCode).toBe(EXIT_OK);
      expect(world.writes).toHaveLength(2);
      expect(world.writes[1]!.url.searchParams.has('stu_memo_txt')).toBe(true);
      expect(world.writes[1]!.url.searchParams.get('stu_memo_txt')).toBe('');
      expect(world.rowsByDate[DATE]![0]!.memo).toBe('');
    } finally {
      restore();
    }
  });

  test('drift on old memo or course refuses apply; tampered text breaks sha; mixed memo+lesson plan refused', async () => {
    const dir = tmp();
    const world: HtmlWorld = { rowsByDate: { [DATE]: [baseRow({ memo: 'original memo' })] }, writes: [] };
    const { opener, restore } = makeHtmlOpener(world);
    try {
      const ov = cliOverrides(dir, opener);
      const planPath = join(dir, 'p.json');
      const res = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', writeText(dir, 'n.txt', 'original memo plus'), '--out', planPath], ov);
      expect(res.exitCode).toBe(EXIT_OK);
      const plan = JSON.parse(readFileSync(planPath, 'utf8')) as DailyRecordDraft;
      expect(plan.memo!.mode).toBe('replace');
      expect(plan.memo!.flags).toEqual([]);

      // Tampering text breaks planSha256.
      const tamperedPath = join(dir, 'tampered.json');
      const tampered = structuredClone(plan);
      tampered.changes[0]!.after = 'tampered text';
      writeFileSync(tamperedPath, JSON.stringify(tampered));
      const tamperedRes = await runCli(['dailyrecord', 'apply', '--plan', tamperedPath, '--approve', plan.planSha256], ov);
      expect(tamperedRes.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(tamperedRes.stdout).reasonCode).toBe('approval_plan_mismatch');

      // Mixing memo with a lesson field is refused on apply and reconcile.
      const mixedPath = join(dir, 'mixed.json');
      const mixed = structuredClone(plan);
      mixed.changes.push({ field: 'progress', before: '', after: '- x', effectRecordKey: '5501', source: 'teacher_notes' });
      mixed.planSha256 = draftSha256(mixed);
      writeFileSync(mixedPath, JSON.stringify(mixed));
      const mixedApply = await runCli(['dailyrecord', 'apply', '--plan', mixedPath, '--approve', mixed.planSha256], ov);
      expect(mixedApply.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(mixedApply.stdout).reasonCode).toBe('memo_mixed_with_lesson_field');
      const mixedRec = await runCli(['dailyrecord', 'reconcile', '--plan', mixedPath], ov);
      expect(mixedRec.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(mixedRec.stdout).reasonCode).toBe('memo_mixed_with_lesson_field');

      // Drift on old memo refuses apply with 0 writes.
      world.rowsByDate[DATE]![0]!.memo = 'changed elsewhere';
      const driftMemo = await runCli(['dailyrecord', 'apply', '--plan', planPath, '--approve', plan.planSha256], ov);
      expect(driftMemo.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(driftMemo.stdout).reasonCode).toBe('dailyrecord_drift');
      expect(world.writes).toHaveLength(0);

      // Drift on courseKey refuses apply with 0 writes.
      world.rowsByDate[DATE]![0]!.memo = 'original memo';
      world.rowsByDate[DATE]![0]!.courseKey = OTHER_COURSE_KEY;
      const driftCourse = await runCli(['dailyrecord', 'apply', '--plan', planPath, '--approve', plan.planSha256], ov);
      expect(driftCourse.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(driftCourse.stdout).reasonCode).toBe('dailyrecord_drift');
      expect(world.writes).toHaveLength(0);
    } finally {
      restore();
    }
  });

  test('uncertain save blocks another lesson date (pupil + field + course), reconcile has no memory/alimtalk command, resolve settles it', async () => {
    const dir = tmp();
    const world: HtmlWorld = {
      rowsByDate: {
        [DATE]: [baseRow({ recordKey: '5501', memo: 'before' })],
        [DATE_2]: [baseRow({ recordKey: '5502', memo: 'before' })],
      },
      writes: [],
      onMemoWrite: () => 'lose',
    };
    const { opener, restore } = makeHtmlOpener(world);
    try {
      const ov = cliOverrides(dir, opener);
      const p1 = join(dir, 'p1.json');
      const d1 = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', writeText(dir, 'm1.txt', 'after'), '--out', p1], ov);
      expect(d1.exitCode).toBe(EXIT_OK);
      const sha1 = JSON.parse(d1.stdout).data.planSha256 as string;

      const a1 = await runCli(['dailyrecord', 'apply', '--plan', p1, '--approve', sha1], ov);
      expect(a1.exitCode).toBe(EXIT_UNAVAILABLE);
      expect(JSON.parse(a1.stdout).data.status).toBe('unverified');
      expect(existsSync(attemptPath(join(dir, 'ledger'), SK, MEMO_FIELD, COURSE_KEY))).toBe(true);

      // A second plan drafted from ANOTHER lesson date for the same pupil + course is blocked by the open attempt.
      const p2 = join(dir, 'p2.json');
      const d2 = await runCli(['dailyrecord', 'memo', SK, '--date', DATE_2, '--text-file', writeText(dir, 'm2.txt', 'after 2'), '--out', p2], ov);
      expect(d2.exitCode).toBe(EXIT_OK);
      const sha2 = JSON.parse(d2.stdout).data.planSha256 as string;
      const a2 = await runCli(['dailyrecord', 'apply', '--plan', p2, '--approve', sha2], ov);
      expect(a2.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(a2.stdout).reasonCode).toBe('dailyrecord_attempt_unsettled');

      // Reconcile while uncertain and value still old -> unsettled with resolutionSha256, no memory/alimtalk.
      const r1 = await runCli(['dailyrecord', 'reconcile', '--plan', p1], ov);
      expect(r1.exitCode).toBe(EXIT_OK);
      const r1Data = JSON.parse(r1.stdout).data;
      expect(r1Data.fields[0].outcome).toBe('unsettled');
      expect(r1.stdout).not.toContain('edu-academy-memory');
      expect(r1.stdout).not.toContain('alimtalk');

      // Teacher resolution settles it.
      const resSha = r1Data.fields[0].resolutionSha256 as string;
      const resolved = await runCli(['dailyrecord', 'reconcile', '--plan', p1, '--resolve', MEMO_FIELD, '--teacher-confirmed', 'not_persisted', '--approve', resSha], ov);
      expect(resolved.exitCode).toBe(EXIT_OK);

      // Now if a subsequent uncertain save landed, reconcile classifies persisted with reload note and no memory/alimtalk.
      world.onMemoWrite = () => 'lose';
      const p3 = join(dir, 'p3.json');
      const d3 = await runCli(['dailyrecord', 'memo', SK, '--date', DATE_2, '--text-file', writeText(dir, 'm3.txt', 'after 3'), '--out', p3], ov);
      const sha3 = JSON.parse(d3.stdout).data.planSha256 as string;
      const a3 = await runCli(['dailyrecord', 'apply', '--plan', p3, '--approve', sha3], ov);
      expect(a3.exitCode).toBe(EXIT_UNAVAILABLE);
      world.rowsByDate[DATE]![0]!.memo = 'after 3';
      world.rowsByDate[DATE_2]![0]!.memo = 'after 3';
      const r3 = await runCli(['dailyrecord', 'reconcile', '--plan', p3], ov);
      expect(r3.exitCode).toBe(EXIT_OK);
      const r3Data = JSON.parse(r3.stdout).data;
      expect(r3Data.fields[0].outcome).toBe('persisted');
      expect(r3Data.nextAction).toContain(MEMO_RELOAD_NOTE);
      expect(r3.stdout).not.toContain('edu-academy-memory');
      expect(r3.stdout).not.toContain('alimtalk');
    } finally {
      restore();
    }
  });

  test('--format table prints both memo texts whole and exact, with and without --out; reconcile prints its whole approval sha', async () => {
    const dir = tmp();
    const old = 'first | line\nsecond\u{2028}' + '가'.repeat(150) + ' END_OF_OLD ';
    const text = '나'.repeat(150) + ' | END_OF_NEW';
    const world: HtmlWorld = { rowsByDate: { [DATE]: [baseRow({ memo: old })] }, writes: [], onMemoWrite: () => 'lose' };
    const { opener, restore } = makeHtmlOpener(world);
    try {
      const ov = cliOverrides(dir, opener);
      const tf = writeText(dir, 'new.txt', text);
      const plan = join(dir, 'p.json');
      const field = (stdout: string, name: string): unknown => {
        const line = stdout.split('\n').find((l) => l.startsWith('- ' + name + ': '));
        expect(line).toBeDefined();
        return JSON.parse(line!.slice(name.length + 4));
      };
      const receipt = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', tf, '--out', plan, '--format', 'table'], ov);
      expect(receipt.exitCode).toBe(EXIT_OK);
      expect(field(receipt.stdout, 'before')).toBe(old);
      expect(field(receipt.stdout, 'after')).toBe(text);
      expect(receipt.stdout).not.toContain('\u{2028}');
      const sha = field(receipt.stdout, 'planSha256') as string;
      expect(JSON.stringify(field(receipt.stdout, 'next'))).toContain('--approve ' + sha);

      const full = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', tf, '--format', 'table'], ov);
      expect(full.exitCode).toBe(EXIT_OK);
      expect(field(full.stdout, 'memo')).toMatchObject({ before: old, after: text });

      // An uncertain save: the table of reconcile carries the sha that the teacher's resolution needs.
      await runCli(['dailyrecord', 'apply', '--plan', plan, '--approve', sha], ov);
      const rec = await runCli(['dailyrecord', 'reconcile', '--plan', plan, '--format', 'table'], ov);
      expect(rec.exitCode).toBe(EXIT_OK);
      const fields = field(rec.stdout, 'fields') as { outcome: string; resolutionSha256: string }[];
      expect(fields[0]!.outcome).toBe('unsettled');
      expect(fields[0]!.resolutionSha256).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      restore();
    }
  });

  test('the draft says beforehand that an old text over 2000 units cannot be put back', async () => {
    const dir = tmp();
    const world: HtmlWorld = { rowsByDate: { [DATE]: [baseRow({ memo: 'a'.repeat(2001) })] }, writes: [] };
    const { opener, restore } = makeHtmlOpener(world);
    try {
      const flags = async (name: string): Promise<string[]> => {
        const res = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--clear', '--out', join(dir, name)], cliOverrides(dir, opener));
        expect(res.exitCode).toBe(EXIT_OK);
        return JSON.parse(res.stdout).data.flags;
      };
      expect(await flags('over.json')).toContain('undo_not_possible');
      world.rowsByDate[DATE]![0]!.memo = 'a'.repeat(2000);
      expect(await flags('at.json')).not.toContain('undo_not_possible');
    } finally {
      restore();
    }
  });

  test('undo restores after a save the server cut short, and restores multiline >400-unit text byte for byte', async () => {
    const dir = tmp();
    const multilineOld = '  line one\nline two\n  ' + '가'.repeat(250) + '  ';
    const world: HtmlWorld = {
      rowsByDate: { [DATE]: [baseRow({ memo: multilineOld })] },
      writes: [],
      onMemoWrite: () => ({ truncateTo: 'short' }),
    };
    const { opener, restore } = makeHtmlOpener(world);
    try {
      const ov = cliOverrides(dir, opener);
      // Plan 1 replaces multilineOld with 'shortened value', server cuts short to 'short'.
      const p1 = join(dir, 'p1.json');
      const d1 = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--text-file', writeText(dir, 'm1.txt', 'shortened value'), '--out', p1], ov);
      expect(d1.exitCode).toBe(EXIT_OK);
      const d1Data = JSON.parse(d1.stdout).data;
      expect(d1Data.flags).toContain('old_text_multiline');
      expect(d1Data.flags).toContain('old_text_not_kept');
      expect(d1Data.before).toBe(multilineOld);
      const sha1 = d1Data.planSha256 as string;

      const a1 = await runCli(['dailyrecord', 'apply', '--plan', p1, '--approve', sha1], ov);
      expect(a1.exitCode).toBe(EXIT_UNAVAILABLE);
      expect(JSON.parse(a1.stdout).data.status).toBe('unverified');

      // Reconcile settles the returned-but-truncated save as conflict.
      const r1 = await runCli(['dailyrecord', 'reconcile', '--plan', p1], ov);
      expect(r1.exitCode).toBe(EXIT_OK);
      expect(JSON.parse(r1.stdout).data.fields[0].outcome).toBe('conflict');

      // Undo refuses unknown sha, malformed sha, wrong pupil, and wrong course.
      const badSha = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--undo', 'not-a-sha', '--out', join(dir, 'u-bad.json')], ov);
      expect(badSha.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(badSha.stdout).reasonCode).toBe('memo_undo_not_found');

      const unknownSha = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--undo', 'f'.repeat(64), '--out', join(dir, 'u-unk.json')], ov);
      expect(unknownSha.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(unknownSha.stdout).reasonCode).toBe('memo_undo_not_found');

      world.rowsByDate[DATE] = [baseRow({ studentKey: OTHER_SK, courseKey: COURSE_KEY, memo: 'short' })];
      const wrongPupil = await runCli(['dailyrecord', 'memo', OTHER_SK, '--date', DATE, '--undo', sha1, '--out', join(dir, 'u-p.json')], ov);
      expect(wrongPupil.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(wrongPupil.stdout).reasonCode).toBe('memo_undo_target_mismatch');

      world.rowsByDate[DATE] = [baseRow({ studentKey: SK, courseKey: OTHER_COURSE_KEY, memo: 'short' })];
      const wrongCourse = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--undo', sha1, '--out', join(dir, 'u-c.json')], ov);
      expect(wrongCourse.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(wrongCourse.stdout).reasonCode).toBe('memo_undo_target_mismatch');

      // Restore row to truncated state and undo byte for byte (exempt from single-line/400-unit rules).
      world.rowsByDate[DATE] = [baseRow({ studentKey: SK, courseKey: COURSE_KEY, memo: 'short' })];
      world.onMemoWrite = undefined;
      const uPath = join(dir, 'undo.json');
      const uDraft = await runCli(['dailyrecord', 'memo', SK, '--date', DATE, '--undo', sha1, '--out', uPath], ov);
      expect(uDraft.exitCode).toBe(EXIT_OK);
      const uData = JSON.parse(uDraft.stdout).data;
      expect(uData.mode).toBe('undo');
      expect(uData.restores).toBe(sha1);
      expect(uData.before).toBe('short');
      expect(uData.after).toBe(multilineOld);
      expect(uData.flags).toContain('old_text_not_kept');
      expect(uData.flags).toContain('changed_since_that_save');
      expect(uData.flags).not.toContain('undo_not_possible');
      expect(uData.planSha256).not.toBe(sha1);

      const uApply = await runCli(['dailyrecord', 'apply', '--plan', uPath, '--approve', uData.planSha256], ov);
      expect(uApply.exitCode).toBe(EXIT_OK);
      expect(JSON.parse(uApply.stdout).data.status).toBe('saved');
      expect(world.rowsByDate[DATE]![0]!.memo).toBe(multilineOld);
    } finally {
      restore();
    }
  });

  test('lesson plan apply and reconcile still print memory and alimtalk commands', async () => {
    const dir = tmp();
    const stateFields: Record<string, string> = {
      progress: '',
      homework: '',
      lessonMemo: '',
      attendance: '',
      dailyTestAssessment: '-1',
      previousHomeworkAssessment: '-1',
    };
    const fakePort = {
      authenticate: async () => {},
      discoverDayRecordGroups: async () => ({ groups: [{ groupId: '3' }] }),
      execute: async (input: { date: string }) => ({
        dayRecords: [
          {
            studentName: NAME,
            date: input.date,
            groupId: '3',
            teacherKey: PRINCIPAL.teacherKey,
            studentKey: SK,
            courseKey: COURSE_KEY,
            recordKey: input.date === DATE ? '5501' : '5400',
            membershipKey: '3101',
            fields: { ...stateFields },
          },
        ],
      }),
      journalState: async () => ({
        target: { studentName: NAME, date: DATE, groupId: '3', teacherKey: PRINCIPAL.teacherKey, studentKey: SK, courseKey: COURSE_KEY, recordKey: '5501', membershipKey: '3101' },
        fields: { ...stateFields },
        previousRecordKey: '5400',
        previousDate: PREV,
        wireDigest: 'a'.repeat(64),
      }),
      applyJournalAction: async (action: journalHttp.JournalHttpAction, admission: journalHttp.JournalHttpAdmission) =>
        journalHttp.applyJournalHttpAction(action, {
          ...admission,
          read: async () => ({
            target: action.target,
            fields: { ...stateFields },
            previousRecordKey: '5400',
            previousDate: PREV,
            wireDigest: 'a'.repeat(64),
          }),
          write: async (a) => {
            stateFields[a.field] = a.after;
          },
        }),
      close: () => {},
    } as unknown as JournalSourcePort;
    const lessonOpener: JournalOpener = async (rt, _mode, fn) => ({
      value: await fn(journalSessionOver(fakePort, rt, async () => ({ studentKey: SK, studentName: NAME }))),
      lmsCalls: 0,
    });
    const lessonReaders: Partial<DraftReaders> = {
      readAssessments: (async () => ({ data: { student: { studentKey: SK }, results: [] }, cache: { tier: 'tier1_watermark', hit: false, source: 'lms_live', lmsCalls: 1, latencyMs: 1 } })) as unknown as DraftReaders['readAssessments'],
      readStudent: (async () => ({ data: { courses: [] }, cache: { tier: 'tier1_watermark', hit: false, source: 'lms_live', lmsCalls: 1, latencyMs: 1 } })) as unknown as DraftReaders['readStudent'],
      readDailyRecord: (async () => ({ data: { records: [] }, cache: { tier: 'tier1_watermark', hit: false, source: 'lms_live', lmsCalls: 1, latencyMs: 1 } })) as unknown as DraftReaders['readDailyRecord'],
      readPrestudy: (async () => ({ data: { completed: [] }, cache: { tier: 'tier1_watermark', hit: false, source: 'lms_live', lmsCalls: 1, latencyMs: 1 } })) as unknown as DraftReaders['readPrestudy'],
    };
    const ov = cliOverrides(dir, lessonOpener, lessonReaders);
    const notesPath = writeText(dir, 'notes.txt', '[lessonMemo]\n- 다음 주에 복습을 진행합니다.\n[codes]\nattendance = Y\n');
    const planPath = join(dir, 'lesson.json');
    const dr = await runCli(['dailyrecord', 'draft', SK, '--date', DATE, '--teacher-notes', notesPath, '--out', planPath], ov);
    expect(dr.exitCode).toBe(EXIT_OK);
    const sha = JSON.parse(dr.stdout).data.planSha256 as string;

    const ap = await runCli(['dailyrecord', 'apply', '--plan', planPath, '--approve', sha], ov);
    expect(ap.exitCode).toBe(EXIT_OK);
    const apData = JSON.parse(ap.stdout).data;
    expect(apData.memory).toContain('edu-academy-memory observed');
    expect(apData.next.command).toContain('edu-ops alimtalk plan');

    const rc = await runCli(['dailyrecord', 'reconcile', '--plan', planPath], ov);
    expect(rc.exitCode).toBe(EXIT_OK);
    const rcData = JSON.parse(rc.stdout).data;
    expect(rcData.nextAction).toContain('edu-academy-memory observed');
    expect(rcData.nextAction).toContain('edu-ops alimtalk plan');
  });
});
