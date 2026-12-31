import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../contract/canonical.ts";
import { scratch } from "../../contract/job/scratch.ts";
import { approvalDigest } from "../../contract/effect/approval.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { newEffect, type Effect } from "../../contract/effect/states.ts";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { complete } from "../../contract/invented/play.ts";
import { FIXTURE_NAMES } from "../../contract/job/kind.ts";
import { refusedOf } from "../../contract/job/parts.ts";
import { isUnbuilt } from "../../contract/job/unbuilt.ts";
import { JOBS } from "../../contract/job/registry.ts";
import { effectKey, recordKey, storeRef } from "../../contract/keys.ts";
import { jobAnswer, jobAsk, view as viewSchema, type JobAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { JOB_KINDS } from "../../contract/vocabulary.ts";
import { filledIn, fillOf } from "../../contract/tests/fill.ts";
import { lineOfEffect } from "../effects.ts";
import { Jobs, nobodyAnswers, type OpAnswers } from "../jobs.ts";
import { count } from "../read-work.ts";
import type { Store } from "../store.ts";
import { noWording } from "../wording.ts";
import type { WorkLine } from "../work-log.ts";
import { House, memory, note, stepOf, until, Page } from "./house.ts";

const here = join(import.meta.dir, "..");
/** What a page was told of the board itself. What stands beside it (proposals, results) is told whole whenever it is new, in its own time. */
const boardAndRows = (p: Page): string[] => p.got.map((e) => e.is).filter((is) => is !== "beside");

test("G19 a page that was away gets what it missed, or the whole board when that is gone", async () => {
  const h = await new House().open(), p = await h.page().come();
  await until("it has a board", () => p.rows.size > 0);
  await p.leave();
  const was = p.last;
  await h.press(complete(stepOf("tap-hw-vega"), (id) => h.revision(id)));
  await until("the board knows", () => h.service.events.seq > was);
  await p.come();
  await until("it has what it missed", () => p.got.some((e) => e.is === "rows"));
  expect(boardAndRows(p)).toEqual(["board", "rows"]);
  expect([...p.rows.entries()].filter(([k]) => k.startsWith("homework|")).map(([, r]) => r.state)).toEqual(["checked"]);
  await p.leave();
  // A number of long ago, one of the future, and one from before a restart.
  for (const last of [1, h.service.events.seq + 5000]) { p.got.length = 0; await p.come(last); await until("whole", () => p.got.length > 0); expect(p.got[0]!.is).toBe("board"); await p.leave(); }
  const before = h.service.events.seq;
  await h.again();
  expect(h.service.events.seq).toBeGreaterThan(before);
  p.got.length = 0;
  await p.come(before);
  await until("whole", () => p.got.length > 0);
  expect(boardAndRows(p)).toEqual(["board"]);
  await h.close();
});

test("G19 what somebody else writes right behind his press is shown, also when the beat counted that press before the service knew it was its own", async () => {
  const h = await new House().open(), p = await h.page().come(), { store } = h.behind, batch = store.batch.bind(store), lastSeq = store.lastSeq.bind(store);
  await until("it has a board", () => p.rows.size > 0);
  // The store has the press; the answer to it comes only after a beat has read the number of its last action.
  let beats = 0;
  store.lastSeq = async () => { const n = await lastSeq(); beats++; return n; };
  store.batch = async (b) => { const a = await batch(b), was = beats; await until("a beat", () => beats > was + 1); return a; };
  const state = `${PUPILS.vega.key}|ZZ02|10|1`;
  await h.press(note("behind it", "tap-just-before"));
  // As many actions as his press had, before the next beat.
  expect(h.behind.play.batch({ request_id: "runner-1", actions: [{ request_id: "1", action_type: "open_section", parameters: { this: storeRef("section_state", state), student: storeRef("student", PUPILS.vega.key), section: storeRef("book_unit", "ZZ02|10|1"), since_on: TODAY } }] }, timeAt(2))).toMatchObject({ ok: true });
  await until("the page shows it", () => p.rows.has(`section|${state}`));
  await h.close();
});

test("G19 a line with nothing to tell stays open: the server's own limit for silence is ten seconds", async () => {
  const h = await new House().open(), p = await h.page().come();
  // The limit begins with the first write after the opening, so one must come before the silence.
  await h.press(complete(stepOf("tap-hw-altair"), (id) => h.revision(id)));
  await h.press(complete(stepOf("tap-stuck-1"), (id) => h.revision(id)));
  await h.press(pressSchema.parse({ ...note("before a silence", "tap-before-silence"), student: PUPILS.vega.key }));
  await until("it was told something", () => p.got.some((e) => e.is === "rows"));
  p.got.length = 0;
  await Bun.sleep(12_500);
  expect(h.service.events.pages).toBe(1);
  await h.press(note("after a silence", "tap-after-silence"));
  await h.press(complete(stepOf("tap-hw-vega"), (id) => h.revision(id)));
  await until("it still hears", () => p.got.some((e) => e.is === "rows"));
  await h.close();
}, 20_000);

test("G19 a new version tells the pages of the old one to load anew, once", async () => {
  const h = new House(), dir = join(h.dir, "page");
  mkdirSync(dir);
  writeFileSync(join(dir, "index.html"), "one");
  h.settings.page = dir;
  await h.open();
  const p = await h.page().come();
  await until("it has a board", () => p.got.length > 0);
  await p.leave();
  await h.again();
  p.got.length = 0;
  await p.come();
  await until("it is told", () => p.got.length > 0);
  // The same files again are no new version.
  expect(boardAndRows(p)).toEqual(["board"]);
  await p.leave();
  writeFileSync(join(dir, "index.html"), "two");
  await h.again();
  await h.again();
  p.got.length = 0;
  await p.come();
  await until("it is told", () => p.got.length > 1);
  expect(boardAndRows(p)).toEqual(["reload", "board"]);
  await h.close();
});

test("G20 a beat that meets a press of ours on its way reads nothing again; the next one decides", async () => {
  const h = await new House().open(), p = await h.page().come(), { store } = h.behind, batch = store.batch.bind(store), lastSeq = store.lastSeq.bind(store), rosters = (): number => h.behind.calls.filter((c) => c === "sql_lesson_part").length;
  await until("it has a board", () => p.rows.size > 0);
  await Bun.sleep(150);
  let beats = 0;
  store.lastSeq = async () => { const n = await lastSeq(); beats++; return n; };
  store.batch = async (b) => { const a = await batch(b), was = beats; await until("a beat", () => beats > was); return a; };
  const quiet = rosters();
  await h.press(note("a beat comes in between", "tap-met-by-a-beat"));
  const then = beats;
  await until("three beats more", () => beats > then + 2);
  expect(rosters()).toBe(quiet);
  await h.close();
});

test("G20 what somebody else wrote is seen at the next beat; what we wrote ourselves is not read twice", async () => {
  const h = await new House().open(), p = await h.page().come(), rosters = (): number => h.behind.calls.filter((c) => c === "sql_lesson_part").length;
  await until("it has a board", () => p.rows.size > 0);
  await Bun.sleep(150);
  const quiet = rosters();
  for (const tap of ["tap-hw-vega", "tap-stuck-2"]) await h.press(complete(stepOf(tap), (id) => h.revision(id)));
  await Bun.sleep(200);
  expect(rosters()).toBe(quiet);
  h.behind.play.batch({ request_id: "terminal-1", actions: [{ request_id: "1", action_type: "open_reminder", parameters: { reminder: storeRef("reminder", "r-terminal"), student: storeRef("student", PUPILS.rigel.key), text: "Typed in the terminal", kind: "follow_up" } }] }, timeAt(3));
  await until("the page sees it", () => p.rows.has("reminder|r-terminal"));
  expect(rosters()).toBe(quiet + 1);
  await h.close();
});

test("G20 a page that came while the store was away has its board as soon as it is back", async () => {
  const h = new House();
  h.behind.mood("gone");
  await h.open();
  expect((await h.ask("/api/board")).status).toBe(503);
  const p = await h.page().come();
  await until("it hears why", () => p.store === "away");
  expect(p.rows.size).toBe(0);
  h.behind.mood("here");
  await until("it has the board", () => p.rows.size > 0 && p.store === "here");
  await h.close();
});

test("G20 a page that comes in the middle of many changes misses none", async () => {
  // Every answer of the store takes a moment of its own, so that pages open their line at every point of a reading.
  let n = 0;
  const h = await new House((x) => memory(x.clock, () => Bun.sleep((n = (n * 7 + 3) % 11)))).open(), taps = Array.from({ length: 40 }, (_, i) => note(`thought ${i}`, `tap-many-${i}`));
  const pages = [await h.page().come()];
  const writing = (async () => { for (const t of taps) await h.press(pressSchema.parse({ ...t, student: PUPILS.vega.key })); })();
  for (let i = 0; i < 24; i++) { pages.push(await h.page().come()); await Bun.sleep(i % 5); }
  await writing;
  for (const [i, p] of pages.entries()) await until(`page ${i} has every note`, () => taps.every((t) => p.rows.has(`note|n-${t.tap}`)));
  expect(new Set(pages.map((p) => p.shown)).size).toBe(1);
  await h.close();
}, 20_000);

test("G21 an open effect asks him what only he can say, and time alone brings the question", async () => {
  const at = Date.parse(timeAt(0)), queued = (kind: string): Effect => newEffect({ id: "e-1", kind, job: "", subject: "p", thing: "", day: TODAY, recipient: "r", digest: "", base: "", revisions: {}, sheetsTotal: 5 }, at);
  const line = (e: Effect, ms: number) => { const l = lineOfEffect(e, "{}", 0, at + ms); return [l.ask, l.cancel_s]; };
  expect(line(queued("daily_record"), 1000)).toEqual(["nothing", 0]);
  expect(line(queued("daily_record"), 11 * 60_000)).toEqual(["still_yes", 0]);
  expect(line({ ...queued("alimtalk"), turnAt: at }, 20_000)).toEqual(["nothing", 40]);
  // Until the runner asks, the printer may go on; when it cannot say that the printer has ended, he switches it off first (contract R51).
  expect([line({ ...queued("print"), state: "uncertain" }, 0), line({ ...queued("print"), state: "uncertain", askHim: true }, 0)]).toEqual([["nothing", 0], ["sheets", 0]]);
  expect(["how_many_sheets", "printer_may_still_print"].map((askWhy) => lineOfEffect({ ...queued("print"), state: "uncertain", askHim: true, askWhy, recipient: "printer:bench" }, "{}", 0, at)).map((l) => [l.stop_printer_first, l.printer])).toEqual([[false, "bench"], [true, "bench"]]);
  // After a restore a held one is asked about in whatever state it stood.
  expect([line({ ...queued("print"), held: true, askHim: true }, 0)[0], line({ ...queued("clinic"), held: true, askHim: true }, 0)[0]]).toEqual(["sheets", "happened"]);
  expect([line({ ...queued("cism"), state: "uncertain" }, 0), line({ ...queued("cism"), state: "uncertain", askHim: true }, 0)]).toEqual([["nothing", 0], ["happened", 0]]);
  expect(Object.keys(EFFECT_RULES)).toContain("print");

  const h = await new House().open(), p = await h.page(2).come();
  await h.press(complete(stepOf("tap-rec-altair"), () => ""));
  await h.press(complete(stepOf("tap-save-altair"), (id) => h.revision(id)));
  const e = effectKey("tap-save-altair");
  await until("it is in the queue", () => p.effects.get(e)?.ask === "nothing");
  expect((await h.board(2)).effects_waiting).toBe(1);
  h.min += 11;
  await until("it asks", () => p.effects.get(e)?.ask === "still_yes");
  await h.press(pressSchema.parse({ do: "cancel", tap: "tap-cancel-altair", at: timeAt(12), device: "pc", saw: {}, effect: e }));
  await until("it has ended", () => p.effects.get(e)?.state === "cancelled");
  expect((await h.board(2)).effects_waiting).toBe(0);
  await h.close();
});

test("G22 the runner says how the LMS is and how far a job has come; nobody saying anything is `away`", async () => {
  const h = new House(), file = join(h.dir, "runner.json"), says = (x: unknown): void => { writeFileSync(`${file}.next`, typeof x === "string" ? x : JSON.stringify(x)); renameSync(`${file}.next`, file); };
  h.settings.runner_says = file;
  await h.open();
  const p = await h.page().come();
  expect((await h.board()).lms).toBe("away");
  says({ lms: "busy", progress: [{ job: "exam", word: "printed", n: 2, of: 5 }] });
  await until("the page hears of it", () => p.got.some((e) => e.is === "progress" && e.n === 2) && p.got.some((e) => e.is === "health" && e.lms === "busy"));
  says("half a fi");
  await Bun.sleep(120);
  expect((await h.board()).lms).toBe("busy");
  rmSync(file);
  await until("silence is away", async () => (await h.board()).lms === "away");
  await h.close();
});

/** Answers every read of a job with the fact its own fixture gives for it; an answer that was a refusal is one again. */
function answering(j: (typeof JOBS)[number], name: (typeof FIXTURE_NAMES)[number]): { store: Store; ops: OpAnswers; asks: boolean } {
  const fx = j.fixtures[name], facts = fx.facts as Record<string, unknown>, reads = j.reads(fx.input, "", fx.edits), named = new Set(reads.map((r) => r.name));
  const others = Object.fromEntries(Object.entries(facts).filter(([k]) => !named.has(k)));
  const of = (is: (r: (typeof reads)[number]) => boolean): unknown => { const r = reads.find(is); return r ? facts[r.name] : null; };
  const calls = reads.flatMap((r) => { const c = r.from !== "op" ? null : typeof r.call === "function" ? r.call(facts) : r.call; return c ? [{ op: c.op, fact: facts[r.name] }] : []; });
  const inp = fx.input as Record<string, unknown>;
  const filledGet = (type: string, key: string): unknown => {
    const r = reads.find((x) => x.from === "object" && x.type === type && x.key === key);
    // The number of the book is not in the fact of a fixture, and only the store says it (contract R49): it stands on the book it reads.
    const fact = r ? facts[r.name] : undefined;
    if (type === "student_book" && key === inp["report"] && fact !== null && typeof fact === "object" && typeof inp["book"] === "string") return { ...fact, props: { book_no: inp["book"], ...(fact as { props?: object }).props } };
    if (fact !== undefined) return fact;
    if (type === "student" && key === inp["student"]) return { key, revision: "r", props: { ...(typeof inp["lms"] === "string" && inp["lms"] !== "" ? { student_id: inp["lms"] } : {}), ...(typeof inp["name"] === "string" ? { name: inp["name"] } : {}) } };
    if (type === "book_edition" && typeof inp["report"] === "string" && inp["report"] === `${String(inp["student"])}|${key}`) return { key, revision: "r", props: { ...(typeof inp["course"] === "string" ? { course_key: inp["course"] } : {}), ...(typeof inp["title"] === "string" ? { label: inp["title"] } : {}) } };
    if (type === "student_book" && key === inp["report"]) return { key, revision: "r", props: { state: "", ...(typeof inp["book"] === "string" ? { book_no: inp["book"] } : {}) } };
    return r ? facts[r.name] : null;
  };
  const filledFn = (fn: string, args: Record<string, unknown>): unknown => {
    const asks = (r: (typeof reads)[number], same: boolean): boolean => r.from === "store" && r.fn === fn && (!same || canonical(typeof r.args === "function" ? r.args(facts) : r.args) === canonical(args));
    const r = reads.find((x) => asks(x, reads.filter((y) => asks(y, false)).length > 1));
    if (r) return facts[r.name];
    if (fn === "sql_enrollments") return inp["first_day"] === true ? [{ from_on: inp["day"] }] : [{ from_on: "2020-01-01" }];
    if (fn === "sql_decisions_of_day" || fn === "sql_sittings_behind") return [];
    return null;
  };
  return {
    asks: calls.length > 0 || Object.keys(others).length > 0,
    store: {
      // Two reads of one job may ask the same function for different things (print: the last printer, and this paper).
      fn: (fn, args) => Promise.resolve(filledFn(fn, args)), get: (type, key) => Promise.resolve(filledGet(type, key) as never),
      batch: () => { throw new Error("a view writes nothing"); }, applied: () => Promise.resolve(false), lastSeq: () => Promise.resolve(0), was: () => Promise.resolve(null), any: () => Promise.resolve(false), naming: () => Promise.resolve([]),
    },
    ops: { others: () => Promise.resolve(others), ask: (c) => { const fact = calls.find((x) => x.op === c.op)!.fact, no = refusedOf(fact); return Promise.resolve(no === null ? { is: "ok", data: fact } : { is: "refused", code: no }); } },
  };
}
// A kind that has only its name yet gets its view, and turns green here, with the part of jobs.md that builds it.
for (const j of JOBS) (isUnbuilt(j) ? test.failing : test)(`G23 the view of ${j.id} comes from the registry, and what it answers can be pressed`, async () => {
  const dir = scratch("views");
  for (const name of FIXTURE_NAMES) {
    const fx = j.fixtures[name], a = answering(j, name), with_ = (ops: OpAnswers): Jobs => new Jobs({ store: a.store, ops, dir, now: Date.now }), jobs = with_(a.ops), ask = jobAsk.parse(JSON.parse(JSON.stringify({ input: fx.input, edits: fx.edits })));
    const v = jobAnswer.parse(await jobs.view(j.id, ask)), d = j.derive(fx.input, fx.facts, fx.edits);
    expect({ name, view: v.view }).toEqual({ name, view: viewSchema.parse(JSON.parse(JSON.stringify(j.view(d, "pc")))) });
    const sent = pressSchema.parse({ ...v.press, pages_shown: v.view.pages.length, saw: v.saw, tap: "tap-from-view", at: timeAt(1), device: "pc", decided: { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false } });
    if (sent.do === "approve_text") expect(approvalDigest({ ...sent, thing: "" })).toBe(sent.digest);
    if (sent.do === "request_effect") expect(approvalDigest(sent)).toBe(sent.digest);
    // The same draft is there when his press arrives, with every reason why the button was off.
    expect({ name, stops: v.press && "recipient" in v.press ? (await jobs.draft(sent))?.stops : d.stops }).toEqual({ name, stops: d.stops });
    // Without the runner a fact is missing: the job says so and offers nothing to press.
    if (a.asks) expect((await with_(nobodyAnswers).view(j.id, ask)) as JobAnswer).toMatchObject({ code: "not_known_yet", view: { presses: [] } });
  }
  expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  rmSync(dir, { recursive: true, force: true });
});

test("G28 what he approves is derived anew from the view he saw: a stop holds in the service too, and a view it does not know is opened again", async () => {
  const real = new House(), ops: OpAnswers = { others: () => Promise.resolve({}), ask: () => Promise.resolve({ is: "ok", data: { records: [{ lessonDate: TODAY, recordStatus: "observed", fields: [] }] } }) };
  await real.open({ ops, draft: undefined });
  const record = `lesson_record:${recordKey(PUPILS.altair.key, TODAY)}`;
  const wrote = (tap: string, progress: string) => real.press(pressSchema.parse({ do: "write_record", tap, at: timeAt(1), device: "pc", saw: { [record]: real.revision(record) }, student: PUPILS.altair.key, day: TODAY, text: { progress, homework: "- step 1" } }));
  await wrote("tap-write-long", "x".repeat(3900));
  const opened = async (): Promise<JobAnswer> => jobAnswer.parse(await (await real.ask("/api/job/daily_record", { body: { input: { student: PUPILS.altair.key, day: TODAY, first_day: false } } })).json());
  const said = { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false };
  const send = (v: JobAnswer, tap: string) => real.press(pressSchema.parse({ ...v.press, pages_shown: v.view.pages.length, saw: v.saw, tap, at: timeAt(1), device: "pc", decided: said }));
  const fill = fillOf(filledIn(await opened()), "tap-view", PUPILS.altair.key, TODAY);
  if (fill) expect(await real.press(pressSchema.parse({ ...fill, at: timeAt(1), saw: { [record]: real.revision(record) } }))).toMatchObject({ is: "kept" });
  const long = await opened();
  expect(long.view.presses[0]?.off).toBe("text_too_long");
  expect(await send(long, "tap-view-long")).toMatchObject({ is: "refused", code: "text_too_long" });
  await wrote("tap-write-short", "Common divisors, step 1");
  const good = await opened();
  await real.again({ ops, draft: undefined });
  expect(await send(good, "tap-view-old")).toMatchObject({ is: "refused", code: "draft_missing" });
  const anew = await opened();
  expect(await send(anew, "tap-view-new")).toMatchObject({ is: "kept", effect: effectKey("tap-view-new") });
  await real.close();
});

test("G29 after a restore each page shows the calls that the store does not know, until he has looked", async () => {
  const h = await new House().open(), p = await h.page().come(), key = "journal:e-lost";
  await until("it has a board", () => p.rows.size > 0);
  h.behind.play.batch({ request_id: "runner-stray", actions: [{ request_id: "1", action_type: "note_stray", parameters: { this: storeRef("stray_effect", key), kind: "clinic", source: "journal", subject: PUPILS.vega.key, day: TODAY, what: "a clinic after the dump", found_at: timeAt(0) } }] }, timeAt(1));
  await until("the page shows it", () => p.strays.includes(key));
  expect(await h.press(pressSchema.parse({ do: "see_stray", tap: "tap-saw-stray", at: timeAt(2), device: "pc", saw: { [`stray_effect:${key}`]: h.revision(`stray_effect:${key}`) }, stray: key }))).toMatchObject({ is: "kept" });
  await until("it is gone", () => p.strays.length === 0);
  await h.close();
});

test("G23 a job is opened, pressed and kept over HTTP; its number on the LMS is added here", async () => {
  const h = await new House().open(), given = { student: PUPILS.vega.key, day: TODAY, homework: "h-invented-2" };
  const r = await h.ask("/api/job/homework_check", { body: { input: given, edits: { all_done: true, not_done: [], done_percent: 100, grade: "4" } } }), v = jobAnswer.parse(await r.json());
  expect([r.status, v.code]).toEqual([200, undefined]);
  expect(await h.press(pressSchema.parse({ ...v.press, saw: v.saw, tap: "tap-opened-1", at: timeAt(1), device: "pc" }))).toMatchObject({ is: "kept" });
  expect((await h.ask("/api/job/homework_check", { body: { input: { ...given, day: "today" } } })).status).toBe(422);
  await h.close();
});

test("G24 the service names no job, calls no edu-ops and no other host, and no model is there", async () => {
  const files = readdirSync(here).filter((f) => f.endsWith(".ts")), code = (f: string): string => readFileSync(join(here, f), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  expect(files.length).toBeGreaterThan(10);
  for (const f of files) {
    for (const id of JOB_KINDS) expect({ f, id, named: code(f).includes(`"${id}"`) }).toEqual({ f, id, named: false });
    expect({ f, calls: /edu-ops|\bawait fetch\(|new WebSocket|https?:\/\/(?!gang-a|127\.0\.0\.1)/.test(code(f)) }).toEqual({ f, calls: false });
  }
  // One place starts a process, and it starts the engine.
  expect(files.filter((f) => /\bspawn/.test(code(f)))).toEqual(["store.ts"]);
  expect([noWording.here, await noWording.word({ job: "x", language: "ko", facts: [] })]).toEqual([false, { here: false }]);
});

test("G25 the work log has begin, end and corrections, no word and no key of a pupil, and the baseline can be counted from it", async () => {
  const h = await new House().open(), said = "Prime factors and a private word";
  await h.ask("/api/job/homework_check", { body: { input: { student: PUPILS.vega.key, day: TODAY, homework: "h-invented-2" }, edits: { all_done: false, not_done: ["7"], done_percent: 75 } } });
  h.min = 2;
  await h.press(complete(stepOf("tap-hw-vega"), (id) => h.revision(id)));
  await h.press(complete(stepOf("tap-hw-vega-2"), () => ""));
  await h.press({ ...complete(stepOf("tap-mira-1"), (id) => h.revision(id)) });
  h.min = 5;
  await h.press({ ...complete(stepOf("tap-mira-4"), (id) => h.revision(id)) });
  await h.press(note(said));
  await h.press(complete(stepOf("tap-rec-altair"), () => ""));
  await h.press(complete(stepOf("tap-save-altair"), (id) => h.revision(id)));
  h.min = 7;
  await h.press(pressSchema.parse({ do: "cancel", tap: "tap-cancel-log", at: timeAt(7), device: "pc", saw: {}, effect: effectKey("tap-save-altair") }));
  const file = join(h.settings.state, "work.jsonl");
  await until("the end is logged", () => readFileSync(file, "utf8").includes('"ev":"end"'));
  await h.service.stop();
  const text = readFileSync(file, "utf8"), lines = text.trim().split("\n").map((l) => JSON.parse(l) as WorkLine);
  for (const never of [said, "Prime", "Linear", "p-invented", "Vega", "h-invented"]) expect({ never, there: text.includes(never) }).toEqual({ never, there: false });
  const { days, rows } = count(lines), of = (job: string) => rows.find((r) => r.job === job);
  expect(days).toBe(1);
  // Opened at 0, pressed at 2; the second press was refused.
  expect(of("check_homework")).toMatchObject({ jobs: 1, presses: 2, wall_med_min: 2, more_presses: 1, no: 1, corrections: 0 });
  expect(of("judge_section")).toMatchObject({ jobs: 1, presses: 2, corrections: 1, in_lesson_percent: 0 });
  expect(of("keep_note")).toMatchObject({ chars_sum: said.length });
  // Saved at 5, taken back at 7: two minutes of waiting for the other side.
  expect(of("daily_record")).toMatchObject({ jobs: 1, wait_med_s: 120 });
  await h.open();
  await h.close();
});

test("G32 a page that stays open over midnight is told the board of the new day; one that asked for its day keeps it", async () => {
  const h = await new House().open(), open = await new Page(h, 1, null).come(), asked = await new Page(h, 1).come(), days = (p: Page): string[] => p.got.flatMap((e) => (e.is === "board" ? [e.board.day] : []));
  await until("both have their board", () => days(open).length === 1 && days(asked).length === 1);
  h.min += 24 * 60;
  await until("the new day is there", () => days(open).length === 2);
  expect([days(open)[0], days(asked), days(open)[1]! > TODAY]).toEqual([TODAY, [TODAY], true]);
  await h.close();
});
