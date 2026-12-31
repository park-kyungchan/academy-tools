/**
 * Attack C — adversarial tests for `exam_paper` (R53–R59, R91; contract R11, R12, R14, R23, R38, R41, R49, R50, R59, R63, R64, R67).
 * Built over the real service (`Jobs`, `Presses`, `fromPress`), real `Runner`, `MemoryStore`, fake `edu-ops`, and `Desk`/`FACES`.
 */
import { afterAll, afterEach, expect, test } from "bun:test";
import { EXAM, itemKey, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { storeRef } from "../../../contract/keys.ts";
import { press as pressSchema } from "../../../contract/messages/press.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { Both, JUDGED, SAID } from "../../../runner/tests/both.ts";
import { Desk } from "../../desk.ts";
import { FACES } from "../../faces.ts";
import { layoutOf } from "../../layout.ts";
import { drawer } from "../../views/rest.ts";
import { bringWords } from "../../words.ts";
import type { Transport } from "../../transport/port.ts";
import { all, text } from "../jobs/open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const houses: Both[] = [];
afterEach(async () => {
  for (const h of houses.splice(0)) await h.close();
});
afterAll(sweep);

async function house(): Promise<Both> {
  const h = new Both();
  houses.push(h);
  await h.open();
  return h;
}

/** Real `Desk` transport backed directly by `Both` (real HTTP service + runner + MemoryStore + fake edu-ops). */
function transportOf(h: Both, day = TODAY): Transport {
  return {
    board: async (part) => (await (await h.ask(`/api/board?day=${day}&part=${part}`)).json()),
    book: async (edition) => ((await (await h.ask(`/api/book/${encodeURIComponent(edition)}`)).json()) as { units: never[] }).units,
    press: async (p) => (await (await h.ask("/api/press", p)).json()),
    outbox: async (taps) => ((await (await h.ask("/api/outbox", { taps })).json()) as { answers: never[] }).answers,
    aside: async (tap, then) => ((await (await h.ask("/api/aside", { tap, then })).json()) as { aside: never[] }).aside,
    putPhoto: async () => {},
    photo: (d) => `/api/photo/${d}`,
    here: async () => {},
    events: () => () => {},
    job: async (kind, ask) => {
      const answer = await h.view(kind, ask.input, ask.edits, ask.size);
      return { view: answer.view, example: false, answer };
    },
    read: async () => {},
    card: (item) => `/api/card/${item}`,
    page: (digest, n) => `/api/page/${digest}/${n}`,
    settings: async () => (await (await h.ask("/api/settings")).json()),
    keepSettings: async (s) => {
      await fetch("http://gang-a/api/settings", {
        unix: h.settings.socket,
        method: "PUT",
        headers: { "tailscale-user-login": "teacher@tailnet.invalid", origin: "https://gang-a.invalid" },
        body: JSON.stringify(s),
      } as RequestInit);
    },
  };
}

/** Seeds `outer_key` and `form` on items 1..n in the store so pools and 3-group tests work against real items. */
function seedItemMeta(h: Both, count = 24, forms: readonly ("obj" | "sbj" | "des")[] = ["obj", "sbj", "des"], withLecture = true): string[] {
  const keys: string[] = [];
  const actions = [];
  for (let i = 1; i <= count; i++) {
    const k = itemKey(i);
    keys.push(k);
    const form = i <= 14 ? forms[0]! : i <= 20 ? forms[1]! : forms[2]!;
    actions.push({
      request_id: `meta-${i}`,
      action_type: "record_item",
      parameters: {
        this: storeRef("item", k),
        label: `ZZ item ${i}`,
        unit: storeRef("book_unit", i % 3 === 1 ? "ZZ01|11" : i % 3 === 2 ? "ZZ01|12" : "ZZ01|21"),
        item_type: storeRef("item_type", `90000000300${((i - 1) % 3) + 1}`),
        difficulty: ((i - 1) % 4) + 1,
        written: form === "des",
        form,
        ...(withLecture ? { outer_key: `9200000000${String(i).padStart(2, "0")}` } : {}),
      },
    });
  }
  const res = h.store.write({ request_id: `seed-meta-${count}-${forms.join("-")}-${withLecture}`, actions }, h.utc);
  if (!res.ok) throw new Error(`seedItemMeta failed: ${res.code} ${res.failed.join(",")}`);
  return keys;
}

/** Creates an N-slot exam paper through real presses (`begin_exam`, `set_exam_slot`, optional `choose_exam_items`). */
async function buildExam(
  h: Both,
  o: {
    paper: string;
    title?: string;
    grade?: string;
    student?: string;
    pupils: string[];
    items: string[];
    choose?: boolean;
    points?: string[];
    withPurpose?: boolean;
    on?: string;
  },
): Promise<void> {
  const on = o.on ?? TODAY;
  const r0 = await h.press(
    {
      do: "begin_exam",
      tap: `tap-begin-${o.paper}`,
      paper: o.paper,
      title: o.title ?? `Exam ${o.paper}`,
      ...(o.grade ? { grade: o.grade } : {}),
      ...(o.student ? { student: o.student } : {}),
      on,
      pupils: o.pupils,
    },
    [`paper:${o.paper}`],
  );
  expect(r0.is).toBe("kept");
  for (let i = 0; i < o.items.length; i++) {
    const n = i + 1;
    const item = o.items[i]!;
    const r = await h.press(
      {
        do: "set_exam_slot",
        tap: `tap-slot-${o.paper}-${n}`,
        paper: o.paper,
        number: n,
        candidates: [item],
        item,
        ...(o.withPurpose === false ? {} : { meant_to_catch: `Check concept ${n}`, expected_percent: 60 }),
        ...(o.points?.[i] ? { points: o.points[i] } : {}),
      },
      [`paper:${o.paper}`, `exam_slot:${o.paper}|${n}`],
    );
    expect(r.is).toBe("kept");
  }
  if (o.choose !== false) {
    const rc = await h.press(
      {
        do: "choose_exam_items",
        tap: `tap-choose-${o.paper}`,
        decided: { ...JUDGED, options: [`${o.items.length} items`], expected: "class averages 60%", check_on: TODAY },
        paper: o.paper,
        items: o.items,
      },
      [`paper:${o.paper}`],
    );
    expect(rc.is).toBe("kept");
  }
}

test("R91 / contract R64: changing a slot after choosing puts exam back to draft, blocks mismatched choose/pool/print with not_chosen_yet, and locks after marks", async () => {
  const h = await house();
  const items = seedItemMeta(h, 24);
  const paper = "c-atk-r91";
  await buildExam(h, { paper, grade: "M1", pupils: [PUPILS.vega.key, PUPILS.rigel.key], items: items.slice(0, 24) });
  expect(h.store.m.get("paper", paper)?.props["state"]).toBe("chosen");

  // Teacher edits slot 7 after choosing: exam MUST return to `draft` so PDF and LMS cannot diverge.
  const replacement = itemKey(25);
  const edit = await h.press(
    {
      do: "set_exam_slot",
      tap: "tap-r91-edit-7",
      paper,
      number: 7,
      candidates: [items[6]!, replacement],
      item: replacement,
      meant_to_catch: "Updated mistake on 7",
      expected_percent: 55,
    },
    [`paper:${paper}`, `exam_slot:${paper}|7`],
  );
  expect(edit.is).toBe("kept");
  expect(h.store.m.get("paper", paper)?.props["state"]).toBe("draft");

  // Re-choosing with the updated items in a WRONG ORDER MUST be refused (`exam_items_differ`).
  const updated = [...items.slice(0, 6), replacement, ...items.slice(7, 24)];
  const wrongOrder = [updated[1]!, updated[0]!, ...updated.slice(2)];
  const staleChoose = await h.press(
    {
      do: "choose_exam_items",
      tap: "tap-r91-choose-old",
      decided: { ...JUDGED, options: ["24 items"], expected: "class averages 60%", check_on: TODAY },
      paper,
      items: wrongOrder,
    },
    [`paper:${paper}`],
  );
  expect(staleChoose).toMatchObject({ is: "refused", code: "exam_items_differ" });

  // While in `draft`, making a pool MUST be off with `not_chosen_yet` (R91: "Choose again", not `not_an_exam_draft`!).
  const draftView = await h.view("exam_paper", { paper, day: TODAY, group: "Part 1" }, { as: "pool" });
  expect(draftView.view.presses.some((p) => p.off === "not_chosen_yet")).toBe(true);
  const tryPool = await h.send(draftView, "tap-r91-pool-draft");
  expect(tryPool).toMatchObject({ is: "refused", code: "not_chosen_yet" });

  // Re-choosing with the matching updated list moves exam back to `chosen`.
  const reChoose = await h.press(
    {
      do: "choose_exam_items",
      tap: "tap-r91-choose-new",
      decided: { ...JUDGED, options: ["24 items"], expected: "class averages 60%", check_on: TODAY },
      paper,
      items: updated,
    },
    [`paper:${paper}`],
  );
  expect(reChoose.is).toBe("kept");
  expect(h.store.m.get("paper", paper)?.props["state"]).toBe("chosen");

  // Once a pupil is marked on the exam, editing a slot MUST be refused (`paper_made_already`).
  const mark = await h.press(
    {
      do: "mark_paper",
      tap: "tap-r91-mark-vega",
      papers: [paper],
      student: PUPILS.vega.key,
      on: TODAY,
      items_total: 24,
      wrong: [{ number: 1, item: updated[0]!, blank: false }],
    },
    [`paper:${paper}`],
  );
  expect(mark.is).toBe("kept");
  const editAfterMark = await h.press(
    {
      do: "set_exam_slot",
      tap: "tap-r91-edit-after-mark",
      paper,
      number: 1,
      candidates: [updated[0]!, itemKey(26)],
      item: itemKey(26),
      meant_to_catch: "Too late",
      expected_percent: 50,
    },
    [`paper:${paper}`, `exam_slot:${paper}|1`],
  );
  expect(editAfterMark).toMatchObject({ is: "refused", code: "paper_made_already" });
});

test("R56 / R58 / contract R50: pool (which asks for no points) printed first succeeds on LMS, keeps printed state, cannot be assigned (is_a_pool), and cannot be made twice", async () => {
  const h = await house();
  const items = seedItemMeta(h, 24, ["sbj", "sbj", "des"]);
  const paper = "c-atk-pool";
  // R56: "a pool asks for none [no points]" — slots are saved without points!
  await buildExam(h, { paper, grade: "M1", pupils: [PUPILS.vega.key, PUPILS.rigel.key], items });

  // Simulate printed exam first (R56: PDF before pool).
  const mv = h.store.write(
    { request_id: "move-printed-first", actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: storeRef("paper", paper), state: "printed" } }] },
    h.utc,
  );
  expect(mv.ok).toBe(true);
  expect(h.store.m.get("paper", paper)?.props["state"]).toBe("printed");

  // Make the pool on LMS after printing: must succeed (NOT fail `input_invalid` from points: 0!) AND keep `printed` state!
  const v = await h.view("exam_paper", { paper, day: TODAY, group: "Part 1" }, { as: "pool" });
  expect(v.view.presses[0]?.off).toBeUndefined();
  const kept = await h.send(v, "tap-atk-pool-make");
  expect(kept.is).toBe("kept");
  await h.live(30, () => ["confirmed", "refused"].includes(h.effect("tap-atk-pool-make").state));
  expect(h.effect("tap-atk-pool-make").state).toBe("confirmed");

  const stored = h.store.m.get("paper", paper)!.props;
  expect(Boolean(stored["lms_pool_no"])).toBe(true);
  expect(stored["lms_paper_no"] ?? "").toBe("");
  expect(stored["state"]).toBe("printed");

  // Trying to assign a pool MUST be refused with `is_a_pool` (0 LMS calls).
  const doneBefore = h.happened;
  const assignView = await h.view(
    "exam_paper",
    { paper, day: TODAY, group: "Part 1" },
    {
      want_assign: true,
      assign: {
        name: "Exam pool assign",
        items: 24,
        minutes: 80,
        start: `${TODAY} 17:00`,
        end: `${TODAY} 18:20`,
        targets: [{ studentName: PUPILS.vega.name, studentKey: PUPILS.vega.lms, gradeNo: "1", clsNo: "10" }],
      },
    },
  );
  expect(assignView.view.presses.some((p) => p.off === "is_a_pool")).toBe(true);
  const tryAssign = await h.send(assignView, "tap-atk-pool-assign");
  expect(tryAssign).toMatchObject({ is: "refused", code: "is_a_pool" });

  // Trying to make a paper/pool a second time on LMS MUST be refused with `paper_made_already`.
  const secondView = await h.view("exam_paper", { paper, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(secondView.view.presses.length).toBe(0);
  expect(h.happened).toBe(doneBefore);
});

test("R53 / R56 / contract R41: difficulty is shown to teacher on screen, pupil PDF renders with --exam-preset=student (no answers), and teacher copy renders with --exam-preset=teacher under teacher:", async () => {
  const h = await house();
  const items = seedItemMeta(h, 4);
  const paper = "c-atk-r41";
  await buildExam(h, { paper, grade: "M1", pupils: [PUPILS.vega.key], items, points: ["25", "25", "25", "25"] });

  // On teacher's screen (R53 / R49), difficulty of chosen items MUST appear.
  const v = await h.view("exam_paper", { paper, day: TODAY, group: "Part 1" }, { as: "paper" });
  const contentItems = (v.content["items"] as { difficulty?: number }[] | undefined) ?? [];
  expect(contentItems.length).toBe(4);
  expect(contentItems.every((it) => typeof it.difficulty === "number")).toBe(true);

  // Print pupil copy (`class:Part 1`): MUST render with `--exam-preset=student` and contain NO answer-role files!
  const studentPrint = await h.view("print", { subject: "class:Part 1", day: TODAY, thing: paper, paper }, { printer: "bench" });
  const studentFiles = (studentPrint.content["files"] as { name: string; role?: string }[]) ?? [];
  expect(studentFiles.length).toBe(1);
  expect(studentFiles.some((f) => f.role === "answer")).toBe(false);
  expect(h.asked.some((argv) => argv[0] === "pdf" && argv.includes("--exam-preset=student"))).toBe(true);

  // Print teacher copy (`teacher:t-1`): MUST render with `--exam-preset=teacher` and role `"answer"`.
  const teacherPrint = await h.view("print", { subject: `teacher:${TEACHER}`, day: TODAY, thing: paper, paper }, { printer: "bench" });
  const teacherFiles = (teacherPrint.content["files"] as { name: string; role?: string }[]) ?? [];
  expect(teacherFiles.length).toBe(1);
  expect(teacherFiles[0]?.role).toBe("answer");
  expect(h.asked.some((argv) => argv[0] === "pdf" && argv.includes("--exam-preset=teacher"))).toBe(true);

  // Submitting teacher's answer file under `class:` subject MUST be refused (never reaches printer).
  const leakPress = await h.send(teacherPrint, "tap-atk-leak", { subject: "class:Part 1" });
  expect(leakPress.is).not.toBe("kept");
});

test("R54 / R57 / R58 / contract R50: exam rejects both grade and student (exam_for_whom), excludes not-yet-enrolled pupil (Spica), flags met items, and assign uses store lms_paper_no", async () => {
  const h = await house();
  const bothTarget = await h.press(
    {
      do: "begin_exam",
      tap: "tap-atk-both-target",
      paper: "c-atk-bad-1",
      title: "Bad exam",
      grade: "M1",
      student: PUPILS.vega.key,
      on: TODAY,
      pupils: [PUPILS.vega.key],
    },
    ["paper:c-atk-bad-1"],
  );
  expect(bothTarget).toMatchObject({ is: "refused", code: "exam_for_whom" });

  const noTarget = await h.press(
    {
      do: "begin_exam",
      tap: "tap-atk-no-target",
      paper: "c-atk-bad-2",
      title: "Bad exam 2",
      on: TODAY,
      pupils: [PUPILS.vega.key],
    },
    ["paper:c-atk-bad-2"],
  );
  expect(noTarget).toMatchObject({ is: "refused", code: "exam_for_whom" });

  // `sql_pupils_by_grade` on TODAY MUST NOT include Spica (enrolled from 2027-01-18).
  const byGrade = h.store.m.fn("sql_pupils_by_grade", { grade: "M1", day: TODAY }) as { student: string }[];
  expect(byGrade.map((r) => r.student)).not.toContain(PUPILS.spica.key);
  expect(byGrade.map((r) => r.student)).toContain(PUPILS.vega.key);

  // Item met by Vega (item 1 on 2027-01-06) MUST be surfaced in exam_paper view.
  const metPaper = "c-atk-met";
  await buildExam(h, { paper: metPaper, grade: "M1", pupils: [PUPILS.vega.key, PUPILS.rigel.key], items: [itemKey(1), itemKey(2)] });
  const metView = await h.view("exam_paper", { paper: metPaper, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(JSON.stringify({ view: metView.view, beside: metView.beside })).toContain("2027-01-06");

  // Single-pupil LMS paper: assign MUST use the store's `lms_paper_no`, never a spoofed page number (contract R50b).
  const single = "c-atk-single";
  const singleItems = seedItemMeta(h, 4);
  await buildExam(h, { paper: single, student: PUPILS.vega.key, pupils: [PUPILS.vega.key], items: singleItems });
  const mk = h.store.write(
    {
      request_id: "set-single-lms-no",
      actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: storeRef("paper", single), state: "on_lms", lms_paper_no: "940000000321" } }],
    },
    h.utc,
  );
  expect(mk.ok).toBe(true);

  const assignV = await h.view(
    "exam_paper",
    { paper: single, day: TODAY, group: "Part 1" },
    {
      want_assign: true,
      assign: {
        name: "Single assign",
        items: 4,
        minutes: 80,
        start: `${TODAY} 17:00`,
        end: `${TODAY} 18:20`,
        targets: [{ studentName: PUPILS.vega.name, studentKey: PUPILS.vega.lms, gradeNo: "1", clsNo: "10" }],
      },
    },
  );
  expect(assignV.content["paper"]).toBe("940000000321");
  const spoofed = await h.send(assignV, "tap-atk-spoof-no", { content: { ...assignV.content, paper: "940000000999" } });
  expect(spoofed.is).not.toBe("kept");
});

test("R55 / R58: unknown purpose/expected_percent is refused (purpose_missing), explicit 0% is distinct from unknown, and missing outer_key stops pool (lecture_missing)", async () => {
  const h = await house();
  // Seeded `EXAM` has slot 3 with NO meant_to_catch and NO expected_percent: `choose_exam_items` MUST refuse `purpose_missing`!
  const chooseMissing = await h.press(
    {
      do: "choose_exam_items",
      tap: "tap-choose-missing-purpose",
      decided: { ...JUDGED, options: ["3"], expected: "70%", check_on: TODAY },
      paper: EXAM,
      items: [itemKey(21), itemKey(22), itemKey(23)],
    },
    [`paper:${EXAM}`],
  );
  expect(chooseMissing).toMatchObject({ is: "refused", code: "purpose_missing" });

  // Explicit `expected_percent: 0` MUST be stored as "0" (not "" unknown) and satisfy `purpose_missing`.
  const zeroPaper = "c-atk-zero";
  const itemsNoLecture = seedItemMeta(h, 24, ["obj", "sbj", "des"], false);
  await buildExam(h, { paper: zeroPaper, grade: "M1", pupils: [PUPILS.vega.key], items: itemsNoLecture.slice(0, 4), choose: false, withPurpose: false });
  for (let n = 1; n <= 4; n++) {
    const r = await h.press(
      {
        do: "set_exam_slot",
        tap: `tap-zero-slot-${n}`,
        paper: zeroPaper,
        number: n,
        candidates: [itemsNoLecture[n - 1]!],
        item: itemsNoLecture[n - 1]!,
        meant_to_catch: `Hard trap ${n}`,
        expected_percent: 0,
        points: "25",
      },
      [`paper:${zeroPaper}`, `exam_slot:${zeroPaper}|${n}`],
    );
    expect(r.is).toBe("kept");
  }
  const rc = await h.press(
    { do: "choose_exam_items", tap: "tap-zero-choose", decided: { ...JUDGED, options: ["4"], expected: "hard", check_on: TODAY }, paper: zeroPaper, items: itemsNoLecture.slice(0, 4) },
    [`paper:${zeroPaper}`],
  );
  expect(rc.is).toBe("kept");
  const slots = h.store.m.fn("sql_exam_slots", { paper: zeroPaper }) as { number: number; expected_percent: string }[];
  expect(slots.map((s) => s.expected_percent)).toEqual(["0", "0", "0", "0"]);
  const vZero = await h.view("exam_paper", { paper: zeroPaper, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(vZero.view.presses[0]?.off).toBeUndefined();

  // Pool with items lacking `outer_key` MUST be refused with `lecture_missing`.
  const noLecPool = "c-atk-nolec";
  const poolNoLecture = seedItemMeta(h, 24, ["sbj", "sbj", "des"], false);
  await buildExam(h, { paper: noLecPool, grade: "M1", pupils: [PUPILS.vega.key], items: poolNoLecture });
  const vNoLec = await h.view("exam_paper", { paper: noLecPool, day: TODAY, group: "Part 1" }, { as: "pool" });
  expect(vNoLec.view.presses.some((p) => p.off === "lecture_missing")).toBe(true);
});

test("R56 / R58: paper spreads 100 points evenly when unset, refuses bad sum (points_not_100), and preserves real item forms (obj, sbj, des) in 3-group order", async () => {
  const h = await house();
  const all24 = seedItemMeta(h, 24);

  // Paper with explicit points summing to 90 (not 100) -> MUST be refused with `points_not_100`.
  const badPts = "c-atk-bad-pts";
  await buildExam(h, {
    paper: badPts,
    student: PUPILS.vega.key,
    pupils: [PUPILS.vega.key],
    items: all24.slice(0, 3),
    points: ["30", "30", "30"],
  });
  const vBadPts = await h.view("exam_paper", { paper: badPts, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(vBadPts.view.presses.some((p) => p.off === "points_not_100")).toBe(true);
  const tryBadPts = await h.send(vBadPts, "tap-atk-bad-pts-send");
  expect(tryBadPts).toMatchObject({ is: "refused", code: "points_not_100" });

  // R56: "Points: for a paper code spreads 100 evenly" when slots have no explicit points.
  const autoPts = "c-atk-auto-pts";
  await buildExam(h, { paper: autoPts, student: PUPILS.vega.key, pupils: [PUPILS.vega.key], items: [all24[0]!, all24[15]!, all24[21]!] });
  const vAutoPts = await h.view("exam_paper", { paper: autoPts, day: TODAY, group: "Part 1" }, { as: "paper" });
  const madeItems = (vAutoPts.content["items"] as { points: number; type: string }[]) ?? [];
  const sum = Math.round(madeItems.reduce((a, b) => a + b.points, 0) * 100) / 100;
  expect(sum).toBe(100);
  expect(vAutoPts.view.presses[0]?.off).toBeUndefined();

  // R56: item forms (`obj`, `sbj`, `des`) MUST match `item.form` (NOT forced to all `obj` on paper or all `sbj` on pool!)
  // and be ordered choice (`obj`) -> short answer (`sbj`) -> written (`des`).
  expect(madeItems.map((x) => x.type)).toEqual(["obj", "sbj", "des"]);
});

test("R56 / R58 / contract R11, R14, R38: line break mid-save (uncertain) + quick second press never create two papers on LMS, and reconcile settles cleanly", async () => {
  const h = await house();
  const items = seedItemMeta(h, 4);
  const paper = "c-atk-uncertain";
  await buildExam(h, { paper, student: PUPILS.vega.key, pupils: [PUPILS.vega.key], items, points: ["25", "25", "25", "25"] });

  const v = await h.view("exam_paper", { paper, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(v.view.presses[0]?.off).toBeUndefined();

  // Network breaks right after LMS saved the paper: answer is lost (`unverified`).
  h.mode = "exam save=unverified";
  const first = await h.send(v, "tap-atk-save-1");
  expect(first.is).toBe("kept");
  await h.live(10, () => h.effect("tap-atk-save-1").state === "uncertain");
  expect(h.effect("tap-atk-save-1").state).toBe("uncertain");

  // Teacher rapidly presses Make Paper a second time while first is uncertain: MUST be blocked (`paper_made_already` or `slot_taken`).
  const second = await h.send(v, "tap-atk-save-2");
  expect(second.is).not.toBe("kept");
  expect(["paper_made_already", "slot_taken"]).toContain("code" in second ? second.code : "");

  // Restore network and let runner run `exam.reconcile`: confirms the single paper, 0 duplicate LMS calls!
  h.mode = "ok";
  await h.live(120, () => h.effect("tap-atk-save-1").state === "confirmed");
  expect(h.effect("tap-atk-save-1").state).toBe("confirmed");
  expect(h.world.done.filter((d) => d.command === "exam save").length).toBe(1);
  expect(Boolean(h.store.m.get("paper", paper)?.props["lms_paper_no"])).toBe(true);
});

test("R54 / R55 / contract R63, R67: unshown item refused (candidates_unknown), search item recorded in same batch, and Korean title/purpose enforce exact UTF-8 byte limits", async () => {
  const h = await house();
  const paper = "c-atk-r63";
  const b = await h.press(
    { do: "begin_exam", tap: "tap-r63-begin", paper, title: "한".repeat(120), grade: "M1", on: TODAY, pupils: [PUPILS.vega.key] },
    [`paper:${paper}`],
  );
  expect(b.is).toBe("kept");

  // 121 Korean characters in paper title MUST fail schema validation (`paperTitle` max 120).
  expect(
    pressSchema.safeParse({
      do: "begin_exam",
      tap: "tap-r63-title-over",
      at: h.utc,
      device: "pc",
      saw: {},
      paper: "c-atk-over",
      title: "한".repeat(121),
      grade: "M1",
      on: TODAY,
      pupils: [PUPILS.vega.key],
    }).success,
  ).toBe(false);

  // `meant_to_catch`: 300 Korean chars = 900 UTF-8 bytes (exact `BYTES.title` bound) MUST pass; 301 = 903 bytes MUST fail.
  const exact900 = await h.press(
    {
      do: "set_exam_slot",
      tap: "tap-r63-ko-900",
      paper,
      number: 1,
      candidates: [itemKey(1)],
      item: itemKey(1),
      meant_to_catch: "가".repeat(300),
      expected_percent: 60,
    },
    [`paper:${paper}`, `exam_slot:${paper}|1`],
  );
  expect(exact900.is).toBe("kept");

  expect(
    pressSchema.safeParse({
      do: "set_exam_slot",
      tap: "tap-r63-ko-903",
      at: h.utc,
      device: "pc",
      saw: {},
      paper,
      number: 2,
      candidates: [itemKey(2)],
      item: itemKey(2),
      meant_to_catch: "가".repeat(301),
      expected_percent: 60,
    }).success,
  ).toBe(false);

  // Unshown item key NOT in store and never shown by service MUST be refused (`candidates_unknown`, R63).
  const unshown = await h.press(
    {
      do: "set_exam_slot",
      tap: "tap-r63-unshown",
      paper,
      number: 2,
      candidates: ["999999990001"],
      item: "999999990001",
      meant_to_catch: "Unshown",
      expected_percent: 50,
    },
    [`paper:${paper}`, `exam_slot:${paper}|2`],
  );
  expect(unshown).toMatchObject({ is: "refused", code: "candidates_unknown" });
});

test("R57 / R58 / contract R49: multi-page exam enforces pages_shown on phone & PC, and Desk assign view respects grade-specific minutes without silently inventing M1 minutes", async () => {
  const h = await house();
  const items = seedItemMeta(h, 24, ["sbj", "sbj", "des"]);
  const paper = "c-atk-pages";
  await buildExam(h, { paper, grade: "M1", pupils: [PUPILS.vega.key, PUPILS.rigel.key], items });

  const phoneV = await h.view("exam_paper", { paper, day: TODAY, group: "Part 1" }, { as: "pool" }, "phone");
  expect(phoneV.view.pages.length).toBeGreaterThan(1);
  const partial = await h.send(phoneV, "tap-atk-pages-1", { device: "phone", pages_shown: 1 });
  expect(partial).toMatchObject({ is: "refused", code: "page_not_shown" });

  // Open on real `Desk` over `Both` and verify drawer renders cleanly.
  bringWords(FACES);
  const desk = new Desk(transportOf(h), madeUpDevice(), () => {}, () => h.now);
  desk.faces = FACES;
  await desk.open();
  const open = await desk.openJob("exam_paper", `class:Part 1`, { paper, day: TODAY, group: "Part 1" });
  expect(open?.shown).toBeDefined();
  desk.sheet = { is: "job", job: open! };
  const nodes = all(drawer(desk, layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 })));
  expect(text(nodes[0]).length).toBeGreaterThan(0);

  // R57: M1 has no automatic minutes default; Assign MUST NOT be enabled until minutes & targets are provided.
  const singleM1 = "c-atk-assign-m1";
  await buildExam(h, { paper: singleM1, student: PUPILS.vega.key, pupils: [PUPILS.vega.key], items: items.slice(0, 4) });
  h.store.write(
    {
      request_id: "move-m1-on-lms",
      actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: storeRef("paper", singleM1), state: "on_lms", lms_paper_no: "940000000444" } }],
    },
    h.utc,
  );
  const vAssignMissing = await h.view("exam_paper", { paper: singleM1, day: TODAY, group: "Part 1" }, { want_assign: true });
  expect(vAssignMissing.view.presses.some((p) => p.does === "request_effect" && !p.off)).toBe(false);
});

test("R53–R59 / contract R23, R59, R83: stale revision on set_exam_slot returns changed_since question (no silent overwrite), and yesterday's exam survives midnight until all pupils marked or left out", async () => {
  const h = await house();
  const items = seedItemMeta(h, 4);
  const paper = "c-atk-midnight";
  await buildExam(h, {
    paper,
    grade: "M1",
    pupils: [PUPILS.vega.key, PUPILS.rigel.key, PUPILS.mira.key],
    items: items.slice(0, 3),
    choose: false,
    on: "2027-01-10",
  });

  // Two devices conflict on slot 1: phone edits first, PC sends stale revision -> MUST return `changed_since` question!
  const stalePaperRev = h.revision(`paper:${paper}`);
  const staleSlotRev = h.revision(`exam_slot:${paper}|1`);
  const phoneEdit = await h.press(
    {
      do: "set_exam_slot",
      tap: "tap-phone-slot-1",
      device: "phone",
      paper,
      number: 1,
      candidates: [items[0]!, items[3]!],
      item: items[3]!,
      meant_to_catch: "Phone catch",
      expected_percent: 65,
    },
    [`paper:${paper}`, `exam_slot:${paper}|1`],
  );
  expect(phoneEdit.is).toBe("kept");

  const pcStale = await h.press({
    do: "set_exam_slot",
    tap: "tap-pc-slot-1-stale",
    device: "pc",
    saw: { [`paper:${paper}`]: stalePaperRev, [`exam_slot:${paper}|1`]: staleSlotRev },
    paper,
    number: 1,
    candidates: [items[0]!],
    item: items[0]!,
    meant_to_catch: "PC overwrite attempt",
    expected_percent: 40,
  });
  expect(pcStale).toMatchObject({ is: "question", code: "changed_since" });
  expect(h.store.m.get("exam_slot", `${paper}|1`)?.props["meant_to_catch"]).toBe("Phone catch");

  // Choose items and verify yesterday's exam is STILL open on TODAY (2027-01-11).
  const chosen = await h.press(
    {
      do: "choose_exam_items",
      tap: "tap-mid-choose",
      decided: { ...JUDGED, options: ["3"], expected: "class averages 60%", check_on: TODAY },
      paper,
      items: [items[3]!, items[1]!, items[2]!],
    },
    [`paper:${paper}`],
  );
  expect(chosen.is).toBe("kept");
  const openBefore = h.store.m.fn("sql_exams_open", {}) as { key: string; state: string }[];
  expect(openBefore.some((e) => e.key === paper)).toBe(true);

  // Mark Vega (1 of 3) -> exam MUST stay open, NOT marked after first pupil (R83)!
  const m1 = await h.press(
    { do: "mark_paper", tap: "tap-mid-mark-1", papers: [paper], student: PUPILS.vega.key, on: TODAY, items_total: 3, wrong: [] },
    [`paper:${paper}`],
  );
  expect(m1.is).toBe("kept");
  expect(h.store.m.get("paper", paper)?.props["state"]).not.toBe("marked");

  // Rigel did not sit it (`leave_out` `exam_marks`) -> 2 of 3 done, still open!
  const l1 = await h.press(
    { do: "leave_out", tap: "tap-mid-leave-2", what: "exam_marks", object: `${paper}|${PUPILS.rigel.key}`, student: PUPILS.rigel.key, on: TODAY, in_force: true },
    [`left_out:exam_marks|${paper}|${PUPILS.rigel.key}`],
  );
  expect(l1.is).toBe("kept");
  expect(h.store.m.get("paper", paper)?.props["state"]).not.toBe("marked");

  // Mira did not sit it -> all 3 accounted for, NOW exam moves to `marked` and leaves `sql_exams_open`!
  const l2 = await h.press(
    { do: "leave_out", tap: "tap-mid-leave-3", what: "exam_marks", object: `${paper}|${PUPILS.mira.key}`, student: PUPILS.mira.key, on: TODAY, in_force: true },
    [`left_out:exam_marks|${paper}|${PUPILS.mira.key}`],
  );
  expect(l2.is).toBe("kept");
  expect(h.store.m.get("paper", paper)?.props["state"]).toBe("marked");
  const openAfter = h.store.m.fn("sql_exams_open", {}) as { key: string }[];
  expect(openAfter.some((e) => e.key === paper)).toBe(false);
});
