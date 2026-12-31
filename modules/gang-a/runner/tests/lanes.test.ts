/** Lanes: printer and drive run beside the loop; LMS calls stay one at a time; a resting message holds only its pupil's day. */
import { afterAll, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalDigest, baseDigest, sha256 } from "../../contract/effect/approval.ts";
import { effectFromStore } from "../../contract/effect/store.ts";
import { REPORT_NO, reportForm, reportPage, reportShows } from "../../contract/invented/report.ts";
import type { Run } from "../../contract/job/carry-out.ts";
import { contentNow } from "../../contract/store/content.ts";
import type { Batch, BatchAnswer, StoredObject } from "../../contract/store/memory.ts";
import { Files } from "../files.ts";
import { Journal } from "../journal.ts";
import { main, sleeper } from "../main.ts";
import { Turns } from "../resources.ts";
import { BEAT_MS, Runner } from "../runner.ts";
import { Says } from "../says.ts";
import type { RunnerSettings } from "../settings.ts";
import { StoreAway, type RunnerStore, type StoreRead, type StoreReadAnswer } from "../store.ts";

setDefaultTimeout(30_000);

const DAY = "2027-01-12";
const S = 1000;
const BASE_TIME = Date.parse("2027-01-12T09:00:00Z");
const tempDirs: string[] = [];

afterAll(() => {
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
});

function tmpDir(prefix = "gang-a-lanes-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

class Stub implements RunnerStore {
  o = new Map<string, StoredObject>();
  kept: string[] = [];
  away = false;
  loseNext = "";
  constructor(readonly now: () => number) {}
  put(type: string, key: string, props: Record<string, unknown>): void {
    this.o.set(`${type}:${key}`, { key, revision: "1", props });
  }
  get(type: string, key: string): StoredObject | null {
    if (this.away) throw new StoreAway("store_failure");
    return this.o.get(`${type}:${key}`) ?? null;
  }
  read(reads: readonly StoreRead[]): StoreReadAnswer[] {
    return reads.map((r) => {
      try { return { ok: true, value: r.op === "get" ? this.get(r.type, r.key) : this.fn(r.name) }; }
      catch (e) { return { ok: false, error: e instanceof Error ? e : new Error(String(e)) }; }
    });
  }
  corrected(): boolean { return false; }
  knows(): boolean { return true; }
  any(): boolean { return true; }
  fn(name: string): unknown {
    if (this.away) throw new StoreAway("store_failure");
    if (name === "sql_effects_open") {
      return [...this.o]
        .filter(([k, x]) => k.startsWith("effect:") && ["queued", "waiting", "sending", "uncertain"].includes(String(x.props["state"])))
        .map(([, x]) => ({ key: x.key, revision: x.revision }));
    }
    if (name === "sql_gates") return ["print", "drive", "daily_record", "alimtalk"].map((kind) => ({ kind, state: "open" }));
    if (name === "sql_newest_time") return new Date(this.now()).toISOString();
    return name === "sql_strays_open" || name === "sql_unmarked_in_sitting" || name === "sql_gate_again" ? 0 : [];
  }
  batch(b: Batch): BatchAnswer {
    if (this.away) throw new StoreAway("store_failure");
    const a = b.actions[0] as { action_type: string; parameters: Record<string, unknown>; expected?: { id: { native_key: string }; revision: string }[] };
    const p = a.parameters;
    const effRef = p["effect"] as { native_key?: string } | undefined;
    const x = effRef?.native_key ? this.o.get(`effect:${effRef.native_key}`) : undefined;
    const at = new Date(this.now()).toISOString();
    if (x) {
      const seen = (a.expected ?? []).find((s) => s.id.native_key === x.key);
      if (seen && seen.revision !== x.revision) return { ok: false, item: 0, code: "revision_conflict", failed: [] };
      const to: Record<string, Record<string, unknown>> = {
        take_turn: { turn_at: at },
        begin_effect: { state: "sending", plan_dir: p["plan_dir"], sending_at: at },
        call_back: { state: "queued", plan_dir: "" },
        confirm_effect: { state: "confirmed" },
        doubt_effect: { state: "uncertain", reason: p["reason"] },
        refuse_effect: { state: "refused", reason: p["reason"] },
        ask_him: { ask_him: true, ask_why: p["why"] },
        hold_effect: { held: true },
        doubt_restored: { state: "uncertain", reason: "restored" },
        cancel_effect: { state: "cancelled" },
      };
      this.o.set(`effect:${x.key}`, { ...x, revision: String(Number(x.revision) + 1), props: { ...x.props, ...(to[a.action_type] ?? {}) } });
    } else if (p["this"]) {
      const ref = p["this"] as { object_type: string; native_key: string };
      this.put(ref.object_type, ref.native_key, p);
    }
    this.kept.push(...b.actions.map((y) => y.action_type));
    if (this.loseNext === a.action_type) {
      this.loseNext = "";
      throw new StoreAway("store_failure");
    }
    return { ok: true, again: false, edits: [] };
  }
}

const ok = (command: string, data: unknown) => ({
  exit: 0 as number | null,
  stdout: JSON.stringify({ ok: true, status: "ok", command, data }),
  stderr: "",
});

const emptyRow = (reportSeq: string | null = null) => ({
  records: [{
    lessonDate: DAY,
    recordStatus: "observed",
    reportState: reportSeq ? "created" : "not_created",
    ...(reportSeq ? { reportSeq, teacherKey: "900000009001", recordKey: "900000005001", membershipKey: "900000006001" } : {}),
    fields: [],
  }],
});

const EMPTY_BASE = baseDigest("");

function makePdf(files: Files, dir: string, name: string, body: string): { name: string; sha256: string; pages: number } {
  const path = join(dir, name);
  writeFileSync(path, body);
  return { name, sha256: files.keep(path), pages: 2 };
}

function addPupil(stub: Stub, key: string, lms: string): void {
  stub.put("student", key, { student_id: lms });
}

function addEffect(
  stub: Stub,
  opts: {
    id: string;
    kind: "print" | "drive" | "daily_record" | "alimtalk";
    subject: string;
    thing?: string;
    day?: string;
    recipient: string;
    content: Record<string, unknown>;
    base?: string;
    state?: string;
    reason?: string;
    sheetsTotal?: number;
    planDir?: string;
    now: number;
  },
): void {
  const at = new Date(opts.now).toISOString();
  const job = opts.kind === "print" || opts.kind === "drive" ? "print" : opts.kind;
  const props: Record<string, unknown> = {
    kind: opts.kind,
    job,
    subject: opts.subject,
    thing: opts.thing ?? "",
    day: opts.day ?? DAY,
    recipient: opts.recipient,
    content: JSON.stringify(opts.content),
    base: opts.base ?? "",
    uses: [],
    state: opts.state ?? "queued",
    yes_at: at,
    requested_at: at,
    ...(opts.reason ? { reason: opts.reason } : {}),
    ...(opts.planDir ? { plan_dir: opts.planDir } : {}),
    ...(opts.sheetsTotal !== undefined ? { sheets_total: opts.sheetsTotal } : {}),
  };
  const e = effectFromStore(opts.id, props);
  const digest = approvalDigest({
    ...e,
    content: contentNow({ ...e, content: opts.content }, (t, k) => stub.get(t, k)),
  });
  stub.put("effect", opts.id, { ...props, digest });
}

interface Gate {
  promise: Promise<void>;
  release: () => void;
  entered: Promise<void>;
  markEntered: () => void;
}
function gate(): Gate {
  const p = Promise.withResolvers<void>();
  const e = Promise.withResolvers<void>();
  return { promise: p.promise, release: () => p.resolve(), entered: e.promise, markEntered: () => e.resolve() };
}

function setup() {
  const root = tmpDir();
  const state = join(root, "state");
  const plans = join(root, "plans");
  const src = join(root, "src");
  mkdirSrc(src);
  let now = BASE_TIME;
  const clock = () => now;
  const stub = new Stub(clock);
  const files = new Files(plans, join(state, "files"));
  Journal.first(join(state, "journal"), () => now - 60 * S);
  const journal = new Journal(join(state, "journal"), clock);
  const says = new Says(join(state, "says"));
  const announced = join(state, "restored");
  const logs: { what: string; said?: unknown }[] = [];
  const calls: { program: string; argv: readonly string[] }[] = [];
  let soonCount = 0;

  // Per-command hooks to hold back or override answers.
  let override: ((program: string, argv: readonly string[]) => Promise<{ exit: number | null; stdout: string; stderr: string } | null> | { exit: number | null; stdout: string; stderr: string } | null) | null = null;
  const recordTexts = new Map<string, string>();
  const reportByLms = new Map<string, Record<string, string>>();

  const defaultAnswer = (program: string, argv: readonly string[]): { exit: number | null; stdout: string; stderr: string } => {
    if (program === "academy-gdrive-upload") {
      const fileArg = argv[argv.indexOf("--file") + 1]!;
      return {
        exit: 0,
        stdout: JSON.stringify({ status: "uploaded", driveFileId: "drv-123", sha256: sha256(readFileSync(fileArg, "utf8")) }),
        stderr: "",
      };
    }
    const cmd = `${argv[0]} ${argv[1]}`;
    if (cmd === "print plan") {
      const outArg = argv.find((a) => a.startsWith("--plan-out="))!.slice("--plan-out=".length);
      const planSha = sha256(`print-plan:${outArg}`);
      writeFileSync(outArg, JSON.stringify({ planSha256: planSha }));
      return ok("print plan", { status: "planned", planSha256: planSha, totals: { files: 1, pages: 2, sheets: 1 } });
    }
    if (cmd === "print apply") {
      const approve = argv.find((a) => a.startsWith("--approve="))!.slice("--approve=".length);
      return ok("print apply", { status: "printed", planSha256: approve, papers: [{ state: "completed", printed: "yes" }] });
    }
    if (cmd === "print status") {
      return ok("print status", { batches: [], printerJobs: { notCompleted: [] } });
    }
    if (cmd === "dailyrecord get") {
      const lms = argv[2]!;
      const hasReport = reportByLms.has(lms);
      return ok("dailyrecord get", emptyRow(hasReport ? REPORT_NO : null));
    }
    if (cmd === "dailyrecord draft") {
      const outArg = argv.find((a) => a.startsWith("--out="))!.slice("--out=".length);
      const lms = argv[2]!;
      const text = recordTexts.get(lms) ?? "Lesson progress";
      const planSha = sha256(`record-plan:${outArg}`);
      writeFileSync(outArg, JSON.stringify({ planSha256: planSha }));
      return ok("dailyrecord draft", {
        planSha256: planSha,
        refusals: [],
        validators: { errors: 0 },
        diff: [{ field: "progress", changed: true, before: "", after: text }],
      });
    }
    if (cmd === "dailyrecord apply") {
      return ok("dailyrecord apply", { status: "saved", readback: {}, fields: [{ field: "progress" }] });
    }
    if (argv[0] === "assessments") {
      return ok("assessments", { results: [] });
    }
    if (cmd === "dailyrecord reconcile") {
      return ok("dailyrecord reconcile", { status: "reconciled", fields: [] });
    }
    if (cmd === "studyreport view") {
      const outArg = argv.find((a) => a.startsWith("--out="))!.slice("--out=".length);
      const getArg = argv.find((a) => a.startsWith("--get=")) ?? "";
      const lms = /stu_pri_no=([0-9]+)/.exec(getArg)?.[1] ?? "";
      const form = reportByLms.get(lms) ?? [...reportByLms.values()][0]!;
      const html = reportPage(form);
      writeFileSync(outArg, html);
      return ok("studyreport view", { reportSeq: REPORT_NO, httpStatus: 200, sha256: sha256(html), bytes: Buffer.byteLength(html) });
    }
    if (cmd === "alimtalk plan") {
      const outArg = argv.find((a) => a.startsWith("--out="))!.slice("--out=".length);
      const planSha = sha256(`alimtalk-plan:${outArg}`);
      writeFileSync(outArg, JSON.stringify({ planSha256: planSha }));
      return ok("alimtalk plan", { planSha256: planSha, mode: "immediate", targetCount: 1 });
    }
    if (cmd === "alimtalk send") {
      return ok("alimtalk send", { dispatch: { status: "sent_confirmed", sentAlimKeys: ["7001"] } });
    }
    if (cmd === "exam reconcile") {
      return ok("exam reconcile", { attempts: [] });
    }
    throw new Error(`unexpected command: ${program} ${argv.join(" ")}`);
  };

  const run: Run = async (program, argv) => {
    calls.push({ program, argv });
    if (override) {
      const custom = await override(program, argv);
      if (custom) return custom;
    }
    return defaultAnswer(program, argv);
  };

  const runner = new Runner({
    store: stub,
    journal,
    presses: { read: () => [{ at: "2000-01-01T00:00:00Z", is: "new" }], by: () => "" },
    files,
    run,
    turns: new Turns(),
    says,
    log: (what, said) => { logs.push({ what, said }); },
    now: clock,
    pause: async (ms) => { now += ms; },
    settings: { effects: "on", addresses: { "printer:bench": "192.0.2.10" }, row_every_s: 900 },
    announced,
    soon: () => { soonCount++; },
  });

  const addPrint = (id: string, thing = id) => {
    const f = makePdf(files, src, `${id}.pdf`, `pdf-${id}`);
    addEffect(stub, {
      id,
      kind: "print",
      subject: "class:one",
      thing,
      recipient: "printer:bench",
      content: { files: [f], sheets: 1, sides: "two-sided-long-edge", color: "monochrome", copies: 1 },
      sheetsTotal: 1,
      now,
    });
  };
  const addDrive = (id: string, pupilKey: string, lms: string, thing = id) => {
    addPupil(stub, pupilKey, lms);
    const f = makePdf(files, src, `${id}.pdf`, `drive-${id}`);
    addEffect(stub, {
      id,
      kind: "drive",
      subject: pupilKey,
      thing,
      recipient: "drive:papers",
      content: { files: [f], pupil: "P1", title: "Sheet 1", version: "v1" },
      now,
    });
  };
  const addRecord = (id: string, pupilKey: string, lms: string, text = "Lesson progress") => {
    addPupil(stub, pupilKey, lms);
    recordTexts.set(lms, text);
    addEffect(stub, {
      id,
      kind: "daily_record",
      subject: pupilKey,
      recipient: "lms:daily-record",
      content: { progress: text, homework: "", lessonMemo: "" },
      base: EMPTY_BASE,
      now,
    });
  };
  const addAlimtalk = (id: string, pupilKey: string, lms: string) => {
    addPupil(stub, pupilKey, lms);
    const form = reportForm(lms, { progress: "P" }, "A", {}, DAY);
    reportByLms.set(lms, form);
    addEffect(stub, {
      id,
      kind: "alimtalk",
      subject: pupilKey,
      recipient: "lms:parent-of-report",
      content: { report: REPORT_NO, mode: "immediate", shows: reportShows(form) },
      base: EMPTY_BASE,
      now,
    });
  };
  const stateOf = (id: string) => String(stub.get("effect", id)?.props["state"]);
  const turnAtOf = (id: string) => stub.get("effect", id)?.props["turn_at"] ?? null;
  const cmdCount = (cmd: string) => calls.filter((c) => (cmd === "drive" ? c.program === "academy-gdrive-upload" : `${c.argv[0]} ${c.argv[1]}` === cmd)).length;
  const cmdArgs = () => calls.map((c) => (c.program === "academy-gdrive-upload" ? "drive" : `${c.argv[0]} ${c.argv[1]}`));
  const stepRound = async () => { const w = await runner.round(); await Bun.sleep(5); return w; };
  const close = () => { journal.close(); };

  return {
    root, state, plans, src, announced, stub, files, journal, runner, logs, calls,
    get now() { return now; },
    set now(v: number) { now = v; },
    advance(ms: number) { now += ms; },
    get soonCount() { return soonCount; },
    setOverride(fn: typeof override) { override = fn; },
    defaultAnswer,
    addPrint, addDrive, addRecord, addAlimtalk,
    stateOf, turnAtOf, cmdCount, cmdArgs, stepRound, close,
  };
}

function mkdirSrc(dir: string): void {
  const { mkdirSync } = require("node:fs") as typeof import("node:fs");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}

test("a record is saved while a print is in the air", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    h.addRecord("r-1", "s-1", "1001");
    const hold = gate();
    h.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "apply") { hold.markEntered(); await hold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // print flies into lane
    await hold.entered;
    expect(h.stateOf("p-1")).toBe("sending");
    await h.stepRound(); // record saves in loop while print is in air
    expect(h.stateOf("r-1")).toBe("confirmed");
    expect(h.stateOf("p-1")).toBe("sending");
    hold.release();
    await h.runner.landed();
    expect(h.stateOf("p-1")).toBe("confirmed");
  } finally { h.close(); }
});

test("a print in the air is never called crashed", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    const hold = gate();
    h.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "apply") { hold.markEntered(); await hold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // print flies
    await hold.entered;
    for (let i = 0; i < 50; i++) {
      await h.stepRound();
    }
    expect(h.stub.kept.includes("doubt_effect")).toBe(false);
    expect(h.cmdCount("print apply")).toBe(1);
    expect(h.stateOf("p-1")).toBe("sending");
    hold.release();
    await h.runner.landed();
    expect(h.stateOf("p-1")).toBe("confirmed");
  } finally { h.close(); }
});

test("a second print waits for the first", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    h.addPrint("p-2");
    const hold = gate();
    h.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "apply" && h.cmdCount("print apply") === 1) { hold.markEntered(); await hold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 flies
    await hold.entered;
    await h.stepRound(); // p-2 sees printer lane busy
    await h.stepRound();
    expect(h.cmdCount("print plan")).toBe(1);
    hold.release();
    await h.runner.landed();
    expect(h.stateOf("p-1")).toBe("confirmed");
    await h.stepRound(); // p-2 flies now
    await h.runner.landed();
    expect(h.cmdCount("print plan")).toBe(2);
    expect(h.stateOf("p-2")).toBe("confirmed");
  } finally { h.close(); }
});

test("a landed print is confirmed once and wakes the loop", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    const hold = gate();
    h.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "apply") { hold.markEntered(); await hold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 flies
    await hold.entered;
    const before = h.soonCount;
    hold.release();
    await h.runner.landed();
    expect(h.stub.kept.filter((k) => k === "confirm_effect").length).toBe(1);
    expect(h.stub.kept.filter((k) => k === "record_print").length).toBe(1);
    expect(h.soonCount).toBeGreaterThan(before);
  } finally { h.close(); }
});

test("a killed print is looked at while records go on", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    h.addRecord("r-1", "s-1", "1001");
    const lookHold = gate();
    h.setOverride(async (_prog, argv) => {
      if (argv[0] === "print" && argv[1] === "apply") return { exit: null, stdout: "", stderr: "" };
      if (argv[0] === "print" && argv[1] === "status") { lookHold.markEntered(); await lookHold.promise; return ok("print status", { batches: [], printerJobs: { notCompleted: [] } }); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 flies and exits null -> uncertain
    await h.runner.landed();
    expect(h.stateOf("p-1")).toBe("uncertain");
    h.advance(61 * S);
    await h.stepRound(); // look flies into printer lane
    await lookHold.entered;
    await h.stepRound(); // record saves while look is held
    expect(h.stateOf("r-1")).toBe("confirmed");
    expect(h.cmdCount("print apply")).toBe(1);
    lookHold.release();
    await h.runner.landed();
    expect(h.cmdCount("print apply")).toBe(1);
  } finally { h.close(); }
});

test("an upload does not hold the loop", async () => {
  const h = setup();
  try {
    h.addDrive("d-1", "s-1", "1001");
    h.addRecord("r-1", "s-2", "1002");
    const hold = gate();
    h.setOverride(async (prog, argv) => {
      if (prog === "academy-gdrive-upload") { hold.markEntered(); await hold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // d-1 flies into drive lane
    await hold.entered;
    expect(h.stateOf("d-1")).toBe("sending");
    await h.stepRound(); // r-1 saves in loop
    expect(h.stateOf("r-1")).toBe("confirmed");
    expect(h.stateOf("d-1")).toBe("sending");
    hold.release();
    await h.runner.landed();
    expect(h.stateOf("d-1")).toBe("confirmed");
  } finally { h.close(); }
});

test("a print cancelled while it is planned never goes out", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    const planHold = gate();
    h.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "plan") { planHold.markEntered(); await planHold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 enters planning in lane
    await planHold.entered;
    const dirsBefore = readdirSync(h.plans).filter((d) => d.startsWith("p-1."));
    expect(dirsBefore.length).toBe(1);
    // Cancel in the store while planning is held.
    const cur = h.stub.o.get("effect:p-1")!;
    h.stub.o.set("effect:p-1", { ...cur, revision: String(Number(cur.revision) + 1), props: { ...cur.props, state: "cancelled" } });
    // Loop runs while lane is still in the air: directory stays.
    await h.stepRound();
    expect(existsSync(join(h.plans, dirsBefore[0]!))).toBe(true);
    planHold.release();
    await h.runner.landed();
    expect(h.cmdCount("print apply")).toBe(0);
    expect(h.stateOf("p-1")).toBe("cancelled");
  } finally { h.close(); }
});

test("a line older than a landed print plans nothing", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    const applyHold = gate();
    const reconcileHold = gate();
    h.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "apply") { applyHold.markEntered(); await applyHold.promise; return h.defaultAnswer(prog, argv); }
      if (argv[0] === "dailyrecord" && argv[1] === "reconcile") { reconcileHold.markEntered(); await reconcileHold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 flies into lane (wait for applyHold)
    await applyHold.entered;
    // A settled record whose ledger must hear his word so #hearHisWord pauses mid-round.
    h.addRecord("r-0", "s-0", "1000");
    const r0Dir = h.files.dir("r-0");
    writeFileSync(join(r0Dir, "plan.json"), "{}");
    h.stub.o.set("effect:r-0", {
      ...h.stub.o.get("effect:r-0")!,
      revision: "3",
      props: { ...h.stub.o.get("effect:r-0")!.props, state: "confirmed", reason: "his_word", plan_dir: r0Dir },
    });
    h.journal.add({ at: new Date(h.now).toISOString(), is: "begun", effect: "r-0", kind: "daily_record", subject: "s-0", day: DAY, thing: "", approve: "", dir: "", state: "" });
    // Start a round that grabs open=[p-1] and then waits in #hearHisWord.
    const midRound = h.runner.round();
    await reconcileHold.entered;
    // Now let p-1 land while midRound still holds the old row for p-1.
    applyHold.release();
    await h.runner.landed();
    expect(h.stateOf("p-1")).toBe("confirmed");
    // Let #hearHisWord finish so #queue runs with the stale row for p-1.
    reconcileHold.release();
    await midRound;
    expect(h.cmdCount("print plan")).toBe(1);
    expect(h.cmdCount("print apply")).toBe(1);
  } finally { h.close(); }
});

test("a begin whose answer was lost goes out once", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    h.stub.loseNext = "begin_effect";
    await h.stepRound(); // ready
    await h.stepRound(); // begin succeeds in store, throws StoreAway back to lane
    await h.runner.landed();
    expect(h.stateOf("p-1")).toBe("sending");
    expect(h.cmdCount("print apply")).toBe(0);
    // Store away beyond 60 s, then back.
    h.stub.away = true;
    h.advance(70 * S);
    h.stub.away = false;
    await h.stepRound(); // loop sees sending with our dir, calls call_back
    await h.runner.landed();
    expect(h.stateOf("p-1")).toBe("queued");
    await h.stepRound(); // plans anew and applies once
    await h.runner.landed();
    expect(h.stateOf("p-1")).toBe("confirmed");
    expect(h.cmdCount("print apply")).toBe(1);
  } finally { h.close(); }
});

test("a restored store waits for the print and starts nothing", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    const hold = gate();
    h.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "apply") { hold.markEntered(); await hold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 flies
    await hold.entered;
    // Announced file appears while print is in the air.
    writeFileSync(h.announced, new Date(h.now).toISOString());
    const callsBefore = h.calls.length;
    const wait = await h.stepRound();
    expect(wait).toBe(BEAT_MS);
    expect(h.calls.length).toBe(callsBefore);
    expect(h.journal.lines.some((l) => l.is === "restoring")).toBe(false);
    hold.release();
    await h.runner.landed();
    await h.stepRound(); // now restore runs
    expect(h.journal.lines.some((l) => l.is === "restoring")).toBe(true);
    expect(h.journal.lines.some((l) => l.is === "restored")).toBe(true);
    expect(h.cmdCount("print status")).toBe(1);
    expect(h.cmdCount("exam reconcile")).toBe(1);
  } finally { h.close(); }
});

test("his count of one print does not wait for another", async () => {
  const h = setup();
  try {
    // Settled print p-0 with unsettled journal line and reason his_word.
    h.addPrint("p-0");
    h.stub.o.set("effect:p-0", {
      ...h.stub.o.get("effect:p-0")!,
      revision: "3",
      props: { ...h.stub.o.get("effect:p-0")!.props, state: "confirmed", reason: "his_word" },
    });
    h.journal.add({ at: new Date(h.now).toISOString(), is: "begun", effect: "p-0", kind: "print", subject: "class:one", day: DAY, thing: "p-0", approve: "", dir: "", state: "" });
    h.addPrint("p-1");
    const hold = gate();
    h.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "apply") { hold.markEntered(); await hold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // p-0 closes, p-1 flies
    await hold.entered;
    // Re-add an unsettled line for p-0? Check it was already closed even with p-1 in air:
    h.journal.add({ at: new Date(h.now).toISOString(), is: "begun", effect: "p-0", kind: "print", subject: "class:one", day: DAY, thing: "p-0", approve: "", dir: "", state: "" });
    expect(h.journal.unsettled.some((l) => l.effect === "p-0")).toBe(true);
    await h.stepRound(); // p-1 IS in the air on printer lane right now
    expect(h.journal.unsettled.some((l) => l.effect === "p-0")).toBe(false);
    expect(h.stateOf("p-1")).toBe("sending");
    hold.release();
    await h.runner.landed();
    expect(h.stateOf("p-1")).toBe("confirmed");
  } finally { h.close(); }
});

test("a message in its sixty seconds holds only its pupil", async () => {
  const h = setup();
  try {
    h.addAlimtalk("m-1", "s-1", "1001");
    h.addRecord("r-other", "s-2", "1002");
    h.addRecord("r-same", "s-1", "1001");
    await h.stepRound(); // ready
    await h.stepRound(); // m-1 takes turn & rests; r-other saves; r-same waits
    expect(h.turnAtOf("m-1")).not.toBeNull();
    expect(h.stateOf("r-other")).toBe("confirmed");
    expect(h.stateOf("r-same")).toBe("queued");
    expect(h.cmdCount("alimtalk plan")).toBe(0);
    // Advance less than 60 s: still no message planning, same pupil still waits.
    h.advance(30 * S);
    await h.stepRound();
    expect(h.cmdCount("alimtalk plan")).toBe(0);
    expect(h.stateOf("r-same")).toBe("queued");
  } finally { h.close(); }
});

test("messages with a record between them rest together and keep their order", async () => {
  const h = setup();
  try {
    h.addAlimtalk("m-1", "s-1", "1001");
    h.addRecord("r-mid", "s-2", "1002");
    h.addAlimtalk("m-2", "s-3", "1003");
    await h.stepRound(); // ready
    await h.stepRound(); // m-1 takes turn & rests; r-mid runs & confirms
    expect(h.turnAtOf("m-1")).not.toBeNull();
    expect(h.stateOf("r-mid")).toBe("confirmed");
    await h.stepRound(); // m-2 takes turn & rests beside m-1
    expect(h.turnAtOf("m-2")).not.toBeNull();
    expect(h.cmdCount("alimtalk plan")).toBe(0);
    // Advance past 60 s: both plan & send in line order (m-1 before m-2).
    h.advance(61 * S);
    await h.stepRound(); // m-1 goes first
    await h.stepRound(); // m-2 goes second
    expect(h.stateOf("m-1")).toBe("confirmed");
    expect(h.stateOf("m-2")).toBe("confirmed");
    const getLmsOrder = h.calls.filter((c) => c.argv[0] === "dailyrecord" && c.argv[1] === "get").map((c) => c.argv[2]);
    // r-mid was 1002; m-1 (1001) must precede m-2 (1003).
    expect(getLmsOrder.filter((x) => x === "1001" || x === "1003")).toEqual(["1001", "1003"]);
  } finally { h.close(); }
});

test("a stop lets a print land and begins no other", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    const applyHold = gate();
    h.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "apply") { applyHold.markEntered(); await applyHold.promise; return h.defaultAnswer(prog, argv); }
      return null;
    });
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 applies
    await applyHold.entered;
    h.runner.stop();
    const waitLand = h.runner.landed();
    applyHold.release();
    await waitLand;
    expect(h.stateOf("p-1")).toBe("confirmed");
  } finally { h.close(); }

  const h2 = setup();
  try {
    h2.addPrint("p-2");
    const planHold = gate();
    h2.setOverride(async (prog, argv) => {
      if (argv[0] === "print" && argv[1] === "plan") { planHold.markEntered(); await planHold.promise; return h2.defaultAnswer(prog, argv); }
      return null;
    });
    await h2.stepRound(); // ready
    await h2.stepRound(); // p-2 enters planning
    await planHold.entered;
    h2.runner.stop();
    planHold.release();
    await h2.runner.landed();
    expect(h2.cmdCount("print apply")).toBe(0);
    expect(h2.stateOf("p-2")).toBe("queued");
  } finally { h2.close(); }
});

test("a broken lane ends the process with 1", async () => {
  const root = tmpDir("gang-a-lanes-main-");
  const state = join(root, "state");
  const plans = join(root, "plans");
  const presses = join(root, "presses");
  const says = join(root, "says");
  const src = join(root, "src");
  mkdirSrc(src);
  const now = Date.now();
  const files = new Files(plans, join(state, "files"));
  const f = makePdf(files, src, "p-1.pdf", "pdf-broken");
  const at = new Date(now).toISOString();
  const content = { files: [f], sheets: 1, sides: "two-sided-long-edge", color: "monochrome", copies: 1 };
  const props: Record<string, unknown> = {
    kind: "print",
    job: "print",
    subject: "class:one",
    thing: "p-1",
    day: DAY,
    recipient: "printer:bench",
    content: JSON.stringify(content),
    base: "",
    uses: [],
    state: "queued",
    yes_at: at,
    requested_at: at,
    sheets_total: 1,
  };
  const e = effectFromStore("p-1", props);
  const digest = approvalDigest({ ...e, content: contentNow({ ...e, content }, () => null) });
  props["digest"] = digest;

  Journal.first(join(state, "journal"), () => now - 60 * S);
  writeFileSync(presses, `${JSON.stringify({ at: "2000-01-01T00:00:00Z", is: "new" })}\n`);

  const dbFile = join(root, "db.json");
  writeFileSync(dbFile, JSON.stringify({ objects: { "effect:p-1": { key: "p-1", revision: "1", props } } }));

  const fakeOnt = join(root, "fake-ont.ts");
  writeFileSync(fakeOnt, `
import { readFileSync, writeFileSync } from "node:fs";
const dbPath = ${JSON.stringify(dbFile)};
const argv = process.argv.slice(2);
const cmd = argv.slice(argv.indexOf("--sql-store") + 2);
const req = JSON.parse(readFileSync(0, "utf8"));
const db = JSON.parse(readFileSync(dbPath, "utf8"));
const writeDb = () => writeFileSync(dbPath, JSON.stringify(db));
const out = (x: unknown) => process.stdout.write(JSON.stringify(x));
if (cmd[0] === "get") {
  const o = db.objects[req.id.object_type + ":" + req.id.native_key];
  if (!o) { out({ status: "ok", result: { objects: [] } }); }
  else {
    const fields = Object.fromEntries(Object.entries(o.props).map(([k, v]) => [k, { kind: "value", value: v }]));
    out({ status: "ok", result: { objects: [{ head: o.revision, observations: [{ revision: o.revision, fields }] }] } });
  }
} else if (cmd[0] === "fn") {
  const n = cmd[1];
  if (n === "sql_effects_open") {
    const ans = Object.entries(db.objects).filter(([k, o]: any) => k.startsWith("effect:") && ["queued", "waiting", "sending", "uncertain"].includes(o.props.state)).map(([, o]: any) => ({ key: o.key, revision: o.revision }));
    out({ status: "ok", answer: ans });
  } else if (n === "sql_gates") {
    out({ status: "ok", answer: ["print", "drive", "daily_record", "alimtalk"].map((kind) => ({ kind, state: "open" })) });
  } else if (n === "sql_newest_time") {
    out({ status: "ok", answer: new Date().toISOString() });
  } else if (n === "sql_strays_open" || n === "sql_unmarked_in_sitting" || n === "sql_gate_again") {
    out({ status: "ok", answer: 0 });
  } else {
    out({ status: "ok", answer: [] });
  }
} else if (cmd[0] === "search") {
  out({ status: "ok", result: { objects: req.object_type === "effect" ? Object.values(db.objects) : [] } });
} else if (cmd[0] === "log") {
  out({ status: "ok", result: { rows: [{ ok: true }], withheld: 0 } });
} else if (cmd[0] === "action" && cmd[1] === "batch") {
  const items = [];
  for (const a of req.actions) {
    const ref = a.parameters?.effect;
    if (ref) {
      const k = "effect:" + ref.native_key;
      const o = db.objects[k];
      if (o) {
        const at = new Date().toISOString();
        const to: Record<string, Record<string, unknown>> = {
          take_turn: { turn_at: at },
          begin_effect: { state: "sending", plan_dir: a.parameters.plan_dir, sending_at: at },
          call_back: { state: "queued", plan_dir: "" },
          confirm_effect: { state: "confirmed" },
          doubt_effect: { state: "uncertain", reason: a.parameters.reason },
        };
        o.props = { ...o.props, ...(to[a.action_type] ?? {}) };
        o.revision = String(Number(o.revision) + 1);
        items.push({ edits: [{ id: { object_type: "effect", native_key: o.key }, revision: o.revision }] });
      }
    }
  }
  writeDb();
  out({ status: "ok", result: { outcome: "applied", items } });
} else {
  out({ status: "error", code: "unknown" });
}
`);
  const ontBin = join(root, "ont");
  writeFileSync(ontBin, `#!/bin/sh\nexec ${process.execPath} ${fakeOnt} "$@"\n`);
  chmodSync(ontBin, 0o700);

  const fakeEdu = join(root, "fake-edu.ts");
  writeFileSync(fakeEdu, `
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const argv = process.argv.slice(2);
if (argv[0] === "print" && argv[1] === "plan") {
  const out = argv.find((a) => a.startsWith("--plan-out="))!.slice("--plan-out=".length);
  const sha = createHash("sha256").update(out).digest("hex");
  writeFileSync(out, JSON.stringify({ planSha256: sha }));
  console.log(JSON.stringify({ ok: true, status: "ok", command: "print plan", data: { status: "planned", planSha256: sha, totals: { files: 1, pages: 2, sheets: 1 } } }));
} else if (argv[0] === "print" && argv[1] === "apply") {
  const approve = argv.find((a) => a.startsWith("--approve="))!.slice("--approve=".length);
  console.log(JSON.stringify({ ok: true, status: "ok", command: "print apply", data: { status: "printed", planSha256: approve, papers: [{ state: "completed", printed: "yes" }] } }));
} else {
  console.log(JSON.stringify({ ok: true, status: "ok", command: argv.slice(0, 2).join(" "), data: {} }));
}
`);
  const eduBin = join(root, "edu-ops");
  writeFileSync(eduBin, `#!/bin/sh\nexec ${process.execPath} ${fakeEdu} "$@"\n`);
  chmodSync(eduBin, 0o700);

  const settings: RunnerSettings = {
    ont: ontBin,
    store: root,
    state,
    plans,
    edu_ops: eduBin,
    drive_upload: eduBin,
    effects: "on",
    addresses: { "printer:bench": "192.0.2.10" },
    card_hosts: [],
    presses,
    runner_says: says,
    row_every_s: 900,
  };

  const origAdd = Journal.prototype.add;
  const spy = spyOn(Journal.prototype, "add").mockImplementation(function (this: Journal, l) {
    if (l.is === "answered" || l.is === "ended") throw new Error("journal write failed");
    return origAdd.call(this, l);
  });
  const end = new AbortController();
  const code = await (async () => {
    try {
      return await main(settings, end.signal);
    } finally {
      spy.mockRestore();
    }
  })();
  expect(code).toBe(1);
});

function makeMainFixture(blockFile?: string) {
  const root = tmpDir("gang-a-lanes-stop-");
  const state = join(root, "state");
  const plans = join(root, "plans");
  const presses = join(root, "presses");
  const says = join(root, "says");
  const src = join(root, "src");
  mkdirSrc(src);
  const now = Date.now();
  const files = new Files(plans, join(state, "files"));
  const f = makePdf(files, src, "p-1.pdf", "pdf-stop");
  const at = new Date(now).toISOString();
  const content = { files: [f], sheets: 1, sides: "two-sided-long-edge", color: "monochrome", copies: 1 };
  const props: Record<string, unknown> = {
    kind: "print",
    job: "print",
    subject: "class:one",
    thing: "p-1",
    day: DAY,
    recipient: "printer:bench",
    content: JSON.stringify(content),
    base: "",
    uses: [],
    state: "queued",
    yes_at: at,
    requested_at: at,
    sheets_total: 1,
  };
  const e = effectFromStore("p-1", props);
  props["digest"] = approvalDigest({ ...e, content: contentNow({ ...e, content }, () => null) });

  Journal.first(join(state, "journal"), () => now - 60 * S);
  writeFileSync(presses, `${JSON.stringify({ at: "2000-01-01T00:00:00Z", is: "new" })}\n`);
  const dbFile = join(root, "db.json");
  writeFileSync(dbFile, JSON.stringify({ objects: { "effect:p-1": { key: "p-1", revision: "1", props } } }));

  const fakeOnt = join(root, "fake-ont.ts");
  writeFileSync(fakeOnt, `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const dbPath = ${JSON.stringify(dbFile)};
const blockPath = ${JSON.stringify(blockFile ?? "")};
const argv = process.argv.slice(2);
const cmd = argv.slice(argv.indexOf("--sql-store") + 2);
const req = JSON.parse(readFileSync(0, "utf8"));
const db = JSON.parse(readFileSync(dbPath, "utf8"));
const writeDb = () => writeFileSync(dbPath, JSON.stringify(db));
const out = (x: unknown) => process.stdout.write(JSON.stringify(x));
if (cmd[0] === "get") {
  const o = db.objects[req.id.object_type + ":" + req.id.native_key];
  if (!o) { out({ status: "ok", result: { objects: [] } }); }
  else {
    const fields = Object.fromEntries(Object.entries(o.props).map(([k, v]) => [k, { kind: "value", value: v }]));
    out({ status: "ok", result: { objects: [{ head: o.revision, observations: [{ revision: o.revision, fields }] }] } });
  }
} else if (cmd[0] === "fn") {
  const n = cmd[1];
  if (n === "sql_effects_open") {
    const ans = Object.entries(db.objects).filter(([k, o]: any) => k.startsWith("effect:") && ["queued", "waiting", "sending", "uncertain"].includes(o.props.state)).map(([, o]: any) => ({ key: o.key, revision: o.revision }));
    out({ status: "ok", answer: ans });
  } else if (n === "sql_gates") {
    out({ status: "ok", answer: ["print", "drive", "daily_record", "alimtalk"].map((kind) => ({ kind, state: "open" })) });
  } else if (n === "sql_newest_time") {
    out({ status: "ok", answer: new Date().toISOString() });
  } else if (n === "sql_strays_open" || n === "sql_unmarked_in_sitting" || n === "sql_gate_again") {
    out({ status: "ok", answer: 0 });
  } else {
    out({ status: "ok", answer: [] });
  }
} else if (cmd[0] === "search") {
  out({ status: "ok", result: { objects: req.object_type === "effect" ? Object.values(db.objects) : [] } });
} else if (cmd[0] === "log") {
  out({ status: "ok", result: { rows: [{ ok: true }], withheld: 0 } });
} else if (cmd[0] === "action" && cmd[1] === "batch") {
  const first = req.actions[0];
  if (blockPath && first?.action_type === "begin_effect" && existsSync(blockPath)) {
    out({ status: "error", code: "store_failure" });
    process.exit(0);
  }
  const items = [];
  for (const a of req.actions) {
    const ref = a.parameters?.effect;
    if (ref) {
      const k = "effect:" + ref.native_key;
      const o = db.objects[k];
      if (o) {
        const at = new Date().toISOString();
        const to: Record<string, Record<string, unknown>> = {
          take_turn: { turn_at: at },
          begin_effect: { state: "sending", plan_dir: a.parameters.plan_dir, sending_at: at },
          call_back: { state: "queued", plan_dir: "" },
          confirm_effect: { state: "confirmed" },
          doubt_effect: { state: "uncertain", reason: a.parameters.reason },
        };
        o.props = { ...o.props, ...(to[a.action_type] ?? {}) };
        o.revision = String(Number(o.revision) + 1);
        items.push({ edits: [{ id: { object_type: "effect", native_key: o.key }, revision: o.revision }] });
      }
    }
  }
  writeDb();
  out({ status: "ok", result: { outcome: "applied", items } });
} else {
  out({ status: "error", code: "unknown" });
}
`);
  const ontBin = join(root, "ont");
  writeFileSync(ontBin, `#!/bin/sh\nexec ${process.execPath} ${fakeOnt} "$@"\n`);
  chmodSync(ontBin, 0o700);

  const fakeEdu = join(root, "fake-edu.ts");
  writeFileSync(fakeEdu, `
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const argv = process.argv.slice(2);
if (argv[0] === "print" && argv[1] === "plan") {
  const out = argv.find((a) => a.startsWith("--plan-out="))!.slice("--plan-out=".length);
  const sha = createHash("sha256").update(out).digest("hex");
  writeFileSync(out, JSON.stringify({ planSha256: sha }));
  console.log(JSON.stringify({ ok: true, status: "ok", command: "print plan", data: { status: "planned", planSha256: sha, totals: { files: 1, pages: 2, sheets: 1 } } }));
} else if (argv[0] === "print" && argv[1] === "apply") {
  const approve = argv.find((a) => a.startsWith("--approve="))!.slice("--approve=".length);
  console.log(JSON.stringify({ ok: true, status: "ok", command: "print apply", data: { status: "printed", planSha256: approve, papers: [{ state: "completed", printed: "yes" }] } }));
} else {
  console.log(JSON.stringify({ ok: true, status: "ok", command: argv.slice(0, 2).join(" "), data: {} }));
}
`);
  const eduBin = join(root, "edu-ops");
  writeFileSync(eduBin, `#!/bin/sh\nexec ${process.execPath} ${fakeEdu} "$@"\n`);
  chmodSync(eduBin, 0o700);

  const settings: RunnerSettings = {
    ont: ontBin,
    store: root,
    state,
    plans,
    edu_ops: eduBin,
    drive_upload: eduBin,
    effects: "on",
    addresses: { "printer:bench": "192.0.2.10" },
    card_hosts: [],
    presses,
    runner_says: says,
    row_every_s: 900,
  };
  return { root, state, settings };
}

test("wake ends every overlapping sleep", async () => {
  const s = sleeper();
  const ended: string[] = [];
  const a = s.sleep(1_500).then(() => ended.push("a"));
  const b = s.sleep(1_500).then(() => ended.push("b"));
  s.wake();
  const both = await Promise.race([
    Promise.all([a, b]).then(() => true),
    Bun.sleep(200).then(() => false),
  ]);
  expect(both).toBe(true);
  expect(ended.sort()).toEqual(["a", "b"]);
});

test("a sleep that ended by itself is forgotten", async () => {
  const cleared = new Set<unknown>();
  const origClear = globalThis.clearTimeout;
  const origSet = globalThis.setTimeout;
  const ids = new Map<number, unknown>();
  const setSpy = spyOn(globalThis, "setTimeout").mockImplementation(((cb: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
    const h = origSet(cb, ms, ...rest);
    if (ms === 20 || ms === 1_500) ids.set(ms, h);
    return h;
  }) as typeof setTimeout);
  const clearSpy = spyOn(globalThis, "clearTimeout").mockImplementation(((h: unknown) => {
    cleared.add(h);
    return origClear(h as ReturnType<typeof setTimeout>);
  }) as typeof clearTimeout);
  try {
    const s = sleeper();
    const first = s.sleep(20);
    const second = s.sleep(1_500);
    await first; // ended by itself; must be forgotten without losing `second`
    s.wake();
    const secondEnded = await Promise.race([
      second.then(() => true),
      Bun.sleep(200).then(() => false),
    ]);
    expect(secondEnded).toBe(true);
    expect(cleared.has(ids.get(20))).toBe(false);
    expect(cleared.has(ids.get(1_500))).toBe(true);
    // With nothing sleeping now, a wake arms the next sleep.
    s.wake();
    const nextEnded = await Promise.race([
      s.sleep(1_500).then(() => true),
      Bun.sleep(200).then(() => false),
    ]);
    expect(nextEnded).toBe(true);
  } finally {
    setSpy.mockRestore();
    clearSpy.mockRestore();
  }
});

test("stopping the runner with overlapping sleeps leaves no timer behind", async () => {
  const blockFile = join(tmpDir("gang-a-block-"), "block");
  writeFileSync(blockFile, "1");
  const { settings } = makeMainFixture(blockFile);
  const end = new AbortController();
  const active = new Map<unknown, number>();
  const cleared = new Set<unknown>();
  const retryMs = new Set([250, 500, 1_000, 2_000, 4_000, 5_000]);
  let aborted = false;
  let abortedAt = 0;
  const origSet = globalThis.setTimeout;
  const origClear = globalThis.clearTimeout;
  const setSpy = spyOn(globalThis, "setTimeout").mockImplementation(((cb: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
    if (typeof ms === "number" && retryMs.has(ms)) {
      let handle: ReturnType<typeof setTimeout>;
      handle = origSet(() => {
        active.delete(handle);
        cb(...rest);
      }, ms);
      active.set(handle, ms);
      if (!aborted && active.size >= 2 && [...active.values()].includes(BEAT_MS) && [...active.values()].some((v) => v <= 1_000)) {
        queueMicrotask(() => {
          if (!aborted && active.size >= 2) {
            aborted = true;
            if (existsSync(blockFile)) unlinkSync(blockFile);
            abortedAt = performance.now();
            end.abort();
          }
        });
      }
      return handle;
    }
    return origSet(cb, ms, ...rest);
  }) as typeof setTimeout);
  const clearSpy = spyOn(globalThis, "clearTimeout").mockImplementation(((h: unknown) => {
    if (active.delete(h)) cleared.add(h);
    return origClear(h as ReturnType<typeof setTimeout>);
  }) as typeof clearTimeout);
  try {
    const code = await main(settings, end.signal);
    const doneAt = performance.now();
    expect(aborted).toBe(true);
    expect(code).toBe(0);
    expect(active.size).toBe(0);
    expect(cleared.size).toBeGreaterThanOrEqual(2);
    expect(doneAt - abortedAt).toBeLessThan(1_000);
  } finally {
    setSpy.mockRestore();
    clearSpy.mockRestore();
    for (const h of active.keys()) origClear(h as ReturnType<typeof setTimeout>);
  }
});

test("a journal failure during begin in a lane stops new work in every lane", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    h.addDrive("d-1", "s-1", "1001");
    h.addRecord("r-1", "s-2", "1002");
    const driveHold = gate();
    h.setOverride(async (prog, argv) => {
      if (prog === "academy-gdrive-upload") {
        driveHold.markEntered();
        await driveHold.promise;
        return h.defaultAnswer(prog, argv);
      }
      return null;
    });
    const origAdd = h.journal.add.bind(h.journal);
    h.journal.add = (l) => {
      if (l.is === "begun" && l.effect === "p-1") throw new Error("journal write failed");
      origAdd(l);
    };
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 flies into printer lane and fails journal.add in #begin()
    await expect(h.runner.landed()).rejects.toThrow("journal write failed");
    await expect(h.runner.round()).rejects.toThrow("journal write failed");
    expect(h.cmdCount("print apply")).toBe(0);
    expect(h.cmdCount("drive")).toBe(0);
    expect(h.cmdCount("dailyrecord apply")).toBe(0);
    driveHold.release();
  } finally { h.close(); }
});

test("a journal failure during begin in the main loop sets broken and stops later work", async () => {
  const h = setup();
  try {
    h.addRecord("r-1", "s-1", "1001");
    h.addPrint("p-1");
    const origAdd = h.journal.add.bind(h.journal);
    h.journal.add = (l) => {
      if (l.is === "begun" && l.effect === "r-1") throw new Error("journal write failed");
      origAdd(l);
    };
    await h.stepRound(); // ready
    await expect(h.runner.round()).rejects.toThrow("journal write failed");
    await expect(h.runner.round()).rejects.toThrow("journal write failed");
    await expect(h.runner.landed()).rejects.toThrow("journal write failed");
    expect(h.cmdCount("dailyrecord apply")).toBe(0);
    expect(h.cmdCount("print apply")).toBe(0);
  } finally { h.close(); }
});

test("a journal failure during outcome without mine sets broken", async () => {
  const h = setup();
  try {
    h.addPrint("p-1", "p-1");
    h.addRecord("r-1", "s-1", "1001");
    // Simulate a previous process that wrote `begun` and died while the store already says `uncertain` (`#mine` is empty here).
    const p1 = h.stub.o.get("effect:p-1")!;
    h.stub.o.set("effect:p-1", { ...p1, revision: "2", props: { ...p1.props, state: "uncertain", reason: "runner_crashed" } });
    h.journal.add({ at: new Date(h.now).toISOString(), is: "begun", effect: "p-1", kind: "print", subject: "class:one", day: DAY, thing: "p-1", approve: "", dir: "", state: "" });
    await h.stepRound(); // ready
    await h.stepRound(); // first #look sets #doubtSince to t0 and waits for PRINTER_RESTS_MS
    h.advance(61 * S);
    const origAdd = h.journal.add.bind(h.journal);
    h.journal.add = (l) => {
      if (l.is === "ended" && l.effect === "p-1") throw new Error("journal write failed");
      origAdd(l);
    };
    await h.stepRound(); // #look runs in printer lane without #mine and fails journal.add in #outcome()
    await expect(h.runner.landed()).rejects.toThrow("journal write failed");
    await expect(h.runner.round()).rejects.toThrow("journal write failed");
    expect(h.cmdCount("dailyrecord apply")).toBe(0);
  } finally { h.close(); }
});

test("a journal failure on answered alone sets broken, and nothing is written behind the cut line", async () => {
  const h = setup();
  let cut = false, behind = 0;
  try {
    h.addPrint("p-1");
    h.addRecord("r-1", "s-1", "1001");
    const origAdd = h.journal.add.bind(h.journal);
    h.journal.add = (l) => {
      if (l.is === "answered" && l.effect === "p-1") { cut = true; throw new Error("journal write failed"); }
      if (cut) behind++;
      origAdd(l);
    };
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 applies and fails writing `answered`
    await expect(h.runner.landed()).rejects.toThrow("journal write failed");
    await expect(h.runner.round()).rejects.toThrow("journal write failed");
    expect(h.cmdCount("dailyrecord apply")).toBe(0);
    expect(behind).toBe(0); // the failed write may have left half a line; one more behind it would spoil the middle of the file
  } finally { h.close(); }
});

test("a journal failure outside safely sets broken", async () => {
  const h = setup();
  try {
    h.addPrint("p-0");
    h.stub.o.set("effect:p-0", {
      ...h.stub.o.get("effect:p-0")!,
      revision: "3",
      props: { ...h.stub.o.get("effect:p-0")!.props, state: "confirmed", reason: "his_word" },
    });
    h.journal.add({ at: new Date(h.now).toISOString(), is: "begun", effect: "p-0", kind: "print", subject: "class:one", day: DAY, thing: "p-0", approve: "", dir: "", state: "" });
    h.addRecord("r-1", "s-1", "1001");
    await h.stepRound(); // ready
    let failed = false;
    const origAdd = h.journal.add.bind(h.journal);
    h.journal.add = (l) => {
      if (!failed && l.is === "ended" && l.effect === "p-0") {
        failed = true;
        throw new Error("journal write failed");
      }
      origAdd(l);
    };
    await expect(h.runner.round()).rejects.toThrow("journal write failed");
    await expect(h.runner.round()).rejects.toThrow("journal write failed");
    expect(failed).toBe(true);
    expect(h.cmdCount("dailyrecord apply")).toBe(0);
  } finally { h.close(); }
});

test("nothing is sent whose start could not be written down", async () => {
  const h = setup();
  try {
    h.addPrint("p-1");
    let failed = false;
    const origAdd = h.journal.add.bind(h.journal);
    h.journal.add = (l) => {
      if (l.is === "begun" && l.effect === "p-1") {
        failed = true;
        throw new Error("journal write failed");
      }
      origAdd(l);
    };
    await h.stepRound(); // ready
    await h.stepRound(); // p-1 tries #begin(), journal write fails before `begun` is kept
    await expect(h.runner.landed()).rejects.toThrow("journal write failed");
    expect(failed).toBe(true);
    expect(h.journal.calls.some((l) => l.effect === "p-1" && l.is === "begun")).toBe(false);
    expect(h.cmdCount("print apply")).toBe(0);
  } finally { h.close(); }
});
