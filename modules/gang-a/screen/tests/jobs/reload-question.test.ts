/**
 * A board that is read again knows the state of an effect and no more: a row has no question, no seconds to take it back and no texts. As
 * long as the state is the same, what the service told of the effect stays before him; a row with another state is newer, and it stands.
 * On the service whole (`Room`) for a question that the service asks and takes back; on the invented class for each thing a line can say.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { TODAY } from "../../../contract/invented/class.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { effectKey } from "../../../contract/keys.ts";
import type { EffectLine } from "../../../contract/messages/api.ts";
import { press, type Press } from "../../../contract/messages/press.ts";
import { quickPauses } from "../quick.ts";
import { Room, VEGA } from "./daily-record-day.ts";
import { bench, until, wait, type Bench } from "./open.ts";

quickPauses();
setDefaultTimeout(30_000);
let room: Room | undefined, b: Bench | undefined;
afterEach(async () => { await room?.close(); room = undefined; b?.desk.close(); b = undefined; });

test("a record that waits for his word still asks when the board is read again; once it is answered elsewhere, no board brings the question back", async () => {
  room = await new Room().open();
  room.lms({ progress: [] });
  const t = await room.tool(), line = (): EffectLine | undefined => room!.desk.lineAt(t.job.line?.effect ?? "");
  t.type("lessonMemo", "- a memo");
  await t.settled();
  expect(room.save(t)).toBe("");
  await until(() => line()?.state === "queued", "queued", 8000);
  room.h.min += 11;
  await until(() => line()?.ask === "still_yes", "it asks", 8000);

  await room.desk.reload();
  expect(line()).toMatchObject({ state: "queued", ask: "still_yes" });
  expect(t.node("stand:still_yes")).toBeDefined();

  const yes: Press = press.parse({ do: "still_yes", tap: "tap-reload-yes", at: timeAt(room.h.min), device: "phone", saw: {}, effect: line()!.effect });
  expect((await room.h.press(yes)).is).toBe("kept");
  await until(() => line()?.ask === "nothing", "the answer is told", 8000);
  await room.desk.reload();
  expect(line()).toMatchObject({ state: "queued", ask: "nothing" });
  expect(t.node("stand:still_yes")).toBeUndefined();
});

/** An effect of a pupil that the service has told of, on a page whose line can break. */
async function told(kind: EffectLine["kind"], more: Partial<EffectLine>): Promise<{ line: () => EffectLine; breaks: (meanwhile?: () => void) => Promise<void>; step: (to: Partial<EffectLine>) => void }> {
  b = await bench();
  const { desk, page } = b, effect = effectKey("tap-reload-line");
  page.jobs.lines.set(effect, { effect, kind, job: "", subject: VEGA, thing: "", day: TODAY, state: "queued", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: 0, stop_printer_first: false, printer: "" });
  page.jobs.step(effect, more);
  await until(() => desk.lineAt(effect) !== undefined, "told");
  await wait(20);
  expect(desk.lineAt(effect)).toMatchObject(more);
  return {
    line: () => desk.lineAt(effect)!, step: (to) => page.jobs.step(effect, to),
    breaks: async (meanwhile) => { page.setLine({ away: true }); meanwhile?.(); await wait(20); page.setLine({ away: false }); await wait(50); },
  };
}
/** Each thing that a line says beside its state. */
const SAYS: [is: string, kind: EffectLine["kind"], line: Partial<EffectLine>][] = [
  ["did it happen", "daily_record", { state: "uncertain", ask: "happened" }],
  ["how many sheets came out, after the printer is stopped", "print", { state: "uncertain", ask: "sheets", sheets_total: 5, stop_printer_first: true, printer: "Desk" }],
  ["how many sheets an earlier print had", "print", { state: "refused", code: "print_earlier_unclear", earlier: [{ print: "e-tap-earlier", sheets: 3 }] }],
  ["how many of the sheets are there", "print", { state: "refused", code: "sheets_missing", sheets_total: 5, sheets_out: 3 }],
  ["the text that stands there instead of his", "daily_record", { state: "refused", code: "plan_differs", there: "theirs" }],
  ["how many go before it", "alimtalk", { state: "queued", ahead: 2 }],
];
for (const [is, kind, more] of SAYS) test(`the line broke and came back, and the page still says: ${is}`, async () => {
  const e = await told(kind, more), before = e.line();
  await e.breaks();
  expect(e.line()).toEqual(before);
});

test("the seconds in which he can take it back run on over a broken line", async () => {
  const e = await told("alimtalk", { state: "queued", cancel_s: 60 });
  b!.clock.ms += 20_000;
  await e.breaks();
  expect(b!.desk.cancelLeft(e.line())).toBe(40);
});

test("what was answered while the page heard nothing is not asked again: the row has another state", async () => {
  const e = await told("print", { state: "uncertain", ask: "sheets", sheets_total: 5, printer: "Desk" });
  await e.breaks(() => e.step({ state: "confirmed", ask: "nothing", sheets_out: 5 }));
  expect(e.line()).toMatchObject({ state: "confirmed", ask: "nothing" });
});
