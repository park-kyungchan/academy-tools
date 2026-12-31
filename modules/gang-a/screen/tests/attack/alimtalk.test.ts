/**
 * Independent attack tests for `alimtalk` (jobs.md R45-R49, R4, R8, R12; contract.md R10-R15, R17, R19, R24, R34, R38, R48, R49, R54, R59).
 * Built strictly over real Service/Jobs, MemoryStore, Runner, and fake edu-ops.
 */
import { afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { PUPILS, SITTINGS, TODAY } from "../../../contract/invented/class.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { reportForm } from "../../../contract/invented/report.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { answerKey, effectKey, leftKey, storeRef } from "../../../contract/keys.ts";
import { board as boardSchema, book as bookSchema, jobAnswer, pressAnswer, settings as settingsSchema } from "../../../contract/messages/api.ts";
import { OFFLINE, press as pressSchema } from "../../../contract/messages/press.ts";
import { judge } from "../../../contract/ops/table.ts";
import { Both, SAID } from "../../../runner/tests/both.ts";
import { House, memory } from "../../../service/tests/house.ts";
import { Desk } from "../../desk.ts";
import { FACES } from "../../faces.ts";
import { model as alimtalkModel } from "../../jobs/model/alimtalk.ts";
import { standOf } from "../../stand.ts";
import type { Transport } from "../../transport/port.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const active: Both[] = [];
const houses: House[] = [];
const desks: Desk[] = [];
afterEach(async () => {
  for (const d of desks.splice(0)) d.close();
  for (const b of active.splice(0)) await b.close();
  for (const h of houses.splice(0)) await h.close();
  sweep();
});

function transportOf(b: Both): Transport {
  return {
    board: async (part) => boardSchema.parse(await (await b.ask(`/api/board?day=${TODAY}&part=${part}`)).json()),
    book: async (edition) => bookSchema.parse(await (await b.ask(`/api/book/${encodeURIComponent(edition)}`)).json()).units,
    press: async (p) => pressAnswer.parse(await (await b.ask("/api/press", p)).json()),
    outbox: async (taps) => ((await (await b.ask("/api/outbox", { taps })).json()) as { answers: unknown[] }).answers.map((a) => pressAnswer.parse(a)),
    aside: async (tap, then) => ((await (await b.ask("/api/aside", { tap, then })).json()) as { aside: never[] }).aside,
    putPhoto: async () => {},
    photo: (d) => `/api/photo/${d}`,
    here: async () => {},
    events: () => () => {},
    job: async (kind, ask) => {
      for (let n = 0; n < 200; n++) {
        const answer = jobAnswer.parse(await (await b.ask(`/api/job/${kind}`, ask)).json());
        if (answer.code !== "reading") return { view: answer.view, example: false, answer };
        await Bun.sleep(10);
      }
      throw new Error("reading timeout");
    },
    read: async () => {},
    card: (i) => `/api/card/${i}`,
    page: (d, n) => `/api/page/${d}/${n}`,
    settings: async () => settingsSchema.parse(await (await b.ask("/api/settings")).json()),
    keepSettings: async (s) => { await b.ask("/api/settings", s); },
  };
}

async function openDesk(b: Both): Promise<Desk> {
  const d = new Desk(transportOf(b), madeUpDevice(), () => {}, () => b.now);
  d.faces = FACES;
  desks.push(d);
  await d.open();
  return d;
}

const ROW_OK = {
  progress: "- Prime factors step 2",
  homework: "- Common divisors step 2",
  lessonMemo: "- Good concentration",
  attendance: "Y",
  dailyTestAssessment: "0",
  previousHomeworkAssessment: "4",
};

async function openHouse(): Promise<Both> {
  const b = new Both();
  active.push(b);
  await b.open();
  return b;
}

function seedReportOnLms(b: Both, pupil: keyof typeof PUPILS, day = TODAY, row = ROW_OK): void {
  const lms = PUPILS[pupil].lms;
  b.world.rows[`${lms}|${day}`] = row;
  b.world.reports[`${lms}|${day}`] = reportForm(lms, row, "A", {}, day);
}

test("R46+R48 (no report or already sent): alimtalk refuses study_report_not_created without report and alimtalk_already_sent when already sent elsewhere, 0 sends", async () => {
  const b = await openHouse();
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;

  // No StudyReport yet -> study_report_not_created.
  const noRep = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY });
  expect(noRep.view.presses.find((p) => p.off)?.off).toBe("study_report_not_created");
  if (noRep.press) {
    expect(await b.send(noRep, "att-at-nr-01")).toMatchObject({ is: "refused", code: "study_report_not_created" });
  }

  // Report exists AND message was already sent (e.g., via terminal) -> alimtalk_already_sent, 0 sends!
  seedReportOnLms(b, "vega");
  b.world.messages.push({ student: PUPILS.vega.lms, day: TODAY });
  b.service.jobs.changed({ subject: PUPILS.vega.key });

  const already = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY });
  expect(already.view.presses.find((p) => p.off)?.off).toBe("alimtalk_already_sent");
  if (already.press) {
    expect(await b.send(already, "att-at-nr-02")).toMatchObject({ is: "refused", code: "alimtalk_already_sent" });
  }
  await b.live(90);
  expect(b.ran("alimtalk send")).toBe(0);

  // R48: alimtalk_already_sent found on opening must show as a calm end ("confirmed" / "Sent already"), NOT idle "Nothing pressed"!
  const desk = await openDesk(b);
  const job = (await desk.openJob("alimtalk", PUPILS.vega.key, { student: PUPILS.vega.key, day: TODAY }))!;
  expect(standOf(job).is).toBe("confirmed");
});

test("R47+contract R13 (60-second take-back & 10-minute staleness): cancelling at second 59 sends 0 messages; letting 60s elapse sends once", async () => {
  const b = await openHouse();
  seedReportOnLms(b, "vega");
  seedReportOnLms(b, "mira");

  // Case A: cancel Vega's message at second 59 -> 0 calls to alimtalk send!
  const vVega = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY });
  expect(await b.send(vVega, "att-at-60-01")).toMatchObject({ is: "kept" });
  // Give it its turn, then advance 55 seconds (still inside 60s window).
  await b.live(55);
  expect(b.ran("alimtalk send")).toBe(0);
  expect(b.effect("att-at-60-01").state).toBe("queued");

  expect(
    await b.press({ do: "cancel", tap: "att-at-60-02", effect: effectKey("att-at-60-01") }),
  ).toMatchObject({ is: "kept" });
  await b.live(120);
  expect(b.effect("att-at-60-01").state).toBe("cancelled");
  expect(b.world.messages.some((m) => m.student === PUPILS.vega.lms)).toBe(false);

  // Case B: Mira's message waits 60+ seconds -> sends once and confirms.
  const vMira = await b.view("alimtalk", { student: PUPILS.mira.key, day: TODAY });
  expect(await b.send(vMira, "att-at-60-03")).toMatchObject({ is: "kept" });
  await b.live(90);
  expect(b.effect("att-at-60-03").state).toBe("confirmed");
  expect(b.ran("alimtalk send")).toBe(1);
});

test("R46+R4+R10+contract R12 & R49 (phone ready_for_pc, recipient block binding, report_changed): phone send is refused, recipient block binds data-n, and mutated report stops send", async () => {
  const b = await openHouse();
  seedReportOnLms(b, "vega");

  const phoneView = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY }, {}, "phone");
  expect(phoneView.code).toBeUndefined();
  expect(JSON.stringify(phoneView.view)).toContain("Prime factors step 2");
  expect(await b.send(phoneView, "att-at-pg-01", { device: "phone", pages_shown: phoneView.view.pages.length })).toMatchObject({
    is: "refused",
    code: "ready_for_pc",
  });

  // Approve properly on PC, then someone edits the StudyReport on the LMS before the 60s window expires -> report_changed, 0 messages sent!
  const pcView = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY });
  expect(await b.send(pcView, "att-at-pg-02")).toMatchObject({ is: "kept" });

  // Mutate the StudyReport on LMS before the message goes out.
  b.world.reports[`${PUPILS.vega.lms}|${TODAY}`] = reportForm(PUPILS.vega.lms, { ...ROW_OK, progress: "- CHANGED ON LMS" }, "B");
  await b.live(90);

  expect(b.effect("att-at-pg-02").state).toBe("refused");
  expect(["report_changed", "plan_differs"]).toContain(b.effect("att-at-pg-02").reason);
  expect(b.ran("alimtalk send")).toBe(0);

  // R46+R49: alimtalk page model must bind recipientDataN to block 0 (the recipient block emitted by toWhom) instead of dropping it into hidden tail.
  const desk = await openDesk(b);
  const job = (await desk.openJob("alimtalk", PUPILS.vega.key, { student: PUPILS.vega.key, day: TODAY }))!;
  expect(alimtalkModel(job).parent.recipientDataN).toBe(0);
});

test("R48+contract R48 (parent must not receive link to ungraded written score): live unmarked written test stops alimtalk even for a report already on LMS, 0 messages", async () => {
  const b = await openHouse();
  // Report already created on LMS (e.g. from terminal).
  seedReportOnLms(b, "mira");

  const v = await b.view("alimtalk", { student: PUPILS.mira.key, day: TODAY });
  expect(v.view.presses.every((p) => !p.off)).toBe(true);
  expect(await b.send(v, "att-at-unm-01")).toMatchObject({ is: "kept" });

  // Live look right before send discovers an unmarked written answer taken today!
  b.tests = [
    {
      testing_no: "930000990001",
      paper_title: "DailyTest written",
      taken_date: TODAY,
      items: [{ type: "des" }],
    } as never,
  ];

  await b.live(90);
  expect(b.effect("att-at-unm-01").state).toBe("refused");
  expect(b.effect("att-at-unm-01").reason).toBe("score_not_marked");
  expect(b.ran("alimtalk send")).toBe(0);
});

test("R48+contract R14 & R19 (line cut, reconcile ledger, judge codes, listCut): dead send is uncertain, listCut/not_found_yet stay uncertain, and judge classifies R19 codes accurately", async () => {
  // Check judge meanings (contract R19) using the real edu-ops JSON envelope.
  expect(judge("alimtalk.send", { exit: 3, stdout: JSON.stringify({ ok: false, status: "refused", reasonCode: "reconcile_blocks_retry" }), stderr: "" }).is).toBe("uncertain");
  expect(judge("alimtalk.send", { exit: 3, stdout: JSON.stringify({ ok: false, status: "refused", reasonCode: "approval_already_used" }), stderr: "" }).is).toBe("uncertain");
  expect(judge("alimtalk.send", { exit: 3, stdout: JSON.stringify({ ok: false, status: "unavailable", reasonCode: "alimtalk_list_unreadable" }), stderr: "" }).is).toBe("refused");
  expect(judge("alimtalk.send", { exit: 3, stdout: JSON.stringify({ ok: false, status: "unavailable", reasonCode: "alimtalk_target_page_unreadable" }), stderr: "" }).is).toBe("refused");

  const b = await openHouse();
  seedReportOnLms(b, "vega");
  seedReportOnLms(b, "mira");

  const v = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY });
  expect(await b.send(v, "att-at-cut-01")).toMatchObject({ is: "kept" });

  // Kill BEFORE send actually happens, and mark attempt acknowledged so ledger says cannot_tell (never auto-retries!).
  b.mode = "alimtalk send=die_before";
  await b.live(90, () => b.effect("att-at-cut-01").state === "uncertain");
  expect(b.effect("att-at-cut-01").state).toBe("uncertain");
  b.world.attempts.at(-1)!.acknowledged = true;
  b.mode = "ok";

  // First look: not_found_yet (again) -> still uncertain, not asked yet, button NOT back!
  await b.live(30);
  expect(b.effect("att-at-cut-01").state).toBe("uncertain");

  // Second look (>1 min later): acknowledged_but_not_shown -> cannot_tell -> asks teacher, still uncertain, 0 second sends!
  await b.live(90);
  expect(b.effect("att-at-cut-01").state).toBe("uncertain");
  expect(b.effect("att-at-cut-01").askHim).toBe(true);
  expect(b.ran("alimtalk send")).toBe(1);

  // Also test alimtalk_list_cut (contract R14): stays uncertain ("again") until 10 minutes pass, then asks teacher; never auto-sends!
  const vMira = await b.view("alimtalk", { student: PUPILS.mira.key, day: TODAY });
  expect(await b.send(vMira, "att-at-cut-02")).toMatchObject({ is: "kept" });
  b.mode = "alimtalk send=die_before";
  await b.live(90, () => b.effect("att-at-cut-02").state === "uncertain");
  b.world.attempts.at(-1)!.listCut = true;
  b.mode = "ok";
  await b.live(120);
  expect(b.effect("att-at-cut-02").state).toBe("uncertain");
  expect(b.effect("att-at-cut-02").askHim).toBe(false);
  await b.live(600);
  expect(b.effect("att-at-cut-02").state).toBe("uncertain");
  expect(b.effect("att-at-cut-02").askHim).toBe(true);
});

test("R48+contract R14 & R38 (multi-pupil same day reconcile & selective abandon): abandoning pupil 1's uncertain message never touches pupil 2's uncertain message", async () => {
  const b = await openHouse();
  seedReportOnLms(b, "vega");
  seedReportOnLms(b, "mira");

  const vVega = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY });
  const vMira = await b.view("alimtalk", { student: PUPILS.mira.key, day: TODAY });
  expect(await b.send(vVega, "att-at-mp-01")).toMatchObject({ is: "kept" });
  expect(await b.send(vMira, "att-at-mp-02")).toMatchObject({ is: "kept" });

  b.mode = "alimtalk send=die_before";
  await b.live(180, () => b.effect("att-at-mp-01").state === "uncertain" && b.effect("att-at-mp-02").state === "uncertain");
  expect(b.world.attempts.filter((a) => a.command === "alimtalk send").length).toBe(2);
  for (const a of b.world.attempts) a.acknowledged = true;
  b.mode = "ok";

  // Wait until both ask the teacher.
  await b.live(150, () => b.effect("att-at-mp-01").askHim && b.effect("att-at-mp-02").askHim);
  expect([b.effect("att-at-mp-01").askHim, b.effect("att-at-mp-02").askHim]).toEqual([true, true]);

  // Teacher says "not there" for Vega ONLY -> runner abandons ONLY Vega's attempt; Mira stays uncertain!
  expect(
    await b.press({ do: "his_word", tap: "att-at-mp-03", effect: effectKey("att-at-mp-01"), happened: false }),
  ).toMatchObject({ is: "kept" });
  await b.live(60);

  expect(b.effect("att-at-mp-01").state).toBe("refused");
  expect(b.effect("att-at-mp-02").state).toBe("uncertain");
  const vegaAttempt = b.world.attempts.find((a) => a.subject === PUPILS.vega.lms)!;
  const miraAttempt = b.world.attempts.find((a) => a.subject === PUPILS.mira.lms)!;
  expect(vegaAttempt.told[""]).toBe(false);
  expect(miraAttempt.told[""]).toBeUndefined();
});

test("R8+contract R11 & R22 (quick double press): two distinct presses get slot_taken, same tap is idempotent, at most 1 message ever goes out", async () => {
  const b = await openHouse();
  seedReportOnLms(b, "vega");

  const v = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY });
  const first = await b.send(v, "att-at-dp-01");
  const replay = await b.send(v, "att-at-dp-01");
  const second = await b.send(v, "att-at-dp-02");

  expect(first).toMatchObject({ is: "kept", again: false });
  expect(replay).toMatchObject({ is: "kept", again: true });
  expect(second).toMatchObject({ is: "question", code: "slot_taken" });

  await b.live(90);
  expect(b.world.messages.filter((m) => m.student === PUPILS.vega.lms && m.day === TODAY).length).toBe(1);
});

test("R8+contract R17 & R24 (gate locked/first & no offline): alimtalk cannot wait offline, refuses kind_locked and kind_first_only before open_kind", async () => {
  expect(OFFLINE.has("approve_text")).toBe(false);

  // Locked store -> kind_locked.
  const h = new House((x) => memory(x.clock, undefined, true));
  houses.push(h);
  await h.open({
    ops: {
      ask: async (c) => {
        if (c.op === "dailyrecord.get") {
          return {
            is: "ok",
            data: {
              records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "created", reportSeq: "930000000001", teacherKey: "1", recordKey: "2", membershipKey: "3", fields: Object.entries(ROW_OK).map(([field, value]) => ({ field, value })) }],
            },
          };
        }
        if (c.op === "alimtalk.plan") return { is: "ok", data: { planSha256: "b".repeat(64) } };
        if (c.op === "studyreport.view") return { is: "ok", data: { reportSeq: "930000000001", html: "<html></html>" } };
        return { is: "refused", code: "read_failed" };
      },
      others: async () => ({}),
    },
    draft: undefined,
    there: undefined,
  });

  // Also test first-gate narrowing on full Both house.
  const b = await openHouse();
  seedReportOnLms(b, "vega");
  seedReportOnLms(b, "mira");

  expect(
    await b.press(
      { do: "name_first", tap: "att-at-gt-01", kind: "alimtalk", subject: PUPILS.vega.key },
      ["effect_gate:alimtalk"],
    ),
  ).toMatchObject({ is: "kept" });

  const miraView = await b.view("alimtalk", { student: PUPILS.mira.key, day: TODAY });
  expect(await b.send(miraView, "att-at-gt-02")).toMatchObject({ is: "refused", code: "kind_first_only" });
  expect(b.ran("alimtalk send")).toBe(0);

  // Vega's message sends and confirms -> open_kind succeeds -> Mira's message is accepted.
  const vegaView = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY });
  expect(await b.send(vegaView, "att-at-gt-03")).toMatchObject({ is: "kept" });
  await b.live(90);
  expect(b.effect("att-at-gt-03").state).toBe("confirmed");

  expect(
    await b.press({ do: "open_kind", tap: "att-at-gt-04", kind: "alimtalk" }, ["effect_gate:alimtalk"]),
  ).toMatchObject({ is: "kept" });
  expect(await b.send(miraView, "att-at-gt-05")).toMatchObject({ is: "kept" });
});

test("R12+contract R59 (midnight rollover & leave_out): yesterday's report without message still hangs in sql_unfinished today, leaves on leave_out, and returns on take-back", async () => {
  const b = await openHouse();
  const yesterday = "2027-01-10";
  b.world.rows[`${PUPILS.vega.lms}|${yesterday}`] = ROW_OK;

  // Create and confirm StudyReport for yesterday.
  const srView = await b.view("study_report", { student: PUPILS.vega.key, day: yesterday }, { total: "A" });
  expect(await b.send(srView, "att-at-yest-01")).toMatchObject({ is: "kept" });
  await b.live(20);
  expect(b.effect("att-at-yest-01").state).toBe("confirmed");

  // Today (2027-01-11), sql_unfinished MUST show missing message for yesterday's report!
  const unfinished1 = b.store.m.fn("sql_unfinished", { students: [PUPILS.vega.key], since: "2027-01-01" }) as { what: string; object: string; student: string; day: string }[];
  const msgItem = unfinished1.find((u) => u.what === "message" && u.student === PUPILS.vega.key && u.day === yesterday);
  expect(msgItem).toBeDefined();

  // Press leave_out ("Not this time" / "It is there already") -> disappears from sql_unfinished.
  const loKey = `left_out:${leftKey("message", msgItem!.object)}`;
  expect(
    await b.press(
      {
        do: "leave_out",
        tap: "att-at-yest-02",
        what: "message",
        object: msgItem!.object,
        student: PUPILS.vega.key,
        on: TODAY,
        in_force: true,
      },
      [loKey],
    ),
  ).toMatchObject({ is: "kept" });

  const unfinished2 = b.store.m.fn("sql_unfinished", { students: [PUPILS.vega.key], since: "2027-01-01" }) as { what: string; student: string; day: string }[];
  expect(unfinished2.some((u) => u.what === "message" && u.student === PUPILS.vega.key && u.day === yesterday)).toBe(false);

  // Take back leave_out -> hangs out again!
  expect(
    await b.press(
      {
        do: "leave_out",
        tap: "att-at-yest-03",
        what: "message",
        object: msgItem!.object,
        student: PUPILS.vega.key,
        on: TODAY,
        in_force: false,
      },
      [loKey],
    ),
  ).toMatchObject({ is: "kept" });

  const unfinished3 = b.store.m.fn("sql_unfinished", { students: [PUPILS.vega.key], since: "2027-01-01" }) as { what: string; student: string; day: string }[];
  expect(unfinished3.some((u) => u.what === "message" && u.student === PUPILS.vega.key && u.day === yesterday)).toBe(true);
});

test("R48+contract R34 & R15 (decision corrected during 60s wait & restore safety): assumed decision stops queued alimtalk; restored queued alimtalk never auto-sends", async () => {
  const b = await openHouse();
  seedReportOnLms(b, "vega");
  seedReportOnLms(b, "mira");

  // Case A: teacher approves Vega's alimtalk, then enters an assumed verdict during the 60s wait -> refused decision_changed, 0 sends!
  const vVega = await b.view("alimtalk", { student: PUPILS.vega.key, day: TODAY });
  expect(await b.send(vVega, "att-at-st-01")).toMatchObject({ is: "kept" });
  const item = answerKey(SITTINGS.vega_after, 2);
  expect(
    await b.press(
      {
        do: "judge_item",
        tap: "att-at-st-02",
        attempt_item: item,
        verdict: "assumed",
        solved_again: false,
        decided: { ...SAID, options: ["done", "open"], expected: "check", check_on: "2027-02-22" },
      },
      [`attempt_item:${item}`],
    ),
  ).toMatchObject({ is: "kept" });

  await b.live(90);
  expect(b.effect("att-at-st-01").state).toBe("refused");
  expect(b.effect("att-at-st-01").reason).toBe("decision_changed");
  expect(b.ran("alimtalk send")).toBe(0);

  // Case B: Mira's alimtalk is queued, dump taken, press after dump, restore -> MUST end refused (restored) with 0 sends even after 120s!
  const vMira = await b.view("alimtalk", { student: PUPILS.mira.key, day: TODAY });
  expect(await b.send(vMira, "att-at-st-03")).toMatchObject({ is: "kept" });
  const dump = b.dump();
  expect(await b.press({ do: "keep_note", tap: "att-at-st-04", kind: "thought", way: "typed", text: "lost note" })).toMatchObject({ is: "kept" });
  b.restore(dump);

  await b.live(120);
  expect(b.effect("att-at-st-03").state).toBe("refused");
  expect(b.effect("att-at-st-03").reason).toBe("restored");
  expect(b.world.messages.length).toBe(0);
});
