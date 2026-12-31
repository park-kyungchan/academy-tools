/**
 * Order clinic-2 tests (specs/gang-a/jobs.md R1-R13, R30-R34, R36, R88-R92).
 * Uses real `service/Jobs` + `MemoryStore` + `fromPress` with the invented class and real `Desk` + `clinicFace`.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { approvalDigest } from "../../../contract/effect/approval.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { ITEM_TYPES, ITEMS, OPENED, PUPILS, SEED_TIME, SITTINGS, TEACHER, TODAY, UNITS, itemKey } from "../../../contract/invented/class.ts";
import { answerKey, effectKey, paperKey, storeRef as ref } from "../../../contract/keys.ts";
import { conform } from "../../../contract/job/conform.ts";
import type { Call } from "../../../contract/job/kind.ts";
import clinicKind from "../../../contract/job/kinds/clinic.ts";
import { jobAnswer, type EffectLine, type PressAnswer } from "../../../contract/messages/api.ts";
import { press as pressForm, type Press } from "../../../contract/messages/press.ts";
import type { Outcome } from "../../../contract/ops/table.ts";
import { HARDEST, SPLIT_ABOVE, clinicFromWrong, lmsCount, metWord, occasionOf } from "../../../contract/rules.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { answerTo, fromPress } from "../../../contract/store/from-press.ts";
import { WORDS } from "../../../contract/words.ts";
import clinicWords from "../../../contract/words/clinic.ts";
import { Jobs, type OpAnswers } from "../../../service/jobs.ts";
import { MemoryOnt } from "../../../service/tests/house.ts";
import { Desk } from "../../desk.ts";
import type { Face } from "../../frame.ts";
import { inventedBoard } from "../../invented/make.ts";
import clinicFace from "../../jobs/clinic.ts";
import { layoutOf } from "../../layout.ts";
import { standOf } from "../../stand.ts";
import { InventedClass } from "../../transport/invented.ts";
import type { JobAsk, JobShown, Transport } from "../../transport/port.ts";
import { drawer } from "../../views/rest.ts";
import { bringWords } from "../../words.ts";
import { all, text, until, wait } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const MIRA = PUPILS.mira.key;
const DENEB = PUPILS.deneb.key;
const ALTAIR = PUPILS.altair.key;
const NOW = "2027-01-11T09:30:00Z";
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

interface FindStub {
  items: { key: string; label: string; type: string; difficulty: string; form: string; met?: string | string[] }[];
  totalCount: number;
  missing: {
    nothing: boolean;
    types: { type: string; name: string | null; items: number | string; cached: number; unit: string }[];
    attempts?: { daysNotRead: string | { from: string; to: string }[]; sittingsWithoutItems: number; notInLms?: { count: number }; command: string | null };
  };
  leftOut?: { met?: { total: number; items: { key: string; type: string; met: string[] }[] } };
}

class FakeOps implements OpAnswers {
  readonly calls: Call[] = [];
  findOutcome: ((c: Call) => Outcome | null) | null = null;
  find: FindStub | ((c: Call) => FindStub) = () => ({
    items: [
      { key: itemKey(11), label: ITEM_TYPES[0].label, type: ITEM_TYPES[0].key, difficulty: "2", form: "obj", met: "no" },
      { key: itemKey(12), label: ITEM_TYPES[1].label, type: ITEM_TYPES[1].key, difficulty: "3", form: "sbj", met: "no" },
      { key: itemKey(13), label: ITEM_TYPES[2].label, type: ITEM_TYPES[2].key, difficulty: "4", form: "des", met: "no" },
      { key: itemKey(14), label: ITEM_TYPES[0].label, type: ITEM_TYPES[0].key, difficulty: "2", form: "obj", met: "no" },
      { key: itemKey(15), label: ITEM_TYPES[1].label, type: ITEM_TYPES[1].key, difficulty: "1", form: "obj", met: "no" },
    ],
    totalCount: 5,
    missing: { nothing: true, types: [] },
  });
  fill: ((c: Call) => Outcome) | null = null;
  testsFill: ((c: Call) => Outcome) | null = null;
  slowMs = 0;
  async ask(c: Call): Promise<Outcome | null> {
    this.calls.push(c);
    if (this.slowMs) await Bun.sleep(this.slowMs);
    if (c.op === "item_bank.find") {
      if (this.findOutcome) return this.findOutcome(c);
      return { is: "ok", data: typeof this.find === "function" ? this.find(c) : this.find };
    }
    if (c.op === "item_bank.fill") return this.fill ? this.fill(c) : { is: "ok", data: { items: [], totalCount: 0, missing: { nothing: true, types: [] }, fill: { limit: 50, fetchedItems: 2, left: { items: 0 } } } };
    if (c.op === "read.tests_fill") return this.testsFill ? this.testsFill(c) : { is: "ok", data: { sittings: 5, sittingsWithItems: 5, firstClassDay: "2026-09-07" } };
    return { is: "refused", code: "read_failed" };
  }
  others(): Promise<Record<string, unknown>> { return Promise.resolve({}); }
  n(op: string): number { return this.calls.filter((c) => c.op === op).length; }
}

interface SharedWorld {
  m: ReturnType<typeof memoryStore>;
  store: MemoryOnt;
  ops: FakeOps;
  jobs: Jobs;
  sent: Press[];
  pressDelayMs: number;
  pressGate: Promise<void> | null;
  onPress?: (p: Press) => "ok" | { refuse: string };
  syncPress: (p: Press) => PressAnswer;
  refreshBoard: (invented: InventedClass) => void;
  listeners: Set<InventedClass>;
  seq: { n: number };
}

function makeWorld(o: { ops?: FakeOps; setup?: (m: ReturnType<typeof memoryStore>) => void; gate?: "locked" | "first" | "open"; onPress?: (p: Press) => "ok" | { refuse: string } } = {}): SharedWorld {
  const m = memoryStore();
  if ((o.gate ?? "open") === "open") {
    m.batch({ request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  }
  o.setup?.(m);
  const store = new MemoryOnt(m, () => new Date(NOW), () => Promise.resolve());
  const ops = o.ops ?? new FakeOps();
  const dir = mkdtempSync(join(tmpdir(), "clinic2-test-"));
  dirs.push(dir);
  const listeners = new Set<InventedClass>();
  const seq = { n: 1 };
  const jobs = new Jobs({
    store, ops, now: () => Date.parse(NOW), dir,
    ready: (kind, input) => { for (const inv of listeners) inv.tell({ is: "job", seq: ++seq.n, kind, input }); },
  });
  const sent: Press[] = [];
  const world: SharedWorld = {
    m, store, ops, jobs, sent, pressDelayMs: 0, pressGate: null, ...(o.onPress ? { onPress: o.onPress } : {}), listeners, seq,
    refreshBoard: (inv) => {
      const r1 = m.fn("sql_board", { students: [PUPILS.vega.key, PUPILS.rigel.key, PUPILS.mira.key], today: TODAY, recent: TODAY }) as ReturnType<typeof inventedBoard>["rows"][1];
      const r2 = m.fn("sql_board", { students: [PUPILS.altair.key, PUPILS.deneb.key, PUPILS.spica.key], today: TODAY, recent: TODAY }) as ReturnType<typeof inventedBoard>["rows"][2];
      inv.tell({ is: "rows", seq: ++seq.n, put: [...r1, ...r2], gone: [] });
    },
    syncPress: (p: Press): PressAnswer => {
      sent.push(pressForm.parse(p));
      const hook = world.onPress?.(p);
      if (hook && typeof hook === "object") return { is: "refused", tap: p.tap, code: hook.refuse };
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
            effect: effectKey(p.tap), kind: p.kind, job: "clinic", subject: p.subject, thing: p.thing, day: p.day,
            state: "queued", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: p.sheets_total, stop_printer_first: false, printer: "",
          };
          for (const inv of listeners) inv.tell({ is: "effect", seq: ++seq.n, line });
        }
        for (const inv of listeners) world.refreshBoard(inv);
      }
      return ans;
    },
  };
  return world;
}

async function attachPage(world: SharedWorld, o: { size?: "pc" | "phone"; device?: ReturnType<typeof madeUpDevice>; gate?: "locked" | "first" | "open" } = {}) {
  const baseBoard = inventedBoard();
  const rows1 = world.m.fn("sql_board", { students: [PUPILS.vega.key, PUPILS.rigel.key, PUPILS.mira.key], today: TODAY, recent: TODAY }) as typeof baseBoard.rows[1];
  const rows2 = world.m.fn("sql_board", { students: [PUPILS.altair.key, PUPILS.deneb.key, PUPILS.spica.key], today: TODAY, recent: TODAY }) as typeof baseBoard.rows[2];
  const invented = new InventedClass({ ...baseBoard, rows: { 1: rows1, 2: rows2 } }, () => ({ view: { title: "clinic", pages: [{ blocks: [] }], presses: [] }, example: true }));
  world.listeners.add(invented);
  if ((o.gate ?? "open") === "open") invented.jobs.open("clinic", "open");
  if (o.gate === "first") invented.jobs.open("clinic", "first", DENEB);

  const runPress = async (p: Press): Promise<PressAnswer> => {
    if (world.pressGate) await world.pressGate;
    if (world.pressDelayMs > 0) await Bun.sleep(world.pressDelayMs);
    return world.syncPress(p);
  };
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
    read: (s, _again) => invented.read(s),
    outbox: async (taps) => {
      const out: PressAnswer[] = [];
      for (const p of taps) out.push(await runPress(p));
      return out;
    },
    press: (p) => runPress(p),
    job: async (kind, ask: JobAsk = { input: {}, edits: {}, size: "pc" }): Promise<JobShown> => {
      const a = await world.jobs.view(kind, { input: ask.input, edits: ask.edits, size: ask.size });
      if (!a) throw new Error(`no job ${kind}`);
      const parsed = jobAnswer.parse(a);
      return { view: parsed.view, example: false, answer: parsed };
    },
  };

  const device = o.device ?? madeUpDevice();
  const faces: readonly Face[] = [clinicFace];
  bringWords(faces);
  const desk = new Desk(transport, device, () => {}, () => Date.parse(NOW));
  desk.faces = faces;
  desk.kind = o.size ?? "pc";
  await desk.open();
  const layout = layoutOf(desk.kind === "pc" ? { width: 1280, height: 800, fold: "flat" } : { width: 360, height: 760, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 });

  const openClinic = async (subject: string, input: Record<string, unknown> = { student: subject, day: TODAY }) => {
    const job = (await desk.openJob("clinic", subject, input))!;
    await until(() => job.ready && !job.reading, "clinic draft ready");
    const drawn = () => { desk.sheet = { is: "job", job }; return all(drawer(desk, layout)); };
    const buttons = () => drawn().filter((n) => n.tag === "button" && typeof n.props["data-press"] === "string");
    const key = (id: string) => drawn().find((n) => n.props["data-press"] === id);
    const off = (id: string) => {
      const k = key(id);
      if (!k) return "not there";
      return k.props["aria-disabled"] ? String(k.props["aria-label"] ?? "off") : undefined;
    };
    const press = (id: string) => {
      const k = key(id);
      if (!k) return "not there";
      if (k.props["aria-disabled"]) return String(k.props["aria-label"] ?? "off");
      k.props.press!();
      // A choice rests six seconds on the device before it goes out (R92); here they are over at once. The rest itself: clinic-face.test.ts.
      if (/^(take-clinic$|choose-lms:|split:)/.test(id)) desk.flushMoments();
      return "";
    };
    const look = () => {
      const blocks = job.shown?.view.pages.flatMap((p) => p.blocks) ?? [];
      if (blocks.length > 0) job.saw(blocks.map((_, i) => i));
    };
    const says = () => text(drawn()[0]).replace(/\s+/g, " ");
    const waitReady = async () => { await wait(20); await until(() => job.ready && !job.reading && job.heldWord() === "", "clinic ready & unheld"); };
    return { job, drawn, buttons, key, off, press, look, says, stand: () => standOf(job), waitReady };
  };

  return { desk, device, invented, transport, openClinic };
}

async function rig(o: Parameters<typeof makeWorld>[0] & { size?: "pc" | "phone" } = {}) {
  const world = makeWorld(o);
  const page = await attachPage(world, { ...(o.size ? { size: o.size } : {}), ...(o.gate ? { gate: o.gate } : {}) });
  return { ...world, ...page };
}

const seedClinicPaper = (
  m: ReturnType<typeof memoryStore>,
  o: {
    id: string; student?: string; kind?: "wrong_items" | "similar_items" | "retest"; sources?: string[];
    items?: string[]; types?: string[]; per_type?: number; dropped?: string[]; title?: string;
    state?: "chosen" | "on_lms" | "printed"; attempt?: string; lmsNo?: string; effect?: "queued" | "sending" | "uncertain" | "confirmed" | "refused";
    drive?: boolean;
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
        proposal_by: "nobody", seen: [], options: ["take"], choice: `${kind}: ${(o.items ?? []).length || (o.types ?? []).length}`,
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
  if (o.state === "on_lms" || o.attempt || o.lmsNo) {
    actions.push({
      request_id: "2", action_type: "move_paper",
      parameters: { this: ref("paper", paper), state: o.state ?? "on_lms", ...(o.attempt ? { clinic_attempt: o.attempt } : {}), ...(o.lmsNo ? { lms_paper_no: o.lmsNo } : {}) },
    });
  } else if (o.state === "printed") {
    actions.push({ request_id: "2", action_type: "move_paper", parameters: { this: ref("paper", paper), state: "printed", first_no: 1 } });
  }
  const r1 = m.batch({ request_id: `seed-${o.id}`, actions }, NOW);
  if (!r1.ok) throw new Error(`seed-${o.id} failed: ${JSON.stringify(r1)}`);

  if (o.effect) {
    const eff = `e-${o.id}`;
    const effActs: { request_id: string; action_type: string; parameters: Record<string, unknown> }[] = [
      {
        request_id: "1", action_type: "request_effect",
        parameters: {
          this: ref("effect", eff), kind: "clinic", job: "clinic", subject: stu, student: ref("student", stu),
          thing: paper, paper: ref("paper", paper), papers: [], day: TODAY, recipient: "lms:clinic",
          digest: "a".repeat(64), base: "", content: "{}", uses: [], sheets_total: 0,
          teacher: ref("teacher", TEACHER), device: "pc", tapped_at: NOW,
        },
      },
    ];
    if (o.effect === "sending" || o.effect === "uncertain" || o.effect === "confirmed") {
      effActs.push({ request_id: "2", action_type: "take_turn", parameters: { effect: ref("effect", eff) } });
      effActs.push({ request_id: "3", action_type: "begin_effect", parameters: { effect: ref("effect", eff), digest: "a".repeat(64), base: "", plan_dir: "/p" } });
    }
    if (o.effect === "uncertain") {
      effActs.push({ request_id: "4", action_type: "doubt_effect", parameters: { effect: ref("effect", eff), reason: "clinic_save_effect_unknown" } });
    } else if (o.effect === "confirmed") {
      effActs.push({ request_id: "4", action_type: "confirm_effect", parameters: { effect: ref("effect", eff), readback: "{}" } });
    } else if (o.effect === "refused") {
      effActs.push({ request_id: "4", action_type: "refuse_effect", parameters: { effect: ref("effect", eff), reason: "earlier_clinic_found" } });
    }
    const r2 = m.batch({ request_id: `seed-eff-${o.id}`, actions: effActs }, NOW);
    if (!r2.ok) throw new Error(`seed-eff-${o.id} failed: ${JSON.stringify(r2)}`);
  }
  if (o.drive) {
    const eff = `e-drive-${o.id}`;
    const r3 = m.batch({
      request_id: `seed-drive-${o.id}`,
      actions: [
        {
          request_id: "1", action_type: "request_effect",
          parameters: {
            this: ref("effect", eff), kind: "drive", job: "print", subject: stu, student: ref("student", stu),
            thing: paper, papers: [ref("paper", paper)], day: TODAY, recipient: "drive:reports",
            digest: "b".repeat(64), base: "", content: "{}", uses: [], sheets_total: 0,
            teacher: ref("teacher", TEACHER), device: "pc", tapped_at: NOW,
          },
        },
        { request_id: "2", action_type: "take_turn", parameters: { effect: ref("effect", eff) } },
        { request_id: "3", action_type: "begin_effect", parameters: { effect: ref("effect", eff), digest: "b".repeat(64), base: "", plan_dir: "/d" } },
        { request_id: "4", action_type: "confirm_effect", parameters: { effect: ref("effect", eff), readback: "{}" } },
      ],
    }, NOW);
    if (!r3.ok) throw new Error(`seed-drive-${o.id} failed: ${JSON.stringify(r3)}`);
  }
  return { paper, decision: dec };
};

// ============================================================================================================
// Contract conformance
// ============================================================================================================

test("contract conform: clinic keeps its reviewed effect and passes all four fixtures", async () => {
  expect(await conform(clinicKind, memoryStore())).toEqual([]);
});

// ============================================================================================================
// Section A: Each row of the 6-state table (store -> what he sees -> exact keys -> view.presses)
// ============================================================================================================

test("A.1 state 1 (no unfinished clinic): proposed cards from sql_items_by_keys, Take these N, Take out, view.presses is []", async () => {
  const b = await rig();
  const t = await b.openClinic(MIRA);
  // view.presses MUST be [] when keys in the drawing keep (never a foot button that sends something unseen)
  expect(t.job.shown?.view.presses).toEqual([]);
  expect(t.buttons().some((k) => String(k.props["data-press"]).startsWith("does:"))).toBe(false);
  // Cards show number, unit title (from sql_book via sql_items_by_keys), type label, and level
  const s0 = t.says();
  expect(s0).toContain("Prime factors");
  expect(s0).toContain("Number of divisors");
  expect(s0).toContain("Level 4");
  expect(s0).toContain("Take these 4");
  // Drop one card -> count on the key updates to 3
  expect(t.press(`take:${itemKey(4)}`)).toBe("");
  await t.waitReady();
  expect(t.says()).toContain("Take these 3");
  // Press Take these 3 -> choose_clinic carries ONLY the 3 cards that stay (items) and 1 dropped
  expect(t.press("take-clinic")).toBe("");
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({
    do: "choose_clinic", student: MIRA, kind: "wrong_items",
    items: [itemKey(8), itemKey(5), itemKey(10)],
    dropped: [itemKey(4)],
  });
  await t.waitReady();
  // After kept and re-read, transitions directly into State 2 (chosen, items ours, not out)
  expect(t.key(`print-paper:${paperKey(b.sent[0]!.tap)}`)).toBeDefined();
  expect(t.key(`change-clinic:${paperKey(b.sent[0]!.tap)}`)).toBeDefined();
  expect(t.key("take-clinic")).toBeUndefined();
  b.desk.close();
});

test("A.2 state 2 (chosen, items ours, not out): items of paper, Print, Change it (with replaces + correction), per-item Take out, view.presses []", async () => {
  const b = await rig({
    setup: (m) => {
      seedClinicPaper(m, { id: "ours", student: MIRA, kind: "wrong_items", sources: [SITTINGS.mira_old, SITTINGS.mira_mid, SITTINGS.mira_new], items: [itemKey(4), itemKey(10), itemKey(5)] });
    },
  });
  const t = await b.openClinic(MIRA);
  expect(t.job.shown?.view.presses).toEqual([]);
  // Sees the items of that paper with unit, type, level
  const s = t.says();
  expect(s).toContain("ZZ item 4");
  expect(s).toContain("ZZ item 10");
  expect(s).toContain("ZZ item 5");
  expect(s).toContain("Prime factors");
  expect(s).toContain("Number of divisors");
  // Exact keys: Print, Change it, per-item Take out (and NO Take these N, NO Make on LMS)
  expect(t.key("print-paper:c-ours")).toBeDefined();
  expect(t.key("change-clinic:c-ours")).toBeDefined();
  expect(t.key(`take-out:c-ours:${itemKey(4)}`)).toBeDefined();
  expect(t.key("take-clinic")).toBeUndefined();

  // Press per-item Take out -> sends take_out with all items & dropped
  expect(t.press(`take-out:c-ours:${itemKey(10)}`)).toBe("");
  await until(() => b.sent.some((p) => p.do === "take_out"));
  const to = b.sent.find((p) => p.do === "take_out") as Extract<Press, { do: "take_out" }>;
  expect(to.paper).toBe("c-ours");
  expect(to.items).toEqual([itemKey(4), itemKey(10), itemKey(5)]);
  expect(to.dropped).toEqual([itemKey(10)]);
  await t.waitReady();

  // Press Change it -> chooses anew with `replaces: "c-ours"`, leaves correction out so frame asks why!
  expect(t.press("change-clinic:c-ours")).toBe("");
  await t.waitReady();
  expect(t.key("take-clinic")).toBeDefined();
  expect(t.press("take-clinic")).toBe("");
  // Frame holds for required correction reason before sending anything!
  expect(b.desk.why?.is).toBe("correction");
  expect(b.desk.why?.required).toBe(true);
  expect(b.sent.filter((p) => p.do === "choose_clinic").length).toBe(0);
  expect(t.job.heldWord()).toBe("say_why_first");
  // Pick "Changed my mind" -> sends choose_clinic with replaces: "c-ours", supersedes: "d-ours", correction: "changed_mind"
  b.desk.because("changed_mind");
  b.desk.flushMoments();
  await until(() => b.sent.some((p) => p.do === "choose_clinic"));
  const ch = b.sent.find((p) => p.do === "choose_clinic") as Extract<Press, { do: "choose_clinic" }>;
  expect(ch.replaces).toBe("c-ours");
  expect(ch.decided.supersedes).toBe("d-ours");
  expect(ch.decided.correction).toBe("changed_mind");
  expect(ch.saw["paper:c-ours"]).toBeTruthy();
  // Old paper is waived and new paper is chosen in store!
  expect(b.m.get("paper", "c-ours")?.props["state"]).toBe("waived");
  const newPaper = paperKey(ch.tap);
  expect(b.m.get("paper", newPaper)?.props["state"]).toBe("chosen");
  // Corrected twice over: close the drawer, reopen from the board's standing paper row, and change it a second time!
  await t.waitReady();
  b.desk.show(null);
  const tAgain = await b.openClinic(MIRA, { student: MIRA, day: TODAY, paper: newPaper });
  expect(tAgain.key(`change-clinic:${newPaper}`)).toBeDefined();
  expect(tAgain.press(`change-clinic:${newPaper}`)).toBe("");
  await tAgain.waitReady();
  expect(tAgain.press("take-clinic")).toBe("");
  expect(b.desk.why?.is).toBe("correction");
  expect(b.desk.why?.required).toBe(true);
  b.desk.because("new_fact");
  b.desk.flushMoments();
  await until(() => b.sent.filter((p) => p.do === "choose_clinic").length === 2);
  const ch2 = b.sent.filter((p) => p.do === "choose_clinic")[1] as Extract<Press, { do: "choose_clinic" }>;
  expect(ch2.replaces).toBe(newPaper);
  expect(b.m.get("paper", newPaper)?.props["state"]).toBe("waived");
  expect(b.m.get("paper", paperKey(ch2.tap))?.props["state"]).toBe("chosen");
  b.desk.close();
});

test("A.3 state 3 (chosen, the LMS shall pick): type name, level, count, pages_shown, Make N on the LMS in foot (view.presses), Change it in sheet, never both", async () => {
  const b = await rig({
    setup: (m) => {
      seedClinicPaper(m, {
        id: "lms1", student: MIRA, kind: "similar_items",
        sources: [SITTINGS.mira_old], items: [], types: [ITEM_TYPES[0].key, ITEM_TYPES[1].key], per_type: 1,
      });
    },
  });
  const t = await b.openClinic(MIRA, { student: MIRA, day: TODAY, paper: "c-lms1" });
  // One key in the foot (view.presses), NEVER a duplicate Make button in the sheet!
  expect(t.job.shown?.view.presses.length).toBe(1);
  expect(t.job.shown?.view.presses[0]?.does).toBe("request_effect");
  const makeBtns = t.buttons().filter((k) => /Make .* on the LMS|Make on the LMS/.test(text(k)));
  expect(makeBtns.length).toBe(1);
  expect(String(makeBtns[0]!.props["data-press"])).toMatch(/^does:/);
  // Sees each type's name, level, and number of items (B.3)
  const s = t.says();
  expect(s).toContain(ITEM_TYPES[0].label);
  expect(s).toContain(ITEM_TYPES[1].label);
  expect(s).toContain("Level 3");
  expect(s).toContain("1 item");
  // Change it key stands in the sheet
  expect(t.key("change-clinic:c-lms1")).toBeDefined();
  // Foot button is off until all blocks are seen (`look_all_first`)
  const mainId = String(makeBtns[0]!.props["data-press"]);
  expect(t.off(mainId)).toContain("Look at all of it first");
  t.look();
  expect(t.off(mainId)).toBeUndefined();
  // Press Make -> sends ONE request_effect with pages_shown matching what stood there
  expect(t.press(mainId)).toBe("");
  await until(() => b.sent.filter((p) => p.do === "request_effect").length === 1);
  const req = b.sent.find((p) => p.do === "request_effect") as Extract<Press, { do: "request_effect" }>;
  expect(req.paper).toBe("c-lms1");
  expect(req.pages_shown).toBe(t.job.shown!.view.pages.length);
  expect(req.saw["paper:c-lms1"]).toBeTruthy();
  await t.waitReady();
  // Now in State 4 (being_made): view.presses is [], no action keys of ours!
  expect(t.job.shown?.view.presses).toEqual([]);
  expect(t.key("change-clinic:c-lms1")).toBeUndefined();
  expect(t.key("print-paper:c-lms1")).toBeUndefined();
  b.desk.close();
});

test("A.4 state 4 (being made): effect line in its own words (queued, sending, uncertain, refused) and ONLY frame keys, nothing of ours", async () => {
  const cases: { state: "queued" | "sending" | "uncertain" | "refused"; expectWord: string; expectFrameKey?: string }[] = [
    { state: "queued", expectWord: "Waiting its turn", expectFrameKey: "stand:cancel" },
    { state: "sending", expectWord: "On its way" },
    { state: "uncertain", expectWord: "Not sure" },
    { state: "refused", expectWord: "An earlier clinic of this test was found", expectFrameKey: "stand:close" },
  ];
  for (const c of cases) {
    const b = await rig({
      setup: (m) => {
        seedClinicPaper(m, {
          id: `bm-${c.state}`, student: MIRA, kind: "similar_items",
          sources: [SITTINGS.mira_old], items: [], types: [ITEM_TYPES[0].key], effect: c.state,
        });
      },
    });
    const t = await b.openClinic(MIRA, { student: MIRA, day: TODAY, paper: `c-bm-${c.state}` });
    // Push the exact effect line onto desk as the service event stream does
    const effLine: EffectLine = {
      effect: `e-bm-${c.state}`, kind: "clinic", job: "clinic", subject: MIRA, thing: `c-bm-${c.state}`, day: TODAY,
      state: c.state, code: c.state === "refused" ? "earlier_clinic_found" : c.state === "uncertain" ? "clinic_save_effect_unknown" : "",
      cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: 0, stop_printer_first: false, printer: "",
    };
    b.desk.hear({ is: "effect", seq: 99, line: effLine }, 1);
    const s = t.says();
    expect(s).toContain(c.expectWord);
    // Nothing of ours in State 4!
    expect(t.job.shown?.view.presses).toEqual([]);
    const ownKeys = t.buttons().filter((k) => {
      const id = String(k.props["data-press"]);
      return !id.startsWith("stand:") && id !== "close" && id !== "details";
    });
    // The two sheets beside it only lead there and back; nothing here touches the paper.
    expect(ownKeys.map((k) => k.props["data-press"])).toEqual(["this-paper", "fresh-clinic"]);
    if (c.expectFrameKey) expect(t.key(c.expectFrameKey)).toBeDefined();
    b.desk.close();
  }
});

test("A.5 state 5 (made): number and read-back items, Print and Take out as R32 allows, view.presses []", async () => {
  const b = await rig({
    setup: (m) => {
      seedClinicPaper(m, {
        id: "made1", student: MIRA, kind: "similar_items",
        sources: [SITTINGS.mira_old], items: [itemKey(11), itemKey(12), itemKey(13)],
        state: "on_lms", lmsNo: "940000000777", attempt: "attempt-777",
      });
    },
  });
  const t = await b.openClinic(MIRA, { student: MIRA, day: TODAY, paper: "c-made1" });
  expect(t.job.shown?.view.presses).toEqual([]);
  const s = t.says();
  expect(s).toContain("940000000777");
  expect(s).toContain("ZZ item 11");
  expect(s).toContain("ZZ item 12");
  expect(s).toContain("The LMS keeps the whole paper");
  // Keys: Print and per-item Take out, NO Change it, NO Make on LMS
  expect(t.key("print-paper:c-made1")).toBeDefined();
  expect(t.key(`take-out:c-made1:${itemKey(12)}`)).toBeDefined();
  expect(t.key("change-clinic:c-made1")).toBeUndefined();
  expect(t.buttons().some((k) => String(k.props["data-press"]).startsWith("does:"))).toBe(false);
  // Press Take out on item 12
  expect(t.press(`take-out:c-made1:${itemKey(12)}`)).toBe("");
  await until(() => b.sent.some((p) => p.do === "take_out"));
  const to = b.sent.find((p) => p.do === "take_out") as Extract<Press, { do: "take_out" }>;
  expect(to.items).toEqual([itemKey(11), itemKey(12), itemKey(13)]);
  expect(to.dropped).toEqual([itemKey(12)]);
  b.desk.close();
});

test("A.6 state 6 (out): Printed or On Drive with when, and NO keys of ours", async () => {
  // Printed
  const b1 = await rig({
    setup: (m) => {
      seedClinicPaper(m, { id: "out-print", student: MIRA, kind: "wrong_items", sources: [SITTINGS.mira_old], items: [itemKey(4)], state: "printed" });
    },
  });
  const t1 = await b1.openClinic(MIRA, { student: MIRA, day: TODAY, paper: "c-out-print" });
  expect(t1.job.shown?.view.presses).toEqual([]);
  expect(t1.says()).toContain("Printed");
  expect(t1.says()).toContain(TODAY);
  expect(t1.key("print-paper:c-out-print")).toBeUndefined();
  expect(t1.key("change-clinic:c-out-print")).toBeUndefined();
  expect(t1.key(`take-out:c-out-print:${itemKey(4)}`)).toBeUndefined();
  b1.desk.close();

  // On Drive
  const b2 = await rig({
    setup: (m) => {
      seedClinicPaper(m, { id: "out-drive", student: MIRA, kind: "wrong_items", sources: [SITTINGS.mira_old], items: [itemKey(4)], state: "chosen", drive: true });
    },
  });
  const t2 = await b2.openClinic(MIRA, { student: MIRA, day: TODAY, paper: "c-out-drive" });
  expect(t2.job.shown?.view.presses).toEqual([]);
  expect(t2.says()).toContain("On Drive");
  expect(t2.says()).toContain(TODAY);
  expect(t2.key("print-paper:c-out-drive")).toBeUndefined();
  expect(t2.key("change-clinic:c-out-drive")).toBeUndefined();
  expect(t2.key(`take-out:c-out-drive:${itemKey(4)}`)).toBeUndefined();
  b2.desk.close();
});

// ============================================================================================================
// Section A: Concurrency, double tap, slow line, reload in flight, second page (phone) at the same time
// ============================================================================================================

test("A concurrency: two taps on Take these, slow line + second try, reload in flight, second page (phone) -> ONE clinic & at most ONE effect", async () => {
  // 1) Two quick taps on "Take these"
  {
    const b = await rig();
    let release!: () => void;
    b.pressGate = new Promise<void>((r) => { release = r; });
    const t = await b.openClinic(MIRA);
    expect(t.press("take-clinic")).toBe("");
    // Until its answer comes and draft is read anew, EVERY key in the drawer is off with heldWord
    expect(t.job.heldWord()).toBe("being_kept");
    expect(t.off("take-clinic")).toBeDefined();
    expect(t.press("take-clinic")).not.toBe("");
    release();
    b.pressGate = null;
    await t.waitReady();
    const clinics = (b.m.fn("sql_clinics_unfinished", { student: MIRA }) as { paper: string }[]);
    expect(new Set(clinics.map((r) => r.paper)).size).toBe(1);
    expect(b.sent.filter((p) => p.do === "choose_clinic").length).toBe(1);
    b.desk.close();
  }

  // 2) Slow line and a second try
  {
    const b = await rig();
    b.pressDelayMs = 80;
    const t = await b.openClinic(MIRA);
    expect(t.press("take-clinic")).toBe("");
    await wait(20);
    expect(t.off("take-clinic")).toBeDefined();
    expect(t.press("take-clinic")).not.toBe("");
    await t.waitReady();
    expect(b.sent.filter((p) => p.do === "choose_clinic").length).toBe(1);
    b.desk.close();
  }

  // 3) Reload and new opening while the first press is still on its way
  {
    const world = makeWorld();
    const device = madeUpDevice();
    let release!: () => void;
    world.pressGate = new Promise<void>((r) => { release = r; });
    const p1 = await attachPage(world, { device });
    const t1 = await p1.openClinic(MIRA);
    expect(t1.press("take-clinic")).toBe("");
    await wait(15);
    // Simulate reload: close desk 1, open desk 2 with same device while tap is still in device.taps!
    p1.desk.close();
    const p2 = await attachPage(world, { device });
    const t2 = await p2.openClinic(MIRA);
    // First press is still in flight -> key is off!
    expect(t2.job.heldWord()).not.toBe("");
    expect(t2.off("take-clinic")).toBeDefined();
    release();
    world.pressGate = null;
    await until(() => world.sent.filter((p) => p.do === "choose_clinic").length >= 1);
    await t2.waitReady();
    // Same idempotent tap (never a second press) and ONE clinic in store!
    expect(new Set(world.sent.filter((p) => p.do === "choose_clinic").map((p) => p.tap)).size).toBe(1);
    const clinics = world.m.fn("sql_clinics_unfinished", { student: MIRA }) as { paper: string }[];
    expect(new Set(clinics.map((r) => r.paper)).size).toBe(1);
    p2.desk.close();
  }

  // 4) Second page (the phone) at the same time -> clinic_chosen_already shows standing clinic with its key, not a code!
  {
    const world = makeWorld();
    const pc = await attachPage(world, { size: "pc" });
    const phone = await attachPage(world, { size: "phone" });
    const tPc = await pc.openClinic(MIRA);
    const tPhone = await phone.openClinic(MIRA);
    // Phone takes first
    expect(tPhone.press("take-clinic")).toBe("");
    await tPhone.waitReady();
    // PC (still showing old State 1 draft) presses Take these -> store refuses clinic_chosen_already
    expect(tPc.press("take-clinic")).toBe("");
    await until(() => world.sent.filter((p) => p.do === "choose_clinic").length === 2);
    // PC re-reads and shows the standing clinic with its Print & Change it keys, NOT the raw refusal code!
    const createdPaper = paperKey(world.sent[0]!.tap);
    await until(() => tPc.key(`print-paper:${createdPaper}`) !== undefined, "PC shows standing clinic after clinic_chosen_already");
    expect(tPc.key(`change-clinic:${createdPaper}`)).toBeDefined();
    expect(tPc.says()).not.toContain("clinic_chosen_already");
    // Store holds ONE clinic!
    const clinics = world.m.fn("sql_clinics_unfinished", { student: MIRA }) as { paper: string }[];
    expect(new Set(clinics.map((r) => r.paper)).size).toBe(1);
    pc.desk.close();
    phone.desk.close();
  }

  // 5) Second page (phone) on Make on LMS at the same time -> at most ONE effect!
  {
    const world = makeWorld({
      setup: (m) => {
        seedClinicPaper(m, { id: "race", student: MIRA, kind: "similar_items", sources: [SITTINGS.mira_old], items: [], types: [ITEM_TYPES[0].key] });
      },
    });
    const pc = await attachPage(world, { size: "pc" });
    const phone = await attachPage(world, { size: "phone" });
    const tPc = await pc.openClinic(MIRA, { student: MIRA, day: TODAY, paper: "c-race" });
    const tPhone = await phone.openClinic(MIRA, { student: MIRA, day: TODAY, paper: "c-race" });
    tPc.look();
    tPhone.look();
    const phoneMain = String(tPhone.buttons().find((k) => String(k.props["data-press"]).startsWith("does:"))!.props["data-press"]);
    const pcMain = String(tPc.buttons().find((k) => String(k.props["data-press"]).startsWith("does:"))!.props["data-press"]);
    expect(tPhone.press(phoneMain)).toBe("");
    await until(() => world.sent.filter((p) => p.do === "request_effect").length === 1);
    // PC tries to make the same paper too -> refused, at most ONE effect in store!
    expect(tPc.press(pcMain)).toBe("");
    await until(() => world.sent.filter((p) => p.do === "request_effect").length === 2);
    const effects = world.m.keys("effect").filter((k) => !k.startsWith("e-invented-opened-"));
    expect(effects.length).toBe(1);
    expect(tPc.says()).not.toContain("clinic_made_already");
    pc.desk.close();
    phone.desk.close();
  }
});

// ============================================================================================================
// Section A: Three tests for LMS -> three separate presses, each after seeing what it will make
// ============================================================================================================

test("A & R32 three tests for LMS: three separate presses, each after seeing types/levels/counts, 0 timers/polling", async () => {
  const b = await rig({
    ops: Object.assign(new FakeOps(), { find: { items: [], totalCount: 0, missing: { nothing: true, types: [] } } }),
    setup: (m) => {
      const mk = (key: string, section: string, n: number, t1: string) => [
        { request_id: `${key}-s`, action_type: "record_sitting", parameters: { this: ref("sitting", key), student: ref("student", DENEB), label: `Unit test ${n}`, kind: "section", source: "lms", section: ref("book_unit", section), date_state: "known", taken_on: `2027-01-0${n}`, read_at: NOW, try_state: "first", items_total: 5, items_wrong: 1, grading: "graded" } },
        { request_id: `${key}-1`, action_type: "record_answer", parameters: { this: ref("attempt_item", answerKey(key, 1)), student: ref("student", DENEB), sitting: ref("sitting", key), item: ref("item", t1), section: ref("book_unit", section), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: `2027-01-0${n}` } },
      ];
      m.batch({
        request_id: "three-lms",
        actions: [
          ...mk("lms:920000000001", "ZZ01|11|1", 1, itemKey(1)),
          ...mk("lms:920000000002", "ZZ01|11|2", 2, itemKey(2)),
          ...mk("lms:920000000003", "ZZ01|12|1", 3, itemKey(3)),
        ].map((a, i) => ({ ...a, request_id: String(i + 1) })),
      }, NOW);
    },
  });
  expect(lmsCount([ITEM_TYPES[0].key, ITEM_TYPES[0].key, ITEM_TYPES[1].key])).toBe(2);

  // Choose 3 separate LMS-pick clinics (one per test after good search returned 0 items)
  const t = await b.openClinic(DENEB);
  expect(t.press("tray:similar_items")).toBe("");
  await t.waitReady();
  const sittings = ["lms:920000000001", "lms:920000000002", "lms:920000000003"];
  const papers: string[] = [];
  for (const sit of sittings) {
    expect(t.press(`choose-lms:${sit}`)).toBe("");
    await until(() => b.sent.filter((p) => p.do === "choose_clinic").length === papers.length + 1);
    papers.push(paperKey(b.sent.at(-1)!.tap));
    await t.waitReady();
  }
  expect(papers.length).toBe(3);

  // Now press Make on LMS THREE separate times, each after seeing that paper's types/levels/counts!
  for (const [idx, pKey] of papers.entries()) {
    const tp = await b.openClinic(DENEB, { student: DENEB, day: TODAY, paper: pKey });
    expect(tp.says()).toContain(ITEM_TYPES[idx]!.label);
    expect(tp.says()).toContain("Level 3");
    tp.look();
    const mainBtn = tp.buttons().find((k) => String(k.props["data-press"]).startsWith("does:"))!;
    expect(mainBtn).toBeDefined();
    expect(tp.press(String(mainBtn.props["data-press"]))).toBe("");
    await until(() => b.sent.filter((p) => p.do === "request_effect").length === idx + 1);
  }
  const effects = b.m.keys("effect").filter((k) => !k.startsWith("e-invented-opened-"));
  expect(effects.length).toBe(3);
  b.desk.close();
});

// ============================================================================================================
// Section B: Points 1 through 10
// ============================================================================================================

test("B.1 refused or unanswered search says 'The item bank gave no answer' with 'Search again' and NEVER turns into LMS picks", async () => {
  // 1a) Non-away refusal
  const ops1 = new FakeOps();
  ops1.findOutcome = () => ({ is: "refused", code: "read_failed" });
  const b1 = await rig({ ops: ops1 });
  const t1 = await b1.openClinic(MIRA);
  expect(t1.press("tray:similar_items")).toBe("");
  await t1.waitReady();
  expect(t1.says()).toContain("The item bank gave no answer");
  expect(t1.key("search-again")).toBeDefined();
  expect(t1.says()).not.toContain("The LMS picks");
  expect(t1.buttons().some((k) => String(k.props["data-press"]).startsWith("choose-lms:"))).toBe(false);
  // Korean check
  b1.desk.settings.language = "ko";
  expect(t1.says()).toContain("문항 은행이 답하지 않았습니다");
  b1.desk.settings.language = "en";
  b1.desk.close();

  // 1b) Away / null answer (no runner; slowMs > SOON_MS avoids service/jobs.ts:160-182 fast-away re-ask loop)
  let failOnce = true;
  const ops2 = new FakeOps();
  ops2.slowMs = 60;
  ops2.findOutcome = () => (failOnce ? null : { is: "ok", data: { items: [], totalCount: 0, missing: { nothing: true, types: [] } } });
  const b2 = await rig({ ops: ops2 });
  const t2 = await b2.openClinic(MIRA);
  expect(t2.press("tray:similar_items")).toBe("");
  await t2.waitReady();
  expect(t2.says()).toContain("The item bank gave no answer");
  expect(t2.key("search-again")).toBeDefined();
  expect(t2.buttons().some((k) => String(k.props["data-press"]).startsWith("choose-lms:"))).toBe(false);
  // Press "Search again" -> now good search returns 0 items -> ONLY THEN is LMS pick offered!
  failOnce = false;
  ops2.slowMs = 0;
  expect(t2.press("search-again")).toBe("");
  await t2.waitReady();
  expect(t2.says()).not.toContain("The item bank gave no answer");
  expect(t2.buttons().some((k) => String(k.props["data-press"]).startsWith("choose-lms:"))).toBe(true);
  b2.desk.close();
});

test("B.2 hidden proposal: Fill first, then cards, then Take these N; nothing can be kept before Fill; Fill takes proposed value", async () => {
  const b = await rig();
  // Proposal specifically proposes ONLY mira_old and itemKey(4)
  b.invented.jobs.beside.proposals = [{
    object: `student:${MIRA}`, rule: "clinic_from_wrong@1",
    value: { kind: "wrong_items", sources: [SITTINGS.mira_old], items: [itemKey(4)] },
    reason: "clinic_from_wrong", hidden: true,
  }];
  b.invented.jobs.tellBeside();
  await until(() => (b.desk.board?.proposals.length ?? 0) === 1);
  const t = await b.openClinic(MIRA);
  // Before Fill: tray says there is a proposal, cards are hidden, nothing of it can be kept!
  expect(t.says()).toContain("Choose first, my proposal comes after");
  expect(t.says()).not.toContain("ZZ item 4");
  expect(t.key("reveal-proposal")).toBeDefined();
  // No Take these N enabled before Fill
  expect(t.key("take-clinic") === undefined || t.off("take-clinic") !== undefined).toBe(true);
  expect(b.sent.length).toBe(0);

  // Press Fill -> takes the proposed value (only mira_old, only itemKey(4)) and shows the card!
  expect(t.press("reveal-proposal")).toBe("");
  await t.waitReady();
  expect(t.says()).toContain("ZZ item 4");
  expect(t.says()).toContain("Take these 1");
  expect(t.press("take-clinic")).toBe("");
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({
    do: "choose_clinic", student: MIRA, kind: "wrong_items",
    sources: [SITTINGS.mira_old], items: [itemKey(4)],
  });
  expect((b.sent[0] as Extract<Press, { do: "choose_clinic" }>).decided.blind).toBe(false);
  b.desk.close();
});

test("B.4 wrong answers without item in cache are named by number ('Not in the bank: 7, 12') and teacher chooses without them or LMS makes the whole", async () => {
  const b = await rig({
    setup: (m) => {
      // Add a sitting for Altair with 1 cached wrong answer (#6 already in altair) + 2 wrong answers WITHOUT item (#7, #12), and bind book_no so LMS can make the whole
      m.batch({
        request_id: "unbanked-wrong",
        actions: [
          { request_id: "1", action_type: "note_book_no", parameters: { this: ref("student_book", `${ALTAIR}|ZZ01`), book_no: "900000002001" } },
          { request_id: "2", action_type: "record_answer", parameters: { this: ref("attempt_item", answerKey(SITTINGS.altair, 7)), student: ref("student", ALTAIR), sitting: ref("sitting", SITTINGS.altair), section: ref("book_unit", "ZZ01|21|1"), number: 7, label: "7", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
          { request_id: "3", action_type: "record_answer", parameters: { this: ref("attempt_item", answerKey(SITTINGS.altair, 12)), student: ref("student", ALTAIR), sitting: ref("sitting", SITTINGS.altair), section: ref("book_unit", "ZZ01|21|1"), number: 12, label: "12", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
        ],
      }, NOW);
    },
  });
  const t = await b.openClinic(ALTAIR);
  // Named by number: "Not in the bank: 7, 12" (never left off silently!)
  expect(t.says()).toContain("Not in the bank: 7, 12");
  // Option 1: Take these 1 (without 7, 12)
  expect(t.says()).toContain("Take these 1");
  // Option 2: Let the LMS make the whole
  expect(t.key(`choose-lms:${SITTINGS.altair}`)).toBeDefined();
  expect(t.press(`choose-lms:${SITTINGS.altair}`)).toBe("");
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "choose_clinic", student: ALTAIR, kind: "wrong_items", sources: [SITTINGS.altair], items: [] });
  b.desk.close();
});

test("B.6 Add this DailyTest adds it to sources; each test can be taken in or out by itself (even together)", async () => {
  const b = await rig({
    setup: (m) => {
      m.batch({
        request_id: "add-dt-b6",
        actions: [
          { request_id: "1", action_type: "record_sitting", parameters: { this: ref("sitting", "lms:910000000099"), student: ref("student", MIRA), label: "DailyTest Basic", kind: "daily_test", source: "lms", section: ref("book_unit", "ZZ01|12|1"), date_state: "known", taken_on: "2027-01-09", read_at: NOW, try_state: "first", items_total: 5, items_wrong: 1, grading: "graded" } },
          { request_id: "2", action_type: "record_answer", parameters: { this: ref("attempt_item", answerKey("lms:910000000099", 1)), student: ref("student", MIRA), sitting: ref("sitting", "lms:910000000099"), item: ref("item", itemKey(25)), section: ref("book_unit", "ZZ01|12|1"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-09" } },
        ],
      }, NOW);
    },
  });
  const t = await b.openClinic(MIRA);
  // Start: 3 regular tests -> 4 items; DailyTest excluded
  expect(t.says()).toContain("Take these 4");
  // Take out mira_old (2 items) by itself -> 2 items remain. The tests lie under the line that names how many they are.
  expect(t.key(`source:${SITTINGS.mira_old}`)).toBeUndefined();
  expect(t.press("from")).toBe("");
  expect(t.press(`source:${SITTINGS.mira_old}`)).toBe("");
  await t.waitReady();
  expect(t.says()).toContain("Take these 2");
  // NOW press "Add this DailyTest" AFTER taking out mira_old -> MUST add DailyTest (now 3 items)!
  expect(t.press("daily:lms:910000000099")).toBe("");
  await t.waitReady();
  expect(t.says()).toContain("Take these 3");
  // Take mira_old back in -> 5 items!
  expect(t.press(`source:${SITTINGS.mira_old}`)).toBe("");
  await t.waitReady();
  expect(t.says()).toContain("Take these 5");
  // Leave DailyTest out -> 4 items!
  expect(t.press("daily:lms:910000000099")).toBe("");
  await t.waitReady();
  expect(t.says()).toContain("Take these 4");
  b.desk.close();
});

test("B.7 weak concept turns book unit into LMS unit via book map; unmapped unit says so and NEVER searches wrong types", async () => {
  // 1) Mapped unit in ZZ01 (ZZ01|12 -> LMS unit "12")
  const ops = new FakeOps();
  const b = await rig({ ops });
  const t = await b.openClinic(MIRA);
  expect(t.press("weak_concept")).toBe("");
  await t.waitReady();
  const findCall = ops.calls.find((c) => c.op === "item_bank.find");
  expect(findCall).toBeDefined();
  expect(findCall!.input["unit"]).toBe("12"); // ZZ01|12 (Mira's at_unit) mapped to "12"!
  expect(findCall!.input["types"]).toBeUndefined(); // NEVER searches wrong types!
  b.desk.close();

  // 2) Unmapped unit (own: book without LMS map) -> says so, offers nothing, ZERO item_bank.find calls!
  const ops2 = new FakeOps();
  const b2 = await rig({
    ops: ops2,
    setup: (m) => {
      m.batch({
        request_id: "own-book-unmapped",
        actions: [
          { request_id: "1", action_type: "end_book", parameters: { this: ref("student_book", `${ALTAIR}|ZZ01`), state: "finished", until_on: "2027-01-10" } },
          { request_id: "2", action_type: "record_book", parameters: { this: ref("book", "own:local-book"), title: "Local Notes" } },
          { request_id: "3", action_type: "record_edition", parameters: { this: ref("book_edition", "own:local-book"), book: ref("book", "own:local-book"), label: "Local Notes" } },
          { request_id: "4", action_type: "record_unit", parameters: { this: ref("book_unit", "own:local-unit"), edition: ref("book_edition", "own:local-book"), level: "small", title: "Custom Unit", position: 1 } },
          { request_id: "5", action_type: "give_book", parameters: { this: ref("student_book", `${ALTAIR}|own:local-book`), student: ref("student", ALTAIR), edition: ref("book_edition", "own:local-book"), role: "main", from_on: "2027-01-10", at_unit: ref("book_unit", "own:local-unit") } },
        ],
      }, NOW);
    },
  });
  const t2 = await b2.openClinic(ALTAIR);
  expect(t2.press("weak_concept")).toBe("");
  await t2.waitReady();
  expect(ops2.n("item_bank.find")).toBe(0); // NEVER searches wrong types!
  expect(t2.says()).toContain("no link to the LMS item bank");
  expect(t2.key("take-clinic") === undefined || t2.off("take-clinic") !== undefined).toBe(true);
  b2.desk.close();
});

test("B.8 R34 five-case table + no LMS number / no reading -> 'Not known whether he met it'", async () => {
  // Five cases of R34 (exact table)
  const r34Table: [string, FindStub["missing"]["attempts"], ReturnType<typeof metWord>, string][] = [
    ["all read", undefined, { word: "not_met" }, "Not met"],
    ["only today unread", { daysNotRead: [{ from: TODAY, to: TODAY }], sittingsWithoutItems: 0, command: "assessments --fill" }, { word: "not_met_yesterday" }, "Not met up to yesterday"],
    ["multiple days unread", { daysNotRead: [{ from: "2027-01-08", to: TODAY }], sittingsWithoutItems: 0, command: "assessments --fill" }, { word: "not_known_days", n: 4 }, "Not known: 4 days not read"],
    ["sittings without items", { daysNotRead: [{ from: TODAY, to: TODAY }], sittingsWithoutItems: 2, command: "assessments --fill" }, { word: "not_known_tests", n: 2 }, "Not known: 2 tests without their items"],
    ["first class day unknown", { daysNotRead: "all", sittingsWithoutItems: 0, command: "assessments --fill" }, { word: "not_known_yet" }, "Not known yet"],
  ];
  for (const [label, attempts, expectedRule, expectedText] of r34Table) {
    expect([label, metWord({ missing: attempts ? { attempts } : {} }, TODAY)]).toEqual([label, expectedRule]);
    const ops = new FakeOps();
    ops.find = {
      items: [{ key: itemKey(11), label: "Sample", type: ITEM_TYPES[0].key, difficulty: "2", form: "obj", met: "no" }],
      totalCount: 1,
      missing: { nothing: !attempts, types: [], ...(attempts ? { attempts } : {}) },
    };
    const b = await rig({ ops });
    const t = await b.openClinic(MIRA);
    expect(t.press("tray:similar_items")).toBe("");
    await t.waitReady();
    expect(t.says()).toContain(expectedText);
    expect(t.off("take-clinic")).toBeUndefined();
    b.desk.close();
  }

  // Case 6: pupil without LMS number -> MUST say "Not known whether he met it", NEVER "Not met"!
  const bNoLms = await rig({
    setup: (m) => {
      m.batch({
        request_id: "no-lms-pupil",
        actions: [
          { request_id: "1", action_type: "register_student", parameters: { student: ref("student", "p-nolms"), slug: "p-nolms", name: "NoLms", status: "active" } },
          { request_id: "2", action_type: "enroll_student", parameters: { this: ref("enrollment", `p-nolms|${TEACHER}|2027-01-01`), student: ref("student", "p-nolms"), teacher: ref("teacher", TEACHER), class_label: "Part 1", part: 1, weekdays: ["mon"], from_on: "2027-01-01" } },
          { request_id: "3", action_type: "give_book", parameters: { this: ref("student_book", "p-nolms|ZZ01"), student: ref("student", "p-nolms"), edition: ref("book_edition", "ZZ01"), role: "main", from_on: "2027-01-01", at_unit: ref("book_unit", "ZZ01|11") } },
          { request_id: "4", action_type: "record_sitting", parameters: { this: ref("sitting", "own:nl-1"), student: ref("student", "p-nolms"), label: "Paper test", kind: "section", source: "paper", section: ref("book_unit", "ZZ01|11|1"), date_state: "known", taken_on: "2027-01-06", read_at: NOW, try_state: "first", items_total: 5, items_wrong: 1, grading: "graded" } },
          { request_id: "5", action_type: "record_answer", parameters: { this: ref("attempt_item", answerKey("own:nl-1", 1)), student: ref("student", "p-nolms"), sitting: ref("sitting", "own:nl-1"), item: ref("item", itemKey(1)), section: ref("book_unit", "ZZ01|11|1"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-06" } },
        ],
      }, NOW);
    },
  });
  const tNoLms = await bNoLms.openClinic("p-nolms");
  expect(tNoLms.press("tray:similar_items")).toBe("");
  await tNoLms.waitReady();
  expect(tNoLms.says()).toContain("Not known whether he met it");
  expect(tNoLms.says()).not.toContain("Not met");
  bNoLms.desk.close();
});

test("B.9 occasion lit by rule, changed by one press, goes into press as seen; B.10 no DT/ZT sentence anywhere", async () => {
  const b = await rig();
  const t = await b.openClinic(MIRA);
  // B.10: DT/ZT sentence is completely gone
  expect(t.says()).not.toContain("DT/ZT");
  expect(Object.hasOwn(clinicWords, "clinic.dtzt_note")).toBe(false);
  // B.9: occasion lit by rule, and named by the line before it is opened
  const line = text(t.key("from"));
  expect(t.press("from")).toBe("");
  expect(line).toContain(text(t.key(`occasion:${occasionOf("section", "wrong_items")}`)).trim());
  expect(t.key(`occasion:${occasionOf("section", "wrong_items")}`)?.props["aria-pressed"]).toBe("true");
  // Change by one press -> goes into press as seen!
  expect(t.press("occasion:exam_common")).toBe("");
  await t.waitReady();
  expect(t.key("occasion:exam_common")?.props["aria-pressed"]).toBe("true");
  expect(t.press("take-clinic")).toBe("");
  await until(() => b.sent.length === 1);
  expect((b.sent[0] as Extract<Press, { do: "choose_clinic" }>).occasion).toBe("exam_common");
  b.desk.close();
});

test("R33 search cache-first: Fetch 50 runs only on press for fetchable types; R31 hardest level & split > 15; R36 words clean in EN & KO", async () => {
  const ops = new FakeOps();
  ops.find = {
    items: [
      { key: itemKey(11), label: "Sample", type: ITEM_TYPES[0].key, difficulty: "2", form: "obj", met: "no" },
      { key: itemKey(16), label: "Hard", type: ITEM_TYPES[0].key, difficulty: String(HARDEST), form: "des", met: "no" },
    ],
    totalCount: 2,
    missing: {
      nothing: false,
      types: [
        { type: ITEM_TYPES[0].key, name: ITEM_TYPES[0].label, items: "not known", cached: 0, unit: "101" },
        { type: ITEM_TYPES[1].key, name: ITEM_TYPES[1].label, items: "not known", cached: 0, unit: "not known" },
      ],
    },
  };
  const b = await rig({
    ops,
    setup: (m) => {
      m.batch({ request_id: "exc-h", actions: [{ request_id: "1", action_type: "set_exception", parameters: { this: ref("standard_exception", "ex-h"), student: ref("student", MIRA), about: "clinic_hardest", text: "No hardest" } }] }, NOW);
    },
  });
  const t = await b.openClinic(MIRA);
  expect(t.press("tray:similar_items")).toBe("");
  await t.waitReady();
  expect(ops.n("item_bank.fill")).toBe(0);
  // Hardest item (itemKey(16), difficulty 4 in store) excluded
  expect(t.says()).not.toContain("ZZ item 16");
  expect(t.says()).toContain("Missing in the bank");
  expect(t.press("fetch-50")).toBe("");
  await until(() => ops.n("item_bank.fill") === 1);
  expect(ops.calls.find((c) => c.op === "item_bank.fill")!.input["types"]).toEqual([ITEM_TYPES[0].key]);

  // Every word in clinicWords valid & no raw codes on screen in EN or KO
  for (const [k, [en, ko]] of Object.entries(clinicWords)) {
    expect([k, /[가-힣]/.test(en), /[가-힣]|%/.test(ko)]).toEqual([k, false, true]);
    expect(Object.hasOwn(WORDS, k)).toBe(true);
  }
  for (const lang of ["en", "ko"] as const) {
    b.desk.settings.language = lang;
    const shown = t.says();
    for (const forbidden of [MIRA, ITEM_TYPES[0].key, "ZZ01|11", "wrong_items", "similar_items", "book_or_lesson", "clinic_chosen_already"]) {
      expect([lang, forbidden, shown.includes(forbidden)]).toEqual([lang, forbidden, false]);
    }
  }
  b.desk.close();

  // Split > 15 rule check
  const manyRows = Array.from({ length: SPLIT_ABOVE + 2 }, (_, i) => ({
    sitting: SITTINGS.mira_old, label: "Test", kind: "section", taken_on: "2027-01-01", section: i < 8 ? "ZZ01|11|1" : "ZZ01|12|1",
    answer: `a-${i}`, item: itemKey(i + 1), item_type: ITEM_TYPES[0].key, state: "open", copied: 0, number: i + 1,
  }));
  expect(clinicFromWrong("wrong_items", { rows: manyRows, found: [], without_hardest: false, with_daily: [] }).split.length).toBe(2);
  expect(clinicFace.number).toBe("or_none");
  expect(ITEMS.length).toBe(30);
  expect(UNITS.length).toBeGreaterThan(0);

  // Nothing is pressed before it is read (`!job.answer` or `job.reading` draws nothing and sends nothing)
  const bUnread = await rig();
  const unreadJob = await bUnread.desk.openJob("clinic", MIRA, { student: MIRA, day: TODAY });
  unreadJob!.shown = null;
  expect(clinicFace.draw!(unreadJob!)).toBeNull();
  // Only what is due hangs out: input returns null for a row of a later day
  expect(clinicFace.input({ key: MIRA, name: "Mira" } as never, { key: "c-later", day: "2027-01-12" } as never, TODAY)).toBeNull();
  bUnread.desk.close();
});

test("Every key of every state is pressed once (foot included) without throwing or leaving invalid store state", async () => {
  // Press every enabled key in State 1, State 2, State 3, State 5, State 6 (fresh rig per key)
  const states: { name: string; setup?: (m: ReturnType<typeof memoryStore>) => void; input?: Record<string, unknown>; look?: boolean }[] = [
    { name: "state1" },
    { name: "state2", setup: (m) => { seedClinicPaper(m, { id: "k2", items: [itemKey(4), itemKey(10)] }); }, input: { student: MIRA, day: TODAY, paper: "c-k2" } },
    { name: "state3", setup: (m) => { seedClinicPaper(m, { id: "k3", kind: "similar_items", items: [], types: [ITEM_TYPES[0].key] }); }, input: { student: MIRA, day: TODAY, paper: "c-k3" }, look: true },
    { name: "state5", setup: (m) => { seedClinicPaper(m, { id: "k5", kind: "similar_items", items: [itemKey(11), itemKey(12)], state: "on_lms", lmsNo: "940000000111" }); }, input: { student: MIRA, day: TODAY, paper: "c-k5" } },
    { name: "state6", setup: (m) => { seedClinicPaper(m, { id: "k6", items: [itemKey(4)], state: "printed" }); }, input: { student: MIRA, day: TODAY, paper: "c-k6" } },
  ];
  for (const st of states) {
    const probe = await rig({ ...(st.setup ? { setup: st.setup } : {}) });
    const t0 = await probe.openClinic(MIRA, st.input ?? { student: MIRA, day: TODAY });
    if (st.look) t0.look();
    if (t0.key("from")) t0.press("from"); // its tests and reasons are keys of this state too
    const ids = t0.buttons()
      .filter((k) => !k.props["aria-disabled"])
      .map((k) => String(k.props["data-press"]))
      .filter((id) => id !== "close");
    probe.desk.close();

    for (const id of ids) {
      const b = await rig({ ...(st.setup ? { setup: st.setup } : {}) });
      const t = await b.openClinic(MIRA, st.input ?? { student: MIRA, day: TODAY });
      if (st.look) t.look();
      if (!t.key(id)) t.press("from");
      expect([st.name, id, t.press(id)]).toEqual([st.name, id, ""]);
      await wait(30);
      // Pressing any key never causes an unhandled refusal in store
      const refused = [...b.desk.said.values()].filter((s) => s.how === "refused");
      expect([st.name, id, refused.map((r) => r.answer)]).toEqual([st.name, id, []]);
      b.desk.close();
    }
  }
}, 60_000);
