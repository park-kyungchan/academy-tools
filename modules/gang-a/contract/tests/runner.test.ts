/** What a runner must not guess: crash, lost plan, busy, the ledger of edu-ops after his word, files, and a store older than the world. */
import { afterAll, expect, test } from "bun:test";
import { appendFileSync } from "node:fs";
import { approvalDigest } from "../effect/approval.ts";
import { askedLine, lostPresses, neverBegan, noteRestore, readJournal, readPresses, restoreEvent, restoreKey, sinceOf, strays, wasRestored, type CallLine, type JournalLine, type KeptLine, type PressLine, type StoreNow } from "../effect/restore.ts";
import { TRACES, traceFits } from "../effect/trace.ts";
import { EXAM, PUPILS, TEACHER, TODAY, itemKey } from "../invented/class.ts";
import type { PlannedPress } from "../invented/day.ts";
import { jobWith } from "../invented/play.ts";
import { fakeTools, inventedPdf, SETTINGS } from "../job/conform.ts";
import { emptyWorld } from "../fake/edu-ops.ts";
import { atPrinter } from "../job/kinds/print.ts";
import { ledgerSays, lookAgain, type Attempt, type Looking, type Told } from "../job/carry-out.ts";
import { effectOf, jobOf } from "../job/registry.ts";
import type { Draft, JobEffect, Seen, Sending } from "../job/kind.ts";
import { newEffect } from "../effect/states.ts";
import { eventOf } from "../job/carry-out.ts";
import { effectKey } from "../keys.ts";
import type { Press } from "../messages/press.ts";
import { realRecordings, recorded, recordings } from "../recordings/read.ts";
import { EFFECT_KINDS } from "../vocabulary.ts";
import { Crash, Rig } from "./rig.ts";
import { sweep } from "../job/scratch.ts";
import { WORDS } from "../words.ts";

afterAll(sweep);

const vega = { student: PUPILS.vega.key, lms: PUPILS.vega.lms, day: TODAY }, k = `${PUPILS.vega.lms}|${TODAY}`;
const row = { progress: "- Prime factors, step 2", homework: "- step 2", attendance: "Y" };
const writes = (r: Rig, tap: string, progress: string) => r.send({ do: "write_record", tap, device: "pc", student: PUPILS.vega.key, day: TODAY, text: { progress, homework: "", lesson_memo: "", attendance: "Y" } } as PlannedPress);
const word = (r: Rig, tap: string, of: string, happened: boolean) => r.send({ do: "his_word", tap, device: "pc", effect: effectKey(of), happened } as PlannedPress);
/** A record whose call was killed, and whose plan is gone after that. */
async function lost(mode: string): Promise<Rig> {
  const r = new Rig();
  writes(r, "tap-lost-text", "Prime factors");
  await r.press("daily_record", "tap-lost-1", { ...vega, first_day: false }, {});
  r.mode = `dailyrecord apply=${mode}`;
  expect((await r.round("tap-lost-1")).state).toBe("uncertain");
  r.mode = "ok";
  r.losePlan("tap-lost-1");
  return r;
}

test("U1 a plan that is gone is looked for in the row itself, and never called again", async () => {
  const there = await lost("die");
  expect((await there.look("tap-lost-1")).state).toBe("confirmed");
  const before = await lost("die_before");
  await before.look("tap-lost-1"); before.now += 61_000;
  expect(await before.look("tap-lost-1")).toMatchObject({ state: "refused", reason: "not_there_twice" });
  const other = await lost("die_before");
  other.world.rows[k] = { progress: "Somebody else wrote this" };
  expect(await other.look("tap-lost-1")).toMatchObject({ state: "uncertain", askHim: true });
  for (const r of [there, before, other]) expect(r.ran.filter((c) => c === "dailyrecord apply")).toHaveLength(1);
});

test("U2 the runner dies before the call: nothing went out, and the effect waits in the queue", async () => {
  const r = new Rig();
  writes(r, "tap-dies-text", "Prime factors");
  await r.press("daily_record", "tap-dies-1", { ...vega, first_day: false }, {});
  r.dies = "begin";
  expect(await r.round("tap-dies-1").catch((e: unknown) => e)).toBeInstanceOf(Crash);
  r.start(["tap-dies-1"]);
  expect([r.effect("tap-dies-1").state, r.world.attempts.length]).toEqual(["queued", 0]);
  // And between `begin` in the store and the call: uncertain, whatever a list shows.
  const s = new Rig(), form = (await (s.world.rows[k] = row, s.draft("study_report", { ...vega, sittings: [] }, { total: "A" }))).d.content;
  expect(form).toBeDefined();
  await s.press("study_report", "tap-dies-2", { ...vega, sittings: [] }, { total: "A" });
  s.mode = "studyreport save=die_before";
  await s.round("tap-dies-2");
  s.world.attempts = []; s.mode = "ok";
  s.now += 61_000;
  // The ledger lists no attempt of ours: that says nothing (R14), so he is asked and the button does not come back.
  expect(await s.look("tap-dies-2")).toMatchObject({ state: "uncertain", askHim: true });
});

test("U3 a look that finds the account held says nothing; after ten minutes he is asked", async () => {
  const r = await lost("die");
  r.mode = "dailyrecord get=busy";
  expect(await r.look("tap-lost-1")).toMatchObject({ state: "uncertain", askHim: false, notThereAt: null });
  expect(await r.look("tap-lost-1", { last: true })).toMatchObject({ state: "uncertain", askHim: true });
});

test("U4 after his word the ledger of edu-ops hears it, and only then the next save of the same thing goes out", async () => {
  const r = new Rig();
  r.world.rows[k] = row;
  await r.press("study_report", "tap-word-1", { ...vega, sittings: [] }, { total: "A" });
  r.mode = "studyreport save=die_before";
  await r.round("tap-word-1");
  r.mode = "ok";
  // `not_found_yet` is no answer; ten minutes without one, and he is asked.
  expect(await r.look("tap-word-1", { last: true })).toMatchObject({ askHim: true });
  expect(word(r, "tap-word-1-no", "tap-word-1", false)).toMatchObject({ is: "kept" });
  // The server took it and shows nothing: only then the ledger still holds the attempt open and must hear his word.
  r.world.attempts[0]!.acknowledged = true;
  expect(await r.tellLedger("tap-word-1", false)).toBe(true);
  expect(r.ran.filter((c) => c === "studyreport reconcile")).toHaveLength(3);
  // Told a second time: nothing is open any more, so nothing is said.
  expect(await r.tellLedger("tap-word-1", false)).toBe(true);
  expect(r.ran.filter((c) => c === "studyreport reconcile")).toHaveLength(4);
  await r.press("study_report", "tap-word-2", { ...vega, sittings: [] }, { total: "A" });
  expect((await r.round("tap-word-2")).state).toBe("confirmed");
});

test("U5 the runner dies after an exam was made: the look finds its number, and the paper has it in the same step", async () => {
  const r = new Rig(), j = jobOf("exam_paper")!, f = j.fixtures.ok, d = j.derive(f.input, f.facts, f.edits) as Draft<unknown>;
  // All three numbers of the exam (R64), the third with the purpose that it lacks.
  expect(r.send({ do: "set_exam_slot", tap: "tap-exam-slot", device: "pc", paper: EXAM, number: 3, candidates: [itemKey(23)], item: itemKey(23), meant_to_catch: "Takes one for a prime number", expected_percent: 50 } as unknown as PlannedPress)).toMatchObject({ is: "kept" });
  expect(r.send({ do: "choose_exam_items", tap: "tap-exam-try", device: "pc", decided: { proposal_by: "nobody", seen: [], options: ["3"], blind: false, on_paper_first: false, expected: "x", check_on: "2027-02-22" }, paper: EXAM, items: [21, 22, 23].map(itemKey) } as unknown as PlannedPress, [`paper:${EXAM}`])).toMatchObject({ is: "kept" });
  const press = { do: "request_effect", tap: "tap-exam-make", device: "pc", kind: "exam_paper", subject: d.subject, thing: d.thing, paper: d.thing, papers: [], day: d.day, recipient: d.recipient, content: d.content, base: "", sheets_total: 0 } as unknown as Extract<Press, { do: "request_effect" }>;
  expect(r.send(press as unknown as PlannedPress, [], () => ({ digest: approvalDigest(press), stops: [], decisions: [], sittings: [], job: "exam_paper", pages: 1 }))).toMatchObject({ is: "kept" });
  r.dies = "confirm";
  await r.round("tap-exam-make").catch(() => null);
  r.start(["tap-exam-make"]);
  expect((await r.look("tap-exam-make")).state).toBe("confirmed");
  expect(r.store.get("paper", EXAM)!.props).toMatchObject({ state: "on_lms", lms_paper_no: "950000000001" });
});

test("U6 the files he approved are the files that are printed: missing or changed ones stop it, equal names stay apart", async () => {
  const r = new Rig(), [a, b] = [r.dir(), r.dir()], one = inventedPdf(a, "clinic.pdf", 2), two = inventedPdf(b, "clinic.pdf", 4);
  r.files.set(one.sha256, `${a}/clinic.pdf`); r.files.set(two.sha256, `${b}/clinic.pdf`);
  const more = { files: [one, two].map((f) => ({ ...f, role: "student" })), printers: [{ name: "bench", state: "ready" }] }, input = { subject: "class:one", day: TODAY, thing: "both" };
  await r.press("print", "tap-files-1", input, { printer: "bench" }, more);
  expect(await r.round("tap-files-1")).toMatchObject({ state: "confirmed", sheetsOut: 3 });
  await r.press("print", "tap-files-2", { ...input, thing: "again" }, { printer: "bench" }, more);
  appendFileSync(`${b}/clinic.pdf`, "x");
  expect(await r.round("tap-files-2")).toMatchObject({ state: "refused", reason: "file_missing" });
});

const T = "2027-01-11T12:00:00Z", at = (min: number): string => new Date(Date.parse(T) + min * 60_000).toISOString();
const line = (over: Partial<CallLine>): CallLine => ({ at: T, is: "begun", effect: "e-1", kind: "print", subject: "p", day: TODAY, thing: "t", approve: "a".repeat(64), dir: "/d", state: "", ...over });
const press = (min: number, tap: string, more: Partial<KeptLine> = {}): KeptLine => ({ at: at(min), is: "kept", tap, do: "judge_section", object: "section_state:x", student: "p", effect: "", ...more });
const begins = (min: number): { at: string; is: "new" } => ({ at: at(min), is: "new" }), dealt = (min: number): JournalLine => ({ at: at(min), is: "restored", since: "", restore: "" });
/** Both files as an installation leaves them. */
const J0: JournalLine[] = [begins(-10), dealt(-9)], P0: PressLine[] = [begins(-10)];
const storeOf = (o: { state?: string; props?: object; taps?: string[]; empty?: boolean }): StoreNow => ({ find: () => (o.state === undefined ? null : { key: "e-1", revision: "1", props: { state: o.state, ...o.props } }), knows: (t) => (o.taps ?? []).includes(t), anyEffect: o.empty !== true });
test("U7 the journal shows that the store is older than the world, and says which calls may have gone out", () => {
  const was = (l: JournalLine[], state?: string, props = {}) => wasRestored(false, [...J0, ...l], P0, storeOf(state === undefined ? {} : { state, props }));
  expect([was([line({})]), was([line({})], "queued"), was([line({ is: "ended", state: "confirmed" })], "sending")]).toEqual([true, true, true]);
  expect([was([]), was([line({})], "sending"), was([line({ is: "ended", state: "confirmed" })], "confirmed"), was([line({ is: "ended", state: "queued" })], "queued"), was([line({ is: "ended", state: "uncertain" })], "refused")]).toEqual([false, false, false, false, false]);
  // The runner died after the store kept "never began" and before it wrote `ended`: the store holds the time of this very call, so it is no older one.
  expect([was([line({})], "queued", { sending_at: T }), was([line({ at: at(-3) }), line({ at: at(-3), is: "ended", state: "queued" }), line({})], "queued", { sending_at: at(-4) })]).toEqual([false, true]);
  const begun = (...j: JournalLine[]) => (restoreEvent("e-1", j, at(1)) as { begun: boolean }).begun;
  expect([begun(), begun(line({})), begun(line({}), line({ is: "ended", state: "confirmed" })), begun(line({}), line({ is: "ended", state: "queued" })), begun(line({}), dealt(1), { at: at(2), is: "asked", tap: "tap-x" })]).toEqual([false, true, true, false, true]);
});

test("U10 a press that the store does not know shows a restore that nobody announced; the newest known one is asked about again, older ones are not", () => {
  const was = (journal: JournalLine[] | null, presses: PressLine[] | null, taps: string[], empty = false) => wasRestored(false, journal, presses, storeOf({ taps, empty }));
  const three = [...P0, press(1, "tap-1"), press(2, "tap-2"), press(3, "tap-3")], asked: JournalLine = { at: at(4), is: "asked", tap: "tap-2" };
  // (a), (b): only a verdict corrected, or the text of a waiting record written anew, after the dump.
  expect([was(J0, three, ["tap-1", "tap-2", "tap-3"]), was(J0, three, ["tap-1", "tap-2"])]).toEqual([false, true]);
  // The dump is older than what was already asked about, and a press came after the restore: true all the same.
  expect([was([...J0, asked], three, ["tap-1", "tap-3"]), was([...J0, asked], three, ["tap-2", "tap-3"])]).toEqual([true, false]);
  // (c) Dealt with: only later lines count, whatever the older ones say.
  expect([was([...J0, dealt(4)], three, []), was([...J0, dealt(4)], [...three, press(5, "tap-5")], [])]).toEqual([false, true]);
  // (d) A file that is lost, or begun anew since: true once, and only for a store that has an effect.
  expect([was(J0, null, []), was(null, P0, []), was(J0, [begins(1)], []), was([begins(1)], P0, []), was(J0, null, [], true)]).toEqual([true, true, true, true, false]);
  expect(was([...J0, dealt(2)], [begins(1)], [])).toBe(false);
  expect(wasRestored(true, J0, P0, storeOf({}))).toBe(true);
  // (h) The store does not know that the last restore was dealt with: it is older than that. The line of the installation is not asked about.
  const again: JournalLine = { at: at(4), is: "restored", since: T, restore: `r-${at(4)}` }, holds = (...keys: string[]): StoreNow => ({ find: (_t, k) => (keys.includes(k) ? { key: k, revision: "1", props: {} } : null), knows: () => false, anyEffect: true });
  expect([wasRestored(false, [...J0, again], three, holds(again.restore)), wasRestored(false, [...J0, again], three, holds()), wasRestored(false, [...J0, again], P0, holds())]).toEqual([false, true, true]);
  // What was lost the first time is lost again, and told again.
  expect([lostPresses([...J0, again], three, holds(again.restore)).length, lostPresses([...J0, again], three, holds()).length]).toEqual([0, 3]);
  // A line of before this field reads as that of the installation.
  expect(readJournal(`${JSON.stringify({ at: T, is: "restored", since: "" })}\n`)).toEqual([{ at: T, is: "restored", since: "", restore: "" }]);
  expect([askedLine(T, J0, three), askedLine(T, [...J0, { at: T, is: "asked", tap: "tap-3" }], three), askedLine(T, J0, P0)]).toEqual([{ at: T, is: "asked", tap: "tap-3" }, null, null]);
});

test("U11 a file torn by a crash is read as far as it can be trusted, and a hole in it counts as a new beginning", () => {
  const text = (...l: object[]) => l.map((x) => `${JSON.stringify(x)}\n`).join("");
  expect([readJournal(null), readJournal("")]).toEqual([null, []]);
  expect(readJournal(text(...J0, line({})) + '{"at":"2027-01-11T12:0')).toEqual([...J0, line({})]);
  // The affair of the runner alone: neither read nor a hole.
  expect(readJournal(text(...J0, { at: T, is: "took_turn", effect: "e-1" }, line({})))).toEqual([...J0, line({})]);
  const torn = readJournal(`${text(...J0)}{"at":"2027-01-11T11:5\n${text(line({}))}`);
  expect(torn).toEqual([...J0, { at: T, is: "new" }, line({})]);
  expect([wasRestored(false, torn, P0, storeOf({ state: "sending" })), wasRestored(false, [...torn!, dealt(5)], P0, storeOf({ state: "sending" }))]).toEqual([true, false]);
  expect(readPresses(`${text(...P0)}garbage\n`)).toEqual([...P0, { at: "", is: "new" }]);
});

test("U12 only a journal that was whole at the press proves that nothing went out", () => {
  const pressed = at(1);
  expect(neverBegan("e-1", pressed, J0)).toBe(true);
  // (e) of R52: lost and begun anew after the press; lost altogether; or a `begun` of it, however old.
  expect([neverBegan("e-1", pressed, [begins(2)]), neverBegan("e-1", pressed, [...J0, begins(1)]), neverBegan("e-1", pressed, null), neverBegan("e-1", pressed, []), neverBegan("e-1", pressed, [...J0, line({}), dealt(3)])]).toEqual([false, false, false, false, false]);
  expect(neverBegan("e-1", pressed, [...J0, line({ effect: "e-2" })])).toBe(true);
});

test("U13 what the store lost: from when on, which presses, at most the newest sixty, and calls whatever their time", () => {
  const many = Array.from({ length: 70 }, (_, i) => press(i, `tap-${i}`)), presses = [...P0, ...many], knows = (t: string) => t === "tap-0";
  const store = { knows, find: () => null }, lost = lostPresses(J0, presses, store);
  expect([lost.length, lostPresses([...J0, { at: T, is: "asked", tap: "tap-69" }], presses, store).length, lostPresses([...J0, dealt(60)], presses, store).length]).toEqual([69, 69, 10]);
  // The earliest of the three, compared as times: half a second is no reason to miss a stray.
  expect([sinceOf(at(5), lost, ""), sinceOf(at(0), lost, ""), sinceOf(at(5), lost, at(-2)), sinceOf("", lost, at(-2)), sinceOf("", lost, ""), sinceOf("", [], ""), sinceOf("2027-01-11T12:00:00.700Z", [], "")]).toEqual(["2027-01-11T12:01:00Z", T, "2027-01-11T11:58:00Z", "2027-01-11T11:58:00Z", "2027-01-11T12:01:00Z", "", T]);
  const note = noteRestore(at(80), T, lost);
  expect(note).toMatchObject({ action_type: "note_restore", parameters: { this: { object_type: "store_restore", native_key: `r-${at(80)}` }, since: T, found_at: at(80), lost: 69 } });
  const shown = note.parameters["presses"] as KeptLine[];
  expect([shown.length, shown.at(-1) as object, shown[0]!.at]).toEqual([60, { at: at(69), do: "judge_section", object: "section_state:x", student: "p" }, at(10)]);
  expect(noteRestore(T, "", []).parameters).toMatchObject({ this: { native_key: restoreKey(T) }, lost: 0, presses: [] });
  // A call that the store lacks is a stray even when the clock of the store ran ahead of the journal.
  const none = { batches: [] }, sent = (openedAt: string, kind = "alimtalk") => ({ attempts: [{ attemptId: "a1", kind, state: "uncertain", planSha256: "b".repeat(64), day: TODAY, openedAt }] });
  expect(strays(at(9), [...J0, line({})], () => null, none, { attempts: [] }).map((s) => s.key)).toEqual(["journal:e-1"]);
  expect(strays(T, J0, () => null, none, sent("2027-01-11T12:00:00.500Z"))).toMatchObject([{ kind: "alimtalk", source: "attempts" }]);
  // Nobody can say what it was, or the list gives no answer: each kind it may be waits for his look.
  expect(strays(T, J0, () => null, none, sent(T, "something_new")).map((s) => s.kind).sort()).toEqual(["alimtalk", "exam_assign", "exam_paper", "study_report"]);
  expect(strays(T, J0, () => null, { error: "away" }, null).map((s) => s.kind).sort()).toEqual(["alimtalk", "exam_assign", "exam_paper", "print", "study_report"]);
});

test("U8 the queue of the printer and the ledger of the sends are read in the form that was recorded", () => {
  const prints = recorded(recordings(), "print.status", "ok", "whole print").answer!["data"], sends = ["exam.save", "exam.pool_save", "exam.assign"].map((op) => recorded(recordings(), "exam.reconcile", "cannot_tell", `${op}: without the plan`).answer!["data"]);
  const all = (since: string, journal: JournalLine[] = []) => [...strays(since, journal, () => null, prints, { attempts: [] }), ...sends.flatMap((s) => strays(since, journal, () => null, { batches: [] }, s))];
  expect(all("2031-03-01T00:00:00Z").map((s) => [s.source, s.kind])).toEqual([["print_queue", "print"], ["attempts", "exam_paper"], ["attempts", "exam_paper"], ["attempts", "exam_assign"]]);
  expect(all("2031-04-01T00:00:00Z")).toEqual([]);
  // What the runner itself has sent is known by the digest that it gave as approval.
  const batch = (prints as { batches: { batch_sha: string }[] }).batches[0]!.batch_sha;
  expect(strays("2031-03-01T00:00:00Z", [line({ approve: batch })], () => ({ key: "", revision: "", props: {} }), prints, { attempts: [] })).toEqual([]);
  expect(strays("2020-01-01T00:00:00Z", [], () => null, recorded(realRecordings(), "print.status", "ok").answer!["data"], { attempts: [] }).length).toBeGreaterThan(0);
});

test("U9 without what the call gave back nothing is confirmed, for no kind", () => {
  expect(Object.keys(TRACES).sort()).toEqual([...EFFECT_KINDS].sort());
  for (const kind of EFFECT_KINDS) { expect([traceFits(kind, {}), traceFits(kind, null), traceFits(kind, { report: "", paper: "", attempt: "", file: "" })]).toEqual([false, false, false]); expect(effectOf(jobWith(kind), kind).gave).toBeFunction(); }
  const r = new Rig();
  writes(r, "tap-trace-text", "x");
  expect(TEACHER).toBe("t-1");
});

/** What `print status --printer` answers of a batch of two files. */
const status = (o: { open?: { jobId?: number; name?: string | null }[] | null; jobs?: object[]; of?: string; unknown?: boolean }) => ({ is: "ok" as const, data: {
  batches: o.unknown ? [] : [{ state: "open", jobs: o.jobs ?? [{ state: "sent", ippJobId: 41 }, { state: "sent", ippJobId: 42 }] }], ...(o.unknown ? { batchUnknown: "No batch of this sha is in the queue." } : {}),
  ...(o.of ? { printerOfBatch: { is: o.of } } : {}), ...(o.open === null || o.unknown ? {} : { printerJobs: { notCompleted: o.open ?? [], completed: [] } }),
} });
test("U14 sheets are counted only when the printer has ended: an open job, no answer and another printer each keep the question away", () => {
  const ours = { recipient: "printer:bench", approve: "a".repeat(64) }, say = (a: object, rest: object = status({})) => atPrinter([a, rest] as never, ours);
  const ended: Seen = { is: "cannot_tell", why: "how_many_sheets" }, printing: Seen = { is: "again", code: "still_printing" }, away: Seen = { is: "again", code: "printer_not_reachable" };
  expect([say(status({})), say(status({ of: "same" })), say(status({ of: "not_known" })), say(status({ open: [{ jobId: 7, name: "someone else" }] }))]).toEqual([ended, ended, ended, ended]);
  expect([say(status({ open: [{ jobId: 42, name: null }] })), say(status({ open: [{ jobId: 9, name: "edu-ops-3" }] }))]).toEqual([printing, printing]);
  // A file sent without an answer has no number: it may be any job there. One that is still queued here was never sent.
  expect([say(status({ jobs: [{ state: "sending" }], open: [{ jobId: 7, name: "?" }] })), say(status({ jobs: [{ state: "queued" }, { state: "sent", ippJobId: 41 }], open: [{ jobId: 7, name: "?" }] }))]).toEqual([printing, ended]);
  // (c) Another printer has the address, or no list at all: never "ended".
  expect([say(status({ of: "another", open: [] })), say(status({ open: null })), say({ is: "refused", code: "printer_away" })]).toEqual([away, away, away]);
  // edu-ops does not know the batch: the same without it, and there every open job counts.
  const unknown = status({ unknown: true });
  expect([say(unknown, status({ open: [{ jobId: 7, name: "?" }] })), say(unknown, status({ open: [] })), say(unknown, status({ open: null }))]).toEqual([printing, ended, away]);
  expect(atPrinter([status({ open: [{ jobId: 7 }] })] as never, { recipient: "printer:bench", approve: "" })).toEqual(printing);
});

/** One look of this effect over answers that are given here. */
async function looks(kind: "print" | "alimtalk" | "daily_record", looked: JobEffect<never>["looked"], how: Partial<Looking> = {}): Promise<Told> {
  const told: Told[] = [], x: JobEffect<never> = { ...effectOf(kind, kind), look: () => [{ op: "dailyrecord.get", input: { student: PUPILS.vega.lms, day: TODAY } }], looked };
  const e: Sending<never> = { subject: "p", thing: "", day: TODAY, recipient: "", content: {} as never, base: "", lms: PUPILS.vega.lms, dir: "", plan: "", approve: "", settings: SETTINGS, graded: () => true };
  await lookAgain(x, e, fakeTools(emptyWorld(), "ok", told), { last: false, sinceCallMs: 61_000, neverBegan: false, ...how });
  expect(told).toHaveLength(1);
  return told[0]!;
}
test("U15 a print is looked at from a minute after the call, asked about after ten, and the question changes once the printer has ended", async () => {
  const open = () => ({ is: "again" as const, code: "still_printing" }), ended = () => ({ is: "cannot_tell" as const, why: "how_many_sheets" });
  expect(await looks("print", ended, { sinceCallMs: 59_000 })).toEqual({ name: "busy", code: "still_printing" });
  expect([await looks("print", open), await looks("print", ended)]).toEqual([{ name: "busy", code: "still_printing" }, { name: "cannot_tell", why: "how_many_sheets" }]);
  expect(await looks("print", open, { last: true })).toEqual({ name: "cannot_tell", why: "printer_may_still_print" });
  // Whatever a look claims to have found, no reading counts paper.
  expect(await looks("print", () => ({ is: "there", trace: { batch: "a".repeat(64) } }))).toEqual({ name: "cannot_tell", why: "how_many_sheets" });
  const e = { ...newEffect({ id: "e", kind: "print", job: "print", subject: "p", thing: "t", day: TODAY, recipient: "", digest: "", base: "", revisions: {}, sheetsTotal: 5 }, 0), state: "uncertain" as const, askHim: true };
  const next = (askWhy: string, why: string) => eventOf({ name: "cannot_tell", why }, { ...e, askWhy }, { digest: "", revisions: {} });
  expect([next("printer_may_still_print", "how_many_sheets"), next("how_many_sheets", "how_many_sheets"), next("how_many_sheets", "printer_may_still_print")]).toEqual([{ name: "cannot_tell", why: "how_many_sheets" }, null, null]);
});

test("U16 only the ledger of sends says that a send is not there, once; a record needs no ledger, and the journal decides what no look can", async () => {
  expect(await looks("alimtalk", () => ({ is: "not_there" }))).toEqual({ name: "cannot_tell", why: "not_known_there" });
  expect(await looks("alimtalk", () => ({ is: "not_there", ledger: true }))).toEqual({ name: "not_there", ledger: true });
  expect(await looks("daily_record", () => ({ is: "not_there" }))).toEqual({ name: "not_there", ledger: false });
  const cannot = () => ({ is: "cannot_tell" as const, why: "not_known_there" }), absent = { name: "not_there", ledger: false };
  for (const kind of ["alimtalk", "print", "daily_record"] as const) expect(await looks(kind, cannot, { neverBegan: true })).toEqual(absent as Told);
  // The printer need not even be asked, and what was found there is found.
  expect(await looks("print", () => { throw new Error("read"); }, { neverBegan: true })).toEqual(absent as Told);
  expect(await looks("alimtalk", () => ({ is: "there", trace: { report: "1", messages: [] } }), { neverBegan: true })).toMatchObject({ name: "confirm" });
  const held = { ...newEffect({ id: "e", kind: "alimtalk", job: "alimtalk", subject: "p", thing: "", day: TODAY, recipient: "", digest: "", base: "", revisions: {} }, 0), held: true };
  expect(eventOf(absent as Told, held, { digest: "", revisions: {} })).toEqual({ name: "checked_absent" });
});

test("U17 how the ledger of sends is read: our attempt by its plan, and never a word about what it does not list", () => {
  const ours = "a".repeat(64), other = "b".repeat(64), one = (state: string, more: Partial<Attempt> = {}): Attempt => ({ attemptId: "x", state, planSha256: ours, ...more });
  const say = (attempts: Attempt[], same = false, approve = ours) => ledgerSays(attempts, approve, (key) => ({ report: key }), same);
  const cannot: Seen = { is: "cannot_tell", why: "not_known_there" };
  expect(say([one("confirmed", { serverKey: "9" })])).toEqual({ is: "there", trace: { report: "9" } });
  // (b) Ours was never sent while another pupil's message of the day is confirmed: one look is enough.
  for (const state of ["not_found", "not_sent"]) expect(say([one("confirmed", { serverKey: "8", planSha256: other }), one(state)])).toEqual({ is: "not_there", ledger: true });
  // (a) Not found yet, and acknowledged but not shown.
  expect([say([one("uncertain", { reason: "not_found_yet" })]), say([one("uncertain", { reason: "acknowledged_but_not_shown" })])]).toEqual([{ is: "again", code: "not_found_yet" }, cannot]);
  // A list that was cut decides nothing and the ledger takes no word of his: look later. One that shows a message which may be ours is for him.
  expect([say([one("uncertain", { reason: "alimtalk_list_cut" })]), say([one("uncertain", { reason: "alimtalk_list_shows_a_notice" })])]).toEqual([{ is: "again", code: "alimtalk_list_cut" }, cannot]);
  // (c) Nothing listed, given up, confirmed without its number, or nobody knows our digest.
  for (const a of [[], [one("abandoned")], [one("confirmed")], [one("not_found", { planSha256: other })]]) expect(say(a)).toEqual(cannot);
  expect(say([one("not_found", { planSha256: "" })], false, "")).toEqual(cannot);
  // A paper of the same content under another plan is this paper, unless one of them is still open.
  const twin = one("confirmed", { serverKey: "8", planSha256: other });
  expect([say([twin]), say([twin], true), say([twin, one("uncertain", { planSha256: "c" })], true)]).toEqual([cannot, { is: "there", trace: { report: "8" } }, cannot]);
});

test("U18b a grade of the homework that the LMS would put elsewhere is refused by its own name, not as a broken writing rule", () => {
  const x = effectOf("daily_record", "daily_record"), live = { records: [{ lessonDate: TODAY, recordStatus: "observed", fields: Object.entries(row).map(([field, value]) => ({ field, value })) }] };
  const code = (...refusals: unknown[]) => x.found([live, { refusals, validators: { errors: refusals.length ? 0 : 1 }, diff: [], planSha256: "a".repeat(64) }], { content: row, day: TODAY } as never);
  const no = (reasonCode: string) => ({ field: "previousHomeworkAssessment", reasonCode, detail: "" });
  for (const c of ["dailyrecord_previous_record_absent", "previous_record_pairing_mismatch", "previous_lesson_unconfirmed", "field_not_observed"]) expect([code(no(c)), c in WORDS]).toEqual([{ is: "stop", code: c }, true]);
  // A reason that has no words of ours, or none at all, stays what it was.
  for (const r of [[no("existing_text_needs_replace")], ["?"], []]) expect(code(...r)).toEqual({ is: "stop", code: "dailyrecord_rules_failed" });
});

test("U18 a record that is there already is confirmed without a call, and never on a row that holds something else", () => {
  const x = effectOf("daily_record", "daily_record"), same = { refusals: [], validators: { errors: 0 }, diff: ["progress", "homework", "lessonMemo"].map((field) => ({ field, changed: false })), planSha256: "a".repeat(64) };
  const content = { progress: row.progress, homework: row.homework, lessonMemo: "", attendance: "Y" }, live = (values: object) => ({ records: [{ lessonDate: TODAY, recordStatus: "observed", fields: Object.entries(values).map(([field, value]) => ({ field, value })) }] });
  const found = (values: object, c: object = content) => x.found([live(values), same], { content: c, day: TODAY } as never);
  expect(found(row)).toEqual({ is: "there", trace: { fields: ["progress", "homework", "attendance"] } });
  // The LMS shows -1 for a code that nobody set; content omits it.
  expect(found({ ...row, dailyTestAssessment: "-1" }, content).is).toBe("there");
  for (const [values, c] of [[{ ...row, homework: "other" }, content], [{ ...row, lessonMemo: "a memo that he left empty" }, content], [row, { ...content, dailyTestAssessment: "9" }], [{}, { progress: "", homework: "", lessonMemo: "" }]] as const) expect(found(values, c)).toMatchObject({ is: "stop", code: "dailyrecord_no_change", there: expect.any(String) as unknown });
});
