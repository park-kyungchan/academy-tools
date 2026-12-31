/**
 * The last question before a text goes out (contract R34, R48). What he approved was true when he pressed; until its turn comes a guess
 * can arrive from the outbox of the phone, and the LMS can have got a test of which our store knows nothing. Both are asked after the
 * plan and directly before `begin`. Readings only: nothing is decided here, and nothing is written.
 */
import { z } from "zod";
import type { Effect } from "../contract/effect/states.ts";
import { decidedBetween, decidedRows } from "../contract/job/parts.ts";
import type { Call } from "../contract/job/kind.ts";
import type { Outcome } from "../contract/ops/table.ts";
import { addDays } from "../contract/rules.ts";
import { testKind, testLabel, type TestRow } from "../contract/store/from-results.ts";
import { dayIn } from "../contract/store/making.ts";
import { recordKey } from "../contract/keys.ts";
import type { StoredObject } from "../contract/store/memory.ts";
import type { EffectKind } from "../contract/vocabulary.ts";

/** Null: it may begin. `later`: nobody could say, so his press waits as it is. */
export type Before = null | { is: "refuse"; code: string; there: string } | { is: "later"; why: "busy" | "away" };
export interface Asked {
  effect: Effect; content: unknown; /** The pupil's number there. */ lms: string; /** When the store kept his press. */ requestedAt: string;
  sitting(key: string): StoredObject | null; graded(key: string): boolean;
  fn(name: string, args: Record<string, unknown>): unknown; ask(c: Call): Promise<Outcome>;
}
type Look = (a: Asked, tests: readonly TestRow[]) => { code: string; tests: readonly TestRow[] } | null;

const num = z.union([z.string(), z.number()]).nullish();
const answer = z.looseObject({ results: z.array(z.looseObject({
  ass_no: num, testing_no: z.union([z.string(), z.number()]), paper_title: z.string(), taken_date: z.string().nullish(), items: z.array(z.looseObject({ type: z.string().nullish() })).nullish(),
})) });
const keyOf = (t: TestRow): string => `lms:${String(t.testing_no).trim()}`;
const dayOf = (t: TestRow): string => (t.taken_date ?? "").trim().slice(0, 10);

/** The parent reads its score, and the LMS counts an unmarked written answer as right without a word. */
const unmarked: Look = (a, tests) => {
  const { day } = a.effect, judged = tests.filter((t) => {
    if (dayOf(t) !== "") return dayOf(t) >= day && dayOf(t) <= addDays(day, 1);
    // Every answer holds the tests of all times that have no day. One of an earlier lesson is no matter of this text.
    const known = a.sitting(keyOf(t))?.props;
    return !known || (known["taken_on"] === undefined && dayIn(String(known["read_at"])) >= day);
  });
  const written = judged.filter((t) => (t.items ?? []).some((i) => i.type === "des") && !a.graded(keyOf(t)));
  if (written.length) return { code: "score_not_marked", tests: written };
  const unread = judged.filter((t) => !t.items?.length);
  return unread.length ? { code: "read_failed", tests: unread } : null;
};
/** The code of a record counts the daily tests of the day: one more there makes it another code. */
const oneMore: Look = (a, tests) => {
  const more = tests.filter((t) => testKind(t) === "daily_test" && (dayOf(t) === "" || dayOf(t) === a.effect.day) && !a.sitting(keyOf(t)));
  return more.length ? { code: "decision_changed", tests: more } : null;
};
const codeSet = (content: unknown): boolean => { const c = z.looseObject({ dailyTestAssessment: z.string().optional() }).safeParse(content).data?.dailyTestAssessment ?? ""; return c !== "" && c !== "-1"; };
/** The texts about one pupil and one day. Of the week the records it names say it (R54). */
const LOOKS: Partial<Record<EffectKind, (a: Asked) => Look | null>> = {
  study_report: () => unmarked, alimtalk: () => unmarked, daily_record: (a) => (codeSet(a.content) ? oneMore : null),
};

export async function lastLook(a: Asked): Promise<Before> {
  const of = LOOKS[a.effect.kind as EffectKind];
  if (!of) return null;
  const look = of(a);
  if (look) {
    const o = await a.ask({ op: "read.tests", input: { student: a.lms, since: a.effect.day, fresh: true } });
    if (o.is === "busy") return { is: "later", why: "busy" };
    // A reading that failed says nothing about his text, so it does not throw it away.
    if (o.is !== "ok") return o.is === "refused" && o.away !== true ? { is: "refuse", code: "read_failed", there: "" } : { is: "later", why: "away" };
    const found = answer.safeParse(o.data);
    if (!found.success) return { is: "refuse", code: "read_failed", there: "" };
    const no = look(a, found.data.results as unknown as TestRow[]);
    if (no) return { is: "refuse", code: no.code, there: no.tests.map((t) => testLabel(t.paper_title)).join("\n") };
  }
  // Last, because the reading takes its time: a guess, homework check, or attendance change of these days that came after his press, whenever he tapped it.
  const { day, subject: student } = a.effect, decided = z.array(decidedRows.element.extend({ decided_at: z.string() })).parse(a.fn("sql_decisions_of_day", { student, ...decidedBetween(day) }));
  const later = decided.filter((d) => d.proven !== 1 && Date.parse(d.decided_at) >= Date.parse(a.requestedAt));
  const prevHw = z.looseObject({ previousHomeworkAssessment: z.string().optional() }).safeParse(a.content).data?.previousHomeworkAssessment ?? "";
  const changes = z.array(z.object({ what: z.string(), key: z.string(), state: z.string(), grade: z.string(), corrected: z.number(), at: z.string() })).parse(a.fn("sql_day_changes", { student, day, since_at: a.requestedAt }))
    .filter((c) => {
      if (c.what === "attendance") return look === unmarked;
      // An initial check pressed in the same second whose grade the record already holds is no change.
      if (a.effect.kind === "daily_record" && c.at === a.requestedAt && c.state === "checked" && c.corrected === 0 && c.grade !== "" && c.grade === prevHw) return false;
      return true;
    });
  if (!later.length && !changes.length && look === unmarked) {
    // The tests that our own store knows of these days, those on paper too: the draft of a message names none of them.
    const waits = z.array(z.object({ label: z.string(), ungraded: z.number() })).parse(a.fn("sql_sittings_behind", { student, from_on: day, until_on: addDays(day, 1), ...decidedBetween(day), decisions: decided.map((d) => d.key), records: [recordKey(student, day)] })).filter((t) => t.ungraded === 1);
    if (waits.length) return { is: "refuse", code: "score_not_marked", there: waits.map((t) => t.label).join("\n") };
  }
  return later.length || changes.length
    ? { is: "refuse", code: "decision_changed", there: [...later.map((d) => `${d.kind}: ${d.choice}`), ...changes.map((c) => `${c.what}: ${c.state}`)].join("\n") }
    : null;
}
