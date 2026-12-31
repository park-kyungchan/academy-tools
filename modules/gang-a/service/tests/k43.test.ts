/**
 * K43.1: doubtful "done" sections stand beside the board (`doubts`) per teacher, worst share first,
 * leave out reopened, re-judged, answered, and other teachers' pupils, default to [] on older boards,
 * refresh after a test is read, and never hold up the board or other lists.
 * Invented pupils only.
 */
import { afterEach, expect, test } from "bun:test";
import { OTHER_TEACHER, PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { board as boardSchema } from "../../contract/messages/api.ts";
import { sectionStateKey, storeRef as ref } from "../../contract/keys.ts";
import { House, until } from "./house.ts";

const LOGIN = "teacher@tailnet.invalid";
const OTHER = "other@tailnet.invalid";

let h: House | undefined;
afterEach(async () => {
  if (h?.service) await h.close();
  h = undefined;
});

const run = (tap: string, ...actions: { action_type: string; parameters: Record<string, unknown> }[]): void => {
  const res = h!.behind.play.batch({ request_id: tap, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, "2027-01-11T08:00:00Z");
  expect(res).toMatchObject({ ok: true });
};

const doneSection = (tag: string, pupil: string, section: string, doneOn: string, teacher = TEACHER) => {
  const ss = ref("section_state", sectionStateKey(pupil, section));
  return [
    { action_type: "open_section", parameters: { this: ss, student: ref("student", pupil), section: ref("book_unit", section), since_on: doneOn } },
    {
      action_type: "judge_section",
      parameters: {
        this: ref("lesson_decision", `d-${tag}`),
        teacher: ref("teacher", teacher),
        proposal_by: "nobody",
        seen: [],
        options: ["done", "open"],
        choice: "done",
        blind: false,
        on_paper_first: false,
        device: "pc",
        tapped_at: `${doneOn}T09:00:00Z`,
        expected: "holds later",
        check_on: "2027-02-22",
        section_state: ss,
        verdict: "done",
        since_on: doneOn,
      },
    },
  ];
};

const sitting = (tag: string, pupil: string, section: string, takenOn: string, total: number, wrong: number) => ({
  action_type: "record_sitting",
  parameters: {
    this: ref("sitting", `k43:${tag}`),
    student: ref("student", pupil),
    label: `Test ${tag}`,
    kind: "section",
    source: "lms",
    section: ref("book_unit", section),
    date_state: "known",
    taken_on: takenOn,
    read_at: `${takenOn}T10:00:00Z`,
    try_state: "first",
    items_total: total,
    items_wrong: wrong,
    grading: "graded",
  },
});

/** What the pupil has wrong elsewhere, one in twenty: the rule compares with it and needs 20 items of it. */
const elsewhere = (...pupils: string[]) => pupils.map((p) => sitting(`own-${p}`, p, "ZZ01|12|1", "2026-12-15", 40, 2));

const latestDoubts = (page: ReturnType<House["page"]>) => () => {
  const e = page.got.findLast((x) => x.is === "beside" || x.is === "board");
  return e?.is === "board" ? e.board.doubts : e?.is === "beside" ? e.doubts : undefined;
};

test("a pupil who has one in twenty wrong elsewhere: 3 wrong of 8 later items is a doubt, 2 is none, 7 items are too few; the worst share first", async () => {
  h = new House();
  run(
    "k43-thresholds",
    ...elsewhere(PUPILS.altair.key, PUPILS.mira.key, PUPILS.vega.key),
    // altair ZZ01|21|2: 8 items, 3 wrong (0.375) -> doubt
    ...doneSection("8-3", PUPILS.altair.key, "ZZ01|21|2", "2026-12-20"),
    sitting("8-3", PUPILS.altair.key, "ZZ01|21|2", "2026-12-22", 8, 3),
    // altair ZZ01|12|2: 8 items, 2 wrong (0.25) -> not a doubt
    ...doneSection("8-2", PUPILS.altair.key, "ZZ01|12|2", "2026-12-20"),
    sitting("8-2", PUPILS.altair.key, "ZZ01|12|2", "2026-12-22", 8, 2),
    // mira ZZ01|11|1: 7 items, 7 wrong (too few items) -> not a doubt
    ...doneSection("7-7", PUPILS.mira.key, "ZZ01|11|1", "2026-12-20"),
    sitting("7-7", PUPILS.mira.key, "ZZ01|11|1", "2026-12-22", 7, 7),
  );
  // Seeded vega ZZ01|11|1 already has 8 items, 5 wrong (0.625) by d-invented-done-1 on 2026-12-21.
  await h.open();
  const page = await h.page().come(null);
  const doubts = latestDoubts(page);
  await until("doubts populated", () => (doubts()?.length ?? 0) >= 2);
  expect(doubts()).toEqual([
    { student: PUPILS.vega.key, section: "ZZ01|11|1", decision: "d-invented-done-1", done_on: "2026-12-21", items: 8, wrong: 5 },
    { student: PUPILS.altair.key, section: "ZZ01|21|2", decision: "d-8-3", done_on: "2026-12-20", items: 8, wrong: 3 },
  ]);
});

test("another teacher's pupil is excluded from this teacher's doubts", async () => {
  h = new House();
  Object.assign(h.settings, { logins: { [LOGIN]: TEACHER, [OTHER]: OTHER_TEACHER } });
  const onlyOther = "p-other-only";
  run(
    "k43-only-other",
    { action_type: "register_student", parameters: { student: ref("student", onlyOther), slug: "other-only", name: "Other Pupil", status: "active" } },
    { action_type: "enroll_student", parameters: { this: ref("enrollment", `${onlyOther}|${OTHER_TEACHER}|2026-12-01`), student: ref("student", onlyOther), teacher: ref("teacher", OTHER_TEACHER), class_label: "Other", part: 1, weekdays: ["mon"], from_on: "2026-12-01" } },
    { action_type: "give_book", parameters: { this: ref("student_book", `${onlyOther}|ZZ01`), student: ref("student", onlyOther), edition: ref("book_edition", "ZZ01"), role: "main", from_on: "2026-12-01" } },
    ...doneSection("only-other", onlyOther, "ZZ01|21|2", "2026-12-20", OTHER_TEACHER),
    ...elsewhere(onlyOther, PUPILS.vega.key),
    sitting("only-other", onlyOther, "ZZ01|21|2", "2026-12-22", 8, 5),
  );
  await h.open();
  const minePage = await h.page().come(null);
  await until("mine doubts populated", () => (latestDoubts(minePage)()?.length ?? 0) >= 1);
  const mine = await h.board(1);
  const theirs = (await (await h.ask(`/api/board?day=${TODAY}&part=1`, { headers: { "tailscale-user-login": OTHER } })).json()) as typeof mine;
  expect((mine.doubts ?? []).map((d) => d.student)).not.toContain(onlyOther);
  expect((theirs.doubts ?? []).map((d) => d.student)).toContain(onlyOther);
  expect((theirs.doubts ?? []).map((d) => d.student)).not.toContain(PUPILS.vega.key);
});

test("reopened section and answered doubt (with standing outcome) are excluded", async () => {
  h = new House();
  run(
    "k43-reopen-and-answer",
    ...elsewhere(PUPILS.altair.key, PUPILS.vega.key),
    // Reopened section on altair ZZ01|21|2
    ...doneSection("reopen", PUPILS.altair.key, "ZZ01|21|2", "2026-12-20"),
    sitting("reopen", PUPILS.altair.key, "ZZ01|21|2", "2026-12-22", 8, 4),
    {
      action_type: "judge_section",
      parameters: {
        this: ref("lesson_decision", "d-reopen-2"),
        teacher: ref("teacher", TEACHER),
        proposal_by: "nobody",
        seen: [],
        options: ["done", "open"],
        choice: "open",
        blind: false,
        on_paper_first: false,
        device: "pc",
        tapped_at: "2026-12-23T09:00:00Z",
        expected: "reopen",
        check_on: "2027-02-22",
        supersedes: ref("lesson_decision", "d-reopen"),
        correction: "changed_mind",
        section_state: ref("section_state", sectionStateKey(PUPILS.altair.key, "ZZ01|21|2")),
        verdict: "open",
        since_on: "2026-12-23",
      },
    },
    // Answered doubt: outcome on seeded vega d-invented-done-1
    {
      action_type: "record_outcome",
      parameters: {
        decision: ref("lesson_decision", "d-invented-done-1"),
        verdict: "not_held",
        evidence: [],
        excused: false,
        teacher: ref("teacher", TEACHER),
        device: "pc",
        tapped_at: "2027-01-11T09:00:00Z",
      },
    },
  );
  await h.open();
  await h.board(1);
  await Bun.sleep(100);
  const b = await h.board(1);
  expect(b.doubts).toEqual([]);
});

test("board tells doubt after a test is read", async () => {
  h = new House();
  run("k43-before-test", ...elsewhere(PUPILS.altair.key, PUPILS.vega.key), ...doneSection("after", PUPILS.altair.key, "ZZ01|21|2", "2026-12-20"));
  await h.open();
  const page = await h.page().come(null);
  const doubts = latestDoubts(page);
  await until("initial seeded doubt", () => doubts()?.some((d) => d.decision === "d-invented-done-1") === true);
  expect(doubts()?.some((d) => d.decision === "d-after")).toBe(false);

  // Now record a test sitting (as the reader does) -> next beat sees seq changed and refreshes doubts.
  run("k43-new-test", sitting("after", PUPILS.altair.key, "ZZ01|21|2", "2026-12-22", 8, 4));
  await until("new doubt told", () => doubts()?.some((d) => d.decision === "d-after") === true);
  expect(doubts()?.find((d) => d.decision === "d-after")).toEqual({
    student: PUPILS.altair.key,
    section: "ZZ01|21|2",
    decision: "d-after",
    done_on: "2026-12-20",
    items: 8,
    wrong: 4,
  });
});

test("an older board payload without doubts defaults to []", () => {
  const parsed = boardSchema.parse({
    seq: 1,
    day: TODAY,
    part: 1,
    read_at: "2027-01-11T08:00:00Z",
    rows: [],
    effects_waiting: 0,
    store: "here",
    lms: "here",
  });
  expect(parsed.doubts).toEqual([]);
});

test("a slow doubts reading does not hold up the board or other beside lists", async () => {
  h = new House();
  const rawFn = h.behind.store.fn.bind(h.behind.store);
  let releaseDoubts!: () => void;
  const doubtsGate = new Promise<void>((r) => { releaseDoubts = r; });
  let blocked = false;
  h.behind.store.fn = async (name, p, press) => {
    if (name === "sql_tries_of_due") {
      blocked = true;
      await doubtsGate;
    }
    return rawFn(name, p, press);
  };
  run("k43-slow", ...elsewhere(PUPILS.vega.key));
  await h.open();
  const b = await h.board(1);
  // Board answered even while sql_tries_of_due is still blocked.
  expect(blocked).toBe(true);
  expect(b.doubts).toEqual([]);
  releaseDoubts();
  const page = await h.page().come(null);
  await until("doubts arrive after unblocking", () => (latestDoubts(page)()?.length ?? 0) >= 1);
});
