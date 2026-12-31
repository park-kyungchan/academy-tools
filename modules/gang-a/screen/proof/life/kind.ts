/**
 * The invented job as a part of the building would bring it: a kind of the contract with its own name and view, for the proof that takes it
 * through service and runner (`screen/proof/life.mjs`). There it stands in the place of a kind that has only its name yet, in a copy of
 * the module that goes with the proof. What it sends is the record of the day, the one kind that can wait for something outside.
 */
import type { Draft, JobKind } from "../../../contract/job/kind.ts";
import dailyRecord from "../../../contract/job/kinds/daily-record.ts";
import { main } from "../../../contract/job/parts.ts";
import type { View } from "../../../contract/messages/api.ts";

export const KIND = "next_time";
type Content = { progress: string; homework: string; lessonMemo: string };
const view = (d: Draft<Content>): View => {
  const send = main("star_map.send", "approve_text", d.stops);
  return {
    title: KIND, presses: [send, { ...send, word: "star_map.both", does: "note_and_send" }],
    pages: [{ blocks: [
      { is: "text", word: "star_map.to", text: "The observatory on the hill" }, { is: "text", word: "star_map.words", text: d.content.progress },
      { is: "list", word: "star_map.stars", lines: [d.content.homework, d.content.lessonMemo].map((text) => ({ text })) },
      { is: "compare", word: "star_map.before", his: d.content.progress, there: d.base },
    ] }],
  };
};
export default { ...dailyRecord, id: KIND, view } as unknown as JobKind;
