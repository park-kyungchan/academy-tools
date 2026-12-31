/**
 * How a line of homework is to be done, and the words he writes for it. One place for both ways: the text that is made, and the text that is
 * read again. `solve` alone adds no word, so a homework of sections reads as it always did.
 */
import { HOMEWORK_HOWS, type HomeworkHow, type HomeworkOn } from "../vocabulary.ts";
import { partsOf } from "./propose.ts";

export type Hows = readonly HomeworkHow[];
/** One thing that a line of the text asks for. `line`: its place among the lines of the text without the day, from 0. A line done in two ways has two of them. */
export interface HomeworkPartOf { line: number; on: HomeworkOn; key: string; how: HomeworkHow }

/** The unit test at the end of a chapter, by the name that the books give their last section. */
export const isUnitTest = (title: string): boolean => /대단원\s*(총괄|TEST)/.test(title);

const ALONE: Readonly<Record<HomeworkHow, string>> = { solve: "", correct: "오답풀이", preview: "예습", preview_video: "예습영상 업로드" };
const BESIDE: Readonly<Record<HomeworkHow, string>> = { ...ALONE, solve: "풀이", correct: "오답" };
/** In the order in which he writes them, each once. */
export const inOrder = (hows: Hows): HomeworkHow[] => (["preview", "preview_video", "solve", "correct"] as const).filter((h) => hows.includes(h));
/** His words behind the name: "", "오답풀이", "풀이 및 오답", "예습 및 예습영상 업로드". */
export function howText(hows: Hows): string {
  const own = inOrder(hows);
  if (own.length < 2) return own.length ? ALONE[own[0]!] : "";
  const words = own.map((h) => BESIDE[h]);
  return `${words.slice(0, -1).join(", ")} 및 ${words.at(-1)}`;
}
const ALL: readonly { words: string; hows: HomeworkHow[] }[] = Array.from({ length: 2 ** HOMEWORK_HOWS.length - 1 }, (_, i) => HOMEWORK_HOWS.filter((_h, b) => ((i + 1) >> b) & 1))
  .map((hows) => ({ words: howText(hows), hows: inOrder(hows) })).filter((x) => x.words !== "").sort((a, b) => b.words.length - a.words.length);

export interface LineRead { label: string; hows: HomeworkHow[]; items: number | null }
/** A line taken apart: the name, how it is to be done, and the items it says. */
export function readLine(raw: string): LineRead {
  const own = raw.trim().replace(/^-\s*/, ""), n = /^(.*\S)\s+(\d+)\s*문항$/.exec(own), named = n ? n[1]! : own, how = ALL.find((x) => named.endsWith(` ${x.words}`));
  return { label: how ? named.slice(0, -how.words.length - 1).trimEnd() : named, hows: how ? [...how.hows] : ["solve"], items: n ? Number(n[2]) : null };
}
/** What a line says of the thing with this name, word for word; null: it does not speak of it, or in words of his own. */
export function lineAbout(raw: string, label: string): LineRead | null {
  const own = raw.trim().replace(/^-\s*/, "");
  // A name may itself end in words that say how: then the whole line is the name.
  if (own === label) return { label, hows: ["solve"], items: null };
  if (!own.startsWith(`${label} `)) return null;
  const read = readLine(`x ${own.slice(label.length + 1)}`);
  return read.label === "x" ? { ...read, label } : null;
}
/** One line of the text. An amount nobody knows is left out, and a preview has none. */
export const homeworkLine = (label: string, items: number | null, hows: Hows = ["solve"]): string =>
  ["-", label, howText(hows), items === null || !counts(hows) ? "" : `${items}문항`].filter((x) => x !== "").join(" ");
/** Are items of it to be worked at all? */
export const counts = (hows: Hows): boolean => hows.includes("solve") || hows.includes("correct");
/** How many items a line comes to: all of them when they are solved, the open ones when only those are corrected, none for a preview; null: nobody knows. */
export const amountBy = (l: { whole: number | null; wrong: number | null }, hows: Hows): number | null => (hows.includes("solve") ? l.whole : hows.includes("correct") ? l.wrong : 0);

/** What each line of a text asks for, by the names that are known. A line in his own words has none. */
export function partsIn(text: string, known: Iterable<readonly [token: string, label: string]>): HomeworkPartOf[] {
  const names = [...known];
  return partsOf(text).parts.flatMap(({ text: raw }, line) => {
    for (const [token, label] of names) { const read = lineAbout(raw, label); if (read) return read.hows.map((how) => ({ line, ...onOf(token), how })); }
    return [];
  });
}
/** A unit of a book goes by its key; a test and a paper have the word of what they are before it. */
export const tokenOf = (p: { on: HomeworkOn; key: string }): string => (p.on === "book_unit" ? p.key : `${p.on}:${p.key}`);
export function onOf(token: string): { on: HomeworkOn; key: string } {
  const m = /^(sitting|paper):(.+)$/s.exec(token);
  return m ? { on: m[1] as HomeworkOn, key: m[2]! } : { on: "book_unit", key: token };
}
export const isUnit = (token: string): boolean => onOf(token).on === "book_unit";
/** The hows of each thing of a stored homework. */
export function howsBy(parts: readonly { on: HomeworkOn; key: string; how: HomeworkHow }[]): Map<string, HomeworkHow[]> {
  const out = new Map<string, HomeworkHow[]>();
  for (const p of parts) out.set(tokenOf(p), inOrder([...(out.get(tokenOf(p)) ?? []), p.how]));
  return out;
}

const RING: Readonly<Record<HomeworkOn | "preview", readonly Hows[]>> = {
  // What he writes most comes first: one press more for each that is rarer (measured on his saved records, 2026-12-25).
  book_unit: [["solve"], ["correct"], ["preview", "preview_video"], ["solve", "correct"], ["preview"], ["preview_video"]],
  preview: [["preview", "preview_video"], ["preview"], ["preview_video"]],
  sitting: [["correct"], ["solve"], ["solve", "correct"]], paper: [["solve"], ["correct"], ["solve", "correct"]],
};
/** The next way to do it, going round. `only_preview`: a whole small unit, which has no items of its own. */
export function nextHow(token: string, hows: Hows, only_preview = false): HomeworkHow[] {
  const ring = RING[only_preview ? "preview" : onOf(token).on], now = inOrder(hows).join();
  return [...ring[(ring.findIndex((x) => inOrder(x).join() === now) + 1) % ring.length]!];
}
/** How a unit was done in the newest past homework of the same book whose `parts` name it (`preview` or `solve`), else `["solve"]`. */
export function howFromPast(unit: string, past: readonly { parts?: string }[], bookUnits: ReadonlySet<string>): HomeworkHow[] {
  for (const h of past) {
    let parts: HomeworkPartOf[];
    try {
      const raw = JSON.parse(h.parts || "[]") as unknown;
      if (!Array.isArray(raw)) continue;
      parts = raw as HomeworkPartOf[];
    } catch {
      continue;
    }
    const hits = parts.filter((p) => p.on === "book_unit" && p.key === unit && bookUnits.has(p.key));
    if (hits.length === 0) continue;
    const hows = inOrder(hits.map((x) => x.how));
    if (hows.includes("preview") || hows.includes("preview_video") || hows.includes("solve")) return hows;
  }
  return ["solve"];
}
