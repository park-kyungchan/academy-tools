/**
 * K13 tests: item forms, pool/paper points in integer cents, non-silent runner refusals,
 * R91 draft/printed state, assign class numbers, and adversarial double-save / lost-answer / post-pool mutation checks.
 */
import { afterAll, afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { itemKey, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { jobOf } from "../../../contract/job/registry.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { evenPointsCents, formatCents, parseCents, sumCents } from "../../../contract/job/parts.ts";
import { storeRef } from "../../../contract/keys.ts";
import { Both, JUDGED } from "../../../runner/tests/both.ts";
import { standOf } from "../../stand.ts";
import { Desk } from "../../desk.ts";
import { FACES } from "../../faces.ts";
import { bringWords } from "../../words.ts";
import type { Transport } from "../../transport/port.ts";
import { all, text } from "../jobs/open.ts";
import { drawer } from "../../views/rest.ts";
import { layoutOf } from "../../layout.ts";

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
    keepSettings: async () => {},
  };
}

function seedItems(h: Both, defs: readonly { n: number; form?: "obj" | "sbj" | "des"; written?: boolean; outer?: boolean }[]): string[] {
  const actions = defs.map((d) => ({
    request_id: `k13-item-${d.n}`,
    action_type: "record_item",
    parameters: {
      this: storeRef("item", itemKey(d.n)),
      label: `ZZ k13 item ${d.n}`,
      unit: storeRef("book_unit", "ZZ01|11"),
      item_type: storeRef("item_type", "900000003001"),
      difficulty: 2,
      written: d.written ?? d.form === "des",
      ...(d.form ? { form: d.form } : {}),
      ...(d.outer === false ? {} : { outer_key: `92000000${String(d.n).padStart(4, "0")}` }),
    },
  }));
  const res = h.store.write({ request_id: `k13-seed-${defs.map((d) => `${d.n}${d.form ?? "x"}`).join("-")}`, actions }, h.utc);
  if (!res.ok) throw new Error(`seedItems failed: ${res.code} ${res.failed.join(",")}`);
  return defs.map((d) => itemKey(d.n));
}

async function buildExam(h: Both, paper: string, items: string[], points?: (string | undefined)[], opts: { choose?: boolean; grade?: string; student?: string } = {}): Promise<void> {
  const b = await h.press(
    {
      do: "begin_exam",
      tap: `tap-k13-begin-${paper}`,
      paper,
      title: `K13 ${paper}`,
      ...(opts.student ? { student: opts.student } : { grade: opts.grade ?? "M1" }),
      on: TODAY,
      pupils: [PUPILS.vega.key, PUPILS.rigel.key],
    },
    [`paper:${paper}`],
  );
  expect(b.is).toBe("kept");
  for (let i = 0; i < items.length; i++) {
    const n = i + 1;
    const pts = points?.[i];
    const r = await h.press(
      {
        do: "set_exam_slot",
        tap: `tap-k13-slot-${paper}-${n}`,
        paper,
        number: n,
        candidates: [items[i]!],
        item: items[i]!,
        meant_to_catch: `Check ${n}`,
        expected_percent: 60,
        ...(pts !== undefined ? { points: pts } : {}),
      },
      [`paper:${paper}`, `exam_slot:${paper}|${n}`],
    );
    expect(r.is).toBe("kept");
  }
  if (opts.choose !== false) {
    const rc = await h.press(
      { do: "choose_exam_items", tap: `tap-k13-choose-${paper}`, decided: { ...JUDGED, options: [String(items.length)], expected: "60%", check_on: TODAY }, paper, items },
      [`paper:${paper}`],
    );
    expect(rc.is).toBe("kept");
  }
}

test("Point 1: unknown item form stops save with item_form_unknown and slot number; pools keep true item forms", async () => {
  const h = await house();
  const keys = seedItems(h, [
    { n: 1, form: "obj" },
    { n: 2, written: false }, // unknown form!
    { n: 3, form: "sbj" },
    { n: 4, form: "des" },
  ]);
  const paper = "c-k13-form";
  await buildExam(h, paper, keys, ["25", "25", "25", "25"]);
  const v = await h.view("exam_paper", { paper, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(v.view.presses[0]?.off).toBe("item_form_unknown");
  const meta = v.view.pages.flatMap((p) => p.blocks).find((b) => b.is === "list" && b.word === "ep_meta");
  expect(meta?.is === "list" && meta.lines.find((l) => l.key === "item_form_unknown_nos")?.text).toBe("2");
  const refused = await h.send(v, "tap-k13-form-send");
  expect(refused).toMatchObject({ is: "refused", code: "item_form_unknown" });

  // Pool keeps real forms (obj, sbj, des) instead of forcing sbj.
  const poolKeys = seedItems(h, [
    { n: 5, form: "obj" },
    { n: 6, form: "sbj" },
    { n: 7, form: "des" },
  ]);
  const poolPaper = "c-k13-pool-forms";
  await buildExam(h, poolPaper, poolKeys);
  const vp = await h.view("exam_paper", { paper: poolPaper, day: TODAY, group: "Part 1" }, { as: "pool" });
  const items = (vp.content["items"] as { type: string; points?: number }[]) ?? [];
  expect(items.map((x) => x.type)).toEqual(["obj", "sbj", "des"]);
  expect(items.every((x) => !("points" in x))).toBe(true);
});

test("Point 2 & 3: runner refuses invalid exam_paper/assign content with 1-based number and reason in there; stand renders refused (not drift)", async () => {
  const h = await house();
  const keys = seedItems(h, [{ n: 1, form: "obj" }, { n: 2, form: "sbj" }]);
  const paper = "c-k13-bad-runner";
  await buildExam(h, paper, keys, ["50", "50"]);

  const insertEffect = (id: string, kind: "exam_paper" | "exam_assign", content: unknown): void => {
    const res = h.store.write({
      request_id: `k13-ins-${id}`,
      actions: [{
        request_id: "1",
        action_type: "request_effect",
        parameters: {
          this: storeRef("effect", id),
          kind,
          job: "exam_paper",
          subject: "class:Part 1",
          thing: paper,
          paper: storeRef("paper", paper),
          papers: [],
          day: TODAY,
          recipient: kind === "exam_assign" ? "lms:assign" : "lms:exam",
          digest: "a".repeat(64),
          base: "",
          content: JSON.stringify(content),
          uses: [],
          sheets_total: 0,
          device: "pc",
          teacher: storeRef("teacher", TEACHER),
          tapped_at: h.utc,
        },
      }],
    }, h.utc);
    if (!res.ok) throw new Error(`insertEffect failed: ${res.code} ${res.failed.join(",")}`);
  };

  // Pool carrying points on item 2 -> runner MUST refuse with `there` mentioning "item 2" and "pool".
  const effPool = "e-k13-pool-pts";
  insertEffect(effPool, "exam_paper", {
    as: "pool",
    name: "Bad pool",
    items: [
      { key: keys[0], outerLectureKey: "920000000001", type: "sbj", unitName: "U1" },
      { key: keys[1], outerLectureKey: "920000000002", type: "sbj", unitName: "U2", points: 0 },
    ],
  });
  await h.live(10, () => h.store.m.get("effect", effPool)?.props["state"] === "refused");
  const poolEff = h.store.m.get("effect", effPool)!.props;
  expect(poolEff["reason"]).toBe("input_invalid");
  expect(String(poolEff["there"])).toContain("item 2");
  expect(String(poolEff["there"])).toContain("points");

  // Unknown item type on item 1 -> runner MUST refuse naming "item 1" and "type".
  const effType = "e-k13-bad-type";
  insertEffect(effType, "exam_paper", {
    as: "paper",
    name: "Bad type",
    items: [
      { key: keys[0], type: "bogus", unitName: "U1", points: 50 },
      { key: keys[1], type: "sbj", unitName: "U2", points: 50 },
    ],
  });
  await h.live(10, () => h.store.m.get("effect", effType)?.props["state"] === "refused");
  const typeEff = h.store.m.get("effect", effType)!.props;
  expect(typeEff["reason"]).toBe("input_invalid");
  expect(String(typeEff["there"])).toContain("item 1");
  expect(String(typeEff["there"])).toContain("type");

  // Screen stand renders input_invalid + there as "refused", NEVER "drift".
  bringWords(FACES);
  const desk = new Desk(transportOf(h), madeUpDevice(), () => {}, () => h.now);
  desk.faces = FACES;
  const line = {
    effect: effPool,
    kind: "exam_paper" as const,
    state: "refused" as const,
    code: "input_invalid",
    there: String(poolEff["there"]),
    his: "{}",
    ask: "nothing" as const,
    cancel_s: 0,
    ahead: 0,
    sheets_total: 0,
    day: TODAY,
  };
  const st = standOf({ desk, face: FACES.find((f) => f.kind === "exam_paper")!, line, typed: new Map(), answer: undefined, ready: true } as never);
  expect(st?.is).toBe("refused");
  expect(st?.also.join(" ")).toContain("item 2");
});

test("Point 5: 16 x 4.17 + 8 x 4.16 sums to exactly 10000 cents (no float refusal) and unset 24-item paper spreads to exact 100", async () => {
  const h = await house();
  const keys = seedItems(h, Array.from({ length: 24 }, (_, i) => ({ n: i + 1, form: i < 14 ? "obj" : i < 20 ? "sbj" : "des" })));
  const pts = [...Array(16).fill("4.17"), ...Array(8).fill("4.16")];
  // Confirm the float trap itself exists in JS.
  expect(pts.reduce((a, b) => a + Number(b), 0)).not.toBe(100);
  expect(sumCents(pts)).toBe(10000);
  expect(formatCents(10000)).toBe("100");
  expect(Array.from({ length: 24 }, (_, i) => evenPointsCents(24, i)).reduce((a, b) => a + b, 0)).toBe(10000);

  const explicitPaper = "c-k13-float";
  await buildExam(h, explicitPaper, keys, pts);
  const vExplicit = await h.view("exam_paper", { paper: explicitPaper, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(vExplicit.view.presses[0]?.off).toBeUndefined();
  const kept = await h.send(vExplicit, "tap-k13-float-send");
  expect(kept.is).toBe("kept");
  await h.live(30, () => h.effect("tap-k13-float-send").state === "confirmed");
  expect(h.effect("tap-k13-float-send").state).toBe("confirmed");

  // Unset points spread evenly and are visible in view before press.
  const autoPaper = "c-k13-auto24";
  await buildExam(h, autoPaper, keys);
  const vAuto = await h.view("exam_paper", { paper: autoPaper, day: TODAY, group: "Part 1" }, { as: "paper" });
  const autoItems = (vAuto.content["items"] as { points: number }[]) ?? [];
  expect(sumCents(autoItems.map((x) => x.points))).toBe(10000);
  expect(autoItems.filter((x) => x.points === 4.17).length).toBe(16);
  expect(autoItems.filter((x) => x.points === 4.16).length).toBe(8);
  expect(vAuto.view.presses[0]?.off).toBeUndefined();

  // Partial points (one missing) refused as points_not_100.
  const partialPaper = "c-k13-partial";
  await buildExam(h, partialPaper, keys.slice(0, 2), ["100", undefined]);
  const vPartial = await h.view("exam_paper", { paper: partialPaper, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(vPartial.view.presses[0]?.off).toBe("points_not_100");
  // Sum 99.99 refused as points_not_100.
  const shortPaper = "c-k13-9999";
  await buildExam(h, shortPaper, keys.slice(0, 2), ["50", "49.99"]);
  const vShort = await h.view("exam_paper", { paper: shortPaper, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(vShort.view.presses[0]?.off).toBe("points_not_100");

  // marks.ts autoPoints sums in integer cents without float drift.
  const marksJob = jobOf("marks")!;
  const marksFx = marksJob.fixtures.ok as { input: Record<string, unknown>; facts: Record<string, unknown>; edits: Record<string, unknown> };
  const s = (marksFx.facts["sitting"] as { key: string; revision: string; props: Record<string, unknown> });
  const md = marksJob.derive(
    marksFx.input,
    {
      ...marksFx.facts,
      sitting: { ...s, props: { ...s.props, lms_points: "91.66" } },
      answers: [
        { key: "a1", revision: "r1", label: "1", result: "wrong", grading: "graded", state: "open", copied: 0, mark: "", number: 1, item: keys[0]!, points: "4.17" },
        { key: "a2", revision: "r1", label: "2", result: "wrong", grading: "graded", state: "open", copied: 0, mark: "", number: 2, item: keys[1]!, points: "4.17" },
      ],
    },
    { mode: "written", written: { a1: "right", a2: "right" } },
  );
  expect((md.content as { written?: { final_points?: string } }).written?.final_points).toBe("100");
});

test("Point 5 schema check: parseCents rejects >2 decimals and make schema enforces pool/paper point rules", () => {
  expect(parseCents("4.17")).toBe(417);
  expect(parseCents("4.175")).toBeNull();
  const examJob = jobOf("exam_paper")!;
  const poolEffect = examJob.effects.find((e) => e.kind === "exam_paper")!;
  expect(poolEffect.content.safeParse({
    as: "pool",
    name: "P",
    items: [{ key: "123", outerLectureKey: "456", type: "sbj", unitName: "U" }],
  }).success).toBe(true);
  expect(poolEffect.content.safeParse({
    as: "pool",
    name: "P",
    items: [{ key: "123", outerLectureKey: "456", type: "sbj", unitName: "U", points: 100 }],
  }).success).toBe(false);
  expect(poolEffect.content.safeParse({
    as: "paper",
    name: "P",
    items: [
      ...Array.from({ length: 16 }, (_, i) => ({ key: String(100 + i), type: "obj" as const, unitName: "U", points: 4.17 })),
      ...Array.from({ length: 8 }, (_, i) => ({ key: String(200 + i), type: "sbj" as const, unitName: "U", points: 4.16 })),
    ],
  }).success).toBe(true);
});

test("Point 6: assign refuses missing/empty class numbers (target_unknown) and names every left-out pupil before the press", async () => {
  const h = await house();
  const keys = seedItems(h, [{ n: 1, form: "obj" }, { n: 2, form: "sbj" }]);
  const paper = "c-k13-assign";
  await buildExam(h, paper, keys, ["50", "50"]);
  h.store.write({
    request_id: "k13-set-paper-no",
    actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: storeRef("paper", paper), state: "on_lms", lms_paper_no: "940000000777" } }],
  }, h.utc);

  // `edits.assign` rejects empty gradeNo/clsNo via zod.
  const examJob = jobOf("exam_paper")!;
  expect(examJob.edits.safeParse({
    as: "paper",
    assign: { name: "A", items: 2, minutes: 50, start: `${TODAY} 17:00`, end: `${TODAY} 18:00`, targets: [{ studentName: PUPILS.vega.name, studentKey: PUPILS.vega.lms, gradeNo: "", clsNo: "" }] },
  }).success).toBe(false);

  // When `read.roster` returns no class numbers, Desk assign view names every left-out pupil.
  bringWords(FACES);
  const desk = new Desk(transportOf(h), madeUpDevice(), () => {}, () => h.now);
  desk.faces = FACES;
  await desk.open();
  const open = await desk.openJob("exam_paper", "class:Part 1", { paper, day: TODAY, group: "Part 1" });
  expect(open).not.toBeNull();
  open!.typed.set("tab", "assign");
  open!.set({ want_assign: true });
  await new Promise((r) => setTimeout(r, 80));
  desk.sheet = { is: "job", job: open! };
  const txt = text(all(drawer(desk, layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 })))[0]);
  expect(txt).toContain(PUPILS.vega.name);
  expect(txt).toContain(PUPILS.rigel.name);
  expect(txt).toContain("no class number");
  expect(txt).toContain("0 class numbers read");
});

test("Attack A, B, C: two-device cross-group/day double save, killed pool save found by reconcile, and item removal refused after pool made", async () => {
  const h = await house();
  const keys = seedItems(h, [{ n: 1, form: "des" }, { n: 2, form: "sbj" }]);
  const paperA = "c-k13-two-dev";
  await buildExam(h, paperA, keys, ["50", "50"]);

  // Attack A: phone sends for class:Part 1 today; PC sends for class:M1 tomorrow.
  const vPhone = await h.view("exam_paper", { paper: paperA, day: TODAY, group: "Part 1" }, { as: "paper" }, "phone");
  const vPc = await h.view("exam_paper", { paper: paperA, day: "2027-01-12", group: "M1" }, { as: "pool" }, "pc");
  const first = await h.send(vPhone, "tap-k13-dev1", { device: "phone" });
  const second = await h.send(vPc, "tap-k13-dev2", { device: "pc" });
  expect(first.is).toBe("kept");
  expect(second).toMatchObject({ is: "refused", code: "paper_made_already" });
  await h.live(30, () => h.effect("tap-k13-dev1").state === "confirmed");
  expect(h.world.done.filter((d) => d.command === "exam save" || d.command === "exam pool-save").length).toBe(1);

  // Attack B: pool save process dies AFTER LMS saved -> reconcile confirms it without re-sending!
  const paperB = "c-k13-die-pool";
  await buildExam(h, paperB, keys);
  const vB = await h.view("exam_paper", { paper: paperB, day: TODAY, group: "Part 1" }, { as: "pool" });
  h.mode = "exam pool-save=die";
  const sentB = await h.send(vB, "tap-k13-pool-die");
  expect(sentB.is).toBe("kept");
  await h.live(10, () => h.effect("tap-k13-pool-die").state === "uncertain");
  expect(h.effect("tap-k13-pool-die").state).toBe("uncertain");
  h.mode = "ok";
  await h.live(120, () => h.effect("tap-k13-pool-die").state === "confirmed");
  expect(h.effect("tap-k13-pool-die").state).toBe("confirmed");
  expect(h.world.done.filter((d) => d.command === "exam pool-save").length).toBe(1);
  expect(Boolean(h.store.m.get("paper", paperB)?.props["lms_pool_no"])).toBe(true);

  // Attack C: taking an item out after pool was made MUST be refused (paper is `on_lms` -> `not_an_exam_draft` or `paper_made_already`).
  expect(h.store.m.get("paper", paperB)?.props["state"]).toBe("on_lms");
  const removeSlot = await h.press(
    {
      do: "set_exam_slot",
      tap: "tap-k13-remove-after-pool",
      paper: paperB,
      number: 2,
      candidates: [keys[1]!],
    },
    [`paper:${paperB}`, `exam_slot:${paperB}|2`],
  );
  expect(removeSlot.is).toBe("refused");
  const reChoose = await h.press(
    { do: "choose_exam_items", tap: "tap-k13-rechoose-after-pool", decided: { ...JUDGED, options: ["1"], expected: "60%", check_on: TODAY }, paper: paperB, items: [keys[0]!] },
    [`paper:${paperB}`],
  );
  expect(reChoose.is).toBe("refused");
});
