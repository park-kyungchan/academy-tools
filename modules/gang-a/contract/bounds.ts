/**
 * How long a text may be, in bytes of UTF-8: the engine counts bytes (`max_bytes`), so the page counts bytes too. One list for both sides,
 * or a text that the page takes would come back from the store hours later, out of the outbox. A Korean letter has three bytes, and each
 * bound of version 7 is three times the letters he may need. Those marked 6 belong to version 6, which cannot change: there he has fewer.
 */
import { z } from "zod";

const letters = (n: number): number => 3 * n;

export const BYTES = {
  /** A code of the LMS, a grade. */
  code: letters(10),
  /** A school grade, a class, what a book is for. */
  grade: letters(20), short: letters(100),
  /** The name of a paper. */
  paper: letters(120),
  /** A title or a label; also what every text of the store has that says nothing else. */
  title: letters(300),
  /** A sentence of his: a reason, a purpose, what he expects, an exception. */
  say: letters(600),
  /** What a rule proposed for a homework, as canonical JSON. */
  proposed: letters(2_000),
  /** What an effect is about: the key of a pupil, or `class:` or `teacher:` before a name that is as long as such a name may be. */
  subject: 8 + letters(100),
  /** The key of a paper or a file: 200 letters, as every key on the page. */
  thing: letters(200),
  homework: letters(1_200), standard: letters(2_000), field: letters(4_000), week: letters(6_000),
  /** 6 */
  name: 100, reminder: 600, purpose: 600, talk: 8_000,
} as const;

const utf8 = new TextEncoder();
export const bytesIn = (text: string): number => utf8.encode(text).length;
/** A text of so many bytes at most. `bytes` stands in the JSON form too, so the page can say how much is left. */
export const within = (bytes: number, least = 1) => z.string().min(least).refine((s) => bytesIn(s) <= bytes, { message: `at most ${bytes} bytes` }).meta({ bytes });
/**
 * One field of the weekly report: `edu-ops` counts letters, 6,000 of them (`apps/academy/dc-gang-a/src/lms/cismWeeklyProtocol.ts:69`, `edu-ops/src/cism.ts:491-492`),
 * the store counts bytes. Press and runner share this one, so what the press takes the runner carries out, and a long Korean text that stands there already can be read and kept.
 */
export const weekField = (least: 0 | 1) => within(BYTES.week, least).max(6_000);
/** `text` cut to at most `bytes` bytes of UTF-8, never inside a character. */
export function cutBytes(text: string, bytes: number): string {
  if (bytesIn(text) <= bytes) return text;
  let n = 0, out = "";
  for (const c of text) { n += bytesIn(c); if (n > bytes) break; out += c; }
  return out;
}
