/**
 * Service and runner as two real processes over the real engine, as the units start them, killed with SIGKILL at each point of a press:
 * while the job is read, between the store and the answer, and while the save is on its way. Skipped where `ont` is not installed.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { recordKey } from "../../contract/keys.ts";
import { engineIsHere } from "../../contract/schema/try/engine.ts";
import { filledIn, fillOf } from "../../contract/tests/fill.ts";
import { ORIGIN } from "../../service/tests/house.ts";
import { SAID } from "./both.ts";
import { ends, Host, utc } from "./host.ts";

setDefaultTimeout(120_000);
afterAll(ends);
test.skipIf(!engineIsHere())("killed at each point of a press, both processes together lose no press and repeat no call", async () => {
  const h = new Host(ORIGIN), TAP = "tap-kills-save", record = `lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`;
  await h.install();

  // 1. The service dies between the store and its answer. The page sends the same tap again.
  const write = { do: "write_record", tap: "tap-kills-write", student: PUPILS.vega.key, day: TODAY, text: { progress: "Prime factors", homework: "", lesson_memo: "", attendance: "Y" }, saw: { [record]: "" }, at: utc() };
  h.slow("batch", 3);
  const lost = h.press(write).then(() => "answered", () => "no answer");
  await h.reached("batch"); await h.kill(h.service); h.fast("batch");
  expect(await lost).toBe("no answer");
  await h.serve();
  expect(await h.press(write)).toMatchObject({ is: "kept" });
  expect(h.kept("tap-kills-write")).toBe(1);

  // 2. The service dies while the runner reads for a job, then the runner while it reads. Both times the next opening gets the draft.
  for (const who of ["service", "runner"] as const) {
    h.slow("get", 2); h.slow("draft", 2);
    void h.ask("/api/job/daily_record", { input: { student: PUPILS.vega.key, day: TODAY }, edits: {}, size: "pc" }).catch(() => {});
    await h.until("it reads", () => existsSync(h.at("in-get")) || existsSync(h.at("in-draft")));
    await h.kill(h[who]);
    h.fast("get"); h.fast("draft");
    if (who === "service") await h.serve(); else h.run();
  }
  const first = await h.view(), fill = fillOf(filledIn(first), TAP, PUPILS.vega.key, TODAY);
  if (fill) expect(await h.press({ ...fill, saw: first.saw })).toMatchObject({ is: "kept" });
  const v = await h.view();

  // 3. His save, and the runner dies while the call is on its way. The call may have happened, so it is only looked at.
  h.slow("apply", 3);
  expect(await h.press({ ...v.press, pages_shown: v.view.pages.length, saw: v.saw, tap: TAP, decided: SAID })).toMatchObject({ is: "kept" });
  await h.reached("apply"); await h.kill(h.runner); h.fast("apply");
  h.run();
  await h.until("it is confirmed", () => h.state(TAP) === "confirmed", 60);
  expect([h.calls("dailyrecord apply"), h.done(), h.kept(TAP)]).toEqual([1, 1, 1]);
  expect((await (await h.ask("/api/health")).json() as { store: string }).store).toBe("here");
  for (const p of [h.service, h.runner]) p.kill("SIGTERM");
  expect(await Promise.all([h.service.exited, h.runner.exited])).toEqual([0, 0]);
});
