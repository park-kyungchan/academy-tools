/**
 * The ways he names a book and its units. The books themselves, their keys and the actions that keep them are those of the contract
 * (`store/books.ts`), so that the copy and the runner give one book one key. A name counts only when it means exactly one book of this
 * very pupil; otherwise it means nothing here.
 */
import { fromName, plain, type Edition, type Identity, type Unit } from "../contract/store/books.ts";
import type { Workbook } from "./sources.ts";

/** A workbook has a code and a name and no known units; the structure files hold none. */
export const ofWorkbook = (w: Workbook): Edition => ({ code: w.code, courseKey: "", label: w.name, name: w.name, id: fromName(w.name), units: [], workbook: true, revision: "", curriculum: "", skipped: 0 });

/** The brand as `Identity` holds it: without spaces, and the grade counted within its school. */
const identity = (brand: string, middle: boolean, grade: number, term: number, volume: number | null): Identity => ({ brand: brand.replace(/\s/g, ""), middle, grade: grade > 6 ? grade - 6 : grade, term, volume });

// ---- How he names a book -----------------------------------------------------------------------------------
export interface Mention { editions: Edition[]; id: Omit<Identity, "middle"> & { middle: boolean | null }; at: number; end: number }
/** The same series as `fromName` of the contract knows. */
const BRAND = "(가우스\\s?플러스|가우스|다빈치|오일러|파스칼)";
const FORMS: readonly [RegExp, (m: RegExpMatchArray) => Mention["id"]][] = [
  [new RegExp(`${BRAND} (초등학교|중학교) (\\d)학년 (\\d)학기(?:\\(시리즈 (\\d)\\))?`, "g"), (m) => ({ ...identity(m[1]!, m[2] === "중학교", +m[3]!, +m[4]!, m[5] ? +m[5] : null) })],
  [new RegExp(`${BRAND}\\s?(중|초)?\\s?(\\d)-(\\d)-(\\d)(?!\\d|-|\\s*~)`, "g"), (m) => ({ ...identity(m[1]!, m[2] === "중", +m[3]!, +m[4]!, +m[5]!), middle: m[2] ? m[2] === "중" : null })],
  [new RegExp(`${BRAND}\\s?(중|초)(\\d)-(\\d)(?: (\\d)권)?(?!-\\d)`, "g"), (m) => ({ ...identity(m[1]!, m[2] === "중", +m[3]!, +m[4]!, m[5] ? +m[5] : null) })],
  [new RegExp(`(중|초)(\\d)-(\\d) ${BRAND}(?: (\\d)권)?`, "g"), (m) => ({ ...identity(m[4]!, m[1] === "중", +m[2]!, +m[3]!, m[5] ? +m[5] : null) })],
];
export function mentions(line: string, own: readonly Edition[]): Mention[] {
  const out: Mention[] = [];
  for (const [form, read] of FORMS) for (const m of line.matchAll(form)) {
    const at = m.index, end = at + m[0].length;
    if (out.some((x) => at < x.end && x.at < end)) continue;
    const id = read(m);
    out.push({ at, end, id, editions: own.filter((e) => e.id && e.id.brand === id.brand && e.id.grade === id.grade && e.id.term === id.term && (id.middle === null || e.id.middle === id.middle) && (id.volume === null || e.id.volume === null || e.id.volume === id.volume)) });
  }
  return out.sort((a, b) => a.at - b.at);
}
/** Whether the forms above read the name of this book. Of one that they do not, no line says for certain that it is named. */
export const readable = (e: Edition): boolean => mentions(e.name, [e]).some((m) => m.editions.length > 0);
const quoted = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Whether a line may name a book that `readable` denies, by the words of its name on the LMS: `초5-1 발전(2099개정) v1` is "발전" beside "5-1". A
 * name without a grade needs each of its words. "발전" alone is no book, for the daily tests are called so too.
 */
export function mayName(line: string, e: Edition): boolean {
  return [...new Set([e.label, e.name])].some((label) => {
    const grade = /(?<!\d)(\d-\d)(?!\d)/.exec(label)?.[1], words = label.replace(/\([^()]*개정[^()]*\)|\d+개정|(?<=\s)v\d+$|[초중고]\s?\d(?:-\d)?|\d-\d|\d권/g, " ").split(/[\s\-·,()]+/).filter((w) => w.length > (grade ? 0 : 1)).map(quoted);
    if (!words.length) return false;
    if (!grade) return words.every((w) => new RegExp(w, "i").test(line));
    return words.some((w) => new RegExp(`(?<![\\d-])${grade}\\s?${w}(?!쌓기|다지기|올리기)|(?<![가-힣A-Za-z])${w}\\s?[초중고]?\\s?${grade}(?!\\d)`, "i").test(line));
  });
}

const TO = "[~∼～]", DOT = "[·ㆍ‧∙•・,/&+]";
/**
 * Every unit code and title in a piece of text, for one edition: `6-2·6-3`, `3-5~3-7`, `4-1~3`, `3-5~4-2`, `2-4-5 title`, `대단원4. … > 소단원5. …`.
 * `wide`: also what it may mean and what is not certain, for a list that he chooses from and for nothing else: `소단원2.각` without its
 * chapter, and each reading of a code of three numbers.
 */
export function unitsIn(text: string, e: Edition, wide = false): Unit[] {
  const small = e.units.filter((u) => u.level === "small" || u.level === "middle"), found = new Set<Unit>();
  const byCode = (code: string): void => { const u = small.find((x) => x.code === code); if (u) found.add(u); };
  const chapter = /대단원(\d+)\./.exec(text)?.[1];
  if (chapter) {
    for (const m of text.matchAll(/소단원(\d+)\./g)) if (small.some((u) => u.level === "small")) byCode(`${chapter}-${m[1]}`);
    // The study groups of the other series carry a name and no number.
    const words = plain(text);
    for (const u of small) if (u.level === "middle" && u.chapter === chapter && words.includes(plain(u.title))) found.add(u);
    if (!wide) return [...found];
  } else if (wide) for (const m of text.matchAll(/소단원\s?(\d+)\s?\.?\s*([^,>()[\]]*)/g)) {
    const alike = small.filter((u) => u.code.endsWith(`-${m[1]}`)), titled = alike.filter((u) => plain(u.title) !== "" && plain(m[2]!).startsWith(plain(u.title)));
    for (const u of titled.length ? titled : alike) found.add(u);
  }
  const codes = text.replace(/#[0-9A-Z]{5}/g, " ").replace(/p\.?\s?\d+(\s?~\s?(p\.)?\d+)?/g, " ").replace(/20\d\d-\d\d-\d\d/g, " ").replace(new RegExp(`(\\d-\\d{1,2})단원(?=\\s?${TO})`, "g"), "$1");
  const code = (a: string, b: string, c: string | undefined): string => (c === undefined ? `${a}-${b}` : e.id?.middle ? `${a}-${c}` : `${b}-${c}`);
  // A range runs over the end of a chapter; a number alone behind the wave is of the same chapter, unless it counts items or pages.
  const place = (c: string): number => { const [a, b] = c.split("-").map(Number); return a! * 100 + b!; };
  for (const m of codes.matchAll(new RegExp(`(?<![\\d-])(\\d{1,2})-(\\d{1,2})(?:-(\\d{1,2}))?(?![\\d-])(?:\\s?${TO}\\s?(?:(\\d{1,2})-(\\d{1,2})(?:-(\\d{1,2}))?(?![\\d-])|(\\d{1,2})(?![\\d-]|\\s?(?:번|문|쪽|p))))?`, "g"))) {
    const from = code(m[1]!, m[2]!, m[3]), to = m[4] !== undefined ? code(m[4], m[5]!, m[6]) : m[7] !== undefined ? `${from.split("-")[0]}-${m[7]}` : from;
    byCode(from);
    for (const u of small) if (place(u.code) > place(from) && place(u.code) <= place(to)) found.add(u);
    if (wide && m[3] !== undefined && e.id?.middle) byCode(`${m[2]}-${m[3]}`);
  }
  return [...found];
}
/** The chapters that are named: `6단원 …`, `4·5·6단원 …`, `4~6단원 …`, `4단원~6단원 …` (units 4 to 6), `1-4단원 …` with its term, `3 합동과 대칭 대단원 총괄`. */
export function chapterIn(said: string, e: Edition): Unit[] {
  const large = e.units.filter((u) => u.level === "large"), out = new Set<Unit>();
  // The word behind each end of a range: it is one range, and not its two ends.
  const text = said.replace(new RegExp(`(?:(?<![\\d-])\\d-)?(\\d+)단원\\s?(?:${TO}|-|부터)\\s?(?:\\d-)?(\\d+)(?=단원)`, "g"), "$1~$2");
  const term = e.id && !e.id.middle ? `(?:${e.id.term}-)?` : "";
  for (const m of text.matchAll(new RegExp(`(?:(?<!\\d)\\d-(\\d+)|(?<![\\d-])(\\d+(?:\\s?(?:${DOT}|${TO})\\s?\\d+)*))단원`, "g"))) for (const part of (m[1] ?? m[2]!).split(new RegExp(DOT))) {
    const [from, to] = part.split(new RegExp(TO)).map(Number);
    for (const u of large) if (Number(u.code) >= from! && Number(u.code) <= (to ?? from!)) out.add(u);
  }
  if (!out.size) for (const u of large) if (new RegExp(`(?<![\\d-])${term}${u.code}\\.? `).test(text) && plain(text).includes(plain(u.title))) out.add(u);
  return [...out];
}
