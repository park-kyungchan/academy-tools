/**
 * What the page keeps of a lesson record before [Save]: the fields that the draft filled in, such as the counted code of the daily test.
 * Without it the text in the store is not the one that was shown, and the approval is a question (`text_not_shown`, R25).
 */
import type { PlannedPress } from "../invented/day.ts";
import { RECORD_FIELDS } from "../job/parts.ts";
import type { JobAnswer } from "../messages/api.ts";
import { RECORD_OWN } from "../vocabulary.ts";

export type Filled = readonly { key?: string | undefined; text: string }[];
/** The press that keeps them; null when the store holds all of it already. */
export function fillOf(lines: Filled, tap: string, student: string, day: string): PlannedPress | null {
  if (lines.length === 0) return null;
  const text = Object.fromEntries(lines.map((l) => [RECORD_OWN[(RECORD_FIELDS as readonly string[]).indexOf(l.key ?? "")], l.text]));
  return { do: "write_record", tap: `${tap}-fill`, device: "pc", student, day, text, own_fields: [] } as unknown as PlannedPress;
}
/** The same out of a view, where they are a list. */
export const filledIn = (v: JobAnswer): Filled => v.view.pages.flatMap((p) => p.blocks).flatMap((b) => (b.is === "list" && b.word === "daily_record.to_keep" ? b.lines : []));
