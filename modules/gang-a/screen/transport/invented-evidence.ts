/**
 * What the LMS has of an invented pupil since the homework was given, one state for every case of R95 and, with a line that asks for a pre-study film, of R97. Each goes through the rule itself (`evidenceOf`), so a
 * number here can say nothing that the service could not say. A proof or a test chooses a state by its name; without a choice each pupil has one of the usual ones.
 */
import { answerKey, storeRef as ref } from "../../contract/keys.ts";
import type { BookUnit } from "../../contract/messages/api.ts";
import type { PrestudyFilm } from "../../contract/ops/table.ts";
import { evidenceFailed, evidenceOf, type Evidence, type EvidenceReading, type PrestudyReading } from "../../contract/rules/evidence.ts";
import { homeworkLine } from "../../contract/rules/homework-how.ts";
import type { StoredObject } from "../../contract/store/memory.ts";

export const GIVEN_ON = "2027-01-06";
interface Made { section?: string; label?: string; kind?: string; on?: string; read?: string; of: number; wrong?: number[]; unlisted?: number; unmarked?: number[]; later?: true; tryUnknown?: true; /** The homework names this very test, not a unit. */ asked?: true }
interface State { units?: string[]; made: Made[]; whole?: false; reading?: Partial<EvidenceReading> | null; /** The store itself did not answer. */ code?: string;
  /** Set: the homework asks for a pre-study film, and this is the last reading of the films; null: they were never read. */ films?: { is: PrestudyFilm[]; reading?: Partial<PrestudyReading> } | null; /** Two lines ask for one. */ both?: true; /** The day the homework was given is not known. */ no_given?: true }

const S11 = "ZZ01|11|1", S12 = "ZZ01|11|2", S21 = "ZZ01|12|1", S22 = "ZZ01|12|2";
const LIST: Made[] = [
  { section: S12, on: "2027-01-07", of: 12 }, { section: S21, on: "2027-01-07", of: 10, wrong: [3, 7] },
  { label: "[DailyTest] 1-1. Prime factors", kind: "daily_test", on: "2027-01-09", of: 20, wrong: [4, 9, 13, 17] },
  { section: S22, on: "2027-01-10", of: 5, wrong: [2], unmarked: [4] }, { section: S11, on: "2027-01-10", of: 8, wrong: [5] },
];
const film = (key: number, on: string, name: string, looked_at = false): PrestudyFilm => ({ key: String(key), on, name, looked_at });
const FILM = film(1, "2027-01-10", "2-1 Linear equations"), OTHER = film(2, "2027-01-08", "1-2 Common divisors and the greatest of them", true), THAT_DAY = film(3, GIVEN_ON, "2-1 Linear equations"), SATURDAY = "2027-01-09T05:02:00Z";
export const EVIDENCE = {
  /** The usual case: the homework names no unit, the list stands alone. */ list: { made: LIST },
  named: { units: [S21, "ZZ01|11"], made: LIST },
  named_test: { made: LIST.map((m) => (m.kind === "daily_test" ? { ...m, asked: true } : m)) },
  unmarked: { made: [{ section: S21, on: "2027-01-09", of: 5, wrong: [2], unmarked: [4] }, { section: S22, on: "2027-01-10", of: 3, unmarked: [1, 2, 3] }] },
  unlisted: { made: [{ section: S21, on: "2027-01-08", of: 10, wrong: [5], unlisted: 2 }, { section: S11, on: "2027-01-10", of: 9, unlisted: 3 }] },
  /** Named, and nothing since: once with an older time, once without any. */ absent: { units: [S11, S22], made: [{ section: S11, on: "2027-01-04", of: 8, wrong: [2] }] },
  that_day: { units: [S11], made: [{ section: S11, on: GIVEN_ON, of: 6, wrong: [4] }] },
  that_day_and_since: { units: [S11], made: [{ section: S11, on: GIVEN_ON, of: 6, wrong: [4] }, { section: S12, on: GIVEN_ON, of: 12 }, ...LIST.slice(2)] },
  twice: { made: [{ section: S11, on: "2027-01-07", of: 10, wrong: [1, 4, 8] }, { section: S11, on: "2027-01-10", of: 10, wrong: [4], later: true }] },
  no_day: { units: [S21], made: [{ section: S21, read: "2027-01-08T04:00:00Z", of: 10, wrong: [6], tryUnknown: true }, { section: S12, on: "2027-01-10", of: 12 }] },
  nothing: { made: [] },
  never: { made: [], units: [S11], reading: null },
  never_but_some: { made: LIST.slice(1, 3), reading: null },
  failed: { made: LIST.slice(0, 2), units: [S22], reading: { at: "2027-01-09T05:02:00Z", code: "owner_account_busy" } },
  failed_and_nothing: { made: [], reading: { at: "2027-01-09T05:02:00Z", code: "owner_account_busy" } },
  list_failed: { made: [], code: "store_silent" },
  copy: { made: LIST.slice(1), reading: { copy: true } },
  not_whole: { made: LIST, units: [S11, "ZZ01|21|1"], whole: false },
  /** A heavy week: more than one turn of the shaft. */
  many: { units: [S21], made: ["07", "08", "09", "10", "11"].flatMap((d, i) => [S11, S12, S21, S22, "ZZ01|21|1"].slice(0, 5 - (i % 3)).map((section, k): Made => ({ section, on: `2027-01-${d}`, of: 10 + k, wrong: [2, 5, 8, 9, 10].slice(0, (i + k) % 6), ...(i > 0 ? { later: true as const } : {}) }))) },
  all_wrong: { made: [{ section: S21, on: "2027-01-10", of: 40, wrong: Array.from({ length: 23 }, (_, i) => i + 11) }, { section: S11, on: "2027-01-10", of: 8 }] },
  /** Past the bound of what may stand beside a draft: the newest come, and it says that there is more. */
  too_long: { made: Array.from({ length: 160 }, (_, i): Made => ({ section: S21, on: "2027-01-08", of: 20, wrong: [1 + (i % 9), 12, 15], later: true })) },
  film: { made: LIST, films: { is: [FILM] } },
  film_marked: { made: LIST.slice(1, 3), films: { is: [{ ...FILM, looked_at: true }] } },
  /** The name is of another section: the match is his. */ film_other: { made: LIST.slice(1, 3), films: { is: [OTHER] } },
  film_that_day: { made: LIST.slice(1, 3), films: { is: [THAT_DAY] } },
  film_many: { made: LIST.slice(1, 4), both: true, films: { is: [FILM, OTHER, THAT_DAY] } },
  film_none: { made: LIST.slice(1, 3), films: { is: [] } },
  film_nothing_at_all: { made: [], films: { is: [] } },
  film_never: { made: LIST.slice(1, 3), films: null },
  /** Read for an older homework, and not since. */ film_before: { made: LIST.slice(1, 3), films: { is: [], reading: { at: "2027-01-04T05:02:00Z" } } },
  /** Read on the day of the homework: nobody knows whether before it. */ film_same_day: { made: LIST.slice(1, 3), films: { is: [], reading: { at: "2027-01-06T05:02:00Z" } } },
  film_failed: { made: LIST.slice(1, 3), films: { is: [OTHER], reading: { at: SATURDAY, failed: "owner_account_busy" } } },
  film_failed_none: { made: LIST.slice(1, 3), films: { is: [], reading: { at: SATURDAY, failed: "owner_account_busy" } } },
  film_failed_ever: { made: LIST.slice(1, 3), films: { is: [], reading: { at: "", failed: "owner_account_busy" } } },
  film_copy: { made: LIST.slice(1, 3), films: { is: [FILM], reading: { copy: true } } },
  film_unreadable: { made: LIST.slice(1, 3), films: { is: [], reading: { unreadable: 2 } } },
  film_and_unreadable: { made: LIST.slice(1, 3), films: { is: [FILM], reading: { unreadable: 2 } } },
  /** The homework is older than the films that are kept. */ film_cut: { made: LIST.slice(1, 3), films: { is: [], reading: { cut_on: "2027-01-07" } } },
  film_copy_none: { made: LIST.slice(1, 3), films: { is: [], reading: { copy: true } } },
  /** Past the bound: the newest films come, and it says that there are more. */
  film_more: { made: [], films: { is: Array.from({ length: 160 }, (_, i) => film(100 + i, i < 60 ? "2027-01-10" : "2027-01-08", `2-1 Linear equations, part ${i + 1}, ${"told once more at the board ".repeat(6)}`)) } },
  film_no_given: { made: [], no_given: true, films: { is: [FILM] } },
} as const satisfies Record<string, State>;
export type EvidenceState = keyof typeof EVIDENCE;
const keyOf = (i: number): string => `lms:97${String(i).padStart(10, "0")}`;

/** Which lines of the invented homework ask for a film, and what the homework keeps of it: its last line, and the second one too where two ask. */
export const FILM_LINE = homeworkLine("Linear equations", null, ["preview", "preview_video"]).slice(2);
export function filmParts(is: EvidenceState | undefined): { line: number; on: "book_unit"; key: string; how: "preview" | "preview_video" }[] {
  const s: State = is ? EVIDENCE[is] : { made: [] };
  return s.films === undefined ? [] : [...(s.both ? [{ line: 1, on: "book_unit" as const, key: S21, how: "preview_video" as const }] : []), { line: 3, on: "book_unit", key: "ZZ01|21", how: "preview" }, { line: 3, on: "book_unit", key: "ZZ01|21", how: "preview_video" }];
}
export function inventedEvidence(is: EvidenceState, o: { student: string; day: string; book: readonly BookUnit[]; /** When this pupil was last read. */ at: string; code?: string | undefined }): Evidence {
  const s: State = EVIDENCE[is], homework = { key: "h", props: { given_on: s.no_given ? "" : GIVEN_ON, units: (s.units ?? []).map((k) => ref("book_unit", k)), parts: [...s.made.flatMap((m, i) => (m.asked ? [{ line: 0, on: "sitting", key: keyOf(i), how: "solve" }] : [])), ...filmParts(is)] } }, sittings: StoredObject[] = [], answers: StoredObject[] = [];
  const reading: EvidenceReading | null = s.reading === null ? null : { at: o.at, ...(o.code ? { code: o.code } : {}), ...s.reading };
  const prestudy: PrestudyReading | null = s.films ? { at: o.at, ...s.films.reading, films: s.films.is } : null;
  if (s.code) return evidenceFailed({ homework, reading, prestudy, code: s.code });
  const put = (all: StoredObject[], key: string, props: Record<string, unknown>): void => { all.push({ key, revision: "act-1#0", props } as unknown as StoredObject); };
  s.made.forEach((m, i) => {
    const key = keyOf(i), title = o.book.find((u) => u.key === m.section)?.title;
    put(sittings, key, { student: ref("student", o.student), label: m.label ?? title ?? "", kind: m.kind ?? "section", source: "lms", ...(m.section ? { section: ref("book_unit", m.section) } : {}), ...(m.on ? { date_state: "known", taken_on: m.on } : { date_state: "unknown" }), read_at: m.read ?? o.at, try_state: m.tryUnknown ? "unknown" : m.later ? "later" : "first", items_total: m.of, items_wrong: (m.wrong?.length ?? 0) + (m.unlisted ?? 0), ...(m.unlisted ? { wrong_unlisted: m.unlisted } : {}) });
    for (const n of m.wrong ?? []) put(answers, answerKey(key, n), { sitting: ref("sitting", key), number: n, result: "wrong", grading: "graded" });
    for (const n of m.unmarked ?? []) put(answers, answerKey(key, n), { sitting: ref("sitting", key), number: n, result: "unread", grading: "ungraded" });
  });
  return evidenceOf({ homework, sittings, answers, book: o.book, reading, prestudy, today: o.day, whole: s.whole !== false });
}
