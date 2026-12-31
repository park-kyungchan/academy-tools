/** Repairs verified against contract rules R42, R48, R50, R68 and print defaults. */
import { expect, test } from "bun:test";
import { PUPILS, TODAY } from "../invented/class.ts";
import { timeAt } from "../invented/day.ts";
import type { Draft } from "../job/kind.ts";
import { jobOf } from "../job/registry.ts";
import { storeRef } from "../keys.ts";
import { board, boardRow, event } from "../messages/api.ts";
import { partsOf, shareDone } from "../rules/propose.ts";
import { memoryStore } from "../schema/try/rules.ts";

test("R68 boardRow keeps copied on board and rows events, defaulting to 0", () => {
  const base = {
    part: "section" as const, student: PUPILS.mira.key, key: "s-invented-1", revision: "r1",
    about: "ZZ01|11|2", label: "Step 2", state: "checked_on_paper", kind: "section",
    day: "2027-01-06", n: 0, text: "", early: 0,
  };
  const copiedRow = { ...base, copied: 1 };
  expect(boardRow.parse(copiedRow).copied).toBe(1);
  expect(boardRow.parse(base).copied).toBe(0);

  const b = board.parse({ seq: 1, day: TODAY, part: 1, read_at: timeAt(0), rows: [copiedRow], effects_waiting: 0, store: "here", lms: "here" });
  expect(b.rows[0]?.copied).toBe(1);

  const boardEvent = event.parse({ is: "board", seq: 1, board: b });
  expect(boardEvent.is === "board" ? boardEvent.board.rows[0]?.copied : undefined).toBe(1);

  const rowsEvent = event.parse({ is: "rows", seq: 2, put: [copiedRow], gone: [] });
  expect(rowsEvent.is === "rows" ? rowsEvent.put[0]?.copied : undefined).toBe(1);

  const storeRows = memoryStore().fn("sql_board", { students: [PUPILS.mira.key], today: TODAY, recent: "2027-01-04" }) as { copied: number }[];
  const parsed = board.parse({ seq: 3, day: TODAY, part: 1, read_at: timeAt(0), rows: storeRows, effects_waiting: 0, store: "here", lms: "here" });
  expect(parsed.rows.map((r) => r.copied)).toEqual(storeRows.map((r) => r.copied));
});

test("R48 study_report edits.sittings only adds and sends sitting references to the store", () => {
  const j = jobOf("study_report")!, fx = j.fixtures.ok;
  const input = { ...(fx.input as object), sittings: ["lms:1", "lms:2"] };
  const edits = j.edits.parse({ total: "A", sittings: ["lms:2", "lms:3"] });
  const r = j.reads(input, "/d", edits).find((x) => x.name === "unmarked") as unknown as { fn: string; args: { list: unknown[] } };
  expect(r.args.list).toEqual(["lms:1", "lms:2", "lms:3"].map((k) => storeRef("sitting", k)));
  expect(() => memoryStore().fn(r.fn, r.args)).not.toThrow();

  const d = j.derive(input, fx.facts, edits) as Draft<Record<string, unknown>>;
  expect(d.sittings).toEqual(["lms:1", "lms:2", "lms:3"]);
  expect((j.press(input, d as Draft<never>, fx.facts) as Record<string, unknown>)["sittings"]).toEqual(["lms:1", "lms:2", "lms:3"]);
});

test("R50 exam_paper assignment takes paper number from the store, rejects paper in edits, and stops when missing or a pool", () => {
  const j = jobOf("exam_paper")!, fx = j.fixtures.ok;
  const paper = (fx.facts as { paper: { key: string; revision: string; props: Record<string, unknown> } }).paper;
  const assignEdit = {
    name: "Winter review M1", items: 2, minutes: 50, start: "2027-01-25 18:00", end: "2027-01-25 19:00",
    targets: [{ studentName: PUPILS.vega.name, studentKey: PUPILS.vega.lms, gradeNo: "7", clsNo: "1" }],
  };
  expect(j.edits.safeParse({ as: "paper", assign: assignEdit }).success).toBe(true);
  expect(j.edits.safeParse({ as: "paper", assign: { ...assignEdit, paper: "950000000099" } }).success).toBe(false);

  const deriveWith = (props: Record<string, unknown>, assign: Record<string, unknown> = assignEdit) =>
    j.derive(fx.input, { ...(fx.facts as object), paper: { ...paper, props: { ...paper.props, ...props } } }, { as: "paper", assign }) as Draft<Record<string, unknown>>;

  const numbered = deriveWith({ lms_paper_no: "950000000001" }, { ...assignEdit, paper: "950000000099" });
  expect([numbered.stops, numbered.content["paper"]]).toEqual([[], "950000000001"]);

  expect(deriveWith({}).stops).toEqual(["paper_has_no_number"]);
  expect(deriveWith({ lms_pool_no: "950000000002" }).stops).toEqual(["is_a_pool"]);

  const both = deriveWith({ lms_paper_no: "950000000001", lms_pool_no: "950000000002" });
  expect([both.stops, both.content["paper"]]).toEqual([[], "950000000001"]);
});

test("R50 exam_paper lets a printed exam be made as a paper or a pool while it has none of the three numbers", () => {
  const j = jobOf("exam_paper")!, fx = j.fixtures.ok;
  const f = fx.facts as { paper: { key: string; revision: string; props: Record<string, unknown> }; slots: Record<string, unknown>[] };
  const paper = f.paper;
  const stopsFor = (props: Record<string, unknown>, as: "paper" | "pool") =>
    j.derive(fx.input, {
      ...f,
      paper: { ...paper, props: { ...paper.props, ...props } },
      slots: as === "pool" ? f.slots.map((s) => ({ ...s, form: "sbj" })) : f.slots,
    }, { as }).stops;

  expect(stopsFor({ state: "printed" }, "pool")).toEqual([]);
  expect(stopsFor({ state: "printed" }, "paper")).toEqual([]);
  expect(stopsFor({ state: "printed", lms_pool_no: "950000000002" }, "pool")).toEqual(["paper_made_already"]);
  expect(stopsFor({ state: "printed", lms_paper_no: "950000000001" }, "paper")).toEqual(["paper_made_already"]);
  expect(stopsFor({ state: "printed", clinic_attempt: "attempt-invented-1" }, "paper")).toEqual(["paper_made_already"]);
  expect(stopsFor({ state: "draft" }, "paper")).toEqual(["not_chosen_yet"]);
});

test("R42 homework_check opens with the standing check and corrects checked or excused homework with a reason", () => {
  const j = jobOf("homework_check")!, fx = j.fixtures.ok;
  const hw = (fx.facts as { homework: { key: string; revision: string; props: Record<string, unknown> } }).homework;
  const parts = partsOf(String(hw.props["text"])).parts;
  expect(parts.length).toBe(3);
  const withProps = (props: Record<string, unknown>) => ({ homework: { ...hw, props: { ...hw.props, ...props } } });

  const checkedFacts = withProps({ state: "checked", not_done: [parts[0]!.text, parts[1]!.text], grade: "2" });
  const opened = j.derive(fx.input, checkedFacts, j.edits.parse({})) as Draft<Record<string, unknown>>;
  expect(opened.content).toMatchObject({ not_done: [parts[0]!.text, parts[1]!.text], grade: "2", done_percent: shareDone(parts.length, 2), all_done: false });
  expect(opened.stops).toEqual(["correction_missing"]);

  for (const correction of ["typo", "new_fact", "changed_mind"] as const) {
    const corrected = j.derive(fx.input, checkedFacts, j.edits.parse({ not_done: [parts[1]!.text], grade: "3", correction })) as Draft<Record<string, unknown>>;
    expect(corrected.stops).toEqual([]);
    expect(corrected.content).toMatchObject({ not_done: [parts[1]!.text], grade: "3", done_percent: shareDone(parts.length, 1), correction });
    expect((j.press(fx.input, corrected as Draft<never>, checkedFacts) as Record<string, unknown>)["correction"]).toBe(correction);
  }

  const excusedFacts = withProps({ state: "excused", absent_reason: "ill" });
  const excusedOpen = j.derive(fx.input, excusedFacts, j.edits.parse({})) as Draft<Record<string, unknown>>;
  expect(excusedOpen.content).toMatchObject({ absent_reason: "ill" });
  expect(excusedOpen.stops).toEqual(["correction_missing"]);

  const toChecked = j.derive(fx.input, excusedFacts, j.edits.parse({ not_done: [parts[2]!.text], grade: "3", correction: "new_fact" })) as Draft<Record<string, unknown>>;
  expect(toChecked.stops).toEqual([]);
  expect(toChecked.content["absent_reason"]).toBeUndefined();
  expect(toChecked.content).toMatchObject({ not_done: [parts[2]!.text], grade: "3", correction: "new_fact" });
  expect((j.press(fx.input, toChecked as Draft<never>, excusedFacts) as Record<string, unknown>)["absent_reason"]).toBeUndefined();

  const updatedExcuse = j.derive(fx.input, excusedFacts, j.edits.parse({ absent_reason: "Family", correction: "changed_mind" })) as Draft<Record<string, unknown>>;
  expect(updatedExcuse.stops).toEqual([]);
  expect(updatedExcuse.content["absent_reason"]).toBe("Family");

  const givenFacts = withProps({ state: "given" });
  expect(j.derive(fx.input, givenFacts, j.edits.parse({ not_done: [], correction: "typo" })).stops).toEqual(["correction_of_nothing"]);
  expect(j.derive(fx.input, givenFacts, j.edits.parse({ not_done: [parts[1]!.text, parts[2]!.text], grade: "3" })).stops).toEqual([]);
});

test("print starts in colour", () => {
  const j = jobOf("print")!, fx = j.fixtures.ok;
  const edits = j.edits.parse({ printer: "bench" }) as { color: string };
  expect(edits.color).toBe("color");
  expect((j.derive(fx.input, fx.facts, edits).content as { color: string }).color).toBe("color");
  const mono = j.edits.parse({ printer: "bench", color: "monochrome" });
  expect((j.derive(fx.input, fx.facts, mono).content as { color: string }).color).toBe("monochrome");
});

test("R50 a clinic that was printed first may still be made on the LMS while it has none of the three numbers", () => {
  const j = jobOf("clinic")!, fx = j.fixtures.ok, paper = (fx.facts as { paper: { props: object } }).paper;
  const stops = (more: object) => j.derive(fx.input, { paper: { ...paper, props: { ...paper.props, ...more } } } as never, fx.edits).stops;
  expect([stops({}), stops({ state: "printed" })]).toEqual([[], []]);
  for (const more of [{ state: "printed", lms_paper_no: "1" }, { state: "printed", lms_pool_no: "1" }, { clinic_attempt: "a" }, { state: "marked" }, { state: "waived" }, { state: "on_lms" }]) expect({ more, stops: stops(more) }).toEqual({ more, stops: ["clinic_made_already"] });
});
