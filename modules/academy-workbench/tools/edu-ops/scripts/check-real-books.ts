/** Holds the contents of the real books against what is known of them. The books and the facts lie together on the server, outside this
 * repository (EDU_OPS_TEXTBOOK_DIR, default /root/workspace/private/textbook-structure: textbook-structure.json,
 * textbook-structure-lms.json, facts.json), for the repository holds invented books only. install-worker.sh runs it before it builds,
 * so every installation, and every rehearsal of gang-a that begins with one, proves them; a book that is read anew without its fact
 * stops there. It prints counts and the names of facts that fail, never a title.
 * Usage: bun scripts/check-real-books.ts [<directory>] */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildTextbookIndex, lookupTextbookToc, pinnedBookOfCode, resolveCourse, type CourseQuery } from '../src/textbook-toc.ts';
import { buildLmsStructureIndex, lineOf, unitCodeOf, unitLabelOf, type LmsStructureRecord } from '../src/textbook-structure-lms.ts';

export const REAL_BOOKS = process.env.EDU_OPS_TEXTBOOK_DIR || '/root/workspace/private/textbook-structure';
export const FACTS_SCHEMA = 'academy.real-books/1';
/** What is known of the real books. Each member was an assertion on the real data before the repository held invented books. */
export type Facts = {
  schemaVersion: typeof FACTS_SCHEMA;
  /** The file names of the pinned books, all of them. */
  pinned: string[];
  counts: { books: number; fromServer: number; known: number; serverUnits: [number, number]; units: number; chapters: number; paperSections: number; papers: number; pages: number; chaptersAgree: number; byTitle: number; byNumber: number };
  /** Books in which two units may share a label, and the books whose sections have pages. */
  repeatedLabels: string[];
  paged: string[];
  /** By course: [units of the server, printed units]; the last code; the first codes; the chapters. */
  joined: Record<string, [number, number]>;
  lastCode: Record<string, string>;
  firstCodes: Record<string, string[]>;
  chapters: Record<string, string[]>;
  /** Courses that are versions of one book. */
  lines: { courses: string[]; pair: [string, string] };
  /** A book and a unit as the tools are asked for them; one of the units found has each of these members. */
  lookups: { book: string; unit?: string; units?: number; display?: string; has?: Record<string, unknown>[] }[];
  resolves: { query: CourseQuery; expect: Record<string, unknown> }[];
};

const compact = (s: string) => s.normalize('NFKC').replace(/[\s·,()[\].×÷＋+\-~∼－]/g, '');
const serverUnits = (r: LmsStructureRecord) => [...new Map(r.units.map((u) => [u.sunitKey, u])).values()];
/** Every member of the expected value is in the found one. */
const holds = (got: any, want: any): boolean =>
  want !== null && typeof want === 'object' && !Array.isArray(want) ? got !== null && typeof got === 'object' && Object.keys(want).every((k) => holds(got[k], want[k])) : JSON.stringify(got) === JSON.stringify(want);

/** The names of the facts that do not hold; none when all do. */
export function checkRealBooks(pinnedText: string, lmsText: string, facts: Facts): string[] {
  const bad: string[] = [];
  const is = (name: string, got: unknown, want: unknown) => void (JSON.stringify(got) === JSON.stringify(want) || bad.push(name));
  const pinned = JSON.parse(pinnedText), lms = JSON.parse(lmsText);
  if ('invented' in pinned || 'invented' in lms) return ['books_invented'];
  if (facts.schemaVersion !== FACTS_SCHEMA) return ['facts_schema'];
  const index = buildTextbookIndex(pinned), records = buildLmsStructureIndex(lms);
  is('pinned', pinned.records.map((r: { filename: string }) => r.filename).sort(), [...facts.pinned].sort());
  for (const r of pinned.records) if (!/^[a-f0-9]{64}$/.test(r.sourceSha256) || !(r.units.length > 0)) bad.push('pinned_record:' + r.filename);

  const sum = (list: LmsStructureRecord[], of: (r: LmsStructureRecord) => number) => list.reduce((n, r) => n + of(r), 0);
  const fromServer = records.filter((r) => r.pinnedFilename === null), known = records.filter((r) => r.pinnedFilename !== null), c = facts.counts;
  is('books', [records.length, new Set(records.map((r) => r.bookCode)).size, new Set(records.flatMap((r) => r.courseKeys)).size], [c.books, c.books, c.books]);
  is('order', records.map((r) => r.bookCode), records.map((r) => r.bookCode).sort());
  is('from_server_and_known', [fromServer.length, known.length], [c.fromServer, c.known]);
  is('server_units', [sum(fromServer, (r) => serverUnits(r).length), sum(known, (r) => serverUnits(r).length)], c.serverUnits);
  is('units', sum(fromServer, (r) => r.units.length), c.units);
  is('chapters', sum(fromServer, (r) => new Set(r.units.map((u) => u.major.no)).size), c.chapters);
  for (const r of records) {
    const labels = r.units.map(unitLabelOf);
    if (r.pinnedFilename === null && !facts.repeatedLabels.includes(r.bookCode)) is('labels:' + r.bookCode, new Set(labels).size, labels.length);
    if (r.pinnedFilename === null) for (const u of r.units) is('code:' + r.bookCode, unitCodeOf(u).split('-')[0], u.major.no);
    is('pinned_of_code:' + r.bookCode, pinnedBookOfCode(r.bookCode, index)?.filename ?? null, r.pinnedFilename);
    for (const q of [{ courseKey: r.courseKeys[0]! }, { bookCode: r.bookCode }]) {
      const got = resolveCourse(q, { index, file: records, all: records });
      is('resolve:' + r.bookCode, got.status === 'found' ? [got.bookCode, got.pinned?.filename ?? null] : got.status, [r.bookCode, r.pinnedFilename]);
    }
    is('fields:' + r.bookCode, Object.keys(r), ['bookCode', 'courseKeys', 'volumes', 'pinnedFilename', 'units', 'sources', 'uncertain']);
    for (const v of r.volumes) is('fields:' + r.bookCode, Object.keys(v), ['bookNo', 'volume', 'majors', 'basis']);
    for (const u of r.units) {
      is('fields:' + r.bookCode, Object.keys(u), ['major', 'middle', 'minor', 'bunitKey', 'sunitKey', 'sections']);
      for (const s of u.sections) is('fields:' + r.bookCode, Object.keys(s).filter((k) => !['order', 'name', 'stepType', 'status', 'paperNo', 'page'].includes(k)), []);
    }
  }
  const sections = records.flatMap((r) => serverUnits(r).flatMap((u) => u.sections.map((s) => ({ ...s, book: r.bookCode })))), paged = sections.filter((s) => s.page !== undefined);
  is('paper_sections', sections.filter((s) => s.stepType === 4).length, c.paperSections);
  is('papers', sections.filter((s) => s.status === 'paper_observed').length, c.papers);
  is('paper_number_iff_seen', sections.filter((s) => (s.paperNo !== undefined) !== (s.status === 'paper_observed')).length, 0);
  is('pages', paged.length, c.pages);
  is('paged', [...new Set(paged.map((s) => s.book))].sort(), [...facts.paged].sort());

  let chaptersAgree = 0, byTitle = 0, byNumber = 0;
  for (const r of known) {
    const s = index.structures.get(r.pinnedFilename!) as unknown as { chapters: { no: string; title: string }[]; units: any[] } | undefined;
    if (!s) { bad.push('pinned_missing:' + r.bookCode); continue; }
    for (const m of new Map(r.units.map((u) => [u.major.no, u.major])).values()) if (compact(s.chapters.find((x) => x.no === m.no)?.title ?? '') === compact(m.title)) chaptersAgree++; else bad.push('chapter_title:' + r.bookCode);
    for (const u of r.units) {
      const title = compact((u.middle ?? u.minor ?? u.major).title), own = (x: any) => (x.recordUnit === 'middle' ? x.middle : (x.minor ?? x.major));
      if (s.units.some((x) => compact(own(x).title) === title)) byTitle++;
      else if (s.units.some((x) => x.codes.lms.code === unitCodeOf(u))) byNumber++;
    }
  }
  is('agree_with_print', [chaptersAgree, byTitle, byNumber], [c.chaptersAgree, c.byTitle, c.byNumber]);

  const course = (key: string) => records.find((r) => r.courseKeys.includes(key));
  const each = <V>(name: string, of: Record<string, V>, got: (r: LmsStructureRecord, want: V) => unknown) => {
    for (const [key, want] of Object.entries(of)) { const r = course(key); is(name + ':' + key, r && got(r, want), want); }
  };
  each('joined', facts.joined, (r) => [serverUnits(r).length, r.units.length]);
  each('last_code', facts.lastCode, (r) => unitCodeOf(r.units.at(-1)!));
  each('first_codes', facts.firstCodes, (r, want) => r.units.slice(0, want.length).map(unitCodeOf));
  each('chapters_of', facts.chapters, (r) => [...new Set(r.units.map((u) => u.major.no))]);
  is('lines', records.filter((r) => lineOf(r, records).length).map((r) => r.courseKeys[0]).sort(), [...facts.lines.courses].sort());
  const [one, other] = facts.lines.pair.map(course);
  is('line_pair', one && other ? lineOf(one, records) : null, [other?.bookCode]);
  is('no_date_no_long_number', [/\d{7}/.test(lmsText.replace(/"paperNo":"\d+"/g, '')), /20\d{6}|20\d\d-\d\d|pupil|student|학생/.test(lmsText)], [false, false]);

  facts.lookups.forEach((l, i) => {
    const out: any = lookupTextbookToc(l.book, l.unit, index), s = out.records?.[0]?.structure, units: any[] = s?.units ?? [];
    if (out.status !== 'observed' || out.matchCount !== 1) return void bad.push('lookup:' + i);
    if (l.units !== undefined) is('lookup_units:' + i, units.length, l.units);
    if (l.display !== undefined) is('lookup_display:' + i, s.bookDisplay?.text, l.display);
    (l.has ?? []).forEach((want, j) => void (units.some((u) => holds(u, want)) || bad.push('lookup_has:' + i + ':' + j)));
  });
  facts.resolves.forEach((r, i) => void (holds(resolveCourse(r.query, { index, file: records, all: records }), r.expect) || bad.push('resolves:' + i)));
  return [...new Set(bad)];
}

if (import.meta.main) {
  const dir = resolve(process.argv[2] ?? REAL_BOOKS), names = ['textbook-structure.json', 'textbook-structure-lms.json', 'facts.json'] as const;
  const missing = names.filter((n) => !existsSync(resolve(dir, n)));
  let bad: string[] = missing.map((n) => 'missing:' + n);
  if (!missing.length) {
    const [pinned, lms, facts] = names.map((n) => readFileSync(resolve(dir, n), 'utf8'));
    try { bad = checkRealBooks(pinned!, lms!, JSON.parse(facts!) as Facts); } catch (error) { bad = ['unreadable:' + (error as Error).message.slice(0, 80)]; }
  }
  console.log(JSON.stringify({ ok: !bad.length, failed: bad.length, first: bad.slice(0, 10) }));
  process.exit(bad.length ? 1 : 0);
}
