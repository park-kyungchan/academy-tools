/** The list of all jobs, and the only place that knows them all. A new job is a new file and a new line. */
import type { EffectKind, JobKindId } from "../vocabulary.ts";
import type { JobEffect, JobKind } from "./kind.ts";
import alimtalk from "./kinds/alimtalk.ts";
import bookReport from "./kinds/book-report.ts";
import cism from "./kinds/cism.ts";
import clinic from "./kinds/clinic.ts";
import counselling from "./kinds/counselling.ts";
import dailyRecord from "./kinds/daily-record.ts";
import examPaper from "./kinds/exam-paper.ts";
import homeworkCheck from "./kinds/homework-check.ts";
import lessonSteps from "./kinds/lesson-steps.ts";
import marks from "./kinds/marks.ts";
import nextTime from "./kinds/next-time.ts";
import onTheWay from "./kinds/on-the-way.ts";
import print from "./kinds/print.ts";
import pupilCard from "./kinds/pupil-card.ts";
import studyReport from "./kinds/study-report.ts";
import weekList from "./kinds/week-list.ts";

export const JOBS: readonly JobKind[] = [
  homeworkCheck, dailyRecord, clinic, print, studyReport, alimtalk, examPaper, cism, counselling, bookReport,
  nextTime, lessonSteps, marks, weekList, onTheWay, pupilCard,
];
export const jobOf = (id: string): JobKind | undefined => JOBS.find((j) => j.id === id);
/** How an effect in the queue is carried out: the runner finds it by the job it names and its kind, because two jobs may have one kind (Drive). */
export function effectOf(job: JobKindId, kind: EffectKind): JobEffect<never> {
  const e = jobOf(job)?.effects.find((x) => x.kind === kind);
  if (!e) throw new Error(`the job ${job} carries out no ${kind}`);
  return e;
}
