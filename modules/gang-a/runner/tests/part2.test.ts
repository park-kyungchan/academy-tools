/** What the contract asked of the runner before anybody had built it; each was red until part 2 of jobs.md. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { itemKey, NEXT_LESSON, PUPILS, TODAY } from "../../contract/invented/class.ts";
import type { PlannedPress } from "../../contract/invented/day.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { paperKey } from "../../contract/keys.ts";
import { Files } from "../files.ts";
import { othersOf } from "../others.ts";
import { House } from "./house.ts";

setDefaultTimeout(60_000);
afterAll(sweep);
const TAP = "tap-part-2";

test("R15 (c) no call of it had begun, and the journal was whole at the press: after a restore it is refused without a question", async () => {
  const h = new House();
  await h.press("study_report", TAP);
  h.start(); writeFileSync(join(h.state, "restored"), h.rig.time());
  await h.live(900);
  expect([h.state_(TAP), h.effect(TAP).reason, h.happened]).toEqual(["refused", "restored", 0]);
});

test("R52, R53 a press that the restored store does not know becomes one `store_restore`, though nothing announced it and no call went out", async () => {
  const h = new House(), dump = h.kept.length;
  h.start(); await h.live(10);
  expect(h.send({ do: "remind", tap: "tap-lost-1", student: PUPILS.vega.key, text: "Look again", kind: "follow_up", due: NEXT_LESSON })).toBe("kept");
  h.restore(dump);
  await h.live(60);
  expect(h.store.keys("store_restore").map((k) => JSON.parse(JSON.stringify(h.store.get("store_restore", k)!.props)))).toMatchObject([{ lost: 1, presses: [{ do: "remind", student: PUPILS.vega.key }] }]);
});

test("R14 (d) two uncertain messages of one day that both arrived: one answer of the ledger serves both, and he is asked nothing", async () => {
  const h = new House(), sends = (): number => h.ran("alimtalk send"), ledger = (): number => h.asked.filter(({ argv }) => argv[0] === "alimtalk" && argv[1] === "reconcile").length;
  await h.press("alimtalk", TAP); await h.press("alimtalk", `${TAP}-b`, "mira");
  h.rig.mode = "alimtalk send=unverified";
  // The ledger is not there until both calls have ended.
  let before = 0;
  h.instead = (argv) => { if (argv[1] !== "reconcile" || sends() >= 2) return null; before++; return { exit: null, stdout: "" }; };
  h.start(); await h.live(500);
  expect([sends(), h.state_(TAP), h.state_(`${TAP}-b`), h.happened]).toEqual([2, "confirmed", "confirmed", 2]);
  expect(ledger() - before).toBe(1);
});

test("R17 the store alone says what may go out, and the host only whether anything does", async () => {
  const h = new House();
  await h.press("study_report", TAP);
  h.start();
  await h.live(60);
  expect([h.state_(TAP), h.happened]).toEqual(["confirmed", 1]);
});

test("G8 a text that was refused because the row differs brings what stands there", async () => {
  const h = new House();
  await h.press("daily_record", TAP);
  h.rig.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = { progress: "Somebody else wrote this" };
  h.start(); await h.live(60);
  expect(h.state_(TAP)).toBe("refused");
  expect(h.effect(TAP).there).toContain("Somebody else wrote this");
});

test("G8 the same for a record that had waited for its row, when the row comes with somebody else's text in it", async () => {
  const h = new House(), at = `${PUPILS.vega.lms}|${TODAY}`;
  h.rig.world.no_row.push(at);
  await h.press("daily_record", TAP);
  h.start(); await h.live(60);
  expect(h.state_(TAP)).toBe("waiting");
  h.rig.world.no_row = h.rig.world.no_row.filter((x) => x !== at); h.rig.world.rows[at] = { progress: "Somebody else wrote this" };
  await h.live(2000);
  expect([h.state_(TAP), h.happened]).toEqual(["refused", 0]);
  expect(h.effect(TAP).there).toContain("Somebody else wrote this");
});

test("G25, R50 the sheets of a paper of our own items are rendered from exactly these, although the LMS does not know it", async () => {
  const h = new House(), said = { proposal_by: "nobody", seen: [], options: ["2 items"], blind: false, on_paper_first: false, expected: "x", check_on: "2027-02-22" };
  expect(h.send({ do: "choose_clinic", tap: TAP, decided: said, student: PUPILS.mira.key, kind: "similar_items", occasion: "weak_concept", title: "Clinic A", sources: ["lms:910000000005"], items: [11, 14].map(itemKey), types: [], dropped: [], on: TODAY } as unknown as PlannedPress & Record<string, unknown>)).toBe("kept");
  const paper = paperKey(TAP), asked: string[] = [];
  const got = await othersOf("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: paper, paper }, { store: h.store, files: new Files(scratch("plans"), scratch("kept")), addresses: h.addresses, prints: () => new Set(), now: () => 0, ask: (c) => { asked.push(c.op); return Promise.resolve({ is: "refused", code: "not_known_yet", away: true }); } });
  expect(got["files"]).toBeDefined();
  expect(asked[0]).toBe("item.rows");
});
