/**
 * Order K6 screen tests: Ctrl+Z / desk.takeBack() belongs to the open tool,
 * homework_check face takeBack sends uncheck_homework, and InventedClass knows it.
 */
import { expect, test } from "bun:test";
import { HOMEWORK, PUPILS, TODAY } from "../../contract/invented/class.ts";
import homeworkKind from "../../contract/job/kinds/homework-check.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { Face } from "../frame.ts";
import homeworkFace from "../jobs/homework-check.ts";
import { findHeld } from "../model.ts";
import { bench, until } from "./jobs/open.ts";

const VEGA = PUPILS.vega.key;
const RIGEL3 = "attempt_item:lms:910000000003|3";

test("K6 Ctrl+Z / desk.takeBack in an open tool without takeBack leaves the other pupil's verdict alone and says so", async () => {
  const plainFace: Face = {
    kind: "plain_tool",
    waits: () => false,
    input: (p) => (p ? { student: p.key } : null),
  };
  const b = await bench({ faces: [plainFace], kinds: [] });
  b.desk.take(RIGEL3);
  b.desk.press(b.desk.keys().find((k) => k.word === "done")!);
  await until(() => b.desk.outbox.waiting.length === 0, "verdict kept");
  expect(findHeld(b.desk.pupils(), RIGEL3)?.held.state).toBe("done");

  const t = await b.tool(VEGA, { student: VEGA });
  expect(b.desk.undoable()).toBeNull();
  b.desk.takeBack();
  expect(findHeld(b.desk.pupils(), RIGEL3)?.held.state).toBe("done");
  expect(t.job.stopped).toBe("nothing_to_take_back");
  expect(t.says()).toContain("Nothing to take back here");
  b.desk.settings.language = "ko";
  expect(t.says()).toContain("여기에는 되돌릴 것이 없습니다");
  b.desk.close();
});

test("K6 homework_check face takeBack sends uncheck_homework for a standing check, and leaves other pupil's verdict alone", async () => {
  const hwKey = HOMEWORK.vega;
  const hwObj = `homework:${hwKey}`;
  const sent: Press[] = [];
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
  const origAnswer = b.page.answer.bind(b.page);
  b.page.answer = (p) => { sent.push(p); return origAnswer(p); };

  // Verdict on Rigel first.
  b.desk.take(RIGEL3);
  b.desk.press(b.desk.keys().find((k) => k.word === "done")!);
  await until(() => b.desk.outbox.waiting.length === 0, "rigel verdict kept");
  expect(findHeld(b.desk.pupils(), RIGEL3)?.held.state).toBe("done");

  // Open Vega's homework tool while `given`: Ctrl+Z has nothing to take back.
  const t = await b.tool(VEGA, { student: VEGA, homework: hwKey, day: TODAY });
  await until(() => t.job.ready, "draft loaded");
  b.desk.takeBack();
  expect(t.job.stopped).toBe("nothing_to_take_back");
  expect(findHeld(b.desk.pupils(), RIGEL3)?.held.state).toBe("done");
  expect(sent.filter((p) => p.do === "uncheck_homework")).toEqual([]);

  // Check the homework through InventedClass.
  const checked = b.page.answer({
    do: "check_homework",
    tap: "t-screen-hw-1",
    at: "2027-01-11T09:00:00Z",
    device: "pc",
    homework: hwKey,
    all_done: true,
    not_done: [],
    done_percent: 100,
    grade: "4",
    blind: false,
    saw: { [hwObj]: b.page.revisionOf(hwObj) },
  });
  expect(checked.is).toBe("kept");
  await t.job.ask();
  await until(() => t.job.ready && (t.job.answer?.content as { standing_state?: string } | undefined)?.standing_state === "checked", "checked draft loaded");

  // Ctrl+Z sends `uncheck_homework` for Vega's homework and never touches Rigel's verdict.
  b.desk.takeBack();
  await until(() => b.desk.outbox.waiting.length === 0 && t.job.heldWord() === "", "uncheck settled");
  expect(sent.map((p) => p.do)).toContain("uncheck_homework");
  expect(findHeld(b.desk.pupils(), RIGEL3)?.held.state).toBe("done");
  expect((t.job.answer?.content as { state?: string; standing_state?: string } | undefined)?.state).toBe("given");

  // Second uncheck directly on InventedClass is refused with `not_checked_yet`.
  const again = b.page.answer({
    do: "uncheck_homework",
    tap: "t-screen-hw-2",
    at: "2027-01-11T09:01:00Z",
    device: "pc",
    homework: hwKey,
    saw: { [hwObj]: b.page.revisionOf(hwObj) },
  });
  expect(again).toMatchObject({ is: "refused", code: "not_checked_yet" });
  b.desk.close();
});
