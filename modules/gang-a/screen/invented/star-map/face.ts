/** The face of the invented job: the pattern for `screen/jobs/<job>.ts`. Everything that is not here the frame does by itself. */
import type { Face } from "../../frame.ts";
import { LIMIT } from "./kind.ts";

const STAR = "M12 3l2.4 5.6 6.1.5-4.6 4 1.4 6L12 16l-5.3 3.1 1.4-6-4.6-4 6.1-.5z";
const face: Face = {
  kind: "star_map", sign: STAR,
  effects: ["cism"],
  waits: (r) => r.part === "note",
  input: (p, row, day) => (p ? { student: p.key, day, ...(row ? { note: row.key } : {}) } : null),
  number: "or_none",
  there: (job) => ({ what: "cism_week", object: job.subject }),
  leave: (i) => (typeof i["note"] === "string" ? { what: "report", object: i["note"] } : null),
  next: (job) => (job.input["day"] === "2027-01-12" ? null : { word: "star_map.tomorrow", go: () => void job.desk.openJob("star_map", job.subject, { student: job.subject, day: "2027-01-12" }) }),
  approves: ["note_and_send"],
  presses: {
    // Two messages for one act: the note is kept first, then the map goes, if it is still the one he saw.
    note_and_send: (job) => job.firstThenApprove({ do: "keep_note", student: job.subject, kind: "thought", way: "typed", text: "He drew it himself" }),
    // An edit that is no text: the last star goes, the service draws the view anew.
    less: (job) => { const c = job.answer?.content as { stars?: string[] } | undefined, last = c?.stars?.at(-1); if (last) job.set({ without: [...((job.edits["without"] as string[] | undefined) ?? []), last] }); },
  },
  words: {
    star_map: ["Star map", "별 지도"], "star_map.to": ["Goes to", "받는 곳"], "star_map.sky": ["The sky", "하늘"], "star_map.stars": ["Stars", "별"], "star_map.words": [`Beside it, ${LIMIT} wide`, `곁에 적는 말, 너비 ${LIMIT}`],
    "star_map.before": ["What hangs there now", "지금 걸린 것"], "star_map.send": ["Send the map", "지도 보내기"], "star_map.both": ["Keep a note and send", "메모 남기고 보내기"], "star_map.less": ["One star less", "별 하나 빼기"], "star_map.tomorrow": ["the map of tomorrow", "내일의 지도"],
    observatory: ["Observatory", "천문대"],
  },
};
export default face;
