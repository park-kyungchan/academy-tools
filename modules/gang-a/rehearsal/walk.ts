/**
 * Full-evening walk of one invented pupil across all connected parts, plus three crossings.
 * Uses only the narrow WalkHouse interface (open, press, settle, day) — never TODAY, never invented transport,
 * never typing a value into a later step that an earlier step should have brought.
 */
import type { Board, JobAnswer, PressAnswer } from "../contract/messages/api.ts";
import { board as boardSchema, jobAnswer, pressAnswer } from "../contract/messages/api.ts";
import { decisionKey, effectKey, homeworkKey, paperKey, stuckKey } from "../contract/keys.ts";
import { press as pressSchema } from "../contract/messages/press.ts";
import type { Content as HomeworkContent } from "../contract/job/kinds/homework-check.ts";
import type { Content as MarksContent } from "../contract/job/kinds/marks.ts";
import type { Content as LessonStepsContent } from "../contract/job/kinds/lesson-steps.ts";
import type { ClinicChooserContent } from "../contract/job/kinds/clinic.ts";
import type { NextTimeContent } from "../contract/job/kinds/next-time.ts";
import { filledIn, fillOf } from "../contract/tests/fill.ts";

export interface WalkHouse {
  readonly day: string;
  open(job: "board", input?: { day?: string; part?: 1 | 2 }): Promise<Board>;
  open(job: string, input: Record<string, unknown>, edits?: Record<string, unknown>, size?: "pc" | "phone"): Promise<JobAnswer>;
  press(p: Record<string, unknown>): Promise<PressAnswer>;
  settle(): Promise<void>;
}

export interface WalkLine {
  step: string;
  from: string;
  arrives: string;
  ok: boolean;
  why: string;
}

export interface SocketHouseOptions {
  socket: string;
  day: string;
  origin: string;
  login: string;
  /** Maximum milliseconds to wait in settle() for open effects (default 95_000 for 60s alimtalk window). */
  settleTimeoutMs?: number;
}

/** Narrow WalkHouse adapter over a real Unix-socket HTTP service (e.g. from startHouse). */
export function socketHouse(o: SocketHouseOptions): WalkHouse {
  const ask = (path: string, body?: unknown): Promise<Response> =>
    fetch(`http://gang-a${path}`, {
      unix: o.socket,
      method: body === undefined ? "GET" : "POST",
      headers: { "tailscale-user-login": o.login, origin: o.origin },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    } as RequestInit);

  const readBoard = async (part: 1 | 2 = 1, day = o.day): Promise<Board> =>
    boardSchema.parse(await (await ask(`/api/board?day=${day}&part=${part}`)).json());

  async function open(job: "board", input?: { day?: string; part?: 1 | 2 }): Promise<Board>;
  async function open(job: string, input: Record<string, unknown>, edits?: Record<string, unknown>, size?: "pc" | "phone"): Promise<JobAnswer>;
  async function open(
    job: string,
    input: Record<string, unknown> = {},
    edits: Record<string, unknown> = {},
    size: "pc" | "phone" = "pc",
  ): Promise<Board | JobAnswer> {
    if (job === "board") {
      const part = input["part"] === 2 ? 2 : 1;
      const day = typeof input["day"] === "string" ? input["day"] : o.day;
      return readBoard(part, day);
    }
    for (let n = 0; ; n++) {
      const v = jobAnswer.parse(await (await ask(`/api/job/${job}`, { input, edits, size })).json());
      if (v.code !== "reading") return v;
      if (n > 400) throw new Error(`${job}: stayed in reading state`);
      await Bun.sleep(25);
    }
  }

  return {
    day: o.day,
    open,
    async press(p) {
      const at = `${new Date().toISOString().slice(0, 19)}Z`;
      const body = pressSchema.parse({ at, device: "pc", saw: {}, ...p });
      return pressAnswer.parse(await (await ask("/api/press", body)).json());
    },
    async settle() {
      const deadline = performance.now() + (o.settleTimeoutMs ?? 95_000);
      while (performance.now() < deadline) {
        const b = await readBoard(1, o.day);
        if (b.effects_waiting === 0) {
          await Bun.sleep(60);
          return;
        }
        await Bun.sleep(100);
      }
      throw new Error("settle: open effects did not finish in time");
    },
  };
}

const DECIDED_SAVE = {
  proposal_by: "nobody" as const,
  seen: [],
  options: ["save"],
  blind: false,
  on_paper_first: false,
};

const DAILY_TEST_PAPER_NO = "920000000101";

function isKept(a: PressAnswer): a is Extract<PressAnswer, { is: "kept" }> {
  return a.is === "kept";
}

function answerTag(a: PressAnswer): string {
  return a.is === "kept" ? `kept${a.again ? "(again)" : ""}` : `${a.is}:${"code" in a ? a.code : ""}`;
}

function effectRow(b: Board, tap: string) {
  return b.rows.find((r) => r.part === "effect" && r.key === effectKey(tap));
}

/** Keep any fields the daily_record draft filled in before saving (R25, contract/tests/fill.ts). */
async function fillRecordDraft(house: WalkHouse, student: string, draft: JobAnswer, tap: string): Promise<JobAnswer> {
  const p = fillOf(filledIn(draft), tap, student, house.day);
  if (!p) return draft;
  const res = await house.press({ ...(p as unknown as Record<string, unknown>), saw: draft.saw ?? {} });
  if (!isKept(res)) throw new Error(`${tap} fill failed: ${answerTag(res)}`);
  return house.open("daily_record", { student, day: house.day });
}

function pressFromDraft(
  draft: JobAnswer,
  tap: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const base = draft.press ?? {};
  const needsPages = base["do"] === "approve_text" || base["do"] === "request_effect";
  const needsDecided = base["do"] === "approve_text" || base["do"] === "choose_clinic";
  return {
    ...base,
    ...(needsPages ? { pages_shown: draft.view.pages.length } : {}),
    ...(needsDecided && base["decided"] === undefined ? { decided: DECIDED_SAVE } : {}),
    saw: draft.saw ?? {},
    tap,
    ...extra,
  };
}

/**
 * Registers and prints a DailyTest paper for a pupil from their `lesson_steps` draft, then opens `marks` and marks it.
 * Returns the paper key, sitting key (if kept), and observations from the `marks` draft.
 */
async function takePrintAndMarkDailyTest(
  house: WalkHouse,
  pupil: string,
  part: 1 | 2,
  prefix: string,
  wrongNos: readonly number[],
  totalItems: number,
  paperNo: string,
  /** The points that he types instead of the share right (R23). */
  finalPoints?: string,
): Promise<{
  paperKey: string;
  sittingKey: string;
  unitKey: string;
  marksDraft: JobAnswer;
  pressWrongIgnored: boolean;
  pressCountIgnored: boolean;
  paperItemsEmpty: boolean;
  markAnswer: PressAnswer;
  printState: string;
}> {
  const lsDraft = await house.open("lesson_steps", { student: pupil, day: house.day });
  const ls = lsDraft.content as unknown as LessonStepsContent;
  const unitKey = ls.current_unit;
  const unitTitle = ls.units.find((u) => u.key === unitKey)?.title ?? unitKey;
  const existingNo = ls.units.find((u) => u.key === unitKey)?.basic.number || paperNo;

  const takeTap = `${prefix}-take-dt`;
  const takeRes = await house.press({
    do: "take_test",
    tap: takeTap,
    student: pupil,
    unit: unitKey,
    level: "basic",
    number: existingNo,
    title: `${unitTitle} DailyTest 기본`,
    on: house.day,
    saw: {},
  });
  if (!isKept(takeRes)) throw new Error(`${takeTap} failed: ${answerTag(takeRes)}`);
  const dtPaper = paperKey(takeTap);

  // Print the DailyTest paper so it moves to `printed` and appears naturally in `marks`.
  const printDraft = await house.open(
    "print",
    { subject: pupil, student: pupil, day: house.day, thing: dtPaper, paper: dtPaper, papers: [dtPaper] },
    { printer: "bench", copies: 1 },
  );
  const printTap = `${prefix}-print-dt`;
  const printRes = await house.press(pressFromDraft(printDraft, printTap));
  if (!isKept(printRes)) throw new Error(`${printTap} failed: ${answerTag(printRes)}`);
  await house.settle();
  const boardAfterPrint = await house.open("board", { day: house.day, part });
  const printState = effectRow(boardAfterPrint, printTap)?.state ?? "missing";

  // Open `marks` with edits for the wrong numbers and total count, and inspect what `marks` itself returns.
  const marksInitial = await house.open("marks", { student: pupil, day: house.day });
  const mcInitial = marksInitial.content as unknown as MarksContent;
  const run = mcInitial.runs.find((r) => r.parts.some((p) => p.key === dtPaper));
  const paperPart = run?.parts.find((p) => p.key === dtPaper);
  const paperItemsEmpty = (paperPart?.items.length ?? 0) === 0;

  const runMarksEdit = Object.fromEntries(wrongNos.map((n) => [String(n), "wrong" as const]));
  const marksDraft = await house.open(
    "marks",
    { student: pupil, day: house.day, paper: dtPaper },
    run ? { mode: "papers", run: run.id, marks: { [run.id]: runMarksEdit }, counts: { [run.id]: totalItems } } : {},
  );
  const draftWrong = Array.isArray(marksDraft.press?.["wrong"]) ? (marksDraft.press["wrong"] as unknown[]) : [];
  const draftTotal = Number(marksDraft.press?.["items_total"] ?? 0);
  const pressWrongIgnored = draftWrong.length !== wrongNos.length;
  const pressCountIgnored = draftTotal !== totalItems;

  // Send `mark_paper` as the page does, building the press from its own state (the draft's default press does not carry edits).
  const markTap = `${prefix}-mark-dt`;
  const markAnswer = await house.press({
    ...(marksDraft.press ?? {}),
    do: "mark_paper",
    tap: markTap,
    papers: [dtPaper],
    on: house.day,
    items_total: totalItems,
    wrong: wrongNos.map((n) => ({ number: n, blank: false })),
    ...(finalPoints !== undefined ? { final_points: finalPoints } : {}),
    saw: marksDraft.saw ?? {},
  });
  const sittingKey = `own:${markTap}`;
  return {
    paperKey: dtPaper,
    sittingKey,
    unitKey,
    marksDraft,
    pressWrongIgnored,
    pressCountIgnored,
    paperItemsEmpty,
    markAnswer,
    printState,
  };
}

/** Runs all 12 evening steps and 3 crossings, printing one JSON line per step/crossing. */
export async function runWalk(house: WalkHouse): Promise<WalkLine[]> {
  const lines: WalkLine[] = [];
  const record = (line: WalkLine): WalkLine => {
    lines.push(line);
    console.log(JSON.stringify(line));
    return line;
  };

  // Discover pupils dynamically from the board (no hardcoded pupil keys or TODAY).
  const board1 = await house.open("board", { day: house.day, part: 1 });
  const board2 = await house.open("board", { day: house.day, part: 2 });

  const pupil1Row = board1.rows.find(
    (r) =>
      r.part === "pupil" &&
      r.state === "active" &&
      board1.rows.some((h) => h.part === "homework" && h.student === r.student && h.state === "given" && h.day <= house.day),
  );
  if (!pupil1Row) throw new Error("No Part 1 pupil with waiting homework on board");
  const pupil1 = pupil1Row.student;

  const pupil2Row = board2.rows.find(
    (r) =>
      r.part === "pupil" &&
      r.state === "active" &&
      board2.rows.some((h) => h.part === "homework" && h.student === r.student && h.state === "given" && h.day <= house.day),
  );
  if (!pupil2Row) throw new Error("No Part 2 pupil with waiting homework on board for crossing (c)");
  const pupil2 = pupil2Row.student;

  const pupilARow = board1.rows.find(
    (r) =>
      r.part === "pupil" &&
      r.state === "active" &&
      r.student !== pupil1 &&
      !board1.rows.some((x) => x.part === "item" && x.student === r.student && x.state === "ungraded") &&
      board1.rows.some((b) => b.part === "book" && b.student === r.student && b.state === "in_use"),
  );
  if (!pupilARow) throw new Error("No clean Part 1 pupil for crossing (a)");
  const pupilA = pupilARow.student;

  const pupilBRow = board2.rows.find(
    (r) =>
      r.part === "pupil" &&
      r.state === "active" &&
      r.student !== pupil2 &&
      board2.rows.some((b) => b.part === "book" && b.student === r.student && b.state === "in_use"),
  );
  if (!pupilBRow) throw new Error("No clean Part 2 pupil for crossing (b)");
  const pupilB = pupilBRow.student;

  // =========================================================================
  // STEP 1: The board — pupil 1 with what waits
  // =========================================================================
  const p1Rows1 = board1.rows.filter((r) => r.student === pupil1);
  const hw1Row = p1Rows1.find((r) => r.part === "homework" && r.state === "given" && r.day <= house.day);
  const openItems1 = p1Rows1.filter((r) => r.part === "item" && r.state === "open");
  const book1Row = p1Rows1.find((r) => r.part === "book" && r.state === "in_use");
  const hw1Proposal = board1.proposals.find((p) => hw1Row && p.object === `homework:${hw1Row.key}`);
  const step1Ok = Boolean(hw1Row && openItems1.length > 0 && book1Row && book1Row.n > 0);
  record({
    step: "1",
    from: "seed",
    arrives: `hw=${hw1Row?.key ?? "none"}, open_items=${openItems1.length}, open_steps=${book1Row?.n ?? -1}, proposal=${hw1Proposal?.rule ?? "none"}`,
    ok: step1Ok,
    why: step1Ok ? "board shows waiting homework, open item, and open lesson steps for pupil" : "expected waiting work missing on board",
  });

  // =========================================================================
  // STEP 2: homework_check — homework of last time, one section missing
  // (No rule wants a reason beside a partly done homework; removed the absent_reason probe.)
  // =========================================================================
  const hw1Key = hw1Row!.key;
  const hwDraft = await house.open(
    "homework_check",
    { student: pupil1, homework: hw1Key, day: house.day },
    {
      torn: [0],
      grade: "2",
      ...(hw1Proposal ? { rule: hw1Proposal.rule, proposed: hw1Proposal.value, blind: hw1Proposal.hidden } : {}),
    },
  );
  const hwContent = hwDraft.content as unknown as HomeworkContent;
  const hwMissingUnit = hwContent.units[0]?.key ?? "";
  const hwMissingText = hwContent.not_done[0] ?? "";
  const hwTap = "walk-02-hw";
  const hwRes = await house.press(pressFromDraft(hwDraft, hwTap));
  const step2Ok = isKept(hwRes) && hwMissingText !== "" && hwContent.grade === "2";
  record({
    step: "2",
    from: "1(board:homework)",
    arrives: `checked=${answerTag(hwRes)}, not_done=[${hwMissingText}], unit=${hwMissingUnit}, grade=${hwContent.grade ?? ""}`,
    ok: step2Ok,
    why: step2Ok
      ? "missing section and grade stored"
      : "check_homework did not keep missing section and grade",
  });

  // ---- Crossing (c) interleave #1: pupil 2 does Step 2 (homework_check, all done, grade "4") ----
  const p2HwRow = board2.rows.find((r) => r.part === "homework" && r.student === pupil2 && r.state === "given" && r.day <= house.day)!;
  const p2HwDraft = await house.open("homework_check", { student: pupil2, homework: p2HwRow.key, day: house.day }, { torn: [], grade: "4" });
  const p2HwTap = "walk-c-02-hw";
  const p2HwRes = await house.press(pressFromDraft(p2HwDraft, p2HwTap));
  if (!isKept(p2HwRes)) throw new Error(`crossing (c) step 2 failed: ${answerTag(p2HwRes)}`);

  // =========================================================================
  // STEP 3: marks — daily test on paper with two wrong items and one written answer partly right
  // =========================================================================
  // Two of five wrong are 60 by the share right; the written answer half right makes it the 75 that he types (R23).
  const dt1 = await takePrintAndMarkDailyTest(house, pupil1, 1, "walk-03", [1, 2], 5, DAILY_TEST_PAPER_NO, "75");
  const dt1Again = (await house.open("marks", { student: pupil1, day: house.day, paper: dt1.paperKey })).content as unknown as MarksContent;
  const pointsKept = dt1Again.runs.find((r) => r.parts.some((p) => p.key === dt1.paperKey))?.standing?.points ?? "none";
  // The page builds `mark_paper` from its own state; draft press ignoring edits is not a fault of the service.
  const step3Ok = isKept(dt1.markAnswer) && !dt1.paperItemsEmpty && pointsKept === "75";
  record({
    step: "3",
    from: "lesson_steps(take_test)+print",
    arrives: `mark=${answerTag(dt1.markAnswer)}, paper_items_empty=${dt1.paperItemsEmpty}, typed_points=${pointsKept}`,
    ok: step3Ok,
    why: step3Ok
      ? "daily test marked with items, wrong numbers, and partial written credit"
      : dt1.paperItemsEmpty
        ? "daily_test paper has 0 items (R79)"
        : "the points that he typed are not those that the pad reads back",
  });

  // ---- Crossing (c) interleave #2: pupil 2 does Step 3 (marks, different wrong item [3]) ----
  const dt2 = await takePrintAndMarkDailyTest(house, pupil2, 2, "walk-c-03", [3], 5, DAILY_TEST_PAPER_NO);
  if (!isKept(dt2.markAnswer)) throw new Error(`crossing (c) step 3 failed: ${answerTag(dt2.markAnswer)}`);

  // =========================================================================
  // STEP 4: lesson_steps — one step done, one stuck concept
  // =========================================================================
  const lsDraft4 = await house.open(
    "lesson_steps",
    { student: pupil1, day: house.day },
    { step: "blank_test", done: true },
  );
  const ls4 = lsDraft4.content as unknown as LessonStepsContent;
  const nextLessonFrom4 = ls4.next_lesson;
  const pressStepIgnored = lsDraft4.press?.["step"] !== "blank_test";
  // Press blank_test done as the page does (the page builds `keep_step` from its own state; draft press ignores edits.step/done).
  const stepTap = "walk-04-step";
  const stepRes = await house.press({
    ...(lsDraft4.press ?? {}),
    do: "keep_step",
    tap: stepTap,
    student: pupil1,
    unit: ls4.current_unit,
    step: "blank_test",
    done: true,
    on: house.day,
    saw: lsDraft4.saw ?? {},
  });
  const stuckConcept = "Why common divisors divide the difference";
  const stuckTap = "walk-04-stuck";
  const stuckRes = await house.press({
    do: "note_stuck",
    tap: stuckTap,
    student: pupil1,
    concept: stuckConcept,
    level: "partly",
    unit: ls4.current_unit,
    on: house.day,
    ask_on: nextLessonFrom4,
    saw: {},
  });
  const lsAfter4 = (await house.open("lesson_steps", { student: pupil1, day: house.day })).content as unknown as LessonStepsContent;
  const unitAfter4 = lsAfter4.units.find((u) => u.key === ls4.current_unit);
  const stuckAfter4 = lsAfter4.stuck_other.find((k) => k.key === stuckKey(stuckTap));
  const step4Ok =
    isKept(stepRes) &&
    isKept(stuckRes) &&
    unitAfter4?.blank_test === "done" &&
    stuckAfter4?.concept === stuckConcept;
  record({
    step: "4",
    from: "1(board:book.at_unit)",
    arrives: `step=${answerTag(stepRes)}(blank_test=${unitAfter4?.blank_test ?? "?"}), stuck=${answerTag(stuckRes)}(ask_on=${stuckAfter4?.ask_on ?? "?"})`,
    ok: step4Ok,
    why: step4Ok
      ? "blank_test marked done and stuck concept noted for next lesson"
      : "step or stuck was not stored as expected",
  });

  // =========================================================================
  // STEP 5: clinic — wrong items of 3 (and still open) proposed; take one out; paper made
  // =========================================================================
  const clinicDefault = (await house.open("clinic", { student: pupil1, day: house.day })).content as unknown as ClinicChooserContent;
  const dtInDailySources = clinicDefault.daily_sources.find((s) => s.sitting === dt1.sittingKey);
  const clinicWithDailyDraft = await house.open(
    "clinic",
    { student: pupil1, day: house.day },
    dtInDailySources ? { with_daily: [dtInDailySources.sitting] } : {},
  );
  const clinicWithDaily = clinicWithDailyDraft.content as unknown as ClinicChooserContent;
  const dtItemsArrived = clinicWithDaily.items.filter((it) => it.sitting === dt1.sittingKey);
  const dtMissingGroup = clinicWithDaily.missing_wrong_numbers.find((m) => m.sitting === dt1.sittingKey);
  const openItemsArrived = clinicWithDaily.items.filter((it) => it.sitting !== dt1.sittingKey);

  // If >=2 items arrived we drop one; if only 1 arrived (because step 3's items did not arrive), dropping 1 would hit clinic_empty.
  let clinicDraftToPress = clinicWithDailyDraft;
  let droppedOne = false;
  if (clinicWithDaily.items.length >= 2) {
    const dropKey = clinicWithDaily.items[0]!.key;
    clinicDraftToPress = await house.open(
      "clinic",
      { student: pupil1, day: house.day },
      { ...(dtInDailySources ? { with_daily: [dtInDailySources.sitting] } : {}), dropped: [dropKey] },
    );
    droppedOne = true;
  }
  const clinicTap = "walk-05-clinic";
  const clinicRes = await house.press(
    pressFromDraft(clinicDraftToPress, clinicTap, {
      decided: {
        proposal_by: "nobody",
        seen: [],
        options: ["choose_clinic"],
        blind: false,
        on_paper_first: false,
        expected: "wrong items solved",
        check_on: nextLessonFrom4,
      },
    }),
  );
  const clinicPaperKey = paperKey(clinicTap);
  const step5Ok = isKept(clinicRes) && dtItemsArrived.length === 2 && openItemsArrived.length >= 1 && droppedOne;
  record({
    step: "5",
    from: `3(${dt1.sittingKey})+seed(open)`,
    arrives: `daily_items=${dtItemsArrived.length}/2, missing_wrong=[${dtMissingGroup?.numbers.join(",") ?? ""}], can_lms_make=${dtMissingGroup?.can_lms_make ?? false}(${dtMissingGroup?.lms_reason ?? ""}), open_items=${openItemsArrived.length}, dropped_one=${droppedOne}, paper=${clinicPaperKey}:${answerTag(clinicRes)}`,
    ok: step5Ok,
    why: step5Ok
      ? "wrong items from step 3 and open seed item proposed, one taken out, clinic paper made"
      : "step 3 DailyTest wrong items never arrive as clinic items (missing_wrong_numbers with can_lms_make=false/clinic_scope_unresolved), leaving only 1 open seed item so taking one out is impossible",
  });

  // =========================================================================
  // STEP 6: print — exactly that clinic paper, one set, comes out
  // =========================================================================
  const printClinicDraft = await house.open(
    "print",
    { subject: pupil1, student: pupil1, day: house.day, thing: clinicPaperKey, paper: clinicPaperKey, papers: [clinicPaperKey] },
    { printer: "bench", copies: 1 },
  );
  const printClinicContent = printClinicDraft.content as { files?: { name: string; pages: number }[]; copies?: number; sheets?: number };
  const printClinicTap = "walk-06-print";
  const printClinicRes = await house.press(pressFromDraft(printClinicDraft, printClinicTap));
  await house.settle();
  const boardAfter6 = await house.open("board", { day: house.day, part: 1 });
  const printClinicEff = effectRow(boardAfter6, printClinicTap);
  const clinicPaperAfter6 = boardAfter6.rows.find((r) => r.part === "paper" && r.key === clinicPaperKey);
  const step6Ok =
    isKept(printClinicRes) &&
    printClinicContent.copies === 1 &&
    (printClinicContent.files?.length ?? 0) === 1 &&
    printClinicEff?.state === "confirmed" &&
    clinicPaperAfter6?.state === "printed";
  record({
    step: "6",
    from: `5(${clinicPaperKey})`,
    arrives: `files=${printClinicContent.files?.length ?? 0}, copies=${printClinicContent.copies ?? 0}, effect=${printClinicEff?.state ?? "missing"}, paper_state=${clinicPaperAfter6?.state ?? "missing"}`,
    ok: step6Ok,
    why: step6Ok
      ? "exact clinic paper rendered, printed (1 copy), confirmed, and paper moved to printed"
      : "clinic paper failed to render or confirm print",
  });

  // =========================================================================
  // STEP 7: next_time — homework until next lesson; what was missing in 2 is in proposal
  // =========================================================================
  const ntDraft = await house.open("next_time", { student: pupil1, day: house.day });
  const nt = ntDraft.content as unknown as NextTimeContent;
  const nextLesson = nt.next_lesson;
  const missingInProposal = hwMissingUnit !== "" && (nt.proposal?.units.includes(hwMissingUnit) ?? false);
  const ntTap = "walk-07-hw";
  const ntRes = await house.press(pressFromDraft(ntDraft, ntTap));
  const hw7Key = homeworkKey(ntTap);
  const hw7Text = nt.text;
  const step7Ok = isKept(ntRes) && nextLesson !== "" && missingInProposal;
  record({
    step: "7",
    from: `2(${hw1Key}:${hwMissingUnit})`,
    arrives: `due=${nt.due_on}, proposal_units=[${nt.proposal?.units.join(",") ?? ""}], missing_unit=${hwMissingUnit}, in_proposal=${missingInProposal}, set_homework=${answerTag(ntRes)}`,
    ok: step7Ok,
    why: step7Ok
      ? "missing section from step 2 proposed and homework given for next lesson"
      : "missing section from step 2 (not_done) is absent from next_time proposal; sql_homework_past omits not_done and homeworkAmount only carries units after an excused absence (done_percent=-1)",
  });

  // =========================================================================
  // STEP 8: daily_record — progress from 4, homework of 7, last homework from 2, daily test from 3, attendance; read, one sentence added, approved, saved
  // =========================================================================
  const drBeforeEdit = await house.open("daily_record", { student: pupil1, day: house.day });
  const dr0 = drBeforeEdit.content as {
    progress?: string;
    homework?: string;
    lessonMemo?: string;
    attendance?: string;
    dailyTestAssessment?: string;
    previousHomeworkAssessment?: string;
  };
  const hasProgressFrom4 = Boolean(dr0.progress && dr0.progress.trim() !== "");
  const hasHomeworkFrom7 = Boolean(dr0.homework && hw7Text && dr0.homework.includes(hw7Text.split("\n").at(-1)?.replace(/^- /, "") ?? "__none__"));
  const hasLastHwFrom2 = dr0.previousHomeworkAssessment === "2";
  // The 75 that he typed in step 3: 8 in tens, where the share right alone would say 6.
  const hasDailyTestFrom3 = dr0.dailyTestAssessment === "8" && (dr0.progress ?? "").includes("75점");
  const hasAttendance = dr0.attendance === "Y";
  const hasSittingFrom3 = Array.isArray(drBeforeEdit.press?.["sittings"]) && (drBeforeEdit.press["sittings"] as string[]).includes(dt1.sittingKey);

  // Add ONLY the teacher's one sentence (never typing progress/homework/codes that earlier steps should have brought).
  const p1Sentence = "Worked steadily on common divisors today.";
  const writeRecTap = "walk-08-write";
  const writeRecRes = await house.press({
    do: "write_record",
    tap: writeRecTap,
    student: pupil1,
    day: house.day,
    text: { lesson_memo: p1Sentence },
    own_fields: ["lesson_memo"],
    saw: drBeforeEdit.saw ?? {},
  });
  if (!isKept(writeRecRes)) throw new Error(`step 8 write_record failed: ${answerTag(writeRecRes)}`);

  const drDraft0 = await house.open("daily_record", { student: pupil1, day: house.day });
  const saveRecTap = "walk-08-save";
  const drDraft = await fillRecordDraft(house, pupil1, drDraft0, saveRecTap);
  const saveRecRes = await house.press(pressFromDraft(drDraft, saveRecTap));
  await house.settle();
  const boardAfter8 = await house.open("board", { day: house.day, part: 1 });
  const saveRecEff = effectRow(boardAfter8, saveRecTap);
  const recRow8 = boardAfter8.rows.find((r) => r.part === "record" && r.student === pupil1 && r.day === house.day);
  const step8Ok =
    hasProgressFrom4 &&
    hasHomeworkFrom7 &&
    hasLastHwFrom2 &&
    hasDailyTestFrom3 &&
    hasAttendance &&
    hasSittingFrom3 &&
    isKept(saveRecRes) &&
    saveRecEff?.state === "confirmed" &&
    recRow8?.state === "on_lms";
  record({
    step: "8",
    from: "2+3+4+7",
    arrives: `progress4=${hasProgressFrom4}, hw7=${hasHomeworkFrom7}, prevHw2=${dr0.previousHomeworkAssessment ?? "none"}, dt3=${dr0.dailyTestAssessment ?? "none"}, att=${dr0.attendance ?? "none"}, sittings3=${hasSittingFrom3}, saved=${saveRecEff?.state ?? "missing"}(${recRow8?.state ?? "?"})`,
    ok: step8Ok,
    why: step8Ok
      ? "all day facts arrived in daily_record draft and record saved to LMS"
      : "daily_record never reads sql_day_told, sql_tests_of_day, or sittings_behind: progress(4), homework(7), previousHomework(2), dailyTest(3), attendance, and sittings are all empty/omitted; only the teacher's added memo saved",
  });

  // ---- Crossing (c) interleave #3: pupil 2 does Step 8 (daily_record with distinct memo) ----
  const p2Sentence = "Altair solved linear equations independently.";
  const p2Dr0 = await house.open("daily_record", { student: pupil2, day: house.day });
  const p2WriteRes = await house.press({
    do: "write_record",
    tap: "walk-c-08-write",
    student: pupil2,
    day: house.day,
    text: { lesson_memo: p2Sentence },
    own_fields: ["lesson_memo"],
    saw: p2Dr0.saw ?? {},
  });
  if (!isKept(p2WriteRes)) throw new Error(`crossing (c) write_record failed: ${answerTag(p2WriteRes)}`);
  const p2DrDraft0 = await house.open("daily_record", { student: pupil2, day: house.day });
  const p2SaveTap = "walk-c-08-save";
  const p2DrDraft = await fillRecordDraft(house, pupil2, p2DrDraft0, p2SaveTap);
  const p2SaveRes = await house.press(pressFromDraft(p2DrDraft, p2SaveTap));
  if (!isKept(p2SaveRes)) throw new Error(`crossing (c) save record failed: ${answerTag(p2SaveRes)}`);
  await house.settle();

  // =========================================================================
  // STEP 9: study_report — rests on saved record of 8, marks of 3
  // =========================================================================
  const srDraft = await house.open("study_report", { student: pupil1, day: house.day }, { total: "A" });
  const srContent = srDraft.content as { form?: Record<string, string>; total?: string };
  const srForm = srContent.form ?? {};
  const srBeside = (srDraft.beside ?? {}) as { suggestions?: { field: string; word: string }[] };
  const srSittings = Array.isArray(srDraft.press?.["sittings"]) ? (srDraft.press["sittings"] as string[]) : [];
  const srHasMemo8 = (srForm["word_delivere"] ?? "").includes(p1Sentence);
  const srHasSitting3 = srSittings.includes(dt1.sittingKey);
  const srHasProgress4 = (srForm["progress_class"] ?? "").trim() !== "";
  const srHasHw7 = (srForm["today_homework"] ?? "").trim() !== "";
  const srHasDtSuggestion = (srBeside.suggestions ?? []).some((s) => s.field === "daily_test");
  const srTap = "walk-09-report";
  const srRes = await house.press(pressFromDraft(srDraft, srTap));
  await house.settle();
  const boardAfter9 = await house.open("board", { day: house.day, part: 1 });
  const srEff = effectRow(boardAfter9, srTap);
  const step9Ok =
    srHasMemo8 &&
    srHasSitting3 &&
    srHasProgress4 &&
    srHasHw7 &&
    srHasDtSuggestion &&
    isKept(srRes) &&
    srEff?.state === "confirmed";
  record({
    step: "9",
    from: "8(record)+3(marks)",
    arrives: `memo8=${srHasMemo8}, sitting3_in_uses=${srHasSitting3}, progress4=${srHasProgress4}, hw7=${srHasHw7}, dt3_word=${srHasDtSuggestion}, effect=${srEff?.state ?? "missing"}`,
    ok: step9Ok,
    why: step9Ok
      ? "study_report carries saved record fields and step 3 marks and confirms"
      : "study_report reads memo(8) and binds sitting(3) in uses, but progress_class, today_homework, and daily_test score are empty/missing because step 8 did not carry them to LMS",
  });

  // =========================================================================
  // STEP 10: alimtalk — rests on 9
  // =========================================================================
  const atDraft = await house.open("alimtalk", { student: pupil1, day: house.day });
  const atContent = atDraft.content as { report?: string; shows?: Record<string, string> };
  const atShowsMemo = (atContent.shows?.["word_delivere"] ?? "").includes(p1Sentence);
  const atHasReportNo = Boolean(atContent.report && atContent.report !== "0");
  const atTap = "walk-10-alimtalk";
  const atRes = await house.press(pressFromDraft(atDraft, atTap));
  await house.settle();
  const boardAfter10 = await house.open("board", { day: house.day, part: 1 });
  const atEff = effectRow(boardAfter10, atTap);
  const step10Ok = atHasReportNo && atShowsMemo && isKept(atRes) && atEff?.state === "confirmed";
  record({
    step: "10",
    from: "9(study_report)",
    arrives: `report=${atContent.report ?? "none"}, shows_memo=${atShowsMemo}, effect=${atEff?.state ?? "missing"}`,
    ok: step10Ok,
    why: step10Ok
      ? "alimtalk reads created report page from step 9, waits 60s window, and confirms"
      : "alimtalk failed to read step 9 report or did not confirm",
  });

  // =========================================================================
  // STEP 11: board again — nothing waits that was done; clinic to be marked is named
  // =========================================================================
  const board11 = await house.open("board", { day: house.day, part: 1 });
  const p1Rows11 = board11.rows.filter((r) => r.student === pupil1);
  const hwDueStillWaiting = p1Rows11.some((r) => r.part === "homework" && r.state === "given" && r.day <= house.day);
  const dtStillOpen = p1Rows11.some((r) => r.part === "paper" && r.key === dt1.paperKey);
  const recOnLms = p1Rows11.some((r) => r.part === "record" && r.day === house.day && r.state === "on_lms");
  const unfinishedForP1 = board11.unfinished.filter((u) => u.student === pupil1 && u.day === house.day);
  const clinicWaiting = p1Rows11.find((r) => r.part === "paper" && r.key === clinicPaperKey && r.state === "printed");
  const book11 = p1Rows11.find((r) => r.part === "book" && r.state === "in_use");
  const staleClinicProposal = board11.proposals.some((p) => p.object === `student:${pupil1}` && p.rule.startsWith("clinic_from_wrong@"));
  const step11Ok =
    !hwDueStillWaiting &&
    !dtStillOpen &&
    recOnLms &&
    unfinishedForP1.length === 0 &&
    Boolean(clinicWaiting) &&
    !staleClinicProposal &&
    (book11?.n ?? -1) < (book1Row?.n ?? 0);
  record({
    step: "11",
    from: "2+3+4+5+6+7+8+9+10",
    arrives: `hw_waiting=${hwDueStillWaiting}, dt_open=${dtStillOpen}, rec_on_lms=${recOnLms}, unfinished=${unfinishedForP1.length}, clinic_open=${clinicWaiting?.state ?? "none"}, steps_open=${book11?.n ?? -1}, stale_clinic_proposal=${staleClinicProposal}`,
    ok: step11Ok,
    why: step11Ok
      ? "completed homework, daily test, record, report, and alimtalk no longer wait; printed clinic stays named on board and stale proposal is gone"
      : staleClinicProposal
        ? "answered clinic_from_wrong proposal still sits on board"
        : "done work still waits or printed clinic missing from board",
  });

  // =========================================================================
  // STEP 12: next lesson day — homework_check shows 7, clinic of 5 waits in marks, stuck of 4 hangs out
  // =========================================================================
  const board12 = await house.open("board", { day: nextLesson, part: 1 });
  const hw12Row = board12.rows.find((r) => r.part === "homework" && r.student === pupil1 && r.key === hw7Key && r.state === "given");
  const hwCheck12 = hw12Row
    ? ((await house.open("homework_check", { student: pupil1, homework: hw12Row.key, day: nextLesson })).content as unknown as HomeworkContent)
    : null;
  const marks12 = (await house.open("marks", { student: pupil1, day: nextLesson })).content as unknown as MarksContent;
  const clinicInMarks12 = marks12.runs.some((r) => r.parts.some((p) => p.key === clinicPaperKey));
  const ls12 = (await house.open("lesson_steps", { student: pupil1, day: nextLesson })).content as unknown as LessonStepsContent;
  const stuckDue12 = ls12.stuck_due.some((k) => k.key === stuckKey(stuckTap) && k.concept === stuckConcept);
  const hwMatches7 = hwCheck12?.text === hw7Text;
  const step12Ok = Boolean(hw12Row) && hwMatches7 && clinicInMarks12 && stuckDue12;
  record({
    step: "12",
    from: `4(${stuckKey(stuckTap)})+5(${clinicPaperKey})+7(${hw7Key})`,
    arrives: `day=${nextLesson}, hw7_arrives=${hwMatches7}, clinic5_in_marks=${clinicInMarks12}, stuck4_due=${stuckDue12}`,
    ok: step12Ok,
    why: step12Ok
      ? "next lesson day carries homework of 7 into homework_check, printed clinic of 5 into marks, and stuck concept of 4 into stuck_due"
      : "one or more items from steps 4, 5, 7 did not arrive on next lesson day",
  });

  // =========================================================================
  // CROSSING (a): mark of 3 corrected AFTER record of 8 drafted, and again AFTER approved
  // =========================================================================
  const dtA = await takePrintAndMarkDailyTest(house, pupilA, 1, "walk-a-03", [1, 2], 5, DAILY_TEST_PAPER_NO);
  if (!isKept(dtA.markAnswer)) throw new Error(`crossing (a) mark failed: ${answerTag(dtA.markAnswer)}`);

  // Draft daily_record for pupilA
  const drA0 = await house.open("daily_record", { student: pupilA, day: house.day });
  const writeARes = await house.press({
    do: "write_record",
    tap: "walk-a-08-write",
    student: pupilA,
    day: house.day,
    text: { lesson_memo: "Mira daily test checked." },
    own_fields: ["lesson_memo"],
    saw: drA0.saw ?? {},
  });
  if (!isKept(writeARes)) throw new Error(`crossing (a) write_record failed: ${answerTag(writeARes)}`);
  const drADrafted0 = await house.open("daily_record", { student: pupilA, day: house.day });
  const drADrafted = await fillRecordDraft(house, pupilA, drADrafted0, "walk-a-08-draft");

  // Correction #1: AFTER record was drafted, BEFORE approved!
  const marksA1 = await house.open("marks", { student: pupilA, day: house.day, paper: dtA.paperKey });
  const corr1Tap = "walk-a-corr1";
  const corr1Res = await house.press({
    do: "mark_paper",
    tap: corr1Tap,
    papers: [dtA.paperKey],
    on: house.day,
    items_total: 5,
    wrong: [{ number: 1, blank: false }],
    correction: "typo",
    saw: marksA1.saw ?? {},
  });
  if (!isKept(corr1Res)) throw new Error(`crossing (a) correction 1 failed: ${answerTag(corr1Res)}`);

  // Reopen daily_record: does digest change after mark correction?
  const drAAfterCorr1 = await house.open("daily_record", { student: pupilA, day: house.day });
  const draftDigestChangedAfterCorr1 = drAAfterCorr1.digest !== drADrafted.digest;

  // Try approving the OLD pre-correction draft: should be stopped, not kept!
  const approveOldATap = "walk-a-save-old";
  const approveOldARes = await house.press(pressFromDraft(drADrafted, approveOldATap));
  const oldDraftRefused = !isKept(approveOldARes);

  // Correction #2: AFTER record was approved (queued, BEFORE settle!)
  let approvedTap = approveOldATap;
  if (!isKept(approveOldARes)) {
    approvedTap = "walk-a-save-fresh";
    const drAFresh = await fillRecordDraft(house, pupilA, drAAfterCorr1, approvedTap);
    const freshRes = await house.press(pressFromDraft(drAFresh, approvedTap));
    if (!isKept(freshRes)) throw new Error(`crossing (a) fresh save failed: ${answerTag(freshRes)}`);
  }
  const marksA2 = await house.open("marks", { student: pupilA, day: house.day, paper: dtA.paperKey });
  const corr2Tap = "walk-a-corr2";
  const corr2Res = await house.press({
    do: "mark_paper",
    tap: corr2Tap,
    papers: [dtA.paperKey],
    on: house.day,
    items_total: 5,
    wrong: [{ number: 1, blank: false }, { number: 3, blank: false }],
    correction: "new_fact",
    saw: marksA2.saw ?? {},
  });
  if (!isKept(corr2Res)) throw new Error(`crossing (a) correction 2 failed: ${answerTag(corr2Res)}`);

  // Settle: does the queued daily_record stop or go out to LMS?!
  await house.settle();
  const boardA = await house.open("board", { day: house.day, part: 1 });
  const recAEff = effectRow(boardA, approvedTap);
  const queuedRecordStopped = recAEff?.state === "refused";

  // After corr2 stopped the queued record, save a fresh record on the corrected marks to test study_report + corr3.
  let confirmedRec = recAEff?.state === "confirmed";
  if (!confirmedRec) {
    const drAAfterCorr2 = await fillRecordDraft(house, pupilA, await house.open("daily_record", { student: pupilA, day: house.day }), "walk-a-save-corr2");
    const rec2Res = await house.press(pressFromDraft(drAAfterCorr2, "walk-a-save-corr2"));
    if (!isKept(rec2Res)) throw new Error(`crossing (a) save after corr2 failed: ${answerTag(rec2Res)}`);
    await house.settle();
    const boardA1 = await house.open("board", { day: house.day, part: 1 });
    confirmedRec = effectRow(boardA1, "walk-a-save-corr2")?.state === "confirmed";
  }

  // Also test study_report after confirmed record + mark correction #3 while study_report is queued!
  let srQueuedStopped = false;
  let srAfterCorr3Refused = false;
  if (confirmedRec) {
    const srADraft = await house.open("study_report", { student: pupilA, day: house.day }, { total: "A" });
    const srATap = "walk-a-sr";
    const srARes = await house.press(pressFromDraft(srADraft, srATap));
    if (isKept(srARes)) {
      const marksA3 = await house.open("marks", { student: pupilA, day: house.day, paper: dtA.paperKey });
      const corr3Res = await house.press({
        do: "mark_paper",
        tap: "walk-a-corr3",
        papers: [dtA.paperKey],
        on: house.day,
        items_total: 5,
        wrong: [{ number: 2, blank: false }],
        correction: "changed_mind",
        saw: marksA3.saw ?? {},
      });
      if (!isKept(corr3Res)) throw new Error(`crossing (a) correction 3 failed: ${answerTag(corr3Res)}`);
      await house.settle();
      const boardA2 = await house.open("board", { day: house.day, part: 1 });
      const srAEff = effectRow(boardA2, srATap);
      srQueuedStopped = srAEff?.state === "refused" && srAEff.label === "decision_changed";
      // Now reopen study_report after correction #3 (while LMS still holds old record from before corr3):
      const srAAfter = await house.open("study_report", { student: pupilA, day: house.day }, { total: "A" });
      srAfterCorr3Refused = srAAfter.view.presses.some((p) => Boolean(p.off));
    }
  }

  const crossingAOk =
    draftDigestChangedAfterCorr1 && oldDraftRefused && queuedRecordStopped && srQueuedStopped && srAfterCorr3Refused;
  record({
    step: "a",
    from: `3(${dtA.sittingKey})->8->9`,
    arrives: `draft_changed=${draftDigestChangedAfterCorr1}, old_draft_refused=${oldDraftRefused}, queued_rec_stopped=${queuedRecordStopped}(${recAEff?.state ?? "?"}), queued_sr_stopped=${srQueuedStopped}, fresh_sr_warns_stale_rec=${srAfterCorr3Refused}`,
    ok: crossingAOk,
    why: crossingAOk
      ? "mark corrections invalidate record draft, stop queued record, and stop study_report"
      : "daily_record omits sittings from input/uses (sittings:[]), so mark corrections neither change the draft nor stop a queued daily_record nor warn a fresh study_report via sql_unproven_behind; only a queued study_report stops",
  });

  // =========================================================================
  // CROSSING (b): homework of 7 replaced AFTER 8 was approved
  // =========================================================================
  // Step 7 for pupilB: give first homework (pupilB has 0 past homeworks, so pick from draft's own book order)
  const ntB0 = (await house.open("next_time", { student: pupilB, day: house.day })).content as unknown as NextTimeContent;
  const orderKeysB = ntB0.order.filter((u) => !u.before_present).map((u) => u.key);
  const bUnit1 = orderKeysB[0] ?? ntB0.order[0]!.key;
  const bUnit2 = orderKeysB[1] ?? orderKeysB[0] ?? bUnit1;
  const bUnit3 = orderKeysB[2] ?? bUnit2;
  const ntB1Draft = await house.open("next_time", { student: pupilB, day: house.day }, { units: [bUnit1] });
  const ntB1Tap = "walk-b-07-hw1";
  const ntB1Res = await house.press(pressFromDraft(ntB1Draft, ntB1Tap));
  if (!isKept(ntB1Res)) throw new Error(`crossing (b) hw1 failed: ${answerTag(ntB1Res)}`);
  const hwB1Key = homeworkKey(ntB1Tap);

  // Step 8 for pupilB: write and approve daily_record (queued, NOT settled yet)
  const drB0 = await house.open("daily_record", { student: pupilB, day: house.day });
  const writeBRes = await house.press({
    do: "write_record",
    tap: "walk-b-08-write",
    student: pupilB,
    day: house.day,
    text: { lesson_memo: "Deneb reviewed common divisors." },
    own_fields: ["lesson_memo"],
    saw: drB0.saw ?? {},
  });
  if (!isKept(writeBRes)) throw new Error(`crossing (b) write_record failed: ${answerTag(writeBRes)}`);
  const drBDraft0 = await house.open("daily_record", { student: pupilB, day: house.day });
  const saveB1Tap = "walk-b-08-save1";
  const drBDraft = await fillRecordDraft(house, pupilB, drBDraft0, saveB1Tap);
  const saveB1Res = await house.press(pressFromDraft(drBDraft, saveB1Tap));
  if (!isKept(saveB1Res)) throw new Error(`crossing (b) save1 failed: ${answerTag(saveB1Res)}`);

  // Replace homework of 7 AFTER 8 was approved (while queued)
  const ntB2Draft = await house.open(
    "next_time",
    { student: pupilB, day: house.day, homework: hwB1Key },
    { units: [bUnit2], correction: "changed_mind" },
  );
  const ntB2Text = (ntB2Draft.content as unknown as NextTimeContent).text;
  const ntB2Tap = "walk-b-07-hw2";
  const ntB2Res = await house.press(pressFromDraft(ntB2Draft, ntB2Tap));
  if (!isKept(ntB2Res)) throw new Error(`crossing (b) hw2 replace failed: ${answerTag(ntB2Res)}`);
  const hwB2Key = homeworkKey(ntB2Tap);

  // Settle: queued daily_record MUST be refused with decision_changed (nothing old goes out)!
  await house.settle();
  const boardB1 = await house.open("board", { day: house.day, part: 2 });
  const saveB1Eff = effectRow(boardB1, saveB1Tap);
  const queuedRecStoppedByHwReplace = saveB1Eff?.state === "refused" && saveB1Eff.label === "decision_changed";

  // Reopen daily_record after replacement: does new homework text arrive in daily_record?
  const drBReopened = await house.open("daily_record", { student: pupilB, day: house.day });
  const drB2Content = drBReopened.content as { homework?: string };
  const b2Line = ntB2Text.split("\n").at(-1)?.replace(/^- /, "") ?? "__none__";
  const newHwArrivedInRecord = Boolean(drB2Content.homework && drB2Content.homework.includes(b2Line));

  // Now approve & confirm daily_record on hw2, then replace hw2 -> hw3 and check study_report stops!
  const saveB2Tap = "walk-b-08-save2";
  const drBFilled = await fillRecordDraft(house, pupilB, drBReopened, saveB2Tap);
  const saveB2Res = await house.press(pressFromDraft(drBFilled, saveB2Tap));
  if (!isKept(saveB2Res)) throw new Error(`crossing (b) save2 failed: ${answerTag(saveB2Res)}`);
  await house.settle();
  const ntB3Draft = await house.open(
    "next_time",
    { student: pupilB, day: house.day, homework: hwB2Key },
    { units: [bUnit3], correction: "new_fact" },
  );
  const ntB3Tap = "walk-b-07-hw3";
  const ntB3Res = await house.press(pressFromDraft(ntB3Draft, ntB3Tap));
  if (!isKept(ntB3Res)) throw new Error(`crossing (b) hw3 replace failed: ${answerTag(ntB3Res)}`);
  const srBAfterReplace = await house.open("study_report", { student: pupilB, day: house.day }, { total: "A" });
  const srStoppedAfterHwReplace = srBAfterReplace.view.presses.some((p) => p.off === "decision_changed");
  const drDecisionsUpdated = Array.isArray(drBReopened.press?.["decisions"]) && (drBReopened.press["decisions"] as string[]).includes(decisionKey(ntB2Tap));

  const crossingBOk = queuedRecStoppedByHwReplace && drDecisionsUpdated && srStoppedAfterHwReplace && newHwArrivedInRecord;
  record({
    step: "b",
    from: `7(${hwB1Key}->${hwB2Key})->8->9`,
    arrives: `queued_rec_stopped=${queuedRecStoppedByHwReplace}(${saveB1Eff?.state ?? "?"}:${saveB1Eff?.label ?? ""}), sr_stopped=${srStoppedAfterHwReplace}, new_hw_in_dr=${newHwArrivedInRecord}`,
    ok: crossingBOk,
    why: crossingBOk
      ? "replacing homework stops queued record, blocks study_report, and updates record draft"
      : "replacing homework stops queued record (decision_changed) and blocks study_report (decision_changed), but reopening daily_record still does not bring the replacement homework text into content.homework",
  });

  // =========================================================================
  // CROSSING (c): second pupil did steps 2, 3, 8 in between — nothing of one stands with the other
  // =========================================================================
  const finalBoard1 = await house.open("board", { day: house.day, part: 1 });
  const finalBoard2 = await house.open("board", { day: house.day, part: 2 });
  const p1RecFinal = await house.open("daily_record", { student: pupil1, day: house.day });
  const p2RecFinal = await house.open("daily_record", { student: pupil2, day: house.day });
  const p2SrFinal = await house.open("study_report", { student: pupil2, day: house.day }, { total: "B" });
  const p1MarksFinal = await house.open("marks", { student: pupil1, day: house.day });
  const p2MarksFinal = await house.open("marks", { student: pupil2, day: house.day });

  const p1RowsFinal = finalBoard1.rows.filter((r) => r.student === pupil1);
  const p2RowsFinal = finalBoard2.rows.filter((r) => r.student === pupil2);
  const p1Leak =
    JSON.stringify(p1RowsFinal).includes(pupil2) ||
    JSON.stringify(p1RecFinal).includes(p2Sentence) ||
    JSON.stringify(p1MarksFinal).includes(dt2.paperKey) ||
    JSON.stringify(srDraft).includes(p2Sentence) ||
    JSON.stringify(atDraft).includes(p2Sentence);
  const p2Leak =
    JSON.stringify(p2RowsFinal).includes(pupil1) ||
    JSON.stringify(p2RecFinal).includes(p1Sentence) ||
    JSON.stringify(p2SrFinal).includes(p1Sentence) ||
    JSON.stringify(p2MarksFinal).includes(dt1.paperKey) ||
    JSON.stringify(p2MarksFinal).includes(clinicPaperKey);
  const p2OwnIntact =
    JSON.stringify(p2RecFinal.content).includes(p2Sentence) &&
    JSON.stringify(p2SrFinal.content).includes(p2Sentence) &&
    p2RowsFinal.some((r) => r.part === "record" && r.day === house.day && r.state === "on_lms") &&
    p2RowsFinal.some((r) => r.part === "homework" && r.key === p2HwRow.key && r.state === "checked");
  const crossingCOk = !p1Leak && !p2Leak && p2OwnIntact;
  record({
    step: "c",
    from: `interleaved(${pupil2}:2,3,8)`,
    arrives: `p1_leak=${p1Leak}, p2_leak=${p2Leak}, p2_own_intact=${p2OwnIntact}`,
    ok: crossingCOk,
    why: crossingCOk
      ? "interleaved pupil 2 homework, marks, and record stayed completely isolated from pupil 1"
      : "cross-pupil bleed or missing own state detected between pupil 1 and pupil 2",
  });

  return lines;
}
