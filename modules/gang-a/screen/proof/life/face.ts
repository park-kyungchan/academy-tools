/** The face of the invented job as a file of `screen/jobs/` would bring it, for `screen/proof/life.mjs`. */
import type { Face } from "../../frame.ts";
import star from "../../invented/star-map/face.ts";
import { KIND } from "./kind.ts";

const face: Face = {
  kind: KIND, sign: star.sign!, words: star.words!, effects: ["daily_record"],
  waits: () => false,
  input: (p, _row, day) => (p ? { student: p.key, day } : null),
  there: (job) => ({ what: "lesson_record", object: `${job.subject}|${job.day}` }),
  approves: ["note_and_send"], presses: { note_and_send: star.presses!["note_and_send"]! },
};
export default face;
