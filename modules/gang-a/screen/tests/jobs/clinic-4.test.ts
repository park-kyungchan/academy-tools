/**
 * Order clinic-4 tests: points 1 to 7 + 200-seed property test.
 * Uses real `service/Jobs` + `MemoryStore` + `fromPress` with the invented class and real `Desk` + `clinicFace` + `model(job)`.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { approvalDigest } from "../../../contract/effect/approval.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { ITEM_TYPES, OPENED, PUPILS, SEED_TIME, SITTINGS, TEACHER, TODAY, itemKey } from "../../../contract/invented/class.ts";
import type { Call } from "../../../contract/job/kind.ts";
import { paperKey, storeRef as ref } from "../../../contract/keys.ts";
import { jobAnswer, type EffectLine, type PressAnswer } from "../../../contract/messages/api.ts";
import { press as pressForm, type Press } from "../../../contract/messages/press.ts";
import type { Outcome } from "../../../contract/ops/table.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { answerTo, fromPress } from "../../../contract/store/from-press.ts";
import { Jobs, type OpAnswers } from "../../../service/jobs.ts";
import { MemoryOnt } from "../../../service/tests/house.ts";
import { Desk } from "../../desk.ts";
import type { Face } from "../../frame.ts";
import { inventedBoard } from "../../invented/make.ts";
import clinicFace from "../../jobs/clinic.ts";
import { model as clinicModel, type ClinicModel } from "../../jobs/model/clinic.ts";
import { layoutOf } from "../../layout.ts";
import { InventedClass } from "../../transport/invented.ts";
import type { JobAsk, JobShown, Transport } from "../../transport/port.ts";
import { drawer } from "../../views/rest.ts";
import { bringWords } from "../../words.ts";
import { all, text, until, wait } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const MIRA = PUPILS.mira.key;
const NOW = "2027-01-11T09:30:00Z";
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

class FakeOps implements OpAnswers {
  readonly calls: Call[] = [];
  slowMs = 0;
  find: () => Outcome = () => ({
    is: "ok",
    data: {
      items: [
        { key: itemKey(11), label: "ZZ item 11", type: ITEM_TYPES[0].key, difficulty: "2", form: "obj", met: "no" },
        { key: itemKey(12), label: "ZZ item 12", type: ITEM_TYPES[1].key, difficulty: "3", form: "sbj", met: "no" },
        { key: itemKey(13), label: "ZZ item 13", type: ITEM_TYPES[2].key, difficulty: "4", form: "des", met: "no" },
        { key: itemKey(14), label: "ZZ item 14", type: ITEM_TYPES[0].key, difficulty: "2", form: "obj", met: "no" },
        { key: itemKey(15), label: "ZZ item 15", type: ITEM_TYPES[1].key, difficulty: "1", form: "obj", met: "no" },
        { key: itemKey(17), label: "ZZ item 17", type: ITEM_TYPES[0].key, difficulty: "3", form: "obj", met: "no" },
        { key: itemKey(18), label: "ZZ item 18", type: ITEM_TYPES[1].key, difficulty: "2", form: "obj", met: "no" },
      ],
      totalCount: 7,
      missing: { nothing: true, types: [] },
    },
  });
  async ask(c: Call): Promise<Outcome | null> {
    this.calls.push(c);
    if (this.slowMs) await Bun.sleep(this.slowMs);
    if (c.op === "item_bank.find") return this.find();
    return { is: "refused", code: "read_failed" };
  }
  others(): Promise<Record<string, unknown>> { return Promise.resolve({}); }
}

interface RigOpts {
  size?: "pc" | "phone";
  ops?: FakeOps;
  jobDelayMs?: number;
  jobGate?: { promise: Promise<void> | null };
  setup?: (m: ReturnType<typeof memoryStore>) => void;
}

async function rig(o: RigOpts = {}) {
  const m = memoryStore();
  m.batch({ request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  o.setup?.(m);
  const store = new MemoryOnt(m, () => new Date(NOW), () => Promise.resolve());
  const ops = o.ops ?? new FakeOps();
  const dir = mkdtempSync(join(tmpdir(), "clinic4-test-"));
  dirs.push(dir);
  const listeners = new Set<InventedClass>();
  const seq = { n: 1 };
  const jobs = new Jobs({
    store, ops, now: () => Date.parse(NOW), dir,
    ready: (kind, input) => { for (const inv of listeners) inv.tell({ is: "job", seq: ++seq.n, kind, input }); },
  });
  const sent: Press[] = [];

  const syncPress = (p: Press): PressAnswer => {
    sent.push(pressForm.parse(p));
    const made = fromPress(p, {
      teacher: TEACHER, now: NOW,
      find: (t, k) => m.get(t, k),
      was: (t, k, r) => m.was(t, k, r),
      ask: (fn, args) => m.fn(fn, args),
      shown: (key) => jobs.seen.shown(key),
      there: (w, obj) => jobs.seen.there(w, obj),
      ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
      draft: (pr) => {
        const v = jobs.views.find(pr);
        if (!v) return null;
        const rawInput = v.input as Record<string, unknown>;
        const stu = typeof rawInput["student"] === "string" ? rawInput["student"] : "";
        const lms = typeof rawInput["lms"] === "string" ? rawInput["lms"] : String(stu ? m.get("student", stu)?.props["student_id"] ?? "" : "");
        const filled = v.job.input.safeParse({ ...rawInput, lms });
        if (!filled.success) return null;
        const facts: Record<string, unknown> = { ...(v.facts as Record<string, unknown>) };
        for (const r of v.job.reads(filled.data, "/view", v.edits)) {
          if (r.from === "object") facts[r.name] = m.get(r.type, r.key);
          if (r.from === "store") facts[r.name] = m.fn(r.fn, typeof r.args === "function" ? r.args(facts) : r.args);
        }
        const fx = v.job.facts.safeParse(facts);
        if (!fx.success) return null;
        const d = v.job.derive(filled.data, fx.data, v.edits);
        const digest = "recipient" in pr && "kind" in pr
          ? approvalDigest({ kind: pr.kind, subject: d.subject, thing: pr.do === "approve_text" ? "" : d.thing, day: d.day, recipient: d.recipient, content: d.content })
          : "";
        return { digest, stops: d.stops, decisions: [], sittings: [], job: v.job.id, pages: v.job.view(d as never, v.size).pages.length };
      },
    });
    if (!made.ok) return { is: "refused", tap: p.tap, code: made.code };
    const r = m.batch(made.batch, NOW);
    const ans = answerTo(p.tap, r, ++seq.n);
    if (ans.is === "kept") {
      jobs.changed(p);
      if (p.do === "request_effect") {
        const line: EffectLine = {
          effect: `e-${p.tap}`, kind: p.kind, job: "clinic", subject: p.subject, thing: p.thing, day: p.day,
          state: "queued", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: p.sheets_total, stop_printer_first: false, printer: "",
        };
        for (const inv of listeners) inv.tell({ is: "effect", seq: ++seq.n, line });
      }
      const r1 = m.fn("sql_board", { students: [PUPILS.vega.key, PUPILS.rigel.key, PUPILS.mira.key], today: TODAY, recent: TODAY }) as ReturnType<typeof inventedBoard>["rows"][1];
      const r2 = m.fn("sql_board", { students: [PUPILS.altair.key, PUPILS.deneb.key, PUPILS.spica.key], today: TODAY, recent: TODAY }) as ReturnType<typeof inventedBoard>["rows"][2];
      for (const inv of listeners) inv.tell({ is: "rows", seq: ++seq.n, put: [...r1, ...r2], gone: [] });
    }
    return ans;
  };

  const baseBoard = inventedBoard();
  const rows1 = m.fn("sql_board", { students: [PUPILS.vega.key, PUPILS.rigel.key, PUPILS.mira.key], today: TODAY, recent: TODAY }) as typeof baseBoard.rows[1];
  const rows2 = m.fn("sql_board", { students: [PUPILS.altair.key, PUPILS.deneb.key, PUPILS.spica.key], today: TODAY, recent: TODAY }) as typeof baseBoard.rows[2];
  const invented = new InventedClass({ ...baseBoard, rows: { 1: rows1, 2: rows2 } }, () => ({ view: { title: "clinic", pages: [{ blocks: [] }], presses: [] }, example: true }));
  listeners.add(invented);
  invented.jobs.open("clinic", "open");

  let jobDelayMs = o.jobDelayMs ?? 0;
  const jobGate = o.jobGate ?? { promise: null };

  const transport: Transport = {
    board: (part) => invented.board(part),
    book: (ed) => invented.book(ed),
    events: (part, after, on, line) => invented.events(part, after, (e) => { if (e.is === "job" && part !== 1) return; on(e); }, line),
    settings: () => invented.settings(),
    keepSettings: (s) => invented.keepSettings(s),
    aside: (t, th) => invented.aside(t, th),
    here: () => invented.here(),
    putPhoto: (d, f) => invented.putPhoto(d, f),
    photo: (d) => invented.photo(d),
    card: (item) => invented.card(item),
    page: (d, n) => invented.page(d, n),
    read: (s) => invented.read(s),
    outbox: async (taps) => taps.map((p) => syncPress(p)),
    press: async (p) => syncPress(p),
    job: async (kind, ask: JobAsk = { input: {}, edits: {}, size: "pc" }): Promise<JobShown> => {
      if (jobGate.promise) await jobGate.promise;
      if (jobDelayMs > 0) await Bun.sleep(jobDelayMs);
      const a = await jobs.view(kind, { input: ask.input, edits: ask.edits, size: ask.size });
      if (!a) throw new Error(`no job ${kind}`);
      const parsed = jobAnswer.parse(a);
      return { view: parsed.view, example: false, answer: parsed };
    },
  };

  const device = madeUpDevice();
  const faces: readonly Face[] = [clinicFace];
  bringWords(faces);
  const desk = new Desk(transport, device, () => {}, () => Date.parse(NOW));
  desk.faces = faces;
  desk.kind = o.size ?? "pc";
  await desk.open();
  const layout = layoutOf(desk.kind === "pc" ? { width: 1280, height: 800, fold: "flat" } : { width: 360, height: 760, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 });

  const openClinic = async (subject: string = MIRA, input: Record<string, unknown> = { student: subject, day: TODAY }) => {
    const job = (await desk.openJob("clinic", subject, input))!;
    await until(() => job.ready && !job.reading, "clinic draft ready");
    const mod = (): ClinicModel | null => clinicModel(job);
    const drawn = () => { desk.sheet = { is: "job", job }; return all(drawer(desk, layout)); };
    const key = (id: string) => drawn().find((n) => n.props["data-press"] === id);
    const press = (id: string) => {
      const k = key(id);
      if (!k) return "not there";
      if (k.props["aria-disabled"]) return String(k.props["aria-label"] ?? "off");
      k.props.press!();
      // A choice rests six seconds on the device before it goes out (R92); here they are over at once. The rest itself: clinic-face.test.ts.
      if (/^(take-clinic$|choose-lms:|split:)/.test(id)) desk.flushMoments();
      return "";
    };
    const says = () => text(drawn()[0]).replace(/\s+/g, " ");
    const waitReady = async () => {
      await wait(0);
      await wait(0);
      for (const end = Date.now() + 2000; Date.now() < end;) {
        if (job.ready && !job.reading && job.heldWord() === "") return;
        await wait(2);
      }
      throw new Error("never so: clinic ready & unheld");
    };
    return { job, mod, drawn, key, press, says, waitReady };
  };

  return {
    m, ops, jobs, sent, desk, transport, openClinic,
    setJobDelay: (ms: number) => { jobDelayMs = ms; },
    jobGate,
  };
}

const seedClinicPaper = (
  m: ReturnType<typeof memoryStore>,
  o: {
    id: string; student?: string; kind?: "wrong_items" | "similar_items" | "retest";
    sources?: string[]; items?: string[]; types?: string[]; per_type?: number; dropped?: string[];
    title?: string; state?: "chosen" | "on_lms" | "printed"; lmsNo?: string;
  },
) => {
  const stu = o.student ?? MIRA;
  const kind = o.kind ?? "wrong_items";
  const paper = `c-${o.id}`;
  const dec = `d-${o.id}`;
  const actions: { request_id: string; action_type: string; parameters: Record<string, unknown> }[] = [
    {
      request_id: "1", action_type: "choose_clinic",
      parameters: {
        this: ref("lesson_decision", dec), paper: ref("paper", paper), student: ref("student", stu), teacher: ref("teacher", TEACHER),
        proposal_by: "nobody", seen: [], options: ["take"], choice: `${kind}: ${(o.items ?? []).length}`,
        blind: false, on_paper_first: false, expected: "later", check_on: "2027-02-01", device: "pc", tapped_at: NOW,
        kind, occasion: "book_or_lesson", title: o.title ?? `Clinic ${o.id}`,
        sources: (o.sources ?? [SITTINGS.mira_old]).map((s) => ref("sitting", s)),
        items: (o.items ?? []).map((k) => ref("item", k)),
        types: (o.types ?? []).map((k) => ref("item_type", k)),
        ...(o.per_type ? { per_type: o.per_type } : {}),
        dropped: (o.dropped ?? []).map((k) => ref("item", k)),
        made_on: TODAY,
      },
    },
  ];
  if (o.state === "on_lms" || o.lmsNo) {
    actions.push({ request_id: "2", action_type: "move_paper", parameters: { this: ref("paper", paper), state: "on_lms", ...(o.lmsNo ? { lms_paper_no: o.lmsNo } : {}) } });
  } else if (o.state === "printed") {
    actions.push({ request_id: "2", action_type: "move_paper", parameters: { this: ref("paper", paper), state: "printed", first_no: 1 } });
  }
  const r = m.batch({ request_id: `seed-${o.id}`, actions }, NOW);
  if (!r.ok) throw new Error(`seed-${o.id} failed: ${JSON.stringify(r)}`);
  return { paper, decision: dec };
};

// ============================================================================================================
// Point 1: A change keeps removed items out, same items in, same "+1"
// ============================================================================================================

test("clinic-4 point 1: change keeps removed item 5 out, same items in, and same +1", async () => {
  // 1a) wrong_items: take item 5 out, choose the 3 left, press change, choose again, give reason -> saved paper must NOT hold item 5
  {
    const b = await rig();
    const t = await b.openClinic(MIRA);
    expect(t.press(`take:${itemKey(5)}`)).toBe("");
    await t.waitReady();
    expect(t.says()).toContain("Take these 3");
    expect(t.press("take-clinic")).toBe("");
    await until(() => b.sent.filter((p) => p.do === "choose_clinic").length === 1);
    const first = b.sent[0] as Extract<Press, { do: "choose_clinic" }>;
    const firstPaper = paperKey(first.tap);
    expect(first.items).not.toContain(itemKey(5));
    expect(first.dropped).toContain(itemKey(5));
    await t.waitReady();

    expect(t.press(`change-clinic:${firstPaper}`)).toBe("");
    await t.waitReady();
    const cm = t.mod();
    expect(cm?.is).toBe("chooser");
    if (cm?.is === "chooser") {
      expect(cm.items?.droppedSet.has(itemKey(5))).toBe(true);
      expect(cm.primaryBar?.takeKey.text).toContain("3");
    }
    expect(t.press("take-clinic")).toBe("");
    expect(b.desk.why?.is).toBe("correction");
    b.desk.because("changed_mind");
    b.desk.flushMoments();
    await until(() => b.sent.filter((p) => p.do === "choose_clinic").length === 2);
    const second = b.sent[1] as Extract<Press, { do: "choose_clinic" }>;
    const secondPaper = paperKey(second.tap);
    const saved = b.m.get("paper", secondPaper)?.props;
    const savedItems = ((saved?.["items"] as { native_key: string }[] | undefined) ?? []).map((x) => x.native_key);
    const savedDropped = ((saved?.["dropped"] as { native_key: string }[] | undefined) ?? []).map((x) => x.native_key);
    expect(savedItems).not.toContain(itemKey(5));
    expect(savedItems.length).toBe(3);
    expect(savedDropped).toContain(itemKey(5));
    b.desk.close();
  }

  // 1b) similar_items: "+1" (per_type = 2) and a dropped item both survive pressing change
  {
    const b = await rig();
    const t = await b.openClinic(MIRA);
    expect(t.press("tray:similar_items")).toBe("");
    await t.waitReady();
    expect(t.press("per-type-plus")).toBe("");
    await t.waitReady();
    const cm0 = t.mod();
    expect(cm0?.is).toBe("chooser");
    const firstItems = cm0?.is === "chooser" ? cm0.items!.cards.map((c) => c.key) : [];
    expect(firstItems.length).toBeGreaterThanOrEqual(2);
    const dropKey = firstItems[0]!;
    expect(t.press(`take:${dropKey}`)).toBe("");
    await t.waitReady();
    expect(t.press("take-clinic")).toBe("");
    await until(() => b.sent.filter((p) => p.do === "choose_clinic").length === 1);
    const first = b.sent[0] as Extract<Press, { do: "choose_clinic" }>;
    const firstPaper = paperKey(first.tap);
    expect(first.per_type).toBe(2);
    expect(first.dropped).toEqual([dropKey]);
    await t.waitReady();

    expect(t.press(`change-clinic:${firstPaper}`)).toBe("");
    await t.waitReady();
    const cm1 = t.mod();
    expect(cm1?.is).toBe("chooser");
    if (cm1?.is === "chooser") {
      expect(cm1.items?.droppedSet.has(dropKey)).toBe(true);
      expect(cm1.items?.perTypeKeys.some((k) => k.id === "per-type-minus")).toBe(true);
    }
    expect(t.press("take-clinic")).toBe("");
    b.desk.because("changed_mind");
    b.desk.flushMoments();
    await until(() => b.sent.filter((p) => p.do === "choose_clinic").length === 2);
    const second = b.sent[1] as Extract<Press, { do: "choose_clinic" }>;
    expect(second.per_type).toBe(2);
    expect(second.dropped).toEqual([dropKey]);
    expect(new Set(second.items)).toEqual(new Set(first.items));
    b.desk.close();
  }
});

// ============================================================================================================
// Point 2: Every tray keeps its own removals, additions and choice of tests until chosen or closed
// ============================================================================================================

test("clinic-4 point 2: each tray keeps its own removals, additions and test choices across switches and re-reads, cleared on choose or close", async () => {
  const b = await rig();
  const t = await b.openClinic(MIRA);

  // In wrong_items: drop 2 items and unselect mira_new
  expect(t.press(`take:${itemKey(4)}`)).toBe("");
  await t.waitReady();
  expect(t.press(`take:${itemKey(5)}`)).toBe("");
  await t.waitReady();

  // Switch to similar_items: add +1 and drop one similar item
  expect(t.press("tray:similar_items")).toBe("");
  await t.waitReady();
  const sim0 = t.mod();
  expect(sim0?.is).toBe("chooser");
  const simDrop = sim0?.is === "chooser" ? sim0.items!.cards[0]!.key : "";
  expect(t.press("per-type-plus")).toBe("");
  await t.waitReady();
  expect(t.press(`take:${simDrop}`)).toBe("");
  await t.waitReady();

  // Switch back to wrong_items -> BOTH removals still there!
  expect(t.press("tray:wrong_items")).toBe("");
  await t.waitReady();
  await t.job.ask();
  await t.waitReady();
  const w1 = t.mod();
  expect(w1?.is).toBe("chooser");
  if (w1?.is === "chooser") {
    expect(w1.items?.droppedSet.has(itemKey(4))).toBe(true);
    expect(w1.items?.droppedSet.has(itemKey(5))).toBe(true);
  }

  // Switch to similar_items -> per_type=2 and simDrop removal still there after re-read!
  expect(t.press("tray:similar_items")).toBe("");
  await t.waitReady();
  await t.job.ask();
  await t.waitReady();
  const s1 = t.mod();
  expect(s1?.is).toBe("chooser");
  if (s1?.is === "chooser") {
    expect(s1.items?.droppedSet.has(simDrop)).toBe(true);
    expect(s1.items?.perTypeKeys.some((k) => k.id === "per-type-minus")).toBe(true);
  }

  // Also test test-selection persistence on wrong_items
  expect(t.press("tray:wrong_items")).toBe("");
  await t.waitReady();
  expect(t.press("from")).toBe("");
  expect(t.press(`source:${SITTINGS.mira_new}`)).toBe("");
  await t.waitReady();
  expect(t.press("tray:retest")).toBe("");
  await t.waitReady();
  expect(t.press("tray:wrong_items")).toBe("");
  await t.waitReady();
  const w2 = t.mod();
  expect(w2?.is).toBe("chooser");
  if (w2?.is === "chooser") {
    const miraNewRow = w2.sources?.rows.find((r) => r.key === SITTINGS.mira_new);
    expect(miraNewRow?.button.pressed).toBe(false);
    expect(w2.items?.droppedSet.has(itemKey(4))).toBe(true);
    expect(w2.items?.droppedSet.has(itemKey(5))).toBe(true);
  }

  // Closing the tool clears per-tray state
  b.desk.show(null);
  const t2 = await b.openClinic(MIRA);
  const wAfterClose = t2.mod();
  expect(wAfterClose?.is).toBe("chooser");
  if (wAfterClose?.is === "chooser") {
    expect(wAfterClose.items?.droppedSet.size).toBe(0);
    const miraNewRow = wAfterClose.sources?.rows.find((r) => r.key === SITTINGS.mira_new);
    expect(miraNewRow?.button.pressed).toBe(true);
  }
  b.desk.close();
});

// ============================================================================================================
// Point 3: Quick press on make key within 0.8 s after taking out counts once with seen items
// ============================================================================================================

test("clinic-4 point 3: quick press on take-clinic on phone while draft refreshes waits visibly and fires once with exact seen items", async () => {
  const gate: { promise: Promise<void> | null } = { promise: null };
  const b = await rig({ size: "phone", jobGate: gate });
  const t = await b.openClinic(MIRA);

  let release!: () => void;
  gate.promise = new Promise<void>((r) => { release = r; });

  // Take item 5 out; draft refresh is now blocked (simulating slow phone draft <= 0.8 s)
  expect(t.press(`take:${itemKey(5)}`)).toBe("");
  expect(t.job.ready).toBe(false);

  // While waiting for the draft, model says it waits (one word the drawing can show)
  const mw = t.mod();
  expect(mw?.is).toBe("chooser");
  if (mw?.is === "chooser") {
    expect(mw.waiting).toBeTruthy();
    expect(mw.items?.droppedSet.has(itemKey(5))).toBe(true);
    expect(mw.primaryBar?.takeKey.text).toContain("3");
  }

  // Quick press on take-clinic MUST NOT be swallowed!
  expect(t.press("take-clinic")).toBe("");
  // Second quick press while still waiting must not double-send
  const secondResult = t.press("take-clinic");
  expect(secondResult).not.toBe("");

  // Release the draft -> queued press fires ONCE with exact seen items (no item 5)
  release();
  gate.promise = null;
  // Fired, it rests its six seconds like every choice; here they are over at once.
  await until(() => { b.desk.flushMoments(); return b.sent.filter((p) => p.do === "choose_clinic").length === 1; }, "queued choose_clinic sent");
  await wait(30);
  expect(b.sent.filter((p) => p.do === "choose_clinic").length).toBe(1);
  const sent = b.sent[0] as Extract<Press, { do: "choose_clinic" }>;
  expect(sent.items).not.toContain(itemKey(5));
  expect(sent.items.length).toBe(3);
  expect(sent.dropped).toEqual([itemKey(5)]);
  b.desk.close();
});

test("a choice that waits for its draft is kept as the kind that he pressed: no other tray, unit or occasion comes between", async () => {
  const gate: { promise: Promise<void> | null } = { promise: null };
  const b = await rig({ jobGate: gate }), t = await b.openClinic(MIRA);
  let release!: () => void;
  gate.promise = new Promise<void>((r) => { release = r; });
  t.press(`take:${itemKey(5)}`);
  expect(t.press("take-clinic")).toBe("");
  for (const id of ["tray:similar_items", "tray:retest", "weak_concept"]) expect([id, t.press(id)]).not.toEqual([id, ""]);
  const m = t.mod();
  expect(m?.is === "chooser" && m.occasion.keys.every((k) => k.off === "being_kept")).toBe(true);
  // Whatever moves the tool to another sheet all the same: the choice is not kept as one of that sheet.
  release(); gate.promise = null;
  await until(() => { b.desk.flushMoments(); return b.sent.some((p) => p.do === "choose_clinic"); }, "sent");
  expect(b.sent[0]).toMatchObject({ do: "choose_clinic", kind: "wrong_items", dropped: [itemKey(5)] });
  b.desk.close();
});

test("the sheet of the tray that he has left is not taken as one of the tray that he went to", async () => {
  const gate: { promise: Promise<void> | null } = { promise: null };
  const b = await rig({ jobGate: gate }), t = await b.openClinic(MIRA);
  let release!: () => void;
  gate.promise = new Promise<void>((r) => { release = r; });
  expect(t.press("tray:similar_items")).toBe("");
  expect(t.press("take-clinic")).not.toBe("");
  release(); gate.promise = null;
  await t.waitReady(); await wait(30); b.desk.flushMoments(); await wait(30);
  expect(b.sent).toEqual([]);
  b.desk.close();
});

test("a stroke while the choice rests and no draft can be read takes nothing of the choice away", async () => {
  const b = await rig(), t = await b.openClinic(MIRA), waiting = () => b.desk.outbox.waiting.flatMap((p) => (p.do === "choose_clinic" ? [p.items.length] : []));
  t.key("take-clinic")!.props.press!();
  const [n] = waiting();
  expect(n).toBeGreaterThan(1);
  b.transport.job = () => Promise.reject(new Error("no line"));
  await t.job.ask();
  t.press(`take:${itemKey(5)}`);
  expect(waiting()).toEqual([n!]);
  b.desk.close();
});

// ============================================================================================================
// Point 4: One steady number for an item; place in new paper is a separate field
// ============================================================================================================

test("clinic-4 point 4: item keeps steady source test number (5 stays 5) and paperNumber is a separate field", async () => {
  const b = await rig();
  const t = await b.openClinic(MIRA);
  const before = t.mod();
  expect(before?.is).toBe("chooser");
  if (before?.is === "chooser") {
    const e5 = before.items?.entries.find((e) => e.key === itemKey(5));
    expect(e5?.itemNumber).toBe("5");
    expect(e5?.paperNumber).toBe(2);
  }

  // Drop item 4 (in mira_old), choose remaining 3 ([item8(#1), item5(#5), item10(#9)])
  expect(t.press(`take:${itemKey(4)}`)).toBe("");
  await t.waitReady();
  expect(t.press("take-clinic")).toBe("");
  await until(() => b.sent.filter((p) => p.do === "choose_clinic").length === 1);
  await t.waitReady();

  b.desk.settings.language = "ko";
  const after = t.mod();
  const cur = after?.is === "focused" ? after.paper : after?.is === "chooser" ? after.current : null;
  expect(cur).not.toBeNull();
  expect(cur?.role).toBe("current");
  expect(cur?.is).toBe("chosen_ours");
  if (cur?.is === "chosen_ours") {
    const i5 = cur.items.find((it) => it.key === itemKey(5))!;
    const i4 = cur.items.find((it) => it.key === itemKey(4))!;
    expect(i5.itemNumber).toBe("5");
    expect(i5.paperNumber).toBe(2);
    expect(i5.title).toContain("5번");
    expect(i5.title).not.toContain("2번");
    expect(i4.itemNumber).toBe("4");
    expect(i4.paperNumber).toBeNull();
  }
  b.desk.close();
});

// ============================================================================================================
// Point 5: Current vs older unfinished papers separated with own keys; disabled key has off + reason
// ============================================================================================================

test("clinic-4 point 5: model separates current vs older unfinished papers with own keys and every disabled key has off with reason", async () => {
  const b = await rig({
    setup: (m) => {
      // Older made paper with only 1 item (cannot take out last item -> must be off with reason)
      seedClinicPaper(m, {
        id: "old-one", student: MIRA, kind: "wrong_items",
        sources: [SITTINGS.mira_mid], items: [itemKey(5)], state: "on_lms", lmsNo: "940000000103",
      });
      // Current chosen paper with 2 items
      seedClinicPaper(m, {
        id: "cur-two", student: MIRA, kind: "wrong_items",
        sources: [SITTINGS.mira_old], items: [itemKey(4), itemKey(10)], state: "chosen",
      });
    },
  });
  const t = await b.openClinic(MIRA, { student: MIRA, day: TODAY, paper: "c-cur-two" });
  const m = t.mod();
  expect(m?.is === "focused" || m?.is === "chooser").toBe(true);
  if (m?.is === "focused") {
    expect(m.paper.paper).toBe("c-cur-two");
    expect(m.paper.role).toBe("current");
    expect(m.older.length).toBe(1);
    const old = m.older[0]!;
    expect(old.paper).toBe("c-old-one");
    expect(old.role).toBe("older");
    if (m.paper.is === "chosen_ours" && old.is === "made") {
      expect(m.paper.printKey.id).not.toBe(old.printKey.id);
      const oldTakeOut = old.items[0]!.takeOutKey!;
      expect(oldTakeOut.off).toBe("clinic_empty");
      expect(oldTakeOut.offText).toBeTruthy();
      expect(oldTakeOut.offLabel).toBeTruthy();
    }
  } else if (m?.is === "chooser") {
    expect(m.current?.paper).toBe("c-cur-two");
    expect(m.current?.role).toBe("current");
    expect(m.older.some((o) => o.paper === "c-old-one" && o.role === "older")).toBe(true);
    const old = m.older.find((o) => o.paper === "c-old-one")!;
    if (old.is === "made") {
      const oldTakeOut = old.items[0]!.takeOutKey!;
      expect(oldTakeOut.off).toBe("clinic_empty");
      expect(oldTakeOut.offText).toBeTruthy();
      expect(oldTakeOut.offLabel).toBeTruthy();
    }
  }
  b.desk.close();
});

// ============================================================================================================
// Point 6: For a change the question names what changed by item numbers, never "오답 → 오답"
// ============================================================================================================

test("clinic-4 point 6: correction question names removed/added item numbers and never '오답 → 오답'", async () => {
  const b = await rig();
  b.desk.settings.language = "ko";
  const t = await b.openClinic(MIRA);
  expect(t.press("take-clinic")).toBe("");
  await until(() => b.sent.filter((p) => p.do === "choose_clinic").length === 1);
  const firstPaper = paperKey(b.sent[0]!.tap);
  await t.waitReady();

  expect(t.press(`change-clinic:${firstPaper}`)).toBe("");
  await t.waitReady();
  expect(t.press(`take:${itemKey(5)}`)).toBe("");
  await t.waitReady();
  expect(t.press("take-clinic")).toBe("");
  expect(b.desk.why?.is).toBe("correction");
  const slipText = t.says();
  expect(slipText).toContain("빼기 5번");
  expect(slipText).not.toContain("오답 → 오답");
  expect(slipText).not.toContain("오답 \u2192 오답");
  b.desk.cancelWhy();
  b.desk.close();
});

// ============================================================================================================
// Point 7: Pictures of items stay in the model after choosing as before choosing
// ============================================================================================================

test("clinic-4 point 7: item pictures stay in the model after choosing as before choosing", async () => {
  const b = await rig();
  const t = await b.openClinic(MIRA);
  const before = t.mod();
  expect(before?.is).toBe("chooser");
  const picBefore = new Map<string, string>();
  if (before?.is === "chooser") {
    for (const e of before.items?.entries ?? []) {
      expect(e.picture).toBeTruthy();
      picBefore.set(e.key, e.picture);
    }
  }
  expect(picBefore.size).toBe(4);

  expect(t.press(`take:${itemKey(5)}`)).toBe("");
  await t.waitReady();
  expect(t.press("take-clinic")).toBe("");
  await until(() => b.sent.filter((p) => p.do === "choose_clinic").length === 1);
  await t.waitReady();

  const after = t.mod();
  const cur = after?.is === "focused" ? after.paper : after?.is === "chooser" ? after.current : null;
  expect(cur?.is).toBe("chosen_ours");
  if (cur?.is === "chosen_ours") {
    for (const it of cur.items) {
      expect(picBefore.has(it.key)).toBe(true);
      expect(it.picture).toBe(picBefore.get(it.key)!);
    }
  }
  b.desk.close();
});

// ============================================================================================================
// Property over 200 seeds: random take out, put back, "+1", other tray, draft re-read, choose, change
// ============================================================================================================

function rng(seed: number) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    return s / 0x100000000;
  };
}

test("clinic-4 property (200 seeds): pressed items and dropped match exactly what the model showed at press", async () => {
  const trays = ["tray:wrong_items", "tray:similar_items", "tray:retest"] as const;
  for (let seed = 1; seed <= 200; seed++) {
    const rand = rng(seed);
    const b = await rig();
    const t = await b.openClinic(MIRA);
    let chooseCount = 0;

    for (let step = 0; step < 6; step++) {
      const m = t.mod();
      if (!m || m.is !== "chooser") break;
      const roll = rand();

      if (roll < 0.25 && m.items && m.items.cards.length > 0) {
        // random take out or put back
        const pick = m.items.cards[Math.floor(rand() * m.items.cards.length)]!;
        m.items.take(pick.key);
        await t.waitReady();
      } else if (roll < 0.4 && m.items && m.items.perTypeKeys.length > 0) {
        // random +1 / -1
        const pk = m.items.perTypeKeys[Math.floor(rand() * m.items.perTypeKeys.length)]!;
        pk.press();
        await t.waitReady();
      } else if (roll < 0.58 && m.trays && !m.current) {
        // switch tray
        const tk = trays[Math.floor(rand() * trays.length)]!;
        const found = m.trays.keys.find((k) => k.id === tk);
        if (found) { found.press(); await t.waitReady(); }
      } else if (roll < 0.7) {
        // draft re-read in between
        await t.job.ask();
        await t.waitReady();
      } else if (m.primaryBar && !m.primaryBar.takeKey.off && m.items && m.items.entries.some((e) => !e.dropped)) {
        // choose — assert pressed items & dropped match EXACTLY what the model showed at press!
        const shownKept = m.items.entries.filter((e) => !e.dropped).map((e) => e.key);
        const shownDropped = m.items.entries.filter((e) => e.dropped).map((e) => e.key);
        m.primaryBar.takeKey.press();
        await until(
          () => {
            if (b.desk.why?.is === "correction") b.desk.because("changed_mind");
            b.desk.flushMoments();
            return b.sent.filter((p) => p.do === "choose_clinic").length === chooseCount + 1;
          },
          `seed=${seed} step=${step} ready=${t.job.ready} reading=${t.job.reading} held=${t.job.heldWord()} why=${t.job.why} stopped=${t.job.stopped} deskWhy=${JSON.stringify(b.desk.why)} takeOff=${m.primaryBar.takeKey.off}`,
          2000,
        );
        const chosen = b.sent.filter((p) => p.do === "choose_clinic")[chooseCount] as Extract<Press, { do: "choose_clinic" }>;
        chooseCount++;
        expect([seed, step, chosen.items]).toEqual([seed, step, shownKept]);
        expect([seed, step, chosen.dropped]).toEqual([seed, step, shownDropped]);
        await t.waitReady();

        // optionally press change right after choosing
        const after = t.mod();
        const curPaper = after?.is === "focused" ? after.paper : after?.is === "chooser" ? after.current : null;
        if (curPaper?.is === "chosen_ours" && rand() < 0.7) {
          curPaper.changeKey.press();
          await t.waitReady();
          const changed = t.mod();
          if (changed?.is === "chooser" && changed.items) {
            const expDropped = curPaper.items.filter((x) => x.dropped).map((x) => x.key);
            expect([seed, step, "change-dropped", [...expDropped].every((k) => changed.items!.droppedSet.has(k))]).toEqual([seed, step, "change-dropped", true]);
          }
        }
      }
    }
    b.desk.close();
  }
}, 240_000);
