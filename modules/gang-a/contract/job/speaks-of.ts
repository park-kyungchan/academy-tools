/**
 * Whether a line of homework speaks of a unit. Every line that is made names its book, the main one too; he may type or have saved one of the
 * main book without that name, and it speaks of the same unit. The draft and the page ask here, so that both know the same lines (R19 of jobs.md).
 */
import { lineAbout, type LineRead } from "../rules.ts";

/** The label without the name of the main book; null when it is of another book, or names none. Other books are always named. */
export const unnamed = (label: string, mainBook: string): string | null => (mainBook !== "" && label.startsWith(`${mainBook}, `) ? label.slice(mainBook.length + 2) : null);
/** What the line says of the unit with this label. `label` in the answer is the name that he used, with or without the book. */
export function speaksOf(raw: string, label: string, mainBook: string): LineRead | null {
  const short = unnamed(label, mainBook);
  return lineAbout(raw, label) ?? (short === null ? null : lineAbout(raw, short));
}
