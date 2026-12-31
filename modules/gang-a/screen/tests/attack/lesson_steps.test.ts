/**
 * Independent attack tests for `lesson_steps` (jobs.md R77-R80, R88, R92; contract.md R7, R23, R42, R56, R65, R67).
 * Built strictly over real Service/Jobs, MemoryStore, Runner, fake edu-ops, and Desk.
 */
import { afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { BOOKS, PUPILS, STUCK, TODAY } from "../../../contract/invented/class.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import {
  answerKey,
  enrollmentKey,
  leftKey,
  paperKey,
  recordKey,
  stepKey,
  stuckKey,
  studentBookKey,
} from "../../../contract/keys.ts";
import { board as boardSchema, book as bookSchema, jobAnswer, pressAnswer, settings as settingsSchema } from "../../../contract/messages/api.ts";
import { OFFLINE, press as pressSchema, type Press } from "../../../contract/messages/press.ts";
import { Both } from "../../../runner/tests/both.ts";
import { Desk } from "../../desk.ts";
import { FACES } from "../../faces.ts";
import { waitingFor } from "../../frame.ts";
import { standOf } from "../../stand.ts";
import type { Transport } from "../../transport/port.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const active: Both[] = [];
const desks: Desk[] = [];
afterEach(async () => {
  for (const d of desks.splice(0)) d.close();
  for (const b of active.splice(0)) await b.close();
  sweep();
});

async function openHouse(): Promise<Both> {
  const b = new Both();
  active.push(b);
  await b.open();
  return b;
}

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
      const answer = jobAnswer.parse(await (await b.ask(`/api/job/${kind}`, ask)).json());
      return { view: answer.view, example: false, answer };
    },
    read: async () => {},
    card: (i) => `/api/card/${i}`,
    page: (d, n) => `/api/page/${d}/${n}`,
    settings: async () => settingsSchema.parse(await (await b.ask("/api/settings")).json()),
    keepSettings: async (s) => { await b.ask("/api/settings", s); },
  };
}

async function openDesk(b: Both, size: "pc" | "phone" = "pc"): Promise<Desk> {
  const d = new Desk(transportOf(b), madeUpDevice(), () => {}, () => b.now);
  d.faces = FACES;
  d.kind = size;
  desks.push(d);
  await d.open();
  return d;
}

test("R79+contract R65 (duplicate DailyTest): quick double press or second registration for same unit+level is refused with test_open_already so pupil is not given the same test twice", async () => {
  const b = await openHouse();
  const first = await b.press({
    do: "take_test",
    tap: "att-ls-dup-01",
    student: PUPILS.vega.key,
    unit: "ZZ01|12",
    level: "basic",
    number: "940000100001",
    title: "Common divisors DailyTest basic",
    on: TODAY,
  });
  expect(first).toMatchObject({ is: "kept" });

  // Same tap replayed (network retry): idempotent, no second paper created.
  const replay = await b.press({
    do: "take_test",
    tap: "att-ls-dup-01",
    student: PUPILS.vega.key,
    unit: "ZZ01|12",
    level: "basic",
    number: "940000100001",
    title: "Common divisors DailyTest basic",
    on: TODAY,
  });
  expect(replay).toMatchObject({ is: "kept", again: true });

  // Second distinct press for same pupil, unit, and level while first is still open: MUST be refused test_open_already.
  const second = await b.press({
    do: "take_test",
    tap: "att-ls-dup-02",
    student: PUPILS.vega.key,
    unit: "ZZ01|12",
    level: "basic",
    number: "940000100001",
    title: "Common divisors DailyTest basic",
    on: TODAY,
  });
  expect(second).toMatchObject({ is: "refused", code: "test_open_already" });

  // Another pupil on the same unit+level MUST NOT be blocked by Vega's open DailyTest.
  const otherPupil = await b.press({
    do: "take_test",
    tap: "att-ls-dup-03",
    student: PUPILS.mira.key,
    unit: "ZZ01|12",
    level: "basic",
    number: "940000100001",
    title: "Common divisors DailyTest basic",
    on: TODAY,
  });
  // Registering advanced on the same unit with the EXACT SAME LMS paper number while basic is open MUST be refused so both levels never print the same paper twice.
  const sameNumAdv = await b.press({
    do: "take_test",
    tap: "att-ls-dup-04",
    student: PUPILS.vega.key,
    unit: "ZZ01|12",
    level: "advanced",
    number: "940000100001",
    title: "Common divisors DailyTest advanced",
    on: TODAY,
  });
  expect(sameNumAdv).toMatchObject({ is: "refused" });
});

test("R79+R87 (exception bypass): pupil with daily_test_advanced exception does not get offered advanced DailyTest and exception does not bleed onto another pupil", async () => {
  const b = await openHouse();
  const exc = await b.press({
    do: "set_exception",
    tap: "att-ls-exc-01",
    student: PUPILS.vega.key,
    about: "daily_test_advanced",
    text: "Skip advanced DailyTest for Orrery 1-1",
    until_book: studentBookKey(PUPILS.vega.key, "ZZ01"),
  });
  expect(exc).toMatchObject({ is: "kept" });

  const vegaView = await b.view("lesson_steps", { student: PUPILS.vega.key, day: TODAY });
  const miraView = await b.view("lesson_steps", { student: PUPILS.mira.key, day: TODAY });

  // Vega's view must set skip_advanced=true; Mira must NOT inherit Vega's exception.
  expect((vegaView.content as { skip_advanced?: boolean }).skip_advanced).toBe(true);
  expect((miraView.content as { skip_advanced?: boolean }).skip_advanced).toBe(false);

  // Also verify via Desk face rendering that Vega's drawer omits Both/Advanced buttons while Mira's has them.
  const desk = await openDesk(b);
  const vegaJob = await desk.openJob("lesson_steps", PUPILS.vega.key, { student: PUPILS.vega.key, day: TODAY });
  const miraJob = await desk.openJob("lesson_steps", PUPILS.mira.key, { student: PUPILS.mira.key, day: TODAY });
  expect(JSON.stringify(vegaJob?.face.draw?.(vegaJob))).not.toContain("daily:ZZ01|12:both");
  expect(JSON.stringify(miraJob?.face.draw?.(miraJob))).toContain("daily:ZZ01|12:both");
});

test("R78+contract R42 (self-correction & undo): taking back keep_step restores prior state and refuses taking back another pupil/unit/step or twice", async () => {
  const b = await openHouse();
  // Step 1: mark preview not done, then done, then take back the "done" -> should restore "not done".
  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-tb-01",
      student: PUPILS.vega.key,
      unit: "ZZ01|12",
      step: "preview",
      done: false,
      on: TODAY,
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-tb-02",
      student: PUPILS.vega.key,
      unit: "ZZ01|12",
      step: "preview",
      done: true,
      on: TODAY,
    }),
  ).toMatchObject({ is: "kept" });

  const doneKey = stepKey("att-ls-tb-02");

  // Wrong pupil take-back -> refused other_pupil.
  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-tb-03",
      student: PUPILS.mira.key,
      unit: "ZZ01|12",
      step: "preview",
      done: false,
      on: TODAY,
      takes_back: doneKey,
    }),
  ).toMatchObject({ is: "refused", code: "other_pupil" });

  // Wrong unit take-back -> refused other_unit.
  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-tb-04",
      student: PUPILS.vega.key,
      unit: "ZZ01|11",
      step: "preview",
      done: false,
      on: TODAY,
      takes_back: doneKey,
    }),
  ).toMatchObject({ is: "refused", code: "other_unit" });

  // Wrong step take-back -> refused other_step.
  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-tb-05",
      student: PUPILS.vega.key,
      unit: "ZZ01|12",
      step: "blank_test",
      done: false,
      on: TODAY,
      takes_back: doneKey,
    }),
  ).toMatchObject({ is: "refused", code: "other_step" });

  // Valid take-back of the done entry.
  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-tb-06",
      student: PUPILS.vega.key,
      unit: "ZZ01|12",
      step: "preview",
      done: true,
      on: TODAY,
      takes_back: doneKey,
    }),
  ).toMatchObject({ is: "kept" });

  // Taking back the same entry a second time -> refused taken_back_already.
  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-tb-07",
      student: PUPILS.vega.key,
      unit: "ZZ01|12",
      step: "preview",
      done: true,
      on: TODAY,
      takes_back: doneKey,
    }),
  ).toMatchObject({ is: "refused", code: "taken_back_already" });

  // Taking back the take-back row itself -> refused is_a_take_back.
  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-tb-08",
      student: PUPILS.vega.key,
      unit: "ZZ01|12",
      step: "preview",
      done: true,
      on: TODAY,
      takes_back: stepKey("att-ls-tb-06"),
    }),
  ).toMatchObject({ is: "refused", code: "is_a_take_back" });

  // Underlying state in sql_steps must be restored to done=0 (from att-ls-tb-01), NOT stuck at done=1!
  const steps = b.store.m.fn("sql_steps", { student: PUPILS.vega.key, edition: "ZZ01" }) as { unit: string; step: string; done: number }[];
  const preview = steps.find((s) => s.unit === "ZZ01|12" && s.step === "preview");
  expect(preview?.done).toBe(0);

  // R16 + contract R42: lesson_steps face must expose takeBack (Ctrl+Z) so an accidental keep_step press can be undone back to open from the drawer.
  const face = FACES.find((f) => f.kind === "lesson_steps");
  expect(typeof face?.takeBack).toBe("function");
});

test("R78+contract R7 (midnight boundary): 'Not done' rests during today's lesson and reopens after Seoul midnight, while 'Done' stays done", async () => {
  const b = await openHouse();
  // 2027-01-11 23:59 KST = 2027-01-11T14:59:00Z
  b.now = Date.parse("2027-01-11T14:59:00Z");

  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-mid-01",
      student: PUPILS.vega.key,
      unit: "ZZ01|12",
      step: "preview",
      done: false,
      on: "2027-01-11",
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    await b.press({
      do: "keep_step",
      tap: "att-ls-mid-02",
      student: PUPILS.vega.key,
      unit: "ZZ01|12",
      step: "blank_test",
      done: true,
      on: "2027-01-11",
    }),
  ).toMatchObject({ is: "kept" });

  // On 2027-01-11 (23:59 KST): default board day is 2027-01-11; preview rests, blank_test is done -> 0 open steps on board!
  const boardToday = boardSchema.parse(await (await b.ask("/api/board?part=1")).json());
  expect(boardToday.day).toBe("2027-01-11");
  const bookToday = boardToday.rows.find((r) => r.part === "book" && r.student === PUPILS.vega.key && r.key === studentBookKey(PUPILS.vega.key, "ZZ01"));
  expect(bookToday?.n).toBe(0);

  // Cross Seoul midnight: 2027-01-12 00:01 KST = 2027-01-11T15:01:00Z
  b.now = Date.parse("2027-01-11T15:01:00Z");
  const defaultTomorrow = boardSchema.parse(await (await b.ask("/api/board?part=1")).json());
  expect(defaultTomorrow.day).toBe("2027-01-12");

  // In lesson_steps on 2027-01-12 AND on next Mon class board (2027-01-18): preview (done=false on 2027-01-11) MUST reopen while blank_test stays done!
  const viewTomorrow = await b.view("lesson_steps", { student: PUPILS.vega.key, day: "2027-01-12" });
  const unit12 = (viewTomorrow.content as { units: { key: string; preview: string; blank_test: string }[] }).units.find((u) => u.key === "ZZ01|12");
  expect(unit12?.preview).toBe("open");
  expect(unit12?.blank_test).toBe("done");

  const boardNextMon = boardSchema.parse(await (await b.ask("/api/board?day=2027-01-18&part=1")).json());
  const bookNextMon = boardNextMon.rows.find((r) => r.part === "book" && r.student === PUPILS.vega.key && r.key === studentBookKey(PUPILS.vega.key, "ZZ01"));
  expect(bookNextMon?.n).toBe(1);
});

test("R78+contract R23 (other device concurrency & missing close reason): stale saw on stuck_point returns question instead of overwriting, and close_stuck without reason is refused", async () => {
  const b = await openHouse();
  const stuckObj = `stuck_point:${STUCK}`;
  const revBefore = b.revision(stuckObj);
  expect(revBefore).not.toBe("");

  // Closing by teacher ("closed_by_him") without a reason must be refused so teacher doesn't silently drop a concept without recording why.
  const noReason = await b.press(
    {
      do: "close_stuck",
      tap: "att-ls-stk-01",
      stuck_point: STUCK,
      end: "closed_by_him",
      on: TODAY,
    },
    [stuckObj],
  );
  expect(noReason).toMatchObject({ is: "refused" });

  // Phone asks stuck again (updates level/ask_on).
  const phoneUpdate = await b.press(
    {
      do: "ask_stuck",
      tap: "att-ls-stk-02",
      device: "phone",
      stuck_point: STUCK,
      level: "partly",
      ask_on: "2027-01-18",
    },
    [stuckObj],
  );
  expect(phoneUpdate).toMatchObject({ is: "kept" });

  // PC still holds old revision and tries to close it -> MUST get question (changed_since), NOT overwrite phone's update!
  const staleClose = await b.press({
    do: "close_stuck",
    tap: "att-ls-stk-03",
    device: "pc",
    saw: { [stuckObj]: revBefore },
    stuck_point: STUCK,
    end: "wrote_it",
    on: TODAY,
  });
  expect(staleClose).toMatchObject({ is: "question", code: "changed_since" });

  // Stuck point must still be open after refused stale write.
  expect(b.store.m.get("stuck_point", STUCK)?.props["open"]).toBe(true);
});

test("R78+contract R67 (Korean byte bound): 600 Korean chars (1800 bytes) in stuck concept is kept, 601 Korean chars (1803 bytes) is refused rather than breaking store", async () => {
  const b = await openHouse();
  const exact600 = "가".repeat(600); // 1,800 UTF-8 bytes
  const over601 = "가".repeat(601); // 1,803 UTF-8 bytes

  const okRes = await b.press({
    do: "note_stuck",
    tap: "att-ls-ko-01",
    student: PUPILS.vega.key,
    concept: exact600,
    level: "nothing",
    unit: "ZZ01|12",
    on: TODAY,
    ask_on: "2027-01-18",
  });
  expect(okRes).toMatchObject({ is: "kept" });

  // 601 Korean letters exceed BYTES.say (1800 bytes) even though .length is only 601!
  const rawOver = await b.ask("/api/press", {
    do: "note_stuck",
    tap: "att-ls-ko-02",
    at: b.utc,
    device: "pc",
    saw: {},
    student: PUPILS.vega.key,
    concept: over601,
    level: "nothing",
    unit: "ZZ01|12",
    on: TODAY,
    ask_on: "2027-01-18",
  });
  expect(rawOver.ok).toBe(false);
  expect([400, 422]).toContain(rawOver.status);
  expect(b.store.m.get("stuck_point", stuckKey("att-ls-ko-02"))).toBeNull();
});

test("R79+R88 (shared paper number & wrong book isolation): typed DailyTest number saves to book_unit for all pupils, while invalid number or unit of another book is refused", async () => {
  const b = await openHouse();
  // Non-digit / empty paper number must be rejected (HTTP 400/422) so no paper without a valid number enters the store.
  const badNo = await b.ask("/api/press", {
    do: "take_test",
    tap: "att-ls-no-01",
    at: b.utc,
    device: "pc",
    saw: {},
    student: PUPILS.vega.key,
    unit: "ZZ01|12",
    level: "basic",
    number: "",
    title: "Missing number",
    on: TODAY,
  });
  expect(badNo.ok).toBe(false);

  // Unit belonging to ZZ02 which Vega does NOT have -> must be refused (not silently registered on another book's unit!).
  const wrongBook = await b.press({
    do: "take_test",
    tap: "att-ls-no-02",
    student: PUPILS.vega.key,
    unit: "ZZ02|10",
    level: "basic",
    number: "940000200001",
    title: "Review basic",
    on: TODAY,
  });
  expect(wrongBook).toMatchObject({ is: "refused" });

  // Registering DailyTest on ZZ01|12 for Vega keeps daily_basic on book_unit ZZ01|12 for all pupils (R79 note_daily_papers).
  expect(
    await b.press({
      do: "take_test",
      tap: "att-ls-no-03",
      student: PUPILS.vega.key,
      unit: "ZZ01|12",
      level: "basic",
      number: "940000200002",
      title: "Common divisors basic",
      on: TODAY,
    }),
  ).toMatchObject({ is: "kept" });

  expect(b.store.m.get("book_unit", "ZZ01|12")?.props["daily_basic"]).toBe("940000200002");

  // Mira opening lesson_steps now sees that stored number for ZZ01|12 without typing it again.
  const miraView = await b.view("lesson_steps", { student: PUPILS.mira.key, day: TODAY });
  expect(JSON.stringify(miraView.content) + JSON.stringify(miraView.beside ?? {})).toContain("940000200002");
});

test("R77+R88 (pupil without book): newly taken-in pupil with no book opens lesson_steps cleanly without showing another pupil's units or stuck points", async () => {
  const b = await openHouse();
  const takeIn = await b.press({
    do: "take_in",
    tap: "att-ls-nb-01",
    name: "Polaris 폴라리스",
    class_label: "Part 1",
    part: 1,
    weekdays: ["mon", "wed"],
    from_on: TODAY,
  });
  expect(takeIn).toMatchObject({ is: "kept" });
  const newPupilKey = Object.keys((takeIn as { revisions: Record<string, string> }).revisions)
    .find((k) => k.startsWith("student:"))!
    .slice("student:".length);

  const view = await b.view("lesson_steps", { student: newPupilKey, day: TODAY });
  expect(view.code).toBeUndefined();
  // Must NOT show Altair's stuck concept or Vega's book units!
  const dump = JSON.stringify(view);
  expect(dump).not.toContain("Why both sides may be divided");
  expect(dump).not.toContain("ZZ01|12");
});

test("R78+R80 (ask_unit return of stuck concept): stuck point tied to future ask_unit surfaces when pupil moves to that unit and disappears once wrote_it closes it", async () => {
  const b = await openHouse();
  // Note a stuck concept for Vega on ZZ01|11, ask_on far in future (2027-03-01), but ask_unit = ZZ01|21.
  const noted = await b.press({
    do: "note_stuck",
    tap: "att-ls-au-01",
    student: PUPILS.vega.key,
    concept: "Sign flip when dividing by negative",
    level: "partly",
    unit: "ZZ01|11",
    on: TODAY,
    ask_on: "2027-03-01",
    ask_unit: "ZZ01|21",
  });
  expect(noted).toMatchObject({ is: "kept" });
  const sk = stuckKey("att-ls-au-01");

  // Move Vega's book at_unit to ZZ01|21 via choose_next.
  const sbKey = studentBookKey(PUPILS.vega.key, "ZZ01");
  expect(
    await b.press(
      {
        do: "choose_next",
        tap: "att-ls-au-02",
        student_book: sbKey,
        unit: "ZZ01|21",
        for_on: TODAY,
        decided: {
          proposal_by: "nobody",
          seen: [],
          options: ["ZZ01|21"],
          blind: false,
          on_paper_first: false,
          expected: "ready for linear equations",
          check_on: "2027-01-18",
        },
      },
      [`student_book:${sbKey}`],
    ),
  ).toMatchObject({ is: "kept" });

  // Mark preview & blank_test done on ZZ01|21 so the ONLY waiting thing for lesson_steps is this stuck concept tied to ask_unit=ZZ01|21!
  expect(await b.press({ do: "keep_step", tap: "att-ls-au-p1", student: PUPILS.vega.key, unit: "ZZ01|21", step: "preview", done: true, on: TODAY })).toMatchObject({ is: "kept" });
  expect(await b.press({ do: "keep_step", tap: "att-ls-au-p2", student: PUPILS.vega.key, unit: "ZZ01|21", step: "blank_test", done: true, on: TODAY })).toMatchObject({ is: "kept" });

  // Opening lesson_steps directly surfaces the stuck point as due because ask_unit === current_unit.
  const viewAtUnit = await b.view("lesson_steps", { student: PUPILS.vega.key, day: TODAY });
  const stuckDue = (viewAtUnit.content as { stuck_due: { key: string }[] }).stuck_due;
  expect(stuckDue.some((x) => x.key === sk)).toBe(true);

  // On the Desk board shelf, lesson_steps MUST hang out (waitingFor > 0) for this due ask_unit stuck concept so the teacher does not miss it!
  const desk = await openDesk(b);
  const vegaPupil = desk.pupils().find((p) => p.key === PUPILS.vega.key)!;
  const lsFace = FACES.find((f) => f.kind === "lesson_steps")!;
  expect(waitingFor(desk, lsFace, vegaPupil).some((r) => r.part === "stuck" && r.key === sk)).toBe(true);

  // Closing it as wrote_it removes it from due/open stuck points.
  expect(
    await b.press(
      {
        do: "close_stuck",
        tap: "att-ls-au-03",
        stuck_point: sk,
        end: "wrote_it",
        on: TODAY,
      },
      [`stuck_point:${sk}`],
    ),
  ).toMatchObject({ is: "kept" });

  const viewAfter = await b.view("lesson_steps", { student: PUPILS.vega.key, day: TODAY });
  const dueAfter = (viewAfter.content as { stuck_due: { key: string }[] }).stuck_due;
  expect(dueAfter.some((x) => x.key === sk)).toBe(false);
});

test("R79+R2+contract R24 (line breaks mid-'Both' & offline refusal): take_test cannot queue offline, and if basic succeeds while advanced is refused, basic stays kept and is not lost", async () => {
  const b = await openHouse();
  // Contract Interface: take_test MUST NOT be in OFFLINE (cannot wait offline).
  expect(OFFLINE.has("take_test")).toBe(false);

  // Pre-register advanced for Mira so that a "Both" sequence (basic then advanced) hits refusal on advanced.
  expect(
    await b.press({
      do: "take_test",
      tap: "att-ls-brk-00",
      student: PUPILS.mira.key,
      unit: "ZZ01|12",
      level: "advanced",
      number: "940000300002",
      title: "Common divisors advanced",
      on: TODAY,
    }),
  ).toMatchObject({ is: "kept" });

  // Now simulate "Both": basic goes through, advanced is refused test_open_already -> basic stays kept, no duplicate advanced.
  const basicRes = await b.press({
    do: "take_test",
    tap: "att-ls-brk-01",
    student: PUPILS.mira.key,
    unit: "ZZ01|12",
    level: "basic",
    number: "940000300001",
    title: "Common divisors basic",
    on: TODAY,
  });
  const advRes = await b.press({
    do: "take_test",
    tap: "att-ls-brk-02",
    student: PUPILS.mira.key,
    unit: "ZZ01|12",
    level: "advanced",
    number: "940000300002",
    title: "Common divisors advanced",
    on: TODAY,
  });
  expect(basicRes).toMatchObject({ is: "kept" });
  expect(advRes).toMatchObject({ is: "refused", code: "test_open_already" });

  // Both basic and original advanced papers exist cleanly, exactly one of each.
  const openPapers = (b.store.m.fn("sql_papers_open", { students: [PUPILS.mira.key] }) as { kind: string; level: string; section: string }[]).filter(
    (p) => p.kind === "daily_test" && p.section === "ZZ01|12",
  );
  expect(openPapers.map((p) => p.level).sort()).toEqual(["advanced", "basic"]);

  // Verify Desk opens lesson_steps over the real HTTP service without crashing.
  const desk = await openDesk(b);
  const job = await desk.openJob("lesson_steps", PUPILS.mira.key, { student: PUPILS.mira.key, day: TODAY });
  expect(job?.shown?.answer).toBeDefined();
});
