/** Beside the board stands what each teacher left open, of all his pupils and not only of the day that is opened. */
import { afterEach, expect, test } from "bun:test";
import { OTHER_TEACHER, PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { storeRef } from "../../contract/keys.ts";
import { House } from "./house.ts";

let h: House;
afterEach(async () => { await h?.close(); });

const run = (tap: string, ...actions: { action_type: string; parameters: Record<string, unknown> }[]): void => {
  expect(h.behind.play.batch({ request_id: tap, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, "2027-01-11T08:00:00Z")).toMatchObject({ ok: true });
};
const record = (p: string, day: string) => {
  const this_ = storeRef("lesson_record", `${p}|${day}`);
  return [{ action_type: "write_record", parameters: { this: this_, student: storeRef("student", p), lesson_on: day, progress: "Step 1", version: 1, written_at: "2027-01-11T08:00:00Z" } }, { action_type: "settle_record", parameters: { this: this_, state: "on_lms" } }];
};
const OTHER = "other@tailnet.invalid";

test("R12 a pupil who is on no opened board still hangs out, and each login is told only his own", async () => {
  h = new House();
  Object.assign(h.settings, { first_day: "2027-01-11", logins: { ...h.settings.logins, [OTHER]: OTHER_TEACHER } });
  // Altair sits in part 2, and only part 1 is opened.
  run("k3b-records", ...record(PUPILS.altair.key, TODAY));
  await h.open();
  const mine = await h.board(1), theirs = (await (await h.ask(`/api/board?day=${TODAY}&part=1`, { headers: { "tailscale-user-login": OTHER } })).json()) as typeof mine;
  // The week too: its Wednesday is closed, so Monday is its last lesson.
  expect(mine.unfinished).toEqual([{ what: "report", object: `${PUPILS.altair.key}|${TODAY}`, student: PUPILS.altair.key, day: TODAY }, { what: "week", object: `${TEACHER}|${TODAY}`, student: "", day: TODAY }]);
  expect([theirs.unfinished, theirs.decisions_due]).toEqual([[], 0]);
});
