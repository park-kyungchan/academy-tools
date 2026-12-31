/** Two ways back meet: Ctrl+Z in an open tool first takes back what still waits here, and only then sends a press that takes a stored check back. */
import { expect, test } from "bun:test";
import { HOMEWORK, PUPILS, TODAY } from "../../contract/invented/class.ts";
import homeworkKind from "../../contract/job/kinds/homework-check.ts";
import type { Press } from "../../contract/messages/press.ts";
import homeworkFace from "../jobs/homework-check.ts";
import { bench, until } from "./jobs/open.ts";

test("a check inside its six seconds is taken back without a word to the store; one that is stored is taken back by uncheck_homework", async () => {
  const VEGA = PUPILS.vega.key, homework = HOMEWORK.vega, object = `homework:${homework}`, sent: Press[] = [];
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] }), answer = b.page.answer.bind(b.page);
  b.page.answer = (p) => { sent.push(p); return answer(p); };
  const t = await b.tool(VEGA, { student: VEGA, homework, day: TODAY });
  await until(() => t.job.ready, "draft loaded");
  const check = (): string => t.job.give({ do: "check_homework", homework, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [object]: b.page.revisionOf(object) } } as never, undefined, undefined, undefined, undefined, { moment: true });
  expect(check()).not.toBe("");
  b.desk.takeBack();
  expect(b.desk.outbox.waiting).toEqual([]);
  expect(sent).toEqual([]);
  expect(t.job.stopped).toBe("");
  expect(check()).not.toBe("");
  b.desk.flushMoments();
  await until(() => b.desk.outbox.waiting.length === 0 && t.job.heldWord() === "" && (t.job.answer?.content as { standing_state?: string } | undefined)?.standing_state === "checked", "stored");
  b.desk.takeBack();
  await until(() => sent.length === 2 && b.desk.outbox.waiting.length === 0, "taken back in the store");
  expect(sent.map((p) => p.do)).toEqual(["check_homework", "uncheck_homework"]);
  b.desk.close();
});
