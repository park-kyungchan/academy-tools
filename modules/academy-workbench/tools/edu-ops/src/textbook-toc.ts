import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { courseKeyOf, lineOf, type LmsStructureRecord } from './textbook-structure-lms.ts';

/**
 * Pure textbook TOC & structure index reader (`data/textbook-structure.json`, schema `academy.textbook-structure/2`).
 * Owned by `edu-ops` with zero external package dependencies, zero network calls, and zero LMS requests.
 */

export type TocUnit = { chapter: string; chapterTitle: string | null; code: string | null; title: string; pages: string };
export type TocRecord = {
  book: string;
  aliases: string[];
  pdfTitle: string | null;
  schoolLevel: 'elementary' | 'middle' | 'high';
  filename: string;
  sourceSha256: string;
  noTextToc: boolean;
  toc: string | null;
  units: TocUnit[] | null;
  outline: string[];
};
export type StructureUnit = {
  major: { no: string; code: string };
  middle: { code: string } | null;
  minor: { code: string } | null;
  codes: Record<string, { code: string | null; basis: string }>;
};
export type StructureRecord = {
  filename: string;
  sourceSha256: string;
  chapters: { no: string }[];
  units: StructureUnit[];
} & Record<string, unknown>;
export type UnifiedRecord = StructureRecord & {
  aliases: string[];
  pdfTitle: string | null;
  noTextToc: boolean;
  toc: string | null;
  tocUnits: TocUnit[] | null;
  outline: string[];
  book: string;
  schoolLevel: 'elementary' | 'middle' | 'high';
};

type Parsed =
  | { brand: string; level: string; grade: string; term: string; volume: string | null }
  | { brand: string; subject: string; volume: string | null };

export type TextbookIndex = {
  records: TocRecord[];
  structures: Map<string, StructureRecord>;
  parsed: Map<TocRecord, Parsed>;
  allSeriesWords: string[];
  sha256: string;
};

const compact = (s: string) => s.normalize('NFC').replace(/\s+/g, '');

function parseBook(book: string): Parsed {
  const low = /^(\S+) (중)?(\d)-(\d)(?:-(\d))?$/.exec(book);
  if (low) return { brand: low[1]!, level: low[2] ?? '', grade: low[3]!, term: low[4]!, volume: low[5] ?? null };
  const high = /^(\S+) (.+?)(?: (\d)권)?$/.exec(book)!;
  return { brand: high[1]!, subject: high[2]!, volume: high[3] ?? null };
}

const seriesWordsOf = (r: TocRecord, parsed: Map<TocRecord, Parsed>) => [
  parsed.get(r)!.brand,
  ...r.aliases.filter((a) => !/수학|미적분|확률|통계|대수|기하/.test(a)),
];

export function buildTextbookIndex(data: unknown, sha256 = ''): TextbookIndex {
  if (
    !data ||
    typeof data !== 'object' ||
    (data as { schemaVersion?: unknown }).schemaVersion !== 'academy.textbook-structure/2' ||
    !Array.isArray((data as { records?: unknown }).records)
  ) {
    throw new Error('textbook_structure_schema_invalid');
  }
  const rawRecords = (data as { records: UnifiedRecord[] }).records;
  const records: TocRecord[] = [];
  const structures = new Map<string, StructureRecord>();
  for (const raw of rawRecords) {
    const { aliases, pdfTitle, noTextToc, toc, tocUnits, outline, ...rest } = raw;
    const tocRecord: TocRecord = {
      book: raw.book,
      aliases: Array.isArray(aliases) ? aliases : [],
      pdfTitle: pdfTitle ?? null,
      schoolLevel: raw.schoolLevel,
      filename: raw.filename,
      sourceSha256: raw.sourceSha256,
      noTextToc: Boolean(noTextToc),
      toc: toc ?? null,
      units: tocUnits ?? null,
      outline: Array.isArray(outline) ? outline : [],
    };
    records.push(tocRecord);
    structures.set(raw.filename, rest as StructureRecord);
  }
  const parsed = new Map(records.map((r) => [r, parseBook(r.book)]));
  const allSeriesWords = [...new Set(records.flatMap((r) => seriesWordsOf(r, parsed)))];
  return { records, structures, parsed, allSeriesWords, sha256 };
}

export function resolveDefaultTextbookStructurePath(baseDir?: string): string {
  const moduleDir = import.meta.dir ?? dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.EDU_OPS_TEXTBOOK_STRUCTURE_PATH || null,
    process.env.ACADEMY_TEXTBOOK_STRUCTURE_PATH || null,
    baseDir ? resolve(baseDir, 'textbook-structure.json') : null,
    baseDir ? resolve(baseDir, 'data/textbook-structure.json') : null,
    resolve(moduleDir, 'data/textbook-structure.json'),
    resolve(moduleDir, '../data/textbook-structure.json'),
    resolve(process.cwd(), 'data/textbook-structure.json'),
    resolve(process.cwd(), 'tools/edu-ops/data/textbook-structure.json'),
    resolve(process.cwd(), 'modules/academy-workbench/tools/edu-ops/data/textbook-structure.json'),
  ].filter((p): p is string => typeof p === 'string' && p.length > 0);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('textbook_structure_not_found');
}

const defaultCache = new Map<string, TextbookIndex>();

export function loadDefaultTextbookIndex(baseDir?: string): TextbookIndex {
  const path = resolveDefaultTextbookStructurePath(baseDir);
  const cached = defaultCache.get(path);
  if (cached) return cached;
  const raw = readFileSync(path);
  const sha256 = createHash('sha256').update(raw).digest('hex');
  const index = buildTextbookIndex(JSON.parse(raw.toString('utf8')), sha256);
  defaultCache.set(path, index);
  return index;
}

/**
 * The book's structure, or the units of one chapter whose code in any source (printed minor, middle group, LMS, DailyTest,
 * DailyRecord) is the asked unit; each unit lists the sources that matched.
 */
function structureFor(filename: string, unit: string | undefined, index: TextbookIndex) {
  const s = index.structures.get(filename);
  if (!s) return null;
  if (!unit) return s;
  const chapter = unit.split('-')[0]!;
  const whole = !unit.includes('-');
  const units = s.units
    .filter((u) => !whole || u.major.no === chapter)
    .map((u) => {
      const by = [
        ['minor', u.minor?.code],
        ['middle', u.middle?.code],
        ...Object.entries(u.codes).map(([k, v]) => [k, v.code]),
      ]
        .filter(([, c]) => c === unit)
        .map(([k]) => k as string);
      return { ...u, matchedBy: whole ? ['chapter'] : by };
    })
    .filter((u) => u.matchedBy.length);
  const majors = new Set(units.map((u) => u.major.no));
  return { ...s, chapters: s.chapters.filter((c) => majors.has(c.no)), units };
}

// Natural grade and term names: `5학년 1학기` is `5-1`, `중1 1학기` and `중학교 1학년 1학기` are `중1-1`.
const gradeTermWords = (q: string) => q.replace(/(?:(초|중|고)(?:등학교|학교|등)?\s*)?(\d)\s*(?:학년)?\s*(\d)\s*학기/g, '$1$2-$3');

function match(query: string, index: TextbookIndex): { found: TocRecord[]; suggestions: string[] } {
  const { records, parsed, allSeriesWords } = index;
  const q = gradeTermWords(query.normalize('NFC').replace(/\s+/g, ' ').trim());
  const c = compact(q);
  const exact = records.filter((r) => r.filename === q || r.filename === q + '.pdf' || compact(r.book) === c);
  if (exact.length) return { found: exact, suggestions: [] };
  const named = allSeriesWords.filter((w) => c.includes(compact(w)));
  const gradeTerm = /(초|중|고)?\s*(\d)\s*-\s*(\d)(?:\s*-\s*(\d))?/.exec(q);
  const gradeOnly = gradeTerm ? null : /(?:(초|중|고)(?:등학교|학교|등)?\s*(\d)(?![\d-])|(\d)\s*학년)/.exec(q);
  const grade = gradeTerm
    ? { level: gradeTerm[1], grade: gradeTerm[2], term: gradeTerm[3] }
    : gradeOnly
      ? { level: gradeOnly[1], grade: gradeOnly[2] ?? gradeOnly[3], term: undefined }
      : null;
  const volume = gradeTerm?.[4] ?? /(\d)\s*권/.exec(q)?.[1] ?? null;
  const brandOk = (r: TocRecord) => !named.length || seriesWordsOf(r, parsed).some((w) => named.includes(w));
  // 가우스플러스 is a separate workbook with no sample PDF: never answer it with a 가우스 book.
  let found = /플러스/.test(c)
    ? []
    : records.filter((r) => {
        const p = parsed.get(r)!;
        if (!brandOk(r)) return false;
        if ('grade' in p) {
          return (
            !!grade &&
            p.grade === grade.grade &&
            (!grade.term || p.term === grade.term) &&
            (grade.level === '중') === (p.level === '중') &&
            grade.level !== '고' &&
            (!volume || !p.volume || p.volume === volume)
          );
        }
        return [p.subject, ...r.aliases].some((s) => c.includes(compact(s))) && (!volume || p.volume === volume);
      });
  const subjectLength = (r: TocRecord) => {
    const p = parsed.get(r)!;
    return 'subject' in p ? Math.max(...[p.subject, ...r.aliases].filter((s) => c.includes(compact(s))).map((s) => compact(s).length)) : 0;
  };
  const longest = Math.max(0, ...found.map(subjectLength));
  found = found.filter((r) => subjectLength(r) === longest);
  if (found.length) return { found, suggestions: [] };
  const sameGrade = (r: TocRecord) => {
    const p = parsed.get(r)!;
    return !!grade && 'grade' in p && p.grade === grade.grade && (grade.level === '중') === (p.level === '중');
  };
  const score = (r: TocRecord) => (named.length && brandOk(r) ? 1 : 0) + (sameGrade(r) ? 2 : 0);
  const suggestions = records
    .filter((r) => score(r) > 0)
    .sort((a, b) => score(b) - score(a) || (a.book < b.book ? -1 : a.book > b.book ? 1 : 0))
    .map((r) => r.book)
    .slice(0, 20);
  return { found: [], suggestions };
}

function forUnit(record: TocRecord, unit: string) {
  const chapter = unit.split('-')[0]!;
  const outline = record.outline.filter((item) => new RegExp('^(?:' + chapter + '-\\d|0?' + chapter + '\\.)').test(item));
  if (!record.units) return { ...record, outline, unitFilter: { unit, chapter, applied: 'outline_only' } };
  const units = record.units.filter((u) => u.chapter === chapter);
  const toc =
    record.toc &&
    record.toc
      .split('\n')
      .filter((line) => units.some((u) => line.includes(u.title) && line.includes(u.pages.split('~')[0]!)))
      .join('\n');
  return { ...record, toc: toc || null, units, outline, unitFilter: { unit, chapter, applied: 'units' } };
}

/** The pinned-TOC answer of one book (and, optionally, one chapter). */
export function lookupTextbookToc(book: string, unit?: string, index?: TextbookIndex) {
  const idx = index ?? loadDefaultTextbookIndex();
  const { found, suggestions } = match(book, idx);
  if (!found.length) return { status: 'not_found' as const, book, suggestions };
  const selected = found.slice(0, 4).map((r) => ({ ...(unit ? forUnit(r, unit) : r), structure: structureFor(r.filename, unit, idx) }));
  return {
    status: 'observed' as const,
    matchCount: found.length,
    records: selected,
    ...(found.length > 4 ? { otherBooks: found.slice(4).map((r) => r.book) } : {}),
  };
}

// ---- one course of the academy server to one book ----------------------------------------------------------------

export interface CourseQuery {
  bookCode?: string | null;
  courseKey?: unknown;
  courseName?: string | null;
}
export type CourseResolution =
  | {
      status: 'found';
      /** What decided: the code or key itself, a structure this host read from the server, or (no code known) the name. */
      basis: 'book_code' | 'course_key' | 'cache' | 'name';
      bookCode: string | null;
      pinned: TocRecord | null;
      lms: LmsStructureRecord | null;
      /** Other versions of this book, by shared paper numbers. */
      line: string[];
    }
  | { status: 'other_edition'; bookCode: string; namedBooks: string[] }
  | { status: 'ambiguous'; bookCode: string | null; namedBooks: string[] }
  | { status: 'structure_unknown'; bookCode: string | null };

const coverCodeOf = (r: TocRecord, index: TextbookIndex): string | null => {
  const cover = index.structures.get(r.filename)?.cover as { code?: string | null } | undefined;
  return cover?.code ?? null;
};

/** The one pinned book with this cover code, or null. A high school code can stand on several volumes: then no one book. */
export function pinnedBookOfCode(bookCode: string, index: TextbookIndex = loadDefaultTextbookIndex()): TocRecord | null {
  const hits = index.records.filter((r) => coverCodeOf(r, index) === bookCode);
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * The book of a course: by book code, then by course key, both in the data files first and in the cache's structures second, and by
 * name only while no code is known. A name that leads to a book with another cover code is `other_edition`, never a match.
 */
export function resolveCourse(
  q: CourseQuery,
  from: { index?: TextbookIndex; file: readonly LmsStructureRecord[]; all: readonly LmsStructureRecord[] },
): CourseResolution {
  const index = from.index ?? loadDefaultTextbookIndex();
  const courseKey = courseKeyOf(q.courseKey);
  const byKey = courseKey === null ? undefined : from.all.find((r) => r.courseKeys.includes(courseKey));
  const bookCode = q.bookCode ?? byKey?.bookCode ?? null;
  const named = q.courseName ? match(q.courseName, index).found : [];
  if (bookCode === null) {
    if (named.length === 1) return { status: 'found', basis: 'name', bookCode: coverCodeOf(named[0]!, index), pinned: named[0]!, lms: null, line: [] };
    return named.length ? { status: 'ambiguous', bookCode: null, namedBooks: named.map((r) => r.book) } : { status: 'structure_unknown', bookCode: null };
  }
  const lms = from.all.find((r) => r.bookCode === bookCode) ?? null;
  // The name may pick one volume of a code that stands on several, or a pinned book whose cover code was never read; it never
  // picks a book with another code.
  const sameCode = named.filter((r) => coverCodeOf(r, index) === bookCode);
  const pinned = pinnedBookOfCode(bookCode, index) ?? (sameCode.length === 1 ? sameCode[0]! : null) ?? (named.length === 1 && coverCodeOf(named[0]!, index) === null ? named[0]! : null);
  if (pinned || lms) {
    const inFile = pinned !== null || from.file.some((r) => r.bookCode === bookCode);
    const keyInFile = courseKey !== null && from.file.some((r) => r.courseKeys.includes(courseKey));
    const basis = q.bookCode ? (inFile ? 'book_code' : 'cache') : keyInFile ? 'course_key' : 'cache';
    return { status: 'found', basis, bookCode, pinned, lms, line: lms ? lineOf(lms, from.all) : [] };
  }
  const volumes = index.records.filter((r) => coverCodeOf(r, index) === bookCode);
  if (volumes.length) return { status: 'ambiguous', bookCode, namedBooks: volumes.map((r) => r.book) };
  return named.length ? { status: 'other_edition', bookCode, namedBooks: named.map((r) => r.book) } : { status: 'structure_unknown', bookCode };
}
