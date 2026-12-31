/**
 * Attack d — counselling (R65 to R68, R84).
 * Ten real-lesson harm scenarios over the real Service + Jobs + Runner + MemoryStore + fake edu-ops (and Desk).
 */
import { afterEach, expect, test } from "bun:test";
import { BYTES, bytesIn } from "../../../contract/bounds.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { PUPILS, SEED_TIME, TODAY } from "../../../contract/invented/class.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { recordKey, reminderKey, storeRef as ref } from "../../../contract/keys.ts";
import type { Board, BookUnit, PressAnswer, Settings } from "../../../contract/messages/api.ts";
import { jobAnswer } from "../../../contract/messages/api.ts";
import { Both, SAID } from "../../../runner/tests/both.ts";
import { LOGIN, ORIGIN } from "../../../service/tests/house.ts";
import { Desk } from "../../desk.ts";
import { model as talkModel } from "../../jobs/model/counselling.ts";
import type { Transport } from "../../transport/port.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const houses: Both[] = [];
const desks: Desk[] = [];

afterEach(async () => {
  for (const d of desks.splice(0)) d.close();
  for (const h of houses.splice(0)) await h.close();
  sweep();
});

async function openHouse(): Promise<Both> {
  const b = new Both();
  houses.push(b);
  return await b.open();
}

function transportOf(b: Both): Transport {
  return {
    board: async (part) => (await (await b.ask(`/api/board?day=${TODAY}&part=${part}`)).json()) as Board,
    book: async (edition) => ((await (await b.ask(`/api/book/${encodeURIComponent(edition)}`)).json()) as { units: BookUnit[] }).units,
    press: async (p) => (await (await b.ask("/api/press", p)).json()) as PressAnswer,
    outbox: async (taps) => ((await (await b.ask("/api/outbox", { taps })).json()) as { answers: PressAnswer[] }).answers,
    aside: async (tap, then) => ((await (await b.ask("/api/aside", { tap, then })).json()) as { aside: never[] }).aside,
    putPhoto: async (digest, file) => {
      await fetch(`http://gang-a/api/photo/${digest}`, {
        unix: b.settings.socket,
        method: "PUT",
        headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
        body: new Uint8Array(await file.arrayBuffer()),
      } as RequestInit);
    },
    photo: (digest) => `/api/photo/${digest}`,
    here: async () => { await b.ask("/api/health"); },
    events: () => () => {},
    job: async (kind, ask) => {
      const answer = jobAnswer.parse(await (await b.ask(`/api/job/${kind}`, ask)).json());
      return { view: answer.view, example: false, answer };
    },
    read: async (student, again) => { await b.ask("/api/read", { student, again }); },
    card: (item) => `/api/card/${encodeURIComponent(item)}`,
    page: (digest, n) => `/api/page/${digest}/${n}`,
    settings: async () => (await (await b.ask("/api/settings")).json()) as Settings,
    keepSettings: async (s) => {
      await fetch("http://gang-a/api/settings", {
        unix: b.settings.socket,
        method: "PUT",
        headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
        body: JSON.stringify(s),
      } as RequestInit);
    },
  };
}

test("R65 unmarked written score must say unmarked in counselling form and never tell a parent a false graded score", async () => {
  const b = await openHouse();
  b.store.write({
    request_id: "atk-c1-sitting",
    actions: [{
      request_id: "1",
      action_type: "read_sitting",
      parameters: {
        this: ref("sitting", "lms:991000000001"),
        student: ref("student", PUPILS.rigel.key),
        label: "Common divisors DailyTest",
        kind: "daily_test",
        section: ref("book_unit", "ZZ01|12|1"),
        date_state: "known",
        taken_on: TODAY,
        read_at: SEED_TIME,
        try_state: "first",
        items_total: 10,
        items_wrong: 1,
        lms_points: "90",
        grading: "ungraded",
      },
    }],
  }, b.utc);

  const v = await b.view("counselling", { student: PUPILS.rigel.key, day: TODAY });
  const whole = JSON.stringify({ content: v.content, view: v.view });
  expect(whole).not.toContain("90점");
  expect(whole).not.toContain("90 points");
  expect(whole.toLowerCase()).toMatch(/ungraded|unmarked|미채점|채점 전/);
});

test("R66 R67 closing a counselling without a kept result (or with no counselling) must be refused not_held", async () => {
  const b = await openHouse();
  const noTalk = await b.press({
    do: "keep_counselling",
    tap: "atk-c2-close-none",
    student: PUPILS.vega.key,
    day: "2027-01-12",
    step: "close",
    text: "",
    left: [],
    closes: [],
  }, [`counseling:${recordKey(PUPILS.vega.key, "2027-01-12")}`]);
  expect(noTalk).toMatchObject({ is: "refused", code: "not_held" });

  const closePrepared = await b.press({
    do: "keep_counselling",
    tap: "atk-c2-close-prep",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "close",
    text: "",
    left: [],
    closes: [],
  }, [`counseling:${recordKey(PUPILS.altair.key, "2027-01-12")}`]);
  expect(closePrepared).toMatchObject({ is: "refused", code: "not_held" });

  // Also check on Desk model: close button must be disabled with not_held on prepared talk.
  const desk = new Desk(transportOf(b), madeUpDevice(), () => {}, () => b.now);
  desks.push(desk);
  await desk.open();
  const job = (await desk.openJob("counselling", PUPILS.altair.key, { student: PUPILS.altair.key, day: "2027-01-12" }))!;
  expect(talkModel(job).keys.close.off).toBe("not_held");
});

test("R66 R67 editing a closed counselling is refused counselling_closed and empty form/result is refused text_empty", async () => {
  const b = await openHouse();
  const key = recordKey(PUPILS.altair.key, "2027-01-12");

  const emptyRes = await b.press({
    do: "keep_counselling",
    tap: "atk-c3-empty-res",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "result",
    text: "   ",
    left: [],
    closes: [],
  }, [`counseling:${key}`]);
  expect(emptyRes).toMatchObject({ is: "refused", code: "text_empty" });

  expect(await b.press({
    do: "keep_counselling",
    tap: "atk-c3-keep-res",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "result",
    text: "Discussed winter pace and homework habits.",
    left: [],
    closes: [],
  }, [`counseling:${key}`])).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "keep_counselling",
    tap: "atk-c3-close-ok",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "close",
    text: "",
    left: [],
    closes: [],
  }, [`counseling:${key}`])).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "keep_counselling",
    tap: "atk-c3-after-res",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "result",
    text: "Overwrite after closed",
    left: [],
    closes: [],
  }, [`counseling:${key}`])).toMatchObject({ is: "refused", code: "counselling_closed" });

  expect(await b.press({
    do: "keep_counselling",
    tap: "atk-c3-after-prep",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "prepare",
    purpose: "Late edit",
    text: "Overwrite form after closed",
    left: [],
    closes: [],
  }, [`counseling:${key}`])).toMatchObject({ is: "refused", code: "counselling_closed" });
});

test("R66 R68 leftover cards stay off the board and due reminders, show on next form, and close when the next result is kept", async () => {
  const b = await openHouse();
  const talk1 = recordKey(PUPILS.altair.key, "2027-01-12");
  const talk2 = recordKey(PUPILS.altair.key, "2027-01-26");

  const keep1 = await b.press({
    do: "keep_counselling",
    tap: "atk-c4-result-01",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "result",
    text: "Covered pace and errors.",
    left: ["Check winter vacation schedule", "Ask about workbook difficulty"],
    promise: { text: "Send extra equation sheet", due: "2027-01-18" },
    closes: [],
  }, [`counseling:${talk1}`]);
  expect(keep1).toMatchObject({ is: "kept" });

  const due = b.store.m.fn("sql_reminders_due", { students: [PUPILS.altair.key], day: "2027-01-18" }) as { text: string }[];
  expect(due.some((r) => r.text === "Send extra equation sheet")).toBe(true);
  expect(due.some((r) => r.text === "Check winter vacation schedule")).toBe(false);

  const board = await b.board(2);
  const altairReminders = board.rows.filter((r) => r.part === "reminder" && r.student === PUPILS.altair.key);
  expect(altairReminders.some((r) => r.label.includes("Check winter vacation schedule") || r.text.includes("Check winter vacation schedule"))).toBe(false);
  expect(altairReminders.some((r) => r.label.includes("Send extra equation sheet") || r.text.includes("Send extra equation sheet"))).toBe(true);

  // Next counselling form view MUST show both leftover cards and the promise on top.
  const nextView = await b.view("counselling", { student: PUPILS.altair.key, day: "2027-01-26" });
  const nextJson = JSON.stringify(nextView.view);
  expect(nextJson).toContain("Check winter vacation schedule");
  expect(nextJson).toContain("Ask about workbook difficulty");
  expect(nextJson).toContain("Send extra equation sheet");

  const leftKeys = [reminderKey("atk-c4-result-01", 1), reminderKey("atk-c4-result-01", 2)];
  const prep2 = await b.press({
    do: "keep_counselling",
    tap: "atk-c4-prep-0002",
    student: PUPILS.altair.key,
    day: "2027-01-26",
    step: "prepare",
    purpose: "Follow up talk",
    text: "1. Check winter vacation schedule\n2. Ask about workbook difficulty",
    left: [],
    closes: leftKeys,
  }, [`counseling:${talk2}`, ...leftKeys.map((k) => `reminder:${k}`)]);
  expect(prep2).toMatchObject({ is: "kept" });
  // A form is no talk: whatever the press names, both stay open until a result is kept.
  expect((b.store.m.fn("sql_talk_facts", { student: PUPILS.altair.key, since: "2026-09-01" }) as { what: string; text: string }[]).filter((f) => f.what === "left").map((f) => f.text).sort()).toEqual(["Ask about workbook difficulty", "Check winter vacation schedule"]);
  expect(await b.press({ do: "keep_counselling", tap: "atk-c4-result-02", student: PUPILS.altair.key, day: "2027-01-26", step: "result", text: "Both were said.", left: [], closes: leftKeys }, [`counseling:${talk2}`, ...leftKeys.map((k) => `reminder:${k}`)])).toMatchObject({ is: "kept" });

  const thirdView = await b.view("counselling", { student: PUPILS.altair.key, day: "2027-02-09" });
  const thirdFacts = b.store.m.fn("sql_talk_facts", { student: PUPILS.altair.key, since: "2026-09-01" }) as { what: string; text: string }[];
  expect(thirdFacts.some((f) => f.text === "Check winter vacation schedule")).toBe(false);
  expect(thirdFacts.some((f) => f.text === "Send extra equation sheet")).toBe(true);
  expect(JSON.stringify(thirdView.view)).not.toContain("Check winter vacation schedule");
});

test("R65 R68 pupil isolation: another pupil's leftovers/promises never leak and a pupil with no book/record/homework opens cleanly", async () => {
  const b = await openHouse();
  await b.press({
    do: "keep_counselling",
    tap: "atk-c5-altair-01",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "result",
    text: "Altair private family note",
    left: ["Altair secret leftover card"],
    promise: { text: "Altair secret promise", due: "2027-01-18" },
    closes: [],
  }, [`counseling:${recordKey(PUPILS.altair.key, "2027-01-12")}`]);

  const takeIn = await b.press({
    do: "take_in",
    tap: "atk-c5-new-pupil",
    name: "Nova 노바",
    class_label: "Part 1",
    part: 1,
    weekdays: ["mon", "wed"],
    from_on: TODAY,
  });
  expect(takeIn).toMatchObject({ is: "kept" });
  const students = b.store.m.fn("sql_students", {}) as { key: string; name: string }[];
  const nova = students.find((s) => s.name === "Nova 노바")!;
  expect(nova).toBeDefined();

  const v = await b.view("counselling", { student: nova.key, day: TODAY });
  expect(v.code).toBeUndefined();
  const s = JSON.stringify({ content: v.content, view: v.view });
  expect(s).not.toContain("Altair secret leftover card");
  expect(s).not.toContain("Altair secret promise");
  expect(s).not.toContain("Altair private family note");
});

test("R66 R67 Korean text at exact UTF-8 byte bounds (600B purpose/reminder, 8000B talk): exact fits, +1 Korean char refused", async () => {
  const b = await openHouse();
  const ko = (n: number) => "가".repeat(n);
  expect(bytesIn(ko(200))).toBe(BYTES.purpose);
  expect(bytesIn(ko(201))).toBe(603);
  expect(bytesIn(ko(2666))).toBe(7998);
  expect(bytesIn(ko(2667))).toBe(8001);

  const key = recordKey(PUPILS.vega.key, "2027-01-14");
  const okPrep = await b.press({
    do: "keep_counselling",
    tap: "atk-c6-ko-ok-001",
    student: PUPILS.vega.key,
    day: "2027-01-14",
    step: "prepare",
    purpose: ko(200),
    text: `${ko(2666)}ab`,
    left: [],
    closes: [],
  }, [`counseling:${key}`]);
  expect(okPrep).toMatchObject({ is: "kept" });

  const overLeftRes = await b.ask("/api/press", {
    do: "keep_counselling",
    tap: "atk-c6-ko-over-1",
    at: b.utc,
    device: "pc",
    saw: { [`counseling:${key}`]: b.revision(`counseling:${key}`) },
    student: PUPILS.vega.key,
    day: "2027-01-14",
    step: "result",
    text: "ok",
    left: [ko(201)],
    closes: [],
  });
  expect(overLeftRes.status).toBeGreaterThanOrEqual(400);

  const overTalkRes = await b.ask("/api/press", {
    do: "keep_counselling",
    tap: "atk-c6-ko-over-2",
    at: b.utc,
    device: "pc",
    saw: { [`counseling:${key}`]: b.revision(`counseling:${key}`) },
    student: PUPILS.vega.key,
    day: "2027-01-14",
    step: "result",
    text: ko(2667),
    left: [],
    closes: [],
  });
  expect(overTalkRes.status).toBeGreaterThanOrEqual(400);
});

test("R66 R23 concurrent edit from phone while PC holds stale revision returns changed_since question instead of overwriting", async () => {
  const b = await openHouse();
  const key = recordKey(PUPILS.altair.key, "2027-01-12");
  const pcRev = b.revision(`counseling:${key}`);
  expect(pcRev).not.toBe("");

  const phoneKeep = await b.press({
    do: "keep_counselling",
    tap: "atk-c7-phone-001",
    device: "phone",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "result",
    text: "Phone summary: parent asked for lighter homework",
    left: [],
    closes: [],
  }, [`counseling:${key}`]);
  expect(phoneKeep).toMatchObject({ is: "kept" });

  const pcTry = await b.press({
    do: "keep_counselling",
    tap: "atk-c7-pc-stale1",
    device: "pc",
    saw: { [`counseling:${key}`]: pcRev },
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "result",
    text: "PC stale summary that would wipe phone note",
    left: [],
    closes: [],
  });
  expect(pcTry).toMatchObject({ is: "question", code: "changed_since" });
  expect(b.store.m.get("counseling", key)?.props["result"]).toBe("Phone summary: parent asked for lighter homework");
});

test("R66 R68 teacher corrects typo in kept counselling result via Desk model: must not duplicate leftover cards or resurrect already-said cards", async () => {
  const b = await openHouse();
  const desk = new Desk(transportOf(b), madeUpDevice(), () => {}, () => b.now);
  desks.push(desk);
  await desk.open();

  const job = (await desk.openJob("counselling", PUPILS.altair.key, { student: PUPILS.altair.key, day: "2027-01-12" }))!;
  // Mark card 0 ("Pace" / first card) as SAID during the call; leave the remaining cards unsaid.
  const m1 = talkModel(job);
  expect(m1.cards.length).toBeGreaterThanOrEqual(2);
  const saidCardText = m1.cards[0]!.text;
  m1.toggleCard(0);
  m1.setResult("Initial result with a typo");
  await b.until("edits settled", () => talkModel(job).keys.result.off === "");
  talkModel(job).keys.result.go();
  await b.until("first result kept", () => b.store.m.get("counseling", recordKey(PUPILS.altair.key, "2027-01-12"))?.props["status"] === "held");
  await b.until("job refreshed to held", () => talkModel(job).status === "held");

  const remindersAfterFirst = b.store.m.keys("reminder")
    .map((k) => b.store.m.get("reminder", k)!)
    .filter((r) => (r.props["student"] as { native_key?: string } | undefined)?.native_key === PUPILS.altair.key && r.props["due"] === undefined);
  expect(remindersAfterFirst.some((r) => r.props["text"] === saidCardText)).toBe(false);
  const countAfterFirst = remindersAfterFirst.length;
  expect(countAfterFirst).toBeGreaterThanOrEqual(1);

  // Teacher spots a typo in the result summary, edits it, and presses "Keep the result" again.
  talkModel(job).setResult("Corrected result without typo");
  await b.until("second save ready", () => talkModel(job).keys.result.off === "");
  talkModel(job).keys.result.go();
  await b.until("corrected result kept", () => b.store.m.get("counseling", recordKey(PUPILS.altair.key, "2027-01-12"))?.props["result"] === "Corrected result without typo");

  const remindersAfterEdit = b.store.m.keys("reminder")
    .map((k) => b.store.m.get("reminder", k)!)
    .filter((r) => (r.props["student"] as { native_key?: string } | undefined)?.native_key === PUPILS.altair.key && r.props["due"] === undefined);
  // Must NOT duplicate leftover cards and must NOT resurrect the already-said card!
  expect(remindersAfterEdit).toHaveLength(countAfterFirst);
  expect(remindersAfterEdit.some((r) => r.props["text"] === saidCardText)).toBe(false);
});

test("R66 R7 midnight in Seoul (15:30 UTC) stamps entered_on and undated test read_on with Seoul next day, not UTC yesterday", async () => {
  const b = await openHouse();
  b.now = Date.parse("2027-01-11T15:30:00Z");

  b.store.write({
    request_id: "atk-c9-undated",
    actions: [{
      request_id: "1",
      action_type: "read_sitting",
      parameters: {
        this: ref("sitting", "lms:991000000099"),
        student: ref("student", PUPILS.altair.key),
        label: "Midnight undated section",
        kind: "section",
        section: ref("book_unit", "ZZ01|21|1"),
        date_state: "unknown",
        read_at: "2027-01-11T15:30:00Z",
        try_state: "first",
        items_total: 10,
        items_wrong: 2,
        grading: "graded",
      },
    }],
  }, "2027-01-11T15:30:00Z");

  const key = recordKey(PUPILS.altair.key, "2027-01-12");
  expect(await b.press({
    do: "keep_counselling",
    tap: "atk-c9-res-00001",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "result",
    text: "Late night talk result",
    left: [],
    closes: [],
  }, [`counseling:${key}`])).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "keep_counselling",
    tap: "atk-c9-entered-1",
    student: PUPILS.altair.key,
    day: "2027-01-12",
    step: "entered",
    text: "",
    left: [],
    closes: [],
  }, [`counseling:${key}`])).toMatchObject({ is: "kept" });

  expect(b.store.m.get("counseling", key)?.props["entered_on"]).toBe("2027-01-12");

  const facts = b.store.m.fn("sql_talk_facts", { student: PUPILS.altair.key, since: "2027-01-12" }) as { key: string; day: string; read_on?: string; text: string }[];
  const midnightFact = facts.find((f) => f.key === "lms:991000000099");
  expect(midnightFact).toBeDefined();
  expect(midnightFact?.day).toBe("");
  expect(midnightFact?.read_on).toBe("2027-01-12");
});

test("R84 R62 parent_notice stays open if left out of record, closes only when told, and default promiseDue begins at pupil's next lesson day", async () => {
  const b = await openHouse();
  expect(await b.press({
    do: "remind",
    tap: "atk-c10-pnotice1",
    student: PUPILS.vega.key,
    text: "Bring compass next lesson",
    kind: "parent_notice",
    due: TODAY,
  })).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "remind",
    tap: "atk-c10-follow-1",
    student: PUPILS.vega.key,
    text: "Check Vega posture",
    kind: "follow_up",
    due: TODAY,
  })).toMatchObject({ is: "kept" });

  const noticeKey = reminderKey("atk-c10-pnotice1");
  const followKey = reminderKey("atk-c10-follow-1");

  expect(await b.press({
    do: "write_record",
    tap: "atk-c10-wrec-001",
    student: PUPILS.vega.key,
    day: TODAY,
    text: { progress: "- Prime factors", homework: "- Step 2", lesson_memo: "- Good focus", attendance: "Y" },
  }, [`lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`])).toMatchObject({ is: "kept" });

  // As the page does it: what the draft filled in is kept before the approval (contract/tests/fill.ts).
  const draft1 = await b.record({ student: PUPILS.vega.key, day: TODAY }, "atk-c10-rec-001");
  const save1 = await b.send(draft1, "atk-c10-save-001", { decided: SAID });
  expect(save1).toMatchObject({ is: "kept" });
  await b.live(10, () => b.effect("atk-c10-save-001").state === "confirmed");
  expect(b.effect("atk-c10-save-001").state).toBe("confirmed");

  expect(b.store.m.get("reminder", noticeKey)?.props["status"]).toBe("open");
  expect(b.store.m.get("reminder", followKey)?.props["status"]).toBe("open");

  const badTell = b.store.write({
    request_id: "atk-c10-bad-tell",
    actions: [{
      request_id: "1",
      action_type: "tell_notice",
      parameters: {
        this: ref("reminder", noticeKey),
        effect: ref("effect", `e-atk-c10-save-001`),
        updated_at: b.utc,
      },
    }],
  }, b.utc);
  expect(badTell.ok).toBe(false);
  if (!badTell.ok) expect(badTell.failed).toContain("notice_not_told");

  expect(await b.press({
    do: "reminded",
    tap: "atk-c10-done-flw",
    reminder: followKey,
  }, [`reminder:${followKey}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("reminder", followKey)?.props["status"]).not.toBe("open");
  expect(b.store.m.get("reminder", noticeKey)?.props["status"]).toBe("open");

  // R84: default promiseDue for Altair (Mon/Wed class; Wed 2027-01-13 is closed; talk on Tue 2027-01-12) must be next lesson 2027-01-18, NOT hardcoded +7 (Tue 2027-01-19).
  const desk = new Desk(transportOf(b), madeUpDevice({ without: ["copy"] }), () => {}, () => b.now);
  desks.push(desk);
  await desk.open();
  const job = (await desk.openJob("counselling", PUPILS.altair.key, { student: PUPILS.altair.key, day: "2027-01-12" }))!;
  expect(talkModel(job).promiseDue).toBe("2027-01-18");
});
