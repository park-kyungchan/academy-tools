/** Whose turn it is, how long to wait, and what is said about it. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { effectKey } from "../../contract/keys.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { House } from "./house.ts";
import { KINDS, pdfs, SECRET } from "./presses.ts";
import { ended, recorded, recordings } from "../../contract/recordings/read.ts";

// The disk is written for each line of a journal, and a checking host may be slow.
setDefaultTimeout(120_000);
afterAll(sweep);
const says = (h: House): { lms: string; progress: { job: string; word: string }[] } => JSON.parse(readFileSync(join(h.state, "says"), "utf8")) as never;

test("L1 with `effects` off every kind waits in sight and calls nothing, though the store has all of them open", async () => {
  const h = new House();
  for (const [i, k] of KINDS.entries()) await h.press(k, `tap-lock-${i}`, k === "study_report" ? "altair" : k === "alimtalk" ? "mira" : "vega");
  h.effects = "off"; h.start();
  await h.live(300);
  expect(h.asked).toEqual([]);
  expect(KINDS.map((_, i) => h.state_(`tap-lock-${i}`))).toEqual(KINDS.map(() => "queued"));
  expect(says(h).progress.map((p) => [p.job, p.word])).toEqual(KINDS.map((_, i) => [effectKey(`tap-lock-${i}`), "kind_locked"]));
  h.effects = "on"; h.start();
  await h.live(200);
  expect(KINDS.map((_, i) => h.state_(`tap-lock-${i}`))).toEqual(KINDS.map(() => "confirmed"));
});

test("L2 the first of a kind goes out for the one pupil he named, once; for all only when that one was read back and he opened it", async () => {
  const h = new House(false, false), report = (tap: string, who: "vega" | "altair") => h.press("study_report", tap, who).then(() => "kept", (e: unknown) => /"code":"([a-z_]+)"/.exec(String(e))?.[1]);
  h.start();
  expect(await report("tap-first-0", "vega")).toBe("kind_locked");
  h.first("study_report", PUPILS.altair.key);
  expect([await report("tap-first-1", "vega"), await report("tap-first-2", "altair"), h.open("study_report")]).toEqual(["kind_first_only", "kept", "first_not_confirmed"]);
  await h.live(60);
  expect([h.state_("tap-first-2"), h.happened, await report("tap-first-3", "vega"), h.open("study_report"), await report("tap-first-4", "vega")]).toEqual(["confirmed", 1, "kind_first_only", "kept", "kept"]);
  await h.live(60);
  expect([h.state_("tap-first-4"), h.happened]).toEqual(["confirmed", 2]);
});

/** The record of vega waits for its row; then he lets records out for altair alone. */
async function leftOut(): Promise<House> {
  const h = new House(), k = `${PUPILS.vega.lms}|${TODAY}`;
  h.rig.world.no_row = [k];
  await h.press("daily_record", "tap-order-1"); h.start();
  await h.live(20);
  expect(h.state_("tap-order-1")).toBe("waiting");
  h.first("daily_record", PUPILS.altair.key);
  h.rig.world.no_row = [];
  return h;
}
test("L2 a waiting record that his gate leaves out waits on, also when its empty row appears", async () => {
  const h = await leftOut(), asked = h.asked.length;
  await h.live(3600);
  expect([h.state_("tap-order-1"), h.happened, h.asked.length - asked]).toEqual(["waiting", 0, 0]);
  expect(says(h).progress).toMatchObject([{ job: effectKey("tap-order-1"), word: "kind_first_only" }]);
});

test("L3 in the order of his presses, one at a time; what follows a record that may not go out waits for the same day, another pupil does not", async () => {
  const h = await leftOut();
  await h.press("study_report", "tap-order-2", "altair"); h.rig.now += 1000;
  await h.press("study_report", "tap-order-3", "vega"); h.rig.now += 1000;
  await h.press("cism", "tap-order-4");
  await h.live(60);
  expect(["1", "2", "3", "4"].map((n) => h.state_(`tap-order-${n}`))).toEqual(["waiting", "confirmed", "queued", "confirmed"]);
  expect(h.rig.world.done.map((d) => d.command)).toEqual(["studyreport save", "cism save"]);
});

test("L4 a message rests sixty seconds in which he can take it back; those behind it rest beside it", async () => {
  const h = new House();
  for (const [n, p] of (["vega", "altair", "mira"] as const).entries()) { await h.press("alimtalk", `tap-rest-${n}`, p); h.rig.now += 1000; }
  h.start();
  const from = h.now;
  await h.live(50);
  expect(h.asked).toEqual([]);
  expect(h.effect("tap-rest-2").turnAt).not.toBeNull();
  expect(h.send({ do: "cancel", tap: "tap-rest-no", effect: effectKey("tap-rest-1") })).toBe("kept");
  await h.live(40);
  expect([0, 1, 2].map((n) => h.state_(`tap-rest-${n}`))).toEqual(["confirmed", "cancelled", "confirmed"]);
  expect(h.rig.world.messages.map((m) => m.student)).toEqual([PUPILS.vega.lms, PUPILS.mira.lms]);
  expect(h.asked[0]!.at - from).toBeGreaterThanOrEqual(60_000);
});

test("L5 a yes of more than ten minutes ago is asked for again, and only that press is held up", async () => {
  const h = new House();
  await h.press("study_report", "tap-old-1", "vega");
  h.rig.now += 11 * 60_000;
  await h.press("study_report", "tap-old-2", "altair");
  h.start();
  await h.live(60);
  expect([h.state_("tap-old-1"), h.state_("tap-old-2")]).toEqual(["queued", "confirmed"]);
  expect(h.send({ do: "still_yes", tap: "tap-old-yes", effect: effectKey("tap-old-1") })).toBe("kept");
  await h.live(30);
  expect(h.state_("tap-old-1")).toBe("confirmed");
});

test("L6 the account is held for five minutes: nothing is lost, nothing goes twice; for longer than ten, he is asked again", async () => {
  const h = new House();
  await h.press("daily_record", "tap-held-1"); h.start();
  h.heldUntil = h.now + 300_000;
  await h.live(200);
  expect([h.state_("tap-held-1"), h.happened, says(h).lms]).toEqual(["queued", 0, "busy"]);
  await h.live(200);
  expect([h.state_("tap-held-1"), h.happened, h.ran("dailyrecord apply"), says(h).lms]).toEqual(["confirmed", 1, 1, "here"]);

  const long = new House();
  await long.press("daily_record", "tap-held-1"); long.start();
  long.heldUntil = long.now + 900_000;
  await long.live(1500);
  expect([long.state_("tap-held-1"), long.happened]).toEqual(["queued", 0]);
  const asked = long.asked.length;
  await long.live(600);
  expect(long.asked.length).toBe(asked);
  long.send({ do: "still_yes", tap: "tap-held-yes", effect: effectKey("tap-held-1") });
  await long.live(60);
  expect([long.state_("tap-held-1"), long.happened]).toEqual(["confirmed", 1]);
});

test("L7 a look that finds the account held says nothing; after ten minutes without an answer he is asked", async () => {
  const h = new House();
  await h.press("daily_record", "tap-look-1"); h.rig.mode = "dailyrecord apply=die"; h.start();
  await h.live(8, () => h.state_("tap-look-1") === "uncertain");
  h.heldUntil = h.now + 300_000;
  await h.live(290);
  expect(h.effect("tap-look-1")).toMatchObject({ state: "uncertain", askHim: false, notThereAt: null });
  await h.live(120);
  expect([h.state_("tap-look-1"), h.ran("dailyrecord apply")]).toEqual(["confirmed", 1]);
  const long = new House();
  await long.press("daily_record", "tap-look-1"); long.rig.mode = "dailyrecord apply=die"; long.start();
  await long.live(8, () => long.state_("tap-look-1") === "uncertain");
  long.heldUntil = long.now + 3_600_000;
  await long.live(800);
  expect(long.effect("tap-look-1")).toMatchObject({ state: "uncertain", askHim: true });
});

test("L8 the PC or the LMS gives no answer to a reading: his press stays; the printer says no before the first sheet: he gets it back", async () => {
  const h = new House();
  await h.press("study_report", "tap-away-1");
  h.rig.mode = "studyreport plan=die"; h.start();
  await h.live(120);
  expect([h.state_("tap-away-1"), h.happened, says(h).lms]).toEqual(["queued", 0, "away"]);
  h.rig.mode = "ok";
  await h.live(60);
  expect([h.state_("tap-away-1"), says(h).lms]).toEqual(["confirmed", "here"]);
  await h.press("print", "tap-away-2"); h.rig.mode = "print apply=refused";
  await h.live(60);
  expect([h.state_("tap-away-2"), h.ran("print apply") <= 1, h.rig.world.done.filter((d) => d.command === "print apply").length]).toEqual(["refused", true, 0]);
});

/** The LMS gives no answer to any reading about this pupil. */
const silent = (h: House, who: "vega" | "altair" | "mira"): void => { h.instead = (argv) => (argv.some((a) => a.includes(PUPILS[who].lms)) ? ended(recorded(recordings(), "dailyrecord.get", "refused", "the LMS does not answer")) : null); };

test("L8 one pupil whose reading never comes does not hold up the others: his press stays and is tried again, theirs go out", async () => {
  const h = new House();
  await h.press("daily_record", "tap-turn-1", "vega"); await h.press("daily_record", "tap-turn-2", "altair"); await h.press("study_report", "tap-turn-3", "mira");
  silent(h, "vega"); h.start();
  await h.live(150);
  expect(["tap-turn-1", "tap-turn-2", "tap-turn-3"].map((t) => h.state_(t))).toEqual(["queued", "confirmed", "confirmed"]);
  h.instead = null;
  await h.live(60);
  expect([h.state_("tap-turn-1"), h.happened]).toEqual(["confirmed", 3]);
});

test("L8 behind the others it keeps his order within one day: a message does not overtake the record of its pupil", async () => {
  const h = new House();
  await h.press("daily_record", "tap-same-1", "vega"); await h.press("alimtalk", "tap-same-2", "vega"); await h.press("daily_record", "tap-same-3", "altair");
  h.instead = (argv) => (argv[0] === "dailyrecord" && argv.some((a) => a.includes(PUPILS.vega.lms)) ? ended(recorded(recordings(), "dailyrecord.get", "refused", "the LMS does not answer")) : null);
  h.start();
  await h.live(400);
  expect(["tap-same-1", "tap-same-2", "tap-same-3"].map((t) => h.state_(t))).toEqual(["queued", "queued", "confirmed"]);
  expect(h.ran("alimtalk send")).toBe(0);
});

test("L8 a message that has rested stands behind one that rests, and the runner does not spin", async () => {
  const h = new House();
  await h.press("alimtalk", "tap-spin-1", "vega"); await h.press("alimtalk", "tap-spin-2", "altair");
  h.hides.add("tap-spin-2"); silent(h, "vega"); h.start();
  // Altair's press is seen before the reading of vega fails, and its rest begins after it.
  await h.live(58); h.hides.clear(); await h.live(12);
  await h.press("alimtalk", "tap-spin-3", "mira");
  await h.live(200);
  expect(["tap-spin-1", "tap-spin-2", "tap-spin-3"].map((t) => h.state_(t))).toEqual(["queued", "confirmed", "confirmed"]);
});

test("L8 what he presses after the failure comes behind it: one bad moment does not cost a pupil his place again and again", async () => {
  const h = new House();
  await h.press("daily_record", "tap-back-1", "vega"); silent(h, "vega"); h.start();
  await h.live(5);
  h.instead = null;
  await h.press("daily_record", "tap-back-2", "altair"); await h.press("daily_record", "tap-back-3", "mira");
  await h.live(120);
  const begun = h.log.filter((l) => l.includes("begun")).map((l) => ["tap-back-1", "tap-back-2", "tap-back-3"].findIndex((t) => l.includes(effectKey(t))));
  expect(begun).toEqual([0, 1, 2]);
});

test("L8 when the LMS answers nobody, each is tried in turn and all go out once when it is back", async () => {
  const h = new House(), taps = ["tap-all-1", "tap-all-2", "tap-all-3"], who = ["vega", "altair", "mira"] as const;
  for (const [i, t] of taps.entries()) await h.press("daily_record", t, who[i]);
  h.instead = () => ended(recorded(recordings(), "dailyrecord.get", "refused", "the LMS does not answer")); h.start();
  await h.live(200);
  expect([taps.map((t) => h.state_(t)), h.happened]).toEqual([["queued", "queued", "queued"], 0]);
  expect(who.map((w) => h.asked.some((a) => a.argv.some((x) => x.includes(PUPILS[w].lms))))).toEqual([true, true, true]);
  h.instead = null;
  await h.live(120);
  expect([taps.map((t) => h.state_(t)), h.happened]).toEqual([["confirmed", "confirmed", "confirmed"], 3]);
});

test("L8 the order of the sheets stays, also when the printer was away", async () => {
  const h = new House();
  await h.press("print", "tap-pile-1"); await h.press("print", "tap-pile-2");
  h.rig.world.printer = { away: true }; h.start();
  await h.live(100);
  h.rig.world.printer = { away: false, still: 0 };
  await h.live(200);
  const applied = h.rig.world.done.filter((d) => d.command === "print apply");
  expect([["tap-pile-1", "tap-pile-2"].map((t) => h.state_(t)), applied.length]).toEqual([["confirmed", "confirmed"], 2]);
  const begun = h.log.filter((l) => l.includes("begun")).map((l) => ["tap-pile-1", "tap-pile-2"].findIndex((t) => l.includes(effectKey(t))));
  expect(begun).toEqual([0, 1]);
});

test("L9 a pupil without a row: the record waits, looks now and then, and goes out alone when the empty row is there", async () => {
  const h = new House(), k = `${PUPILS.vega.lms}|${TODAY}`;
  h.rig.world.no_row = [k];
  await h.press("daily_record", "tap-wait-1"); h.start();
  await h.live(60);
  expect(h.state_("tap-wait-1")).toBe("waiting");
  const before = h.asked.length;
  await h.live(3600);
  expect([h.state_("tap-wait-1"), h.asked.length - before]).toEqual(["waiting", 4]);
  h.rig.world.no_row = [];
  await h.live(1000);
  expect([h.state_("tap-wait-1"), h.happened]).toEqual(["confirmed", 1]);

  const other = new House();
  other.rig.world.no_row = [k];
  await other.press("daily_record", "tap-wait-1"); other.start();
  await other.live(60);
  other.rig.world.no_row = []; other.rig.world.rows[k] = { progress: "Somebody else wrote this" };
  await other.live(1000);
  expect([other.state_("tap-wait-1"), other.happened]).toEqual(["refused", 0]);
});

test("L10 after his word the ledger of edu-ops hears it first, and only then the next press of the same thing goes out", async () => {
  const h = new House();
  await h.press("study_report", "tap-told-1"); h.rig.mode = "studyreport save=die_before"; h.start();
  await h.live(8, () => h.state_("tap-told-1") === "uncertain");
  // The server took it and shows nothing: only then its ledger waits for a word of his.
  // The first minute, in which that ledger says `not_found_yet`, is over when the account is free again.
  Object.assign(h.rig.world.attempts[0]!, { acknowledged: true, looks: 1 });
  h.heldUntil = h.now + 900_000;
  await h.live(800);
  expect(h.effect("tap-told-1")).toMatchObject({ state: "uncertain", askHim: true });
  expect(h.word("tap-told-1", false)).toBe("kept");
  await h.press("study_report", "tap-told-2");
  await h.live(60);
  expect([h.state_("tap-told-2"), h.ran("studyreport save")]).toEqual(["queued", 1]);
  h.rig.mode = "ok"; h.heldUntil = 0;
  await h.live(400);
  expect([h.state_("tap-told-2"), h.happened, h.journal.unsettled]).toEqual(["confirmed", 1, []]);
});

test("L11 something of his changed after the press: refused with its reason, and nothing went out", async () => {
  const h = new House();
  await h.press("daily_record", "tap-changed-1");
  h.send({ do: "write_record", tap: "tap-changed-w", student: PUPILS.vega.key, day: TODAY, text: { progress: "Another text", homework: "", lesson_memo: "", attendance: "Y" } });
  h.start();
  await h.live(60);
  expect([h.effect("tap-changed-1").state, h.effect("tap-changed-1").reason, h.happened]).toEqual(["refused", "plan_differs", 0]);
  const row = new House();
  await row.press("daily_record", "tap-changed-1");
  row.rig.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = { progress: "Somebody else wrote this" };
  row.start(); await row.live(60);
  expect([row.state_("tap-changed-1"), row.happened]).toEqual(["refused", 0]);
});

test("L12 the log and the file for the service hold keys and codes, and no text of a pupil", async () => {
  const h = new House();
  for (const [i, k] of KINDS.entries()) { await h.press(k, `tap-log-${i}`, k === "study_report" ? "altair" : k === "alimtalk" ? "mira" : "vega"); }
  h.start();
  await h.live(200);
  const said = `${h.log.join("\n")}\n${readFileSync(join(h.state, "says"), "utf8")}\n${readFileSync(join(h.state, "journal"), "utf8")}`;
  expect(h.log.length).toBeGreaterThan(30);
  for (const x of [SECRET, "step 2", "Text of", ...Object.values(PUPILS).flatMap((p) => [p.name, p.lms]), "192.0.2"]) expect({ x, in: said.includes(x) }).toEqual({ x, in: false });
  for (const p of Object.values(PUPILS)) expect(h.log.join("\n").includes(p.key)).toBe(false);
});

test("L13 an effect that breaks the runner's own code is set aside, and those behind it go on", async () => {
  const h = new House();
  await h.press("print", "tap-broken-1"); h.rig.now += 1000; await h.press("study_report", "tap-broken-2");
  h.before = (argv) => { if (argv[0] === "print") throw new TypeError(`${SECRET} cannot be read`); };
  h.start();
  await h.live(60);
  expect([h.state_("tap-broken-1"), h.state_("tap-broken-2"), h.happened]).toEqual(["queued", "confirmed", 1]);
  expect(h.log.join("\n")).toMatch(/failed effect=e-tap-broken-1 kind=print code=TypeError:/);
  expect(h.log.join("\n")).not.toContain(SECRET);
});

test("L14 told to stop, it brings the call to its end and begins no other", async () => {
  const h = new House();
  await h.press("study_report", "tap-stop-1", "vega"); await h.press("study_report", "tap-stop-2", "altair");
  h.start();
  h.before = (argv) => { if (argv[1] === "save") h.runner.stop(); };
  await h.live(60);
  expect([h.state_("tap-stop-1"), h.state_("tap-stop-2"), h.happened]).toEqual(["confirmed", "queued", 1]);
  const early = new House();
  await early.press("study_report", "tap-stop-1"); early.start();
  early.before = (argv) => { if (argv[1] === "plan") early.runner.stop(); };
  await early.live(60);
  expect([early.state_("tap-stop-1"), early.happened, readdirSync(early.plans)]).toEqual(["queued", 0, []]);
});

test("L15 two prints of one class with files of the same name print what he approved of each", async () => {
  const h = new House(), a = pdfs(h.rig, 2), b = pdfs(h.rig, 6);
  for (const [n, more] of [a, b].entries()) expect((await h.rig.press("print", `tap-two-${n}`, { subject: "class:one", day: TODAY, thing: `t-${n}` }, { printer: "bench" }, more)).is).toBe("kept");
  h.start();
  await h.live(60);
  expect([0, 1].map((n) => h.effect(`tap-two-${n}`).sheetsOut)).toEqual([1, 3]);
});
