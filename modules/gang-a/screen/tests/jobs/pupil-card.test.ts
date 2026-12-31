/**
 * Tests for pupil_card (R86 as shown on the card, R87, Q87 of jobs.md).
 * Exercises the real contract kind, `fromPress`, `Jobs` service, `memoryStore`, and the screen `model` + `bench`.
 */
import { describe, expect, test } from "bun:test";
import { BOOKS, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { NOTHING_READ } from "../../../contract/invented/play.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { draftOf } from "../../../contract/job/drawn.ts";
import { conform } from "../../../contract/job/conform.ts";
import pupilCard from "../../../contract/job/kinds/pupil-card.ts";
import { studentBookKey } from "../../../contract/keys.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { answerTo, fromPress } from "../../../contract/store/from-press.ts";
import { WORDS } from "../../../contract/words.ts";
import { Jobs } from "../../../service/jobs.ts";
import { model } from "../../jobs/model/pupil-card.ts";
import pupilCardFace from "../../jobs/pupil-card.ts";
import { bench, until, wait } from "./open.ts";

const VEGA = PUPILS.vega.key;
const DENEB = PUPILS.deneb.key;
const SPICA = PUPILS.spica.key;

/** Helper: run a press through the real `fromPress` + `memoryStore`. */
function runOnStore(store: ReturnType<typeof memoryStore>, p: Press, now = `${TODAY}T09:30:00Z`) {
  const made = fromPress(p, {
    teacher: TEACHER,
    now,
    find: (t, k) => store.get(t, k),
    ...NOTHING_READ,
    ask: (fn, args) => store.fn(fn, args),
    ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
    draft: () => null,
  });
  if (!made.ok) return { is: "refused" as const, code: made.code };
  const res = store.batch(made.batch, now);
  return answerTo(p.tap, res, 1);
}

/** A pupil taken in by name whom the invented LMS lists now, without a book here. */
function byName(b: Awaited<ReturnType<typeof bench>>): string {
  const took = b.page.answer({ do: "take_in", tap: "t-unlinked-comet-3", at: `${TODAY}T08:00:00Z`, device: "pc", saw: {}, name: "Comet 코멧", class_label: "Part 1", part: 1, weekdays: ["mon"], from_on: TODAY });
  b.sent.length = 0;
  return Object.keys((took as { revisions: Record<string, string> }).revisions).find((k) => k.startsWith("student:"))!.slice(8);
}

/** Helper: build a real `Jobs` service backed by `memoryStore` and a controllable fake LMS. */
function makeService(
  store: ReturnType<typeof memoryStore>,
  lms: {
    roster?: unknown;
    students?: Record<string, unknown>;
  } = {},
) {
  const ops = {
    ask: async (c: { op: string; input: Record<string, unknown> }) => {
      if (c.op === "read.roster") {
        return lms.roster !== undefined
          ? { is: "ok" as const, data: lms.roster }
          : { is: "ok" as const, data: { students: [], todayClass: [] } };
      }
      if (c.op === "read.student") {
        const id = String(c.input["student"] ?? "");
        const found = lms.students?.[id];
        return found !== undefined
          ? { is: "ok" as const, data: found }
          : { is: "ok" as const, data: { student: { studentKey: id }, courses: [] } };
      }
      return { is: "refused" as const, code: "not_known_yet", away: true as const };
    },
    others: async () => ({}),
  };
  const service = new Jobs({
    store: {
      get: async (t: string, k: string) => store.get(t, k),
      fn: async (name: string, args: Record<string, unknown>) => store.fn(name, args),
      naming: async () => [],
      batch: async () => ({ ok: false as const, code: "not_used" }),
      applied: async () => null,
      was: async () => null,
      any: async () => [],
      lastSeq: async () => 0,
    } as unknown as ConstructorParameters<typeof Jobs>[0]["store"],
    ops,
    now: () => Date.parse(`${TODAY}T09:30:00Z`),
    dir: `/tmp/gang-a-pupil-card-test-${process.pid}-${Math.random().toString(36).slice(2)}`,
  });
  return service;
}

describe("pupil_card contract", () => {
  test("J1 pupil_card holds its own four fixtures: ok, refused, drift, unverified", async () => {
    expect(await conform(pupilCard, memoryStore())).toEqual([]);
  });

  test("Q87 edition vs course_key trap: new LMS course resolves to edition key, never passes course_key as edition", () => {
    const store = memoryStore();
    const d = draftOf(
      pupilCard,
      { student: VEGA, day: TODAY },
      {
        students: store.fn("sql_students", {}),
        student: store.get("student", VEGA),
        enrollments: store.fn("sql_enrollments", { student: VEGA }),
        books: store.fn("sql_pupil_books", { student: VEGA }),
        board: store.fn("sql_board", { students: [VEGA], today: TODAY, recent: TODAY }),
        roster: { students: [], todayClass: [] },
        lms_student: {
          student: { studentKey: PUPILS.vega.lms, studentName: PUPILS.vega.name },
          courses: [
            { course_key: Number(BOOKS[0].course), course_name: BOOKS[0].title, book_no: Number(BOOKS[0].no) },
            { course_key: Number(BOOKS[1].course), course_name: BOOKS[1].title, book_no: Number(BOOKS[1].no) },
          ],
        },
        editions: store.fn("sql_editions_by_course", { courses: [BOOKS[0].course, BOOKS[1].course] }),
      },
      {},
    ) as { content: { new_courses: { course_key: string; edition: string | null; title: string; book_no: string | null }[] } };

    // ZZ01 is already held by Vega; ZZ02 is new and MUST carry edition "ZZ02", NOT course_key "900000001002".
    expect(d.content.new_courses).toHaveLength(1);
    expect(d.content.new_courses[0]).toMatchObject({
      course_key: BOOKS[1].course,
      edition: "ZZ02",
      title: BOOKS[1].title,
      book_no: BOOKS[1].no,
    });
    expect(d.content.new_courses[0]!.edition).not.toBe(BOOKS[1].course);
  });

  test("Q87 exception row reads kind from r.kind and until_book from r.about (never swapped)", () => {
    const store = memoryStore();
    const sbKey = studentBookKey(VEGA, "ZZ01");
    const add = runOnStore(store, {
      do: "set_exception",
      tap: "t-exc-trap-1",
      at: `${TODAY}T09:00:00Z`,
      device: "pc",
      saw: {},
      student: VEGA,
      about: "daily_test_advanced",
      text: "No advanced DailyTest",
      until_book: sbKey,
    });
    expect(add.is).toBe("kept");

    const board = store.fn("sql_board", { students: [VEGA], today: TODAY, recent: TODAY });
    const d = draftOf(
      pupilCard,
      { student: VEGA, day: TODAY },
      {
        students: store.fn("sql_students", {}),
        student: store.get("student", VEGA),
        enrollments: store.fn("sql_enrollments", { student: VEGA }),
        books: store.fn("sql_pupil_books", { student: VEGA }),
        board,
        roster: { students: [], todayClass: [] },
      },
      {},
    ) as { content: { exceptions: { about: string; until_book: string; book_ended: boolean }[] } };

    expect(d.content.exceptions).toHaveLength(1);
    expect(d.content.exceptions[0]!.about).toBe("daily_test_advanced");
    expect(d.content.exceptions[0]!.until_book).toBe(sbKey);
    expect(d.content.exceptions[0]!.book_ended).toBe(false);
  });

  test("Q87 future class day (Spica) is kept and shown as to_come, not active today", () => {
    const store = memoryStore();
    const d = draftOf(
      pupilCard,
      { student: SPICA, day: TODAY },
      {
        students: store.fn("sql_students", {}),
        student: store.get("student", SPICA),
        enrollments: store.fn("sql_enrollments", { student: SPICA }),
        books: store.fn("sql_pupil_books", { student: SPICA }),
        board: store.fn("sql_board", { students: [SPICA], today: TODAY, recent: TODAY }),
        roster: { students: [], todayClass: [] },
      },
      {},
    ) as { content: { enrollments: { from_on: string; future: boolean; active: boolean }[] } };

    expect(d.content.enrollments).toHaveLength(1);
    expect(d.content.enrollments[0]!.from_on).toBe(PUPILS.spica.from);
    expect(d.content.enrollments[0]!.future).toBe(true);
    expect(d.content.enrollments[0]!.active).toBe(true);
  });
});

describe("pupil_card through real Jobs service and store", () => {
  test("Q87 taken in by name, a lesson judged, then appears on the LMS list: one pupil, all decisions his, never auto-linked", async () => {
    const store = memoryStore();
    // 1. Take in a new pupil by name ONLY (no LMS number yet).
    const took = runOnStore(store, {
      do: "take_in",
      tap: "t-takein-nova-1",
      at: `${TODAY}T09:00:00Z`,
      device: "pc",
      saw: {},
      name: "Nova 노바",
      class_label: "Part 1",
      part: 1,
      weekdays: ["mon", "wed"],
      from_on: TODAY,
    });
    expect(took.is).toBe("kept");
    const novaKey = Object.keys((took as { revisions: Record<string, string> }).revisions)
      .find((k) => k.startsWith("student:"))!
      .slice("student:".length);

    // 2. Give book ZZ01 and judge a section on it so the pupil has a decision of his own.
    const gave = runOnStore(store, {
      do: "begin_book",
      tap: "t-book-nova-1",
      at: `${TODAY}T09:01:00Z`,
      device: "pc",
      saw: {},
      student: novaKey,
      edition: "ZZ01",
      role: "main",
      on: TODAY,
    });
    expect(gave.is).toBe("kept");
    const judged = runOnStore(store, {
      do: "judge_section",
      tap: "t-judge-nova-1",
      at: `${TODAY}T09:02:00Z`,
      device: "pc",
      saw: {},
      section_state: `${novaKey}|ZZ01|11|1`,
      verdict: "done",
      on: TODAY,
      with_items: [],
      decided: {
        proposal_by: "nobody",
        seen: [],
        options: ["done", "open"],
        blind: false,
        on_paper_first: false,
        expected: "knows it",
        check_on: "2027-01-18",
      },
    });
    expect(judged.is).toBe("kept");

    // 3. Now LMS lists ONE pupil with the exact same name "Nova 노바" and a new LMS number.
    const novaLms = "900000000099";
    const service = makeService(store, {
      roster: {
        students: [{ user_name: "Nova 노바", user_key: Number(novaLms) }],
        todayClass: [{ student_name: "Nova 노바", group_name: "Part 1 Mon/Wed", student_pri_no: Number(novaLms) }],
      },
      students: {
        [novaLms]: {
          student: { studentKey: novaLms, studentName: "Nova 노바" },
          courses: [{ course_key: Number(BOOKS[1].course), course_name: BOOKS[1].title, book_no: Number(BOOKS[1].no) }],
        },
      },
    });

    // First ask triggers async reading, second ask returns full facts.
    await service.view("pupil_card", { input: { student: novaKey, day: TODAY }, edits: {}, size: "pc" });
    await wait(80);
    const answer = await service.view("pupil_card", { input: { student: novaKey, day: TODAY }, edits: {}, size: "pc" });
    expect(answer).not.toBeNull();
    expect(answer!.code).toBeUndefined();

    // NEVER auto-linked even with a single exact match!
    const afterRead = store.get("student", novaKey)!;
    expect(afterRead.props["student_id"]).toBeUndefined();

    const c = answer!.content as {
      student: { waits_for_list: boolean; lms: string };
      same_pupil_matches: { lms: string; name: string; class_names: string[] }[];
      roster_candidates: { lms: string; name: string }[];
    };
    expect(c.student.waits_for_list).toBe(true);
    expect(c.same_pupil_matches).toHaveLength(1);
    expect(c.same_pupil_matches[0]!.lms).toBe(novaLms);
    expect(c.roster_candidates.some((r) => r.lms === novaLms)).toBe(true);

    // 4. Teacher presses "Yes": links LMS number onto the EXISTING pupil.
    const linked = runOnStore(store, {
      do: "take_in",
      tap: "t-link-nova-1",
      at: `${TODAY}T09:05:00Z`,
      device: "pc",
      saw: { [`student:${novaKey}`]: afterRead.revision },
      student: novaKey,
      lms: novaLms,
    });
    expect(linked.is).toBe("kept");

    // Still ONE pupil, with the LMS number attached and his decision intact!
    const allStudents = store.fn("sql_students", {}) as { key: string; name: string; student_id: string }[];
    expect(allStudents.filter((s) => s.name === "Nova 노바")).toHaveLength(1);
    expect(store.get("student", novaKey)!.props["student_id"]).toBe(novaLms);
    expect(store.get("section_state", `${novaKey}|ZZ01|11|1`)!.props["state"]).toBe("done");
  });

  test("Q87 Korean equal names: two LMS pupils with the same name both appear, never auto-linked", async () => {
    const store = memoryStore();
    const took = runOnStore(store, {
      do: "take_in",
      tap: "t-takein-dup-1",
      at: `${TODAY}T09:00:00Z`,
      device: "pc",
      saw: {},
      name: "민수",
      class_label: "Part 1",
      part: 1,
      weekdays: ["mon"],
      from_on: TODAY,
    });
    const dupKey = Object.keys((took as { revisions: Record<string, string> }).revisions)
      .find((k) => k.startsWith("student:"))!
      .slice("student:".length);

    const service = makeService(store, {
      roster: {
        students: [
          { user_name: "민수", user_key: 900000000071 },
          { user_name: "민수", user_key: 900000000072 },
        ],
        todayClass: [
          { student_name: "민수", group_name: "M1-A", student_pri_no: 900000000071 },
          { student_name: "민수", group_name: "M2-B", student_pri_no: 900000000072 },
        ],
      },
    });
    await service.view("pupil_card", { input: { student: dupKey, day: TODAY }, edits: {}, size: "pc" });
    await wait(80);
    const answer = await service.view("pupil_card", { input: { student: dupKey, day: TODAY }, edits: {}, size: "pc" });
    const c = answer!.content as { same_pupil_matches: { lms: string; class_names: string[] }[] };
    expect(c.same_pupil_matches).toHaveLength(2);
    expect(c.same_pupil_matches.map((m) => m.lms).sort()).toEqual(["900000000071", "900000000072"]);
    expect(c.same_pupil_matches.map((m) => m.class_names[0]).sort()).toEqual(["M1-A", "M2-B"]);
  });

  test("Q87 refusals: student_known_already, edition_missing, part_unknown are all refused by real store/fromPress", () => {
    const store = memoryStore();
    // 1. student_known_already
    const dup = runOnStore(store, {
      do: "take_in",
      tap: "t-ref-dup-1",
      at: `${TODAY}T09:00:00Z`,
      device: "pc",
      saw: {},
      name: PUPILS.vega.name,
      class_label: "Part 1",
      part: 1,
      weekdays: ["mon"],
      from_on: TODAY,
    });
    expect(dup).toMatchObject({ is: "refused", code: "student_known_already" });

    // 2. edition_missing (passing LMS course_key instead of edition key!)
    const badBook = runOnStore(store, {
      do: "begin_book",
      tap: "t-ref-ed-1",
      at: `${TODAY}T09:00:00Z`,
      device: "pc",
      saw: {},
      student: VEGA,
      edition: BOOKS[1].course,
      role: "main",
      on: TODAY,
    });
    expect(badBook).toMatchObject({ is: "refused", code: "edition_missing" });

    // 3. part_unknown
    const badPart = runOnStore(store, {
      do: "take_in",
      tap: "t-ref-part-1",
      at: `${TODAY}T09:00:00Z`,
      device: "pc",
      saw: {},
      another: true,
      name: "New Star",
      class_label: "Part 9",
      part: 9,
      weekdays: ["mon"],
      from_on: TODAY,
    });
    expect(badPart).toMatchObject({ is: "refused", code: "part_unknown" });
  });
});

describe("pupil_card screen model and bench", () => {
  test("Q87 model shows no raw keys, enums, or 0 for unknown, and disables presses before reading", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    b.page.jobs.reading = true;
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    const mLoading = model(t.job);
    expect(mLoading.ready).toBe(false);
    // While reading, every mutating key is off.
    for (const k of mLoading.exceptions.keys) expect(k.off).toBe("reading");

    b.page.jobs.read();
    await until(() => t.job.ready && !t.job.reading, "pupil_card loaded");
    const m = model(t.job);
    expect(m.ready).toBe(true);
    const allText = t.says();
    for (const forbidden of [VEGA, "daily_test_advanced", "clinic_hardest", "ZZ01|12", "in_use", "mon wed", "student_known_already"]) {
      expect(allText.includes(forbidden)).toBe(false);
    }
    // Verify main foot presses is empty (keys in drawing keep directly).
    expect(t.job.shown!.view.presses).toEqual([]);
    b.desk.close();
  });

  test("Q87 new book from LMS begun in 1 press; own book begins with title and page", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    t.look();
    const m = model(t.job);
    expect(m.newBooks.length).toBeGreaterThan(0);
    const firstNew = m.newBooks[0]!;
    expect(firstNew.title).toBe(BOOKS[1].title);
    expect(firstNew.edition).toBe("ZZ02");

    // 1 press begins the new LMS book!
    expect(t.press(firstNew.beginPress)).toBe("");
    // It rests on this device for its six seconds; then it goes.
    expect(b.sent).toHaveLength(0);
    b.desk.flushMoments();
    await until(() => b.sent.length === 1 && t.job.held("student:" + VEGA) === "" && t.job.ready, "begin_book sent and reread");
    expect(b.sent[0]).toMatchObject({
      do: "begin_book",
      student: VEGA,
      edition: "ZZ02",
    });

    // Own book for a book nobody knows: title + page.
    t.press("book:own-open");
    t.job.set({ book_title: "My Workbook", book_page: "12" });
    await until(() => t.job.ready);
    expect(t.press("book:own-submit")).toBe("");
    b.desk.flushMoments();
    await until(() => b.sent.length === 2, "own begin_book sent");
    expect(b.sent[1]).toMatchObject({
      do: "begin_book",
      student: VEGA,
      own: { title: "My Workbook", page: 12 },
    });
    b.desk.close();
  });

  test("Q87 exceptions: 1 press toggles on and off (correctable in same drawer and after reopen)", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    t.look();

    // 1 press turns on "No advanced DailyTest"
    expect(t.press("exception:daily_test_advanced")).toBe("");
    await until(() => b.sent.length === 1 && t.job.held("student:" + VEGA) === "" && t.job.ready, "exception kept and reread");
    expect(b.sent[0]).toMatchObject({
      do: "set_exception",
      student: VEGA,
      about: "daily_test_advanced",
    });
    await until(() => Boolean(model(t.job).exceptions.keys.find((k) => k.kind === "daily_test_advanced")?.active), "exception active");

    // Toggle off in the same open drawer!
    expect(t.press("exception:daily_test_advanced")).toBe("");
    await until(() => b.sent.length === 2, "end_exception sent");
    expect(b.sent[1]).toMatchObject({ do: "end_exception" });
    b.desk.close();
  });

  test("Q87 book finished asks once 'Also for the next book?'", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const sbDeneb = studentBookKey(DENEB, "ZZ02");
    // Give Deneb an exception tied to finished book ZZ02.
    b.page.answer({
      do: "set_exception",
      tap: "t-deneb-exc-seed",
      at: `${TODAY}T08:00:00Z`,
      device: "pc",
      saw: {},
      student: DENEB,
      about: "clinic_hardest",
      text: "Without the hardest level",
      until_book: sbDeneb,
    });
    b.sent.length = 0;

    const t = await b.tool(DENEB, { student: DENEB, day: TODAY, finished_book: sbDeneb });
    await until(() => t.job.ready);
    const m = model(t.job);
    expect(m.openedAfterFinish).toBe(true);
    expect(m.exceptions.nextBookQuestions).toHaveLength(1);
    expect(t.says()).toContain(WORDS["also_next_book"]![0]);

    // Answer Yes -> replaces old exception with new one on active book.
    expect(t.press(m.exceptions.nextBookQuestions[0]!.yesPress)).toBe("");
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({
      do: "set_exception",
      student: DENEB,
      about: "clinic_hardest",
      replaces: m.exceptions.nextBookQuestions[0]!.key,
    });
    b.desk.close();
  });

  test("Q87 pupil of the LMS list taken in with class days in 2 presses; No answers 'The same pupil?'", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool("class", { student: "", day: TODAY });
    await until(() => t.job.ready);
    const m = model(t.job);
    expect(m.roster.length).toBeGreaterThan(0);
    const first = m.roster[0]!;

    // Press 1: the pupil is in the hand; nothing is sent, and no part is said yet.
    expect(t.press(first.selectPress)).toBe("");
    await until(() => t.job.ready);
    expect(b.sent).toHaveLength(0);
    // Press 2: the hook of part 1. Its key says the part and the days of those who hang there, and that is what is sent.
    expect(t.says()).toContain("Take in: part 1, Mon Wed");
    expect(t.press("take-in:hang:1")).toBe("");
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({
      do: "take_in",
      name: first.name,
      lms: first.lms,
      part: 1,
      weekdays: ["mon", "wed"],
      from_on: TODAY,
    });
    // Kept: the hand is empty again, so the next pupil does not begin with this one.
    await until(() => !model(t.job).takeInForm.open, "the hand is empty");
    expect(t.off("take-in:hang:2")).toBe("not there");
    b.desk.close();
  });

  test("Q87 the days stand ready only when the pupils of that part agree; else he picks them before the key can be pressed", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const row = b.desk.rows().find((r) => r.part === "class" && r.student === DENEB)!;
    const others = b.desk.rows().filter((r) => r.part === "class" && r.n === row.n && r.student !== DENEB);
    expect(row.n).toBe(2);
    expect(others.length).toBeGreaterThan(0);
    // Deneb comes on two other days than the rest of part 2.
    b.desk.hear({ is: "rows", seq: 0, put: [{ ...row, text: "tue thu" }], gone: [] }, 2);
    const t = await b.tool("class", { student: "", day: TODAY });
    await until(() => t.job.ready);
    t.press(model(t.job).roster[0]!.selectPress);
    await until(() => t.job.ready);
    expect(model(t.job).takeInForm.hooks.map((x) => x.days)).toEqual([["mon", "wed"], []]);
    expect(t.off("take-in:hang:1")).toBeUndefined();
    expect(t.press("take-in:hang:2")).toBe(WORDS["pc_hang_differ"]![0]);
    expect(b.sent).toHaveLength(0);
    // What he picks stands in the key and is what is sent.
    expect(t.press("take-in:day:thu")).toBe("");
    await until(() => t.job.ready);
    expect(t.says()).toContain("Take in: part 2, Thu");
    expect(t.press("take-in:hang:2")).toBe("");
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "take_in", part: 2, weekdays: ["thu"] });
    b.desk.close();
  });

  test("Q87 a part with nobody in it tells no days", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const gone = b.desk.rows().filter((r) => r.part === "class" && r.n === 2);
    b.desk.hear({ is: "rows", seq: 0, put: [], gone: gone.map((r) => ({ part: r.part, key: r.key })) }, 2);
    const t = await b.tool("class", { student: "", day: TODAY });
    await until(() => t.job.ready);
    t.press(model(t.job).roster[0]!.selectPress);
    await until(() => t.job.ready);
    expect(t.off("take-in:hang:2")).toBe(WORDS["pc_hang_days_first"]![0]);
    b.desk.close();
  });

  test("Q87 as what a new book begins stands in its key, and one press changes it", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    await until(() => t.job.ready);
    // Vega has a main book, so a second one is for review unless he says so.
    expect(t.says()).toContain(WORDS["pc_begin_review"]![0]);
    expect(t.press("new-role:main")).toBe("");
    expect(t.says()).toContain(WORDS["pc_begin_main"]![0]);
    expect(t.says()).not.toContain(WORDS["pc_begin_review"]![0]);
    expect(t.press(model(t.job).newBooks[0]!.beginPress)).toBe("");
    b.desk.flushMoments();
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "begin_book", role: "main" });
    b.desk.close();
  });

  test("Q87 'The same pupil?': Yes answers to no first press, needs each line that the LMS tells, and one No locks it", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const took = b.page.answer({ do: "take_in", tap: "t-unlinked-comet-2", at: `${TODAY}T08:00:00Z`, device: "pc", saw: {}, name: "Comet 코멧", class_label: "Part 1", part: 1, weekdays: ["mon"], from_on: TODAY });
    const comet = Object.keys((took as { revisions: Record<string, string> }).revisions).find((k) => k.startsWith("student:"))!.slice(8);
    // A book of ours, so that both lines have two sides.
    expect(b.page.answer({ do: "begin_book", tap: "t-comet-book", at: `${TODAY}T08:01:00Z`, device: "pc", saw: {}, student: comet, edition: "ZZ01", role: "main", on: TODAY }).is).toBe("kept");
    b.sent.length = 0;
    const lms = "900000000088", yes = `same:yes:${comet}:${lms}`;
    const t = await b.tool(comet, { student: comet, day: TODAY });
    await until(() => t.job.ready);
    // Nothing is compared yet: there is no key for Yes at all.
    expect(t.off(yes)).toBe("not there");
    expect(t.press(`same:courses:${lms}`)).toBe("");
    await until(() => t.job.ready && model(t.job).samePupilPrompts[0]!.laid, "class and courses laid side by side");
    expect(t.press(yes)).toBe(WORDS["pc_same_line_first"]![0]);
    // One line is not enough.
    expect(t.press(`same:class:${lms}`)).toBe("");
    expect(t.press(yes)).toBe(WORDS["pc_same_line_first"]![0]);
    expect(t.says()).not.toContain(WORDS["pc_same_none"]![0]);
    // A line that does not fit locks it.
    expect(t.press(`same:books-no:${lms}`)).toBe("");
    expect(t.press(yes)).toBe(WORDS["pc_same_differs"]![0]);
    expect(b.sent).toHaveLength(0);
    // Both lines fit: now it can be pressed, and it says that nothing takes it back.
    expect(t.press(`same:books:${lms}`)).toBe("");
    expect(t.says()).toContain(WORDS["pc_same_pupil_warn"]![0]);
    expect(t.press(yes)).toBe("");
    // Even now it rests for six seconds, and comes back whole.
    expect(t.off(yes)).toBe("not there");
    expect(t.press("card:take-back")).toBe("");
    b.desk.flushMoments();
    expect(b.sent).toHaveLength(0);
    expect(t.press(yes)).toBe("");
    b.desk.flushMoments();
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "take_in", student: comet, lms });
    b.desk.close();
  });

  test("Q87 'The same pupil?': a line with nothing to compare asks for no yes and counts for nothing", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const comet = byName(b), lms = "900000000088", yes = `same:yes:${comet}:${lms}`;
    const t = await b.tool(comet, { student: comet, day: TODAY });
    await until(() => t.job.ready);
    t.press(`same:courses:${lms}`);
    await until(() => t.job.ready && model(t.job).samePupilPrompts[0]!.laid, "laid side by side");
    // No book of ours, so there is nothing that the course of the LMS could fit.
    const books = model(t.job).samePupilPrompts[0]!.lines.find((l) => l.id === "books")!;
    expect(books).toMatchObject({ here: "", compares: false, agrees: false, differs: false, keys: [] });
    expect(books.there).not.toBe("");
    expect(t.off(`same:books:${lms}`)).toBe("not there");
    expect(t.off(`same:books-no:${lms}`)).toBe("not there");
    expect(t.says()).toContain(WORDS["pc_same_none"]![0]);
    // The class is still to be answered; that line alone opens the seal.
    expect(t.press(yes)).toBe(WORDS["pc_same_line_first"]![0]);
    expect(t.press(`same:class:${lms}`)).toBe("");
    expect(t.off(yes)).toBeUndefined();
    b.desk.close();
  });

  test("Q87 'The same pupil?': with nothing to compare in any line, Yes stays shut", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const comet = byName(b), lms = "900000000088";
    const t = await b.tool(comet, { student: comet, day: TODAY });
    await until(() => t.job.ready);
    t.press(`same:courses:${lms}`);
    await until(() => t.job.ready && model(t.job).samePupilPrompts[0]!.laid, "laid side by side");
    (t.job.answer!.content as { same_pupil_matches: { class_names: string[] }[] }).same_pupil_matches[0]!.class_names = [];
    expect(model(t.job).samePupilPrompts[0]!.lines.every((l) => !l.compares)).toBe(true);
    expect(t.press(`same:yes:${comet}:${lms}`)).toBe(WORDS["pc_same_nothing"]![0]);
    expect(b.sent).toHaveLength(0);
    b.desk.close();
  });

  test("Q87 a pupil without a main book begins one; with one on its way the next is for review", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool("class", { student: "", day: TODAY });
    await until(() => t.job.ready);
    t.press(model(t.job).roster[0]!.selectPress);
    await until(() => t.job.ready);
    t.press("take-in:hang:1");
    await until(() => t.job.said?.how === "kept", "taken in");
    const key = Object.keys((t.job.said!.answer as { revisions: Record<string, string> }).revisions).find((k) => k.startsWith("student:"))!.slice(8);
    const n = await b.tool(key, { student: key, day: TODAY });
    await until(() => n.job.ready);
    b.sent.length = 0;
    expect(model(n.job).books).toHaveLength(0);
    expect(model(n.job).roleKeys.find((k) => k.active)?.press).toBe("new-role:main");
    const film = model(n.job).newBooks.find((x) => x.hasEdition)!;
    expect(n.press(film.beginPress)).toBe("");
    expect(model(n.job).roleKeys.find((k) => k.active)?.press).toBe("new-role:review");
    b.desk.flushMoments();
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "begin_book", student: key, role: "main" });
    b.desk.close();
  });

  test("Q87 a book begun by a slip is taken back where he pressed, and nothing went out", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    await until(() => t.job.ready);
    const press = model(t.job).newBooks[0]!.beginPress;
    t.press("new-role:extra");
    expect(t.press(press)).toBe("");
    expect(model(t.job).newBooks[0]!.going).toBe("moment");
    expect(t.off(press)).toBe("not there");
    expect(t.press("card:take-back")).toBe("");
    b.desk.flushMoments();
    await wait(20);
    expect(b.sent).toHaveLength(0);
    // As it was before the press, with the role that he had chosen.
    expect(t.off(press)).toBeUndefined();
    expect(model(t.job).roleKeys.find((k) => k.active)?.press).toBe("new-role:extra");
    // Ctrl+Z does the same.
    expect(t.press(press)).toBe("");
    b.desk.takeBack();
    expect(t.off(press)).toBeUndefined();
    b.desk.close();
  });

  test("Q87 a book begun by mistake is taken back by its own key, its role is changed by one press, and it can be begun again", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    await until(() => t.job.ready);
    const film = model(t.job).newBooks[0]!, key = studentBookKey(VEGA, "ZZ02"), settled = (n: number): boolean => b.sent.length === n && t.job.said?.how === "kept" && t.job.ready;
    // The book that he works in has no such key: work hangs on it.
    expect(t.off(`book:wrong:${studentBookKey(VEGA, "ZZ01")}`)).toBe("not there");
    t.press(film.beginPress);
    b.desk.flushMoments();
    await until(() => settled(1) && model(t.job).books.length === 2, "begun");
    // Another role, from the slip under the book.
    expect(t.off(`book:role:extra:${key}`)).toBe("not there");
    expect(t.press(`book:open:${key}`)).toBe("");
    expect(t.press(`book:role:extra:${key}`)).toBe("");
    await until(() => settled(2) && model(t.job).books.find((x) => x.key === key)?.roleText === WORDS["pc_book_role_extra"]![0], "another role");
    expect(b.sent[1]).toMatchObject({ do: "set_book_role", student_book: key, role: "extra" });
    // Begun by mistake: it goes, and lies in its film again.
    expect(t.press(`book:wrong:${key}`)).toBe("");
    await until(() => settled(3) && model(t.job).books.length === 1, "taken back");
    expect(b.sent[2]).toMatchObject({ do: "unbegin_book", student_book: key });
    expect(t.press(film.beginPress)).toBe("");
    b.desk.flushMoments();
    await until(() => settled(4) && model(t.job).books.length === 2, "begun again");
    b.desk.close();
  });

  test("Q87 a book that work hangs on: the refusal says what, in his words, and offers the role instead", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    b.desk.settings.language = "ko";
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY }), key = studentBookKey(VEGA, "ZZ01");
    await until(() => t.job.ready);
    t.job.tap = "t-hangs-1";
    b.desk.said.set("t-hangs-1", { press: { do: "unbegin_book", tap: "t-hangs-1", at: `${TODAY}T09:00:00Z`, device: "pc", saw: {}, student_book: key }, how: "refused", answer: { is: "refused", tap: "t-hangs-1", code: "book_has_work", field: "judged section, homework" } });
    expect(model(t.job).refusal?.hint).toBe("남아 있는 것: 판정한 단계, 숙제.");
    expect(t.press("refusal:role")).toBe("");
    expect(t.off(`book:role:review:${key}`)).toBeUndefined();
    b.desk.close();
  });

  test("Q87 every word for what hangs on a book is one of the card's", () => {
    for (const x of ["sitting", "judged section", "judged item", "lesson step", "homework", "paper", "stuck point", "record", "book report", "next step"]) expect(WORDS[`pc_on_book_${x.replace(/ /g, "_")}`]).toBeDefined();
  });

  test("Q87 a typed name that stands on the LMS list is asked first: this one, or somebody else", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool("class", { student: "", day: TODAY });
    await until(() => t.job.ready);
    const listed = model(t.job).roster[0]!;
    t.press("take-in:open-name");
    t.job.set({ pupil_name: `  ${listed.name.toUpperCase()} ` });
    await until(() => t.job.ready);
    expect(t.press("take-in:hang:1")).toBe(WORDS["pc_twin_first"]![0]);
    expect(b.sent).toHaveLength(0);
    // Somebody else: the hooks are free, and he goes in without a number.
    expect(t.press("take-in:not-this")).toBe("");
    expect(t.off("take-in:hang:1")).toBeUndefined();
    // Another name with the same question again: then it is this one, with the number of the LMS.
    t.job.set({ pupil_name: "Nova 노바" });
    await until(() => t.job.ready);
    expect(model(t.job).takeInForm.twinQuestion).toBeNull();
    t.job.typed.delete("name_other");
    t.job.set({ pupil_name: listed.name });
    await until(() => t.job.ready);
    expect(t.press(`take-in:this:${listed.lms}`)).toBe("");
    await until(() => t.job.ready);
    expect(t.press("take-in:hang:1")).toBe("");
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "take_in", name: listed.name, lms: listed.lms });
    b.desk.close();
  });

  test("Q86 results as of time and Read today button, and away reason when LMS is away", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    b.page.jobs.beside.results = [{ student: VEGA, at: "2027-01-11T07:40:00Z", code: "ECONNREFUSED" }];
    b.page.jobs.tellBeside();
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    await until(() => t.job.ready);
    const m = model(t.job);
    expect(m.results.hasTime).toBe(true);
    expect(m.results.reason).not.toBe("");
    expect(t.press("card:read-today")).toBe("");
    await until(() => b.page.reads.includes(VEGA));
    b.desk.close();
  });

  test("Q87 leave class and join class round trip on bench", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    await until(() => t.job.ready);
    const m = model(t.job);
    expect(m.enrollments.length).toBeGreaterThan(0);
    const active = m.enrollments[0]!;
    // Another day is a draft until its key is pressed, and "leave it" throws the draft away.
    expect(t.press("class:day:fri")).toBe("");
    await until(() => t.job.ready);
    expect(t.says()).toContain("part 1, Mon Wed Fri");
    expect(t.press("class:join-open")).toBe("");
    await until(() => t.job.ready);
    expect(t.off("class:join-submit")).toBe("not there");
    expect(b.sent).toHaveLength(0);
    // Kept, the draft is gone with it.
    expect(t.press("class:day:fri")).toBe("");
    await until(() => t.job.ready);
    expect(t.press("class:join-submit")).toBe("");
    await until(() => b.sent.length === 1 && t.job.held("student:" + VEGA) === "" && t.job.ready && !model(t.job).joinClassForm.open, "the new days are kept");
    expect(b.sent[0]).toMatchObject({ do: "join_class", part: 1, weekdays: ["mon", "wed", "fri"] });
    // Leaving: the first press only asks for the last day; it can be put back, and nothing is sent.
    const at = model(t.job).enrollments.find((e) => e.active)!;
    expect(t.press(at.leavePress)).toBe("");
    await until(() => t.job.ready);
    expect(b.sent).toHaveLength(1);
    expect(t.press("class:stay")).toBe("");
    await until(() => t.job.ready);
    expect(t.off(`class:leave-now:${at.key}`)).toBe("not there");
    expect(t.press(at.leavePress)).toBe("");
    await until(() => t.job.ready);
    expect(t.press(`class:leave-now:${at.key}`)).toBe("");
    // A slip: taken back at the same place, with the last day still open.
    expect(t.off(`class:leave-now:${at.key}`)).toBe("not there");
    expect(t.press("card:take-back")).toBe("");
    b.desk.flushMoments();
    await until(() => t.job.ready);
    expect(b.sent).toHaveLength(1);
    expect(t.press(`class:leave-now:${at.key}`)).toBe("");
    b.desk.flushMoments();
    await until(() => b.sent.length === 2);
    expect(b.sent[1]).toMatchObject({ do: "end_class", enrollment: at.key, until_on: TODAY });
    // Kept by mistake: "stays in class" stands where "leaves" stood, and the first day is the one it was.
    await until(() => t.job.said?.how === "kept" && t.job.ready && model(t.job).enrollments.some((e) => e.key === at.key && e.untilText !== ""), "the leaving is kept");
    expect(t.off(at.leavePress)).toBe("not there");
    expect(t.press(`class:stays:${at.key}`)).toBe("");
    await until(() => b.sent.length === 3 && t.job.said?.how === "kept" && t.job.ready && model(t.job).enrollments.some((e) => e.key === at.key && e.untilText === ""), "stays");
    expect(b.sent[2]).toMatchObject({ do: "stay_in_class", enrollment: at.key });
    expect(model(t.job).enrollments.find((e) => e.key === at.key)!.periodText).toBe(at.periodText);
    b.desk.close();
  });

  test("Q87 Korean language words and no duplicate code words", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    b.desk.settings.language = "ko";
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    await until(() => t.job.ready);
    const says = t.says();
    expect(says).toMatch(/[가-힣]/);
    expect(says).not.toContain("daily_test_advanced");
    expect(says).not.toContain("clinic_hardest");
    expect(says).not.toContain("begin_book");
    b.desk.close();
  });

  test("Q87 same pupil: No only closes the question; taking that one in is a press of its own, on the class bench", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    // Take in an unlinked pupil with a name matching the invented LMS roster pupil ("Comet 코멧").
    const took = b.page.answer({
      do: "take_in",
      tap: "t-unlinked-comet-1",
      at: `${TODAY}T08:00:00Z`,
      device: "pc",
      saw: {},
      name: "Comet 코멧",
      class_label: "Part 1",
      part: 1,
      weekdays: ["mon"],
      from_on: TODAY,
    });
    expect(took.is).toBe("kept");
    b.sent.length = 0;
    const novaKey = Object.keys((took as { revisions: Record<string, string> }).revisions)
      .find((k) => k.startsWith("student:"))!
      .slice("student:".length);
    const t = await b.tool(novaKey, { student: novaKey, day: TODAY });
    await until(() => t.job.ready);
    const m = model(t.job);
    expect(m.pupil?.waitsForList).toBe(true);
    expect(m.samePupilPrompts).toHaveLength(1);
    expect(m.roster.length).toBeGreaterThan(0);

    // "No" closes the question and does nothing else: no form, no press.
    expect(t.press(m.samePupilPrompts[0]!.noPress)).toBe("");
    await until(() => t.job.ready);
    expect(model(t.job).samePupilPrompts).toHaveLength(0);
    expect(model(t.job).takeInForm.open).toBe(false);
    expect(t.off("take-in:hang:1")).toBe("not there");
    expect(b.sent).toHaveLength(0);
    // He can ask it again, and close it again.
    expect(t.press("same:again:900000000088")).toBe("");
    expect(model(t.job).samePupilPrompts).toHaveLength(1);
    expect(t.press(m.samePupilPrompts[0]!.noPress)).toBe("");
    // Only this press takes the other one into the hand, and not on the card of the first.
    expect(t.press("same:take-in:900000000088")).toBe("");
    const cls = await b.tool("class", { student: "", day: TODAY });
    await until(() => cls.job.ready && model(cls.job).takeInForm.open, "in the hand on the class bench");
    expect(model(cls.job).takeInForm.another).toBe(true);
    expect(model(t.job).takeInForm.open).toBe(false);
    // This pupil comes on Monday only and the others of part 1 on two days, so nobody knows the days of the new one: he picks.
    expect(cls.press("take-in:hang:1")).toBe(WORDS["pc_hang_differ"]![0]);
    expect(cls.press("take-in:day:mon")).toBe("");
    await until(() => cls.job.ready);
    expect(cls.press("take-in:hang:1")).toBe("");
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({
      do: "take_in",
      weekdays: ["mon"],
      another: true,
      name: "Comet 코멧",
      lms: "900000000088",
    });
    b.desk.close();
  });

  test("Q87 typed own-book title survives toggling an exception, and saved note clears after edit", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
    await until(() => t.job.ready);
    t.job.set({ own_book_open: true, book_title: "Keep Me Typed" });
    await until(() => t.job.ready);

    expect(t.press("exception:clinic_hardest")).toBe("");
    await until(() => b.sent.length === 1 && t.job.held("student:" + VEGA) === "" && t.job.ready, "exception kept");
    expect(t.job.edits["book_title"]).toBe("Keep Me Typed");
    // While dirty edit exists, justKeptText does not claim "Updated."
    expect(model(t.job).justKeptText).toBe("");
    b.desk.close();
  });

  test("Q87 sections unknown never prints 0 of 0; failed LMS read never claims empty list", async () => {
    const d = draftOf(
      pupilCard,
      { student: VEGA, day: TODAY },
      {
        students: [{ key: VEGA, revision: "r", name: PUPILS.vega.name, slug: VEGA, student_id: PUPILS.vega.lms, status: "active" }],
        student: { key: VEGA, revision: "r", props: { name: PUPILS.vega.name, slug: VEGA, student_id: PUPILS.vega.lms, status: "active" } },
        enrollments: [],
        books: [{ key: studentBookKey(VEGA, "ZZ01"), revision: "r", edition: "ZZ01", title: BOOKS[0].title, label: BOOKS[0].title, course_key: BOOKS[0].course, role: "main", state: "in_use", from_on: TODAY, until_on: "", at_unit: "", sections: 0, done: 0 }],
        board: [],
        editions: [],
        roster: { refused: "student_list_failed" },
        lms_student: { refused: "student_show_failed" },
      },
      {},
    ) as { content: { books: { sections_known: boolean }[]; roster_error: string | null; student_lms_error: string | null } };
    expect(d.content.books[0]!.sections_known).toBe(false);
    expect(d.content.roster_error).toBe("student_list_failed");
    expect(d.content.student_lms_error).toBe("student_show_failed");
  });

  test("Q87 refusal ways out: student_known_already, edition_missing, part_unknown", async () => {
    const b = await bench({ faces: [pupilCardFace], kinds: [pupilCard] });
    const t = await b.tool("class", { student: "", day: TODAY });
    await until(() => t.job.ready);

    // 1. student_known_already
    t.job.tap = "t-ref-1";
    b.desk.said.set("t-ref-1", { press: { do: "take_in", tap: "t-ref-1", at: `${TODAY}T09:00:00Z`, device: "pc", saw: {}, name: PUPILS.vega.name, class_label: "Part 1", part: 1, weekdays: ["mon"], from_on: TODAY }, how: "refused", answer: { is: "refused", tap: "t-ref-1", code: "student_known_already" } });
    expect(model(t.job).refusal?.actions.map((a) => a.press)).toContain("refusal:different-pupil");

    // 2. edition_missing
    b.desk.said.set("t-ref-1", { press: { do: "begin_book", tap: "t-ref-1", at: `${TODAY}T09:00:00Z`, device: "pc", saw: {}, student: VEGA, edition: "bad", role: "main", on: TODAY }, how: "refused", answer: { is: "refused", tap: "t-ref-1", code: "edition_missing" } });
    expect(model(t.job).refusal?.actions.map((a) => a.press)).toContain("refusal:own-book");

    // 3. part_unknown
    b.desk.said.set("t-ref-1", { press: { do: "take_in", tap: "t-ref-1", at: `${TODAY}T09:00:00Z`, device: "pc", saw: {}, name: "X", class_label: "Part 9", part: 9, weekdays: ["mon"], from_on: TODAY }, how: "refused", answer: { is: "refused", tap: "t-ref-1", code: "part_unknown" } });
    expect(model(t.job).refusal?.actions.map((a) => a.press)).toEqual(["refusal:part:1", "refusal:part:2"]);
    b.desk.close();
  });
});
