/** His marks: of a sheet of papers (R60), of the written answers of a test, and the correction of both (R42). */
import { answerKey, leftKey, markKey, ownKey, storeRef as ref } from "../keys.ts";
import type { PressContext } from "../messages/context.ts";
import type { Press } from "../messages/press.ts";
import { count, isWrong, keyOf, keysOf, no, rows, saw, the, type Making } from "./making.ts";
import type { StoredObject } from "./memory.ts";
import { isDaily, itemsFirst } from "./papers.ts";

type MarkPaper = Extract<Press, { do: "mark_paper" }>;
type MarkAnswers = Extract<Press, { do: "mark_answers" }>;
type Wrong = MarkPaper["wrong"][number];
interface AnswerRow { key: string; revision: string; label: string; result: string; grading: string; mark: string; number: number }
const answersOf = (c: PressContext, sitting: string): AnswerRow[] => rows<AnswerRow>(c, "sql_answers_of_sitting", { sitting });
const asWrong = (w: Wrong): "wrong" | "blank" => (w.blank ? "blank" : "wrong");

export interface Part { paper: StoredObject; from: number; size: number; wrong: (Wrong & { own: number })[] }
/**
 * Which paper each number belongs to. A paper that was printed keeps the first number it got; papers that never were run on from 1.
 * `items_total` is that of the whole sheet, so it also tells the size of the one paper whose items nobody has read.
 */
export function splitByFirstNo(papers: readonly StoredObject[], items_total: number, wrong: readonly Wrong[]): Part[] {
  if (papers.some((o) => o.props["state"] === "draft")) no("not_chosen_yet");
  if (new Set(papers.map((o) => o.key)).size < papers.length || (papers.length > 1 && papers.some(isDaily))) no("sheet_incomplete");
  const first = papers.map((o) => (isDaily(o) ? 1 : (o.props["first_no"] as number | undefined))), numbered = first.filter((n) => n !== undefined).length;
  if (numbered > 0 && numbered < papers.length) no("sheet_incomplete");
  const known = papers.map((o) => keysOf(o.props["items"]).length), blind = known.filter((n) => n === 0).length;
  const rest = items_total - known.reduce((a, b) => a + b, 0);
  if (blind > 1 || (blind === 0 ? rest !== 0 : rest < 1)) no("counts_wrong");
  const parts: Part[] = [];
  for (const [i, paper] of papers.entries()) {
    const size = known[i] || rest, before = parts.at(-1), from = first[i] ?? (before ? before.from + before.size : 1);
    if (before && from < before.from + before.size) no("sheet_incomplete");
    parts.push({ paper, from, size, wrong: [] });
  }
  for (const w of wrong) {
    const part = parts.find((x) => w.number >= x.from && w.number < x.from + x.size) ?? no("counts_wrong");
    if (part.wrong.some((x) => x.number === w.number)) no("counts_wrong");
    part.wrong.push({ ...w, own: w.number - part.from + 1 });
  }
  return parts;
}

/** An exam goes on lying there until each of its pupils has marks, or he said that this one did not sit it. */
function examIsDone(c: PressContext, paper: StoredObject, but: string): boolean {
  return keysOf(paper.props["pupils"]).every((s) => s === but || c.find("left_out", leftKey("exam_marks", `${paper.key}|${s}`))?.props["in_force"] === true || rows(c, "sql_sittings_of_paper", { paper: paper.key, student: s }).length > 0);
}
/** The paper is marked with this; one that is marked or waived already stays as it is. */
export function paperMarked(m: Making, paper: StoredObject, student: string): void {
  if (paper.props["state"] === "marked" || paper.props["state"] === "waived" || (paper.props["kind"] === "exam" && !examIsDone(m.c, paper, student))) return;
  // The last word on an exam may be that this pupil too did not sit it: with no test at all there is nothing marked, and it is let be.
  if (m.p.do === "leave_out" && count(m.c, "sql_graded_of_paper", { paper: ref("paper", paper.key) }) === 0) m.add("waive_paper", { this: ref("paper", paper.key) });
  else m.add("move_paper", { this: ref("paper", paper.key), state: "marked" });
}
/** When an absence on an exam is taken back and the pupil has no sitting yet, the exam reopens so the mark has a place again (R83). */
export function examReopened(m: Making, paper: StoredObject, pupil: string): void {
  if (paper.props["kind"] !== "exam" || !keysOf(paper.props["pupils"]).includes(pupil)) return;
  if (rows(m.c, "sql_sittings_of_paper", { paper: paper.key, student: pupil }).length > 0) return;
  if (paper.props["state"] === "marked") m.add("reopen_exam", { this: ref("paper", paper.key) });
  else if (paper.props["state"] === "waived" && paper.props["before_waive"] !== undefined && m.c.find("left_out", leftKey("paper", paper.key))?.props["in_force"] !== true) m.add("unwaive_paper", { this: ref("paper", paper.key) });
}

/** "Checked on paper" marks an answer (R48). A test of which nothing else waits is graded with the last one, for no other press would do it. */
export function gradeWhatIsChecked(m: Making, answers: readonly string[]): void {
  for (const key of new Set(answers.flatMap((a) => keyOf(the(m.c, "attempt_item", a).props["sitting"]) ?? []))) {
    const sitting = m.c.find("sitting", key), stood = answersOf(m.c, key);
    if (!sitting || stood.some((r) => r.grading === "ungraded" && !answers.includes(r.key))) continue;
    const ungradedSitting = sitting.props["grading"] === "ungraded";
    if (!ungradedSitting && !stood.some((r) => r.grading === "ungraded" && answers.includes(r.key))) continue;
    if (ungradedSitting) m.add("mark_sitting", { this: ref("sitting", key), items_wrong: stood.filter((r) => isWrong(r.result)).length + Number(sitting.props["wrong_unlisted"] ?? 0), final_points: sitting.props["final_points"] });
    const paper = m.c.find("paper", keyOf(sitting.props["paper"]) ?? ""), student = keyOf(sitting.props["student"]);
    if (paper && student !== undefined) paperMarked(m, paper, student);
  }
}

/** Taking back "checked on paper" leaves an unread answer ungraded again: its paper waits again while `sitting.grading` stays as R48 keeps it. */
export function unmarkPaperIfUnchecked(m: Making, answers: readonly string[]): void {
  const reverted = answers.filter((a) => {
    const p = m.c.find("attempt_item", a)?.props;
    return p?.["grading"] === "graded" && p["result"] === "unread";
  });
  for (const key of new Set(reverted.flatMap((a) => keyOf(m.c.find("attempt_item", a)?.props["sitting"]) ?? []))) {
    const sitting = m.c.find("sitting", key), paper = m.c.find("paper", keyOf(sitting?.props["paper"]) ?? "");
    if (!paper || paper.props["state"] !== "marked" || paper.props["marked_why"] !== undefined) continue;
    const back = isOut(m.c, paper.key) || paper.props["first_no"] !== undefined || (paper.props["lms_paper_no"] === undefined && paper.props["clinic_attempt"] === undefined) ? "printed" : "on_lms";
    m.add("move_paper", { this: ref("paper", paper.key), state: back });
  }
}

function whose(p: MarkPaper, paper: StoredObject): string {
  const own = keyOf(paper.props["student"]);
  if (own !== undefined && p.student !== undefined && own !== p.student) no("other_pupil");
  const student = own ?? p.student ?? no("paper_without_pupil");
  if (own === undefined && !keysOf(paper.props["pupils"]).includes(student)) no("other_pupil");
  return student;
}

/** What this press says about the points of the one DailyTest that it marks: his own number, or the share right again (`""`). */
function saidPoints(p: MarkPaper, papers: readonly StoredObject[]): string | undefined {
  if (p.final_points === undefined) return undefined;
  if (papers.length !== 1 || !isDaily(papers[0]!)) no("points_of_daily_test_only");
  if (Number(p.final_points) > 100) no("points_over_100");
  return p.final_points;
}

export function markPaper(m: Making<MarkPaper>): void {
  const { p, c, who } = m;
  const papers = p.papers.map((k) => the(c, "paper", k)), points = saidPoints(p, papers);
  const parts = splitByFirstNo(papers, p.items_total, p.wrong);
  let marks = 0, changes = 0, standing = 0;
  for (const [i, part] of parts.entries()) {
    const { paper } = part, student = whose(p, paper), section = paper.props["section"], items = keysOf(paper.props["items"]);
    if (paper.props["state"] === "waived") no("paper_waived");
    const itemOf = (w: Part["wrong"][number]): string | undefined => {
      const own = items[w.own - 1];
      // Two items under one number: the page showed another sheet than the one that was printed.
      if (own !== undefined && w.item !== undefined && own !== w.item) no("counts_wrong");
      return own ?? w.item;
    };
    const there = p.correction === undefined ? undefined : rows<{ key: string }>(c, "sql_sittings_of_paper", { paper: paper.key, student })[0]?.key;
    const sitting = there ?? ownKey(p.tap, parts.length === 1 ? undefined : i + 1);
    // The very items he had wrong before are met again; all else on a paper of ours is new to him.
    const try_state = paper.props["kind"] === "wrong_items" ? "later" : "first";
    const enter = (w: Part["wrong"][number], was?: "right"): void => {
      const item = itemOf(w);
      if (item !== undefined) itemsFirst(m, [item]);
      m.add("mark_new_answer", { this: ref("attempt_item", answerKey(sitting, w.own)), student: ref("student", student), sitting: ref("sitting", sitting), item: item === undefined ? undefined : ref("item", item), section, number: w.own, label: String(w.number),
        result: asWrong(w), try_state, help: "alone", opened_on: p.on, unsolved: w.unsolved, mark: ref("answer_mark", markKey(p.tap, ++marks)), was, correction: was === undefined ? undefined : p.correction, ...who });
    };
    if (there === undefined) {
      m.add("record_sitting", { this: ref("sitting", sitting), student: ref("student", student), label: paper.props["title"], kind: isDaily(paper) ? "daily_test" : paper.props["kind"] === "exam" ? "exam" : "clinic", source: "paper", paper: ref("paper", paper.key), section,
        date_state: "known", taken_on: p.on, read_at: c.now, try_state, items_total: part.size, items_wrong: part.wrong.length, grading: "graded", final_points: points || undefined, ...who });
      for (const w of part.wrong) enter(w);
      changes++;
    } else {
      standing++;
      if (!saw(p, `sitting:${there}`)) no("judged_already");
      const before = the(c, "sitting", there), stood = answersOf(c, there);
      if (before.props["items_total"] !== part.size) no("counts_wrong");
      let changed = 0, partChanges = 0;
      // The newest mark of each answer: a second word on it in this press follows the first.
      const newest = new Map(stood.map((r) => [r.key, r.mark]));
      const again = (row: AnswerRow, action: "mark_answer" | "mark_unsolved", what: Record<string, unknown>): void => {
        const mark = markKey(p.tap, ++marks), before = newest.get(row.key);
        changes++; partChanges++;
        m.add(action, { this: ref("attempt_item", row.key), ...what, mark: ref("answer_mark", mark), corrects: before ? ref("answer_mark", before) : undefined, correction: p.correction, ...who });
        newest.set(row.key, mark);
      };
      const turn = (row: AnswerRow, result: string): void => { changed++; again(row, "mark_answer", { result }); };
      for (const row of stood) if (isWrong(row.result) && !part.wrong.some((w) => w.own === row.number)) turn(row, "right");
      for (const w of part.wrong) {
        const row = stood.find((x) => x.number === w.own);
        if (!row) { enter(w, "right"); changed++; changes++; partChanges++; continue; }
        if (row.result !== asWrong(w)) turn(row, asWrong(w));
        // Whether it stayed unsolved after the talk is a word of its own; the number of wrong ones does not move with it.
        if (w.unsolved !== undefined && w.unsolved !== (c.find("attempt_item", row.key)?.props["unsolved"] ?? false)) again(row, "mark_unsolved", { unsolved: w.unsolved });
      }
      // Points that he typed count until he gives them back; then the share right counts, and what he typed is only what he once typed.
      const typed = before.props["final_points"] as string | undefined, given_back = before.props["share_counts"] === true, his = typed !== undefined && !given_back;
      const moved = points !== undefined && (points === "" ? his : !his || Number(points) !== Number(typed));
      if (moved) { changes++; partChanges++; }
      // Points that he typed are asked for again by the store (`points_missing`): they were those of the old marks.
      const say = points ? { final_points: points, share_counts: given_back ? false : undefined }
        : points === "" || given_back ? { share_counts: typed === undefined ? undefined : true }
        : changed ? {} : { final_points: typed };
      // Moving `sitting` on `mark_unsolved` too ensures another device's stale `saw` gets a question instead of overwriting in silence (R23).
      if (partChanges) m.add("mark_sitting", { this: ref("sitting", there), items_wrong: part.wrong.length + Number(before.props["wrong_unlisted"] ?? 0), ...say, points_why: moved ? p.correction : undefined });
    }
    paperMarked(m, paper, student);
  }
  if (p.correction !== undefined && standing === 0) no("correction_of_nothing");
  if (changes === 0) no("nothing_changed");
}

/** All wrong answers of a test, counted anew: those in the store as they stand after this press, and those the source only counted. */
export function markAnswers(m: Making<MarkAnswers>): void {
  const { p, c, who } = m, sitting = the(c, "sitting", p.sitting), stood = answersOf(c, p.sitting), now = new Map(stood.map((r) => [r.key, r.result]));
  const paper = c.find("paper", keyOf(sitting.props["paper"]) ?? ""), student = keyOf(sitting.props["student"]);
  if (paper?.props["state"] === "waived") no("paper_waived");
  if (p.correction !== undefined && !saw(p, `sitting:${p.sitting}`)) no("judged_already");
  let marks = 0, corrected = 0;
  for (const a of p.answers) {
    // One that he only checked on paper is graded and still says neither right nor wrong: his mark on it corrects nothing.
    const row = stood.find((r) => r.key === a.attempt_item) ?? no("attempt_item_missing"), marked = row.grading === "graded" && row.result !== "unread";
    // The page sends the whole list again; what stays as it was gets no second mark.
    if (marked && row.result === a.result) continue;
    if (marked) corrected++;
    const why = marked && p.correction !== undefined ? { corrects: row.mark ? ref("answer_mark", row.mark) : undefined, correction: p.correction } : {};
    m.add("mark_answer", { this: ref("attempt_item", a.attempt_item), result: a.result, mark: ref("answer_mark", markKey(p.tap, ++marks)), ...why, ...who });
    now.set(a.attempt_item, a.result);
  }
  if (p.correction !== undefined && corrected === 0) no(marks === 0 ? "nothing_changed" : "correction_of_nothing");
  if (marks === 0 && p.final_points === undefined) no("nothing_changed");
  m.add("mark_sitting", { this: ref("sitting", p.sitting), items_wrong: [...now.values()].filter(isWrong).length + Number(sitting.props["wrong_unlisted"] ?? 0), final_points: p.final_points });
  if (paper && student !== undefined) paperMarked(m, paper, student);
}

/** Its number is fixed as soon as a sheet of it is out or on its way. */
export const isOut = (c: PressContext, paper: string): boolean => count(c, "sql_papers_printed", { papers: [ref("paper", paper)] }) > 0;
