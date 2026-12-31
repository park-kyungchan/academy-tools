/**
 * JOIN1 integration test: opens every kind in FACES once on ONE InventedClass
 * one after the other, gives one press in each, and confirms single press
 * ownership and that no part harms or overwrites another part's state.
 */
import { expect, test } from "bun:test";
import { EXAM, HOMEWORK, itemKey, PUPILS, SITTINGS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { JOBS } from "../../contract/job/registry.ts";
import { jobAnswer } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import { FACES, exampleOf } from "../faces.ts";
import { inventedBoard } from "../invented/make.ts";
import { InventedClass } from "../transport/invented.ts";

const NOW = "2027-01-11T09:00:00Z";
const base = (tap: string) => ({ tap, at: NOW, device: "pc" as const, saw: {} as Record<string, string> });
const said = {
  proposal_by: "nobody" as const,
  seen: [],
  options: ["done", "open"],
  blind: false,
  on_paper_first: false,
  expected: "first tries right later",
  check_on: "2027-02-22",
};

test("JOIN1 every face opens and takes one press on one InventedClass without harming other parts", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf, () => NOW, JOBS);

  // Sanity: all 15 built faces are present.
  expect(FACES.map((f) => f.kind)).toHaveLength(16);

  // Direct ownership checks on InventedJobs: keep_note and leave_out(paper) must belong elsewhere.
  expect(
    page.jobs.answer({ ...base("j-own-note"), do: "keep_note", kind: "talk", way: "spoken", text: "No pupil" } as Press),
  ).toBeNull();
  expect(
    page.jobs.answer({
      ...base("j-own-leave-paper"),
      do: "leave_out",
      what: "paper",
      object: "c-try",
      student: PUPILS.mira.key,
      on: TODAY,
      in_force: true,
    }),
  ).toBeNull();
  // keep_note without pupil through InventedClass must be refused by #onTheWayPress.
  expect(
    page.answer({ ...base("j-note-no-pupil"), do: "keep_note", kind: "talk", way: "spoken", text: "No pupil" } as Press),
  ).toMatchObject({ is: "refused", code: "talk_needs_pupil" });

  // Open every gate so approval/effect presses can be exercised.
  for (const kind of ["daily_record", "print", "study_report", "alimtalk"] as const) page.jobs.open(kind);

  const inputs: Record<string, Record<string, unknown>> = {
    homework_check: { student: PUPILS.vega.key, homework: HOMEWORK.vega, day: TODAY },
    daily_record: { student: PUPILS.vega.key, lms: PUPILS.vega.lms, day: TODAY, first_day: false },
    clinic: { student: PUPILS.mira.key, day: TODAY },
    print: { subject: "class:one", day: TODAY, thing: "j-print" },
    study_report: { student: PUPILS.vega.key, lms: PUPILS.vega.lms, day: TODAY, sittings: [] },
    alimtalk: { student: PUPILS.vega.key, lms: PUPILS.vega.lms, day: TODAY, sittings: [] },
    exam_paper: { paper: EXAM, day: TODAY, group: "Part 1" },
    cism: { teacher: TEACHER, week: TODAY },
    counselling: { student: PUPILS.altair.key, day: "2027-01-12" },
    book_report: { report: "p-invented-5|ZZ02", student: PUPILS.deneb.key, day: TODAY },
    lesson_steps: { student: PUPILS.altair.key, day: TODAY },
    marks: { student: PUPILS.vega.key, day: TODAY, paper: "c-daily-1" },
    week_list: { day: TODAY },
    on_the_way: { student: PUPILS.mira.key, day: TODAY },
    pupil_card: { student: PUPILS.vega.key, day: TODAY },
    next_time: { student: PUPILS.altair.key, day: TODAY },
  };

  // 1. Open every face in FACES once and verify valid jobAnswer (no threw / no fallback example).
  const drafts = new Map<string, ReturnType<typeof jobAnswer.parse>>();
  for (const f of FACES) {
    const edits = f.kind === "study_report" ? { total: "A" } : f.kind === "print" ? { printer: "bench" } : {};
    const shown = await page.job(f.kind, { input: inputs[f.kind] ?? {}, edits, size: "pc" });
    expect(shown.example).toBe(false);
    expect(shown.answer).toBeDefined();
    drafts.set(f.kind, jobAnswer.parse(shown.answer));
  }

  // 2. Give one press in each of the 15 faces on the SAME InventedClass.
  const hwObj = `homework:${HOMEWORK.vega}`;
  expect(
    page.answer({
      ...base("j-hw-1"),
      saw: { [hwObj]: page.revisionOf(hwObj) },
      do: "check_homework",
      homework: HOMEWORK.vega,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    }),
  ).toMatchObject({ is: "kept" });
  expect(
    page.answer({
      ...base("j-hw-back"),
      saw: { [hwObj]: page.revisionOf(hwObj) },
      do: "uncheck_homework",
      homework: HOMEWORK.vega,
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-rec-1"),
      do: "write_record",
      student: PUPILS.vega.key,
      day: TODAY,
      text: { progress: "Prime factors step 2", homework: "- step 2", lesson_memo: "", attendance: "Y" },
      own_fields: ["progress", "homework"],
    }),
  ).toMatchObject({ is: "kept" });
  // [Save] of the record, for exactly what the draft shows after his typing.
  const recordDraft = (await page.job("daily_record", { input: inputs["daily_record"]!, edits: {}, size: "pc" })).answer!;
  expect(recordDraft.content).toMatchObject({ progress: "- Prime factors step 2", homework: "- step 2" });
  expect(
    page.answer({ ...base("j-rec-2"), ...recordDraft.press, saw: recordDraft.saw, pages_shown: recordDraft.view.pages.length, decided: said } as unknown as Press),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-clinic-1"),
      do: "choose_clinic",
      decided: said,
      student: PUPILS.mira.key,
      kind: "similar_items",
      occasion: "weak_concept",
      title: "Joined clinic",
      sources: [SITTINGS.mira_mid],
      items: [itemKey(11)],
      types: [],
      dropped: [],
      on: TODAY,
    }),
  ).toMatchObject({ is: "kept" });

  // leave_out(paper) goes through InventedClinic and waives c-try.
  expect(
    page.answer({
      ...base("j-clinic-leave"),
      do: "leave_out",
      what: "paper",
      object: "c-try",
      student: PUPILS.mira.key,
      on: TODAY,
      in_force: true,
    }),
  ).toMatchObject({ is: "kept" });

  // Non-paper leave_out goes through InventedJobs.
  expect(
    page.answer({
      ...base("j-leave-report"),
      do: "leave_out",
      what: "report",
      object: "r-joined-1",
      student: PUPILS.mira.key,
      on: TODAY,
      in_force: true,
    }),
  ).toMatchObject({ is: "kept" });

  const printDraft = drafts.get("print")!;
  expect(
    page.answer({
      ...base("j-print-1"),
      do: "request_effect",
      kind: "print",
      subject: "class:one",
      day: TODAY,
      thing: "j-print",
      recipient: printDraft.recipient || "printer:bench",
      content: printDraft.content,
      digest: printDraft.digest,
      base: printDraft.base,
      pages_shown: 1,
      papers: [],
      sheets_total: 2,
    }),
  ).toMatchObject({ is: "kept" });

  const reportDraft = drafts.get("study_report")!;
  expect(
    page.answer({
      ...base("j-sr-1"),
      do: "approve_text",
      kind: "study_report",
      subject: PUPILS.vega.key,
      student: PUPILS.vega.key,
      day: TODAY,
      recipient: reportDraft.recipient,
      content: reportDraft.content,
      digest: reportDraft.digest,
      base: reportDraft.base,
      pages_shown: 1,
      decided: said,
      decisions: [],
      sittings: [],
    }),
  ).toMatchObject({ is: "kept" });

  const alimDraft = drafts.get("alimtalk")!;
  expect(
    page.answer({
      ...base("j-alim-1"),
      do: "approve_text",
      kind: "alimtalk",
      subject: PUPILS.vega.key,
      student: PUPILS.vega.key,
      day: TODAY,
      recipient: alimDraft.recipient,
      content: alimDraft.content,
      digest: alimDraft.digest,
      base: alimDraft.base,
      pages_shown: 1,
      decided: said,
      decisions: [],
      sittings: [],
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-exam-1"),
      do: "set_exam_slot",
      paper: EXAM,
      number: 24,
      candidates: [itemKey(24)],
      item: itemKey(24),
      meant_to_catch: "Joined check",
      expected_percent: 60,
      purpose_by: "nobody",
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-cism-1"),
      do: "write_cism",
      week: TODAY,
      fields: [{ field: "i_1", before: "", proposal: "", text: "Joined weekly note", evidence: [] }],
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-talk-1"),
      do: "keep_counselling",
      student: PUPILS.altair.key,
      day: "2027-01-12",
      step: "result",
      text: "Joined talk result",
      left: [],
      closes: [],
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-book-1"),
      do: "move_book_report",
      book_report: "p-invented-5|ZZ02",
      state: "held_back",
      on: TODAY,
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-step-1"),
      do: "keep_step",
      student: PUPILS.altair.key,
      unit: "ZZ01|12",
      step: "preview",
      done: true,
      on: TODAY,
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-mark-1"),
      do: "mark_paper",
      student: PUPILS.vega.key,
      papers: ["c-daily-1"],
      items_total: 4,
      wrong: [],
      on: TODAY,
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-wl-1"),
      do: "record_outcome",
      decision: "d-invented-done-1",
      verdict: "held",
      evidence: [],
      excused: false,
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-otw-1"),
      do: "keep_note",
      student: PUPILS.mira.key,
      kind: "talk",
      way: "spoken",
      text: "Joined field note",
    }),
  ).toMatchObject({ is: "kept" });

  expect(
    page.answer({
      ...base("j-card-1"),
      do: "set_exception",
      student: PUPILS.vega.key,
      about: "daily_test_advanced",
      text: "No advanced DailyTest",
    }),
  ).toMatchObject({ is: "kept" });
  const nextDraft = drafts.get("next_time")!;
  expect(page.answer({ ...base("j-next-1"), ...nextDraft.press, saw: nextDraft.saw } as unknown as Press)).toMatchObject({ is: "kept" });

  // 3. Re-read affected faces and verify no part harmed another part's state.
  const hwAfter = await page.job("homework_check", { input: inputs["homework_check"]!, edits: {}, size: "pc" });
  expect((hwAfter.answer?.content as { state?: string; standing_state?: string }).state).toBe("given");
  expect((hwAfter.answer?.content as { standing_state?: string }).standing_state).toBeUndefined();

  const recordAfter = await page.job("daily_record", { input: inputs["daily_record"]!, edits: {}, size: "pc" });
  expect(recordAfter.answer?.content).toMatchObject({ progress: "- Prime factors step 2", homework: "- step 2" });
  expect([...page.jobs.lines.values()].filter((l) => l.kind === "daily_record").map((l) => [l.subject, l.state])).toEqual([[PUPILS.vega.key, "queued"]]);

  const nextAfter = await page.job("next_time", { input: inputs["next_time"]!, edits: {}, size: "pc" });
  expect((nextAfter.answer?.content as { existing?: { due_on: string } | null }).existing?.due_on).toBe((nextDraft.press as { due_on?: string }).due_on);

  const examAfter = await page.job("exam_paper", { input: inputs["exam_paper"]!, edits: {}, size: "pc" });
  const examBlocks = (examAfter.answer?.view.pages ?? []).flatMap((p) => p.blocks);
  const slotsBlock = examBlocks.find((b) => b.is === "list" && b.word === "ep_slots_detail");
  expect(slotsBlock && slotsBlock.is === "list" ? slotsBlock.lines.length : 0).toBe(24);
  expect(slotsBlock && slotsBlock.is === "list" ? slotsBlock.lines[23]?.text : "").toBe("Joined check");

  const cismAfter = await page.job("cism", { input: inputs["cism"]!, edits: {}, size: "pc" });
  expect(JSON.stringify(cismAfter.answer?.content)).toContain("Joined weekly note");

  const talkAfter = await page.job("counselling", { input: inputs["counselling"]!, edits: {}, size: "pc" });
  expect(JSON.stringify(talkAfter.answer?.content)).toContain("Joined talk result");

  const bookAfter = await page.job("book_report", { input: inputs["book_report"]!, edits: {}, size: "pc" });
  expect(JSON.stringify(bookAfter.answer?.view)).toContain("held_back");

  const wlAfter = await page.job("week_list", { input: inputs["week_list"]!, edits: {}, size: "pc" });
  expect(JSON.stringify(wlAfter.answer?.content)).not.toContain("d-invented-done-1\"}]"); // moved from due -> week
  expect(JSON.stringify(wlAfter.answer?.content)).toContain("d-invented-done-1");

  const otwAfter = await page.job("on_the_way", { input: inputs["on_the_way"]!, edits: {}, size: "pc" });
  expect(JSON.stringify(otwAfter.answer?.content)).toContain("Joined field note");

  const cardAfter = await page.job("pupil_card", { input: inputs["pupil_card"]!, edits: {}, size: "pc" });
  expect((cardAfter.answer?.content as { exceptions?: { about: string }[] }).exceptions?.map((x) => x.about)).toContain("daily_test_advanced");

  const clinicAfter = await page.job("clinic", { input: inputs["clinic"]!, edits: {}, size: "pc" });
  const clinicStanding = (clinicAfter.answer?.content as { standing?: { paper: string; standing: string }[] }).standing ?? [];
  expect(clinicStanding.some((s) => s.paper === "c-try")).toBe(false); // waived by leave_out(paper)
  expect(page.jobs.beside.left_out.some((x) => x.what === "paper" && x.object === "c-try")).toBe(true);
  expect(page.jobs.beside.left_out.some((x) => x.what === "report" && x.object === "r-joined-1")).toBe(true);
});
