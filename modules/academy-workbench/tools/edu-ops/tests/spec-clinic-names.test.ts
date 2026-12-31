import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AcademyCredential, AcademyPrincipal } from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { changeSha256Of } from '../../../../../apps/academy/dc-gang-a/src/lms/gatedWriteLedger.ts';
import { AcademyReadCache } from '../src/cache.ts';
import { saveClinicReprint } from '../src/clinic-reprint-cache.ts';
import { composeFromFacts, runDailyRecordDraft, type DraftReaders, type JournalOpener } from '../src/dailyrecord-g3.ts';
import { resolveStructureBook } from '../src/dailyrecord-structure.ts';
import { runLessonPlan, type LessonReaders } from '../src/lesson.ts';
import type { ReaderRuntime } from '../src/readers.ts';

// Synthetic values only: invented keys and titles of the invented books; no network, no host store.
const PRINCIPAL: AcademyPrincipal = { teacherLabel: 'Synthetic Teacher', teacherKey: '99001', collegeKey: '88001' };
const credential = (): AcademyCredential => ({ username: 'synthetic-teacher', password: ['syn', 'pw'].join('-') });
const SK = '77001';
const DATE = '2031-03-10';
const NOW = Date.parse('2031-03-10T09:00:00Z');
const AT = '2031-03-10T08:00:00.000Z';

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'edu-ops-clinic-names-'));
  chmodSync(d, 0o700);
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const similar = (testingNo: string, mode: string, count: number, studentKey = SK) => ({ kind: 'clinic', studentKey, testingNo, clinicMode: mode, similar: { create: 1, mode, exam_cnt: count }, advance: { create: 0 } });
const custom = (testingNo: string) => ({
  kind: 'clinic', studentKey: SK, testingNo, clinicMode: 'custom',
  similar: { create: 1, mode: 'custom', exam_cnt: 0, pat_list: [{ pat_no: 501, d4_cnt: 0, d3_cnt: 3, d2_cnt: 0, d1_cnt: 0 }] },
  advance: { create: 0 },
});
const book = (testingNos: string[]) => ({ kind: 'book_incorrect', studentKey: SK, courseKey: '501', bookNo: '12', testingNos });
const scopeOf = (c: Record<string, unknown>) => (c.kind === 'clinic' ? 'clinic:' + c.testingNo : 'book_incorrect:' + c.courseKey + ':' + c.bookNo);

/** One saved paper: its ledger row and, with items, its reprint entry (as clinic save writes them). */
function saved(base: string, attemptId: string, change: Record<string, unknown>, items: number | null, at = AT): string {
  if (items !== null) {
    const kind = change.kind as 'clinic' | 'book_incorrect';
    saveClinicReprint(
      join(base, 'reprint'),
      {
        attemptId, kind, studentKey: String(change.studentKey), scopeKey: scopeOf(change), keyNo: '1',
        printList: [{ paper_type: kind === 'clinic' ? 'similar' : 'incorrect', exam_list: Array.from({ length: items }, (_, i) => ({ exam_no: i + 1 })) }],
        ...(kind === 'book_incorrect' ? { testingNos: change.testingNos as string[] } : {}),
      },
      Date.parse(at),
    );
  }
  return JSON.stringify({ kind: 'attempt', tool: 'academy_clinic_paper', step: 'reconciled', state: 'persisted', at, attemptId, studentKey: change.studentKey, scopeKey: scopeOf(change), changeSha256: changeSha256Of(change) });
}

const wrong = (patNo: string) => ({ ordinal: 1, lectureKey: '100001', patNo, patName: 'pattern ' + patNo, result: 'X' });
const attempt = (testingNo: string, title: string) => ({ testing_no: testingNo, paper_no: '9' + testingNo, paper_title: title, taken_date: '2031-03-08', score: 75, item_count: 4, items: [wrong(testingNo)] });
const RESULTS = [
  attempt('81003', '[실력쌓기] [가우스] 6-5 연꼬리와 바람개비의 무게'),
  attempt('81002', '[유형다지기] [가우스] 6-5 연꼬리와 바람개비의 무게'),
  attempt('81001', '[필수예제] [가우스] 6-4 색종이고리와 종이학의 무게'),
];
const meta = { tier: 'tier1_watermark' as const, hit: true, source: 'local_cache' as const, lmsCalls: 0, latencyMs: 1 };
const runtime = (base: string): ReaderRuntime => ({ cache: new AcademyReadCache({ storeDir: join(base, 'store'), ontRunner: null, now: () => NOW }), principal: PRINCIPAL, credential, sessionCache: null, noSessionCache: true });

async function draft(base: string, rows: string[], stageClinics?: unknown[]) {
  const ledgerPath = join(base, 'ledger.jsonl');
  writeFileSync(ledgerPath, rows.join('\n') + '\n', { mode: 0o600 });
  const approvals = join(base, 'approvals');
  if (stageClinics) {
    mkdirSync(approvals);
    const stage = { schema: 'edu-ops.lesson-stage/1', planG1: 'c'.repeat(64), studentKey: SK, date: DATE, clinics: stageClinics, dtSources: [], dtErrors: [], uncertain: false, lmsWrites: 1, lmsReads: 1 };
    writeFileSync(join(approvals, 'c'.repeat(64) + '.json'), JSON.stringify({ studentKey: SK, date: DATE, status: 'done', stage }));
  }
  const rt = runtime(base);
  try {
    return await runDailyRecordDraft(
      rt,
      { studentKey: SK, date: DATE, notesText: '[given]\nhomework\n' },
      {
        readers: {
          readAssessments: (async () => ({ data: { student: { studentKey: SK }, results: RESULTS }, cache: meta })) as unknown as DraftReaders['readAssessments'],
          readStudent: (async () => ({ data: { courses: [{ course_key: 501, course_name: '(22개정) 초5-1 가우스 2권 v1' }] }, cache: meta })) as unknown as DraftReaders['readStudent'],
          readDailyRecord: (async () => ({ data: { records: [] }, cache: meta })) as unknown as DraftReaders['readDailyRecord'],
          readPrestudy: (async () => ({ data: { completed: [] }, cache: meta })) as unknown as DraftReaders['readPrestudy'],
        },
        journal: (async (_rt, _mode, fn) => ({
          value: await fn({
            resolveStudent: async () => ({ studentKey: SK, studentName: 'Synthetic Student' }),
            read: async () => ({
              target: { recordKey: '13', courseKey: '5', membershipKey: '8' },
              previous: null,
              fields: { progress: '', homework: '', lessonMemo: '', attendance: '', dailyTestAssessment: '-1', previousHomeworkAssessment: '-1' },
              wireDigest: 'a'.repeat(64),
              observedAt: '2031-03-10T09:00:00.000Z',
            }),
            save: async () => [],
          }),
          lmsCalls: 0,
        })) as JournalOpener,
        ledgerPath,
        reprintRoot: join(base, 'reprint'),
        lessonApprovalsDir: stageClinics ? approvals : null,
      },
    );
  } finally {
    rt.cache.close();
  }
}

describe('edu_ops_dailyrecord_g3_r1b_clinic_names', () => {
  test('edu_ops_dailyrecord_g3_r1b_clinic_names: wrong items are 오답클리닉, similar items 유사클리닉, counted apart; chosen types go to the teacher', async () => {
    const base = tmp();
    const plan = await draft(base, [
      saved(base, 'syn-book', book(['81002', '81003']), 6),
      saved(base, 'syn-multiply', similar('81001', 'multiply', 1), 2),
      saved(base, 'syn-divide', similar('81002', 'divide', 10), 10),
      // The same attempt is the source of a custom paper too: it is its own paper, not hidden by the multiply one.
      saved(base, 'syn-custom', custom('81001'), 3),
      saved(base, 'syn-yesterday', similar('81003', 'multiply', 1), 5, '2031-03-09T08:00:00.000Z'),
      saved(base, 'syn-other', similar('81003', 'multiply', 1, '77002'), 5),
    ]);
    expect(plan.changes.find((c) => c.field === 'homework')?.after).toBe('- 가우스 5-1-2, 오답클리닉 6문항 풀이\n- 가우스 5-1-2, 유사클리닉 12문항 풀이');
    const asked = plan.needsTeacher.filter((n) => n.code === 'clinic_kind_unproved');
    expect(asked).toHaveLength(1);
    expect(asked[0]!.sources).toEqual(['clinic:81001']);
    expect(asked[0]!.detail).toContain('3문항');
    expect(asked[0]!.detail).toContain('재시험클리닉');
  });

  test('edu_ops_dailyrecord_g3_r1b_clinic_names: a change saved twice on one day counts once; an unknown count is named, not zero', async () => {
    const base = tmp();
    const plan = await draft(base, [
      saved(base, 'syn-1', similar('81001', 'multiply', 1), 2, '2031-03-10T07:00:00.000Z'),
      saved(base, 'syn-2', similar('81001', 'multiply', 1), 2),
      saved(base, 'syn-book', book(['81002']), null),
    ]);
    expect(plan.composed.given.map((l) => l.text)).toEqual(['- 가우스 5-1-2, 오답클리닉', '- 가우스 5-1-2, 유사클리닉 2문항']);
    expect(plan.needsTeacher).toContainEqual(expect.objectContaining({ code: 'clinic_count_unconfirmed', sources: ['book_incorrect:501:12'] }));
  });

  test('edu_ops_dailyrecord_g3_r1b_clinic_names: a paper of lesson apply is counted once with its ledger row, and one saved before it keeps the kind of the ledger', async () => {
    const base = tmp();
    const plan = await draft(
      base,
      [saved(base, 'syn-1', similar('81001', 'multiply', 1), 2), saved(base, 'syn-custom', custom('81002'), 3)],
      [
        { testingNo: '81001', status: 'saved', attemptId: 'syn-1', confirmedItems: 2 },
        { testingNo: '81002', status: 'already_saved', attemptId: 'syn-custom', confirmedItems: 3 },
      ],
    );
    expect(plan.composed.given.map((l) => l.text)).toEqual(['- 가우스 5-1-2, 유사클리닉 2문항']);
    expect(plan.needsTeacher.filter((n) => n.code === 'clinic_kind_unproved').map((n) => n.sources)).toEqual([['clinic:81002']]);
  });

  test('edu_ops_dailyrecord_g3_r1b_clinic_names: a paper of lesson apply without a ledger row goes to the teacher, never into a line', async () => {
    const plan = await draft(tmp(), [], [{ testingNo: '81001', status: 'saved', attemptId: 'syn-lost', confirmedItems: 2 }]);
    expect(plan.composed.given).toEqual([]);
    expect(plan.needsTeacher.filter((n) => n.code === 'clinic_kind_unproved').map((n) => n.sources)).toEqual([['clinic:81001']]);
  });

  test('edu_ops_dailyrecord_g3_r1b_clinic_names: a change of lesson apply saved again later that day counts once, the newest', async () => {
    const base = tmp();
    const plan = await draft(
      base,
      [saved(base, 'syn-1', similar('81001', 'multiply', 1), 2, '2031-03-10T07:00:00.000Z'), saved(base, 'syn-2', similar('81001', 'multiply', 1), 3)],
      [{ testingNo: '81001', status: 'saved', attemptId: 'syn-1', confirmedItems: 2 }],
    );
    expect(plan.composed.given.map((l) => l.text)).toEqual(['- 가우스 5-1-2, 유사클리닉 3문항']);
  });

  test('edu_ops_dailyrecord_g3_r1b_clinic_names: the sections of a wrong-note paper name its book before its course key does', () => {
    const books = ['(22개정) 초5-1 가우스 2권 v1', '(22개정) 초5-1 가우스 1권 v1'].map((n) => resolveStructureBook(n)!);
    const comp = composeFromFacts({
      date: DATE, books, unresolvedCourses: [], givenDt: [], prestudyChecked: [],
      bookOfCourse: { '501': books[1]!.book },
      attempts: [{ testingNo: '81002', title: '[유형다지기] [가우스] 6-5 연꼬리와 바람개비의 무게', takenDate: '2031-03-08', score: 75, itemCount: 4, wrongOrdinals: [1] }],
      clinics: [{ kind: 'wrong_items', testingNo: null, courseKey: '501', bookNo: '12', testingNos: ['81002'], savedAt: AT, attemptId: 'syn-book', confirmedItems: 1, source: 'ledger' }],
    });
    expect(comp.given.map((l) => l.text)).toEqual(['- 가우스 5-1-2, 오답클리닉 1문항']);
  });
});

describe('edu_ops_lesson_r1a_wrong_note_papers', () => {
  const plan = async (base: string, rows: string[]) => {
    const ledgerPath = join(base, 'ledger.jsonl');
    writeFileSync(ledgerPath, rows.join('\n') + '\n', { mode: 0o600 });
    const rt = runtime(base);
    try {
      return await runLessonPlan(rt, { studentKey: SK, date: DATE, ledgerPath, reprintRoot: join(base, 'reprint') }, {
        readAssessments: (async () => ({ data: { student: { studentKey: SK }, results: RESULTS }, cache: meta })) as unknown as LessonReaders['readAssessments'],
        readDailyRecord: (async () => ({ data: { records: [] }, cache: meta })) as unknown as LessonReaders['readDailyRecord'],
        readPrestudy: (async () => ({ data: { waiting: [] }, cache: meta })) as unknown as LessonReaders['readPrestudy'],
        readPaper: (async () => ({ data: {}, cache: meta })) as unknown as LessonReaders['readPaper'],
      });
    } finally {
      rt.cache.close();
    }
  };

  test('edu_ops_lesson_r1a_wrong_note_papers: a wrong-note paper marks its sections as given and hides none from the similar clinic', async () => {
    const base = tmp();
    const p = await plan(base, [saved(base, 'syn-book', book(['81002', '81003']), 6), saved(base, 'syn-1', similar('81001', 'multiply', 1), 2)]);
    const by = Object.fromEntries(p.s2.sections.map((x) => [x.testingNo, x]));
    expect(by['81003']!.wrongNote).toEqual({ at: AT, attemptId: 'syn-book', source: 'ledger' });
    expect(by['81003']!.clinicked).toBeNull();
    expect(by['81001']!.wrongNote).toBeUndefined();
    expect(by['81001']!.clinicked).toMatchObject({ attemptId: 'syn-1' });
    expect(p.s3.selected).toEqual(['81003', '81002']);
    expect(p.s3.rule).toContain('wrongNote');
    expect(p.s3.wrongNotePapers).toEqual([{ courseKey: '501', bookNo: '12', testingNos: ['81002', '81003'], at: AT, attemptId: 'syn-book' }]);
  });

  test('edu_ops_lesson_r1a_wrong_note_papers: a paper whose sections no entry kept is listed by its book and marks no section', async () => {
    const base = tmp();
    const p = await plan(base, [saved(base, 'syn-book', book(['81002']), null)]);
    expect(p.s2.sections.some((x) => x.wrongNote)).toBe(false);
    expect(p.s3.wrongNotePapers).toEqual([{ courseKey: '501', bookNo: '12', testingNos: null, at: AT, attemptId: 'syn-book' }]);
  });
});
