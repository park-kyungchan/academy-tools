import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, emptyWorld, modes, modesOf, parseNotes, type FakeMode, type World } from "../fake/edu-ops.ts";
import { itemKey, ITEM_TYPES, ITEMS } from "../invented/class.ts";
import { fillCall, findCall, type Search } from "../job/search.ts";
import { reportForm } from "../invented/report.ts";
import { PUPILS, TODAY } from "../invented/class.ts";
import { buildArgv, describeOp, EARLIER_CALL, judge, memoryFile, OP_IDS, type OpId, type Outcome } from "../ops/table.ts";
import { ask, mayAsk } from "../recordings/real.ts";
import { EFFECT_KINDS } from "../vocabulary.ts";
import { bytesIn, BYTES } from "../bounds.ts";
import { scratch, sweep } from "../job/scratch.ts";

afterAll(sweep);

const all = new Set(EFFECT_KINDS), none = new Set<never>();
const dir = scratch("ops");
const student = PUPILS.vega.lms, day = TODAY, sha = "a".repeat(64), f = (n: string) => join(dir, n);
const window = { paper: "950000000001", name: "Exam", items: 2, targets: f("in.json"), start: "2027-01-25 18:00", end: "2027-01-25 19:00", minutes: 50 };
/** One good input for each operation; the type asks for all of them. */
const INPUT: Record<OpId, Record<string, unknown>> = {
  "dailyrecord.get": { student, day }, "dailyrecord.draft": { student, day, notes: f("notes.txt"), out: f("o") }, "dailyrecord.apply": { plan: f("p"), approve: sha }, "dailyrecord.reconcile": { plan: f("p") },
  "dailyrecord.resolve": { plan: f("p"), approve: sha, field: "progress", saved: true }, "clinic.plan": { student, testing: "1", mode: "multiply", count: 1, out: f("o") }, "clinic.plan_patterns": { student, testing: "1", patterns: f("in.json"), out: f("o") },
  "clinic.plan_wrong": { student, course: "1", book: "2", testings: ["3", "4"], out: f("o") }, "clinic.save": { plan: f("p"), approve: sha }, "clinic.reconcile": { plan: f("p") }, "pdf.clinic": { attempt: "att-1", out: f("o.pdf"), title: "Clinic" }, "pdf.paper": { paper: "1", out: f("o.pdf"), exam: "student" },
  "pdf.report": { input: f("in.json"), out: f("o.pdf"), type: "course_book" }, "print.plan": { files: [f("notes.txt")], printer: "192.0.2.10", sides: "one-sided", color: "monochrome", copies: 1, out: f("o") }, "print.apply": { plan: f("p"), approve: sha, printer: "192.0.2.10" }, "print.status": { batch: sha, printer: "192.0.2.10" },
  "studyreport.plan": { student, day, total: "A+", fields: f("in.json"), out: f("o") }, "studyreport.save": { plan: f("p"), approve: sha }, "studyreport.reconcile": { student, day }, "studyreport.abandon": { student, day, attempt: "attempt-invented-01", approve: sha }, "studyreport.view": { student, day, report: "930000000001", teacher: "99001", record: "5501", membership: "3101", out: f("v") }, "alimtalk.plan": { student, day, out: f("o") }, "alimtalk.send": { plan: f("p"), approve: sha }, "alimtalk.list": { student, day },
  "exam.draft": { name: "Exam", kind: "1161", candidates: f("in.json"), out: f("o") }, "exam.pool_plan": { draft: f("in.json"), title: "Pool", out: f("o") }, "exam.pool_save": { draft: f("in.json"), title: "Pool", plan: f("p"), approve: sha, journal: f("j") }, "exam.pools": { title: "Pool" }, "exam.save_plan": { draft: f("in.json"), out: f("o") },
  "exam.save": { draft: f("in.json"), plan: f("p"), approve: sha }, "exam.assign_plan": { ...window, out: f("o") }, "exam.assign": { plan: f("p"), approve: sha }, "exam.reconcile": { plan: f("p") }, "exam.abandon": { plan: f("p"), attempt: "attempt-invented-01", approve: sha }, "paper.show": { paper: "1" }, "cism.get": { day }, "cism.plan": { day, input: f("in.json"), out: f("o") }, "cism.save": { plan: f("p"), approve: sha }, "cism.reconcile": { plan: f("p") }, "cism.abandon": { plan: f("p"), attempt: "0123456789abcdef0123.dispatch.json", approve: sha },
  "report.book": { student, course: "1", book: "2", out: f("o") }, "report.formative": { student, testing: "1", out: f("o") }, "drive.upload": { file: f("o.pdf"), name: "Vega", title: "Report", version: "v1", day }, "read.roster": {}, "read.student": { student, course: "1" }, "read.brief": { student, day }, "read.tests": { student, since: day }, "read.sections": { student, course: "1", book: "2" }, "read.prestudy": { student }, "read.catalog": { book_code: "ZZ01" },
  "dailyrecord.check": { file: f("in.json") }, "alimtalk.reconcile": { day }, "alimtalk.abandon": { day, attempt: "attempt-invented-01", approve: sha }, "print.at_printer": { batch: sha, printer: "192.0.2.10" }, "print.printers": {},
  "item.rows": { items: [itemKey(1), itemKey(2)] }, "item.answers": { items: [itemKey(1)] }, "pdf.items": { file: f("in.json"), exam: "student", title: "Exam", out: f("o.pdf") }, "pdf.clinic_items": { attempt: "att-1" },
  "item_bank.find": { types: ["1", "2"], student, difficulty: [1, 2], form: "obj", words: "prime", count: 12 }, "item_bank.fill": { like: ["3"], limit: 50 }, "read.tests_fill": { student, since: day },
  "paper.search": { unit: "1-1", kind: "server_dt_zt" }, "paper.set": { paper: "1" }, "drive.upload_class": { file: f("o.pdf"), folder: "Monthly/January", title: "Exam", version: "v1" },
};
const effects = OP_IDS.filter((id) => describeOp(id).class === "effect");
const argvOf = (id: OpId, more: Record<string, unknown> = {}): string[] => { const b = buildArgv(id, { ...INPUT[id], ...more }, all); if (!b.ok) throw new Error(`${id} ${b.code} ${b.field}`); return b.argv; };

test("O1 a locked kind cannot build an argument list, and an effect without a kind never can", () => {
  expect(effects).toHaveLength(11);
  for (const id of effects) {
    expect(buildArgv(id, INPUT[id], none)).toEqual({ ok: false, code: "kind_locked", field: describeOp(id).effect! });
    expect(buildArgv(id, INPUT[id], new Set(EFFECT_KINDS.filter((k) => k !== describeOp(id).effect))).ok).toBe(false);
    expect(argvOf(id).length).toBeGreaterThan(1);
  }
  for (const id of OP_IDS) if (!effects.includes(id)) expect(buildArgv(id, INPUT[id], none).ok).toBe(true);
  expect(buildArgv("dailyrecord.erase", {}, all)).toMatchObject({ ok: false, code: "unknown_operation" });
});

test("O2 no value can become a flag: --help would answer exit 0 and do nothing", () => {
  for (const id of OP_IDS) for (const [k, v] of Object.entries(INPUT[id])) for (const bad of ["--help", "-h", "--version", "a\n--help"]) {
    const b = buildArgv(id, { ...INPUT[id], [k]: Array.isArray(v) ? [bad] : bad }, all);
    if (b.ok) expect({ id, k, bad, argv: b.argv.filter((a) => a === bad || a.includes("\n") || a.startsWith("-h")) }).toEqual({ id, k, bad, argv: [] });
  }
});

test("O3 every command word and flag stands in the source of edu-ops", () => {
  const src = join(import.meta.dir, "../../../academy-workbench/tools/edu-ops");
  const text = [...readdirSync(join(src, "src")).filter((n) => n.endsWith(".ts")).map((n) => join(src, "src", n)), join(src, "scripts/academy-gdrive-upload.ts")].map((p) => readFileSync(p, "utf8")).join("\n");
  for (const id of OP_IDS) for (const a of argvOf(id)) {
    const flag = /^--[a-z0-9-]+/.exec(a)?.[0];
    // The uploader names its options without the dashes.
    if (flag) expect({ id, flag, there: text.includes(flag) || text.includes(`'${flag.slice(2)}'`) || new RegExp(`\\b${flag.slice(2)}\\b`).test(text) }).toEqual({ id, flag, there: true });
  }
  for (const id of OP_IDS) { const w = argvOf(id); if (describeOp(id).program === "edu-ops") expect({ id, there: text.includes(`'${w[0]}'`) || text.includes(`"${w[0]}"`) }).toEqual({ id, there: true }); }
});

/** Makes the plan an effect needs, in a world where it is possible. */
function ready(id: OpId): { world: World; argv: string[]; plan: string } {
  const d = mkdtempSync(join(dir, "run-")), world = emptyWorld(), at = (n: string) => join(d, n), k = `${student}|${day}`;
  world.rows[k] = { progress: "x" };
  if (id.startsWith("alimtalk")) world.reports[k] = reportForm(student, { progress: "x" }, "A");
  const content = id === "cism.save" ? { changes: [{ fieldName: "i_1", before: "", after: "text" }] } : id === "exam.assign" ? [] : { candidates: [{ type: "sbj" }] };
  writeFileSync(at("in.json"), JSON.stringify(content)); writeFileSync(at("notes.txt"), "[progress:only]\nnew text\n"); writeFileSync(at("o.pdf"), "%PDF");
  const plan = { "dailyrecord.apply": "dailyrecord.draft", "clinic.save": "clinic.plan", "print.apply": "print.plan", "studyreport.save": "studyreport.plan", "alimtalk.send": "alimtalk.plan", "exam.pool_save": "exam.pool_plan", "exam.save": "exam.save_plan", "exam.assign": "exam.assign_plan", "cism.save": "cism.plan" }[id as string] as OpId | undefined;
  const files = { notes: at("notes.txt"), candidates: at("in.json"), draft: at("in.json"), input: at("in.json"), targets: at("in.json"), files: [at("notes.txt")], fields: undefined };
  const own = (x: OpId): Record<string, unknown> => Object.fromEntries(Object.entries(files).filter(([n]) => n in INPUT[x]));
  if (!plan) return { world, argv: argvOf(id, { file: at("o.pdf") }), plan: "" };
  const made = JSON.parse(answer(argvOf(plan, { ...own(plan), out: at("plan") }), world, modes("ok")).stdout) as { data: { planSha256: string } };
  return { world, argv: argvOf(id, { ...own(id), plan: at("plan"), approve: made.data.planSha256 }), plan: at("plan") };
}
const MEANS: Record<FakeMode, string> = { ok: "ok", refused: "refused", drift: "drift", busy: "busy", unverified: "uncertain", unverified_absent: "uncertain", half: "uncertain", die: "uncertain", die_before: "uncertain", garbage: "uncertain" };

for (const id of effects) test(`O4 ${id}: each way to answer means one thing, and a dead call is never a refusal`, () => {
  const own = modesOf(id).filter((m) => !(m === "refused" && ["clinic.save", "print.apply", "studyreport.save", "alimtalk.send", "exam.pool_save", "exam.save", "cism.save"].includes(id)));
  expect(own.length).toBeGreaterThan(6);
  for (const mode of own) {
    const { world, argv } = ready(id);
    const got = judge(id, { ...answer(argv, world, modes(mode)), stderr: "" });
    // Drive knows no drift: an equal name is a refusal.
    expect({ mode, is: got.is, happened: world.done.length }).toEqual({ mode, is: (id.startsWith("drive.") && mode === "drift" ? "refused" : MEANS[mode]) as never, happened: ["ok", "unverified", "half", "die", "garbage"].includes(mode) ? 1 : 0 });
  }
});

// ---- The table against the source of edu-ops as it is now ---------------------------------------------------------
const SRC = join(import.meta.dir, "../../../academy-workbench/tools/edu-ops/src"), LMS = join(import.meta.dir, "../../../../apps/academy/dc-gang-a/src/lms");
const helpOf = (command: string): string => { const m = new RegExp(`\\n  '${command}': \`([^\`]*)\``).exec(readFileSync(join(SRC, "cli.ts"), "utf8")); if (!m) throw new Error(`no help of ${command}`); return m[1]!; };

test("O8 every refusal that the help of a send names is decided here: nothing went out, look only, or ask again", () => {
  const no = { exit: 2, status: "refused" }, away = { exit: 3, status: "unavailable" }, shared = { attempt_already_open: ["busy", away], ledger_unavailable: ["refused", away], reconcile_blocks_retry: ["uncertain", no] } as const;
  const approval = { user_approval_required: ["refused", no], approval_plan_mismatch: ["refused", no], approval_expired: ["drift", no], approval_already_used: ["uncertain", no] } as const;
  const SAYS: Partial<Record<OpId, Record<string, readonly [string, { exit: number; status: string }]>>> = {
    "studyreport.save": { ...shared, ...approval, study_report_already_created: ["uncertain", no], report_target_drift: ["drift", no] },
    // A plan with a report in it (from before #364) and a list that was not read to its end stop before the one send; the plan is refused before its digest is looked at.
    "alimtalk.send": { ...shared, ...approval, alimtalk_plan_invalid: ["refused", no], alimtalk_already_sent: ["uncertain", no], alimtalk_other_notice_unexplained: ["refused", no], alimtalk_list_unreadable: ["refused", away], alimtalk_resend_not_needed: ["refused", no], report_input_mismatch: ["refused", no] },
    "exam.save": { ...shared, exam_paper_already_saved: ["uncertain", no] },
    "exam.pool_save": { ...shared, exam_pool_already_saved: ["uncertain", no], reusable_pool_row_count_invalid: ["refused", no] },
    "exam.assign": { ...shared, assign_duplicate: ["uncertain", no], class_target_deferred: ["refused", no], public_scope_forbidden: ["refused", no] },
  };
  for (const [id, codes] of Object.entries(SAYS) as [OpId, NonNullable<(typeof SAYS)[OpId]>][]) {
    const listed = /Refusal codes: ([^\n]*)/.exec(helpOf(argvOf(id).slice(0, 2).join(" ")))![1]!.replace(/\([^)]*\)/g, "").match(/[a-z]+(?:_[a-z]+)+/g)!;
    expect({ id, codes: Object.keys(codes).sort() }).toEqual({ id, codes: [...new Set(listed)].sort() });
    for (const [reasonCode, [is, { exit, status }]] of Object.entries(codes)) expect({ id, reasonCode, is: judge(id, { exit, stderr: "", stdout: JSON.stringify({ ok: false, status, exitCode: exit, reasonCode }) }).is }).toEqual({ id, reasonCode, is } as never);
  }
});

test("O9 a cut list and an unreadable page can only be said before the one send of a message, so they prove that nothing went out", () => {
  const text = readFileSync(join(LMS, "dailyReportAlimtalkProtocol.ts"), "utf8"), from = text.indexOf("export async function executeAlimtalkDispatch("), body = text.slice(from, text.indexOf("\nexport ", from + 1)), sends = body.split("transport.postJson(");
  expect(sends).toHaveLength(2);
  for (const code of ["alimtalk_list_unreadable", "alimtalk_target_page_unreadable"]) expect({ code, before: sends[0]!.includes(`'${code}'`), after: sends[1]!.includes(code) }).toEqual({ code, before: true, after: false });
  expect(sends[1]).not.toContain("throw ");
});

test("O10 what `alimtalk` offers beyond the contract is named here: a resend, a reservation, his word about a row of the list, a cancel", () => {
  const ours = new Set((["alimtalk.plan", "alimtalk.send"] as const).flatMap((id) => argvOf(id)).flatMap((a) => /^--[a-z-]+/.exec(a) ?? []));
  const offered = [...new Set([...helpOf("alimtalk plan").split("Flags:")[1]!.matchAll(/^ {2}(--[a-z-]+)/gm)].map((m) => m[1]!))];
  expect(offered.filter((f) => !ours.has(f)).sort()).toEqual(["--all-seq", "--allow-resend", "--other-notice", "--reserve", "--target", "--targets"]);
  const built = OP_IDS.map((id) => argvOf(id));
  for (const flag of ["--allow-resend", "--other-notice", "--reserve", "--report-input"]) expect(built.filter((a) => a[0] === "alimtalk" && a.some((x) => x.startsWith(flag)))).toEqual([]);
  expect(built.filter((a) => a[0] === "alimtalk").map((a) => a[1])).not.toContain("cancel");
  // Both names of the control that cancels make a row a live one, for the check before a send and for `alimtalk list`; so no reserved message is taken for a cancelled one.
  expect(readFileSync(join(LMS, "dailyReportAlimtalkProtocol.ts"), "utf8")).toContain("const CANCEL_CALL_RE = /(?:cancelAlimtalk|onCancel)\\s*\\(/i;");
  expect(readFileSync(join(SRC, "readers.ts"), "utf8")).toContain("cancellationOf(tr.innerHTML)");
});

test("O7 two clinics of one pupil go into one file, as on the real day of 2026-12-21", () => {
  const b = buildArgv("pdf.clinic", { attempt: ["a-1", "a-2"], out: "/tmp/x.pdf", title: "Clinic" }, new Set());
  expect(b.ok && b.argv).toContain("--clinic=a-1,a-2");
  expect(buildArgv("pdf.clinic", { attempt: ["a-1,--help"], out: "/tmp/x.pdf", title: "Clinic" }, new Set()).ok).toBe(false);
});

test("O5 an answer nobody can read is uncertain for an effect and a refusal for a reading", () => {
  const ways = [{ exit: 0, stdout: "" }, { exit: null, stdout: "" }, { exit: 0, stdout: "usage: edu-ops ..." }, { exit: 0, stdout: "{\"ok\":true,\"status\":\"ok\",\"command\":\"brief\",\"data\":{}}" }, { exit: 1, stdout: "{\"ok\":true,\"status\":\"ok\",\"command\":\"clinic save\",\"data\":{}}" }];
  for (const w of ways) {
    expect(judge("clinic.save", { ...w, stderr: "" }).is).toBe("uncertain");
    expect(judge("dailyrecord.get", { ...w, stderr: "" }).is).toBe("refused");
  }
  const unavailable = (reasonCode: string, more: Record<string, unknown> = {}) => ({ exit: 3, stderr: "", stdout: JSON.stringify({ ok: false, status: "unavailable", exitCode: 3, reasonCode, ...more }) });
  expect([judge("exam.save", unavailable("a_code_nobody_has_seen")).is, judge("exam.save", unavailable("wire_hash_mismatch")).is, judge("clinic.save", unavailable("ledger_unavailable")).is, judge("exam.save", unavailable("owner_account_busy")).is]).toEqual(["uncertain", "uncertain", "refused", "busy"]);
  expect(judge("exam.save", unavailable("a_code_nobody_has_seen", { nothingWritten: true }))).toEqual({ is: "refused", code: "a_code_nobody_has_seen", away: true });
  expect(judge("exam.save", unavailable("a_code_nobody_has_seen"))).toEqual({ is: "uncertain", code: "a_code_nobody_has_seen" });
  expect(judge("exam.save", unavailable("reconcile_blocks_retry", { nothingWritten: true }))).toEqual({ is: "uncertain", code: "reconcile_blocks_retry" });
  expect(judge("alimtalk.send", unavailable("alimtalk_already_sent", { nothingWritten: true }))).toEqual({ is: "uncertain", code: "alimtalk_already_sent" });
  expect(judge("exam.save", unavailable("owner_account_busy", { nothingWritten: true }))).toEqual({ is: "busy", code: "owner_account_busy" });
  expect(judge("dailyrecord.apply", unavailable("dailyrecord_drift", { nothingWritten: true }))).toEqual({ is: "drift", code: "dailyrecord_drift" });
  expect(judge("exam.save", { exit: 3, stderr: "", stdout: JSON.stringify({ ok: false, status: "unverified", exitCode: 3, reasonCode: "a_code_nobody_has_seen", nothingWritten: true }) })).toEqual({ is: "uncertain", code: "a_code_nobody_has_seen" });
  expect(judge("exam.save", { exit: 3, stderr: "", stdout: JSON.stringify({ ok: false, status: "partial", exitCode: 3, reasonCode: "a_code_nobody_has_seen", nothingWritten: true }) })).toEqual({ is: "uncertain", code: "a_code_nobody_has_seen" });
});

test("O6 what only his first real use will show is marked so", () => {
  const first = effects.filter((id) => describeOp(id).seen === "first_use");
  expect(first.sort()).toEqual(["alimtalk.send", "cism.save", "drive.upload", "drive.upload_class", "exam.assign", "exam.pool_save", "exam.save", "studyreport.save"]);
  for (const id of OP_IDS) expect(describeOp(id).source).toMatch(/^S\/[a-z0-9-]+\.ts:\d+$|\.ts$/);
});

test("F1 the false edu-ops is a program: killed after the effect it leaves the effect behind, and a second call is seen", () => {
  const world = join(dir, "world"), fake = join(import.meta.dir, "../fake/edu-ops.ts"), { argv } = ready("alimtalk.send");
  const call = (mode: string, args: string[]) => Bun.spawnSync(["bun", fake, ...args], { env: { PATH: process.env["PATH"] ?? "", GANG_A_FAKE: mode, GANG_A_FAKE_DIR: world } });
  const dead = call("die", argv);
  expect([dead.stdout.toString(), dead.signalCode]).toEqual(["", "SIGKILL"]);
  const done = () => (JSON.parse(readFileSync(join(world, "world.json"), "utf8")) as World).done.length;
  expect(done()).toBe(1);
  // The real one reads the page of the report before it sends, and finds the first message there.
  expect(JSON.parse(call("ok", argv).stdout.toString())).toMatchObject({ ok: false, reasonCode: "alimtalk_already_sent" });
  expect(done()).toBe(1);
  expect(call("no_such_mode", argv).exitCode).not.toBe(0);
  // What nobody recorded gets no answer at all, so a lane cannot build on an invented one.
  const unknown = call("ok", ["dailyrecord", "erase"]);
  expect([unknown.exitCode === 0, unknown.stdout.toString()]).toEqual([false, ""]);
});

test("F2 the notes file gives his words back as he wrote them", () => {
  expect(parseNotes("[progress:replace:only]\n- one\n\n- two\n[codes]\nattendance = Y\n# a remark\n")).toEqual({ progress: "- one\n\n- two", attendance: "Y" });
});

// ---- Part 1 ---------------------------------------------------------------------------------------------------------
const said = (o: Record<string, unknown>, exit: number) => ({ exit, stdout: JSON.stringify(o), stderr: "" });
const no = (id: OpId, reasonCode: string, more: Record<string, unknown> = {}): Outcome =>
  judge(id, describeOp(id).program === "edu-ops" ? said({ ok: false, status: "refused", exitCode: 2, reasonCode, ...more }, 2) : said({ status: "failed", reasonCode }, 1));
const good = (id: OpId, command: string, data: Record<string, unknown>): Outcome => judge(id, said({ ok: true, status: "ok", command, data }, 0));
const argvFor = (id: OpId, input: Record<string, unknown>): string[] | string => { const b = buildArgv(id, input, all); return b.ok ? b.argv : `${b.code} ${b.field}`; };

test("R19 a refusal that speaks of an earlier call of the same thing is uncertain for every effect, the message included", () => {
  expect(EARLIER_CALL).toEqual(expect.arrayContaining(["reconcile_blocks_retry", "approval_already_used"]));
  for (const id of effects) for (const code of EARLIER_CALL) expect({ id, ...no(id, code) }).toEqual({ id, is: "uncertain", code });
  // A reading that is refused for it changed nothing and began nothing.
  expect(no("clinic.plan", "reconcile_blocks_retry")).toEqual({ is: "refused", code: "reconcile_blocks_retry" });
  // The week has a word of its own for it.
  expect(no("cism.save", "cism_uncertain_dispatch").is).toBe("uncertain");
  // And a plain refusal is still one.
  for (const id of effects) if (describeOp(id).program === "edu-ops") expect(no(id, "approval_plan_mismatch").is).toBe("refused");
});

test("R39 a printer is named by its id or by an address of this host, by one of them, and never left to edu-ops", () => {
  const plan = { files: [f("a.pdf")], sides: "one-sided", color: "color", copies: 1, out: f("o") }, apply = { plan: f("p"), approve: sha };
  expect(argvFor("print.plan", { ...plan, printer: "192.0.2.10" })).toContain("--printer-host=192.0.2.10");
  const byId = argvFor("print.plan", { ...plan, printer_id: "p-0a1b2c3d" });
  expect(byId).toContain("--printer=p-0a1b2c3d");
  expect((byId as string[]).some((a) => a.startsWith("--printer-host"))).toBe(false);
  // The plan holds the address of a printer chosen by its id; the call says only that it was one.
  expect(argvFor("print.apply", { ...apply, printer_id: "p-0a1b2c3d" })).toEqual(["print", "apply", `--plan=${f("p")}`, `--approve=${sha}`]);
  for (const [id, input] of [["print.plan", plan], ["print.apply", apply], ["print.at_printer", {}]] as [OpId, Record<string, unknown>][]) {
    expect(argvFor(id, input)).toBe("input_invalid printer");
    if (id !== "print.at_printer") expect(argvFor(id, { ...input, printer: "192.0.2.10", printer_id: "p-0a1b2c3d" })).toBe("input_invalid printer");
  }
  // A name is no id: two printers can have one, and a neighbour chose it.
  expect(argvFor("print.plan", { ...plan, printer_id: "Office printer" })).toBe("input_invalid printer_id");
});

test("R39 the refusal names the unclear print with its sheets, and his count of it goes into the next plan", () => {
  const print = "abababababab-1-0f3c";
  const o = no("print.plan", "print_earlier_unclear", { checked: [`${print}: a.pdf, b (2 sheets).pdf (3 sheets)`] });
  expect(o).toEqual({ is: "refused", code: "print_earlier_unclear", earlier: [{ print, sheets: 3 }] });
  // A form that nobody knows names nothing, rather than half of it.
  expect(no("print.plan", "print_earlier_unclear", { checked: [`${print}: a.pdf (3 sheets)`, "something else"] })).toEqual({ is: "refused", code: "print_earlier_unclear" });
  const plan = { files: [f("a.pdf")], printer: "192.0.2.11", sides: "one-sided", color: "color", copies: 1, out: f("o") };
  expect(argvFor("print.plan", { ...plan, came_out: [{ print, sheets: 2 }, { print: "abababababab-2-0f3c", sheets: 0 }] })).toEqual(expect.arrayContaining([`--came-out=${print}=2`, "--came-out=abababababab-2-0f3c=0"]));
  expect(argvFor("print.plan", { ...plan, came_out: [{ print: "batch", sheets: 2 }] })).toBe("input_invalid came_out.0.print");
});

test("R51 the printer is asked with --printer, and an answer that says nothing of its jobs never reads as ended", () => {
  expect(argvFor("print.at_printer", { batch: sha, printer: "192.0.2.10" })).toEqual(["print", "status", `--batch=${sha}`, "--printer", "--printer-host=192.0.2.10"]);
  // edu-ops takes the address that the batch went to; without a batch only an address says which printer is meant.
  expect(argvFor("print.at_printer", { batch: sha })).toEqual(["print", "status", `--batch=${sha}`, "--printer"]);
  expect(argvFor("print.at_printer", { printer: "192.0.2.10" })).toEqual(["print", "status", "--printer", "--printer-host=192.0.2.10"]);
  const batches = [{ batch_sha: sha, state: "stopped", jobs: [{ state: "submitting", ippJobId: null }] }], jobs = { notCompleted: [{ jobId: 7, state: 5, name: "edu-ops-x" }] };
  const is = (data: Record<string, unknown>) => good("print.at_printer", "print status", data).is;
  expect([is({ batches, printerJobs: jobs }), is({ batches, printerJobs: jobs, printerOfBatch: { is: "not_known" } }), is({ batches, printerOfBatch: { is: "another" } }), is({ batches: [], batchUnknown: "No batch of this sha" })]).toEqual(["ok", "ok", "ok", "ok"]);
  // The queue of this host alone, as print.status gives it, and a printer that is the right one but shows no list.
  expect([is({ batches }), is({ batches, printerOfBatch: { is: "same" } }), is({ batches, printerJobs: {} })]).toEqual(["refused", "refused", "refused"]);
});

test("R35 a clinic that was found is the approved one only when edu-ops says so: a missing sameChange counts as false", () => {
  const found = (more: Record<string, unknown>) => good("clinic.plan", "clinic plan", { status: "already_persisted", attemptId: "attempt-1", ...more });
  const look = (more: Record<string, unknown>) => good("clinic.reconcile", "clinic reconcile", { status: "reconciled", outcome: "persisted", attemptId: "attempt-1", ...more });
  for (const x of [found, look]) expect([x({}), x({ sameChange: false }), x({ sameChange: true })].map((o) => o.is === "ok" && (o.data as { sameChange?: boolean }).sameChange)).toEqual([false, false, true]);
  for (const id of ["clinic.plan_patterns", "clinic.plan_wrong"] as const) expect(good(id, "clinic plan", { status: "already_persisted", attemptId: "attempt-1" })).toMatchObject({ is: "ok", data: { sameChange: false } });
});

test("R61 the answers to items are marked in the table: to the screen and nowhere else, so not into a file of recordings either", async () => {
  expect(OP_IDS.filter((id) => describeOp(id).screenOnly)).toEqual(["item.answers"]);
  expect(mayAsk("item.answers")).toBe(false);
  await expect(ask({ op: "item.answers", input: { items: [itemKey(1)] }, about: "" })).rejects.toThrow("is no reading");
  // The reading of a clinic's items brings its answer sheet along; that one is for keeping, so the answers are cut off.
  const row = { exam_no: 1, lecture_key: 7, pat_no: 3, pat_name: "type", sel_type: "obj", answer: "planted answer" };
  const o = good("pdf.clinic_items", "pdf merge", { status: "preview", studentItem: { exam_list: [row] }, answerItem: { exam_list: [row] } });
  expect(o).toMatchObject({ is: "ok", data: { studentItem: { exam_list: [{ exam_no: 1, lecture_key: "7", pat_no: "3" }] } } });
  expect(JSON.stringify(o)).not.toContain("planted answer");
});

test("R50 the items of a paper become a file by a list of rows, for the pupils or for him, and one call takes 1 to 32 keys", () => {
  expect(argvFor("pdf.items", { file: f("rows.json"), exam: "teacher", title: "Exam", out: f("o.pdf") })).toEqual(["pdf", "merge", `--input=${f("rows.json")}`, "--exam-preset=teacher", "--title=Exam", `--output=${f("o.pdf")}`, "--target=pc"]);
  expect(argvFor("pdf.items", { file: f("rows.json"), title: "Clinic", out: f("o.pdf") })).not.toContain("--exam-preset");
  // The sheet of the answers comes from the same rows; an exam has them in the copy for him, and edu-ops takes only one of the two.
  expect(argvFor("pdf.items", { file: f("rows.json"), answers: true, title: "Clinic", out: f("o.pdf") })).toContain("--variant=both");
  expect(argvFor("pdf.items", { file: f("rows.json"), exam: "teacher", answers: true, title: "Exam", out: f("o.pdf") })).toBe("input_invalid answers");
  expect(argvFor("pdf.clinic_items", { attempt: "att-1" })).toEqual(["pdf", "merge", "--clinic=att-1", "--dry-run"]);
  for (const id of ["item.rows", "item.answers"] as const) expect([0, 33].map((n) => argvFor(id, { items: Array(n).fill("1") }))).toEqual(["input_invalid items", "input_invalid items"]);
  expect([argvFor("item.rows", { items: ["1", "2"] }), argvFor("item.answers", { items: ["1", "2"] })]).toEqual([["item-bank", "lectures", "1", "2"], ["items", "1", "2"]]);
});

test("R33 R34 a search names one place, never two and never none, and a fill never a whole unit", () => {
  expect(argvFor("item_bank.find", { types: ["1", "2"], student, difficulty: [1, 2], form: "sbj", words: "--fill", count: 50 })).toEqual(["item-bank", "find", "--type=1,2", `--for=${student}`, "--difficulty=1,2", "--form=sbj", "--words=--fill", "--count=50"]);
  expect([argvFor("item_bank.find", { unit: "101" }), argvFor("item_bank.fill", { like: ["7"], limit: 50 })]).toEqual([["item-bank", "find", "--unit=101"], ["item-bank", "find", "--like=7", "--fill", "--fill-limit=50"]]);
  for (const input of [{}, { unit: "1", types: ["2"] }, { types: ["1"], like: ["2"] }]) expect(argvFor("item_bank.find", input)).toBe("input_invalid unit");
  expect([argvFor("item_bank.fill", { unit: "101", limit: 50 }), argvFor("item_bank.fill", { types: ["1"] }), argvFor("item_bank.fill", { types: ["1"], limit: 49 }), argvFor("item_bank.fill", { types: ["1"], limit: 101 })]).toEqual(["input_invalid types", "input_invalid limit", "input_invalid limit", "input_invalid limit"]);
  expect([argvFor("item_bank.find", { types: ["1"], words: "a\n--fill" }), argvFor("item_bank.find", { types: ["1"], count: 51 })]).toEqual(["input_invalid words", "input_invalid count"]);
  expect([argvFor("read.tests_fill", { student }), argvFor("read.tests_fill", { student, since: day })]).toEqual([["assessments", `--student-key=${student}`, "--fill"], ["assessments", `--student-key=${student}`, `--since=${day}`, "--fill"]]);
  // Neither is an effect: they change the cache of edu-ops, and nothing on the LMS.
  expect((["item_bank.find", "item_bank.fill", "read.tests_fill"] as const).map((id) => describeOp(id).class)).toEqual(["read", "read", "read"]);
});

test("F8 the search lists what the cache lacks, a fill brings it, and only a whole history says that he has not met an item", () => {
  const w = emptyWorld(), type = (n: number) => ITEM_TYPES[n]!.key, types = [type(0), type(1)], got = (id: OpId, input: Record<string, unknown>) => { const o = run(id, input, w); if (o.is !== "ok") throw new Error(JSON.stringify(o)); return o.data as { items: { type: string; met?: string }[]; totalCount: number; missing: { nothing: boolean; types: { type: string }[]; attempts?: object } }; };
  w.not_cached = [type(1)];
  const s: Search = { want: { by: "types", types }, lms: student }, first = got("item_bank.find", findCall(s).input), of = (x: typeof first) => [new Set(x.items.map((i) => i.type)).size, x.missing.types.map((t) => t.type), new Set(x.items.map((i) => i.met)).size, x.items[0]!.met, x.missing.nothing];
  expect(of(first)).toEqual([1, [type(1)], 1, "not known", false]);
  const fill = fillCall(s, first)!;
  expect(fill.input).toMatchObject({ types: [type(1)], limit: 50, student });
  got("item_bank.fill", fill.input);
  expect(of(got("item_bank.find", findCall(s).input))).toEqual([2, [], 1, "not known", false]);
  got("read.tests_fill", { student });
  expect(of(got("item_bank.find", findCall(s).input))).toEqual([2, [], 1, "no", true]);
  // Items like his wrong one: of its type, without itself; and with a type that nobody knows nothing is claimed.
  const like = got("item_bank.find", { like: [itemKey(1)], count: 50 });
  expect([like.totalCount, like.items.some((i) => (i as { key?: string }).key === itemKey(1))]).toEqual([9, false]);
  const strange = got("item_bank.find", { types: ["42"] });
  expect(strange).toMatchObject({ items: [], missing: { nothing: false, types: [{ type: "42" }] } });
  // Its unit is not known, so a fill would fetch nothing: his press is not offered at all (recordings/invented.json).
  expect(fillCall({ want: { by: "types", types: ["42"] } }, strange)).toBeNull();
});

test("R48 only --fresh asks the LMS for tests: without it the cache may answer", () => {
  expect(argvFor("read.tests", { student, since: day })).not.toContain("--fresh");
  expect(argvFor("read.tests", { student, since: day, fresh: true })).toContain("--fresh");
});

test("R94 read.sections and read.tests take --fresh only when asked, and judge sets copy unless cache proves hit false and source lms_live (missing cache cannot prove freshness)", () => {
  expect(argvFor("read.sections", { student, course: "1", book: "2" })).not.toContain("--fresh");
  expect(argvFor("read.sections", { student, course: "1", book: "2", fresh: true })).toContain("--fresh");
  const ok = (id: "read.sections" | "read.tests", command: string, more: Record<string, unknown>) =>
    judge(id, said({ ok: true, status: "ok", command, data: {}, ...more }, 0));
  for (const [id, command] of [["read.sections", "textbook-results"], ["read.tests", "assessments"]] as const) {
    expect(ok(id, command, { cache: { hit: true, source: "local_cache" } })).toEqual({ is: "ok", data: {}, copy: true });
    expect(ok(id, command, { cache: { hit: false, source: "hybrid_incremental" } })).toEqual({ is: "ok", data: {}, copy: true });
    expect(ok(id, command, { cache: { hit: false, source: "lms_live" } })).toEqual({ is: "ok", data: {} });
    expect(ok(id, command, { cache: { hit: false } })).toEqual({ is: "ok", data: {}, copy: true });
    expect(ok(id, command, {})).toEqual({ is: "ok", data: {}, copy: true });
    expect(ok(id, command, { cache: { hit: "yes", source: "lms_live" } })).toEqual({ is: "ok", data: {}, copy: true });
  }
});

test("R14 R38 a message has its own ledger: looked at by its day, and told his word by the digest of the look", () => {
  expect(argvFor("alimtalk.reconcile", { day })).toEqual(["alimtalk", "reconcile", `--date=${day}`]);
  expect(argvFor("alimtalk.abandon", { day, attempt: "attempt-invented-01", approve: sha })).toEqual(["alimtalk", "reconcile", `--date=${day}`, "--abandon=attempt-invented-01", `--approve=${sha}`]);
  expect(mayAsk("alimtalk.abandon")).toBe(false);
});

test("G10 the notices of the store go to the draft in a file of a fixed form, and a file is checked without the LMS", () => {
  expect(argvFor("dailyrecord.draft", { student, day, notes: f("n"), memory: f("m"), out: f("o") })).toContain(`--memory-due=${f("m")}`);
  const notice = { id: "n-1", kind: "parent_notice", scope: "student", due: day, lesson_date: day, text: "bring the workbook", status: "open" };
  expect(memoryFile.safeParse({ lesson_date: day, due_notices: [notice] }).success).toBe(true);
  // edu-ops leaves another kind out without a word, so it is not put in; and it refuses one without a text.
  for (const wrong of [{ kind: "follow_up" }, { status: "closed" }, { text: " " }, { scope: "part" }]) expect(memoryFile.safeParse({ lesson_date: day, due_notices: [{ ...notice, ...wrong }] }).success).toBe(false);
  expect([describeOp("dailyrecord.check").class, no("dailyrecord.check", "dailyrecord_rules_failed").is]).toEqual(["local", "refused"]);
});

test("G26 a file for him or his class goes into a folder of its own, by plain names and at most four deep", () => {
  const up = { file: f("o.pdf"), title: "Exam", version: "v1" };
  expect(argvFor("drive.upload_class", { ...up, folder: "Monthly/January" })).toEqual(["--kind", "class_pdf", "--file", f("o.pdf"), "--folder", "Monthly/January", "--title", "Exam", "--version", "v1"]);
  for (const folder of ["", "/a", "a/", "a//b", "../a", "a/-b", "--kind", "a/b/c/d/e"]) expect(argvFor("drive.upload_class", { ...up, folder })).toBe("input_invalid folder");
});

// ---- The false edu-ops for the new words ------------------------------------------------------------------------------
const run = (id: OpId, input: Record<string, unknown>, w: World, mode = "ok"): Outcome => { const b = buildArgv(id, input, all); if (!b.ok) throw new Error(`${id} ${b.code} ${b.field}`); return judge(id, { ...answer(b.argv, w, modes(mode)), stderr: "" }); };
const got = <T,>(o: Outcome): T => { if (o.is !== "ok") throw new Error(`${o.is} ${o.code}`); return o.data as T; };
interface Sends { uncertainCount: number; attempts: { attemptId: string; state: string; reason?: string; studentKeys: string[]; planSha256: string; abandonSha256?: string }[] }

/** A message for each pupil, sent in this mode; the digest that edu-ops got as approval. */
function told(w: World, pupils: readonly string[], mode: string): string[] {
  const d = mkdtempSync(join(dir, "told-"));
  return pupils.map((p) => {
    w.reports[`${p}|${day}`] = reportForm(p, { progress: "x" }, "A");
    const plan = join(d, p), approve = got<{ planSha256: string }>(run("alimtalk.plan", { student: p, day, out: plan }, w)).planSha256;
    run("alimtalk.send", { plan, approve }, w, mode);
    return approve;
  });
}

test("F3 the ledger of messages answers for a whole day at once, and closes what it finds", () => {
  const w = emptyWorld(), [a, b] = told(w, [PUPILS.vega.lms, PUPILS.mira.lms], "die"), look = () => got<Sends>(run("alimtalk.reconcile", { day }, w));
  const first = look();
  expect(first.attempts.map((x) => [x.planSha256, x.state, x.studentKeys])).toEqual([[a!, "confirmed", [PUPILS.vega.lms]], [b!, "confirmed", [PUPILS.mira.lms]]]);
  // From now on only the newest closed one is listed: whoever asks once for each message learns nothing of the first.
  expect(look().attempts.map((x) => x.planSha256)).toEqual([b!]);
  expect(got<Sends>(run("alimtalk.reconcile", { day: "2027-01-12" }, w)).attempts).toEqual([]);
});

test("F4 a message that never left is not found a minute later, one that the server took and does not show stays open until his word", () => {
  const w = emptyWorld(), look = () => got<Sends>(run("alimtalk.reconcile", { day }, w)).attempts;
  told(w, [PUPILS.vega.lms], "die_before");
  expect([look()[0]!, look()[0]!].map((x) => [x.state, x.reason])).toEqual([["uncertain", "not_found_yet"], ["not_found", undefined]]);
  const lost = emptyWorld(), again = () => got<Sends>(run("alimtalk.reconcile", { day }, lost)).attempts;
  told(lost, [PUPILS.vega.lms, PUPILS.mira.lms], "die_before");
  for (const x of lost.attempts) x.acknowledged = true;
  again();
  const open = again();
  expect(open.map((x) => [x.state, x.reason])).toEqual([["uncertain", "acknowledged_but_not_shown"], ["uncertain", "acknowledged_but_not_shown"]]);
  // A new send to this pupil is refused as long as it is open, and that refusal is no "nothing happened".
  const plan = join(mkdtempSync(join(dir, "again-")), "p"), approve = got<{ planSha256: string }>(run("alimtalk.plan", { student: PUPILS.vega.lms, day, out: plan }, lost)).planSha256;
  expect(run("alimtalk.send", { plan, approve }, lost)).toEqual({ is: "uncertain", code: "reconcile_blocks_retry" });
  // His word closes this one attempt and not that of the other pupil.
  const mine = open.find((x) => x.studentKeys[0] === PUPILS.vega.lms)!;
  expect(got<Sends>(run("alimtalk.abandon", { day, attempt: mine.attemptId, approve: mine.abandonSha256 }, lost)).attempts.map((x) => x.state).sort()).toEqual(["abandoned", "uncertain"]);
  expect(run("alimtalk.send", { plan, approve }, lost).is).toBe("ok");
  expect(lost.messages).toHaveLength(1);
});

test("F9 a send that never left closes by itself a minute later; his word is asked only for one that the server took and does not show", () => {
  const at = mkdtempSync(join(dir, "word-")), save = (w: World, name: string): Outcome => {
    const approve = got<{ planSha256: string }>(run("studyreport.plan", { student, day, total: "A", out: join(at, name) }, w)).planSha256;
    return run("studyreport.save", { plan: join(at, name), approve }, w, name.startsWith("dead") ? "die_before" : "ok");
  };
  for (const acknowledged of [false, true]) {
    const w = emptyWorld(), look = () => got<Sends>(run("studyreport.reconcile", { student, day }, w)).attempts[0]!;
    w.rows[`${student}|${day}`] = { progress: "x" };
    save(w, `dead-${acknowledged}`); w.attempts[0]!.acknowledged = acknowledged;
    // In the first minute there is nothing to say his word to, whatever he knows.
    expect(look()).toMatchObject({ state: "uncertain", reason: "not_found_yet" }); expect(w.attempts[0]!.closed).toBeUndefined();
    const second = look();
    expect([second.state, second.abandonSha256 !== undefined]).toEqual(acknowledged ? ["uncertain", true] : ["not_found", false]);
    if (acknowledged) {
      expect(save(w, "early").is).toBe("uncertain");
      expect(got<Sends>(run("studyreport.abandon", { student, day, attempt: second.attemptId, approve: second.abandonSha256 }, w)).attempts[0]!.state).toBe("abandoned");
    }
    expect(save(w, `again-${acknowledged}`).is).toBe("ok");
  }
});

interface AtPrinter { batches: { jobs: { ippJobId: number | null }[] }[]; batchUnknown?: string; printerOfBatch?: { is: string }; printerJobs?: { notCompleted: { jobId: number; name: string | null }[] } }
function printed(mode: string): { w: World; batch: string; plan: (more: Record<string, unknown>) => Outcome } {
  const d = mkdtempSync(join(dir, "print-")), w = emptyWorld(), file = join(d, "a.pdf");
  writeFileSync(file, "%PDF pages=6");
  const plan = (more: Record<string, unknown>) => run("print.plan", { files: [file], sides: "two-sided-long-edge", color: "color", copies: 1, out: join(d, "plan"), ...more }, w);
  const batch = got<{ planSha256: string }>(plan({ printer: "192.0.2.10" })).planSha256;
  run("print.apply", { plan: join(d, "plan"), approve: batch, printer: "192.0.2.10" }, w, mode);
  return { w, batch, plan };
}

test("F5 the printer lists its jobs until it has ended; another printer, a batch nobody knows and a printer that is away say so", () => {
  const { w, batch } = printed("die"), at = (input: Record<string, unknown> = { batch, printer: "192.0.2.10" }) => run("print.at_printer", input, w);
  w.printer = { still: 1 };
  expect([got<AtPrinter>(at()), got<AtPrinter>(at())].map((x) => x.printerJobs!.notCompleted.length)).toEqual([1, 0]);
  w.printer = { still: 1 };
  expect(got<AtPrinter>(at({ printer: "192.0.2.10" })).printerJobs!.notCompleted).toHaveLength(1);
  w.printer = { another: true };
  expect(got<AtPrinter>(at())).toMatchObject({ printerOfBatch: { is: "another" } });
  expect(got<AtPrinter>(at()).printerJobs).toBeUndefined();
  expect(got<AtPrinter>(at({ batch: "b".repeat(64) })).batchUnknown).toBeString();
  w.printer = { away: true };
  expect(at()).toEqual({ is: "refused", code: "printer_unreachable", away: true });
  // Sent, and no answer came: the queue of this host has no number of a job.
  const lost = printed("unverified");
  expect(got<AtPrinter>(run("print.at_printer", { batch: lost.batch }, lost.w)).batches[0]!.jobs[0]!.ippJobId).toBeNull();
});

test("F6 the same papers go to another printer only with his count of the unclear print, and to the first one as they are", () => {
  const { plan } = printed("unverified");
  const no = plan({ printer_id: "p-0a1b2c3d" }) as Extract<Outcome, { is: "refused" }>;
  expect(no).toMatchObject({ is: "refused", code: "print_earlier_unclear", earlier: [{ sheets: 3 }] });
  const came_out = no.earlier!.map((e) => ({ print: e.print, sheets: 1 }));
  expect(plan({ printer_id: "p-0a1b2c3d", came_out }).is).toBe("ok");
  const wrong = { print: "ffffffffffff-1-0000", sheets: 1 };
  expect(plan({ printer_id: "p-0a1b2c3d", came_out: [...came_out, wrong] })).toMatchObject({ is: "refused", code: "print_came_out_invalid" });
  // What he has not counted comes first, whatever else he says.
  expect(plan({ printer_id: "p-0a1b2c3d", came_out: [wrong] })).toMatchObject({ is: "refused", code: "print_earlier_unclear" });
  // A print that ended well is in nobody's way.
  expect(printed("ok").plan({ printer: "192.0.2.11" }).is).toBe("ok");
});

test("F7 an earlier clinic of the same test that turns out to be made is told with whether it is the approved one", () => {
  const w = emptyWorld(), d = mkdtempSync(join(dir, "clinic-")), plan = (count: number, out: string) => run("clinic.plan", { student, testing: "1", mode: "multiply", count, out: join(d, out) }, w);
  const one = got<{ planSha256: string }>(plan(1, "one")).planSha256;
  run("clinic.save", { plan: join(d, "one"), approve: one }, w, "die");
  // Nobody can settle it: every new plan of this test is refused.
  expect(plan(1, "x")).toEqual({ is: "refused", code: "reconcile_blocks_retry" });
  const open = structuredClone(w.attempts[0]!), reset = (known: "said" | "not_said") => { w.attempts[0] = { ...structuredClone(open), known }; };
  reset("said");
  expect(got<object>(plan(2, "two"))).toMatchObject({ status: "already_persisted", sameChange: false });
  // Found is settled: the next plan is a plan.
  expect(got<object>(plan(2, "three"))).toHaveProperty("planSha256");
  reset("said"); expect(got<object>(plan(1, "same"))).toMatchObject({ status: "already_persisted", sameChange: true });
  reset("not_said"); expect(got<object>(plan(1, "old"))).toMatchObject({ status: "already_persisted", sameChange: false });
  reset("said"); expect(got<object>(run("clinic.reconcile", { plan: join(d, "one") }, w))).toMatchObject({ outcome: "persisted", sameChange: true });
  reset("not_said"); expect(got<object>(run("clinic.reconcile", { plan: join(d, "one") }, w))).toMatchObject({ outcome: "persisted", sameChange: false });
});

test("F8 the readings and files of items: rows by key, the items of a clinic by its attempt, a file of the rows, the class folder", () => {
  const w = emptyWorld(), d = mkdtempSync(join(dir, "items-")), keys = [itemKey(3), itemKey(1)];
  // Sorted by key, as the real one answers: whoever prints puts them into the order of the paper himself.
  expect(got<{ items: { lectureKey: string }[] }>(run("item.rows", { items: keys }, w)).items.map((i) => i.lectureKey)).toEqual([itemKey(1), itemKey(3)]);
  const a = got<{ answers: { label: string }[]; notFoundLabels: string[] }>(run("item.answers", { items: [...keys, "9"] }, w));
  expect([a.answers.map((x) => x.label), a.notFoundLabels]).toEqual([[itemKey(1), itemKey(3)], ["9"]]);
  writeFileSync(join(d, "rows.json"), JSON.stringify({ exam_list: ITEMS.slice(0, 9).map((i) => ({ lecture_key: i.key })) }));
  const pdf = got<{ pdfs: { outputPath: string; pages: number }[] }>(run("pdf.items", { file: join(d, "rows.json"), title: "T", out: join(d, "o.pdf") }, w));
  expect(pdf.pdfs).toMatchObject([{ outputPath: join(d, "o.pdf"), pages: 3 }]);
  const both = got<{ pdfs: { role: string; outputPath: string }[] }>(run("pdf.items", { file: join(d, "rows.json"), answers: true, title: "T", out: join(d, "both.pdf") }, w));
  expect(both.pdfs).toMatchObject([{ role: "student", outputPath: join(d, "both.pdf") }, { role: "answer", outputPath: join(d, "both-answer.pdf") }]);
  writeFileSync(join(d, "none.json"), "{}");
  expect(run("pdf.items", { file: join(d, "none.json"), title: "T", out: join(d, "p.pdf") }, w)).toMatchObject({ is: "refused", code: "paper_merge_source_invalid" });
  expect(got<{ studentItem: { exam_list: unknown[] } }>(run("pdf.clinic_items", { attempt: "attempt-invented-1" }, w)).studentItem.exam_list.length).toBeGreaterThan(0);
  const up = { file: join(d, "o.pdf"), folder: "Monthly", title: "Exam", version: "v1" };
  expect([run("drive.upload_class", up, w).is, run("drive.upload_class", up, w), run("drive.upload_class", { ...up, folder: "Teacher" }, w).is]).toEqual(["ok", { is: "refused", code: "drive_file_exists" }, "ok"]);
  expect(w.done).toHaveLength(2);
});

test("R97 read.prestudy cuts the answer, handles empty/ok:false/missing day/two-digit year, and proves copy like R94", () => {
  expect(argvFor("read.prestudy", { student })).toEqual(["prestudy", `--student-key=${student}`, "--status=all", "--json"]);
  expect(argvFor("read.prestudy", { student, fresh: true })).toEqual(["prestudy", `--student-key=${student}`, "--status=all", "--json", "--fresh"]);

  const longTitle = "가".repeat(400);
  const goodRes = judge("read.prestudy", said({
    ok: true, status: "ok", command: "prestudy",
    cache: { hit: false, source: "lms_live" },
    data: {
      mode: "list",
      student: { studentKey: student, studentName: "Secret Person" },
      waiting: [{ prestudyKey: "99", name: "Secret Wait" }],
      summary: [{ studentLabel: "Secret Summary" }],
      studentPrestudy: [
        { prestudyKey: "500001", createDatetime: "26.12.16", sunitName: "1-7 Synthetic Unit", score: 95, name: "Secret Person", file_path: "/private/video.mp4" },
        { prestudyKey: "500002", createDatetime: "24.02.29", sunitName: longTitle, score: 80 },
        { prestudyKey: "500003", createDatetime: "00.01.01 13:59", sunitName: "Epoch Unit" },
        { prestudyKey: "500004", createDatetime: "", sunitName: "No Day" },
        { prestudyKey: "500005", createDatetime: "26.02.29", sunitName: "Bad Calendar Day" },
        { prestudyKey: "", createDatetime: "26.12.20", sunitName: "No Key" },
      ],
      completed: [{ prestudyKey: "500001", createDatetime: "26.12.17 13:59", sunitKey: "9001", score: 95 }],
      observedAt: "2026-12-27T10:00:00.000Z",
    },
  }, 0));
  expect(goodRes.is).toBe("ok");
  if (goodRes.is !== "ok") throw new Error("expected ok");
  expect(goodRes.copy).toBeUndefined();
  expect(goodRes.data).toEqual({
    at: "2026-12-27T10:00:00.000Z",
    films: [
      { key: "500001", on: "2026-12-16", name: "1-7 Synthetic Unit", looked_at: true },
      { key: "500002", on: "2024-02-29", name: "가".repeat(Math.floor(BYTES.title / bytesIn("가"))), looked_at: false },
      { key: "500003", on: "2000-01-01", name: "Epoch Unit", looked_at: false },
    ],
    unreadable: 3,
  });
  const dumped = JSON.stringify(goodRes);
  for (const forbidden of ["Secret", "video.mp4", "score", "sunitKey", "waiting", "summary"]) expect(dumped).not.toContain(forbidden);

  expect(judge("read.prestudy", said({ ok: true, status: "ok", command: "prestudy", cache: { hit: true, source: "local_cache" }, data: { mode: "list", studentPrestudy: [], completed: [], observedAt: "2026-12-27T10:00:00.000Z" } }, 0)))
    .toEqual({ is: "ok", data: { at: "2026-12-27T10:00:00.000Z", films: [] }, copy: true });
  expect(judge("read.prestudy", said({ ok: true, status: "ok", command: "prestudy", data: { mode: "list", studentPrestudy: [], completed: [], observedAt: "2026-12-27T10:00:00.000Z" } }, 0)))
    .toEqual({ is: "ok", data: { at: "2026-12-27T10:00:00.000Z", films: [] }, copy: true });
  expect(judge("read.prestudy", said({ ok: false, status: "refused", exitCode: 2, reasonCode: "prestudy_failed", data: { secret: "leaked" } }, 2)))
    .toEqual({ is: "refused", code: "prestudy_failed" });
  expect(judge("read.prestudy", said({ ok: true, status: "ok", command: "prestudy", data: { mode: "list", completed: [], observedAt: "2026-12-27T10:00:00.000Z" } }, 0)))
    .toEqual({ is: "refused", code: "answer_changed_its_form", away: true });
  expect(judge("read.prestudy", said({ ok: true, status: "ok", command: "prestudy", data: { mode: "list", studentPrestudy: null, completed: [], observedAt: "2026-12-27T10:00:00.000Z" } }, 0)))
    .toEqual({ is: "refused", code: "answer_changed_its_form", away: true });
});
