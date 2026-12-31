/**
 * K14: contract holes found from outside (marks 6 & 7, book_report 1, 8, 9 & hold_back/hand_in, on_the_way 5, 6 & 10).
 * Each test reproduces its hole red first, then stays green after the fix.
 */
import { expect, test } from "bun:test";
import { approvalDigest } from "../effect/approval.ts";
import { EXAM, itemKey, PUPILS, SEED_TIME, SITTINGS, TODAY } from "../invented/class.ts";
import type { PlannedPress } from "../invented/day.ts";
import { answerKey, paperKey, storeRef as ref, studentBookKey } from "../keys.ts";
import { jobOf } from "../job/registry.ts";
import { fromResults } from "../store/from-results.ts";
import { fillInput } from "../../service/inputs.ts";
import type { Store } from "../../service/store.ts";
import { Rig } from "./rig.ts";

let n = 0;
const send = (
  rig: Rig,
  p: Record<string, unknown>,
  sees: string[] = [],
  draft?: Parameters<Rig["send"]>[2],
) => rig.send({ tap: `tap-k14-${++n}`, device: "pc", ...p } as unknown as PlannedPress, sees, draft);

const codeOf = (a: ReturnType<typeof send>): string =>
  a.is === "kept" ? "kept" : a.is === "refused" || a.is === "question" || a.is === "aside" ? a.code : a.is;

const JUDGED = { proposal_by: "nobody", seen: [], options: ["ok"], blind: false, on_paper_first: false, expected: "checked", check_on: TODAY };

function makeClinicPaper(rig: Rig, tag: string, student: string, items: string[]): string {
  const chosen = send(rig, {
    do: "choose_clinic",
    tap: `k14-cl-${tag}`,
    decided: JUDGED,
    student,
    kind: "similar_items",
    occasion: "book_or_lesson",
    title: `Clinic ${tag}`,
    sources: [],
    section: "ZZ01|12|1",
    items,
    types: [],
    dropped: [],
    on: TODAY,
  });
  expect(codeOf(chosen)).toBe("kept");
  const pKey = paperKey(`k14-cl-${tag}`);
  rig.keep({
    action_type: "move_paper",
    parameters: { this: ref("paper", pKey), state: "printed", first_no: 1 },
  });
  return pKey;
}

function prepareSeededExam(rig: Rig): void {
  expect(codeOf(send(rig, {
    do: "set_exam_slot",
    paper: EXAM,
    number: 3,
    candidates: [itemKey(23), itemKey(26)],
    item: itemKey(23),
    meant_to_catch: "Sign error",
    expected_percent: 65,
  }, [`paper:${EXAM}`, `exam_slot:${EXAM}|3`]))).toBe("kept");
  expect(codeOf(send(rig, {
    do: "choose_exam_items",
    decided: JUDGED,
    paper: EXAM,
    items: [itemKey(21), itemKey(22), itemKey(23)],
  }, [`paper:${EXAM}`]))).toBe("kept");
  rig.keep({ action_type: "move_paper", parameters: { this: ref("paper", EXAM), state: "printed" } });
}

test("K14.1 marks 7: waived paper refuses mark_paper, mark_answers, and record_sitting; LMS reading stays a fact", () => {
  const rig = new Rig();
  const pWaived = makeClinicPaper(rig, "waiv", PUPILS.vega.key, [itemKey(14), itemKey(15)]);
  expect(codeOf(send(rig, {
    do: "leave_out",
    what: "paper",
    object: pWaived,
    student: PUPILS.vega.key,
    on: TODAY,
    in_force: true,
  }, [`paper:${pWaived}`, `left_out:paper|${pWaived}`]))).toBe("kept");
  expect(rig.store.get("paper", pWaived)?.props["state"]).toBe("waived");

  // mark_paper on waived paper must refuse by name and create no sitting.
  expect(codeOf(send(rig, {
    do: "mark_paper",
    papers: [pWaived],
    on: TODAY,
    items_total: 2,
    wrong: [{ number: 1, item: itemKey(14), blank: false }],
  }, [`paper:${pWaived}`]))).toBe("paper_waived");
  expect(rig.store.fn("sql_sittings_of_paper", { paper: pWaived, student: PUPILS.vega.key })).toEqual([]);

  // Direct store action record_sitting on waived paper must refuse paper_waived.
  const direct = rig.store.batch({
    request_id: "k14-direct-waived",
    actions: [{
      request_id: "1",
      action_type: "record_sitting",
      parameters: {
        this: ref("sitting", "own:k14-waived"),
        student: ref("student", PUPILS.vega.key),
        label: "Waived",
        kind: "clinic",
        source: "paper",
        paper: ref("paper", pWaived),
        date_state: "known",
        taken_on: TODAY,
        read_at: SEED_TIME,
        try_state: "first",
        items_total: 2,
        items_wrong: 0,
        grading: "graded",
        teacher: ref("teacher", "t-1"),
        device: "pc",
        tapped_at: SEED_TIME,
      },
    }],
  }, SEED_TIME);
  expect(direct.ok).toBe(false);
  if (!direct.ok) expect(direct.failed).toContain("paper_waived");

  // mark_answers on an LMS sitting tied to a paper that was later waived must refuse paper_waived.
  const sit = "lms:994000000001";
  const a1 = answerKey(sit, 1);
  const pLater = makeClinicPaper(rig, "later", PUPILS.rigel.key, [itemKey(16)]);
  rig.keep(
    {
      action_type: "read_sitting",
      parameters: {
        this: ref("sitting", sit),
        student: ref("student", PUPILS.rigel.key),
        label: "Later waived",
        kind: "daily_test",
        paper: ref("paper", pLater),
        date_state: "known",
        taken_on: TODAY,
        read_at: SEED_TIME,
        try_state: "first",
        items_total: 1,
        items_wrong: 0,
        grading: "ungraded",
      },
    },
    {
      action_type: "read_answer",
      parameters: {
        this: ref("attempt_item", a1),
        student: ref("student", PUPILS.rigel.key),
        sitting: ref("sitting", sit),
        number: 1,
        label: "1",
        result: "unread",
        try_state: "first",
        help: "alone",
        grading: "ungraded",
        opened_on: TODAY,
      },
    },
    { action_type: "waive_paper", parameters: { this: ref("paper", pLater) } },
  );
  expect(codeOf(send(rig, {
    do: "mark_answers",
    sitting: sit,
    answers: [{ attempt_item: a1, result: "wrong" }],
  }, [`sitting:${sit}`, `attempt_item:${a1}`]))).toBe("paper_waived");

  // LMS reading (from-results.ts) stays a fact and is never refused even if the paper is waived.
  const read = fromResults({
    student: PUPILS.vega.key,
    now: SEED_TIME,
    day: TODAY,
    editions: [],
    daysWithoutGap: true,
    tests: [{ ass_no: "1005", testing_no: "994000000099", paper_title: "DailyTest", taken_date: TODAY, score: 100, item_count: 2, correct_count: 2, items: [{ ordinal: 1, result: "O" }, { ordinal: 2, result: "O" }] }],
  }, { find: (t, k) => rig.store.get(t, k), ask: (fn, args) => rig.store.fn(fn, args) });
  expect(read.batches.length).toBeGreaterThan(0);
  for (const b of read.batches) {
    const r = rig.store.batch(b, SEED_TIME);
    expect(r.ok).toBe(true);
  }
});

test("K14.2 marks 6: exam state follows what stands in both directions (close on last absence, reopen on take-back)", () => {
  const rig = new Rig();
  prepareSeededExam(rig);

  expect(codeOf(send(rig, {
    do: "mark_paper", papers: [EXAM], student: PUPILS.vega.key, on: TODAY, items_total: 3, wrong: [],
  }, [`paper:${EXAM}`]))).toBe("kept");
  expect(codeOf(send(rig, {
    do: "mark_paper", papers: [EXAM], student: PUPILS.rigel.key, on: TODAY, items_total: 3, wrong: [],
  }, [`paper:${EXAM}`]))).toBe("kept");
  expect(rig.store.get("paper", EXAM)?.props["state"]).toBe("printed");

  expect(codeOf(send(rig, {
    do: "leave_out", what: "exam_marks", object: `${EXAM}|${PUPILS.mira.key}`, student: PUPILS.mira.key, on: TODAY, in_force: true,
  }, [`left_out:exam_marks|${EXAM}|${PUPILS.mira.key}`]))).toBe("kept");
  expect(rig.store.get("paper", EXAM)?.props["state"]).toBe("marked");

  // Take back Mira's absence -> exam must reopen so Mira can be marked!
  expect(codeOf(send(rig, {
    do: "leave_out", what: "exam_marks", object: `${EXAM}|${PUPILS.mira.key}`, student: PUPILS.mira.key, on: TODAY, in_force: false,
  }, [`left_out:exam_marks|${EXAM}|${PUPILS.mira.key}`]))).toBe("kept");
  expect(rig.store.get("paper", EXAM)?.props["state"]).toBe("printed");
  expect((rig.store.fn("sql_exams_open", {}) as { key: string }[]).some((e) => e.key === EXAM)).toBe(true);

  // Now Mira's marks can be entered and the exam closes to marked again.
  expect(codeOf(send(rig, {
    do: "mark_paper", papers: [EXAM], student: PUPILS.mira.key, on: TODAY, items_total: 3, wrong: [{ number: 1, item: itemKey(21), blank: false }],
  }, [`paper:${EXAM}`]))).toBe("kept");
  expect(rig.store.get("paper", EXAM)?.props["state"]).toBe("marked");
});

test("K14.2b marks 6: exam waived because all pupils were absent reopens when one absence is taken back", () => {
  const rig = new Rig();
  prepareSeededExam(rig);
  for (const p of [PUPILS.vega, PUPILS.rigel, PUPILS.mira]) {
    expect(codeOf(send(rig, {
      do: "leave_out", what: "exam_marks", object: `${EXAM}|${p.key}`, student: p.key, on: TODAY, in_force: true,
    }, [`left_out:exam_marks|${EXAM}|${p.key}`]))).toBe("kept");
  }
  expect(rig.store.get("paper", EXAM)?.props["state"]).toBe("waived");
  expect(codeOf(send(rig, {
    do: "leave_out", what: "exam_marks", object: `${EXAM}|${PUPILS.mira.key}`, student: PUPILS.mira.key, on: TODAY, in_force: false,
  }, [`left_out:exam_marks|${EXAM}|${PUPILS.mira.key}`]))).toBe("kept");
  expect(rig.store.get("paper", EXAM)?.props["state"]).toBe("printed");
});

test("K14.3 book_report 1: edits.go_on without stored accept_gaps stops Drive and print with sections_without_result", () => {
  const book = studentBookKey(PUPILS.deneb.key, "ZZ02");
  const j = jobOf("book_report")!;
  const d = j.derive(
    { student: PUPILS.deneb.key, lms: PUPILS.deneb.lms, day: TODAY, report: book, name: PUPILS.deneb.name, title: "Lantern 1-1", course: "900000001002", book: "900000002002" },
    { report: { key: book, revision: "r1", props: { state: "draft", missing: [{ native_key: "ZZ02|10|1" }] } }, pdf: { outputPath: "/tmp/book-report.pdf", sha256: "8".repeat(64), pages: 2 } },
    { go_on: true, version: "v1" },
  );
  expect(d.stops).toContain("sections_without_result");

  const rig = new Rig();
  const drive = {
    do: "request_effect", kind: "drive", subject: PUPILS.deneb.key, student: PUPILS.deneb.key, thing: book, day: TODAY,
    recipient: "drive:reports", content: { file: "book-report.pdf", sha256: "8".repeat(64), name: PUPILS.deneb.name, title: "Lantern 1-1", version: "v1" },
    base: "", papers: [], sheets_total: 0, pages_shown: 1,
  };
  const digest = approvalDigest(drive as never);
  expect(codeOf(send(rig, { ...drive, digest }, [`book_report:${book}`], () => ({ digest, stops: [], decisions: [], sittings: [], job: "book_report", pages: 1 })))).toBe("sections_without_result");

  const print = {
    do: "request_effect", kind: "print", subject: PUPILS.deneb.key, student: PUPILS.deneb.key, thing: `report:${book}`, day: TODAY,
    recipient: "printer:bench", content: { files: [] }, base: "", papers: [], sheets_total: 1, pages_shown: 1,
  };
  const pDigest = approvalDigest(print as never);
  expect(codeOf(send(rig, { ...print, digest: pDigest }, [`book_report:${book}`], () => ({ digest: pDigest, stops: [], decisions: [], sittings: [], job: "print", pages: 1 })))).toBe("sections_without_result");
});

test("K14.4 book_report 9: finished book without LMS book_no fills empty book and opens cleanly saying what cannot be read", async () => {
  const rig = new Rig();
  const book = studentBookKey(PUPILS.deneb.key, "ZZ02");
  const store: Store = {
    get: (t: string, k: string) => Promise.resolve(rig.store.get(t, k)),
    fn: (fn: string, args: Record<string, unknown>) => Promise.resolve(rig.store.fn(fn, args)),
    naming: () => Promise.resolve([]),
  } as unknown as Store;
  const j = jobOf("book_report")!;
  const filled = await fillInput(j, { student: PUPILS.deneb.key, day: TODAY, report: book }, store);
  expect("input" in filled).toBe(true);
  if (!("input" in filled)) return;
  const parsed = j.input.safeParse(filled.input);
  expect(parsed.success).toBe(true);
  if (!parsed.success) return;

  const reads = j.reads(parsed.data, "/tmp/k14-br", { go_on: false, version: "v1" });
  const dataRead = reads.find((r) => r.name === "data");
  expect(dataRead?.from === "op" && (typeof dataRead.call === "function" ? dataRead.call({}) : dataRead.call)).toBeNull();

  const d = j.derive(
    parsed.data,
    {
      report: rig.store.get("book_report", book),
      units: rig.store.fn("sql_book", { edition: "ZZ02" }),
      work: rig.store.fn("sql_book_work", { student: PUPILS.deneb.key, edition: "ZZ02" }),
      book_info: rig.store.fn("sql_edition_book", { edition: "ZZ02" }),
      board: rig.store.fn("sql_board", { students: [PUPILS.deneb.key], today: TODAY, recent: TODAY }),
      data: null,
      pdf: null,
    },
    { go_on: false, version: "v1" },
  );
  expect(d.stops).toContain("book_no_missing");
  const v = j.view(d, "pc");
  expect(JSON.stringify(v)).toContain("br.book_no_missing");
});

test("K14.5 on_the_way 10: unprinted chosen paper is not offered in papers list (same rule as marks)", () => {
  const j = jobOf("on_the_way")!;
  const d = j.derive(
    { student: PUPILS.mira.key, day: TODAY },
    {
      unread: [],
      students: [{ key: PUPILS.mira.key, name: PUPILS.mira.name, slug: PUPILS.mira.key, status: "active" }],
      books: [],
      papers: [
        { key: "p-chosen", student: PUPILS.mira.key, title: "Chosen", kind: "similar_items", state: "chosen", on_drive: 0, first_no: "", item_count: "3", sheet: "", made_on: TODAY },
        { key: "p-printed", student: PUPILS.mira.key, title: "Printed", kind: "similar_items", state: "printed", on_drive: 0, first_no: "1", item_count: "3", sheet: "s1", made_on: TODAY },
        { key: "p-drive", student: PUPILS.mira.key, title: "Drive", kind: "similar_items", state: "chosen", on_drive: 1, first_no: "1", item_count: "3", sheet: "s2", made_on: TODAY },
      ],
      book: [],
    },
    {},
  );
  const content = d.content as { papers: { key: string }[] };
  expect(content.papers.map((p) => p.key)).toEqual(["p-printed", "p-drive"]);
});

test("K14.6 on_the_way 6: whitespace-only note and other required texts are refused in fromPress and engine", () => {
  const rig = new Rig();
  expect(codeOf(send(rig, {
    do: "keep_note", student: PUPILS.mira.key, kind: "talk", way: "typed", text: "   \t\n",
  }))).toBe("text_empty");
  expect(codeOf(send(rig, {
    do: "remind", student: PUPILS.mira.key, kind: "follow_up", text: "   ", due: TODAY,
  }))).toBe("text_empty");
  expect(codeOf(send(rig, {
    do: "keep_counselling", student: PUPILS.vega.key, day: TODAY, step: "prepare", text: "Valid", purpose: "   ", left: [], closes: [],
  }, [`counseling:${PUPILS.vega.key}|${TODAY}`]))).toBe("text_empty");
  expect(codeOf(send(rig, {
    do: "keep_counselling", student: PUPILS.vega.key, day: TODAY, step: "result", text: "Valid", left: ["   "], closes: [],
  }, [`counseling:${PUPILS.vega.key}|${TODAY}`]))).toBe("text_empty");

  // Direct engine check on keep_field_note.
  const direct = rig.store.batch({
    request_id: "k14-blank-note",
    actions: [{
      request_id: "1",
      action_type: "keep_field_note",
      parameters: {
        this: ref("field_note", "n-k14-blank"),
        student: ref("student", PUPILS.mira.key),
        kind: "talk",
        way: "typed",
        text: "   \t\n",
        noted_at: SEED_TIME,
        teacher: ref("teacher", "t-1"),
        device: "pc",
      },
    }],
  }, SEED_TIME);
  expect(direct.ok).toBe(false);
  if (!direct.ok) expect(direct.failed).toContain("text_empty");
});

test("K14.7 on_the_way 5: unread slips of another pupil carry known unit_title and edition_label", () => {
  const rig = new Rig();
  const digest = "c".repeat(64);
  expect(codeOf(send(rig, {
    do: "keep_photo", kind: "contents_page", edition: "ZZ02", digest,
  }, [`photo:${digest}`]))).toBe("kept");
  expect(codeOf(send(rig, {
    do: "keep_note", student: PUPILS.deneb.key, kind: "talk", way: "typed", text: "Deneb review", unit: "ZZ02|10",
  }))).toBe("kept");

  const unread = rig.store.fn("sql_unread", {}) as { key: string; unit_title: string; edition_label: string }[];
  const j = jobOf("on_the_way")!;
  const d = j.derive(
    { student: PUPILS.mira.key, day: TODAY },
    {
      unread,
      students: rig.store.fn("sql_students", {}),
      books: rig.store.fn("sql_pupil_books", { student: PUPILS.mira.key }),
      papers: [],
      book: rig.store.fn("sql_book", { edition: "ZZ01" }),
    },
    {},
  );
  const items = (d.content as { unread: { key: string; unit_title: string | null; edition_label: string | null }[] }).unread;
  expect(items.find((u) => u.key === digest)?.edition_label).toBe("Lantern 1-1");
  expect(items.find((u) => u.unit_title === "Review")).toBeTruthy();
});

test("K14.8 book_report: filled hole leaves missingKeys instead of lingering from stale stored missing", () => {
  const rig = new Rig();
  const book = studentBookKey(PUPILS.deneb.key, "ZZ02");
  const secKey = `${PUPILS.deneb.key}|ZZ02|10|1`;
  // Judge the gap section finished without running check_book_report yet.
  expect(codeOf(send(rig, {
    do: "judge_section",
    decided: JUDGED,
    section_state: secKey,
    verdict: "checked_on_paper",
    on: TODAY,
    with_items: [],
  }, [`section_state:${secKey}`]))).toBe("kept");

  const j = jobOf("book_report")!;
  const d = j.derive(
    { student: PUPILS.deneb.key, lms: PUPILS.deneb.lms, day: TODAY, report: book, name: PUPILS.deneb.name, title: "Lantern 1-1", course: "900000001002", book: "900000002002" },
    {
      report: rig.store.get("book_report", book),
      units: rig.store.fn("sql_book", { edition: "ZZ02" }),
      work: rig.store.fn("sql_book_work", { student: PUPILS.deneb.key, edition: "ZZ02" }),
      book_info: rig.store.fn("sql_edition_book", { edition: "ZZ02" }),
      board: rig.store.fn("sql_board", { students: [PUPILS.deneb.key], today: TODAY, recent: TODAY }),
      pdf: { outputPath: "/tmp/book-report.pdf", sha256: "8".repeat(64), pages: 2 },
    },
    { go_on: false, version: "v1" },
  );
  const beside = d.beside as { missing: { key: string }[] };
  expect(beside.missing).toEqual([]);
  expect(d.stops).not.toContain("sections_without_result");
});

test("K14.9 book_report: hold back after go_on locks Drive and print again; handed in with undecided gaps is refused by store", () => {
  const rig = new Rig();
  const book = studentBookKey(PUPILS.deneb.key, "ZZ02");
  const drive = {
    do: "request_effect", kind: "drive", subject: PUPILS.deneb.key, student: PUPILS.deneb.key, thing: book, day: TODAY,
    recipient: "drive:reports", content: { file: "book-report.pdf", sha256: "8".repeat(64), name: PUPILS.deneb.name, title: "Lantern 1-1", version: "v1" },
    base: "", papers: [], sheets_total: 0, pages_shown: 1,
  };
  const dDigest = approvalDigest(drive as never);
  const print = {
    do: "request_effect", kind: "print", subject: PUPILS.deneb.key, student: PUPILS.deneb.key, thing: `report:${book}`, day: TODAY,
    recipient: "printer:bench", content: { files: [] }, base: "", papers: [], sheets_total: 1, pages_shown: 1,
  };
  const pDigest = approvalDigest(print as never);

  // Handing in with undecided gap is refused by fromPress AND engine.
  expect(codeOf(send(rig, {
    do: "move_book_report", book_report: book, state: "submitted", on: TODAY,
  }, [`book_report:${book}`]))).toBe("sections_without_result");
  const directHandIn = rig.store.batch({
    request_id: "k14-hand-in-gaps",
    actions: [{ request_id: "1", action_type: "hand_in_report", parameters: { this: ref("book_report", book), submitted_on: TODAY } }],
  }, SEED_TIME);
  expect(directHandIn.ok).toBe(false);
  if (!directHandIn.ok) expect(directHandIn.failed).toContain("sections_without_result");

  // After go_on, Drive is allowed; after hold_back, gaps_accepted is cleared so Drive and print are locked again.
  expect(codeOf(send(rig, {
    do: "move_book_report", book_report: book, state: "go_on", gaps: ["ZZ02|10|1"], on: TODAY,
  }, [`book_report:${book}`]))).toBe("kept");
  expect(codeOf(send(rig, { ...drive, digest: dDigest }, [`book_report:${book}`], () => ({ digest: dDigest, stops: [], decisions: [], sittings: [], job: "book_report", pages: 1 })))).toBe("kept");

  expect(codeOf(send(rig, {
    do: "move_book_report", book_report: book, state: "held_back", on: TODAY,
  }, [`book_report:${book}`]))).toBe("kept");
  expect(rig.store.get("book_report", book)?.props["gaps_accepted"]).toEqual([]);

  expect(codeOf(send(rig, { ...drive, digest: dDigest }, [`book_report:${book}`], () => ({ digest: dDigest, stops: [], decisions: [], sittings: [], job: "book_report", pages: 1 })))).toBe("sections_without_result");
  expect(codeOf(send(rig, { ...print, digest: pDigest }, [`book_report:${book}`], () => ({ digest: pDigest, stops: [], decisions: [], sittings: [], job: "print", pages: 1 })))).toBe("sections_without_result");
  expect(codeOf(send(rig, {
    do: "move_book_report", book_report: book, state: "submitted", on: TODAY,
  }, [`book_report:${book}`]))).toBe("sections_without_result");
});
