import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { SourceTransport } from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { AcademyReadCache } from '../src/cache.ts';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import { runDailyRecordDraft, type DraftReaders, type JournalOpener } from '../src/dailyrecord-g3.ts';
import { readStudent, type ReaderRuntime } from '../src/readers.ts';
import { loadDefaultTextbookIndex, pinnedBookOfCode, resolveCourse } from '../src/textbook-toc.ts';
import {
  allLmsStructures,
  buildFromUnits,
  buildLmsStructureIndex,
  findPaper,
  lineOf,
  loadLmsStructures,
  mergePapers,
  numberUnits,
  parseUnitName,
  sectionsOf,
  splitJoinedUnit,
  storeUnitList,
  unitCodeOf,
  unitLabelOf,
  type LmsStructureRecord,
} from '../src/textbook-structure-lms.ts';

// The data file holds invented books only; the facts of the real ones are checked at an installation (scripts/check-real-books.ts). Every student, course, unit and paper key of the fixtures below is invented.
const DATA = resolve(import.meta.dir, '../data/textbook-structure-lms.json');
const records = loadLmsStructures();
const index = loadDefaultTextbookIndex();
const byCourse = (key: string): LmsStructureRecord => records.find((r) => r.courseKeys.includes(key))!;
const fromServer = records.filter((r) => r.pinnedFilename === null);
const known = records.filter((r) => r.pinnedFilename !== null);
const compact = (s: string) => s.normalize('NFKC').replace(/[\s·,()[\].×÷＋+\-~∼－]/g, '');
/** One entry for each server unit: two printed units can share one. */
const serverUnits = (r: LmsStructureRecord) => [...new Map(r.units.map((u) => [u.sunitKey, u])).values()];
const resolveWith = (q: Parameters<typeof resolveCourse>[0], all = records) => resolveCourse(q, { index, file: records, all });

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const NOW = Date.parse('2031-03-10T09:00:00+09:00');
const LOGIN_HTML =
  '<form id="loginForm" name="loginForm" method="post">' +
  ['p_process', 'p_prino', 'p_groupno', 'userpwd', 'userid', 'cf_pc', 'cf_user', 'autoLoginCheck', 'autoLoginKey'].map((n) => '<input name="' + n + '">').join('') +
  '</form><script>document.loginForm.action = "/servlet/controller.login.LoginServlet"; document.loginForm.p_process.value = "c_login";</script>';
const PRINCIPAL_HTML =
  '<a href="/logout">Synthetic Teacher- [로그아웃]</a><form name="userForm"><input name="pri_no" value="99001"></form>' +
  '<form name="form1"><input name="g_pri_no" value="99001"><input name="g_clg_no" value="88001"><input name="g_mem_type" value="teacher"></form>';
const credential = () => ({ username: 'synthetic-teacher', password: ['syn', 'pw'].join('-') });
const PRINCIPAL = { teacherLabel: 'Synthetic Teacher', teacherKey: '99001', collegeKey: '88001' };
function runtime(): ReaderRuntime & { storeDir: string } {
  const storeDir = mkdtempSync(join(tmpdir(), 'edu-structure-'));
  dirs.push(storeDir);
  return {
    storeDir,
    cache: new AcademyReadCache({ storeDir, ontRunner: null, now: () => NOW }),
    principal: PRINCIPAL,
    credential,
    sessionCache: null,
    noSessionCache: true,
  };
}

/** An invented course of an invented book: two chapters, a repeated number in the second, papers as this student has them. */
const unitList = (bookCode: string, papers: Record<string, number>, over: Record<string, unknown> = {}) => ({
  courseKey: '3001',
  courseName: '초9-1 발전 v1',
  userSunitList: [
    { bunit_key: 11, bunit_order: 1, bunit_name: '01. 가나', sunit_key: 101, sunit_order: 1, sunit_name: '1-1. 가~2. 나', book_code: bookCode },
    { bunit_key: 12, bunit_order: 2, bunit_name: '02. 다라', sunit_key: 102, sunit_order: 1, sunit_name: '2-1. 다', book_code: bookCode },
    { bunit_key: 12, bunit_order: 2, bunit_name: '02. 다라', sunit_key: 103, sunit_order: 2, sunit_name: '2-1. 라', book_code: bookCode },
  ],
  userStepList: [101, 102, 103].flatMap((sunit_key) => [
    { sunit_key, step_no: 1, step_name: '개념정복', step_type: 1, step_data: 7 },
    { sunit_key, step_no: 2, step_name: '필수예제', step_type: 4, step_data: papers[sunit_key + ':2'] ?? 0, step_result: 3, step_datetime: '2031-03-09 10:00:00', user_key: '77001' },
    { sunit_key, step_no: 3, step_name: '유형  다지기', step_type: 4, step_data: papers[sunit_key + ':3'] ?? 0 },
    { sunit_key, step_no: 4, step_name: '평가클리닉', step_type: 5, step_data: 0 },
    { sunit_key, step_no: 5, step_name: '-', step_type: 4, step_data: 0 },
  ]),
  ...over,
});

describe('edu_ops_r3e_structure_data: the structures of the server by book code', () => {
  test('edu_ops_r3e: 14 books with 14 codes, 9 without and 5 with a pinned record of the same cover code', () => {
    expect(records.length).toBe(14);
    expect(new Set(records.map((r) => r.bookCode)).size).toBe(14);
    expect(new Set(records.flatMap((r) => r.courseKeys)).size).toBe(14);
    expect(records.map((r) => r.bookCode)).toEqual(records.map((r) => r.bookCode).sort());
    expect([fromServer.length, known.length]).toEqual([9, 5]);
    for (const r of known) expect(pinnedBookOfCode(r.bookCode, index)?.filename).toBe(r.pinnedFilename!);
    for (const r of fromServer) expect(pinnedBookOfCode(r.bookCode, index)).toBeNull();
  });
  test('edu_ops_r3e: 65 server units (28 + 37), and 31 units in 19 chapters of the 9 books', () => {
    const units = (list: LmsStructureRecord[]) => list.reduce((n, r) => n + serverUnits(r).length, 0);
    expect([units(fromServer), units(known)]).toEqual([28, 37]);
    expect(fromServer.reduce((n, r) => n + r.units.length, 0)).toBe(31);
    expect(fromServer.reduce((n, r) => n + new Set(r.units.map((u) => u.major.no)).size, 0)).toBe(19);
    for (const r of fromServer) {
      const labels = r.units.map(unitLabelOf);
      if (!['9N2Z', '9N3Z'].includes(r.bookCode)) expect(new Set(labels).size).toBe(labels.length);
      for (const u of r.units) expect(unitCodeOf(u).split('-')[0]).toBe(u.major.no);
    }
  });
  test('edu_ops_r3e: 283 paper sections, 277 with a paper, 15 with a page, all of those in 9W1E and 9W2E', () => {
    const sections = records.flatMap((r) => serverUnits(r).flatMap((u) => u.sections.map((s) => ({ ...s, book: r.bookCode }))));
    expect(sections.filter((s) => s.stepType === 4).length).toBe(283);
    expect(sections.filter((s) => s.status === 'paper_observed').length).toBe(277);
    for (const s of sections) expect(s.paperNo !== undefined).toBe(s.status === 'paper_observed');
    const paged = sections.filter((s) => s.page !== undefined);
    expect(paged.length).toBe(15);
    expect([...new Set(paged.map((s) => s.book))].sort()).toEqual(['9W1E', '9W2E']);
  });
  test('edu_ops_r3e: the 5 known books agree with their printed contents: 10 chapters, 36 units by title and 1 by number', () => {
    let chapters = 0;
    let byTitle = 0;
    const byNumber: string[] = [];
    for (const r of known) {
      const s = index.structures.get(r.pinnedFilename!) as unknown as { chapters: { no: string; title: string }[]; units: any[] };
      for (const c of new Map(r.units.map((u) => [u.major.no, u.major])).values()) {
        expect(compact(s.chapters.find((x) => x.no === c.no)!.title)).toBe(compact(c.title));
        chapters++;
      }
      for (const u of r.units) {
        const title = compact((u.middle ?? u.minor ?? u.major).title);
        const own = (x: any) => (x.recordUnit === 'middle' ? x.middle : (x.minor ?? x.major));
        if (s.units.some((x) => compact(own(x).title) === title)) byTitle++;
        else if (s.units.some((x) => x.codes.lms.code === unitCodeOf(u))) byNumber.push(r.bookCode);
      }
    }
    expect([chapters, byTitle, byNumber.length]).toEqual([10, 36, 1]);
  });
  test('edu_ops_r3e: joined and repeated server units are repaired in the data (7611, 7539, 7598, 7657, 7613)', () => {
    expect([serverUnits(byCourse('7611')).length, byCourse('7611').units.length]).toEqual([3, 5]);
    expect([serverUnits(byCourse('7539')).length, byCourse('7539').units.length]).toEqual([3, 4]);
    expect(unitCodeOf(byCourse('7598').units.at(-1)!)).toBe('6-3');
    expect(byCourse('7657').units.slice(0, 2).map(unitCodeOf)).toEqual(['4-1', '4-2']);
    // The second volume keeps the chapter numbers it prints.
    expect([...new Set(byCourse('7613').units.map((u) => u.major.no))]).toEqual(['4', '5', '6']);
  });
  test('edu_ops_r3e: two versions of one book are one line by their paper numbers, and no other two books are', () => {
    expect(lineOf(byCourse('7678'), records)).toEqual([byCourse('7619').bookCode]);
    expect(records.filter((r) => lineOf(r, records).length).map((r) => r.courseKeys[0]).sort()).toEqual(['7619', '7621', '7678', '7679']);
  });
  test('edu_ops_r3e: the file has the listed fields only, no name and no date; a seven-digit number is a paper number', () => {
    const text = readFileSync(DATA, 'utf8');
    for (const r of records) {
      expect(Object.keys(r)).toEqual(['bookCode', 'courseKeys', 'volumes', 'pinnedFilename', 'units', 'sources', 'uncertain']);
      for (const v of r.volumes) expect(Object.keys(v)).toEqual(['bookNo', 'volume', 'majors', 'basis']);
      for (const u of r.units) {
        expect(Object.keys(u)).toEqual(['major', 'middle', 'minor', 'bunitKey', 'sunitKey', 'sections']);
        for (const s of u.sections) for (const k of Object.keys(s)) expect(['order', 'name', 'stepType', 'status', 'paperNo', 'page']).toContain(k);
      }
    }
    expect(text.replace(/"paperNo":"\d+"/g, '')).not.toMatch(/\d{7}/);
    expect(text).not.toMatch(/20\d{6}|20\d\d-\d\d|pupil|student|학생/);
  });
  test('edu_ops_r3e: the build gives the same bytes twice and takes nothing over that the record does not list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'edu-structure-build-'));
    dirs.push(dir);
    const level = (code: string, title: string) => ({ no: code.split('-').at(-1), title, code });
    const section = { order: 1, name: '필수예제', stepType: 4, status: 'paper_observed', paperNo: '5550001', itemCount: 9, page: null };
    writeFileSync(
      join(dir, '3001-9ZZZ.json'),
      JSON.stringify({
        schemaVersion: 'academy.textbook-structure-draft/1', courseKey: '3001', courseName: '초9-1 발전 v1', bookCode: '9ZZZ', observedOn: '2031-03-09', state: 'built_from_lms', studentName: '가온',
        record: { filename: null, uncertain: [], units: [{ major: level('1', '다라'), middle: null, minor: level('4-1', '다'), printed: { major: '04. 다라' }, recordUnit: 'minor', bunitKey: 1, sunitKey: 2, sections: [section], candidate: { page: 9 } }] },
        volumes: [{ bookNo: '1', volume: 1, majors: ['4'], observedMajors: ['4'], basis: 'progress_title_20310309' }],
      }),
    );
    writeFileSync(join(dir, 'index.json'), '[]');
    const outs = ['a.json', 'b.json'].map((f) => join(dir, f));
    for (const out of outs) {
      const run = Bun.spawn([process.execPath, resolve(import.meta.dir, '../scripts/build-textbook-structure-lms.ts'), '--units', dir, '--out', out], { stdout: 'pipe', stderr: 'pipe' });
      expect(await run.exited).toBe(0);
    }
    const [a, b] = outs.map((o) => readFileSync(o, 'utf8'));
    expect(a).toBe(b!);
    expect(a).not.toMatch(/2031|가온|itemCount|candidate|observed(On|Majors)/);
    const [r] = buildLmsStructureIndex(JSON.parse(a!));
    expect(r!.units[0]).toEqual({ major: { no: '4', title: '다라', code: '4' }, middle: null, minor: { no: '1', title: '다', code: '4-1' }, bunitKey: 1, sunitKey: 2, sections: [{ order: 1, name: '필수예제', stepType: 4, status: 'paper_observed', paperNo: '5550001' }] });
  });
});

describe('edu_ops_r3e_structure_rules: a unit list of the server to a record', () => {
  test('edu_ops_r3e: parseUnitName and splitJoinedUnit read every name form of the server', () => {
    expect(parseUnitName('2-1. 가 나')).toEqual({ code: '2-1', title: '가 나' });
    expect(parseUnitName('07.  다')).toEqual({ code: '7', title: '다' });
    expect(parseUnitName('Ⅴ. 라')).toEqual({ code: '5', title: '라' });
    expect(parseUnitName('마')).toEqual({ code: null, title: '마' });
    expect(splitJoinedUnit('1-1 가 / 1-2 나')).toEqual([{ code: '1-1', title: '가' }, { code: '1-2', title: '나' }]);
    expect(splitJoinedUnit('1-1. 가~2. 나')).toEqual([{ code: '1-1', title: '가' }, { code: '1-2', title: '나' }]);
    expect(splitJoinedUnit('1-3 5 / 7 나누기')).toEqual([{ code: '1-3', title: '5 / 7 나누기' }]);
    expect(splitJoinedUnit('1-3 가 / 2-4 나').length).toBe(1);
  });
  test('edu_ops_r3e: numberUnits replaces a repeated number by the order in the chapter and leaves the others', () => {
    expect(numberUnits('4', ['4-1', '4-1'])).toEqual(['4-1', '4-2']);
    expect(numberUnits('6', ['6-1', '6-2', '6-2'])).toEqual(['6-1', '6-2', '6-3']);
    expect(numberUnits('3', ['6', '7'])).toEqual(['3-6', '3-7']);
    expect(numberUnits('2', [null, '2-2'])).toEqual(['2-1', '2-2']);
  });
  test('edu_ops_r3e: sectionsOf names the status of each section and drops the empty steps', () => {
    const got = sectionsOf(unitList('9ZZZ', {}).userStepList.slice(0, 5), new Map([[2, '5550001']]));
    expect(got.map((s) => [s.name, s.status, s.paperNo ?? null])).toEqual([['개념정복', 'no_paper_by_type', null], ['필수예제', 'paper_observed', '5550001'], ['유형 다지기', 'no_paper_seen', null], ['평가클리닉', 'management', null]]);
  });
  test('edu_ops_r3e: an unknown code with a unit list gives a record without a student field; without one there is none', () => {
    const r = buildFromUnits(unitList('9ZZZ', { '101:2': 5550001 }))!;
    expect(r.bookCode).toBe('9ZZZ');
    expect(r.units.map((u) => [unitCodeOf(u), unitLabelOf(u)])).toEqual([
      ['1-1', '대단원1.가나 > 소단원1.가'],
      ['1-2', '대단원1.가나 > 소단원2.나'],
      ['2-1', '대단원2.다라 > 소단원1.다'],
      ['2-2', '대단원2.다라 > 소단원2.라'],
    ]);
    expect(r.uncertain.length).toBe(1);
    expect(JSON.stringify(r)).not.toMatch(/77001|2031|step_result/);
    expect(buildFromUnits({ courseKey: '3001', courseName: '초9-1 발전 v1', userSunitList: [], userStepList: [] })).toBeNull();
    const two = unitList('9ZZZ', {});
    two.userSunitList[1]!.book_code = '9ZZY';
    expect(buildFromUnits(two)).toBeNull();
  });
  test('edu_ops_r3e: the study group is the unit of 실력 and elementary 다빈치, the chapter that of a series with one unit a chapter', () => {
    const group = buildFromUnits(unitList('9ZZZ', {}, { courseName: '초9-1실력 v1' }))!;
    expect([group.units[0]!.middle?.code, group.units[0]!.minor]).toEqual(['1-1', null]);
    const one = [{ bunit_key: 11, bunit_order: 1, bunit_name: '1. 가나', sunit_key: 101, sunit_order: 1, sunit_name: '1. 가나', book_code: '9ZZZ' }];
    const whole = buildFromUnits(unitList('9ZZZ', {}, { courseName: '초9-1 최상위 v1', userSunitList: one }))!;
    expect(whole.units.map((u) => [u.middle, u.minor, unitLabelOf(u)])).toEqual([[null, null, '대단원1.가나']]);
  });
  test('edu_ops_r3e: mergePapers joins what two students show; another paper for one section refuses structure_paper_conflict', () => {
    const a = buildFromUnits(unitList('9ZZZ', { '101:2': 5550001 }))!;
    const b = buildFromUnits(unitList('9ZZZ', { '101:2': 5550001, '102:3': 5550002 }, { courseKey: '3002' }))!;
    const both = mergePapers(a, b);
    expect(both.courseKeys).toEqual(['3001', '3002']);
    expect(findPaper(both, '5550001')).toMatchObject({ section: { name: '필수예제' }, shared: [{ minor: { code: '1-2' } }] });
    expect(findPaper(both, '5550002')?.section).toMatchObject({ name: '유형 다지기', status: 'paper_observed' });
    expect(mergePapers(both, a)).toEqual(both);
    expect(() => mergePapers(a, buildFromUnits(unitList('9ZZZ', { '101:2': 5550009 }))!)).toThrow('structure_paper_conflict');
    expect(() => mergePapers(a, buildFromUnits(unitList('9ZZY', {}))!)).toThrow('structure_book_code_mismatch');
  });
});

describe('edu_ops_r3f_course_resolution: a code decides, a name only while no code is known', () => {
  test('edu_ops_r3f: course 7566 is 9W1E and no longer 오일러 6-1-1 (9C1E), which its name leads to', () => {
    const byName = resolveWith({ courseName: '초6-1 최상위 v1' });
    expect(byName).toMatchObject({ status: 'found', basis: 'name', bookCode: '9C1E' });
    expect(resolveWith({ courseKey: 7566, courseName: '초6-1 최상위 v1' })).toMatchObject({ status: 'found', basis: 'course_key', bookCode: '9W1E', pinned: null });
  });
  test('edu_ops_r3f: each of the 14 courses resolves to its own code by key and by code, whatever name stands beside it', () => {
    for (const r of records) {
      for (const q of [{ courseKey: r.courseKeys[0] }, { bookCode: r.bookCode }, { courseKey: r.courseKeys[0], courseName: '초6-1 최상위 v1' }]) {
        const got = resolveWith(q);
        expect(got).toMatchObject({ status: 'found', bookCode: r.bookCode });
        if (got.status === 'found') expect(got.pinned?.filename ?? null).toBe(r.pinnedFilename);
      }
    }
  });
  test('edu_ops_r3f: a known code without a structure is other_edition beside another book, else structure_unknown', () => {
    expect(resolveWith({ bookCode: '9ZZZ', courseName: '초6-1 최상위 v2' })).toEqual({ status: 'other_edition', bookCode: '9ZZZ', namedBooks: ['오일러 6-1-1'] });
    expect(resolveWith({ bookCode: '9ZZZ' })).toEqual({ status: 'structure_unknown', bookCode: '9ZZZ' });
    expect(resolveWith({ courseKey: '3001' })).toEqual({ status: 'structure_unknown', bookCode: null });
    expect(resolveWith({ courseKey: -999, courseName: '가우스' }).status).not.toBe('found');
  });
  test('edu_ops_r3f: a structure read since is found by key with basis cache; 가우스 2-1, pinned without a code, is still its book', () => {
    const read = buildFromUnits(unitList('9ZZZ', {}))!;
    expect(resolveWith({ courseKey: '3001', courseName: '초6-1 최상위 v2' }, [...records, read])).toMatchObject({ status: 'found', basis: 'cache', bookCode: '9ZZZ', pinned: null });
    expect(resolveWith({ courseKey: '3001', courseName: '초2-1 가우스 v1' }, [...records, read])).toMatchObject({ bookCode: '9ZZZ', pinned: { book: '가우스 2-1' } });
  });
});

describe('edu_ops_r3g_first_read: a book never seen before gets its structure at the first read', () => {
  /** The server side of `student show`: one invented student with `count` courses. */
  const server = (count: number, papers: Record<string, number>): SourceTransport =>
    (async (url: string | URL, init?: RequestInit) => {
      const p = new URL(String(url));
      const body = new URLSearchParams(String(init?.body ?? ''));
      const cmd = body.get('reqCmd') ?? p.searchParams.get('reqCmd') ?? '';
      const page = (html: string) => new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': ['JSESSIONID', 'syn-session-cookie'].join('=') + '; Path=/' } });
      if (p.pathname === '/c_login.jsp' || p.pathname === '/') return page(LOGIN_HTML);
      if (!cmd || cmd === 'StudyCourse') return page(PRINCIPAL_HTML);
      if (cmd === 'GetTodayClassStudentList') return Response.json({ result: 'OK', total_today_student_list: [] });
      if (cmd === 'getStudentList') return Response.json({ result: 'OK', student_list: [{ user_key: '77001', user_name: '가온' }] });
      if (cmd === 'GetMyCourseList') {
        return Response.json({ result: 'OK', data: { teacher_list: [], course_list: Array.from({ length: count }, (_, i) => ({ course_key: 3001 + i, user_course_key: 4001 + i, course_name: '초9-1 발전 v1', teacher_pri_no: '99001' })) } });
      }
      if (cmd === 'getUserWorkBookList') return Response.json({ result: 'OK', workbook_list: [] });
      if (cmd === 'GetStudentClassStatusList') return Response.json({ result: 'OK', student_class_status_list: [] });
      if (cmd === 'GetMyCourseUnitList') {
        const { userSunitList, userStepList } = unitList('9ZZZ', papers);
        return Response.json({ result: 'OK', data: { user_sunit_list: userSunitList, user_step_list: userStepList } });
      }
      if (cmd === 'getCourseLastInfo') return Response.json({ result: 'OK', last_sunit_key: 101 });
      return Response.json({ result: 'OK' });
    }) as unknown as SourceTransport;

  test('edu_ops_r3g: student show --units keeps the structure by book code, without the student, and catalog answers it with 0 LMS calls', async () => {
    const rt = runtime();
    const res = await readStudent({ ...rt, transport: server(1, { '101:2': 5550001 }) }, { studentKey: '77001', includeUnits: true });
    expect((res.data.courseUnits as any[])[0].structure).toEqual({ status: 'stored', bookCode: '9ZZZ', units: 4 });
    expect(res.data.courseUnitsCut).toBeUndefined();
    const kept = rt.cache.getEnvelope('textbook_structure:9ZZZ')!;
    expect(kept.tier).toBe('tier0_immutable');
    expect(JSON.stringify(kept.payload)).not.toMatch(/77001|가온|2031|4001/);
    const o: CliRuntimeOverrides = { principal: PRINCIPAL, credential, now: () => NOW, storeDir: rt.storeDir };
    const cat = await runCli(['catalog', '--course-key', '3001', '--unit', '2', '--store-dir', rt.storeDir], o);
    expect(cat.exitCode).toBe(0);
    const d = JSON.parse(cat.stdout);
    expect(d.cache.lmsCalls).toBe(0);
    expect(d.data).toMatchObject({ bookCode: '9ZZZ', basis: 'cache', book: null, toc: null, versions: [] });
    expect(d.data.structure.units.map((u: any) => u.minor.code)).toEqual(['2-1', '2-2']);
  });
  test('edu_ops_r3g: a second student adds paper numbers; a conflicting one leaves the kept structure and is named', () => {
    const rt = runtime();
    const store = (p: Record<string, number>) => storeUnitList(rt.cache, unitList('9ZZZ', p), () => null);
    const papers = () => allLmsStructures(rt.cache).find((r) => r.bookCode === '9ZZZ')!.units.flatMap((u) => u.sections.flatMap((s) => s.paperNo ?? []));
    store({ '101:2': 5550001 });
    store({ '102:2': 5550002 });
    expect([...new Set(papers())]).toEqual(['5550001', '5550002']);
    expect(store({ '101:2': 5550009 })).toEqual({ status: 'structure_paper_conflict', bookCode: '9ZZZ', units: 4 });
    expect([...new Set(papers())]).toEqual(['5550001', '5550002']);
    expect(storeUnitList(rt.cache, { courseKey: '3001', userSunitList: [] }, () => null)).toEqual({ status: 'no_single_book_code' });
  });
  test('edu_ops_r3g: more than 8 courses: the answer names the course keys it did not read', async () => {
    const res = await readStudent({ ...runtime(), transport: server(10, {}) }, { studentKey: '77001', includeUnits: true });
    expect((res.data.courseUnits as unknown[]).length).toBe(8);
    expect(res.data.courseUnitsCut).toMatchObject({ shown: 8, total: 10, courseKeysNotRead: ['3009', '3010'] });
  });
  test('edu_ops_r3g: catalog by code answers a known book with its pinned contents, and refuses an unknown or mixed selector', async () => {
    const rt = runtime();
    const o: CliRuntimeOverrides = { principal: PRINCIPAL, credential, now: () => NOW, storeDir: rt.storeDir };
    const run = async (...args: string[]) => {
      const r = await runCli(['catalog', ...args, '--store-dir', rt.storeDir], o);
      return { exit: r.exitCode, out: JSON.parse(r.stdout || r.stderr) };
    };
    const byCode = await run('--book-code', '9B2D');
    expect(byCode.out.data).toMatchObject({ basis: 'book_code', book: '다빈치 4-1-1', versions: ['9N2Z'], toc: { status: 'observed', matchCount: 1 } });
    expect((await run('--course-key', '7566')).out.data).toMatchObject({ bookCode: '9W1E', book: null, toc: null });
    expect((await run('--course-key', '3001')).out.reasonCode).toBe('structure_unknown');
    expect((await run('--book-code', '9H1H')).out.reasonCode).toBe('book_code_on_several_books');
    expect((await run('--book-code', '9B2D', '--book', '가우스 5-1-2')).out.reasonCode).toBe('catalog_selector_ambiguous');
    expect((await run('--book-code', '../x')).out.reasonCode).toBe('book_code_invalid');
  });
});

describe('edu_ops_dailyrecord_g3_r1a_book_by_code: the draft knows the book by code', () => {
  const DATE = '2031-03-10';
  const meta = { lmsCalls: 1 };
  const draft = async (rt: ReaderRuntime, courses: unknown[], results: unknown[], onUnits?: () => void) => {
    const reads: string[] = [];
    const readers = {
      readAssessments: async () => ({ data: { student: { studentKey: '77001' }, results }, cache: meta }),
      readStudent: async (_rt: unknown, input: { courseKey?: string }) => {
        reads.push(input.courseKey ?? 'courses');
        if (input.courseKey) onUnits?.();
        return { data: { courses }, cache: meta };
      },
      readDailyRecord: async () => ({ data: { records: [] }, cache: meta }),
      readPrestudy: async () => ({ data: { completed: [] }, cache: meta }),
    } as unknown as DraftReaders;
    const observation = {
      fields: { progress: '', homework: '', lessonMemo: '', attendance: '', dailyTestAssessment: '-1', previousHomeworkAssessment: null },
      previous: null,
      target: { recordKey: '13', courseKey: '5', membershipKey: '8' },
      wireDigest: 'a'.repeat(64),
    };
    const journal = (async (_rt: unknown, _mode: unknown, fn: (s: unknown) => Promise<unknown>) => ({
      value: await fn({ resolveStudent: async () => ({ studentKey: '77001', studentName: '가온' }), read: async () => observation }),
      lmsCalls: 0,
    })) as unknown as JournalOpener;
    const plan = await runDailyRecordDraft(rt, { studentKey: '77001', date: DATE }, { readers, journal, ledgerPath: null, reprintRoot: null });
    return { plan, reads, lines: plan.composed.progress.map((l) => l.text) };
  };
  const attempt = (title: string, paperNo: string | null) => ({ testing_no: '81001', paper_title: title, taken_date: DATE, score: 80, item_count: 5, items: [], paper_no: paperNo });

  test('edu_ops_dailyrecord_g3_r1a: a known book writes the line it wrote by name, with no unit list read', async () => {
    const title = '[필수예제] [가우스] 6-5 연꼬리와 바람개비의 무게';
    const byKey = await draft(runtime(), [{ course_key: 7693, course_name: '(22개정) 초5-1 가우스 2권 v1' }], [attempt(title, null)]);
    const byName = await draft(runtime(), [{ course_name: '(22개정) 초5-1 가우스 2권 v1' }], [attempt(title, null)]);
    expect(byKey.reads).toEqual(['courses']);
    expect(byKey.lines.length).toBe(1);
    expect(byKey.plan).toEqual(byName.plan);
  });
  test('edu_ops_dailyrecord_g3_r1a: an earlier version with the same papers (7619) is written as the pinned book', async () => {
    const got = await draft(runtime(), [{ course_key: 7619, course_name: '(22개정) 초4-1 다빈치 1권 v1' }], [attempt('[필수예제] [다빈치] 1-1 큰 탑 (1)', null)]);
    expect(got.lines).toEqual(['- 다빈치 초등학교 4학년 1학기(시리즈 1), 대단원1.큰 탑 > 큰 탑 (1) 필수예제 풀이 완료']);
  });
  test('edu_ops_dailyrecord_g3_r1a: a book without a decided name (7566) writes no line of another edition; unit and section go to the teacher', async () => {
    const paper = byCourse('7566').units[0]!.sections.find((s) => s.name === 'STEP1')!.paperNo!;
    const got = await draft(runtime(), [{ course_key: 7566, course_name: '초6-1 최상위 v1' }], [attempt('[STEP1] [최상위] 1 리본의 나누기', paper)]);
    expect(got.lines).toEqual([]);
    expect(got.plan.unmapped[0]!.reason).toBe('book_display_undecided');
    expect(got.plan.needsTeacher.find((n) => n.code === 'book_display_undecided')?.detail).toContain('초6-1 최상위 v1 (9W1E): 대단원1.리본의 나누기 STEP1 80점');
    expect(got.plan.facts.booksWithoutDecidedName).toEqual([{ course: '초6-1 최상위 v1', bookCode: '9W1E' }]);
  });
  test('edu_ops_dailyrecord_g3_r1a: a course never seen before is read once, and its code keeps the name from choosing another edition', async () => {
    const rt = runtime();
    const courses = [{ course_key: 3001, course_name: '초6-1 최상위 v2' }];
    const learn = () => void storeUnitList(rt.cache, unitList('9ZZZ', { '102:2': 5550002 }), () => null);
    const first = await draft(rt, courses, [attempt('[필수예제] [최상위] 2 다라', '5550002')], learn);
    expect(first.reads).toEqual(['courses', '3001']);
    expect(first.plan.needsTeacher.find((n) => n.code === 'book_display_undecided')?.detail).toContain('(9ZZZ): 대단원2.다라 > 소단원1.다 필수예제');
    expect((await draft(rt, courses, [])).reads).toEqual(['courses']);
  });
  test('edu_ops_dailyrecord_g3_r1a: a new version of a pinned book is written as that book as soon as one paper shows it', async () => {
    const rt = runtime();
    // The structure was kept before the student had a paper; the paper of the day is one of 가우스 5-1-2 (9A1G).
    storeUnitList(rt.cache, unitList('9ZZZ', {}), () => null);
    const unit = byCourse('7693').units.find((u) => u.minor?.title === '연꼬리와 바람개비의 무게')!;
    const paper = unit.sections.find((s) => s.name === '필수예제')!.paperNo!;
    const courses = [{ course_key: 3001, course_name: '(22개정) 초5-1 가우스 2권 v2' }];
    const learn = () => void storeUnitList(rt.cache, unitList('9ZZZ', { '102:2': Number(paper) }), () => null);
    const day = [attempt('[필수예제] [가우스] 6-5 연꼬리와 바람개비의 무게', paper)];
    const got = await draft(rt, courses, day, learn);
    expect(got.reads).toEqual(['courses', '3001']);
    expect(got.lines).toEqual((await draft(runtime(), [{ course_key: 7693, course_name: '(22개정) 초5-1 가우스 2권 v1' }], day)).lines);
    expect(got.lines.length).toBe(1);
    expect((await draft(rt, courses, day)).reads).toEqual(['courses']);
  });
  test('edu_ops_dailyrecord_g3_r1a: when the unit list tells no code, the name chooses and the teacher is told', async () => {
    const got = await draft(runtime(), [{ course_key: 3001, course_name: '초6-1 최상위 v2' }], []);
    expect(got.plan.needsTeacher.map((n) => n.code)).toContain('book_by_name_only');
  });
});
