import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkRealBooks, FACTS_SCHEMA, type Facts } from '../scripts/check-real-books.ts';

// The check that an installation makes of the real books, here on the invented ones without their mark, with facts of their own.
const text = (name: string) => readFileSync(resolve(import.meta.dir, '../data', name), 'utf8');
const real = (name: string) => { const d = JSON.parse(text(name)); delete d.invented; return JSON.stringify(d); };
const PINNED = 'textbook-structure.json', LMS = 'textbook-structure-lms.json';
const pinned = real(PINNED), lms = real(LMS);
const facts: Facts = {
  schemaVersion: FACTS_SCHEMA,
  pinned: JSON.parse(pinned).records.map((r: { filename: string }) => r.filename),
  counts: { books: 14, fromServer: 9, known: 5, serverUnits: [28, 37], units: 31, chapters: 19, paperSections: 283, papers: 277, pages: 15, chaptersAgree: 10, byTitle: 36, byNumber: 1 },
  repeatedLabels: ['9N2Z', '9N3Z'],
  paged: ['9W1E', '9W2E'],
  joined: { '7611': [3, 5] },
  lastCode: { '7598': '6-3' },
  firstCodes: { '7657': ['4-1', '4-2'] },
  chapters: { '7613': ['4', '5', '6'] },
  lines: { courses: ['7619', '7621', '7678', '7679'], pair: ['7678', '7619'] },
  lookups: [{ book: '가우스 중1-1-1', unit: '2-4', units: 3, display: '가우스 중학교 1학년 1학기(시리즈 1)', has: [{ minor: { title: '꽃송이의 묶음' }, matchedBy: ['minor', 'middle', 'lms', 'dailyTest'] }] }],
  resolves: [{ query: { courseKey: '7566', courseName: '초6-1 최상위 v1' }, expect: { status: 'found', basis: 'course_key', bookCode: '9W1E', pinned: null } }],
};

test('check-real-books: the books pass with the facts that are true of them', () => {
  expect(checkRealBooks(pinned, lms, facts)).toEqual([]);
});
test('check-real-books: each fact that is not true of the books is named', () => {
  const wrong = (change: (f: Facts) => void) => { const f = structuredClone(facts); change(f); return checkRealBooks(pinned, lms, f); };
  expect(wrong((f) => void f.pinned.pop())).toEqual(['pinned']);
  const names: Record<keyof Facts['counts'], string> = { books: 'books', fromServer: 'from_server_and_known', known: 'from_server_and_known', serverUnits: 'server_units', units: 'units', chapters: 'chapters', paperSections: 'paper_sections', papers: 'papers', pages: 'pages', chaptersAgree: 'agree_with_print', byTitle: 'agree_with_print', byNumber: 'agree_with_print' };
  for (const [k, name] of Object.entries(names)) expect(wrong((f) => void ((f.counts as any)[k] = 0))).toEqual([name]);
  expect(wrong((f) => void (f.repeatedLabels = []))).toEqual(['labels:9N2Z', 'labels:9N3Z']);
  expect(wrong((f) => void (f.paged = ['9W1E']))).toEqual(['paged']);
  expect(wrong((f) => void (f.joined['7611'] = [3, 3]))).toEqual(['joined:7611']);
  expect(wrong((f) => void (f.joined = { '1': [1, 1] }))).toEqual(['joined:1']);
  expect(wrong((f) => void (f.lastCode['7598'] = '6-2'))).toEqual(['last_code:7598']);
  expect(wrong((f) => void (f.firstCodes['7657'] = ['4-1', '4-1']))).toEqual(['first_codes:7657']);
  expect(wrong((f) => void (f.chapters['7613'] = ['1', '2', '3']))).toEqual(['chapters_of:7613']);
  expect(wrong((f) => void (f.lines = { courses: ['7619'], pair: ['7678', '7621'] }))).toEqual(['lines', 'line_pair']);
  expect(wrong((f) => void (f.lookups[0] = { ...f.lookups[0]!, units: 2, display: 'x', has: [{ minor: { title: 'x' } }] }))).toEqual(['lookup_units:0', 'lookup_display:0', 'lookup_has:0:0']);
  expect(wrong((f) => void f.lookups.push({ book: 'Absent Book' }))).toEqual(['lookup:1']);
  expect(wrong((f) => void (f.resolves[0]!.expect.bookCode = '9W2E'))).toEqual(['resolves:0']);
  expect(wrong((f) => void ((f as { schemaVersion: string }).schemaVersion = 'x'))).toEqual(['facts_schema']);
});
test('check-real-books: a book that changed is found', () => {
  const changed = (change: (d: any) => void) => { const d = JSON.parse(lms); change(d); return checkRealBooks(pinned, JSON.stringify(d), facts); };
  expect(changed((d) => void d.records.pop())).toContain('books');
  expect(changed((d) => void (d.records[0].note = 'x'))).toEqual(['fields:' + JSON.parse(lms).records[0].bookCode]);
  expect(changed((d) => void (d.records[0].uncertain = ['2031-03-09']))).toEqual(['no_date_no_long_number']);
  expect(changed((d) => void (d.records.find((r: any) => r.pinnedFilename).pinnedFilename = 'other.pdf'))[0]).toMatch(/^pinned_of_code:/);
});
test('check-real-books: the invented books, or a directory without the facts, end with 1', async () => {
  expect(checkRealBooks(text(PINNED), lms, facts)).toEqual(['books_invented']);
  expect(checkRealBooks(pinned, text(LMS), facts)).toEqual(['books_invented']);
  const dir = mkdtempSync(join(tmpdir(), 'edu-real-books-'));
  try {
    const run = async () => {
      const p = Bun.spawn([process.execPath, '--no-env-file', resolve(import.meta.dir, '../scripts/check-real-books.ts'), dir], { stdout: 'pipe', stderr: 'pipe' });
      return [await p.exited, JSON.parse(await new Response(p.stdout).text())];
    };
    writeFileSync(join(dir, PINNED), pinned);
    writeFileSync(join(dir, LMS), lms);
    expect(await run()).toEqual([1, { ok: false, failed: 1, first: ['missing:facts.json'] }]);
    writeFileSync(join(dir, 'facts.json'), JSON.stringify(facts));
    expect(await run()).toEqual([0, { ok: true, failed: 0, first: [] }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
