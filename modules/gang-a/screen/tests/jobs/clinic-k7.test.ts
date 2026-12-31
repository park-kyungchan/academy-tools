/**
 * Order K7 proof tests for `screen/desk.ts`, `contract/schema/functions.ts` (`sql_papers_open`),
 * `contract/job/kinds/clinic.ts`, `screen/transport/invented.ts`, `screen/proof/jobs/clinic.mjs`,
 * and `screen/jobs/model/clinic.ts`.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { ITEM_TYPES, OPENED, PUPILS, SITTINGS, TEACHER, TODAY, itemKey } from "../../../contract/invented/class.ts";
import clinicKind from "../../../contract/job/kinds/clinic.ts";
import type { Call } from "../../../contract/job/kind.ts";
import { effectKey, paperKey, storeRef as ref } from "../../../contract/keys.ts";
import { jobAnswer, type JobAnswer } from "../../../contract/messages/api.ts";
import type { Outcome } from "../../../contract/ops/table.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { Jobs, type OpAnswers } from "../../../service/jobs.ts";
import { MemoryOnt } from "../../../service/tests/house.ts";
import { Desk } from "../../desk.ts";
import { exampleOf } from "../../faces.ts";
import { inventedBoard } from "../../invented/make.ts";
import clinicFace from "../../jobs/clinic.ts";
import { InventedClass } from "../../transport/invented.ts";
import type { JobAsk, JobShown, Transport } from "../../transport/port.ts";
import { bench, until, wait } from "./open.ts";

const MIRA = PUPILS.mira.key;
const NOW = "2027-01-11T09:30:00Z";
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

test("K7.1 desk deduplicates the same job event arriving on both lesson part streams", async () => {
  let jobCalls = 0;
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [clinicKind]);
  const origJob = page.job.bind(page);
  page.job = (kind, ask) => { jobCalls++; return origJob(kind, ask); };
  const desk = new Desk(page, madeUpDevice(), () => {}, () => Date.parse(NOW));
  desk.faces = [clinicFace];
  await desk.open();
  await desk.openJob("clinic", MIRA, { student: MIRA, day: TODAY });
  await wait(30);
  const before = jobCalls;

  const ev = { is: "job" as const, seq: 99001, kind: "clinic" as const, input: { student: MIRA, day: TODAY } };
  desk.hear(ev, 1);
  desk.hear(ev, 2);
  await wait(30);
  expect(jobCalls - before).toBe(1);
  desk.close();
});

test("K7.2 clinic Search again sends again: true and bypasses cached non-away refusal", async () => {
  const m = memoryStore();
  const store = new MemoryOnt(m, () => new Date(NOW), () => Promise.resolve());
  const dir = mkdtempSync(join(tmpdir(), "k7-clinic-again-"));
  dirs.push(dir);
  let refuse = true;
  let calls = 0;
  const ops: OpAnswers = {
    ask: async (c: Call): Promise<Outcome> => {
      if (c.op === "item_bank.find") {
        calls++;
        if (refuse) return { is: "refused", code: "read_failed" };
        return { is: "ok", data: { items: [], totalCount: 0, missing: { nothing: true, types: [] } } };
      }
      return { is: "refused", code: "read_failed" };
    },
    others: async () => ({}),
  };
  const jobs = new Jobs({ store, ops, now: () => Date.parse(NOW), dir });
  const inv = new InventedClass(inventedBoard(), exampleOf, undefined, [clinicKind]);
  const asks: JobAsk[] = [];
  const tport: Transport = {
    board: (p) => inv.board(p), book: (e) => inv.book(e), press: (p) => inv.press(p), outbox: (t) => inv.outbox(t),
    aside: (tap, then) => inv.aside(tap, then), putPhoto: (d, f) => inv.putPhoto(d, f), photo: (d) => inv.photo(d),
    here: () => inv.here(), events: (p, a, on, l) => inv.events(p, a, on, l), read: (s) => inv.read(s),
    card: (i) => inv.card(i), page: (d, n) => inv.page(d, n), settings: () => inv.settings(), keepSettings: (s) => inv.keepSettings(s),
    async job(kind, ask): Promise<JobShown> {
      asks.push(ask);
      const v = await jobs.view(kind, { input: ask.input, edits: ask.edits, size: ask.size, ...(ask.again ? { again: ask.again } : {}) } as JobAsk);
      const answer = jobAnswer.parse(v);
      return { view: answer.view, example: false, answer };
    },
  };
  const b = await bench({ faces: [clinicFace], kinds: [clinicKind], page: Object.assign(inv, { job: tport.job.bind(tport) }) });
  const t = await b.tool(MIRA, { student: MIRA, day: TODAY });
  await until(() => t.job.ready);

  expect(t.press("tray:similar_items")).toBe("");
  await until(() => t.job.ready && calls === 1);
  expect(t.says()).toContain("The item bank gave no answer");

  refuse = false;
  expect(t.press("search-again")).toBe("");
  await until(() => t.job.ready && calls === 2);
  expect(asks.at(-1)?.again).toBe(true);
  expect(t.says()).not.toContain("The item bank gave no answer");
  b.desk.close();
});

test("K7.3 sql_papers_open returns types, per_type, and dropped; clinic derives standing paper from it, not sql_clinic_sources", () => {
  const m = memoryStore();
  m.batch({
    request_id: "k7-p3",
    actions: [
      {
        request_id: "1",
        action_type: "choose_clinic",
        parameters: {
          this: ref("lesson_decision", "d-k7-p3"),
          teacher: ref("teacher", TEACHER),
          proposal_by: "nobody", seen: [], options: ["choose"], blind: false, on_paper_first: false,
          expected: "ok", check_on: TODAY, device: "pc", tapped_at: NOW,
          choice: "similar_items: 1",
          paper: ref("paper", "c-k7-p3"),
          student: ref("student", MIRA),
          kind: "similar_items", occasion: "book_or_lesson", title: "Standing LMS clinic",
          sources: [ref("sitting", SITTINGS.mira_old)],
          items: [],
          types: [ref("item_type", ITEM_TYPES[2].key)],
          per_type: 3,
          dropped: [ref("item", itemKey(10))],
          made_on: TODAY,
        },
      },
    ],
  }, NOW);

  const open = m.fn("sql_papers_open", { students: [MIRA] }) as Record<string, unknown>[];
  const row = open.find((r) => r["key"] === "c-k7-p3");
  expect(row).toBeDefined();
  expect(JSON.parse(String(row!["types"]))).toEqual([ref("item_type", ITEM_TYPES[2].key)]);
  expect(row!["per_type"]).toBe(3);
  expect(JSON.parse(String(row!["dropped"]))).toEqual([ref("item", itemKey(10))]);

  // Deliberately pass NO full `paper` object and a DIFFERENT `item_type` in `sql_clinic_sources`.
  // Standing paper MUST show `types` and `per_type` from `papers_open`, NOT from `sources`.
  const unfinished = m.fn("sql_clinics_unfinished", { student: MIRA }) as Record<string, unknown>[];
  const derived = clinicKind.derive(
    { student: MIRA, lms: PUPILS.mira.lms, day: TODAY },
    clinicKind.facts.parse({
      unfinished,
      papers_open: open,
      sources: [
        {
          sitting: SITTINGS.mira_old, label: "Prime factors, step 2", kind: "section", taken_on: "2026-11-30",
          section: "ZZ01|11|2", answer: "a-1", item: itemKey(4), item_type: ITEM_TYPES[0].key,
          state: "open", copied: 0, number: 4, source: "lms", items_total: 12, items_wrong: 2, grading: "graded",
          result: "wrong", item_label: "ZZ item 4", type_label: ITEM_TYPES[0].label, difficulty: "2",
          form: "obj", section_title: "Step 2", course: "900000001001", book: "900000002001",
        },
        {
          sitting: SITTINGS.mira_mid, label: "Common divisors, step 1", kind: "section", taken_on: "2026-12-21",
          section: "ZZ01|12|1", answer: "a-2", item: itemKey(5), item_type: ITEM_TYPES[1].key,
          state: "open", copied: 0, number: 5, source: "lms", items_total: 10, items_wrong: 1, grading: "graded",
          result: "wrong", item_label: "ZZ item 5", type_label: ITEM_TYPES[1].label, difficulty: "2",
          form: "obj", section_title: "Step 1", course: "900000001001", book: "900000002001",
        },
      ],
    }),
    { tray: "similar_items" },
  );
  const content = derived.content as unknown as { standing: { paper: string; types: { type: string; total: number }[]; dropped_items: string[] }[] };
  const st = content.standing.find((s) => s.paper === "c-k7-p3")!;
  expect(st.types.map((t) => t.type)).toEqual([ITEM_TYPES[2].key]);
  expect(st.types[0]!.total).toBe(3);
  expect(st.dropped_items).toEqual([itemKey(10)]);
});

test("K7.4 invented class runs clinic end to end (daily tests, made clinic, chosen paper, choose/take_out/leave_out/effect with new revisions)", async () => {
  const b = await bench({ faces: [clinicFace], kinds: [clinicKind] });
  b.page.jobs.open("clinic");
  // Opening with clinic.mjs's pupil and NO paper (or empty paper string) must render a sheet without throwing.
  const t = await b.tool(MIRA, { student: MIRA, day: TODAY });
  await until(() => t.job.ready && t.job.answer !== undefined);
  const content = t.job.answer!.content as {
    daily_sources: unknown[];
    standing: { paper: string; standing: string }[];
    sources: { sitting: string; standing_state: string }[];
  };
  expect(content.daily_sources.length).toBeGreaterThanOrEqual(2);
  expect(content.standing.some((s) => s.standing === "made")).toBe(true);

  // Drop one item and choose clinic (fewest presses).
  expect(t.press(`take:${itemKey(4)}`)).toBe("");
  await until(() => t.job.ready);
  expect(t.press("take-clinic")).toBe("");
  b.desk.flushMoments(); // his six seconds
  await until(() => b.sent.some((p) => p.do === "choose_clinic"));
  const chosenTap = b.sent.find((p) => p.do === "choose_clinic")!.tap;
  const madePaper = paperKey(chosenTap);
  await until(() => t.off(`take-out:${madePaper}:${itemKey(5)}`) === undefined, `take-out key for ${madePaper}`);

  // Take one item out of the standing paper -> kept with a new revision.
  const beforeRev = t.job.answer!.saw?.[`paper:${madePaper}`] ?? "";
  expect(t.press(`take-out:${madePaper}:${itemKey(5)}`)).toBe("");
  await until(() => b.sent.some((p) => p.do === "take_out"));
  await until(() => t.job.ready && (t.job.answer?.saw?.[`paper:${madePaper}`] ?? beforeRev) !== beforeRev);

  // Leave out waives the paper with a new revision.
  const leaveAns = b.page.answer({
    do: "leave_out", what: "paper", object: madePaper, student: MIRA, on: TODAY, in_force: true,
    saw: {}, tap: "t-k7-leave-1", at: NOW, device: "pc",
  });
  expect(leaveAns.is).toBe("kept");
  if (leaveAns.is === "kept") {
    expect(leaveAns.revisions[`paper:${madePaper}`]).toBeDefined();
    expect(leaveAns.revisions[`paper:${madePaper}`]).not.toBe(beforeRev);
  }

  // Chosen LMS paper not made yet -> State 3 foot key sends request_effect and steps through to made.
  const tLms = await b.tool(MIRA, { student: MIRA, day: TODAY, paper: "c-try" });
  await until(() => tLms.job.ready && tLms.job.answer?.recipient === "lms:clinic");
  tLms.look();
  expect(tLms.press("does:make_n_on_lms")).toBe("");
  await until(() => b.sent.some((p) => p.do === "request_effect"));
  const req = b.sent.find((p) => p.do === "request_effect")!;
  expect(req.do === "request_effect" && req.thing).toBe("c-try");
  // The answer "kept" comes first and names the effect; its line follows as an event of its own, a moment later.
  await until(() => tLms.job.line !== undefined, "the line of the clinic that goes to the LMS");
  const effLine = tLms.job.line;
  expect(effLine!.effect).toBe(effectKey(req.tap));
  expect(tLms.stand().is).toBe("queued");
  b.page.jobs.step(effLine!.effect, { state: "confirmed" });
  await wait(20);
  await tLms.job.ask();
  await until(() => tLms.job.ready);
  expect((tLms.job.answer!.content as { focused_paper?: { standing: string } }).focused_paper?.standing).toBe("made");
  b.desk.close();
});

test("K7.4 clinic.mjs opens without paper:'' validation error", async () => {
  const proof = (await import("../../proof/jobs/clinic.mjs" as string)) as { input: Record<string, unknown> };
  expect("paper" in proof.input && proof.input["paper"] === "").toBe(false);
});

test("K7.5 clinic model returns plain typed states, keys, words and off reasons", async () => {
  const { model } = await import("../../jobs/model/clinic.ts");
  const b = await bench({ faces: [clinicFace], kinds: [clinicKind] });
  b.page.jobs.open("clinic");
  const t = await b.tool(MIRA, { student: MIRA, day: TODAY });
  await until(() => t.job.ready && t.job.answer !== undefined);
  const m = model(t.job);
  expect(m?.is).toBe("chooser");
  if (m?.is === "chooser") {
    expect(m.primaryBar?.takeKey.id).toBe("take-clinic");
    expect(m.primaryBar?.takeKey.text).toContain("Take these");
    expect(m.standing.some((s) => s.is === "made")).toBe(true);
    expect(m.items?.cards.length).toBe(4);
    expect(m.trays?.keys.map((k) => k.id)).toEqual(["tray:wrong_items", "tray:similar_items", "tray:retest", "weak_concept"]);
  }
  const tLms = await b.tool(MIRA, { student: MIRA, day: TODAY, paper: "c-try" });
  await until(() => tLms.job.ready && tLms.job.answer?.recipient === "lms:clinic");
  const ml = model(tLms.job);
  expect(ml?.is).toBe("lms_make");
  if (ml?.is === "lms_make") {
    expect(ml.sections.some((s) => s.is === "types" && s.types.length > 0)).toBe(true);
  }
  b.desk.close();
});
