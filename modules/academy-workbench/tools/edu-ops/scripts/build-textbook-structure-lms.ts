/** Builds textbook-structure-lms.json (academy.textbook-structure-lms/1) from the private per-course files of the structure survey
 * (`<course_key>-<book_code>.json`, schema academy.textbook-structure-draft/1): only the fields of LmsStructureRecord are taken over,
 * so nothing about a student, a read or a date can enter the file. It is written beside the other real books, EDU_OPS_TEXTBOOK_DIR, never into data/ of the repository.
 * Deterministic: records sorted by book code, no clock, no host path.
 * Usage: bun scripts/build-textbook-structure-lms.ts --units <dir> [--out <file>] */
import { readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LMS_STRUCTURE_SCHEMA, numberUnits, parseUnitName, type LmsLevel, type LmsSection, type LmsStructureRecord, type LmsUnit } from '../src/textbook-structure-lms.ts';

type Level = { no: string; title: string; code: string };
type DraftSection = { order: number; name: string; stepType: number; status: LmsSection['status']; paperNo: string | null; page: number | null };
type DraftUnit = { major: Level; middle: Level | null; minor: Level | null; printed: { major: string }; recordUnit: 'major' | 'middle' | 'minor' };
type Draft = {
  schemaVersion: string;
  courseKey: string;
  bookCode: string;
  state: 'built_from_lms' | 'pinned_plus_sections';
  record: { filename: string | null; uncertain: string[]; units: (DraftUnit & { bunitKey: number; sunitKey: number; sections: DraftSection[]; minor: (Level & { basis?: string }) | null })[] };
  sectionsByUnit?: { lmsCode: string; lmsTitle: string; bunitKey: number; sunitKey: number; pinnedUnitIndexes: number[]; sections: DraftSection[] }[];
  volumes: { bookNo: string; volume: number | null; majors: 'all' | string[]; basis: string }[];
};

const level = (l: Level | null): LmsLevel | null => (l ? { no: l.no, title: l.title, code: l.code } : null);
const sections = (list: DraftSection[]): LmsSection[] =>
  list.map((s) => ({ order: s.order, name: s.name.replace(/\s+/g, ' ').trim(), stepType: s.stepType, status: s.status, ...(s.paperNo ? { paperNo: s.paperNo } : {}), ...(s.page !== null ? { page: s.page } : {}) }));

function unitsFromLms(d: Draft): LmsUnit[] {
  return d.record.units.map((u) => {
    // The chapter keeps the number the server prints: a second volume starts at 4, not at 1.
    const no = parseUnitName(u.printed.major).code ?? u.major.no;
    return { major: { no, title: u.major.title, code: no }, middle: level(u.middle), minor: level(u.minor), bunitKey: u.bunitKey, sunitKey: u.sunitKey, sections: sections(u.sections) };
  });
}

function unitsOfPinned(d: Draft): LmsUnit[] {
  const list = d.sectionsByUnit!.map((s) => ({ ...s, pinned: d.record.units[s.pinnedUnitIndexes[0]!]! }));
  return list.map((s) => {
    if (!s.pinned) throw Error('unit_without_pinned_unit:' + d.bookCode + ':' + s.lmsCode);
    const chapter = list.filter((x) => x.bunitKey === s.bunitKey);
    const code = numberUnits(s.pinned.major.no, chapter.map((x) => x.lmsCode))[chapter.indexOf(s)]!;
    const unit: LmsLevel = { no: code.slice(code.indexOf('-') + 1), title: s.lmsTitle, code };
    const at = s.pinned.recordUnit;
    return { major: level(s.pinned.major)!, middle: at === 'middle' ? unit : null, minor: at === 'minor' ? unit : null, bunitKey: s.bunitKey, sunitKey: s.sunitKey, sections: sections(s.sections) };
  });
}

function record(d: Draft): LmsStructureRecord {
  if (d.schemaVersion !== 'academy.textbook-structure-draft/1') throw Error('structure_draft_schema_invalid:' + d.bookCode);
  const fromLms = d.state === 'built_from_lms';
  const units = fromLms ? unitsFromLms(d) : unitsOfPinned(d);
  const copied = fromLms ? [...new Set(d.record.units.flatMap((u) => (u.minor?.basis ? [u.minor.basis.replace('copied_from_', 'small_units_of:')] : [])))] : [];
  const paged = units.some((u) => u.sections.some((s) => s.page !== undefined));
  return {
    bookCode: d.bookCode,
    courseKeys: [d.courseKey],
    // The survey's basis names the day of a progress list; the public file does not.
    volumes: d.volumes.map((v) => ({ bookNo: v.bookNo, volume: v.volume, majors: v.majors, basis: v.basis.replace(/_\d{8}$/, '') })),
    pinnedFilename: fromLms ? null : d.record.filename,
    units,
    sources: ['lms_unit_list', ...copied, ...(fromLms ? [] : ['pinned_textbook_structure']), ...(paged ? ['publisher_answer_pdf'] : [])],
    uncertain: fromLms ? d.record.uncertain : [],
  };
}

const args = process.argv.slice(2);
const value = (flag: string): string => {
  const i = args.indexOf(flag);
  if (i < 0 || !args[i + 1]) throw Error('usage: --units <dir> [--out <file>]');
  return resolve(args[i + 1]!);
};
const dir = value('--units');
/** The contents of the real books lie outside the repository, whose data/ holds invented ones: a build writes there, never into data/. */
const REAL_BOOKS = process.env.EDU_OPS_TEXTBOOK_DIR || '/root/workspace/private/textbook-structure';
const out = args.includes('--out') ? value('--out') : resolve(REAL_BOOKS, 'textbook-structure-lms.json');
if (out.startsWith(resolve(import.meta.dir, '../data'))) throw Error('textbook_structure_out_in_repository: the real books stay outside it');
const records = readdirSync(dir)
  .filter((f) => /^\d+-[0-9A-Z]{4}\.json$/.test(f))
  .map((f) => record(JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as Draft))
  .sort((a, b) => (a.bookCode < b.bookCode ? -1 : a.bookCode > b.bookCode ? 1 : 0));
if (new Set(records.map((r) => r.bookCode)).size !== records.length) throw Error('book_code_repeated');
// One record a line: a later change of one book is one changed line.
const text = '{"schemaVersion":' + JSON.stringify(LMS_STRUCTURE_SCHEMA) + ',"records":[\n' + records.map((r) => JSON.stringify(r)).join(',\n') + '\n]}\n';
writeFileSync(out + '.tmp', text);
renameSync(out + '.tmp', out);
console.log(JSON.stringify({ records: records.length, units: records.reduce((n, r) => n + r.units.length, 0), bytes: Buffer.byteLength(text) }));
