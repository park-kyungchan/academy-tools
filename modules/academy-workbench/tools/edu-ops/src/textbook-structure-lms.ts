import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AcademyReadCache } from './cache.ts';
import { EduOpsError, refuse } from './types.ts';

/**
 * Textbook structures as the academy server lists them: large and small unit titles, the named sections of a unit and the paper number
 * of a section, one record per `book_code` (specs/edu-ops/cli-and-cache.md R3e). `data/textbook-structure-lms.json` holds the courses
 * read so far; a book that is not in it gets its record in the local cache at the first live unit list of any student who has it. A
 * record holds no student key, name, date, score or answer. Everything but the loader and the two cache functions is pure.
 */

export const LMS_STRUCTURE_SCHEMA = 'academy.textbook-structure-lms/1' as const;

/**
 * paper_observed: a student has a paper number on the section. no_paper_seen: the server has the section, and no paper was seen yet
 * (nobody did it, or the book does not print it). no_paper_by_type: a section without a paper. management: not a part of the book.
 */
export type SectionStatus = 'paper_observed' | 'no_paper_seen' | 'no_paper_by_type' | 'management';
export interface LmsSection {
  order: number;
  name: string;
  stepType: number;
  status: SectionStatus;
  paperNo?: string;
  page?: number;
}
export interface LmsLevel {
  no: string;
  title: string;
  code: string;
}
export interface LmsUnit {
  major: LmsLevel;
  middle: LmsLevel | null;
  minor: LmsLevel | null;
  bunitKey: number;
  sunitKey: number;
  sections: LmsSection[];
}
export interface LmsVolume {
  bookNo: string;
  volume: number | null;
  majors: 'all' | string[];
  basis: string;
}
export interface LmsStructureRecord {
  bookCode: string;
  courseKeys: string[];
  volumes: LmsVolume[];
  /** The record of data/textbook-structure.json with the same cover code, or null. */
  pinnedFilename: string | null;
  units: LmsUnit[];
  sources: string[];
  uncertain: string[];
}
/** One entry of `courseUnits` of `edu-ops student show --units`, with the course's name. */
export interface UnitListAnswer {
  courseKey?: unknown;
  courseName?: unknown;
  userSunitList?: unknown;
  userStepList?: unknown;
}

const BOOK_CODE = /^[0-9A-Z]{4}$/;
export const isBookCode = (v: unknown): v is string => typeof v === 'string' && BOOK_CODE.test(v);
/** The server's course keys of books are positive; other rows (a placeholder course) carry a negative key. */
export const courseKeyOf = (v: unknown): string | null => (/^[1-9]\d*$/.test(String(v ?? '')) ? String(v) : null);

const ROMAN = 'ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ';
const MANAGEMENT = new Set(['평가클리닉', '오답재학습', '숙제', 'daily restudy']);
const clean = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim();
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => x !== null && typeof x === 'object') : []);

// ---- names ------------------------------------------------------------------------------------------------------

/** `2-1. title`, `2-1 title`, `02. title` and `Ⅱ. title` as number and title; a name without a number has code null. */
export function parseUnitName(name: string): { code: string | null; title: string } {
  const s = clean(name);
  const two = /^(\d+)\s*[-–]\s*(\d+)\s*\.?\s*(.*)$/.exec(s);
  if (two) return { code: Number(two[1]) + '-' + Number(two[2]), title: two[3]! };
  const one = /^(\d+)\s*\.\s*(.*)$/.exec(s);
  if (one) return { code: String(Number(one[1])), title: one[2]! };
  const roman = new RegExp('^([' + ROMAN + '])\\s*\\.\\s*(.*)$').exec(s);
  if (roman) return { code: String(ROMAN.indexOf(roman[1]!) + 1), title: roman[2]! };
  return { code: null, title: s };
}

/** One server unit that joins two printed ones (`1-1 A / 1-2 B`, `1-1. A~2. B`) as both, else the unit alone. */
export function splitJoinedUnit(name: string): { code: string | null; title: string }[] {
  const s = clean(name);
  const m = /^(\d+)-(\d+)\.?\s*(.*?)\s*(?:\/\s*(\d+)-(\d+)\.?|~\s*(\d+)\.)\s+(.*)$/.exec(s);
  const second = m ? Number(m[5] ?? m[6]) : 0;
  // Only the next number of the same chapter is a second unit; any other number after "/" or "~" belongs to the title.
  if (!m || second !== Number(m[2]) + 1 || (m[4] !== undefined && Number(m[4]) !== Number(m[1]))) return [parseUnitName(s)];
  const chapter = Number(m[1]);
  return [
    { code: chapter + '-' + Number(m[2]), title: m[3]! },
    { code: chapter + '-' + second, title: m[7]! },
  ];
}

/** The two-part codes of one chapter's units in book order: a number the server repeats is replaced by the unit's order. */
export function numberUnits(chapter: string, codes: readonly (string | null)[]): string[] {
  const times = new Map<string | null, number>();
  for (const c of codes) times.set(c, (times.get(c) ?? 0) + 1);
  return codes.map((c, i) => (c === null || times.get(c)! > 1 ? chapter + '-' + (i + 1) : c.includes('-') ? c : chapter + '-' + c));
}

// ---- sections and records ---------------------------------------------------------------------------------------

/** The named sections of one unit in order; `papers` maps a section's order to the paper number a student has on it. */
export function sectionsOf(steps: readonly Record<string, unknown>[], papers: ReadonlyMap<number, string>): LmsSection[] {
  return steps
    .map((s) => ({ order: Number(s.step_no), name: clean(s.step_name), stepType: Number(s.step_type) }))
    .filter((s) => s.name !== '' && s.name !== '-')
    .sort((a, b) => a.order - b.order)
    .map((s) => {
      const managed = s.stepType === 5 || MANAGEMENT.has(s.name.toLowerCase());
      const paperNo = managed ? undefined : papers.get(s.order);
      const status: SectionStatus = managed ? 'management' : paperNo ? 'paper_observed' : s.stepType === 4 ? 'no_paper_seen' : 'no_paper_by_type';
      return { ...s, status, ...(paperNo ? { paperNo } : {}) };
    });
}

/** The level the server's unit has in the book: 실력 and elementary 다빈치 list the study group (middle), the others the small unit. */
const unitLevel = (courseName: string): 'middle' | 'minor' => (/실력/.test(courseName) || (/다빈치/.test(courseName) && /초\s*\d/.test(courseName)) ? 'middle' : 'minor');

/** The record of one course from one live unit list, or null when the list names no single book code. */
export function buildFromUnits(answer: UnitListAnswer): LmsStructureRecord | null {
  const units = rows(answer.userSunitList).sort((a, b) => Number(a.bunit_order) - Number(b.bunit_order) || Number(a.sunit_order) - Number(b.sunit_order));
  const codes = [...new Set(units.map((u) => clean(u.book_code)))];
  if (codes.length !== 1 || !isBookCode(codes[0])) return null;
  const steps = rows(answer.userStepList);
  const level = unitLevel(clean(answer.courseName));
  const chapters = new Map<number, Record<string, unknown>[]>();
  for (const u of units) chapters.set(Number(u.bunit_key), [...(chapters.get(Number(u.bunit_key)) ?? []), u]);
  const out: LmsUnit[] = [];
  const uncertain = new Set<string>();
  let nth = 0;
  for (const [bunitKey, list] of chapters) {
    nth++;
    const chapter = parseUnitName(clean(list[0]!.bunit_name));
    const no = chapter.code ?? String(nth);
    const major: LmsLevel = { no, title: chapter.title, code: no };
    const parts = list.flatMap((u) => splitJoinedUnit(clean(u.sunit_name)).map((p) => ({ ...p, sunitKey: Number(u.sunit_key) })));
    const numbered = numberUnits(no, parts.map((p) => p.code));
    if (new Set(parts.map((p) => p.code)).size < parts.length) uncertain.add('The server repeats a unit number in chapter ' + no + '; its units are numbered by order.');
    for (const [i, p] of parts.entries()) {
      const mine = steps.filter((s) => Number(s.sunit_key) === p.sunitKey);
      const papers = new Map(mine.filter((s) => Number(s.step_type) === 4 && Number(s.step_data) > 0).map((s) => [Number(s.step_no), String(s.step_data)]));
      const code = numbered[i]!;
      const unit: LmsLevel = { no: code.slice(code.indexOf('-') + 1), title: p.title, code };
      // A chapter whose only unit repeats its name has no level below it (최상위).
      const chapterOnly = parts.length === 1 && p.title === chapter.title && (p.code === null || !p.code.includes('-'));
      out.push({
        major,
        middle: !chapterOnly && level === 'middle' ? unit : null,
        minor: !chapterOnly && level === 'minor' ? unit : null,
        bunitKey,
        sunitKey: p.sunitKey,
        sections: sectionsOf(mine, papers),
      });
    }
  }
  const courseKey = courseKeyOf(answer.courseKey);
  return { bookCode: codes[0], courseKeys: courseKey ? [courseKey] : [], volumes: [], pinnedFilename: null, units: out, sources: ['lms_unit_list'], uncertain: [...uncertain] };
}

const sectionKey = (s: LmsSection): string => s.order + '|' + s.name;

/** `old` with every course key, unit, section and paper number that only `next` has. Another paper number for one section refuses. */
export function mergePapers(old: LmsStructureRecord, next: LmsStructureRecord): LmsStructureRecord {
  if (old.bookCode !== next.bookCode) refuse('invalid_input', 'structure_book_code_mismatch', [old.bookCode, next.bookCode], 'Two books are never merged.');
  const fresh = new Map(next.units.map((u) => [u.sunitKey, u]));
  const mergeSections = (a: LmsSection[], b: LmsSection[]): LmsSection[] => {
    const other = new Map(b.map((s) => [sectionKey(s), s]));
    const known = new Set(a.map(sectionKey));
    const both = a.map((s) => {
      const n = other.get(sectionKey(s));
      if (!n?.paperNo) return s;
      if (s.paperNo && s.paperNo !== n.paperNo) refuse('invalid_input', 'structure_paper_conflict', [old.bookCode, s.name], 'One section of this book has two paper numbers; the stored structure stays as it was.');
      return { ...s, status: n.status, paperNo: n.paperNo };
    });
    return [...both, ...b.filter((s) => !known.has(sectionKey(s)))].sort((x, y) => x.order - y.order);
  };
  const has = new Set(old.units.map((u) => u.sunitKey));
  return {
    ...old,
    courseKeys: [...new Set([...old.courseKeys, ...next.courseKeys])].sort((a, b) => Number(a) - Number(b)),
    volumes: old.volumes.length ? old.volumes : next.volumes,
    pinnedFilename: old.pinnedFilename ?? next.pinnedFilename,
    units: [...old.units.map((u) => ({ ...u, sections: mergeSections(u.sections, fresh.get(u.sunitKey)?.sections ?? []) })), ...next.units.filter((u) => !has.has(u.sunitKey))],
    sources: [...new Set([...old.sources, ...next.sources])],
  };
}

const papersOf = (r: LmsStructureRecord): Set<string> => new Set(r.units.flatMap((u) => u.sections.flatMap((s) => (s.paperNo ? [s.paperNo] : []))));

/** The other book codes that are versions of the same book: at least half of the smaller record's paper numbers are shared. */
export function lineOf(record: LmsStructureRecord, records: readonly LmsStructureRecord[]): string[] {
  const own = papersOf(record);
  return records
    .filter((r) => r.bookCode !== record.bookCode)
    .filter((r) => {
      const other = papersOf(r);
      const shared = [...other].filter((p) => own.has(p)).length;
      return shared > 0 && shared * 2 >= Math.min(own.size, other.size);
    })
    .map((r) => r.bookCode)
    .sort();
}

/** The code a unit is asked by, and its label in the form of the pinned structure (`대단원2.약수와 배수 > 소단원1.약수와 배수`). */
export const unitCodeOf = (u: LmsUnit): string => (u.minor ?? u.middle ?? u.major).code;
export function unitLabelOf(u: LmsUnit): string {
  const head = '대단원' + u.major.no + '.' + u.major.title;
  if (u.middle) return head + ' > ' + u.middle.title;
  return u.minor ? head + ' > 소단원' + u.minor.no + '.' + u.minor.title : head;
}

/** The unit and section that carry a paper number (the first of two printed units that share one server unit), or null. */
export function findPaper(record: LmsStructureRecord, paperNo: string): { unit: LmsUnit; section: LmsSection; shared: LmsUnit[] } | null {
  for (const unit of record.units) {
    const section = unit.sections.find((s) => s.paperNo === paperNo);
    if (section) return { unit, section, shared: record.units.filter((u) => u !== unit && u.sunitKey === unit.sunitKey && unitLabelOf(u) !== unitLabelOf(unit)) };
  }
  return null;
}

// ---- the data file and the cache --------------------------------------------------------------------------------

export function buildLmsStructureIndex(data: unknown): LmsStructureRecord[] {
  const d = data as { schemaVersion?: unknown; records?: unknown } | null;
  if (!d || d.schemaVersion !== LMS_STRUCTURE_SCHEMA || !Array.isArray(d.records)) throw new Error('textbook_structure_lms_schema_invalid');
  return d.records as LmsStructureRecord[];
}

let pinned: LmsStructureRecord[] | null = null;
/** The records of `data/textbook-structure-lms.json` (beside the installed bundle, or in the checkout). */
export function loadLmsStructures(): LmsStructureRecord[] {
  if (pinned) return pinned;
  const here = import.meta.dir ?? dirname(fileURLToPath(import.meta.url));
  const path = [resolve(here, 'data/textbook-structure-lms.json'), resolve(here, '../data/textbook-structure-lms.json')].find((p) => existsSync(p));
  if (!path) throw new Error('textbook_structure_lms_not_found');
  pinned = buildLmsStructureIndex(JSON.parse(readFileSync(path, 'utf8')));
  return pinned;
}

const CACHE_PREFIX = 'textbook_structure:';
type CachedStructure = { schemaVersion?: unknown; record?: LmsStructureRecord };
const recordIn = (p: CachedStructure | undefined): LmsStructureRecord | null => (p?.schemaVersion === LMS_STRUCTURE_SCHEMA && p.record ? p.record : null);

/** Every structure this host has, by book code: the data file's, with what the cache learned since (a conflict keeps the file's). */
export function allLmsStructures(cache: AcademyReadCache): LmsStructureRecord[] {
  const byCode = new Map(loadLmsStructures().map((r) => [r.bookCode, r]));
  for (const e of cache.listEnvelopesByPrefix<CachedStructure>(CACHE_PREFIX)) {
    const cached = recordIn(e.payload);
    if (!cached) continue;
    const file = byCode.get(cached.bookCode);
    try {
      byCode.set(cached.bookCode, file ? mergePapers(file, cached) : cached);
    } catch (error) {
      if (!(error instanceof EduOpsError)) throw error;
    }
  }
  return [...byCode.values()];
}

export type StoredStructure = { status: 'stored' | 'structure_paper_conflict'; bookCode: string; units: number } | { status: 'no_single_book_code' };

/** Merges one live unit list into the cache (Tier 0, by book code). The entry holds nothing about the student who was read. */
export function storeUnitList(cache: AcademyReadCache, answer: UnitListAnswer, pinnedFilenameOf: (bookCode: string) => string | null): StoredStructure {
  const built = buildFromUnits(answer);
  if (!built) return { status: 'no_single_book_code' };
  const key = CACHE_PREFIX + built.bookCode;
  const before = recordIn(cache.getEnvelope<CachedStructure>(key)?.payload) ?? loadLmsStructures().find((r) => r.bookCode === built.bookCode) ?? null;
  let record: LmsStructureRecord;
  try {
    record = before ? mergePapers(before, built) : { ...built, pinnedFilename: pinnedFilenameOf(built.bookCode) };
  } catch (error) {
    if (error instanceof EduOpsError && error.reasonCode === 'structure_paper_conflict') return { status: 'structure_paper_conflict', bookCode: built.bookCode, units: before!.units.length };
    throw error;
  }
  cache.putEnvelope({ cacheKey: key, tier: 'tier0_immutable', entityKind: 'textbook_structure', scopeKey: built.bookCode, payload: { schemaVersion: LMS_STRUCTURE_SCHEMA, record } });
  return { status: 'stored', bookCode: record.bookCode, units: record.units.length };
}
