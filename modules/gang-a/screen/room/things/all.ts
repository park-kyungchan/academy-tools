/** Every thing of the room, one line each: on the bench from left to right, then the case from its upper left. The order is their place, and it never changes with the day. */
import type { Thing } from "../../kit.ts";
import homeworkCheck from "./homework-check.ts";
import marks from "./marks.ts";
import clinic from "./clinic.ts";
import print from "./print.ts";
import onTheWay from "./on-the-way.ts";
import dailyRecord from "./daily-record.ts";
import studyReport from "./study-report.ts";
import alimtalk from "./alimtalk.ts";
import nextTime from "./next-time.ts";
import lessonSteps from "./lesson-steps.ts";
import pupilCard from "./pupil-card.ts";
import counselling from "./counselling.ts";
import bookReport from "./book-report.ts";
import examPaper from "./exam-paper.ts";
import cism from "./cism.ts";
import weekList from "./week-list.ts";

export const THINGS: readonly Thing[] = [homeworkCheck, marks, clinic, print, onTheWay, dailyRecord, studyReport, alimtalk, nextTime, lessonSteps, pupilCard, counselling, bookReport, examPaper, cism, weekList];
