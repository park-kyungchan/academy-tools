/**
 * The questions to him and his answers. An old sentence closes something only by an entry of `readings.json`: the place of the sentence and
 * the digest of its words, and what he said it means. Each test or clinic in it carries the digest of the facts he saw, so that an entry
 * counts only while all of that is as it was. A book of which nothing was said for weeks is asked about in the same way. All of this is real
 * data and lies in `--out`.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { canonical } from "../contract/canonical.ts";

export const HIS = "teacher_confirmed";
export const digest = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 32);

/** What he is shown of a test. `wrong`: null when its answers were not read. `written`: those that nobody marked, which no sentence settles.
 *  `reopened`: those that a copy had closed by his answer and that he judged anew on the screen; `reopened_at` carries the latest press and time. */
export interface TestFacts { title: string; day: string; points: number | null; final: number | null; wrong: number[] | null; written: number[]; reopened?: number[]; reopened_at?: [number, string, string][] }
export interface ClinicFacts { title: string; day: string; items: string[] }
/**
 * `day`: the last one on which a record named the book, else empty. `may_be_named`: a later one with a line that may mean it or another of one
 * name. `tests`: each test of it with the digest of its facts. What the LMS lists is not among them, for it closes and opens nothing.
 */
export interface BookFacts { code: string; day: string; tests: [string, string][]; may_be_named?: string; bound?: true; reopened?: string[]; reopened_at?: [string, string, string][]; /** The sections that `finished` closes. */ closes?: string[]; /** Tests that it closes nothing of. */ uncounted?: Uncounted[] }
/** A test of which nobody knows how many answers were wrong: it is not in the new store. */
export interface Uncounted { test: string; title: string; day: string; points: number | null }
/** A section with a wrong answer or a test that waits. `finished` closes it only when nothing in it waits; `waits` names what does. */
export interface SectionSeen { section: string; title: string; closes: boolean; waits: { title: string; day: string; why: "nobody knows how many were wrong" | "not every answer was read" | "a written answer waits for his mark" }[] }
/**
 * What an answer does beside the wrong answers that it closes. `finished`: it ends the book on the day `ends_on`; the screen then asks for its
 * report, and version 7 cannot give the book to the pupil again. `open`: the book stands on the board from this day on, at this unit (empty
 * when no record names one). Null: it only ends the question.
 */
export interface Effects { finished: { ends_on: string; also: ("its report is asked for" | "it cannot be given again")[] } | null; open: { from: string; unit: string } | null }
export const factsOf = (x: TestFacts | ClinicFacts | BookFacts): string => digest(canonical({ ...x }));

const text = z.string().min(1);
const answer = z.strictObject({ place: text, text, shown: text.optional(), means: z.union([z.literal("nothing"), z.literal("open"), z.literal("finished"), z.array(z.union([z.strictObject({ test: text, facts: text, numbers: z.array(z.int().positive()).min(1) }), z.strictObject({ clinic: text, facts: text })])).min(1)]) });
const reading = answer.extend({ provenance: z.string(), instead: z.array(text).optional() });
/**
 * `nothing`: it speaks of none of them. `open`: what it speaks of is not finished. Both close nothing, and the sentence is not asked again
 * while its candidates are those of `shown`. Of a book: `finished`, or `open` for one that is still in use. `instead`: the digests of the
 * older answers that this one replaced, so that a file which still holds them is not taken for a newer one.
 */
export type Reading = z.infer<typeof reading>;
/** In the place of an older answer when his newer one could not be taken: it keeps that one from coming back, and says nothing itself. */
export const WITHDRAWN = "withdrawn";
/** What the page gives back: `{"provenance": "teacher_confirmed", "answers": [...]}`. */
export const answersFile = z.strictObject({ provenance: z.string(), answers: z.array(answer) });

export type Why = "form" | "twice" | "not_confirmed" | "no_such_sentence" | "sentence_changed" | "test_gone" | "test_changed" | "number_not_wrong" | "clinic_gone" | "clinic_changed" | "clinic_has_a_test"
  | "candidates_changed" | "corrected_since" | "book_changed" | "book_in_use" | "book_gone" | "not_a_book";
export interface Refused { place: string; why: Why }
/** The entries that can be asked further, by their place; the rest is refused, and named. */
export function sound(all: readonly unknown[]): { good: Map<string, Reading>; refused: Refused[] } {
  const good = new Map<string, Reading>(), refused: Refused[] = [], places = Map.groupBy(all, (x) => (x as { place?: unknown } | null)?.place);
  all.forEach((x, i) => {
    const r = reading.safeParse(x);
    if (!r.success) refused.push({ place: `entry ${i + 1}`, why: "form" });
    else if (places.get(r.data.place)!.length > 1) refused.push({ place: r.data.place, why: "twice" });
    else if (r.data.provenance === WITHDRAWN) return;
    else if (r.data.provenance !== HIS) refused.push({ place: r.data.place, why: "not_confirmed" });
    else good.set(r.data.place, r.data);
  });
  return { good, refused };
}

/** `closes`: how many open items the answer "this one, all of it" would close. */
export type Candidate = ({ test: string; facts: string; open: number[]; closes: number } & TestFacts) | ({ clinic: string; facts: string; closes: number; items: number } & Omit<ClinicFacts, "items">);
/** What the sentence names and why it is no candidate. `day`: empty where nobody knows it, or where there is no such test. */
export interface NotThere { what: string; day: string; why: "nothing open" | "already closed" | "not in the cache" | "not known to be out" | "no test of this unit" }
/** `shown`: the digest of all that could be meant; the answers `nothing` and `open` give it back. */
export interface Question { place: string; pupil: string; name: string; day: string; of: "record" | "memo" | "note"; confirmed: boolean; sentence: string; text: string; shown: string; candidates: Candidate[]; named: NotThere[] }
/**
 * A book of which nobody can say that it is in use: no record of the last weeks speaks of it, the LMS does not list it, or nobody knows its
 * units (`known` false: then nothing here is a test of it). `label` and `code` tell two editions of one name apart. `listed`: whether it stood
 * on the pupil's list of the LMS on the day `listed_on`; `not_known` when no list was read or a course on it is no book that we know.
 * `bound`: a binding of version 6 is active. `day`: when a record last named it, else empty; `may_be_named`: a later day with a line that may
 * mean it. `readable` false: its name is of no series whose names are read here, so no record is known to name it, and `may_be_named` goes by a
 * word of its name. `uncounted` and `sections`: what `finished` leaves open, and which sections it closes. `open`: its wrong answers that stand open; `written`: those that wait for his mark, which `finished` does not settle. `text`: the
 * digest of what his answer rests on.
 */
export interface BookQuestion { place: string; pupil: string; name: string; code: string; book: string; label: string; known: boolean; registered: string; listed: "yes" | "no" | "not_known"; listed_on: string; bound: boolean;
  day: string; may_be_named: string; readable: boolean; uncounted: Uncounted[]; sections: SectionSeen[]; effects: Effects; last_test: { title: string; day: string } | null; open: number; written: number; text: string; tests: ({ test: string } & TestFacts)[] }
/** A paper file of which the ledger does not say whether it went out, or whose rows disagree. No answer here enters it: its row in the ledger of that day does, at the next copy. */
export interface PaperUnsaid { pupil: string; name: string; file: string; title: string; day: string; items: number; lms_paper_no: string; /** Numbers of the ledger rows that disagree. */ rows?: string[]; /** False for one who left: named in the report, and not asked about. */ here: boolean }
/** A ledger row with a print job that speaks about no single known file. */
export interface SheetRow { file: string; day: string; row: string; note: string }
export const bookPlace = (word: string, code: string): string => `${word}|${code}|book`;
/** Homework that is not on the screen; no answer here enters it, he gives it there. */
export interface HomeworkLeft { pupil: string; name: string; day: string; homework: string; why: "of_an_earlier_lesson" | "no_due_day" | "due_on_a_closed_day" }
const lineOf = (place: string): number => Number(place.slice(place.lastIndexOf("|") + 1));
export const inOrder = (all: readonly Question[]): Question[] => [...all].sort((a, b) => a.pupil.localeCompare(b.pupil) || a.day.localeCompare(b.day) || a.of.localeCompare(b.of) || lineOf(a.place) - lineOf(b.place));
