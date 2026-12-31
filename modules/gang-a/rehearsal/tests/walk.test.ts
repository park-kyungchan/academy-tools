/**
 * Rehearsal walk test: runs runWalk(house) over the real service, real runner, one store, and fake edu-ops (Both).
 * Each of the 12 evening steps and 3 crossings stands as its own test; faults stay red, marked with `// FAULT n`.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sweep } from "../../contract/job/scratch.ts";
import { board as boardSchema } from "../../contract/messages/api.ts";
import { Both } from "../../runner/tests/both.ts";
import { runWalk, type WalkHouse, type WalkLine } from "../walk.ts";

function seoulDayOf(ms: number): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date(ms));
}

function houseFromBoth(both: Both): WalkHouse {
  const day = seoulDayOf(both.now);
  const readBoard = async (part: 1 | 2 = 1, d = day) =>
    boardSchema.parse(await (await both.ask(`/api/board?day=${d}&part=${part}`)).json());

  async function open(job: "board", input?: { day?: string; part?: 1 | 2 }): Promise<ReturnType<typeof boardSchema.parse>>;
  async function open(job: string, input: Record<string, unknown>, edits?: Record<string, unknown>, size?: "pc" | "phone"): Promise<Awaited<ReturnType<Both["view"]>>>;
  async function open(
    job: string,
    input: Record<string, unknown> = {},
    edits: Record<string, unknown> = {},
    size: "pc" | "phone" = "pc",
  ) {
    if (job === "board") {
      const part = input["part"] === 2 ? 2 : 1;
      const d = typeof input["day"] === "string" ? input["day"] : day;
      return readBoard(part, d);
    }
    return both.view(job, input, edits, size);
  }

  return {
    day,
    open,
    press: (p) => both.press(p),
    async settle() {
      const openCount = (): number => (both.store.m.fn("sql_effects_open", {}) as unknown[]).length;
      await both.live(120, () => openCount() === 0);
      // Let the service's beat observe what the runner wrote to the store.
      await both.until("service beat synced", async () => (await readBoard(1, day)).effects_waiting === openCount());
      await Bun.sleep(40);
    },
  };
}

let both: Both;
let results: WalkLine[] = [];
const byStep = (step: string): WalkLine => {
  const found = results.find((r) => r.step === step);
  if (!found) throw new Error(`missing walk line for step ${step}`);
  return found;
};

beforeAll(async () => {
  both = new Both();
  await both.open();
  results = await runWalk(houseFromBoth(both));
}, 180_000);

afterAll(async () => {
  await both.close();
  sweep();
});

test("step 1: board shows pupil with waiting homework, open items, and open steps", () => {
  expect(byStep("1").ok).toBe(true);
});

test("step 2: homework_check stores missing section with a reason", () => {
  // FAULT 5: check_homework has no reason field for partial checks (absent_reason forces excused and wipes not_done+grade)
  expect(byStep("2").ok).toBe(true);
});

test("step 3: marks records daily test on paper with two wrong items and partial written credit", () => {
  // FAULT 2: daily_test paper has 0 items (R79 unimplemented), marks.press drops edits.marks & edits.counts, and mark_paper lacks partial-credit/final_points
  expect(byStep("3").arrives).toContain("typed_points=75");
  expect(byStep("3").ok).toBe(true);
});

test("step 4: lesson_steps records one step done and one stuck concept", () => {
  // FAULT 6: lesson_steps.press ignores edits.step/edits.done and hardcodes step="preview"
  expect(byStep("4").ok).toBe(true);
});

test("step 5: clinic proposes wrong items of step 3 and open items, drops one, makes paper", () => {
  // FAULT 3: step 3 paper-marked DailyTest has no item keys (R79) and sitting starts with own:, so clinic puts them in missing_wrong_numbers (can_lms_make=false)
  expect(byStep("5").ok).toBe(true);
});

test("step 6: print outputs exact clinic paper (1 copy) and marks paper printed", () => {
  expect(byStep("6").ok).toBe(true);
});

test("step 7: next_time proposes what was missing in step 2 for next lesson", () => {
  // FAULT 4: sql_homework_past omits not_done and homeworkAmount only carries units after an excused absence (done_percent=-1), dropping step 2's missing section
  expect(byStep("7").ok).toBe(true);
});

test("step 8: daily_record brings progress(4), homework(7), prev homework(2), daily test(3), attendance, then saves", () => {
  // FAULT 1: daily_record never reads sql_day_told, sql_tests_of_day, or sittings_behind; all prior-step facts are empty/missing
  expect(byStep("8").arrives).toContain("dt3=8,");
  expect(byStep("8").ok).toBe(true);
});

test("step 9: study_report rests on saved record of 8 and marks of 3", () => {
  // FAULT 1: cascades from daily_record omitting progress(4), homework(7), and dailyTestAssessment(3)
  expect(byStep("9").ok).toBe(true);
});

test("step 10: alimtalk rests on study_report of 9 and confirms after 60s", () => {
  expect(byStep("10").ok).toBe(true);
});

test("step 11: board clears done work and keeps printed clinic open to be marked", () => {
  expect(byStep("11").ok).toBe(true);
});

test("step 12: next lesson day shows homework(7) in homework_check, clinic(5) in marks, stuck(4) in lesson_steps", () => {
  expect(byStep("12").ok).toBe(true);
});

test("crossing (a): correcting a mark of 3 after record drafted and approved stops all later parts", () => {
  // FAULT 1: daily_record omits sittings (hardcoded sittings:[]), so mark corrections neither change its draft nor stop a queued record nor trigger sql_unproven_behind for study_report
  expect(byStep("a").ok).toBe(true);
});

test("crossing (b): replacing homework of 7 after record approved stops old record and updates draft", () => {
  // FAULT 1: queued record and study_report both stop (decision_changed), but reopening daily_record still omits the replacement homework text
  expect(byStep("b").ok).toBe(true);
});

test("crossing (c): interleaved pupil 2 steps 2, 3, 8 stay completely isolated from pupil 1", () => {
  expect(byStep("c").ok).toBe(true);
});
