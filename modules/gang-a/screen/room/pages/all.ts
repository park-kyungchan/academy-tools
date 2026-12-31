/** Job pages that are drawn on the kit. A kind without one lies on the sheet as its face draws it; to move a job in, write `pages/<name>.ts` and put it here. */
import type { Child } from "../../kit.ts";
import type { OpenJob, Stand } from "../door.ts";
import dailyRecord from "./daily-record.ts";
import homeworkCheck from "./homework-check.ts";
import print from "./print.ts";

/** What the page of a job may know of its room: the size of the page, that of the text, and the colour of the pupil. */
export interface Spot { w: number; h: number; text: number; colour: string }
export interface JobPage { kind: string; /** What lies on the sheet, in place of the face's own drawing; without it the face draws itself. */ paper?: (job: OpenJob, s: Stand, at: Spot) => Child; /** What the front of the machine shows above its keys. */ machine?: (job: OpenJob, s: Stand) => Child; /** The machine stands under the paper and is as wide: for a tool that is a few large keys and few words. */ under?: true; /** What stands beside paper and machine, from the head to the bench; null on a page that is too narrow for it. */ beside?: (job: OpenJob, at: Spot) => Child }
export const PAGES: readonly JobPage[] = [dailyRecord, homeworkCheck, print];
