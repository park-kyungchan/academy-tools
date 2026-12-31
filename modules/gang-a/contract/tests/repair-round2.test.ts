/** Second repair of the contract (academy-platform#366): one test for each finding, under the number of its rule. Findings of the store are stories in schema/try/cases.ts. */
import { afterAll, expect, test } from "bun:test";
import { restoreEvent, strays, type CallLine, type JournalLine } from "../effect/restore.ts";
import { answer, emptyWorld, modes } from "../fake/edu-ops.ts";
import { PUPILS, TEACHER, TODAY } from "../invented/class.ts";
import type { PlannedPress } from "../invented/day.ts";
import type { Sending } from "../job/kind.ts";
import { effectOf } from "../job/registry.ts";
import { sweep } from "../job/scratch.ts";
import { effectKey, recordKey, storeRef as ref } from "../keys.ts";
import type { PressContext } from "../messages/context.ts";
import { buildArgv, judge, type OpId, type Outcome } from "../ops/table.ts";
import { madeUp, recordings } from "../recordings/read.ts";
import { dashed } from "../rules/record.ts";
import { sheetOf } from "../store/papers.ts";
import { EFFECT_KINDS } from "../vocabulary.ts";
import { Rig } from "./rig.ts";

afterAll(sweep);

const SHA_A = "a".repeat(64), SHA_B = "b".repeat(64), SHA_1 = "1".repeat(64), SHA_2 = "2".repeat(64);
const T = "2027-01-11T12:00:00Z";
const at = (min: number): string => new Date(Date.parse(T) + min * 60_000).toISOString();
const J0: JournalLine[] = [{ at: "2027-01-01T00:00:00Z", is: "new" }, { at: "2027-01-01T00:00:01Z", is: "restored", since: "", restore: "" }];
const lms = PUPILS.vega.lms, k = `${lms}|${TODAY}`;

const sending = (over: Partial<Sending<never>>): Sending<never> => ({
  subject: PUPILS.vega.key, thing: "", day: TODAY, recipient: "", content: {} as never, base: "",
  lms, dir: "/d", plan: "/p", approve: SHA_A, settings: {}, graded: () => true, ...over,
});
const good = (data: unknown): Outcome => ({ is: "ok", data });
const refused: Outcome = { is: "refused", code: "reconcile_blocks_retry" };
const live = (values: Record<string, string>) => ({ records: [{ lessonDate: TODAY, recordStatus: "observed", fields: Object.entries(values).map(([field, value]) => ({ field, value })) }] });
const sends = (...attempts: Record<string, unknown>[]): Outcome[] => [good({ status: "reconciled", uncertainCount: attempts.length, attempts })];
const attempt = (over: Record<string, unknown>) => ({ attemptId: "attempt-invented-01", kind: "exam_save", state: "uncertain", day: TODAY, planSha256: SHA_A, abandonSha256: SHA_1, ...over });
const tellOf = (job: "daily_record" | "study_report" | "alimtalk" | "clinic" | "exam_paper" | "cism") => {
  const x = effectOf(job, job);
  return (seen: Outcome[], happened: boolean, over: Partial<Sending<never>> = {}) => x.tell!(seen, happened, sending(over));
};
const argv = (op: OpId, input: unknown): unknown => { const b = buildArgv(op, input, new Set(EFFECT_KINDS)); return b.ok ? b.argv : b.code; };

test("R53 a journal that is missing or torn leaves a stray for each kind but the print, whose list holds all", () => {
  const of = (journal: JournalLine[] | null) => strays(T, journal, () => null, { batches: [] }, { attempts: [] }).map((s) => s.kind).sort();
  const unlisted = EFFECT_KINDS.filter((x) => x !== "print").sort();
  expect(unlisted).toEqual(expect.arrayContaining(["exam_assign", "exam_paper"]));
  expect([of(J0), of(null), of([...J0, { at: T, is: "new" }])]).toEqual([[], unlisted, unlisted]);
});

test("R15 a journal that is missing or torn after the press counts the call as begun", () => {
  const begun = (journal: JournalLine[] | null) => (restoreEvent("e-1", journal, T) as { begun: boolean }).begun;
  const back: CallLine = { at: T, is: "ended", effect: "e-1", kind: "print", subject: "p", day: TODAY, thing: "t", approve: SHA_A, dir: "/d", state: "queued" };
  expect([begun(null), begun([...J0, { at: at(1), is: "new" }]), begun([...J0, { at: "", is: "new" }]), begun([...J0, back, { at: at(1), is: "new" }])]).toEqual([true, true, true, true]);
  // Whole, or torn only before the press, or before the line that says the call never began.
  expect([begun(J0), begun([...J0, { at: at(-5), is: "new" }]), begun([...J0, { at: at(1), is: "new" }, back])]).toEqual([false, false, false]);
});

test("R38 the ledger of the record is not told while nobody can read it, or it holds a field open without a digest", () => {
  const tell = tellOf("daily_record"), fields = (...f: object[]): Outcome[] => [good({ status: "reconciled", fields: f })];
  const open = { field: "progress", outcome: "unsettled", resolutionSha256: SHA_1 };
  expect([tell([refused], false), tell([good(live({}))], false, { plan: "" }), tell(fields(open, { field: "homework", outcome: "unsettled" }), false)]).toEqual([null, null, null]);
  expect(tell(fields({ field: "progress", outcome: "persisted" }, { field: "homework", outcome: "conflict" }), false)).toEqual([]);
  expect(tell(fields(open), true)).toEqual([{ op: "dailyrecord.resolve", input: { plan: "/p/plan.json", field: "progress", saved: true, approve: SHA_1 } }]);
});

test("R38 a report is told only when nothing of it can be left open", () => {
  const tell = tellOf("study_report"), noDigest = attempt({ planSha256: SHA_B, abandonSha256: undefined });
  expect([tell([refused], false), tell([refused], true), tell(sends(noDigest), false), tell(sends(noDigest), false, { approve: "" }), tell(sends(attempt({})), true)]).toEqual([null, null, null, null, null]);
  expect([tell(sends(), false), tell(sends(), true)]).toEqual([[], []]);
});

test("R38 a message of two pupils is never closed on his word about one of them", () => {
  const tell = tellOf("alimtalk");
  expect(tell(sends(attempt({ kind: "alimtalk", studentKeys: [lms, PUPILS.rigel.lms] })), false)).toBeNull();
  expect(tell(sends(attempt({ kind: "alimtalk", studentKeys: [lms] })), true)).toBeNull();
  expect(tell(sends(attempt({ kind: "alimtalk", studentKeys: [PUPILS.rigel.lms] })), true)).toEqual([]);
});

test("R38 the ledger of clinics has heard only when its own reading says that nothing is open", () => {
  const tell = tellOf("clinic");
  expect([tell([refused], false), tell([], false, { plan: "" })]).toEqual([null, null]);
  expect(tell([good({ status: "reconciled", outcome: "clear" })], false)).toEqual([]);
});

test("R38 an exam whose plan is gone is looked for with --plan-lost, and only the attempt of our own plan is closed", () => {
  const x = effectOf("exam_paper", "exam_paper"), tell = tellOf("exam_paper"), gone = { plan: "" };
  expect(x.look(sending(gone))).toEqual([{ op: "exam.reconcile", input: { lost: true } }]);
  expect(argv("exam.reconcile", { lost: true })).toEqual(["exam", "reconcile", "--plan-lost"]);
  const other = attempt({ attemptId: "attempt-invented-02", planSha256: SHA_B, abandonSha256: SHA_2 });
  expect(tell(sends(attempt({}), other), false, gone)).toEqual([{ op: "exam.abandon", input: { lost: true, attempt: "attempt-invented-01", approve: SHA_1 } }]);
  expect([tell(sends(other), false, gone), tell(sends(attempt({})), false, { ...gone, approve: "" })]).toEqual([null, null]);
  expect(tell(sends(attempt({ kind: "exam_assign", planSha256: SHA_B })), false, gone)).toEqual([]);
  // Another paper of the same way is never taken for this one by its content.
  expect(x.looked(sends(attempt({ state: "confirmed", serverKey: "881234", planSha256: SHA_B })), sending({ ...gone, content: { as: "paper" } as never })).is).toBe("cannot_tell");
});

test("R38 the false edu-ops answers --plan-lost with a digest for each open attempt, and takes the word", () => {
  const w = emptyWorld();
  w.attempts.push({ command: "exam save", plan: SHA_A, subject: "", day: TODAY, took: "none", settled: false, fields: [], looks: 0, told: {} });
  const run = (op: OpId, input: unknown) => judge(op, { ...answer(argv(op, input) as string[], w, modes("ok")), stderr: "" });
  const words = tellOf("exam_paper")([run("exam.reconcile", { lost: true })], false, { plan: "" })!;
  expect(words.map((c) => c.op)).toEqual(["exam.abandon"]);
  expect(run(words[0]!.op, words[0]!.input).is).toBe("ok");
  expect(tellOf("exam_paper")([run("exam.reconcile", { lost: true })], false, { plan: "" })).toEqual([]);
});

test("R38 the false edu-ops closes the attempt that --abandon names, and refuses another name or digest", () => {
  const w = emptyWorld(), open = (plan: string) => ({ command: "exam save", plan, subject: "", day: TODAY, took: "none" as const, settled: false, fields: [], looks: 0, told: {} });
  w.attempts.push(open(SHA_A), open(SHA_B));
  const run = (op: OpId, input: unknown) => judge(op, { ...answer(argv(op, input) as string[], w, modes("ok")), stderr: "" });
  const listed = run("exam.reconcile", { lost: true }) as { data: { attempts: { attemptId: string; abandonSha256: string }[] } };
  const [first, second] = listed.data.attempts as [{ attemptId: string; abandonSha256: string }, { attemptId: string; abandonSha256: string }];
  expect(first.attemptId).not.toBe(second.attemptId);
  const no = { is: "refused" as const, code: "attempt_abandon_target_invalid" };
  expect(run("exam.abandon", { lost: true, attempt: "attempt-invented-99", approve: first.abandonSha256 })).toMatchObject(no);
  expect(run("exam.abandon", { lost: true, attempt: first.attemptId, approve: second.abandonSha256 })).toMatchObject(no);
  expect(w.attempts.map((a) => a.told[""])).toEqual([undefined, undefined]);
  expect(run("exam.abandon", { lost: true, attempt: first.attemptId, approve: first.abandonSha256 }).is).toBe("ok");
  expect(w.attempts.map((a) => a.told[""])).toEqual([false, undefined]);
});

test("R38 a week whose plan is gone is told by its day", async () => {
  const r = new Rig();
  const texts = ["i_1", "s_1"].map((field) => ({ field, before: "", proposal: "", text: `Text of ${field}`, evidence: [recordKey(PUPILS.vega.key, TODAY)] }));
  r.send({ do: "write_cism", tap: "tap-r2-week", device: "pc", week: TODAY, fields: texts } as PlannedPress);
  expect(await r.press("cism", "tap-r2-cism", { teacher: TEACHER, week: TODAY }, { texts: {} })).toMatchObject({ is: "kept" });
  r.mode = "cism save=die_before";
  expect((await r.round("tap-r2-cism")).state).toBe("uncertain");
  r.mode = "ok";
  r.losePlan("tap-r2-cism");
  expect(await r.tellLedger("tap-r2-cism", false)).toBe(true);
  expect(Object.values(r.world.attempts[0]!.told)).toEqual([false]);
});

test("R35 a record is planned only when the plan brings every field he approved, the emptied ones too", () => {
  const x = effectOf("daily_record", "daily_record"), row = { progress: "- old p", homework: "- old hw", attendance: "Y" };
  const plan = (...changed: [string, string][]) => ({ refusals: [], validators: { errors: 0 }, planSha256: SHA_A, diff: changed.map(([field, after]) => ({ field, changed: true, after })) });
  const found = (content: object, ...changed: [string, string][]) => x.found([live(row), plan(...changed)], { content, day: TODAY } as never);
  const content = { progress: "- new p", homework: "", lessonMemo: "", attendance: "Y" };
  expect(found(content, ["progress", "- new p"])).toMatchObject({ is: "stop", code: "plan_differs", there: expect.stringContaining("old hw") as unknown });
  const cleared = { ...content, homework: "- old hw", attendance: "" };
  expect(found(cleared, ["progress", "- new p"])).toMatchObject({ is: "stop", code: "plan_differs" });
  expect(found(cleared, ["progress", "- new p"], ["attendance", ""]).is).toBe("ready");
  expect(x.files!(sending({ content: cleared as never }))["notes.txt"]!).toContain("\nattendance = \n");
});

test("R35 an emptied homework over a row that holds one is not saved and not called saved", async () => {
  const r = new Rig();
  r.world.rows[k] = { progress: "- old p", homework: "- old hw", attendance: "Y" };
  r.send({ do: "write_record", tap: "tap-r2-text", device: "pc", student: PUPILS.vega.key, day: TODAY, text: { progress: "New words", homework: "", lesson_memo: "", attendance: "Y" }, own_fields: ["progress", "homework"] } as PlannedPress);
  expect(await r.press("daily_record", "tap-r2-save", { student: PUPILS.vega.key, lms, day: TODAY, first_day: false }, {})).toMatchObject({ is: "kept" });
  expect(await r.round("tap-r2-save")).toMatchObject({ state: "refused", reason: "plan_differs" });
  expect(r.ran).not.toContain("dailyrecord apply");
  expect(r.store.get("effect", effectKey("tap-r2-save"))!.props["there"]).toContain("old hw");
});

test("R60 the print or upload that held the paper says its sheet before the row of the board", () => {
  const paper = (first_no: number) => ({ kind: "similar_items", state: "printed", student: ref("student", PUPILS.vega.key), first_no });
  const has: Record<string, Record<string, unknown>> = { "paper:a": paper(1), "paper:b": paper(6), "paper:c": paper(11), "print:e1": { papers: [ref("paper", "a"), ref("paper", "b")] }, "effect:e2": { papers: ["a", "b", "c"].map((x) => ref("paper", x)) } };
  const c = { now: T, find: (t: string, key: string) => (has[`${t}:${key}`] ? { key, revision: "1", props: has[`${t}:${key}`]! } : null), ask: (fn: string) => (fn === "sql_board" ? [{ part: "paper", key: "a", text: "e1" }] : [{ key: "e2" }]) } as unknown as PressContext;
  expect(sheetOf(c, { key: "a", revision: "1", props: paper(1) })).toEqual(["a", "b", "c"]);
});

test("R35 a bullet goes before a digit too, a minus before a digit stays", () => {
  expect(dashed("• 2027-01-18까지\n•\n-3 을 더한다\n-풀이")).toBe("- 2027-01-18까지\n- -3 을 더한다\n- 풀이");
});

test("R21 a recording means what a reader may conclude: an unsettled field or a clinic that is not the asked one is cannot_tell", () => {
  const all = [...recordings(), ...madeUp()], data = (r: (typeof all)[number]) => r.answer?.["data"] as { status?: string; sameChange?: boolean; fields?: { outcome: string }[] } | undefined;
  const unknown = all.filter((r) => (r.op === "dailyrecord.reconcile" && data(r)?.fields?.some((f) => f.outcome === "unsettled")) || (r.op === "clinic.plan" && data(r)?.status === "already_persisted" && data(r)?.sameChange !== true));
  expect(unknown.length).toBeGreaterThan(3);
  expect(unknown.filter((r) => r.meaning !== "cannot_tell").map((r) => r.about)).toEqual([]);
});

test("R21 the made-up answers of the item bank have the form of the source: difficulty as text, readAt with the days read", () => {
  const found = madeUp().filter((r) => r.op.startsWith("item_bank.")).map((r) => r.answer!["data"] as { items: { difficulty: unknown }[]; pupil?: { daysRead: { readAt?: string }[] } });
  expect([...new Set(found.flatMap((d) => d.items.map((i) => typeof i.difficulty)))]).toEqual(["string"]);
  expect(found.flatMap((d) => d.pupil?.daysRead ?? []).filter((d) => !d.readAt)).toEqual([]);
});
