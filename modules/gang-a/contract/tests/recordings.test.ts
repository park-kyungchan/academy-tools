/** The table, the looks of the jobs and the false edu-ops against what the real program printed and returned (recordings/). */
import { afterAll, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, emptyWorld, modes, modesOf, type FakeMode } from "../fake/edu-ops.ts";
import { itemKey, ITEM_TYPES, PUPILS, TODAY } from "../invented/class.ts";
import { reportForm } from "../invented/report.ts";
import type { Seen, Sending } from "../job/kind.ts";
import { effectOf } from "../job/registry.ts";
import { jobWith } from "../invented/play.ts";
import { reportTexts } from "../job/parts.ts";
import { buildArgv, describeOp, judge, OP_IDS, type OpId, type Outcome } from "../ops/table.ts";
import { invent, left, makePublic, shape } from "../recordings/public.ts";
import { ended, madeUp, realRecordings, recorded, recordings, written, type Recording } from "../recordings/read.ts";
import { ask, mayAsk, type RealAnswer } from "../recordings/real.ts";
import { EFFECT_KINDS, type EffectKind } from "../vocabulary.ts";
import { scratch, sweep } from "../job/scratch.ts";

afterAll(sweep);

const all = recordings(), real = realRecordings(), made = madeUp(), every = [...all, ...real, ...made];
const LOOKS = ["found", "not_found", "cannot_tell"];

test("T1 judge reads each recording as what it was", () => {
  const wrong = every.flatMap((r) => {
    const is = judge(r.op, ended(r)).is, want = r.meaning.startsWith("killed") ? "uncertain" : r.meaning;
    return LOOKS.includes(r.meaning) ? (is === "ok" || is === "refused" ? [] : [`${r.op} ${r.about}: ${is}`]) : is === want ? [] : [`${r.op} ${r.about}: ${is}, not ${want}`];
  });
  expect(wrong).toEqual([]);
  expect(every.length).toBeGreaterThan(200);
});

test("T2 no call that changed something is read as if nothing had happened", () => {
  const did = all.filter((r) => r.happened > 0);
  expect(did.length).toBeGreaterThan(15);
  expect(did.filter((r) => !["ok", "uncertain"].includes(judge(r.op, ended(r)).is)).map((r) => `${r.op} ${r.about}`)).toEqual([]);
});

/** An effect as it stood when the look was recorded: the same plan, the same fields. */
function lookedAt(r: Recording): { kind: EffectKind; seen: Outcome[]; e: Partial<Sending<unknown>> }[] {
  const o = judge(r.op, ended(r)), d = (o.is === "ok" ? o.data : {}) as { planSha256?: string; attempts?: { planSha256: string; kind: string }[] };
  const approve = d.attempts?.[0]?.planSha256 ?? d.planSha256 ?? "", e = { plan: "/p", approve, day: "2031-03-03", base: "", content: {} as unknown };
  const row = (found: boolean): Outcome => judge("dailyrecord.get", ended(recorded(all, "dailyrecord.get", "ok", found ? "its report exists" : "no report yet")));
  switch (r.op) {
    case "dailyrecord.reconcile": return [{ kind: "daily_record", seen: [o], e }];
    case "clinic.reconcile": return [{ kind: "clinic", seen: [o], e }];
    // By the day the job reads the week itself, and the ledger only for `tell`: its answer alone is no look (tests/repair-round2.test.ts).
    case "cism.reconcile": return !r.argv.some((a) => a.startsWith("--plan=")) ? [] : [{ kind: "cism", seen: [o], e: { ...e, content: { changes: [{ field: "i_1", before: "", after: "Synthetic line one" }, { field: "s_1", before: "", after: "Synthetic line two" }] } } }];
    case "studyreport.reconcile": return [{ kind: "study_report", seen: [o, row(r.meaning === "found")], e }];
    case "exam.reconcile": { const assign = r.about.startsWith("exam.assign"); return [{ kind: assign ? "exam_assign" : "exam_paper", seen: [o], e: { ...e, content: assign ? { paper: "881234" } : { as: r.about.startsWith("exam.pool") ? "pool" : "paper" } } }]; }
    case "alimtalk.reconcile": return [{ kind: "alimtalk", seen: [o], e: { ...e, content: { report: "6601" } } }];
    default: return [];
  }
}
/** What a look may say of each truth. `cannot_tell` asks him and is never wrong; the other two must be proven. */
const MAY: Record<string, readonly Seen["is"][]> = { found: ["there", "cannot_tell"], not_found: ["not_there", "cannot_tell", "again"], cannot_tell: ["cannot_tell", "again"] };


test("T3 a look never says `there` of what is not there, nor `not there` of what is, nor anything of what nobody can know", () => {
  const said = new Map<string, Set<string>>(), wrong: string[] = [];
  let looked = 0;
  for (const r of every.filter((x) => LOOKS.includes(x.meaning))) for (const { kind, seen, e } of lookedAt(r)) {
    if (seen.some((o) => o.is === "busy")) continue;
    const s = effectOf(jobWith(kind), kind).looked(seen, e as Sending<never>);
    looked++;
    if (!MAY[r.meaning]!.includes(s.is)) wrong.push(`${r.op} ${r.meaning} ${r.about}: ${s.is}`);
    (said.get(r.meaning) ?? said.set(r.meaning, new Set()).get(r.meaning)!).add(`${kind} ${s.is}`);
  }
  expect(wrong).toEqual([]);
  expect(looked).toBeGreaterThan(50);
  // A look that only ever asks him would pass too; so each kind that has a real look must also prove something.
  expect([...said.get("found")!].filter((x) => x.endsWith(" there")).sort()).toEqual(["alimtalk there", "cism there", "clinic there", "daily_record there", "exam_assign there", "exam_paper there", "study_report there"]);
  expect([...said.get("not_found")!].filter((x) => x.endsWith(" not_there")).sort()).toEqual(["alimtalk not_there", "cism not_there", "exam_assign not_there", "exam_paper not_there", "study_report not_there"]);
});

test("T4 the looks of the ledger as a runner makes them: busy is no answer, and a clinic nobody can settle asks him", () => {
  const blocked = recorded(all, "clinic.reconcile", "cannot_tell", "after the paper was made");
  expect(judge("clinic.reconcile", ended(blocked))).toEqual({ is: "refused", code: "reconcile_blocks_retry" });
  expect(effectOf("clinic", "clinic").looked([judge("clinic.reconcile", ended(blocked))], {} as never)).toEqual({ is: "cannot_tell", why: "not_known_there" });
  // The real program says of the clinic it found whether it is the one asked for (#371); so read, one is `there` and the other stops the press.
  const plans = all.filter((r) => r.op === "clinic.plan" && LOOKS.includes(r.meaning)).map((r) => judge(r.op, ended(r))), foundBy = (o: Outcome) => (o.is === "ok" ? effectOf("clinic", "clinic").found([o.data], {} as never).is : o.is);
  expect(plans.map(foundBy)).toEqual(["there", "stop"]);
  const found = (more: object) => effectOf("clinic", "clinic").found([{ status: "already_persisted", attemptId: "attempt-1", ...more }], {} as never);
  // Only the very clinic that he approved is `there`; another one, or one nobody compared, stops the press and is named to him (R35).
  expect([found({ sameChange: true }), found({ sameChange: false }), found({})]).toEqual([{ is: "there", trace: { attempt: "attempt-1" } }, ...[0, 1].map(() => ({ is: "stop" as const, code: "earlier_clinic_found", there: "attempt-1" }))]);
});

test("T5 a second send that the ledger refuses says that the first may have happened", () => {
  const again = all.filter((r) => r.meaning === "uncertain" && r.answer?.["status"] === "refused").map((r) => `${r.op} ${String(r.answer!["reasonCode"])}`);
  expect([...new Set(again)].sort()).toEqual([
    "alimtalk.send alimtalk_already_sent", "alimtalk.send reconcile_blocks_retry", "dailyrecord.apply approval_already_used", "exam.assign assign_duplicate", "exam.assign reconcile_blocks_retry", "exam.pool_save exam_pool_already_saved", "exam.pool_save reconcile_blocks_retry",
    "exam.save exam_paper_already_saved", "exam.save reconcile_blocks_retry", "studyreport.save approval_already_used", "studyreport.save reconcile_blocks_retry",
  ]);
  for (const r of all.filter((x) => x.meaning === "uncertain")) expect(judge(r.op, ended(r)).is).toBe("uncertain");
});

const LOOKED_FOR = (r: Recording): boolean => r.meaning === "ok" || LOOKS.includes(r.meaning);
/** Read from its commit (4d1f6e8a): the commands are not there, or answer without what the contract reads. */
const NOT_INSTALLED: readonly OpId[] = ["alimtalk.reconcile", "alimtalk.abandon", "studyreport.reconcile", "studyreport.abandon", "exam.reconcile", "exam.abandon", "print.printers", "print.at_printer"];

test("T6 what no recording shows is named here, and nothing else is missing", () => {
  const seen = new Set(every.map((r) => r.op)), ran = [...all, ...real], MUST = ["ok", "drift", "busy", "uncertain", "killed_before", "killed_after"];
  expect(OP_IDS.filter((id) => !seen.has(id)).sort()).toEqual([]);
  const lacks = OP_IDS.filter((id) => describeOp(id).class === "effect").flatMap((id) => [...MUST, "refused"].filter((m) => !ran.some((r) => r.op === id && r.meaning === m)).map((m) => `${id} ${m}`));
  // `refused`: there the plan or the draft refuses, before the effect. Drive has neither a plan nor a lock.
  expect(lacks.sort()).toEqual(["cism.save refused", "clinic.save refused", "drive.upload busy", "drive.upload drift", "drive.upload_class busy", "drive.upload_class drift", "exam.assign refused", "exam.pool_save refused", "exam.save refused", "print.apply refused", "studyreport.save refused"]);
  // Nobody ran these: their good answer is written by hand after the source.
  expect(OP_IDS.filter((id) => !ran.some((r) => r.op === id && LOOKED_FOR(r))).sort()).toEqual(["item.answers", "item.rows", "paper.set", "pdf.items", "read.prestudy", "read.tests_fill"]);
  expect([...new Set(made.map((r) => `${r.op} ${r.meaning}`))].sort()).toEqual([
    "clinic.plan cannot_tell", "clinic.reconcile cannot_tell", "exam.abandon refused", "item.answers ok", "item.rows ok", "item_bank.fill ok", "item_bank.find ok", "paper.search ok", "paper.set ok", "pdf.items ok", "print.at_printer ok", "print.printers ok", "read.prestudy ok", "read.tests_fill ok",
  ]);
  // The release of 2026-12-24 has none of them, whatever its other answers say.
  for (const id of NOT_INSTALLED) expect({ id, seen: describeOp(id).seen }).toEqual({ id, seen: "first_use" });
});

/** Every field with its kind of value; keys that are numbers of somebody count as one. */
const paths = (v: unknown, at = ""): string[] => Array.isArray(v) ? v.flatMap((x) => paths(x, `${at}[]`)) : v !== null && typeof v === "object"
  ? Object.entries(v).flatMap(([k, x]) => paths(x, `${at}.${/^[A-Za-z_]\w*$/.test(k) ? k : "*"}`)) : [`${at} ${v === null ? "null" : typeof v}`];

test("T7 the false edu-ops says nothing that the real one was not seen to say: every field of every answer is in a recording", () => {
  const known = new Map<OpId, Set<string>>();
  for (const r of every) for (const p of paths(r.answer)) (known.get(r.op) ?? known.set(r.op, new Set()).get(r.op)!).add(p);
  const strange = new Set<string>(), lms = PUPILS.vega.lms, k = `${lms}|${TODAY}`;
  let answers = 0;
  const say = (op: OpId, input: Record<string, unknown>, world: ReturnType<typeof emptyWorld>, mode: string): Record<string, unknown> => {
    const b = buildArgv(op, input, new Set(EFFECT_KINDS));
    if (!b.ok) throw new Error(`${op} ${b.field}`);
    const a = answer(b.argv, world, modes(mode));
    if (a.exit === null || !a.stdout.endsWith("}\n")) return {};
    answers++;
    for (const p of paths(JSON.parse(a.stdout))) if (!known.get(op)!.has(p)) strange.add(`${op}:${p}`);
    return (JSON.parse(a.stdout) as { data?: Record<string, unknown> }).data ?? {};
  };
  const WAY: [OpId, OpId, OpId | null][] = [["dailyrecord.apply", "dailyrecord.draft", "dailyrecord.reconcile"], ["clinic.save", "clinic.plan", "clinic.reconcile"], ["print.apply", "print.plan", "print.status"], ["studyreport.save", "studyreport.plan", "studyreport.reconcile"], ["alimtalk.send", "alimtalk.plan", "alimtalk.reconcile"], ["exam.save", "exam.save_plan", "exam.reconcile"], ["exam.pool_save", "exam.pool_plan", "exam.reconcile"], ["exam.assign", "exam.assign_plan", "exam.reconcile"], ["cism.save", "cism.plan", "cism.reconcile"]];
  for (const [op, plan, look] of WAY) for (const mode of modesOf(op) as FakeMode[]) {
    if (mode === "refused") continue;
    const d = scratch("t7"), at = (n: string) => join(d, n), w = emptyWorld(), row = { progress: "x", homework: "y" };
    w.rows[k] = row;
    if (op === "alimtalk.send") w.reports[k] = reportForm(lms, row, "A");
    writeFileSync(at("in"), JSON.stringify(op === "cism.save" ? { changes: [{ fieldName: "i_1", before: "", after: "a" }, { fieldName: "s_1", before: "", after: "b" }] } : { candidates: [{ type: "sbj" }] }));
    writeFileSync(at("notes"), "[progress:replace:only]\nnew\n[homework:replace:only]\nnewer\n");
    const input = { student: lms, day: TODAY, notes: at("notes"), out: at("plan"), testing: "1", mode: "multiply", count: 1, files: [at("in")], printer: "192.0.2.10", sides: "one-sided", color: "monochrome", copies: 1, total: "A", draft: at("in"), title: "T", input: at("in"), paper: "950000000001", name: "T", items: 1, minutes: 5, start: "2027-01-25 18:00", end: "2027-01-25 19:00", targets: at("in") };
    const approve = say(plan, input, w, "ok")["planSha256"];
    say(op, { ...input, plan: at("plan"), approve, journal: at("j") }, w, mode);
    // `cism reconcile` takes a plan or a day, never both: here the plan, below the day alone.
    if (look) for (let i = 0; i < 2; i++) say(look, look === "print.status" ? { printer: "192.0.2.10" } : look === "cism.reconcile" ? { plan: at("plan") } : { ...input, plan: at("plan"), out: at(`l${i}`) }, w, "ok");
    if (look === "cism.reconcile") say(look, { day: TODAY }, w, "ok");
    if (op === "exam.save") say("exam.reconcile", {}, w, "ok");
    say("dailyrecord.get", { student: lms, day: TODAY }, w, "ok");
  }
  // The words of part 1, each in the worlds where it answers otherwise.
  const d = scratch("t7"), at = (n: string) => join(d, n), notes = { student: lms, day: TODAY, notes: at("notes"), out: at("o") };
  writeFileSync(at("notes"), "[progress:only]\nnew\n"); writeFileSync(at("rows"), JSON.stringify({ exam_list: [{}] })); writeFileSync(at("none"), "{}"); writeFileSync(at("a.pdf"), "%PDF pages=2"); writeFileSync(at("record"), JSON.stringify({ progress: "new" })); writeFileSync(at("long"), JSON.stringify({ progress: "x".repeat(1400) }));
  writeFileSync(at("memory"), JSON.stringify({ lesson_date: TODAY, due_notices: [{ id: "n-1", kind: "parent_notice", scope: "student", due: TODAY, lesson_date: TODAY, text: "a notice", status: "open" }] }));
  const m = emptyWorld(); m.rows[k] = { progress: "x" };
  say("dailyrecord.draft", { ...notes, memory: at("memory") }, m, "ok"); say("dailyrecord.check", { file: at("record") }, m, "ok"); say("dailyrecord.check", { file: at("long") }, m, "ok");
  for (const mode of modesOf("alimtalk.send") as FakeMode[]) for (const acknowledged of [false, true]) {
    if (mode === "refused") continue;
    const w = emptyWorld(); w.reports[k] = reportForm(lms, { progress: "x" }, "A");
    const approve = say("alimtalk.plan", { student: lms, day: TODAY, out: at("m") }, w, "ok")["planSha256"];
    say("alimtalk.send", { plan: at("m"), approve }, w, mode);
    for (const a of w.attempts) a.acknowledged = acknowledged;
    say("alimtalk.reconcile", { day: TODAY }, w, "ok");
    const open = (say("alimtalk.reconcile", { day: TODAY }, w, "ok")["attempts"] as { attemptId: string; abandonSha256?: string }[] | undefined)?.find((x) => x.abandonSha256);
    if (open) say("alimtalk.abandon", { day: TODAY, attempt: open.attemptId, approve: open.abandonSha256 }, w, "ok");
  }
  for (const mode of ["ok", "die", "unverified", "die_before"]) for (const printer of [{}, { still: 1 }, { another: true }, { away: true }]) {
    const w = emptyWorld(), how = { files: [at("a.pdf")], sides: "one-sided", color: "color", copies: 1 };
    const approve = say("print.plan", { ...how, printer: "192.0.2.10", out: at("p") }, w, "ok")["planSha256"];
    say("print.apply", { plan: at("p"), approve, printer: "192.0.2.10" }, w, mode);
    w.printer = printer;
    say("print.at_printer", { batch: approve }, w, "ok"); say("print.at_printer", { printer: "192.0.2.10" }, w, "ok"); say("print.at_printer", { batch: "b".repeat(64) }, w, "ok"); say("print.printers", {}, w, "ok");
    say("print.plan", { ...how, printer_id: "p-0a1b2c3d", out: at("p2") }, w, "ok");
  }
  for (const known of ["said", "not_said"] as const) for (const look of [true, false]) {
    const w = emptyWorld(), plan = { student: lms, testing: "1", mode: "multiply", count: 1 }, approve = say("clinic.plan", { ...plan, out: at("c") }, w, "ok")["planSha256"];
    say("clinic.save", { plan: at("c"), approve }, w, "die");
    w.attempts[0]!.known = known;
    if (look) say("clinic.reconcile", { plan: at("c") }, w, "ok"); else say("clinic.plan", { ...plan, out: at("c2") }, w, "ok");
  }
  const w = emptyWorld();
  say("item.rows", { items: ["1", "2"] }, w, "ok"); say("item.answers", { items: ["1", itemKey(1)] }, w, "ok"); say("pdf.items", { file: at("rows"), title: "T", out: at("i.pdf") }, w, "ok"); say("pdf.items", { file: at("rows"), exam: "student", title: "T", out: at("j.pdf") }, w, "ok"); say("pdf.items", { file: at("none"), title: "T", out: at("k.pdf") }, w, "ok");
  say("pdf.clinic_items", { attempt: "att-1" }, w, "ok"); say("paper.search", { unit: "1-1" }, w, "ok"); say("paper.set", { paper: "1" }, w, "ok");
  for (const mode of modesOf("drive.upload_class") as FakeMode[]) say("drive.upload_class", { file: at("a.pdf"), folder: "Monthly", title: "T", version: mode.replace("_", "-") }, w, mode);
  w.not_cached = [ITEM_TYPES[1].key];
  const types = ITEM_TYPES.map((t) => t.key);
  for (const input of [{ types }, { types, student: lms }, { like: [itemKey(1)] }, { unit: "101" }]) say("item_bank.find", input, w, "ok");
  say("item_bank.fill", { types, limit: 50 }, w, "ok"); say("item_bank.fill", { types, student: lms, limit: 50 }, w, "ok"); say("read.tests_fill", { student: lms }, w, "ok"); say("item_bank.find", { types, student: lms }, w, "ok");
  say("read.roster", {}, w, "ok"); say("read.student", { student: lms }, w, "ok"); say("read.brief", { student: lms, day: TODAY }, w, "ok"); say("read.tests", { student: lms, since: TODAY }, w, "ok"); say("cism.get", { day: TODAY }, w, "ok"); say("exam.pools", { title: "T" }, w, "ok"); say("read.catalog", { book_code: "ZZ01" }, w, "ok"); say("paper.show", { paper: "1" }, w, "ok");
  expect([...strange]).toEqual([]);
  expect(answers).toBeGreaterThan(150);
});

test("T8 the page of a report is read whole or not at all", () => {
  const form = reportForm(PUPILS.vega.lms, { progress: "a & b <c>\n\"d\"", homework: "e" }, "A+");
  const w = emptyWorld(), out = join(scratch("t8"), "v.html");
  w.reports[`${PUPILS.vega.lms}|${TODAY}`] = form;
  const b = buildArgv("studyreport.view", { student: PUPILS.vega.lms, day: TODAY, report: "930000000001", teacher: "99001", record: "5501", membership: "3101", out }, new Set());
  if (!b.ok) throw new Error(b.field);
  answer(b.argv, w, modes("ok"));
  const page = require("node:fs").readFileSync(out, "utf8") as string;
  expect(reportTexts(page)).toMatchObject({ progress_class: "a & b <c>\n\"d\"", today_homework: "e", total_eval: "A+" });
  expect([reportTexts(page.replace("word_delivere", "word_other")), reportTexts("<html>signed out</html>")]).toEqual([null, null]);
});

test("T9 the recorder of the real server can ask, and can do nothing", async () => {
  const writes = OP_IDS.filter((id) => describeOp(id).class === "effect");
  expect(writes.filter(mayAsk)).toEqual([]);
  expect((["dailyrecord.resolve", "studyreport.abandon", "exam.abandon", "cism.abandon", "alimtalk.abandon"] as const).filter(mayAsk)).toEqual([]);
  for (const op of writes) await expect(ask({ op, input: {}, about: "" })).rejects.toThrow("is no reading");
});

test("T10 a value that came from the real server does not come out: it is replaced, or nothing is written", () => {
  const real = 1_234_567; // written so that P1 does not take it for a key
  const named = { ok: true, status: "ok", command: "student", data: { [String(real)]: "Real Name", students: [{ user_name: "Real Name", user_key: real, day: "2026-12-21", note: "" }] } };
  const { recordings: made, came } = makePublic([{ op: "read.roster", input: {}, about: "Real Name", at: "", ms: 1, argv: ["student", "list", `--student=${real}`], exit: 0, answer: named } as RealAnswer]);
  const out = JSON.stringify(made);
  expect([out.includes("Real"), out.includes(String(real)), out.includes("2026-12-21"), shape(made[0]!.answer) === shape(named)]).toEqual([false, false, false, true]);
  expect(left(out, came)).toEqual([]);
  expect(left(`{"a":"Real Name"}`, came)).toEqual(["Real Name"]);
  expect(invent().value("ok")).toBe("ok");
});

test("T11 what the ledger of the messages says of an attempt is what had happened to it", () => {
  const SAYS: Record<string, string> = { found: "confirmed", not_found: "not_found", cannot_tell: "uncertain" };
  const looks = all.filter((r) => r.op === "alimtalk.reconcile" && LOOKS.includes(r.meaning)), reasons = new Set<string>();
  for (const r of looks) {
    const { attempts } = r.answer!["data"] as { attempts: { state: string; reason?: string; planSha256: string }[] };
    // A day on which nothing was sent has an empty list, and that is no `not_found` of anything.
    if (r.about.includes("nothing was sent")) { expect(attempts).toEqual([]); continue; }
    expect({ about: r.about, state: attempts.map((a) => a.state) }).toEqual({ about: r.about, state: [SAYS[r.meaning]!] });
    if (attempts[0]!.reason) reasons.add(attempts[0]!.reason);
    expect(attempts[0]!.planSha256).toMatch(/^[0-9a-f]{64}$/);
  }
  expect(new Set(looks.map((r) => r.meaning)).size).toBe(3);
  expect([...reasons].sort()).toEqual(["acknowledged_but_not_shown", "alimtalk_list_cut", "alimtalk_list_shows_a_notice", "not_found_yet"]);
});

test("T12 a clinic that is there, and not known to be the approved one, is no `there`", () => {
  const others = every.filter((r) => r.op === "clinic.reconcile" && r.meaning === "cannot_tell" && (r.answer!["data"] as { outcome?: string } | undefined)?.outcome === "persisted");
  // One that the real program calls another clinic, and one of a release that does not say it.
  expect(others.map((r) => made.includes(r))).toEqual([false, true]);
  for (const r of others) expect(effectOf("clinic", "clinic").looked([judge(r.op, ended(r))], {} as never)).toEqual({ is: "cannot_tell", why: "other_clinic_found" });
});

test("T14 a list of messages that was cut stops a send before it goes out, and after a send it gives no digest for his word (#364)", () => {
  const of = (op: OpId, meaning: Recording["meaning"], about: string) => { const r = recorded(all, op, meaning, about); return { r, o: judge(op, ended(r)) }; };
  for (const op of ["alimtalk.plan", "alimtalk.send"] as const) {
    const { r, o } = of(op, "refused", "the list of messages is cut");
    expect([o, r.exit, r.happened]).toEqual([{ is: "refused", code: "alimtalk_list_unreadable", away: true }, 3, 0]);
  }
  // Another message of this pupil that nothing explains has a name of its own: nothing went out, before a press and at the send, and he is told to look which report it was about.
  for (const op of ["alimtalk.plan", "alimtalk.send"] as const) expect(of(op, "refused", "nothing explains")).toMatchObject({ o: { is: "refused", code: "alimtalk_other_notice_unexplained" }, r: { happened: 0 } });
  const digest = (about: string) => { const { o } = of("alimtalk.reconcile", "cannot_tell", about); return o.is === "ok" && (o.data as { attempts: { abandonSha256?: string }[] }).attempts.map((a) => a.abandonSha256 !== undefined); };
  expect([digest("the list is cut"), digest("may be this one")]).toEqual([[false], [true]]);
});

test("T13 what nobody ran stands in a file of its own, says so, and is never mixed with what the program answered", () => {
  expect(made.length).toBeGreaterThan(10);
  for (const r of made) expect(r.about.startsWith("made up: ")).toBe(true);
  expect([...all, ...real].filter((r) => r.about.startsWith("made up"))).toEqual([]);
});

test("T14 only a token of the anonymiser is marked as invented; a real digest stays bare for the guard", () => {
  const line = (token: string) => `"reviewToken":"${token}"`;
  for (const token of ["ab".repeat(31) + "02", "014e".repeat(16)]) expect(written(line(token))).toBe(line(`invented-${token}`));
  const real = new Bun.CryptoHasher("sha256").update("a plan").digest("hex");
  expect(written(line(real))).toBe(line(real));
});
