/** The homework check on its machine: the paper lies on the press, under it stand the five stamps, as large as the room lets them, and beside both the shaft of days. */
import { daysBeside, daysOnPaper } from "../days.ts";
import { filmsAtLines } from "../films.ts";
import { takeOut } from "./split.ts";
import type { JobPage } from "./all.ts";

const page: JobPage = { kind: "homework_check", under: true, paper: (job, _s, at) => [filmsAtLines(job, takeOut(job.face.draw!(job), "hw-rack").rest, at), daysOnPaper(job, at)], machine: (job) => (job.shown ? takeOut(job.face.draw!(job), "hw-rack").out : null), beside: daysBeside };
export default page;
