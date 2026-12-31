#!/usr/bin/env bun
/**
 * What the real edu-ops says, written down: its own commands against the invented servers of its tests (record-world.ts there). Nothing
 * here is typed by hand; every argument list comes from the table of operations, so a list that the real parser refuses shows here too.
 *
 *   bun contract/recordings/record.ts           writes contract/recordings/invented.json
 *   bun contract/recordings/record.ts --check   records again and says whether the file still tells the truth
 */
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildArgv, type OpId } from "../ops/table.ts";
import { EFFECT_KINDS } from "../vocabulary.ts";
import { MEANINGS, written, type Meaning, type Recording } from "./read.ts";

const TESTS = join(import.meta.dir, "../../../academy-workbench/tools/edu-ops/tests"), DRIVER = join(TESTS, "record-driver.ts");
interface WorldOptions { at?: number; kill?: string; lost?: "before" | "after"; hit?: number; down?: boolean; silent?: boolean; busy?: boolean; drift?: boolean; refuse?: boolean }
type WorldName = "lms" | "record" | "clinic" | "cism" | "print" | "message";
interface Server { reportSeq?: unknown; alimKey?: number; listed?: { key: number; at: string }[]; odd?: Record<string, unknown>; sends: Record<string, number> }
// Asked for at run time: those files are checked by the rules of their own package, which are not ours.
const { squaresPdf, UPLOADER } = (await import(join(TESTS, "record-world.ts"))) as { squaresPdf: (path: string, squares: number) => void; UPLOADER: string };
const { tryKernelLock, releaseKernelLock } = (await import(join(import.meta.dir, "../../../../apps/academy/dc-gang-a/src/lms/kernelLock.ts"))) as { tryKernelLock: (fd: number) => boolean; releaseKernelLock: (fd: number) => void };
const { DATE, readServer, REPORT_SEQ, STUDENT, writeServer, PAPER_NO } = (await import(join(TESTS, "send-attempts-world.ts"))) as { DATE: string; readServer: (dir: string) => Server; REPORT_SEQ: unknown; STUDENT: { key: string; name: string }; writeServer: (dir: string, s: Server) => void; PAPER_NO: string };
const all = new Set(EFFECT_KINDS);
const MINUTE = 60_000, student = STUDENT.key, day = DATE, printer = "192.0.2.10";

/** One edu-ops that lives on between calls, because starting it costs more than the call; a killed one is started again. */
class Driver {
  #p = this.#start();
  #left = "";
  #start() { return Bun.spawn([process.execPath, DRIVER], { stdin: "pipe", stdout: "pipe", stderr: "inherit" }); }
  async ask(a: { world: WorldName; dir: string; options: WorldOptions; argv: string[] }): Promise<{ exit: number | null; stdout: string }> {
    this.#p.stdin.write(`${JSON.stringify(a)}\n`); await this.#p.stdin.flush();
    const reader = this.#p.stdout.getReader();
    try {
      for (;;) {
        const at = this.#left.indexOf("\n");
        if (at >= 0) { const t = JSON.parse(this.#left.slice(0, at)) as { exit: number | null; stdout: string }; this.#left = this.#left.slice(at + 1); return { exit: t.exit, stdout: t.stdout }; }
        const { done, value } = await reader.read();
        if (done) { await this.#p.exited; this.#p = this.#start(); this.#left = ""; return { exit: null, stdout: "" }; }
        this.#left += new TextDecoder().decode(value);
      }
    } finally { reader.releaseLock(); }
  }
  stop(): void { this.#p.kill(); }
}

const out: Recording[] = [];
const driver = new Driver();

/** Paths, digests, ids and nonces differ from run to run or look like real ones; each gets a name of its own that stays. */
function settle(text: string, dir: string): string {
  const names = new Map<string, string>();
  const name = (kind: string, make: (n: string) => string) => (found: string): string => {
    const k = `${kind}${found}`;
    if (!names.has(k)) names.set(k, make(String([...names.keys()].filter((x) => x.startsWith(kind)).length + 1).padStart(2, "0")));
    return names.get(k)!;
  };
  return text.replaceAll(dir, "/invented")
    .replace(/\b[0-9a-f]{64}\b/g, name("sha", (n) => `${"ab".repeat(31)}${n}`))
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, name("id", (n) => `attempt-invented-${n}`))
    .replace(/"nonce": *"[0-9a-f]{16}"/g, '"nonce":"abababababababab"').replace(/\b[0-9a-f]{12}(?=[-. "])/g, name("short", (n) => `ababababab${n}`))
    .replace(/"joinedBytes": *[0-9]+/g, '"joinedBytes":30000').replace(/"latencyMs": *[0-9.]+/g, '"latencyMs":1').replace(/"(observedAt|readAt)": *"20[^"]+"/g, '"$1":"2031-03-03T09:00:00.000Z"').replace(/ --at 20[0-9TZ:-]+/g, " --at 2031-03-03T09:00:00Z");
}

const scenes: string[] = [];
class Scene {
  readonly dir: string;
  constructor(readonly world: WorldName, readonly about: string) {
    this.dir = mkdtempSync(join(tmpdir(), "edu-rec-"));
    scenes.push(this.dir);
    if (world === "message") writeServer(this.dir, { ...readServer(this.dir), reportSeq: REPORT_SEQ });
  }
  f(name: string): string { return join(this.dir, name); }
  /** Runs one operation; with a meaning it is written down, with what `judge` must make of it. `more`: where its files lie in this trial; not written down. */
  async call(op: OpId, input: Record<string, unknown>, o: WorldOptions = {}, meaning?: Meaning, says = this.about, more: readonly string[] = []): Promise<Record<string, unknown>> {
    const b = buildArgv(op, input, all);
    if (!b.ok) throw new Error(`${op}: ${b.code} ${b.field}`);
    const before = this.#did();
    const r = b.program === "edu-ops" ? await driver.ask({ world: this.world, dir: this.dir, options: o, argv: [...b.argv, ...more] }) : upload(this.dir, b.argv, o);
    let answer: Record<string, unknown> = {};
    try { answer = JSON.parse(r.stdout) as Record<string, unknown>; } catch { /* killed */ }
    if (meaning) {
      const kept = JSON.parse(settle(JSON.stringify({ argv: b.argv, answer: r.exit === null ? null : answer }), this.dir)) as { argv: string[]; answer: Record<string, unknown> | null };
      out.push({ op, meaning, about: says, argv: kept.argv, exit: r.exit, happened: this.#did() - before, answer: kept.answer });
    }
    return (answer["data"] ?? answer) as Record<string, unknown>;
  }
  /** What the plan says must come back. */
  async plan(op: OpId, input: Record<string, unknown>, o: WorldOptions = {}, meaning?: Meaning): Promise<string> {
    const d = await this.call(op, input, o, meaning);
    if (typeof d["planSha256"] !== "string") throw new Error(`${op} gave no plan: ${JSON.stringify(d).slice(0, 400)}`);
    return d["planSha256"];
  }
  #did(): number {
    if (this.world === "lms") return Object.values(readServer(this.dir).sends).reduce((a, b) => a + b, 0);
    try { return (JSON.parse(readFileSync(this.f(this.world === "print" && this.about.startsWith("Drive") ? "uploads.json" : "world.json"), "utf8")) as { writes: unknown[] }).writes.length; } catch { return 0; }
  }
}

// ---- The uploader is a program of its own, with a false rclone ---------------------------------------------------
function upload(dir: string, argv: readonly string[], o: WorldOptions): { exit: number | null; stdout: string } {
  const bin = join(dir, "rclone"), state = join(dir, "remote.json"), folders = join(dir, "folders.json");
  const mode = o.kill ? `kill-${o.kill}` : o.lost ? `lost-${o.lost}` : "ok";
  writeFileSync(folders, JSON.stringify({ book_report: "1InventedBookFolder00000000", cism: "1InventedCismFolder00000000" }), { mode: 0o600 });
  // rclone's own words for a broken line, before or after the file is there (classifyRcloneError reads them).
  writeFileSync(bin, `#!/bin/sh
case "$1" in
  mkdir) ;;
  lsjson) if [ -f ${state} ]; then cat ${state}; else echo '[]'; fi ;;
  copyto)
    if [ ${mode} = kill-before ]; then kill -9 $PPID; exit 1; fi
    if [ ${mode} = lost-before ]; then echo "connection reset by peer" >&2; exit 1; fi
    for a; do last=$a; done
    n=$#; i=0; for a; do i=$((i+1)); if [ $i -eq $((n-1)) ]; then src=$a; fi; done
    printf '[{"Name":"%s","Size":%s,"ID":"FILEID_INVENTED","IsDir":false}]' "\${last##*/}" "$(wc -c < "$src" | tr -d ' ')" > ${state}
    echo '{"writes":["drive"]}' > ${join(dir, "uploads.json")}
    if [ ${mode} = kill-after ]; then kill -9 $PPID; exit 1; fi
    if [ ${mode} = lost-after ]; then echo "connection reset by peer" >&2; exit 1; fi ;;
  *) exit 3 ;;
esac
`, { mode: 0o755 });
  const r = Bun.spawnSync([process.execPath, UPLOADER, ...argv, "--allow-root", dir, "--rclone-bin", bin, "--folders-config", folders, "--config", join(dir, "rclone.conf")], { env: { PATH: process.env["PATH"] ?? "", HOME: dir, ACADEMY_GDRIVE_UPLOAD_TEST: "1" } });
  return { exit: r.signalCode ? null : r.exitCode, stdout: r.stdout.toString() };
}

// ---- Record --------------------------------------------------------------------------------------------------------
const NOTES = "[progress:replace:only]\n- Synthetic Book 1-1 step 2\n[homework:replace:only]\n- until 2031-03-05: step 3\n[lessonMemo:replace:only]\n- Worked well\n[codes]\nattendance = Y\n";
async function record(about: string, notes = NOTES): Promise<{ s: Scene; apply: (o?: WorldOptions, m?: Meaning) => Promise<unknown>; look: (o?: WorldOptions, m?: Meaning) => Promise<Record<string, unknown>>; plan: string }> {
  const s = new Scene("record", about);
  writeFileSync(s.f("notes.txt"), notes);
  const sha = await s.plan("dailyrecord.draft", { student, day, notes: s.f("notes.txt"), out: s.f("plan.json") });
  return { s, plan: sha, apply: (o = {}, m) => s.call("dailyrecord.apply", { plan: s.f("plan.json"), approve: sha }, o, m), look: (o = {}, m) => s.call("dailyrecord.reconcile", { plan: s.f("plan.json") }, o, m) };
}
async function records(): Promise<void> {
  const get = new Scene("message", "the row of the day");
  await get.call("dailyrecord.get", { student, day }, {}, "ok", "the row is there and its report exists");
  await new Scene("lms", "").call("dailyrecord.get", { student, day }, {}, "ok", "the row is there, no report yet");
  await get.call("dailyrecord.get", { student, day: "2031-03-04" }, {}, "ok", "no row on that day");
  await get.call("dailyrecord.get", { student, day }, { busy: true }, "busy", "another call holds the account");
  await get.call("dailyrecord.get", { student, day }, { down: true }, "refused", "the LMS does not answer");
  await get.call("dailyrecord.get", { student: "77999", day }, {}, "ok", "a pupil the LMS does not have: said like a missing row");

  const d = new Scene("record", "draft");
  writeFileSync(d.f("notes.txt"), NOTES);
  const draft = (out: string, notes = "notes.txt") => ({ student, day, notes: d.f(notes), out: d.f(out) });
  await d.call("dailyrecord.draft", draft("a"), {}, "ok", "four of six fields change");
  await d.call("dailyrecord.draft", draft("b"), { busy: true }, "busy", "another call holds the account");
  await d.call("dailyrecord.draft", draft("c"), { down: true }, "refused", "the LMS does not answer");
  writeFileSync(d.f("long.txt"), `[progress:replace:only]\n- ${"x".repeat(1400)}\n`);
  await d.call("dailyrecord.draft", draft("d", "long.txt"), {}, "ok", "a text over the limit: the plan is there, its errors are counted, apply would refuse");

  // What the store wants told, in the file that the job writes (memoryFile of ops/table.ts).
  const notice = { id: "n-1", kind: "parent_notice", scope: "student", due: day, lesson_date: day, text: "Synthetic notice", status: "open" };
  writeFileSync(d.f("memory.json"), JSON.stringify({ lesson_date: day, due_notices: [notice] })); writeFileSync(d.f("broken.json"), JSON.stringify({ lesson_date: day }));
  await d.call("dailyrecord.draft", { ...draft("e"), memory: d.f("memory.json") }, {}, "ok", "a notice of the store stands beside the draft as a proposal");
  await d.call("dailyrecord.draft", { ...draft("g"), memory: d.f("broken.json") }, {}, "refused", "a file of notices without its list");
  writeFileSync(d.f("fields.json"), JSON.stringify({ progress: "- Synthetic Book 1-1 step 2" })); writeFileSync(d.f("too-long.json"), JSON.stringify({ progress: `- ${"x".repeat(1400)}` }));
  await d.call("dailyrecord.check", { file: d.f("fields.json") }, {}, "ok", "a text that keeps the rules");
  await d.call("dailyrecord.check", { file: d.f("too-long.json") }, {}, "refused", "a text that breaks a rule");

  const good = await record("saved whole");
  await good.apply({}, "ok");
  await good.look({}, "found");
  await good.s.call("dailyrecord.draft", { student, day, notes: good.s.f("notes.txt"), out: good.s.f("same.json") }, {}, "ok", "the same text again: six fields, none of them changed");
  await good.apply({}, "uncertain");
  const long = await record("over the limit", `[progress:replace:only]\n- ${"x".repeat(1400)}\n`);
  await long.apply({}, "refused");
  const late = await record("approved twenty minutes ago"); await late.apply({ at: 20 * MINUTE }, "drift");
  const drift = await record("the row changed since the plan"); await drift.apply({ drift: true }, "drift");
  const busy = await record("another call holds the account"); await busy.apply({ busy: true }, "busy");
  const heals = await record("one field got no answer; edu-ops read back and went on"); await heals.apply({ lost: "after", hit: 0 }, "ok");
  const lost = await record("the line broke after the last field was written"); await lost.apply({ lost: "after", hit: 3, silent: true }, "uncertain"); await lost.look({ busy: true }, "busy"); await lost.look({}, "found"); await lost.look({}, "found");
  const never = await record("the line broke before the first field was written"); await never.apply({ lost: "before", hit: 0, silent: true }, "uncertain"); await never.look({}, "cannot_tell"); await never.look({}, "cannot_tell");
  const half = await record("two fields written, then the line broke"); await half.apply({ lost: "before", hit: 2, silent: true }, "uncertain"); await half.look({}, "cannot_tell"); await half.look({}, "cannot_tell");
  const dead = await record("killed before the first field"); await dead.apply({ kill: "before", hit: 0 }, "killed_before"); await dead.look({}, "cannot_tell"); await dead.look({}, "cannot_tell");
  const after = await record("killed after the last field"); await after.apply({ kill: "after", hit: 3 }, "killed_after"); await after.look({}, "found"); await after.look({}, "found");
  const mid = await record("killed after the first of four fields"); await mid.apply({ kill: "after", hit: 0 }, "killed_after"); await mid.look({}, "cannot_tell"); await mid.look({}, "cannot_tell");

  const his = await record("somebody typed something else into the row after the crash"); await his.apply({ kill: "after", hit: 3 });
  const seen = (await his.look({ drift: true }, "cannot_tell"))["fields"] as { field: string; resolutionSha256?: string }[];
  for (const [saved, says] of [[true, "his word: it is saved"]] as const) {
    const open = seen.find((x) => x.resolutionSha256);
    if (!open) throw new Error("no field of the record waits for his word");
    await his.s.call("dailyrecord.resolve", { plan: his.s.f("plan.json"), field: open.field, saved, approve: open.resolutionSha256 }, {}, "ok", says);
    await his.look({}, "found");
  }
}

// ---- Clinic --------------------------------------------------------------------------------------------------------
async function clinics(): Promise<void> {
  const similar = { student, testing: "88001", mode: "multiply", count: 1 };
  const clinic = async (about: string) => {
    const s = new Scene("clinic", about), sha = await s.plan("clinic.plan", { ...similar, out: s.f("plan.json") });
    return { s, save: (o: WorldOptions = {}, m?: Meaning) => s.call("clinic.save", { plan: s.f("plan.json"), approve: sha }, o, m), look: (o: WorldOptions = {}, m?: Meaning) => s.call("clinic.reconcile", { plan: s.f("plan.json") }, o, m), again: (m: Meaning, says: string) => s.call("clinic.plan", { ...similar, out: s.f("again.json") }, {}, m, says) };
  };
  const p = new Scene("clinic", "plan");
  writeFileSync(p.f("types.json"), JSON.stringify([{ pat_no: 41, d4_cnt: 0, d3_cnt: 1, d2_cnt: 1, d1_cnt: 0 }]));
  await p.call("clinic.plan", { ...similar, out: p.f("a") }, {}, "ok", "similar items of a test");
  await p.call("clinic.plan", { ...similar, out: p.f("b") }, { busy: true }, "busy", "another call holds the account");
  await p.call("clinic.plan", { ...similar, out: p.f("c") }, { refuse: true }, "refused", "the test has no wrong item");
  await p.call("clinic.plan", { ...similar, out: p.f("d") }, { drift: true }, "drift", "the page of the LMS changed");
  await p.call("clinic.plan_patterns", { student, testing: "88001", patterns: p.f("types.json"), out: p.f("e") }, {}, "ok", "types and how many of each difficulty");
  await p.call("clinic.plan_wrong", { student, course: "3001", book: "4001", testings: ["88101", "88102"], out: p.f("g") }, {}, "ok", "the wrong items out of the book");

  const good = await clinic("saved"), attempt = String((await good.save({}, "ok"))["attemptId"]);
  const kept = ["--reprint-dir", good.s.f("reprint"), "--school-key", "1", "--teacher-key", "1"];
  await good.s.call("pdf.clinic_items", { attempt }, {}, "ok", "the items of the clinic just made", kept);
  await good.s.call("pdf.clinic_items", { attempt: "attempt-unknown" }, {}, "refused", "an attempt of which no copy lies here", kept);
  await good.look({}, "cannot_tell"); await good.save({}, "ok"); await good.again("ok", "a second plan of the same scope is not stopped");
  const late = await clinic("approved twenty minutes ago"); await late.save({ at: 20 * MINUTE }, "drift");
  const drift = await clinic("the page of the LMS changed since the plan"); await drift.save({ drift: true }, "drift");
  const busy = await clinic("another call holds the account"); await busy.save({ busy: true }, "busy");
  const lost = await clinic("the line broke after the paper was made"); await lost.save({ lost: "after" }, "uncertain"); await lost.look({}, "cannot_tell"); await lost.again("refused", "a new plan while the last save is not settled");
  const never = await clinic("the line broke before the paper was made"); await never.save({ lost: "before" }, "uncertain"); await never.look({}, "cannot_tell");
  const before = await clinic("killed before the paper was made"); await before.save({ kill: "before" }, "killed_before"); await before.look({}, "cannot_tell");
  const after = await clinic("killed after the paper was made"); await after.save({ kill: "after" }, "killed_after"); await after.look({}, "cannot_tell");
  // Killed when the answer was in the ledger and nobody had read the paper back: the only save that a later plan or look settles as made (R35).
  const made = async (about: string) => { const c = await clinic(about); await c.save({ kill: "before_readback" }, "killed_after"); return c; };
  await (await made("killed before the paper was read back")).again("found", "an earlier save of this test had made this very clinic");
  const twice = await made("killed before the paper was read back, x 2 asked for"); await twice.s.call("clinic.plan", { ...similar, count: 2, out: twice.s.f("two.json") }, {}, "cannot_tell", "an earlier save of this test had made another clinic");
  const there = await made("killed before the paper was read back: the approved clinic is there"); await there.look({}, "found");
  const mixed = await clinic("another clinic of this test is there"); await mixed.s.plan("clinic.plan", { ...similar, count: 2, out: mixed.s.f("two.json") }); await mixed.save({ kill: "before_readback" }); await mixed.s.call("clinic.reconcile", { plan: mixed.s.f("two.json") }, {}, "cannot_tell");
}

// ---- Week ----------------------------------------------------------------------------------------------------------
async function weeks(): Promise<void> {
  const input = { instruction: "approved in gang-a", changes: [["i_1", "", "Synthetic line one"], ["s_1", "", "Synthetic line two"]].map(([fieldName, before, after]) => ({ fieldName, before, after, edit: "fill_empty", evidenceRefs: ["dailyrecord:2031-03-03"] })) };
  const week = async (about: string) => {
    const s = new Scene("cism", about);
    writeFileSync(s.f("input.json"), JSON.stringify(input));
    const sha = await s.plan("cism.plan", { day, input: s.f("input.json"), out: s.f("plan.json") });
    return { s, save: (o: WorldOptions = {}, m?: Meaning) => s.call("cism.save", { plan: s.f("plan.json"), approve: sha }, o, m), look: (o: WorldOptions = {}, m?: Meaning) => s.call("cism.reconcile", { plan: s.f("plan.json") }, o, m) };
  };
  const p = new Scene("cism", "plan");
  writeFileSync(p.f("input.json"), JSON.stringify(input));
  writeFileSync(p.f("filled.json"), JSON.stringify({ instruction: "x", changes: [{ fieldName: "i_2", after: "Other text", evidenceRefs: ["teacher:2031-03-03"] }] }));
  await p.call("cism.plan", { day, input: p.f("input.json"), out: p.f("a") }, {}, "ok", "two empty fields get a text");
  await p.call("cism.plan", { day, input: p.f("filled.json"), out: p.f("b") }, {}, "refused", "a text that stands there may only be completed");
  await p.call("cism.plan", { day, input: p.f("input.json"), out: p.f("c") }, { busy: true }, "busy", "another call holds the account");
  const good = await week("both fields saved"); await good.look({}, "not_found"); await good.save({}, "ok"); await good.look({}, "found");
  const late = await week("approved twenty minutes ago"); await late.save({ at: 20 * MINUTE }, "drift");
  const drift = await week("the week changed since the plan"); await drift.save({ drift: true }, "drift");
  const busy = await week("another call holds the account"); await busy.save({ busy: true }, "busy");
  const lost = await week("the line broke after the first of two fields"); await lost.save({ lost: "after", hit: 0 }, "uncertain"); await lost.look({}, "cannot_tell");
  const never = await week("the line broke before the first of two fields"); await never.save({ lost: "before", hit: 0 }, "uncertain");
  const seen = ((await never.look({}, "cannot_tell"))["dispatches"] as { dispatchFile: string; abandonSha256?: string }[])[0]!;
  await never.s.call("cism.abandon", { plan: never.s.f("plan.json"), attempt: seen.dispatchFile, approve: seen.abandonSha256 }, {}, "ok", "his word: it is not there");
  await never.look({}, "not_found");
  const before = await week("killed before the first of two fields"); await before.save({ kill: "before", hit: 0 }, "killed_before"); await before.look({}, "cannot_tell");
  const mid = await week("killed after the first of two fields"); await mid.save({ kill: "after", hit: 0 }, "killed_after"); await mid.look({}, "cannot_tell");
  const after = await week("killed after the last field"); await after.save({ kill: "after", hit: 1 }, "killed_after"); await after.look({}, "found");
  // Without the plan the ledger is read and told by the day. These come last: the false edu-ops takes the first that fits.
  await good.s.call("cism.reconcile", { day }, {}, "found", "by the day: both fields are there");
  const gone = await week("the plan is gone: the line broke before the first field"); await gone.save({ lost: "before", hit: 0 });
  const open = ((await gone.s.call("cism.reconcile", { day }, {}, "cannot_tell", "by the day: one field is open"))["dispatches"] as { dispatchFile: string; abandonSha256?: string }[])[0]!;
  await gone.s.call("cism.abandon", { day, attempt: open.dispatchFile, approve: open.abandonSha256 }, {}, "ok", "by the day: his word: it is not there");
}

// ---- Print and Drive -----------------------------------------------------------------------------------------------
async function prints(): Promise<void> {
  const how = { printer, sides: "two-sided-long-edge", color: "monochrome", copies: 1 };
  const print = async (about: string) => {
    const s = new Scene("print", about);
    squaresPdf(s.f("a.pdf"), 3); squaresPdf(s.f("b.pdf"), 1);
    const sha = await s.plan("print.plan", { files: [s.f("a.pdf"), s.f("b.pdf")], ...how, out: s.f("plan.json") });
    return { s, apply: (o: WorldOptions = {}, m?: Meaning, to = printer) => s.call("print.apply", { plan: s.f("plan.json"), approve: sha, printer: to }, o, m), status: (says: string) => s.call("print.status", { batch: sha, printer }, {}, "ok", says), at: (says: string, input: Record<string, unknown> = { batch: sha }, o: WorldOptions = {}, m: Meaning = "ok") => s.call("print.at_printer", input, o, m, says) };
  };
  const p = new Scene("print", "plan"); squaresPdf(p.f("a.pdf"), 3); squaresPdf(p.f("b.pdf"), 1);
  await p.call("print.plan", { files: [p.f("a.pdf"), p.f("b.pdf")], ...how, out: p.f("x") }, {}, "ok", "three pages and one page on both sides: three sheets");
  await p.call("print.plan", { files: [p.f("none.pdf")], ...how, out: p.f("y") }, {}, "refused", "a file that is not there");
  const good = await print("printed"); await good.apply({}, "ok"); await good.status("after a whole print"); await good.at("a whole print: nothing is open");
  const other = await print("the printer of the call is not the printer of the plan"); await other.apply({}, "drift", "192.0.2.11");
  const late = await print("approved twenty minutes ago"); await late.apply({ at: 20 * MINUTE }, "drift");
  const gone = await print("a file changed since the plan"); squaresPdf(gone.s.f("a.pdf"), 2); await gone.apply({}, "drift");
  const busy = await print("another print runs"); mkdirSync(gone.s.dir, { recursive: true });
  const lock = join(busy.s.dir, "store", "edu-ops-print"); mkdirSync(lock, { recursive: true });
  const lockFd = openSync(join(lock, "print-queue.lock"), constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  if (!tryKernelLock(lockFd)) throw new Error("failed to acquire print-queue.lock for busy scene");
  try { await busy.apply({}, "busy"); } finally { releaseKernelLock(lockFd); closeSync(lockFd); }
  const down = await print("the printer is off"); await down.apply({ down: true }, "uncertain");
  const lost = await print("the line to the printer broke after the first job"); await lost.apply({ lost: "after", hit: 0, silent: true }, "uncertain"); await lost.status("after a print that stopped half-way");
  // The printer could not be asked after the send either (`silent`), so the queue has no number of this job and any open job may be ours.
  await lost.at("sent without an answer: a job is open"); await lost.at("sent without an answer: nothing is open");
  const again = { files: [lost.s.f("a.pdf"), lost.s.f("b.pdf")], ...how, printer: "192.0.2.11" };
  const unclear = (await lost.s.call("print.plan", { ...again, out: lost.s.f("other") }, {}, "refused", "an earlier print of these papers ended unclear on another printer"))["checked"] as string[];
  await lost.s.call("print.plan", { ...again, out: lost.s.f("counted"), came_out: unclear.map((l) => ({ print: l.slice(0, l.indexOf(":")), sheets: 1 })) }, {}, "ok", "the same with his count of the earlier print");
  const before = await print("killed before the first job"); await before.apply({ kill: "before", hit: 0 }, "killed_before"); await before.status("after a kill before the first job");
  const after = await print("killed after the first job"); await after.apply({ kill: "after", hit: 0 }, "killed_after"); await after.at("killed: the printer still has the job"); await after.status("after a kill between two jobs"); await after.at("killed: the printer has ended");
  const open = await print("killed after the first job, once more"); await open.apply({ kill: "after", hit: 0 });
  await open.at("every open job of this printer, whatever sent it", { printer });
  await open.at("a batch that this queue does not know", { batch: "f".repeat(64) }); await open.at("the printer is away", undefined, { down: true }, "refused");
  await p.call("print.plan", { files: [p.f("a.pdf")], ...how, out: p.f("w"), came_out: [{ print: "ffffffffffff-1-0000", sheets: 1 }] }, {}, "refused", "a count of a print that is not unclear");
  await p.call("print.printers", {}, {}, "ok", "the printer of the setting answers"); await p.call("print.printers", {}, { down: true }, "ok", "the printer of the setting is away");
  await p.call("print.plan", { files: [p.f("a.pdf")], ...how, printer: undefined, printer_id: "p-0a1b2c3d", out: p.f("z") }, {}, "refused", "no printer of this id answers");

  const drive = (about: string) => { const s = new Scene("print", `Drive: ${about}`); squaresPdf(s.f("report.pdf"), 1); return { s, up: (o: WorldOptions = {}, m?: Meaning) => s.call("drive.upload", { file: s.f("report.pdf"), name: "Student Alpha", title: "Synthetic Report", version: "v1", day: "2026-12-01" }, o, m) }; };
  const put = drive("the file is there"); await put.up({}, "ok"); await put.up({}, "refused");
  const bad = drive("the source is missing"); rmSync(bad.s.f("report.pdf")); await bad.up({}, "refused");
  await drive("the line broke before the copy").up({ lost: "before" }, "uncertain"); await drive("the line broke after the copy").up({ lost: "after" }, "uncertain");
  await drive("killed before the copy").up({ kill: "before" }, "killed_before"); await drive("killed after the copy").up({ kill: "after" }, "killed_after");

  const shelf = (about: string) => { const s = new Scene("print", `Drive, class: ${about}`); squaresPdf(s.f("exam.pdf"), 1); return { s, up: (o: WorldOptions = {}, m?: Meaning) => s.call("drive.upload_class", { file: s.f("exam.pdf"), folder: "Synthetic/January", title: "Synthetic Exam", version: "v1" }, o, m) }; };
  const there = shelf("the file is there"); await there.up({}, "ok"); await there.up({}, "refused");
  const missing = shelf("the source is missing"); rmSync(missing.s.f("exam.pdf")); await missing.up({}, "refused");
  await shelf("the line broke before the copy").up({ lost: "before" }, "uncertain"); await shelf("the line broke after the copy").up({ lost: "after" }, "uncertain");
  await shelf("killed before the copy").up({ kill: "before" }, "killed_before"); await shelf("killed after the copy").up({ kill: "after" }, "killed_after");
}

// ---- Report and message --------------------------------------------------------------------------------------------
async function reports(): Promise<void> {
  const report = async (about: string) => {
    const s = new Scene("lms", about);
    writeFileSync(s.f("words.json"), JSON.stringify({ clg_name_out: "Synthetic Academy Branch" }));
    const sha = await s.plan("studyreport.plan", { student, day, total: "A", fields: s.f("words.json"), out: s.f("plan.json") });
    return { s, save: (o: WorldOptions = {}, m?: Meaning) => s.call("studyreport.save", { plan: s.f("plan.json"), approve: sha }, o, m), look: (o: WorldOptions = {}, m?: Meaning) => s.call("studyreport.reconcile", { student, day }, o, m) };
  };
  const p = new Scene("lms", "plan");
  writeFileSync(p.f("words.json"), JSON.stringify({ clg_name_out: "Synthetic Academy Branch" }));
  await p.call("studyreport.plan", { student, day, total: "A", fields: p.f("words.json"), out: p.f("a") }, {}, "ok", "the whole form with its warnings");
  await p.call("studyreport.plan", { student, day, total: "A", out: p.f("b") }, {}, "refused", "nobody knows the name of the branch yet");
  await p.call("studyreport.plan", { student, day: "2031-03-04", total: "A", fields: p.f("words.json"), out: p.f("c") }, {}, "refused", "no row on that day");
  await p.call("studyreport.plan", { student, day, total: "A", fields: p.f("words.json"), out: p.f("d") }, { busy: true }, "busy", "another call holds the account");
  await p.call("studyreport.reconcile", { student, day }, {}, "not_found", "nothing was ever sent for this day");
  const good = await report("saved"); await good.save({}, "ok"); await good.look({}, "found"); await good.save({}, "uncertain");
  await good.s.call("studyreport.plan", { student, day, total: "A", fields: good.s.f("words.json"), out: good.s.f("again") }, {}, "refused", "the report exists");
  const late = await report("approved twenty minutes ago"); await late.save({ at: 20 * MINUTE }, "drift");
  const busy = await report("another call holds the account"); await busy.save({ busy: true }, "busy");
  const lost = await report("the line broke after the report was made"); await lost.save({ lost: "after" }, "uncertain"); await lost.save({}, "uncertain"); await lost.look({ down: true }, "refused"); await lost.look({}, "found");
  const first = await report("killed at its first request"); await first.save({ kill: "first_request" }, "killed_before"); await first.look({}, "not_found");
  const before = await report("killed before the send"); await before.save({ kill: "before_send" }, "killed_before"); await before.look({}, "cannot_tell"); await before.look({ at: 2 * MINUTE }, "not_found"); await before.look({ at: 3 * MINUTE }, "not_found");
  const after = await report("killed after the send"); await after.save({ kill: "before_answer" }, "killed_after"); await after.look({}, "found"); await after.look({}, "found");
  // edu-ops offers him to close only what a read a minute later leaves open: the server took the send, and the report is not there.
  const his = await report("his word: no report is there"); await his.save({ kill: "before_readback" }); writeServer(his.s.dir, { ...readServer(his.s.dir), reportSeq: null });
  const a = ((await his.s.call("studyreport.reconcile", { student, day }, { at: 2 * MINUTE }, "cannot_tell", "the server took it and does not show it"))["attempts"] as { attemptId: string; abandonSha256?: string }[])[0]!;
  await his.s.call("studyreport.abandon", { student, day, attempt: a.attemptId, approve: a.abandonSha256 }, { at: 2 * MINUTE }, "ok");

  const message = async (about: string) => {
    const s = new Scene("message", about), sha = await s.plan("alimtalk.plan", { student, day, out: s.f("plan.json") });
    let n = 0;
    return { s, send: (o: WorldOptions = {}, m?: Meaning) => s.call("alimtalk.send", { plan: s.f("plan.json"), approve: sha }, o, m), look: (o: WorldOptions = {}, m?: Meaning) => s.call("alimtalk.plan", { student, day, out: s.f(`look-${++n}.json`) }, o, m) };
  };
  const m = new Scene("message", "plan");
  await m.call("alimtalk.plan", { student, day, out: m.f("a") }, {}, "ok", "one pupil, at once, nothing sent yet");
  await m.call("alimtalk.plan", { student, day, out: m.f("b") }, { busy: true }, "busy", "another call holds the account");
  const none = new Scene("lms", ""); await none.call("alimtalk.plan", { student, day, out: none.f("c") }, {}, "refused", "there is no report to tell of");
  await m.call("studyreport.view", { report: REPORT_SEQ, teacher: "99001", day, student, record: "5501", membership: "3101", out: m.f("view.html") }, {}, "ok", "the report as it lies there");
  const sent = await message("sent"); await sent.send({}, "ok"); await sent.look({}, "found");
  await sent.s.call("alimtalk.list", { student, day }, {}, "ok", "the message is listed"); await sent.s.call("alimtalk.list", { student, day }, { drift: true }, "ok", "the LMS cannot tie the row to a pupil: it is only counted");
  await sent.send({}, "uncertain");
  const old = await message("approved twenty minutes ago"); await old.send({ at: 20 * MINUTE }, "drift");
  const held = await message("another call holds the account"); await held.send({ busy: true }, "busy");
  const no = await message("the message service says no"); await no.send({ refuse: true }, "uncertain"); await no.look({}, "not_found");
  const broke = await message("the line broke after it was sent"); await broke.send({ lost: "after" }, "uncertain"); await broke.look({ busy: true }, "busy"); await broke.look({}, "found");
  const quiet = await message("the line broke before it was sent"); await quiet.send({ lost: "before" }, "uncertain"); await quiet.look({}, "not_found");
  const k1 = await message("killed before it was sent"); await k1.send({ kill: "before" }, "killed_before"); await k1.look({}, "not_found");
  const k2 = await message("killed after it was sent"); await k2.send({ kill: "after" }, "killed_after"); await k2.look({}, "found");

}

/** The ledger of the messages (R14), in a world where the report is there and the ledger is kept: the scenes above leave it out. */
async function ledger(): Promise<void> {
  const booked = async (about: string) => {
    const s = new Scene("lms", `ledger: ${about}`); writeServer(s.dir, { ...readServer(s.dir), reportSeq: REPORT_SEQ });
    const sha = await s.plan("alimtalk.plan", { student, day, out: s.f("plan.json") });
    return { s, send: (o: WorldOptions = {}, m?: Meaning) => s.call("alimtalk.send", { plan: s.f("plan.json"), approve: sha }, o, m), look: (o: WorldOptions = {}, m?: Meaning, says?: string) => s.call("alimtalk.reconcile", { day }, o, m, says) };
  };
  const quietDay = new Scene("lms", "ledger: nothing was sent about this day"); await quietDay.call("alimtalk.reconcile", { day }, {}, "not_found"); await quietDay.call("alimtalk.reconcile", { day }, { busy: true }, "busy", "ledger: another call holds the account");
  const went = await booked("it went out"); await went.send({}, "ok"); await went.look({}, "found");
  const cut = await booked("the line broke after it went out"); await cut.send({ lost: "after" }, "uncertain"); await cut.look({ down: true }, "refused"); await cut.look({}, "found");
  const early = await booked("killed before it went out"); await early.send({ kill: "before_send" }, "killed_before"); await early.send({}, "uncertain"); await early.look({}, "cannot_tell"); await early.look({ at: 2 * MINUTE }, "not_found");
  const late = await booked("killed after it went out"); await late.send({ kill: "before_answer" }, "killed_after"); await late.look({}, "found");
  const hidden = await booked("the server took it and does not show it"); await hidden.send({ kill: "before_readback" }); writeServer(hidden.s.dir, { ...readServer(hidden.s.dir), alimKey: 0 });
  const h = ((await hidden.look({ at: 2 * MINUTE }, "cannot_tell"))["attempts"] as { attemptId: string; abandonSha256?: string }[])[0]!;
  await hidden.s.call("alimtalk.abandon", { day, attempt: h.attemptId, approve: h.abandonSha256 }, { at: 2 * MINUTE }, "ok", "ledger: his word: the message is not there");

  // The list of messages, as #364 reads it: back to the day of the report before a send, back to the day of the send after one.
  const change = (s: Scene, more: Partial<Server>): void => writeServer(s.dir, { ...readServer(s.dir), ...more }), other = [{ key: 9050, at: `${DATE} 12:00` }];
  const cutList = await booked("the list of messages is cut before the send"); change(cutList.s, { odd: { listOdd: "no_pager" } });
  await cutList.send({}, "refused"); await cutList.s.call("alimtalk.plan", { student, day, out: cutList.s.f("again") }, {}, "refused");
  const second = await booked("the list has another message of this pupil that nothing explains"); change(second.s, { listed: other });
  await second.send({}, "uncertain"); await second.s.call("alimtalk.plan", { student, day, out: second.s.f("again") }, {}, "refused");
  const unread = await booked("the list is cut after the send"); await unread.send({ kill: "before_send" }); change(unread.s, { odd: { listOdd: "no_pager" } });
  await unread.look({ at: 2 * MINUTE }, "cannot_tell"); change(unread.s, { odd: {} }); await unread.look({ at: 3 * MINUTE }, "not_found", "ledger: the list can be read again");
  const doubt = await booked("the list has a message that may be this one"); await doubt.send({ kill: "before_send" }); change(doubt.s, { listed: other }); await doubt.look({ at: 2 * MINUTE }, "cannot_tell");
}

// ---- Exam ----------------------------------------------------------------------------------------------------------
async function exams(): Promise<void> {
  const item = (i: number, type: string, points: number) => ({ key: String(300001 + i), outerLectureKey: String(500_300_000 + i), type, unitName: `Unit ${i % 3}`, difficulty: "2", points });
  const drafted = async (s: Scene, type: string, n: number) => {
    writeFileSync(s.f("candidates.json"), JSON.stringify({ candidates: Array.from({ length: n }, (_, i) => item(i, type, 100 / n)) }));
    await s.call("exam.draft", { name: "Synthetic Exam", kind: "1161", candidates: s.f("candidates.json"), out: s.f("draft.json") });
  };
  const window = (s: Scene) => ({ paper: PAPER_NO, name: "Synthetic Exam", items: 4, targets: s.f("targets.json"), start: "2031-03-10 15:00", end: "2031-03-11 23:00", minutes: 50 });
  type Way = { plan: OpId; save: OpId; type: string; input: (s: Scene) => Record<string, unknown>; extra?: (s: Scene) => Record<string, unknown>; bare?: boolean; before: "before_send"; twice: Meaning };
  const ways: Way[] = [
    { plan: "exam.save_plan", save: "exam.save", type: "obj", input: (s) => ({ draft: s.f("draft.json") }), before: "before_send", twice: "uncertain" },
    { plan: "exam.pool_plan", save: "exam.pool_save", type: "sbj", input: (s) => ({ draft: s.f("draft.json"), title: "Synthetic Units" }), extra: (s) => ({ journal: s.f("journal.json") }), before: "before_send", twice: "uncertain" },
    { plan: "exam.assign_plan", save: "exam.assign", type: "obj", input: window, bare: true, before: "before_send", twice: "uncertain" },
  ];
  const d = new Scene("lms", "draft");
  writeFileSync(d.f("in.json"), JSON.stringify({ candidates: [item(0, "obj", 50), item(1, "obj", 50)] })); writeFileSync(d.f("bad.json"), "{}");
  await d.call("exam.draft", { name: "Synthetic Exam", kind: "1161", candidates: d.f("in.json"), out: d.f("a") }, {}, "ok", "two items of fifty points");
  await d.call("exam.draft", { name: "Synthetic Exam", kind: "1161", candidates: d.f("bad.json"), out: d.f("b") }, {}, "refused", "a file without candidates");
  await d.call("exam.pools", { title: "Synthetic Units" }, {}, "ok", "no pool of this title");
  for (const w of ways) {
    let n = 0;
    const exam = async (about: string, m?: Meaning) => {
      const s = new Scene("lms", about); await drafted(s, w.type, 4);
      writeFileSync(s.f("targets.json"), JSON.stringify([{ studentName: STUDENT.name, studentKey: student, gradeNo: "8", clsNo: "1", iden: "1" }]));
      const sha = await s.plan(w.plan, { ...w.input(s), out: s.f("plan.json") }, {}, m);
      return { s, save: (o: WorldOptions = {}, mean?: Meaning) => s.call(w.save, { ...(w.bare ? {} : w.input(s)), ...(w.extra ? { journal: s.f(`journal-${++n}.json`) } : {}), plan: s.f("plan.json"), approve: sha }, o, mean), look: (o: WorldOptions = {}, mean?: Meaning) => s.call("exam.reconcile", { plan: s.f("plan.json") }, o, mean) };
    };
    const good = await exam(`${w.save}: done`, "ok"); await good.look({}, "not_found"); await good.save({}, "ok"); await good.look({}, "found"); await good.save({}, w.twice);
    const late = await exam(`${w.save}: approved twenty minutes ago`); await late.save({ at: 20 * MINUTE }, "drift");
    const busy = await exam(`${w.save}: another call holds the account`); await busy.save({ busy: true }, "busy");
    const lost = await exam(`${w.save}: the line broke after it was done`); await lost.save({ lost: "after" }, "uncertain"); await lost.s.call("exam.reconcile", {}, {}, "cannot_tell", `${w.save}: without the plan it only lists`); await lost.look({}, "found");
    const before = await exam(`${w.save}: killed before the send`); await before.save({ kill: "before_send" }, "killed_before"); await before.save({}, "uncertain"); await before.look({}, "cannot_tell"); await before.look({ at: 2 * MINUTE }, "not_found");
    const after = await exam(`${w.save}: killed after the send`); await after.save({ kill: "before_answer" }, "killed_after"); await after.look({}, "found"); await after.look({}, "found");
  }
  const pools = new Scene("lms", "his word: nothing is there"); await drafted(pools, "sbj", 4);
  const sha = await pools.plan("exam.pool_plan", { draft: pools.f("draft.json"), title: "Synthetic Units", out: pools.f("plan.json") });
  await pools.call("exam.pool_save", { draft: pools.f("draft.json"), title: "Synthetic Units", plan: pools.f("plan.json"), approve: sha, journal: pools.f("j") }, { kill: "before_readback" });
  writeServer(pools.dir, { ...readServer(pools.dir), odd: { getPool: "ERROR" } });
  const a = ((await pools.call("exam.reconcile", { plan: pools.f("plan.json") }, { at: 2 * MINUTE }, "cannot_tell", "exam.pool_save: the server took it and does not show it"))["attempts"] as { attemptId: string; abandonSha256?: string }[])[0]!;
  await pools.call("exam.abandon", { plan: pools.f("plan.json"), attempt: a.attemptId, approve: a.abandonSha256 }, { at: 2 * MINUTE }, "ok");

  // The plan is gone: the list reads nothing, and each open attempt has its digest.
  const gone = new Scene("lms", "his word, without the plan"); await drafted(gone, "sbj", 4);
  const lostSha = await gone.plan("exam.pool_plan", { draft: gone.f("draft.json"), title: "Synthetic Units", out: gone.f("plan.json") });
  await gone.call("exam.pool_save", { draft: gone.f("draft.json"), title: "Synthetic Units", plan: gone.f("plan.json"), approve: lostSha, journal: gone.f("j") }, { kill: "before_readback" });
  const l = ((await gone.call("exam.reconcile", { lost: true }, { at: 2 * MINUTE }, "cannot_tell", "exam.pool_save: the plan is lost"))["attempts"] as { attemptId: string; abandonSha256?: string }[])[0]!;
  await gone.call("exam.abandon", { lost: true, attempt: "attempt-unknown", approve: l.abandonSha256 }, { at: 2 * MINUTE }, "refused", "without the plan: a name that no look printed");
  await gone.call("exam.abandon", { lost: true, attempt: l.attemptId, approve: l.abandonSha256 }, { at: 2 * MINUTE }, "ok", "without the plan: his word: nothing is there");
}

// ---- Items and papers ----------------------------------------------------------------------------------------------
/** The invented LMS has neither items nor papers: here stand the refusals, the good answers in made-up.json. */
async function items(): Promise<void> {
  const s = new Scene("lms", "items");
  for (const op of ["item.rows", "item.answers"] as const) { await s.call(op, { items: ["300001", "300002"] }, { down: true }, "refused", "the LMS does not answer"); await s.call(op, { items: ["300001"] }, { busy: true }, "busy", "another call holds the account"); }
  await s.call("paper.set", { paper: PAPER_NO }, { down: true }, "refused", "the LMS does not answer"); await s.call("paper.set", { paper: PAPER_NO }, { busy: true }, "busy", "another call holds the account");
  await s.call("paper.search", { unit: "1-1" }, {}, "ok", "nothing of this unit was read before");
  // The search answers from the cache, and this one is empty. The selection journals of this host are his own, so an empty directory stands for them.
  mkdirSync(s.f("journals"));
  const own = [`--journals=${s.f("journals")}`], types = ["71", "72"];
  await s.call("item_bank.find", { types }, {}, "ok", "nothing of these types was read before", own);
  await s.call("item_bank.find", { types, student }, {}, "ok", "nothing was read of the pupil either", own);
  await s.call("item_bank.find", { unit: "101" }, {}, "refused", "a unit that the cache does not know", own);
  await s.call("item_bank.fill", { types, limit: 50 }, {}, "ok", "types whose unit nobody knows are not fetched", own);
  await s.call("item_bank.fill", { types, limit: 50 }, { busy: true }, "busy", "another call holds the account", own);
  await s.call("read.tests_fill", { student }, { down: true }, "refused", "the LMS does not answer"); await s.call("read.tests_fill", { student }, { busy: true }, "busy", "another call holds the account");
  writeFileSync(s.f("none.json"), "{}");
  await s.call("pdf.items", { file: s.f("none.json"), title: "Synthetic Clinic", out: s.f("o.pdf") }, {}, "refused", "a file without rows", ["--school-key", "1", "--teacher-key", "1"]);
}

if (import.meta.main) {
  for (const part of [records, clinics, weeks, prints, reports, ledger, exams, items]) await part();
  driver.stop();
  for (const dir of scenes) rmSync(dir, { recursive: true, force: true });
  const file = join(import.meta.dir, "invented.json");
  const made = written(`[\n${out.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`);
  if (process.argv.includes("--check")) {
    const same = readFileSync(file, "utf8") === made;
    console.log(same ? `${out.length} recordings are as they were` : "edu-ops answers otherwise than recorded: run record.ts and read the difference");
    process.exit(same ? 0 : 1);
  }
  writeFileSync(file, made);
  console.log(`${out.length} recordings of ${new Set(out.map((r) => r.op)).size} operations; meanings ${MEANINGS.map((m) => `${m} ${out.filter((r) => r.meaning === m).length}`).join(", ")}`);
}
