import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AcademyCredential, AcademyPrincipal, SourceTransport } from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { AcademyReadCache } from '../src/cache.ts';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import {
  buildDailyRecordDraft,
  composeFromFacts,
  findPreviousLesson,
  parseDueNotices,
  runDailyRecordDraft,
  type DailyRecordDraft,
  type DraftReaders,
  type JournalOpener,
} from '../src/dailyrecord-g3.ts';
import { prepareWorkerArgs } from '../src/delegate.ts';
import { parseTeacherNotes } from '../src/dailyrecord-rules.ts';
import { resolveStructureBook } from '../src/dailyrecord-structure.ts';
import { parseAttemptTitle, planDtSearch, sectionsFromAssessments, selectClinics } from '../src/lesson.ts';
import { EXIT_OK, EXIT_REFUSED } from '../src/types.ts';

// Synthetic values only: invented keys, invented student/teacher labels, invented titles and public catalog entries.
const PRINCIPAL: AcademyPrincipal = { teacherLabel: 'Synthetic Teacher', teacherKey: '99001', collegeKey: '88001' };
const credential = (): AcademyCredential => ({ username: 'synthetic-teacher', password: ['syn', 'pw'].join('-') });
const SK = '77001';
const DATE = '2031-03-10';
const PREV = '2031-03-08';
const NOW = Date.parse('2031-03-10T09:00:00Z');
const REPO = resolve(import.meta.dir, '../../../../..');

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'edu-ops-dr-rework-'));
  chmodSync(d, 0o700);
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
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

function createAssessTransport(opts: {
  examResults: Record<string, unknown>[];
  appTestingList: Record<string, unknown>[];
}): SourceTransport {
  const syntheticCookie = ['JSESSIONID', 'syn-session-cookie'].join('=') + '; Path=/';
  return async (url, init) => {
    const parsed = new URL(url);
    const body = typeof init.body === 'string' ? init.body : '';
    const form = new URLSearchParams(body);
    const reqCmd = form.get('reqCmd') ?? parsed.searchParams.get('reqCmd');

    if (parsed.pathname === '/c_login.jsp' || parsed.pathname === '/') {
      return new Response(LOGIN_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': syntheticCookie },
      });
    }
    if (parsed.pathname === '/servlet/controller.login.LoginServlet') {
      return new Response(PRINCIPAL_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': syntheticCookie },
      });
    }
    if (parsed.pathname === '/common/main.jsp' || parsed.pathname.includes('MainFrame') || reqCmd === 'StudyCourse') {
      return new Response(PRINCIPAL_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (reqCmd === 'getStudentList') {
      return Response.json({
        result: 'OK',
        student_list: [{ user_key: SK, user_name: 'Synthetic Student', grade_name: 'M1' }],
      });
    }
    if (reqCmd === 'getStudentExamResult') {
      return Response.json({ result: 'OK', exam_result_list: opts.examResults });
    }
    if (reqCmd === 'appTestingList') {
      return Response.json({ result: 'OK', data: { testing_list: opts.appTestingList } });
    }
    return Response.json({ result: 'OK' });
  };
}

const emptyObs = () => ({
  target: { recordKey: '13', courseKey: '5', membershipKey: '8' },
  previous: null,
  fields: { progress: '', homework: '', lessonMemo: '', attendance: '', dailyTestAssessment: '-1', previousHomeworkAssessment: '-1' },
  wireDigest: 'a'.repeat(64),
  observedAt: '2031-03-10T09:00:00.000Z',
});
const makeAssessRow = (overrides: Record<string, unknown>) => ({
  student_id: SK,
  ass_no: '1005',
  test_gubun: null,
  testing_no: '5000',
  paper_no: '4300',
  paper_title: '[DT/ZT] 5-1 지붕비',
  taken_date: null as string | null,
  score: 75 as number | null,
  correct_count: null,
  item_count: 4,
  wrong_ordinals: null as string | null,
  teacher_id: PRINCIPAL.teacherKey,
  ...overrides,
});
type AttemptItemInput = Parameters<AcademyReadCache['upsertAttemptItems']>[0][number];
const makeAttemptItem = (overrides: Partial<AttemptItemInput>): AttemptItemInput => ({
  student_id: SK,
  testing_no: '6002',
  paper_no: '4002',
  ass_no: '1005',
  ordinal: 1,
  lecture_key: '10001',
  outer_lecture_key: null,
  pat_no: '501',
  pat_name: '합성유형',
  item_type: 'obj',
  difficulty: 2,
  max_score: 25,
  score: 0,
  result: 'X',
  source_call: 'getStudyResultSingleTestingSingleUser',
  observed_at: '2031-03-10T09:00:00Z',
  ...overrides,
});
const mockDraftOpts = (studentKey: string, results: unknown[], courseName = '가우스 중3-2-3') => {
  const meta = { tier: 'tier1_watermark' as const, hit: true, source: 'local_cache' as const, lmsCalls: 0, latencyMs: 1 };
  return {
    readers: {
      readAssessments: (async () => ({ data: { student: { studentKey }, results }, cache: meta })) as unknown as DraftReaders['readAssessments'],
      readStudent: (async () => ({ data: { courses: [{ course_name: courseName }] }, cache: meta })) as unknown as DraftReaders['readStudent'],
      readDailyRecord: (async () => ({ data: { records: [] }, cache: meta })) as unknown as DraftReaders['readDailyRecord'],
      readPrestudy: (async () => ({ data: { completed: [] }, cache: meta })) as unknown as DraftReaders['readPrestudy'],
    },
    journal: (async (_rt, _mode, fn) => ({
      value: await fn({ resolveStudent: async () => ({ studentKey, studentName: 'Synthetic Student' }), read: async () => emptyObs(), save: async () => [] }),
      lmsCalls: 0,
    })) as JournalOpener,
    ledgerPath: null,
    reprintRoot: null,
    lessonApprovalsDir: null,
  };
};

describe('repair1_unknown_taken_date_never_falls_back_to_end_date', () => {
  test('readAssessments keeps unknown taken_date off endDate and preserves rows in cache/table/wrongBank/wrongItems/lesson/draft', async () => {
    const base = tmp();
    const storeDir = join(base, 'store');
    const transport = createAssessTransport({
      examResults: [
        {
          ass_no: '1001',
          p_no: '4001',
          testing_no: '6001',
          testing_name: '[필수예제] [가우스] 5-1 합성단원',
          apply_date: '2031-03-08',
          score: 80,
          questions: 4,
          wrong_ordinals: '2',
        },
        {
          ass_no: '1005',
          p_no: '4002',
          testing_no: '6002',
          testing_name: '[DT/ZT] 5-1 합성단원',
          apply_date: '',
          score: 75,
          questions: 4,
          wrong_ordinals: '3',
        },
      ],
      appTestingList: [
        {
          ass_no: '1005',
          p_no: '4003',
          testing_no: '6003',
          testing_name: '[DT/ZT] [발전] 5-1 합성단원',
          score: 90,
          questions: 4,
          wrong_ordinals: '4',
        },
      ],
    });
    const cliOverrides: CliRuntimeOverrides = {
      storeDir,
      principal: PRINCIPAL,
      credential,
      transport,
      now: () => NOW,
    };

    const live = await runCli(
      ['assessments', SK, '--start-date', '2031-03-01', '--end-date', DATE, '--store-dir', storeDir],
      cliOverrides,
    );
    expect({ code: live.exitCode, out: live.stdout }).toMatchObject({ code: EXIT_OK });
    const liveResults = JSON.parse(live.stdout).data.results as Array<Record<string, unknown>>;
    expect(liveResults.map((r) => r.testing_no).sort()).toEqual(['6001', '6002', '6003']);
    const r6001 = liveResults.find((r) => r.testing_no === '6001')!;
    const r6002 = liveResults.find((r) => r.testing_no === '6002')!;
    const r6003 = liveResults.find((r) => r.testing_no === '6003')!;
    expect(r6001.taken_date).toBe('2031-03-08');
    expect(r6002.taken_date).toBeNull();
    expect(r6002.taken_date_display).toBe('day not known');
    expect(r6003.taken_date).toBeNull();
    expect(r6003.taken_date_display).toBe('day not known');

    // Cached table read: unknown-date rows are not dropped and show 'day not known'.
    const tableRes = await runCli(
      ['assessments', SK, '--start-date', '2031-03-01', '--end-date', DATE, '--cache-only', '--format', 'table', '--store-dir', storeDir],
      cliOverrides,
    );
    expect(tableRes.exitCode).toBe(EXIT_OK);
    expect(tableRes.stdout).toContain('6002');
    expect(tableRes.stdout).toContain('6003');
    expect(tableRes.stdout).toContain('day not known');
    expect(tableRes.stdout).not.toContain(`| ${DATE} |`);

    // Cache SQL readers: wrongBank, wrongItems, cacheBrief never drop unknown-date rows and show 'day not known'.
    const cache = new AcademyReadCache({ storeDir, ontRunner: null, now: () => NOW });
    try {
      cache.upsertAttemptItems([makeAttemptItem({ ordinal: 3 })]);
      const bank = cache.sqlStudentWrongBank(SK, '2031-03-01');
      expect(bank.find((r) => r.testing_no === '6002')?.taken_date).toBe('day not known');
      expect(bank.find((r) => r.testing_no === '6003')?.taken_date).toBe('day not known');

      const items = cache.sqlStudentWrongItems(SK, '2031-03-01');
      expect(items.find((r) => r.testing_no === '6002')?.taken_date).toBe('day not known');

      // Student with only unknown-date assessments shows 'day not known' in brief.
      cache.upsertAssessmentResults([
        makeAssessRow({ student_id: '77002', testing_no: '6100', paper_no: '4100', paper_title: '[DT/ZT] 5-1 합성단원', score: 80, wrong_ordinals: '1' }),
      ]);
      expect(cache.sqlStudentCacheBrief('77002').latest_assessment_date).toBe('day not known');

      // A known day beats an undated newer attempt: planDtSearch takes unit 5 of 03-09, not the undated unit 1.
      cache.upsertAssessmentResults([
        makeAssessRow({ student_id: '77006', ass_no: '1001', testing_no: '9000', paper_no: '4100', paper_title: '[필수예제] [가우스] 1-1 합성 옛단원' }),
        makeAssessRow({ student_id: '77006', testing_no: '5001', paper_no: '4101', paper_title: '[DT/ZT] 1-1 합성 옛단원', taken_date: '2031-03-01' }),
        makeAssessRow({ student_id: '77006', ass_no: '1001', testing_no: '6500', paper_no: '4500', paper_title: '[필수예제] [가우스] 5-1 지붕비', taken_date: '2031-03-09' }),
        makeAssessRow({ student_id: '77006', testing_no: '6501', paper_no: '4501', taken_date: '2031-03-09' }),
      ]);
      const rows77006 = cache.queryAssessmentResults('77006', '2031-01-24', DATE);
      expect(rows77006.map((r) => [r.testing_no, r.taken_date])).toEqual([['6501', '2031-03-09'], ['6500', '2031-03-09'], ['5001', '2031-03-01'], ['9000', null]]);
      expect(planDtSearch(rows77006 as unknown as Record<string, unknown>[]).unit).toBe(5);
      expect(cache.sqlStudentCacheBrief('77006').latest_assessment_date).toBe('2031-03-09');

      // An undated test cached ungraded before the window and graded inside it is never dropped
      // by date-range queries.
      const rangeBase = tmp();
      const oldNow = Date.parse('2031-01-05T09:00:00Z');
      const oldCache = new AcademyReadCache({ storeDir: join(rangeBase, 'store'), ontRunner: null, now: () => oldNow });
      try {
        oldCache.upsertAssessmentResults([makeAssessRow({ student_id: '77005', testing_no: '6900', paper_no: '4900', score: null })]);
      } finally {
        oldCache.close();
      }
      const newCache = new AcademyReadCache({ storeDir: join(rangeBase, 'store'), ontRunner: null, now: () => NOW });
      try {
        newCache.upsertAssessmentResults([makeAssessRow({ student_id: '77005', testing_no: '6900', paper_no: '4900', score: 70, wrong_ordinals: '1' })]);
        newCache.upsertAttemptItems([makeAttemptItem({ student_id: '77005', testing_no: '6900', paper_no: '4900', lecture_key: '10900' })]);
        expect(newCache.queryAssessmentResults('77005', '2031-03-01', DATE).map((r) => r.testing_no)).toEqual(['6900']);
        expect(newCache.sqlStudentWrongBank('77005', '2031-03-01').map((r) => [r.testing_no, r.taken_date])).toEqual([['6900', 'day not known']]);
        expect(newCache.sqlStudentWrongItems('77005', '2031-03-01').map((r) => [r.testing_no, r.taken_date])).toEqual([['6900', 'day not known']]);
      } finally {
        newCache.close();
      }
    } finally {
      cache.close();
    }

    // Lesson sections and clinic selection show 'day not known' and do not drop the row.
    const sections = sectionsFromAssessments(liveResults, new Map());
    expect(sections.find((s) => s.testingNo === '6002')?.takenDate).toBe('day not known');
    const clinics = selectClinics(sections, '2031-03-01');
    expect(clinics.candidates.map((c) => c.testingNo)).toContain('6002');
    expect(clinics.candidates.map((c) => c.testingNo)).toContain('6003');

    // DailyRecord composition does not pretend unknown-date attempts happened today, and surfaces them via needsTeacher.
    const comp = composeFromFacts({
      date: DATE,
      books: [resolveStructureBook('가우스 중3-2-3')!],
      unresolvedCourses: [],
      attempts: [
        { testingNo: '6002', title: '[DT/ZT] 5-1 지붕비', takenDate: null, score: 75, itemCount: 4, wrongOrdinals: [3] },
      ],
      clinics: [],
      givenDt: [],
      prestudyChecked: [],
    });
    expect(comp.progress).toEqual([]);
    expect(comp.needsTeacher).toContainEqual(
      expect.objectContaining({
        code: 'taken_date_unknown',
        detail: expect.stringContaining('day not known'),
        sources: ['attempt:6002'],
      }),
    );

    // Note 3: multiple old unknown-date attempts group into one concise taken_date_unknown item without dropping any source.
    const manyUnknown = composeFromFacts({
      date: DATE,
      books: [resolveStructureBook('가우스 중3-2-3')!],
      unresolvedCourses: [],
      attempts: [
        { testingNo: '6010', title: '[DT/ZT] 5-1 지붕비', takenDate: null, score: 75, itemCount: 4, wrongOrdinals: [] },
        { testingNo: '6011', title: '[DT/ZT] 5-1 지붕비', takenDate: null, score: 80, itemCount: 4, wrongOrdinals: [] },
        { testingNo: '6012', title: '[DT/ZT] 5-1 지붕비', takenDate: null, score: 85, itemCount: 4, wrongOrdinals: [] },
      ],
      clinics: [],
      givenDt: [],
      prestudyChecked: [],
    });
    const unknownNotices = manyUnknown.needsTeacher.filter((n) => n.code === 'taken_date_unknown');
    expect(unknownNotices).toHaveLength(1);
    expect(unknownNotices[0]!.sources).toEqual(['attempt:6010', 'attempt:6011', 'attempt:6012']);
    expect(unknownNotices[0]!.detail).toContain('day not known');

    // Unknown-date / unscored DT never suggests 0 (미실시); mixed dated + unknown keeps mean with needsTeacher=true;
    // 0 is suggested only when no DT/ZT is dated today and no unknown-date DT/ZT exists for the student.
    const middleBooks = [resolveStructureBook('가우스 중3-2-3')!];
    const draftWithAttempts = (attempts: Array<{ testingNo: string; title: string; takenDate: string | null; score: number | null; itemCount: number | null; wrongOrdinals: number[] }>, notesText?: string) =>
      buildDailyRecordDraft({
        nowMs: NOW,
        date: DATE,
        studentKey: SK,
        observation: emptyObs(),
        previousLesson: null,
        facts: { date: DATE, books: middleBooks, unresolvedCourses: [], attempts, clinics: [], givenDt: [], prestudyChecked: [] },
        notes: notesText ? parseTeacherNotes(notesText) : null,
        lmsCalls: 0,
        unavailable: [],
        factsView: {},
      });

    const unknownDtOnlyDraft = draftWithAttempts(
      [{ testingNo: '5000', title: '[DT/ZT] 5-1 지붕비', takenDate: null, score: 75, itemCount: 4, wrongOrdinals: [1] }],
      '[codes]\ndailyTestAssessment = suggested\n',
    );
    expect(unknownDtOnlyDraft.suggestions.find((s) => s.field === 'dailyTestAssessment')).toMatchObject({ value: null, needsTeacher: true });
    expect(unknownDtOnlyDraft.changes.some((c) => c.field === 'dailyTestAssessment')).toBe(false);
    expect(unknownDtOnlyDraft.refusals).toContainEqual(expect.objectContaining({ field: 'dailyTestAssessment', reasonCode: 'no_suggestion' }));

    const mixedDtDraft = draftWithAttempts([
      { testingNo: '5010', title: '[DT/ZT] 5-1 지붕비', takenDate: DATE, score: 100, itemCount: 4, wrongOrdinals: [] },
      { testingNo: '5000', title: '[DT/ZT] [발전] 5-1 지붕비', takenDate: null, score: 75, itemCount: 4, wrongOrdinals: [1] },
    ]);
    expect(mixedDtDraft.suggestions.find((s) => s.field === 'dailyTestAssessment')).toMatchObject({ value: '10', needsTeacher: true });

    const unscoredDtDraft = draftWithAttempts([
      { testingNo: '5020', title: '[DT/ZT] 5-1 지붕비', takenDate: DATE, score: null, itemCount: 4, wrongOrdinals: [] },
    ]);
    expect(unscoredDtDraft.suggestions.find((s) => s.field === 'dailyTestAssessment')).toMatchObject({ value: null, needsTeacher: true });

    const noDtDraft = draftWithAttempts([
      { testingNo: '5030', title: '[DT/ZT] 5-1 지붕비', takenDate: PREV, score: 75, itemCount: 4, wrongOrdinals: [1] },
    ]);
    expect(noDtDraft.suggestions.find((s) => s.field === 'dailyTestAssessment')).toMatchObject({ value: '0', needsTeacher: false });

    // An undated DailyTest cached ungraded on an earlier day and graded on the lesson day
    // stays visible and asks the teacher (never proposes '0' / 미실시).
    const ungradedBase = tmp();
    const dayBefore = Date.parse('2031-03-09T09:00:00Z');
    const preCache = new AcademyReadCache({ storeDir: join(ungradedBase, 'store'), ontRunner: null, now: () => dayBefore });
    try {
      preCache.upsertAssessmentResults([makeAssessRow({ student_id: '9003', score: null })]);
    } finally {
      preCache.close();
    }
    const dayCache = new AcademyReadCache({ storeDir: join(ungradedBase, 'store'), ontRunner: null, now: () => NOW });
    try {
      dayCache.upsertAssessmentResults([makeAssessRow({ student_id: '9003', score: 75, wrong_ordinals: '1' })]);
      const cached9003 = dayCache.queryAssessmentResults('9003', '2031-01-24', DATE);
      const ungradedThenGradedDraft = await runDailyRecordDraft(
        { cache: dayCache, principal: PRINCIPAL, credential, sessionCache: null, noSessionCache: true },
        { studentKey: '9003', date: DATE, notesText: '[codes]\ndailyTestAssessment = suggested\n' },
        mockDraftOpts('9003', cached9003),
      );
      expect(ungradedThenGradedDraft.needsTeacher).toContainEqual(expect.objectContaining({ code: 'taken_date_unknown', sources: ['attempt:5000'] }));
      expect((ungradedThenGradedDraft.facts as Record<string, unknown>).attemptsWithUnknownDate).toEqual([
        expect.objectContaining({ testingNo: '5000', takenDate: 'day not known', score: 75 }),
      ]);
      expect(ungradedThenGradedDraft.suggestions.find((s) => s.field === 'dailyTestAssessment')).toMatchObject({ value: null, needsTeacher: true });
      expect(ungradedThenGradedDraft.changes.some((c) => c.field === 'dailyTestAssessment')).toBe(false);
      expect(ungradedThenGradedDraft.refusals).toContainEqual(expect.objectContaining({ field: 'dailyTestAssessment', reasonCode: 'no_suggestion' }));
    } finally {
      dayCache.close();
    }

    // End-to-end check: genuine same-day row from cache (even with another student's higher testing_no on an earlier day)
    // composes today's progress line and dailyTestAssessment = '8' (not '0').
    const e2eBase = tmp();
    const e2eCache = new AcademyReadCache({ storeDir: join(e2eBase, 'store'), ontRunner: null, now: () => NOW });
    try {
      e2eCache.upsertAssessmentResults([
        makeAssessRow({ student_id: '9001', taken_date: DATE, wrong_ordinals: '1' }),
        makeAssessRow({ student_id: '9002', ass_no: '1001', testing_no: '5001', paper_no: '4301', paper_title: '[필수예제] [가우스] 5-1 지붕비', taken_date: '2031-03-09', score: 100 }),
      ]);
      const cachedFor9001 = e2eCache.queryAssessmentResults('9001', '2031-01-24', DATE);
      const e2eDraft = await runDailyRecordDraft(
        { cache: e2eCache, principal: PRINCIPAL, credential, sessionCache: null, noSessionCache: true },
        { studentKey: '9001', date: DATE, notesText: '[codes]\ndailyTestAssessment = suggested\n' },
        mockDraftOpts('9001', cachedFor9001),
      );
      expect(e2eDraft.composed.progress.map((l) => l.text)).toEqual([
        '- 가우스 중학교 3학년 2학기(시리즈 3), 대단원5.지붕비 > 중단원01.지붕비 > 소단원1.지붕비 DailyTest 기본 75점',
      ]);
      expect(e2eDraft.changes.find((c) => c.field === 'dailyTestAssessment')?.after).toBe('8');
      expect(e2eDraft.needsTeacher.some((n) => n.code === 'taken_date_unknown')).toBe(false);
    } finally {
      e2eCache.close();
    }
  });
});

describe('repair1_brief_with_an_undated_attempt', () => {
  test('brief answers when the day of an attempt with wrong items is not known, and its items hold only ten minutes', async () => {
    const storeDir = join(tmp(), 'store');
    const cache = new AcademyReadCache({ storeDir, ontRunner: null, now: () => NOW });
    try {
      cache.upsertAssessmentResults([makeAssessRow({ testing_no: '6002', wrong_ordinals: '1' })]);
      // 7001 has items but no assessment row (textbook-results --items stores none): its day is not known either.
      cache.upsertAttemptItems([makeAttemptItem({}), makeAttemptItem({ testing_no: '7001', paper_no: '4010', ass_no: '1002' })]);
    } finally {
      cache.close();
    }
    const at = (now: number) => runCli(['brief', SK, '--cache-only', '--store-dir', storeDir], { storeDir, principal: PRINCIPAL, credential, now: () => now });
    const young = await at(NOW);
    expect({ code: young.exitCode, out: young.stdout }).toMatchObject({ code: EXIT_OK });
    const wrongItems = JSON.parse(young.stdout).data.wrongItems as Array<Record<string, unknown>>;
    expect(wrongItems.map((w) => [w.testing_no, w.taken_date])).toEqual([['6002', 'day not known'], ['7001', 'day not known']]);
    const weekLater = await at(NOW + 7 * 86_400_000);
    expect(weekLater.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(weekLater.stdout).cache.stale).toBe(true);

    // The watermark is a day or null, never the words 'day not known': no known attempt day falls back to the last lesson.
    expect(JSON.parse(young.stdout).data.cacheBrief.latest_assessment_date).toBe('day not known');
    expect(JSON.parse(young.stdout).cache.watermark).toBeNull();
    const withLesson = new AcademyReadCache({ storeDir, ontRunner: null, now: () => NOW });
    try {
      withLesson.upsertLessonRecords([
        {
          source_namespace: 'synthetic', student_id: SK, lesson_date: PREV, row_ordinal: 0, course_id: '5', course_label: 'Synthetic Course', membership_key: '8', record_key: '12',
          attendance: 'Y', attendance_label: '', progress: '', homework: '', lesson_memo: '', daily_test_assessment: '', previous_homework_assessment: '', cut_fields: 0,
        },
      ]);
    } finally {
      withLesson.close();
    }
    expect(JSON.parse((await at(NOW)).stdout).cache.watermark).toBe(PREV);

    // The single attempt read takes the same rule: no throw, and after ten minutes only --cache-only gives the stored items.
    const one = await runCli(['assessments', SK, '--testing-no', '6002', '--cache-only', '--store-dir', storeDir], {
      storeDir, principal: PRINCIPAL, credential, now: () => NOW + 7 * 86_400_000,
    });
    expect({ code: one.exitCode, stale: JSON.parse(one.stdout).cache?.stale }).toEqual({ code: EXIT_OK, stale: true });
  });
});

describe('repair2_middle_school_two_part_dt_titles', () => {
  test('parseAttemptTitle parses invented two-part middle-school DT/ZT titles and composeFromFacts maps them cleanly', () => {
    expect(parseAttemptTitle('[DT/ZT] 4-2 합성단원 예제')).toMatchObject({
      family: 'dt_zt',
      sem: null,
      unit: 4,
      section: 2,
      variant: 'basic',
    });
    expect(parseAttemptTitle('[DT/ZT] [발전] 4-2 합성단원 예제')).toMatchObject({
      family: 'dt_zt',
      sem: null,
      unit: 4,
      section: 2,
      variant: '발전',
    });
    expect(parseAttemptTitle('[DT/ZT] [기본] 3-10 합성 활용(예시)')).toMatchObject({
      family: 'dt_zt',
      sem: null,
      unit: 3,
      section: 10,
      variant: 'basic',
    });
    expect(parseAttemptTitle('[DT/ZT] [심화] 5-1 합성 도형')).toMatchObject({
      family: 'dt_zt',
      sem: null,
      unit: 5,
      section: 1,
      variant: '심화',
    });

    const middleBook = resolveStructureBook('가우스 중3-2-3')!;
    const comp = composeFromFacts({
      date: DATE,
      books: [middleBook],
      unresolvedCourses: [],
      attempts: [
        { testingNo: '91001', title: '[DT/ZT] 5-1 지붕비', takenDate: DATE, score: 100, itemCount: 4, wrongOrdinals: [] },
        { testingNo: '91002', title: '[DT/ZT] [발전] 5-1 지붕비', takenDate: DATE, score: 75, itemCount: 4, wrongOrdinals: [4] },
        { testingNo: '91003', title: '[DT/ZT] 5-2 전혀 다른 합성단원', takenDate: DATE, score: 80, itemCount: 4, wrongOrdinals: [1] },
      ],
      clinics: [{ kind: 'similar' as const, testingNo: '91002', savedAt: DATE, attemptId: null, confirmedItems: 1, source: 'lesson_apply' }],
      givenDt: [{ section: '5-2', variant: 'basic', paperNo: '7700100', paperCode: null }],
      prestudyChecked: [],
    });
    expect(comp.progress.map((l) => l.text)).toEqual([
      '- 가우스 중학교 3학년 2학기(시리즈 3), 대단원5.지붕비 > 중단원01.지붕비 > 소단원1.지붕비 DailyTest 기본 100점·발전 75점',
    ]);
    expect(comp.unmapped).toEqual([
      { testingNo: '91003', title: '[DT/ZT] 5-2 전혀 다른 합성단원', family: 'dt_zt', reason: 'dailytest_label_unresolved' },
    ]);
    expect(comp.given.map((l) => l.text)).toEqual([
      '- 가우스 중3-2-3, 유사클리닉 1문항',
      '- 가우스 중학교 3학년 2학기(시리즈 3), 대단원5.지붕비 > 중단원01.지붕비 > 소단원2.특별한 집의 지붕비의 값 DailyTest 기본',
    ]);
    expect(comp.needsTeacher.some((n) => n.code === 'clinic_book_unresolved')).toBe(false);

    // Roman numeral suffix variant (e.g. "Ⅱ" matching catalog "(2)") with invented unit titles.
    const synBook = {
      book: '가우스 중9-1-1',
      bookDisplay: { text: '가우스 중학교 9학년 1학기(시리즈 1)', basis: 'synthetic' },
      schoolLevel: 'middle' as const,
      chapters: [],
      units: [
        {
          major: { no: '3', title: '합성 대단원', code: '3' },
          middle: { no: '1', title: '합성 중단원', code: '3-1' },
          minor: { no: '3', title: '합성식의 뜻 (2)', code: '3-3' },
          codes: { dailyTest: { code: '3-3', basis: 'synthetic' } },
          recordLabel: { text: '대단원3.합성 대단원 > 중단원01.합성 중단원 > 소단원3.합성식의 뜻 (2)', basis: 'synthetic' },
        },
      ],
    };
    const roman = composeFromFacts({
      date: DATE,
      books: [synBook],
      unresolvedCourses: [],
      attempts: [{ testingNo: '91009', title: '[DT/ZT] 3-3 합성식의 뜻 Ⅱ', takenDate: DATE, score: 85, itemCount: 4, wrongOrdinals: [2] }],
      clinics: [],
      givenDt: [],
      prestudyChecked: [],
    });
    expect(roman.unmapped).toEqual([]);
    expect(roman.progress.map((l) => l.text)).toEqual([
      '- 가우스 중학교 9학년 1학기(시리즈 1), 대단원3.합성 대단원 > 중단원01.합성 중단원 > 소단원3.합성식의 뜻 (2) DailyTest 기본 85점',
    ]);
  });
});

describe('repair3_due_notices_proposal_and_no_unrequested_given', () => {
  const obs = (fields: Partial<Record<'progress' | 'homework' | 'lessonMemo' | 'attendance' | 'dailyTestAssessment' | 'previousHomeworkAssessment', string>> = {}) => ({
    target: { recordKey: '13', courseKey: '5', membershipKey: '8' },
    previous: { lessonDate: PREV, recordKey: '12' },
    fields: {
      progress: '',
      homework: '',
      lessonMemo: '',
      attendance: '',
      dailyTestAssessment: '-1',
      previousHomeworkAssessment: '-1',
      ...fields,
    },
    wireDigest: 'a'.repeat(64),
    observedAt: '2031-03-10T09:00:00.000Z',
  });
  const books = [resolveStructureBook('(22개정) 초5-1 가우스 2권 v1')!];
  const prevLesson = findPreviousLesson(
    [
      {
        lessonDate: PREV,
        recordStatus: 'observed',
        recordKey: '12',
        fields: [
          { field: 'attendance', value: 'Y' },
          { field: 'progress', value: '- 지난 진도' },
          { field: 'homework', value: '- 지난 숙제' },
          { field: 'lessonMemo', value: '' },
        ],
      },
    ],
    DATE,
  );
  const clinicFacts = {
    date: DATE,
    books,
    unresolvedCourses: [],
    attempts: [{ testingNo: '81001', title: '[필수예제] [가우스] 6-4 색종이고리와 종이학의 무게', takenDate: PREV, score: 75, itemCount: 4, wrongOrdinals: [1] }],
    clinics: [{ kind: 'similar' as const, testingNo: '81001', savedAt: DATE, attemptId: null, confirmedItems: 2, source: 'lesson_apply' as const }],
    givenDt: [],
    prestudyChecked: [],
  };

  test('due notices stand in the draft as a proposal for the teacher and never auto-write lessonMemo', async () => {
    const noticeText = '다음 주 월요일(2031-03-17)에 월말평가를 진행할 예정입니다.';
    const draft = buildDailyRecordDraft({
      nowMs: NOW,
      date: DATE,
      studentKey: SK,
      observation: obs(),
      previousLesson: prevLesson,
      facts: { ...clinicFacts, clinics: [] },
      notes: parseTeacherNotes('[codes]\nattendance = Y\n'),
      lmsCalls: 0,
      unavailable: [],
      factsView: {},
      dueNotices: [{ id: 'R-20310310-SYN', scope: 'class', kind: 'parent_notice', due: DATE, lessonDate: DATE, text: noticeText }],
    });

    expect(draft.proposedNotices).toEqual([
      expect.objectContaining({ id: 'R-20310310-SYN', scope: 'class', text: noticeText, included: false }),
    ]);
    expect(draft.changes.some((c) => c.field === 'lessonMemo')).toBe(false);
    expect(draft.needsTeacher).toContainEqual(
      expect.objectContaining({
        code: 'due_notice_proposed',
        field: 'lessonMemo',
        detail: expect.stringContaining(noticeText),
      }),
    );

    // Once the teacher adds the notice in [lessonMemo], it is written and no longer flagged as unincluded.
    const withMemo = buildDailyRecordDraft({
      nowMs: NOW,
      date: DATE,
      studentKey: SK,
      observation: obs(),
      previousLesson: prevLesson,
      facts: { ...clinicFacts, clinics: [] },
      notes: parseTeacherNotes(`[lessonMemo]\n- ${noticeText}\n`),
      lmsCalls: 0,
      unavailable: [],
      factsView: {},
      dueNotices: [{ id: 'R-20310310-SYN', scope: 'class', kind: 'parent_notice', due: DATE, lessonDate: DATE, text: noticeText }],
    });
    expect(withMemo.changes.find((c) => c.field === 'lessonMemo')?.after).toBe(`- ${noticeText}`);
    expect(withMemo.needsTeacher.some((n) => n.code === 'due_notice_proposed')).toBe(false);

    // parseDueNotices parses the real edu-academy-memory due JSON shape (due_notices), filters internal reminder kinds
    // (follow_up, grade_write, discrepancy, untyped) and future-due notices, and refuses payloads without due_notices.
    const parsed = parseDueNotices(
      {
        student: 'syn-stu',
        lesson_date: DATE,
        memory_as_of: PREV,
        have: [],
        due: ['dailyrecord', 'clinic'],
        bindings: [],
        written_grading: [],
        due_notices: [
          { id: 'R-1', scope: 'class', kind: 'parent_notice', due: DATE, lesson_date: null, text: noticeText },
          { id: 'R-1B', scope: 'student', kind: 'parent_notice', due: '2031-03-17', lesson_date: DATE, text: '오늘 수업 안내입니다.' },
          { id: 'R-2', scope: 'student', kind: 'parent_notice', due: '2031-03-25', lesson_date: '2031-03-20', text: '미래 일정 안내입니다.' },
          { id: 'R-3', scope: 'class', kind: 'parent_notice', due: DATE, lesson_date: null, text: '완료된 안내입니다.', status: 'closed' },
          { id: 'R-4', scope: 'student', kind: 'follow_up', due: DATE, lesson_date: DATE, text: '내부 팔로업 메모' },
          { id: 'R-5', scope: 'class', kind: 'grade_write', due: DATE, lesson_date: DATE, text: '서술형 점수 기록 필요' },
          { id: 'R-6', scope: 'class', kind: 'discrepancy', due: DATE, lesson_date: DATE, text: '내부 불일치 확인' },
          { id: 'R-7', scope: 'class', kind: null, due: DATE, lesson_date: null, text: '분류 없는 내부 메모' },
        ],
      },
      DATE,
    );
    expect(parsed.map((n) => n.id)).toEqual(['R-1', 'R-1B']);
    expect(() =>
      parseDueNotices(
        {
          student: 'syn-stu',
          lesson_date: DATE,
          memory_as_of: PREV,
          have: [],
          due: ['dailyrecord', 'clinic'],
          bindings: [],
          written_grading: [],
        },
        DATE,
      ),
    ).toThrow('memory_due_invalid');
    expect(() => parseDueNotices({ notices: [{ id: 'R-OLD', text: noticeText }] }, DATE)).toThrow('memory_due_invalid');

    // CLI-level check: --memory-due refuses a payload without due_notices with memory_due_invalid (before any LMS call),
    // and accepts a real edu-academy-memory due JSON payload (even without --date, using clock date to filter future notices).
    const cliBase = tmp();
    const badDuePath = join(cliBase, 'bad-due.json');
    writeFileSync(
      badDuePath,
      JSON.stringify({
        student: 'syn-stu',
        lesson_date: DATE,
        memory_as_of: PREV,
        have: [],
        due: ['dailyrecord'],
        bindings: [],
        written_grading: [],
      }),
    );
    const badCli = await runCli(
      ['dailyrecord', 'draft', SK, '--date', DATE, '--memory-due', badDuePath, '--store-dir', join(cliBase, 'store')],
      { principal: PRINCIPAL, credential, now: () => NOW, storeDir: join(cliBase, 'store') },
    );
    expect(badCli.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(badCli.stdout).reasonCode).toBe('memory_due_invalid');

    const goodDuePath = join(cliBase, 'good-due.json');
    writeFileSync(
      goodDuePath,
      JSON.stringify({
        student: 'syn-stu',
        lesson_date: DATE,
        memory_as_of: PREV,
        have: [],
        due: ['dailyrecord'],
        bindings: [],
        due_notices: [
          { id: 'R-CLI-1', scope: 'class', kind: 'parent_notice', due: DATE, lesson_date: null, text: noticeText },
          { id: 'R-CLI-FUT', scope: 'class', kind: 'parent_notice', due: '2031-03-25', lesson_date: null, text: '미래 안내입니다.' },
          { id: 'R-CLI-INT', scope: 'student', kind: 'follow_up', due: DATE, lesson_date: DATE, text: '내부 팔로업' },
        ],
        written_grading: [],
      }),
    );
    const meta = { tier: 'tier1_watermark' as const, hit: true, source: 'local_cache' as const, lmsCalls: 0, latencyMs: 1 };
    const goodCli = await runCli(
      ['dailyrecord', 'draft', SK, '--memory-due', goodDuePath, '--store-dir', join(cliBase, 'store')],
      {
        principal: PRINCIPAL,
        credential,
        now: () => NOW,
        storeDir: join(cliBase, 'store'),
        dailyrecord: {
          readers: {
            readAssessments: (async () => ({ data: { student: { studentKey: SK }, results: [] }, cache: meta })) as unknown as DraftReaders['readAssessments'],
            readStudent: (async () => ({ data: { courses: [] }, cache: meta })) as unknown as DraftReaders['readStudent'],
            readDailyRecord: (async () => ({ data: { records: [] }, cache: meta })) as unknown as DraftReaders['readDailyRecord'],
            readPrestudy: (async () => ({ data: { completed: [] }, cache: meta })) as unknown as DraftReaders['readPrestudy'],
          },
          journal: (async (_rt, _mode, fn) => ({
            value: await fn({
              resolveStudent: async () => ({ studentKey: SK, studentName: 'Synthetic Student' }),
              read: async () => obs(),
              save: async () => [],
            }),
            lmsCalls: 0,
          })) as JournalOpener,
          ledgerPath: null,
          reprintRoot: null,
        },
      },
    );
    expect(goodCli.exitCode).toBe(EXIT_OK);
    const goodData = JSON.parse(goodCli.stdout).data as DailyRecordDraft;
    expect(goodData.proposedNotices.map((n) => n.id)).toEqual(['R-CLI-1']);
    expect(goodData.changes.some((c) => c.field === 'lessonMemo')).toBe(false);
    expect(() => prepareWorkerArgs(['dailyrecord', 'draft', SK, '--memory-due', '/root/nope.json'], '/tmp')).toThrow();
    expect(prepareWorkerArgs(['dailyrecord', 'draft', SK, '--memory-due', 'due.json'], '/var/lib/academy-read/edu-ops/files')).toEqual([
      'dailyrecord',
      'draft',
      SK,
      '--memory-due',
      '/var/lib/academy-read/edu-ops/files/due.json',
    ]);
  });

  test('no given text goes into homework and untouched stored progress raises no refusal during memo-only patch', () => {
    // Blocking finding 2: stored progress + attempt taken TODAY + notes touching only [lessonMemo:replace]
    // leaves progress untouched with zero refusals.
    const todayFacts = {
      ...clinicFacts,
      attempts: [
        ...clinicFacts.attempts,
        { testingNo: '81099', title: '[DT/ZT] 1-6-4 색종이고리와 종이학의 무게', takenDate: DATE, score: 100, itemCount: 4, wrongOrdinals: [] },
      ],
    };
    const patchMemo = buildDailyRecordDraft({
      nowMs: NOW,
      date: DATE,
      studentKey: SK,
      observation: obs({
        progress: '- 하브루타 완료',
        homework: '- 2031-03-12까지\n- 기존 숙제 풀이',
        lessonMemo: '- 이전 안내입니다.',
      }),
      previousLesson: prevLesson,
      facts: todayFacts,
      notes: parseTeacherNotes('[lessonMemo:replace]\n- 수정된 안내입니다.\n'),
      lmsCalls: 0,
      unavailable: [],
      factsView: {},
    });
    expect(patchMemo.changes.map((c) => c.field)).toEqual(['lessonMemo']);
    expect(patchMemo.refusals).toEqual([]);
    expect(patchMemo.needsTeacher.some((n) => n.code === 'homework_deadline_missing')).toBe(false);

    // Guards stay intact: touching progress without :replace, directing [given] progress without :replace, or passing no notes
    // still refuses existing_text_needs_replace on stored progress.
    const touchProgressNoReplace = buildDailyRecordDraft({
      nowMs: NOW,
      date: DATE,
      studentKey: SK,
      observation: obs({ progress: '- 하브루타 완료' }),
      previousLesson: prevLesson,
      facts: todayFacts,
      notes: parseTeacherNotes('[progress]\n- 추가 진도 완료\n'),
      lmsCalls: 0,
      unavailable: [],
      factsView: {},
    });
    expect(touchProgressNoReplace.refusals).toContainEqual(
      expect.objectContaining({ field: 'progress', reasonCode: 'existing_text_needs_replace' }),
    );
    const givenProgressNoReplace = buildDailyRecordDraft({
      nowMs: NOW,
      date: DATE,
      studentKey: SK,
      observation: obs({ progress: '- 하브루타 완료' }),
      previousLesson: prevLesson,
      facts: todayFacts,
      notes: parseTeacherNotes('[given]\nprogress\n'),
      lmsCalls: 0,
      unavailable: [],
      factsView: {},
    });
    expect(givenProgressNoReplace.refusals).toContainEqual(
      expect.objectContaining({ field: 'progress', reasonCode: 'existing_text_needs_replace' }),
    );
    const noNotesStoredProgress = buildDailyRecordDraft({
      nowMs: NOW,
      date: DATE,
      studentKey: SK,
      observation: obs({ progress: '- 하브루타 완료' }),
      previousLesson: prevLesson,
      facts: todayFacts,
      notes: null,
      lmsCalls: 0,
      unavailable: [],
      factsView: {},
    });
    expect(noNotesStoredProgress.refusals).toContainEqual(
      expect.objectContaining({ field: 'progress', reasonCode: 'existing_text_needs_replace' }),
    );

    // Even when homework is empty, notes that do not name homework get no given text in homework.
    const noHomeworkNamed = buildDailyRecordDraft({
      nowMs: NOW,
      date: DATE,
      studentKey: SK,
      observation: obs(),
      previousLesson: prevLesson,
      facts: clinicFacts,
      notes: parseTeacherNotes('[progress]\n- 하브루타 완료\n'),
      lmsCalls: 0,
      unavailable: [],
      factsView: {},
    });
    expect(noHomeworkNamed.changes.some((c) => c.field === 'homework')).toBe(false);
    expect(noHomeworkNamed.composed.given.length).toBe(1);
    expect(noHomeworkNamed.needsTeacher.some((n) => n.code === 'given_material_placement')).toBe(true);
  });
});

describe('repair4_offline_notes_check_and_skill_order', () => {
  test('edu-ops dailyrecord check --notes validates a notes file offline before live draft', async () => {
    const base = tmp();
    const badNotes = join(base, 'bad-notes.txt');
    writeFileSync(badNotes, '[progress]\n- 오답 채점 완료\n[homework]\n- 2031-03-12(수)까지 워크북 풀이\n');
    const bad = await runCli(['dailyrecord', 'check', '--notes', badNotes]);
    expect(bad.exitCode).toBe(EXIT_REFUSED);
    const badJson = JSON.parse(bad.stdout);
    expect(badJson.reasonCode).toBe('dailyrecord_rules_failed');
    expect(badJson.checked).toEqual(expect.arrayContaining(['banned_word', 'deadline_line_form']));
    expect(bad.stdout).not.toContain('오답 채점');

    const goodNotes = join(base, 'good-notes.txt');
    writeFileSync(
      goodNotes,
      '[progress]\n- 하브루타 완료\n[homework]\n- 2031-03-12까지\n- 워크북 6-5 1~4쪽 풀이\n[codes]\nattendance = Y\ndailyTestAssessment = suggested\n',
    );
    const good = await runCli(['dailyrecord', 'check', '--notes', goodNotes]);
    expect(good.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(good.stdout).data).toMatchObject({ ok: true, errors: 0, input: { kind: 'notes' } });
  });

  test('academy-dailyrecord-authoring skill puts offline notes check before live draft and waits until grading finishes', () => {
    const skillPath = join(REPO, 'content/skills/academy-dailyrecord-authoring/SKILL.md');
    const interviewPath = join(REPO, 'content/skills/academy-dailyrecord-authoring/references/interview.md');
    const skill = readFileSync(skillPath, 'utf8');
    const interview = readFileSync(interviewPath, 'utf8');

    const checkIdx = skill.indexOf('dailyrecord check --notes');
    const draftIdx = skill.indexOf('edu-ops dailyrecord draft <student>');
    expect(checkIdx).toBeGreaterThan(0);
    expect(draftIdx).toBeGreaterThan(checkIdx);
    expect(skill.toLowerCase()).toMatch(/after.*grading|grading.*finish/);
    expect(interview.toLowerCase()).toMatch(/after.*grading|grading.*finish/);
  });

  test('CLI help and spec agree with the repaired tool behavior (Note 1)', async () => {
    const help = await runCli(['dailyrecord', 'draft', '--help']);
    expect(help.exitCode).toBe(EXIT_OK);
    expect(help.stdout).not.toContain('default homework');
    expect(help.stdout).toContain('due_notices');

    const spec = readFileSync(join(REPO, 'specs/edu-ops/dailyrecord-g3.md'), 'utf8');
    expect(spec).not.toContain('go to homework (`… 풀이`) unless the notes say `[given] progress` or `omit`');
    expect(spec).toContain('--memory-due');
    expect(spec).toContain('due_notices');
    expect(spec).toContain('proposedNotices');
    expect(spec).toContain('taken_date_unknown');
    expect(spec).toContain('memory_due_invalid');
  });
});
