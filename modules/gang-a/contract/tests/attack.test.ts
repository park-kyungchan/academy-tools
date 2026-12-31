/**
 * The ten runs of the attack of 2026-12-24 (section 1), each as a test of the whole way: draft, press, runner, false edu-ops. They all
 * broke the first contract. N1 is run 1, and so on.
 */
import { afterAll, expect, test } from "bun:test";
import { answerKey, storeRef, decisionKey, effectKey, paperKey, recordKey, sectionStateKey } from "../keys.ts";
import { EXAM, NEXT_LESSON, PUPILS, SITTINGS, TODAY, itemKey } from "../invented/class.ts";
import { reportForm } from "../invented/report.ts";
import { inventedPdf } from "../job/conform.ts";
import { bytesOf } from "../job/drawn.ts";
import { BOUNDS } from "../messages/api.ts";
import { effectOf } from "../job/registry.ts";
import type { PlannedPress } from "../invented/day.ts";
import type { Press } from "../messages/press.ts";
import { restOf } from "../job/kinds/print.ts";
import { buildArgv } from "../ops/table.ts";
import { EFFECT_KINDS } from "../vocabulary.ts";
import { Crash, Rig } from "./rig.ts";
import { sweep } from "../job/scratch.ts";

afterAll(sweep);

type Who = keyof typeof PUPILS;
const of = (p: Who, day = TODAY) => ({ student: PUPILS[p].key, lms: PUPILS[p].lms, day });
const said = { proposal_by: "nobody" as const, seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "first tries right later", check_on: "2027-02-22" };
const writes = (r: Rig, p: Who, tap: string, progress: string) => r.send({ do: "write_record", tap, device: "pc", student: PUPILS[p].key, day: TODAY, text: { progress, homework: "- until 2027-01-18: step 2", lesson_memo: "", attendance: "Y" }, own_fields: ["progress", "homework", "attendance"] } as PlannedPress);
const saves = (r: Rig, p: Who, tap: string, edits = {}) => r.press("daily_record", tap, { ...of(p), first_day: false }, edits);
const row = { progress: "- Prime factors, step 2", homework: "- step 2", attendance: "Y" };

test("N1 a record of which a part was saved is never confirmed, and neither is such a week", async () => {
  const r = new Rig();
  writes(r, "vega", "tap-run1-text", "Prime factors, step 2");
  expect(await saves(r, "vega", "tap-run1")).toMatchObject({ is: "kept" });
  r.mode = "dailyrecord apply=half";
  expect((await r.round("tap-run1")).state).toBe("uncertain");
  r.mode = "ok";
  expect(await r.look("tap-run1")).toMatchObject({ state: "uncertain", askHim: true });
  // He says that it is not there: the ledger hears it for the open fields only, and closes them as `settled_before`, which is no `saved`.
  expect(r.send({ do: "his_word", tap: "tap-run1-word", device: "pc", effect: effectKey("tap-run1"), happened: false } as PlannedPress)).toMatchObject({ is: "kept" });
  expect(await r.tellLedger("tap-run1", false)).toBe(true);
  const told = effectOf("daily_record", "daily_record").looked([{ is: "ok", data: { fields: [{ field: "progress", outcome: "settled_before", reason: "persisted" }, { field: "homework", outcome: "settled_before", reason: "not_persisted" }] } }], { content: {}, day: TODAY } as never);
  expect(told).toEqual({ is: "cannot_tell", why: "partly_done" });

  const texts = ["i_1", "s_1"].map((field) => ({ field, before: "", proposal: "", text: `Text of ${field}`, evidence: [recordKey(PUPILS.vega.key, TODAY)] }));
  r.send({ do: "write_cism", tap: "tap-run1-week", device: "pc", week: TODAY, fields: texts } as PlannedPress);
  expect(await r.press("cism", "tap-run1-cism", { teacher: "t-1", week: TODAY }, { texts: {} })).toMatchObject({ is: "kept" });
  r.mode = "cism save=unverified";
  expect((await r.round("tap-run1-cism")).state).toBe("uncertain");
  r.mode = "ok";
  // The ledger has nothing uncertain any more, and still the second text was never sent.
  expect(await r.look("tap-run1-cism")).toMatchObject({ state: "uncertain", askHim: true });
});

test("N2 a message that died before it went out is not confirmed by another message of the same pupil", async () => {
  const r = new Rig(), earlier = "2027-01-06";
  for (const day of [earlier, TODAY]) { r.world.rows[`${PUPILS.vega.lms}|${day}`] = row; r.world.reports[`${PUPILS.vega.lms}|${day}`] = reportForm(PUPILS.vega.lms, row, "A", {}, day); }
  expect(await r.press("alimtalk", "tap-run2-a", of("vega", earlier), {})).toMatchObject({ is: "kept" });
  expect(await r.press("alimtalk", "tap-run2-b", of("vega"), {})).toMatchObject({ is: "kept" });
  expect((await r.round("tap-run2-a")).state).toBe("confirmed");
  r.mode = "alimtalk send=die_before";
  expect((await r.round("tap-run2-b")).state).toBe("uncertain");
  r.mode = "ok";
  // Only the ledger of sends can say "not there" of a message (R14). In the first minute it does not know yet, and nobody is asked; then it
  // knows, and one look gives the button back.
  expect(await r.look("tap-run2-b")).toMatchObject({ state: "uncertain", askHim: false, notThereAt: null });
  r.now += 61_000;
  expect(await r.look("tap-run2-b")).toMatchObject({ state: "refused", reason: "not_there_in_ledger" });
  expect(r.ran.filter((c) => c === "alimtalk plan")).toHaveLength(4);
  expect(r.world.messages).toEqual([{ student: PUPILS.vega.lms, day: earlier }]);
});

test("N2 a message that the server took and nobody can see stays open until his word, and the ledger hears that word of this one alone (R14, R38)", async () => {
  const r = new Rig();
  for (const p of ["vega", "rigel"] as const) { r.world.rows[`${PUPILS[p].lms}|${TODAY}`] = row; r.world.reports[`${PUPILS[p].lms}|${TODAY}`] = reportForm(PUPILS[p].lms, row, "A"); await r.press("alimtalk", `tap-run2-${p}`, of(p), {}); }
  r.mode = "alimtalk send=die_before";
  for (const p of ["vega", "rigel"]) await r.round(`tap-run2-${p}`);
  r.mode = "ok";
  for (const a of r.world.attempts) a.acknowledged = true;
  await r.look("tap-run2-vega"); r.now += 61_000;
  for (let i = 0; i < 3; i++) { r.now += 61_000; expect(await r.look("tap-run2-vega")).toMatchObject({ state: "uncertain", askHim: true, askWhy: "not_known_there" }); }
  expect(r.send({ do: "his_word", tap: "tap-run2-word", device: "pc", effect: effectKey("tap-run2-vega"), happened: false } as PlannedPress)).toMatchObject({ is: "kept" });
  expect(r.effect("tap-run2-vega")).toMatchObject({ state: "refused", reason: "his_word" });
  expect(await r.tellLedger("tap-run2-vega", false)).toBe(true);
  expect(r.world.attempts.map((a) => [a.subject, a.told[""] ?? null])).toEqual([[PUPILS.vega.lms, false], [PUPILS.rigel.lms, null]]);
});

test("N2 while the list of messages is cut the ledger cannot hear his word, so it is not told and no other press goes out yet (R38)", async () => {
  const r = new Rig();
  r.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = row; r.world.reports[`${PUPILS.vega.lms}|${TODAY}`] = reportForm(PUPILS.vega.lms, row, "A");
  await r.press("alimtalk", "tap-run2-cut", of("vega"), {});
  r.mode = "alimtalk send=die_before"; await r.round("tap-run2-cut"); r.mode = "ok";
  r.world.attempts[0]!.listCut = true; r.now += 61_000;
  // A later look may decide, so he is asked only after ten minutes of it, and then to look himself.
  expect(await r.look("tap-run2-cut")).toMatchObject({ state: "uncertain", askHim: false });
  expect(await r.look("tap-run2-cut", { last: true })).toMatchObject({ state: "uncertain", askHim: true, askWhy: "look_failed" });
  expect(r.send({ do: "his_word", tap: "tap-run2-cut-no", device: "pc", effect: effectKey("tap-run2-cut"), happened: false } as PlannedPress)).toMatchObject({ is: "kept" });
  expect(await r.tellLedger("tap-run2-cut", false)).toBe(false);
  expect(r.world.attempts[0]!.told).toEqual({});
  // Read whole a moment later, the ledger settles it by itself: nothing is left to tell.
  r.world.attempts[0]!.listCut = false;
  expect([await r.tellLedger("tap-run2-cut", false), await r.tellLedger("tap-run2-cut", false)]).toEqual([false, true]);
});

test("N3 a message that went out is found by its report, also after midnight and when the list cannot name the pupil", async () => {
  const r = new Rig();
  r.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = row; r.world.reports[`${PUPILS.vega.lms}|${TODAY}`] = reportForm(PUPILS.vega.lms, row, "A");
  await r.press("alimtalk", "tap-run3", of("vega"), {});
  r.mode = "alimtalk send=die";
  expect((await r.round("tap-run3")).state).toBe("uncertain");
  r.mode = "ok"; r.now += 6 * 3_600_000;
  expect((await r.look("tap-run3")).state).toBe("confirmed");
  expect(r.ran).not.toContain("alimtalk list");
  expect(r.world.messages).toHaveLength(1);
});

test("N4 when the account is taken between plan and call, the press goes back to the queue: planned and compared anew, or taken back", async () => {
  const r = new Rig();
  writes(r, "vega", "tap-run4-text", "Prime factors");
  await saves(r, "vega", "tap-run4");
  r.mode = "dailyrecord apply=busy";
  expect(await r.round("tap-run4")).toMatchObject({ state: "queued", calls: 0, reason: "owner_account_busy" });
  // He writes on meanwhile: the old text does not go out in the second round.
  writes(r, "vega", "tap-run4-text-2", "Prime factors, step 2");
  r.mode = "ok"; r.now += 30_000;
  expect(await r.round("tap-run4")).toMatchObject({ state: "refused", reason: "plan_differs" });
  expect(r.world.done).toEqual([]);
  // The ten minutes do not end it: his yes has aged, so it stays in the queue and asks him.
  writes(r, "deneb", "tap-run4-old-text", "Review");
  await saves(r, "deneb", "tap-run4-old");
  expect(r.move("tap-run4-old", { name: "turn" })).toBeNull();
  r.now += 11 * 60_000;
  expect(r.move("tap-run4-old", { name: "begin", plan: { digest: "", base: "", revisions: {} }, dir: "/d" })).toBe("he_must_say_again");
  expect(r.effect("tap-run4-old").state).toBe("queued");
  // Somebody else filled the row since his press: it stops, and he gets to read what stands there.
  writes(r, "rigel", "tap-run4-other-text", "Prime factors");
  await saves(r, "rigel", "tap-run4-other");
  r.world.rows[`${PUPILS.rigel.lms}|${TODAY}`] = { progress: "Somebody else wrote this" };
  expect(await r.round("tap-run4-other")).toMatchObject({ state: "refused", reason: "plan_differs" });
  expect(r.effect("tap-run4-other").there).toContain("Somebody else wrote this");
  writes(r, "mira", "tap-run4-mira", "Common divisors");
  r.mode = "dailyrecord apply=busy";
  await r.press("daily_record", "tap-run4-b", { ...of("altair"), first_day: false }, {}).catch(() => null);
  writes(r, "altair", "tap-run4-altair", "Linear equations");
  await saves(r, "altair", "tap-run4-c");
  await r.round("tap-run4-c");
  expect(r.send({ do: "cancel", tap: "tap-run4-cancel", device: "pc", effect: effectKey("tap-run4-c") } as PlannedPress)).toMatchObject({ is: "kept" });
});

/** Ten pages on both sides: five sheets. */
function tenPages(r: Rig): { files: unknown[]; printers: unknown[] } {
  const dir = r.dir(), f = inventedPdf(dir, "clinic.pdf", 10);
  r.files.set(f.sha256, `${dir}/clinic.pdf`);
  return { files: [{ ...f, role: "student" }], printers: [{ name: "bench", state: "ready" }, { name: "window", state: "ready" }] };
}
const sheets = { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: "c-n" };

test("N5 after a restore no old yes prints anything: a print the journal proves unbegun is refused, else he counts, and a call the dump does not know stops its kind", async () => {
  // Still in the queue at the dump, and the journal was whole at the press: nothing went out, and nobody asks about sheets (R15).
  const q = new Rig();
  expect(await q.press("print", "tap-run5", sheets, { printer: "bench" }, tenPages(q))).toMatchObject({ is: "kept" });
  const queued = q.dump();
  expect((await q.round("tap-run5")).state).toBe("confirmed");
  q.back(queued); q.world.done = [];
  expect(q.step1()).toBe(true);
  // Begun by the journal: it may lie in the tray, so it is uncertain and goes by the printer.
  expect(q.effect("tap-run5")).toMatchObject({ state: "uncertain", reason: "restored", askHim: false });
  const n = new Rig();
  await n.press("print", "tap-run5", sheets, { printer: "bench" }, tenPages(n));
  expect(n.step1({ dump: n.time() })).toBe(true);
  expect(n.move("tap-run5", { name: "turn" })).toBe("held_after_restore");
  expect(await n.look("tap-run5")).toMatchObject({ state: "refused", reason: "restored", askHim: false });
  expect(n.ran).toEqual([]);

  // The journal was lost with the host: nothing says that five sheets lie in the tray, so he is asked, and never told that nothing came.
  const r = new Rig();
  await r.press("print", "tap-run5", sheets, { printer: "bench" }, tenPages(r));
  r.journal = null; r.now += 60_000;
  expect(r.step1()).toBe(true);
  expect(await r.look("tap-run5", { last: true })).toMatchObject({ state: "uncertain", held: false, askHim: true });
  expect(r.send({ do: "count_sheets", tap: "tap-run5-count", device: "pc", effect: effectKey("tap-run5"), sheets: 5, printer_stopped: true } as PlannedPress)).toMatchObject({ is: "kept" });
  expect(r.effect("tap-run5")).toMatchObject({ state: "confirmed", sheetsOut: 5 });
  expect(r.ran).not.toContain("print apply");

  // Restored to a time before the press: the journal and the queue of the printer still know it.
  const s = new Rig(), before = s.dump();
  await s.press("print", "tap-run5-b", sheets, { printer: "bench" }, tenPages(s));
  expect((await s.round("tap-run5-b")).state).toBe("confirmed");
  s.back(before); s.now += 60_000;
  expect(s.step1({ prints: { batches: [{ batch_sha: "c".repeat(64), state: "completed", created_at: s.time(), papers: [{ file: "a.pdf" }] }] } })).toBe(true);
  expect((s.store.fn("sql_strays") as { source: string }[]).map((x) => x.source).sort()).toEqual(["journal", "print_queue"]);
  // The press itself is missing too, and stands in the list of the restore: until he has looked, nothing is requested.
  const [restored] = s.store.fn("sql_restores") as { key: string; lost: number }[];
  expect(restored).toMatchObject({ lost: 1 });
  expect(await s.press("print", "tap-run5-early", sheets, { printer: "bench" }, tenPages(s))).toMatchObject({ is: "refused", code: "restore_unseen" });
  s.keep({ action_type: "see_restore", parameters: { this: storeRef("store_restore", restored!.key) } });
  expect(await s.press("print", "tap-run5-c", sheets, { printer: "bench" }, tenPages(s))).toMatchObject({ is: "kept" });
  expect(await s.round("tap-run5-c")).toMatchObject({ state: "refused", reason: "stray_unseen" });
  for (const [i, x] of (s.store.fn("sql_strays") as { key: string }[]).entries()) expect(s.send({ do: "see_stray", tap: `tap-see-${i}`, device: "pc", stray: x.key } as PlannedPress)).toMatchObject({ is: "kept" });
  await s.press("print", "tap-run5-d", sheets, { printer: "bench" }, tenPages(s));
  expect((await s.round("tap-run5-d")).state).toBe("confirmed");
  // Dealt with once: the next start asks nothing and holds nothing.
  expect(s.step1()).toBe(false);
});

test("N6 a text names the decisions behind it by itself, and a correction stops it, also after days of waiting", async () => {
  const r = new Rig(), section_state = sectionStateKey(PUPILS.spica.key, "ZZ01|11|1"), judge = (tap: string, verdict: string, more = {}) =>
    r.send({ do: "judge_section", tap, device: "pc", decided: { ...said, ...more }, section_state, verdict, on: TODAY, with_items: [] } as unknown as PlannedPress, [`section_state:${section_state}`]);
  expect(judge("tap-run6-done", "done")).toMatchObject({ is: "kept" });
  writes(r, "spica", "tap-run6-text", "Prime factors, step 1 done");
  const { press } = await r.draft("daily_record", { ...of("spica"), first_day: false }, {});
  expect((press as { decisions: string[] }).decisions).toEqual([decisionKey("tap-run6-done")]);
  expect(await saves(r, "spica", "tap-run6")).toMatchObject({ is: "kept" });
  expect((await r.round("tap-run6")).state).toBe("waiting");
  r.now += 7 * 24 * 3_600_000;
  expect(judge("tap-run6-open", "open", { supersedes: decisionKey("tap-run6-done"), correction: "changed_mind" })).toMatchObject({ is: "kept" });
  r.world.no_row = [];
  r.move("tap-run6", { name: "row_empty" });
  expect(await r.round("tap-run6")).toMatchObject({ state: "refused", reason: "plan_differs" });
  expect(r.world.done).toEqual([]);

  // A guess in a text: the button is off until he says that the text does not tell it.
  const g = new Rig(), mira = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1");
  g.send({ do: "judge_section", tap: "tap-run6-guess", device: "pc", decided: said, section_state: mira, verdict: "assumed", on: TODAY, with_items: [] } as unknown as PlannedPress, [`section_state:${mira}`]);
  writes(g, "mira", "tap-run6-mira", "Common divisors");
  expect(await saves(g, "mira", "tap-run6-off")).toMatchObject({ is: "refused", code: "text_not_proven" });
  expect(await saves(g, "mira", "tap-run6-on", { not_told: [decisionKey("tap-run6-guess")] })).toMatchObject({ is: "kept" });
});

test("N7 a printer without an address on this host is a refusal, never the default printer", async () => {
  const r = new Rig();
  await r.press("print", "tap-run7", sheets, { printer: "window" }, tenPages(r));
  delete r.settings["printer:window"];
  expect(await r.round("tap-run7")).toMatchObject({ state: "refused", reason: "printer_missing" });
  expect(r.ran).toEqual([]);
  for (const op of ["print.plan", "print.apply", "print.status"]) expect(buildArgv(op, { files: ["/a"], sides: "one-sided", color: "monochrome", copies: 1, out: "/o", plan: "/p", approve: "a".repeat(64) }, new Set(EFFECT_KINDS))).toEqual({ ok: false, code: "input_invalid", field: "printer" });
});

test("N8 after three of five sheets the rest is a new file with the missing pages, and the plan counts two", async () => {
  const r = new Rig(), whole = tenPages(r);
  await r.press("print", "tap-run8", sheets, { printer: "bench" }, whole);
  r.mode = "print apply=unverified";
  // The call ended without a word: the count is off until the printer was asked (R51).
  expect(await r.round("tap-run8")).toMatchObject({ state: "uncertain", askHim: false });
  const counts = (tap: string) => r.send({ do: "count_sheets", tap, device: "pc", effect: effectKey("tap-run8"), sheets: 3, printer_stopped: true } as PlannedPress);
  expect(counts("tap-run8-early")).toMatchObject({ is: "refused", code: "keep_reading" });
  r.mode = "ok"; r.now += 11 * 60_000;
  expect(await r.look("tap-run8", { last: true })).toMatchObject({ askHim: true });
  expect(counts("tap-run8-count")).toMatchObject({ is: "kept" });
  expect(r.effect("tap-run8")).toMatchObject({ state: "refused", sheetsOut: 3 });
  const input = { ...sheets, rest_of: effectKey("tap-run8") }, before = JSON.parse(String(r.store.get("effect", effectKey("tap-run8"))!.props["content"])) as Parameters<typeof restOf>[0];
  const rest = restOf(before, 3);
  expect(rest).toEqual([{ name: "clinic.pdf", from: 7, to: 10 }]);
  expect(await r.press("print", "tap-run8-all", input, { printer: "bench" }, whole)).toMatchObject({ is: "refused", code: "pages_differ" });
  const dir = r.dir(), cut = inventedPdf(dir, "clinic-rest.pdf", rest.reduce((n, x) => n + x.to - x.from + 1, 0));
  r.files.set(cut.sha256, `${dir}/clinic-rest.pdf`);
  expect(await r.press("print", "tap-run8-rest", input, { printer: "bench" }, { ...whole, files: [{ ...cut, role: "student" }] })).toMatchObject({ is: "kept" });
  expect(await r.round("tap-run8-rest")).toMatchObject({ state: "confirmed", sheetsOut: 2 });
  // Two copies of two files, seven sheets out of twelve: the rest of the second copy's first file, and its second.
  expect(restOf({ files: [{ name: "a.pdf", sha256: "", pages: 8 }, { name: "b.pdf", sha256: "", pages: 3 }], sides: "two-sided-long-edge", copies: 2 }, 7)).toEqual([{ name: "a.pdf", from: 3, to: 8 }, { name: "b.pdf", from: 1, to: 3 }]);
});

test("N9 the number of a paper is kept in the same step as `confirmed`; a crash before it leaves a look, not a second paper", async () => {
  const r = new Rig(), paper = paperKey("tap-run9-choose");
  r.send({ do: "choose_clinic", tap: "tap-run9-choose", device: "pc", decided: said, student: PUPILS.mira.key, kind: "similar_items", occasion: "weak_concept", title: "Clinic A", sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY } as unknown as PlannedPress);
  const make = { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } }, input = { ...of("mira"), paper };
  expect(await r.press("clinic", "tap-run9", input, make)).toMatchObject({ is: "kept" });
  r.dies = "confirm";
  expect(await r.round("tap-run9").catch((e: unknown) => e)).toBeInstanceOf(Crash);
  expect([r.effect("tap-run9").state, r.store.get("paper", paper)!.props["state"]]).toEqual(["sending", "chosen"]);
  // While it is open, the same paper takes no second press.
  expect(await r.press("clinic", "tap-run9-second", input, make)).toMatchObject({ is: "question", code: "slot_taken" });
  r.start(["tap-run9"]);
  expect(r.effect("tap-run9")).toMatchObject({ state: "uncertain", reason: "runner_crashed" });
  expect(await r.look("tap-run9")).toMatchObject({ state: "uncertain", askHim: true });
  const says = (tap: string, more: object) => r.send({ do: "his_word", tap, device: "pc", effect: effectKey("tap-run9"), happened: true, ...more } as PlannedPress);
  // Without the number that stands there it could never be printed (R35).
  expect(says("tap-run9-bare", {})).toMatchObject({ is: "refused", code: "number_missing" });
  expect(says("tap-run9-word", { number: "960000000001" })).toMatchObject({ is: "kept" });
  expect(r.store.get("paper", paper)!.props).toMatchObject({ state: "on_lms", lms_paper_no: "960000000001" });
  expect(await r.press("clinic", "tap-run9-third", input, make)).toMatchObject({ is: "refused", code: "clinic_made_already" });
  expect(r.world.done).toHaveLength(1);

  // On a good day the number stands on the paper as soon as the effect is confirmed.
  const g = new Rig();
  g.send({ do: "choose_clinic", tap: "tap-run9-choose", device: "pc", decided: said, student: PUPILS.mira.key, kind: "similar_items", occasion: "weak_concept", title: "Clinic A", sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY } as unknown as PlannedPress);
  await g.press("clinic", "tap-run9", input, make);
  expect((await g.round("tap-run9")).state).toBe("confirmed");
  expect(g.store.get("paper", paper)!.props).toMatchObject({ state: "on_lms", clinic_attempt: expect.stringMatching(/^attempt-/) as unknown });
});

test("N14 a clinic that may have been made on Monday is not made again on Tuesday: the way out is his word, never a new day (R11, R50)", async () => {
  const r = new Rig(), paper = paperKey("tap-run14-choose"), TUESDAY = "2027-01-12";
  r.send({ do: "choose_clinic", tap: "tap-run14-choose", device: "pc", decided: said, student: PUPILS.mira.key, kind: "similar_items", occasion: "weak_concept", title: "Clinic A", sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY } as unknown as PlannedPress);
  const make = { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } };
  expect(await r.press("clinic", "tap-run14", { ...of("mira"), paper }, make)).toMatchObject({ is: "kept" });
  // edu-ops made it, and only the answer was lost: the paper has no number, and nobody else knows.
  r.dies = "confirm";
  expect(await r.round("tap-run14").catch((e: unknown) => e)).toBeInstanceOf(Crash);
  r.start(["tap-run14"]);
  expect(await r.look("tap-run14")).toMatchObject({ state: "uncertain", askHim: true });
  r.now += 24 * 3_600_000; r.ran.length = 0;
  expect(await r.press("clinic", "tap-run14-next", { ...of("mira", TUESDAY), paper }, make)).toMatchObject({ is: "question", code: "slot_taken" });
  expect([r.ran, r.world.done.length]).toEqual([[], 1]);
  expect(r.send({ do: "his_word", tap: "tap-run14-word", device: "pc", effect: effectKey("tap-run14"), happened: false } as PlannedPress)).toMatchObject({ is: "kept" });
  expect(await r.press("clinic", "tap-run14-free", { ...of("mira", TUESDAY), paper }, make)).toMatchObject({ is: "kept" });
});

test("N15 a verdict on a section that takes open answers along does not write over one that was given on the phone meanwhile (R23)", () => {
  const r = new Rig(), section_state = sectionStateKey(PUPILS.mira.key, "ZZ01|11|2"), S = `section_state:${section_state}`, item = (n: number): string => `attempt_item:${answerKey(SITTINGS.mira_old, n)}`, rev = (id: string): string => r.store.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))!.revision;
  // The PC shows the section with the answers 4 and 9 open.
  const seen = Object.fromEntries([S, item(4), item(9)].map((id) => [id, rev(id)]));
  expect(r.send({ do: "judge_item", tap: "tap-run15-phone", device: "phone", decided: said, attempt_item: answerKey(SITTINGS.mira_old, 4), verdict: "done", solved_again: true } as unknown as PlannedPress, [item(4)])).toMatchObject({ is: "kept" });
  const press = (tap: string, saw: Record<string, string>) => r.send({ do: "judge_section", tap, device: "pc", decided: { ...said, reason_code: "checked_on_paper" }, section_state, verdict: "checked_on_paper", on: TODAY, with_items: [4, 9].map((n) => answerKey(SITTINGS.mira_old, n)) } as unknown as PlannedPress, [], undefined, saw);
  const asked = press("tap-run15-pc", { [S]: seen[S]! });
  expect(asked).toMatchObject({ is: "question", code: "judged_since" });
  // The question names the word that stands, with its device, for an answer that the press did not name as seen.
  expect((asked as { now: object[] }).now).toContainEqual({ object: `lesson_decision:${decisionKey("tap-run15-phone")}`, revision: expect.any(String) as unknown, label: "done", at: r.time(), device: "phone" });
  expect(press("tap-run15-pc-2", seen)).toMatchObject({ is: "question", code: "changed_since" });
  expect(r.store.get("attempt_item", answerKey(SITTINGS.mira_old, 4))!.props["state"]).toBe("done");
  // He has read it and means it all the same.
  expect(press("tap-run15-pc-3", { ...seen, [item(4)]: rev(item(4)) })).toMatchObject({ is: "kept" });
});

test("N16 a memo typed offline before there was a record does not write over the record that was made since (R23)", async () => {
  const r = new Rig(), record = `lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`;
  // 18:05, the phone is offline and no record is there; it keeps the press with what it saw: nothing.
  const memo = { do: "write_record", tap: "tap-run16-phone", device: "phone", student: PUPILS.vega.key, day: TODAY, text: { lesson_memo: "Typed on the way" } } as PlannedPress;
  writes(r, "vega", "tap-run16-pc", "Prime factors, step 2");
  expect(await saves(r, "vega", "tap-run16-save")).toMatchObject({ is: "kept" });
  for (const saw of [{ [record]: "" }, {}]) {
    const a = r.send({ ...memo, tap: `${memo.tap}-${Object.keys(saw).length}` } as PlannedPress, [], undefined, saw);
    expect(a).toMatchObject({ is: "question", code: "changed_since", choices: ["keep_theirs", "take_mine", "look"] });
    // Both texts can be read side by side: his own in the press, the other one here.
    expect((a as { now: object[] }).now).toMatchObject([{ object: record, label: "approved", fields: { progress: "Prime factors, step 2", lesson_memo: "" } }]);
  }
  expect(r.store.get("lesson_record", recordKey(PUPILS.vega.key, TODAY))!.props).toMatchObject({ state: "approved", progress: "Prime factors, step 2", lesson_memo: "" });
  expect((await r.round("tap-run16-save")).state).toBe("confirmed");
  // "Take mine" is a new press on what stands there now.
  expect(r.send({ ...memo, tap: "tap-run16-mine" } as PlannedPress, [record])).toMatchObject({ is: "kept" });
  expect(r.store.get("lesson_record", recordKey(PUPILS.vega.key, TODAY))!.props).toMatchObject({ state: "draft", progress: "Prime factors, step 2", lesson_memo: "Typed on the way" });
});

test("N10 he approves the whole report with its warnings, and the message shows the report that the parent opens", async () => {
  const r = new Rig(), k = `${PUPILS.vega.lms}|${TODAY}`, input = { ...of("vega"), sittings: [] };
  r.world.rows[k] = row;
  const a = await r.draft("study_report", input, { total: "A" }), b = await r.draft("study_report", input, { total: "A", words: { homework_rate: "most of it" } });
  expect(structuredClone(a.d.content)).toMatchObject({ form: { progress_class: row.progress, total_eval: "2" }, warnings: [expect.any(String)] });
  expect(a.again().digest).not.toBe(b.again().digest);
  // The same total and words, but another form or another warning at the moment of the call: it does not go out.
  const content = a.d.content as { form: Record<string, string>; warnings: string[] }, found = (x: object) => effectOf("study_report", "study_report").found([{ records: [] }, { planSha256: "a".repeat(64), ...content, ...x }], { content, day: TODAY } as never);
  expect([found({}).is, found({ form: { ...content.form, clg_name_out: "Another" } }), found({ warnings: [] })]).toEqual(["ready", { is: "stop", code: "report_changed" }, { is: "stop", code: "report_changed" }]);
  await r.press("study_report", "tap-run10", input, { total: "A" });
  expect((await r.round("tap-run10")).state).toBe("confirmed");

  const m = await r.draft("alimtalk", of("vega"), {});
  expect(m.d.content).toMatchObject({ shows: { progress_class: row.progress, total_eval: "A" } });
  await r.press("alimtalk", "tap-run10-msg", of("vega"), {});
  r.world.reports[k] = { ...r.world.reports[k]!, word_delivere: "Written by somebody else" };
  expect(await r.round("tap-run10-msg")).toMatchObject({ state: "refused", reason: "report_changed" });
  expect(r.world.messages).toEqual([]);
  expect(NEXT_LESSON > TODAY).toBe(true);
});

test("N11 a pupil taken in by name only: the record waits without a call, and goes out once he has a number and his row is there", async () => {
  const r = new Rig(), key = "p-invented-7", lms = "900000000007", student = storeRef("student", key);
  const register = (more: object) => r.keep({ action_type: "register_student", parameters: { student, slug: key, name: "Capella 카펠라", status: "active", ...more } });
  register({});
  r.send({ do: "write_record", tap: "tap-run11-text", device: "pc", student: key, day: TODAY, text: { progress: "First lesson", homework: "", lesson_memo: "", attendance: "Y" } } as PlannedPress);
  // No number yet, so the draft is made from the store alone: the LMS is asked nothing, neither for the draft nor for the save (R13).
  // The writing rules over our own text are the one call, and they ask no other side (R27).
  expect(await r.press("daily_record", "tap-run11", { student: key, lms: "", day: TODAY, first_day: true }, {})).toMatchObject({ is: "kept" });
  expect(r.ran).toEqual(["dailyrecord check"]);
  expect((await r.round("tap-run11")).state).toBe("waiting");
  expect(r.ran).toEqual(["dailyrecord check"]);
  register({ student_id: lms });
  expect(r.move("tap-run11", { name: "row_empty" })).toBeNull();
  expect((await r.round("tap-run11")).state).toBe("confirmed");
  expect(r.ran.filter((c) => c === "dailyrecord apply")).toHaveLength(1);
});

test("N12 after a restore a waiting record sends nothing: taken back or written anew after the dump, its empty row brings no save", async () => {
  for (const later of ["cancel", "replace"] as const) {
    const r = new Rig();
    writes(r, "spica", "tap-run12-text", "Prime factors, step 1");
    await saves(r, "spica", "tap-run12");
    expect((await r.round("tap-run12")).state).toBe("waiting");
    const dump = r.dump();
    r.now += 3_600_000;
    if (later === "cancel") expect(r.send({ do: "cancel", tap: "tap-run12-cancel", device: "pc", effect: effectKey("tap-run12") } as PlannedPress)).toMatchObject({ is: "kept" });
    else writes(r, "spica", "tap-run12-anew", "Prime factors, step 1 and 2");
    r.back(dump); r.now += 60_000; r.world.no_row = [];
    // Nobody announced it: the line of his later press is what shows it.
    expect(r.step1()).toBe(true);
    expect(r.move("tap-run12", { name: "row_empty" })).toBe("held_after_restore");
    expect(await r.look("tap-run12")).toMatchObject({ state: "refused", reason: "restored" });
    expect(r.move("tap-run12", { name: "row_empty" })).toBe("not_allowed_here");
    expect(r.world.done).toEqual([]);
  }
});

test("N17 the same dump brought back twice, and nobody says so: the record that he took back sends nothing, and what the store forgot is told again (R15, R52)", async () => {
  const r = new Rig(), restores = (): Record<string, unknown>[] => r.store.keys("store_restore").map((k) => r.store.get("store_restore", k)!.props);
  writes(r, "spica", "tap-run17-text", "Prime factors, step 1");
  await saves(r, "spica", "tap-run17");
  expect((await r.round("tap-run17")).state).toBe("waiting");
  const dump = r.dump();
  r.now += 3_600_000;
  expect(r.send({ do: "cancel", tap: "tap-run17-cancel", device: "pc", effect: effectKey("tap-run17") } as PlannedPress)).toMatchObject({ is: "kept" });
  r.journal!.push({ at: r.time(), is: "begun", effect: "e-lost-call", kind: "print", subject: PUPILS.mira.key, day: TODAY, thing: "c-lost", approve: "a".repeat(64), dir: "/d", state: "" });
  // Three times: the lost press shows the first; no press and no call comes after it, so only the store itself can show the others.
  for (let n = 1; n <= 3; n++) {
    r.back(dump); r.now += 60_000; r.world.no_row = [];
    expect([n, r.step1()]).toEqual([n, true]);
    expect([n, r.move("tap-run17", { name: "row_empty" })]).toEqual([n, "held_after_restore"]);
    expect(await r.look("tap-run17")).toMatchObject({ state: "refused", reason: "restored" });
    // Whether or not he had looked the last time, this store does not know it.
    expect([n, restores().map((x) => [x["lost"], x["seen"]]), r.store.keys("stray_effect")]).toEqual([n, [[1, false]], ["journal:e-lost-call"]]);
    expect([n, r.step1()]).toEqual([n, false]);
  }
  expect(r.world.done).toEqual([]);
});

test("N17 a restore that lost nothing is kept too, and with it the next one is seen", async () => {
  const r = new Rig();
  writes(r, "spica", "tap-run17b-text", "Prime factors, step 1");
  await saves(r, "spica", "tap-run17b");
  await r.round("tap-run17b");
  const dump = r.dump();
  r.back(dump);
  expect(r.step1({ dump: r.time() })).toBe(true);
  expect(r.store.keys("store_restore").map((k) => r.store.get("store_restore", k)!.props["lost"])).toEqual([0]);
  expect(await r.look("tap-run17b")).toMatchObject({ state: "refused", reason: "restored" });
  r.back(dump); r.now += 60_000; r.world.no_row = [];
  expect(r.step1()).toBe(true);
  expect(r.move("tap-run17b", { name: "row_empty" })).toBe("held_after_restore");
});

test("N18 a save that he takes back or that is refused leaves the record a draft, not approved with nothing on its way", async () => {
  const state = (r: Rig): unknown => r.store.get("lesson_record", recordKey(PUPILS.spica.key, TODAY))!.props["state"];
  for (const how of ["cancel", "refuse"] as const) {
    const r = new Rig(), tap = `tap-run18-${how}`;
    writes(r, "spica", `${tap}-text`, "Prime factors, step 1");
    await saves(r, "spica", tap);
    expect(state(r)).toBe("approved");
    if (how === "cancel") expect(r.send({ do: "cancel", tap: `${tap}-no`, device: "pc", effect: effectKey(tap) } as PlannedPress)).toMatchObject({ is: "kept" });
    else expect(r.move(tap, { name: "refuse", code: "plan_differs" })).toBeNull();
    expect([how, state(r)]).toEqual([how, "draft"]);
    // And the same text can be approved again.
    await saves(r, "spica", `${tap}-again`);
    expect([how, state(r)]).toEqual([how, "approved"]);
  }
});

test("N13 the bytes of a draft are counted from above: the request that the store takes is never larger than what he was shown", async () => {
  const r = new Rig(), section_state = sectionStateKey(PUPILS.spica.key, "ZZ01|11|1");
  expect(r.send({ do: "judge_section", tap: "tap-run13-done", device: "pc", decided: said, section_state, verdict: "done", on: TODAY, with_items: [] } as unknown as PlannedPress, [`section_state:${section_state}`])).toMatchObject({ is: "kept" });
  writes(r, "spica", "tap-run13-text", 'He said "가나다" '.repeat(12));
  const { d, sees } = await r.draft("daily_record", { ...of("spica"), first_day: false }, {});
  expect(d.decisions).toHaveLength(1);
  expect(await saves(r, "spica", "tap-run13")).toMatchObject({ is: "kept" });
  const taken = Buffer.byteLength(JSON.stringify(r.newest())), counted = bytesOf(d, sees).request;
  expect([taken + BOUNDS.seen <= counted, counted < taken + BOUNDS.seen + 4000]).toEqual([true, true]);
});

test("N19 nine memos typed offline go in over two calls without a question, no sent press is changed, and the PC's word is still asked about (R23)", () => {
  const r = new Rig(), key = recordKey(PUPILS.vega.key, TODAY), record = `lesson_record:${key}`;
  const memo = (n: number, device = "phone"): Press => ({ do: "write_record", tap: `tap-run19-${device}-${n}`, at: r.time(), device, student: PUPILS.vega.key, day: TODAY, text: { lesson_memo: `Line ${n}` }, saw: { [record]: "" } }) as Press;
  const nine = Array.from({ length: 9 }, (_, i) => memo(i + 1)), sent = JSON.stringify(nine);
  expect([...r.outbox(nine.slice(0, 8)), ...r.outbox(nine.slice(8))].map((a) => a.is)).toEqual(Array.from({ length: 9 }, () => "kept"));
  expect(JSON.stringify(nine)).toBe(sent);
  // Sent again, because the answer was lost: the same bytes, the same answer.
  expect(r.outbox([nine[8]!])).toMatchObject([{ is: "kept", again: true }]);
  expect(r.outbox([memo(10, "pc")])).toMatchObject([{ is: "question", code: "changed_since" }]);
  expect(r.store.get("lesson_record", key)!.props["lesson_memo"]).toBe("Line 9");
});

test("N19 he marks offline and then judges the section with those answers: he is not asked about his own marks (R23)", () => {
  const r = new Rig(), section_state = sectionStateKey(PUPILS.rigel.key, "ZZ01|12|1"), answer = (n: number): string => answerKey(SITTINGS.rigel, n), rev = (type: string, k: string): string => r.store.get(type, k)!.revision;
  const saw = Object.fromEntries([["sitting", SITTINGS.rigel], ["section_state", section_state], ["attempt_item", answer(3)], ["attempt_item", answer(7)]].map(([t, k]) => [`${t}:${k}`, rev(t!, k!)]));
  const mark = { do: "mark_answers", tap: "tap-run19-mark", sitting: SITTINGS.rigel, answers: [{ attempt_item: answer(7), result: "wrong" }], final_points: "8" }, judge = { do: "judge_section", tap: "tap-run19-judge", decided: { ...said, reason_code: "no_time" }, section_state, verdict: "waived", on: TODAY, with_items: [answer(3), answer(7)] };
  expect(r.outbox([mark, judge].map((p) => ({ ...p, at: r.time(), device: "phone", saw })) as unknown as Press[])).toMatchObject([{ is: "kept" }, { is: "kept" }]);
  expect(r.store.get("attempt_item", answer(7))!.props).toMatchObject({ result: "wrong", state: "waived" });
});

test("N19 the numbers of an exam and then their choice, all typed offline: each number makes the exam a draft, and that is his own doing (R23, R64)", () => {
  const r = new Rig(), rev = (type: string, k: string): string => r.store.get(type, k)!.revision, slot = (n: number): string => `${EXAM}|${n}`;
  const saw = { [`paper:${EXAM}`]: rev("paper", EXAM), ...Object.fromEntries([1, 2, 3].map((n) => [`exam_slot:${slot(n)}`, rev("exam_slot", slot(n))])) }, base = { at: r.time(), device: "phone", saw };
  const numbers = [1, 2, 3].map((n) => ({ ...base, do: "set_exam_slot", tap: `tap-run19-slot-${n}`, paper: EXAM, number: n, candidates: [itemKey(20 + n)], item: itemKey(20 + n), meant_to_catch: "The sign", expected_percent: 50 }));
  const choose = { ...base, do: "choose_exam_items", tap: "tap-run19-these", decided: said, paper: EXAM, items: [21, 22, 23].map(itemKey) };
  expect(r.outbox([...numbers, choose] as unknown as Press[]).map((a) => a.is)).toEqual(["kept", "kept", "kept", "kept"]);
  expect(r.store.get("paper", EXAM)!.props["state"]).toBe("chosen");
});

test("N20 a memo typed offline after [Save] is no question when the runner only settled the record, and is one when the text changed (R23)", async () => {
  for (const other of [false, true]) {
    const r = new Rig(), key = recordKey(PUPILS.vega.key, TODAY), record = `lesson_record:${key}`, tap = `tap-run20-${other}`;
    writes(r, "vega", `${tap}-text`, "Prime factors, step 2");
    expect(await saves(r, "vega", `${tap}-save`)).toMatchObject({ is: "kept" });
    const saw = { [record]: r.store.get("lesson_record", key)!.revision };
    expect((await r.round(`${tap}-save`)).state).toBe("confirmed");
    if (other) writes(r, "vega", `${tap}-pc`, "Prime factors, step 3");
    const a = r.send({ do: "write_record", tap: `${tap}-memo`, device: "phone", student: PUPILS.vega.key, day: TODAY, text: { lesson_memo: "On the way" } } as PlannedPress, [], undefined, saw);
    expect([other, a.is]).toEqual([other, other ? "question" : "kept"]);
    expect(r.store.get("lesson_record", key)!.props).toMatchObject(other ? { progress: "Prime factors, step 3" } : { state: "draft", version: 2, progress: "Prime factors, step 2", lesson_memo: "On the way" });
  }
});

test("N21 a kind that is open for one pupil, once: the refusal names the record that waits, and after that is taken back the next one goes (R17)", async () => {
  const r = new Rig(), spica = PUPILS.spica.key;
  r.now += 60_000;
  r.keep({ action_type: "name_first", parameters: { this: storeRef("effect_gate", "daily_record"), kind: "daily_record", subject: spica, teacher: storeRef("teacher", "t-1") } });
  writes(r, "spica", "tap-run21-text", "Prime factors, step 1");
  await saves(r, "spica", "tap-run21");
  expect((await r.round("tap-run21")).state).toBe("waiting");
  r.send({ do: "write_record", tap: "tap-run21-next", device: "pc", student: spica, day: NEXT_LESSON, text: { progress: "Prime factors, step 2", homework: "", lesson_memo: "", attendance: "Y" } } as PlannedPress);
  const next = (tap: string) => r.press("daily_record", tap, { ...of("spica", NEXT_LESSON), first_day: false }, {}), waits = { subject: spica, effect: effectKey("tap-run21"), day: TODAY, state: "waiting" };
  expect(await next("tap-run21-a")).toEqual({ is: "refused", tap: "tap-run21-a", code: "kind_first_only", first: waits });
  writes(r, "vega", "tap-run21-vega", "Prime factors");
  expect(await saves(r, "vega", "tap-run21-b")).toMatchObject({ code: "kind_first_only", first: waits });
  expect(r.send({ do: "cancel", tap: "tap-run21-cancel", device: "pc", effect: effectKey("tap-run21") } as PlannedPress)).toMatchObject({ is: "kept" });
  expect(await saves(r, "vega", "tap-run21-c")).toMatchObject({ code: "kind_first_only", first: { subject: spica, effect: "", day: "", state: "" } });
  expect(await next("tap-run21-d")).toMatchObject({ is: "kept" });
});
