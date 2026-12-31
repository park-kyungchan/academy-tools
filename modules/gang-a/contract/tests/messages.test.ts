import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { deviceCallsBelow, deviceCallsIn } from "../device/check.ts";
import { madeUpDevice } from "../device/made-up.ts";
import { PORT_PARTS } from "../device/port.ts";
import { webDevice } from "../device/web.ts";
import { PUPILS, TODAY } from "../invented/class.ts";
import { DAY, timeAt } from "../invented/day.ts";
import { complete, NOTHING_READ } from "../invented/play.ts";
import { board, boardAsk, event, jobAnswer, jobAsk, outbox, settings } from "../messages/api.ts";
import { OFFLINE, onlyOnPc, press, PRESS_NAMES, type Press } from "../messages/press.ts";
import { copyTap, decisionKey, isCopied, storeRef, tapId } from "../keys.ts";
import { V7_PATH } from "../schema/build.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { approvalDigest } from "../effect/approval.ts";
import { contentNow } from "../store/content.ts";
import { answerTo, fromPress, whatStandsThere, type Drawn } from "../store/from-press.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { TRANSITIONS } from "../effect/states.ts";
import { judge } from "../ops/table.ts";
import { ended, realRecordings, recordings } from "../recordings/read.ts";
import * as V from "../vocabulary.ts";
import { lineOf, WORDS, WORD_FILES } from "../words.ts";

const root = join(import.meta.dir, "../..");
const presses = DAY.flatMap((s) => (s.by === "teacher" ? [complete(s, () => "")] : []));
/** What a draft says beside its digest, its stops and its decisions. */
const REST = { sittings: [], job: "daily_record", pages: 1 } as const;
const context = (store: ReturnType<typeof memoryStore>) => ({ teacher: "t-1", now: timeAt(1), find: store.get.bind(store), ...NOTHING_READ, ask: store.fn.bind(store), ruleOf: (k: string) => EFFECT_RULES[k as V.EffectKind],
  draft: (p: Press) => (p.do === "approve_text" || p.do === "request_effect" ? { ...REST, digest: p.digest, stops: [], decisions: [] } : null) });
const send = (store: ReturnType<typeof memoryStore>, p: Press) => { const m = fromPress(p, context(store)); return answerTo(p.tap, m.ok ? store.batch(m.batch, timeAt(1)) : m, 1); };

test("M1 the same tap twice changes nothing; the same id for something else is refused", () => {
  const store = memoryStore(), saw = Object.fromEntries(["h-invented-1", "h-invented-2"].map((k) => [`homework:${k}`, store.get("homework", k)!.revision])), p = { ...presses.find((x) => x.tap === "tap-hw-vega")!, saw };
  const first = send(store, p), second = send(store, p);
  expect([first, second]).toMatchObject([{ is: "kept", again: false }, { is: "kept", again: true }]);
  expect((second as { revisions: unknown }).revisions).toEqual((first as { revisions: unknown }).revisions);
  expect(send(store, { ...p, homework: "h-invented-1" } as Press)).toMatchObject({ is: "refused", code: "request_id_reused" });
  expect(store.get("homework", "h-invented-1")!.props["state"]).toBe("given");
});

test("M2 a text he was not shown is not queued", () => {
  const p = presses.find((x) => x.tap === "tap-save-rigel")!, store = memoryStore();
  expect(send(store, { ...p, content: { progress: "other", homework: "", lessonMemo: "" } } as Press)).toMatchObject({ is: "question", code: "text_not_shown" });
  expect(store.keys("effect")).toEqual([]);
});

test("M7 a text he changed after his press no longer has the digest he approved", () => {
  const store = memoryStore(), of = (tap: string) => presses.find((x) => x.tap === tap)!;
  send(store, of("tap-rec-altair"));
  send(store, { ...of("tap-first-record"), subject: PUPILS.altair.key } as Press);
  const save = of("tap-save-altair") as Extract<Press, { do: "approve_text" }>;
  expect(send(store, save)).toMatchObject({ is: "kept" });
  const now = () => approvalDigest({ ...save, thing: "", content: contentNow(save, store.get.bind(store)) });
  expect(now()).toBe(save.digest);
  const record = `lesson_record:${PUPILS.altair.key}|${TODAY}`;
  expect(send(store, { ...of("tap-rec-altair"), tap: "tap-rec-altair-2", saw: { [record]: store.get("lesson_record", record.slice("lesson_record:".length))!.revision }, text: { progress: "another" } } as Press)).toMatchObject({ is: "kept" });
  expect(now()).not.toBe(save.digest);
});

test("M8 a button that is off on the page is off in the service: draft gone, other digest, stop, decision not named", () => {
  const store = memoryStore(), of = (tap: string) => presses.find((x) => x.tap === tap)!, save = of("tap-save-altair") as Extract<Press, { do: "approve_text" }>;
  send(store, of("tap-rec-altair"));
  const as = (draft: Drawn | null): string => { const m = fromPress(save, { ...context(store), draft: () => draft }); return m.ok ? "goes on" : m.code; };
  expect([as(null), as({ ...REST, digest: "0".repeat(64), stops: [], decisions: [] }), as({ ...REST, digest: save.digest, stops: ["text_too_long"], decisions: [] }), as({ ...REST, digest: save.digest, stops: [], decisions: ["d-1"] }), as({ ...REST, digest: save.digest, stops: [], decisions: [] })])
    .toEqual(["draft_missing", "text_not_shown", "text_too_long", "decisions_not_named", "goes on"]);
  const print = of("tap-print-1");
  expect(fromPress(print, { ...context(store), draft: () => ({ ...REST, digest: (print as { digest: string }).digest, stops: ["answer_key_in_print"], decisions: [] }) })).toEqual({ ok: false, code: "answer_key_in_print" });
  const { paper: _p, ...clinic } = of("tap-make-mira") as Extract<Press, { do: "request_effect" }>;
  expect(fromPress(clinic as Press, context(store))).toEqual({ ok: false, code: "paper_missing" });
});

test("M9 a question says what stands there now, and when it was put there", () => {
  const store = memoryStore(), of = (tap: string) => presses.find((x) => x.tap === tap)!, judge = of("tap-mira-2") as Extract<Press, { do: "judge_section" }>;
  const id = `section_state:${judge.section_state}`, saw = { [id]: store.get("section_state", judge.section_state)!.revision };
  expect(send(store, { ...judge, saw })).toMatchObject({ is: "kept" });
  const late = { ...judge, tap: "tap-mira-late", saw } as Press;
  expect(send(store, late)).toMatchObject({ is: "question" });
  const by = store.get("section_state", judge.section_state)!.props["decision"] as { native_key: string }, decision = store.get("lesson_decision", by.native_key)!;
  expect(whatStandsThere(late, { teacher: "t-1", find: store.get.bind(store), ask: () => [] }, null)).toEqual([
    { object: id, revision: store.get("section_state", judge.section_state)!.revision, label: "assumed", at: judge.at, device: "pc" },
    { object: `lesson_decision:${decision.key}`, revision: decision.revision, label: String(decision.props["choice"]), at: judge.at, device: "pc" }]);
});

test("M3 nothing that leaves the house can wait on a page that is offline", () => {
  for (const n of ["approve_text", "request_effect", "cancel", "still_yes", "his_word", "count_sheets", "see_stray", "name_first", "open_kind", "see_restore", "start_rule", "take_test", "check_book_report", "keep_there"] as const) expect({ n, offline: OFFLINE.has(n) }).toEqual({ n, offline: false });
  expect([...OFFLINE].every((n) => PRESS_NAMES.includes(n))).toBe(true);
  expect(outbox.safeParse({ taps: presses.filter((p) => OFFLINE.has(p.do)) }).success).toBe(true);
});

test("M4 print and send wait for the PC, a record and a clinic do not", () => {
  const at = (tap: string): boolean => onlyOnPc(presses.find((p) => p.tap === tap)!);
  expect([at("tap-print-1"), at("tap-msg-vega-1"), at("tap-report-vega"), at("tap-save-rigel"), at("tap-make-mira")]).toEqual([true, true, true, false, false]);
});

test("M5 every form of press is pressed on the invented day, or named here", () => {
  const seen = new Set(presses.map((p) => p.do));
  expect(PRESS_NAMES.filter((n) => !seen.has(n)).sort()).toEqual(["retire_standard"]);
});

test("M6 the board of the store is the board of the page, and the settings have his defaults", () => {
  const rows = memoryStore().fn("sql_board", { students: [PUPILS.mira.key], today: TODAY, recent: "2027-01-04" });
  const b = board.parse({ seq: 1, day: TODAY, part: 1, read_at: timeAt(0), rows, effects_waiting: 0, store: "here", lms: "here" });
  expect(event.safeParse({ is: "board", seq: 1, board: b }).success).toBe(true);
  // Every column of the store comes to the page: one that the message does not name would be cut off without a word.
  expect(b.rows).toEqual(rows as typeof b.rows);
  // A day of the calendar and what he left out stand beside it with their revisions, or changing either again would always ask (R23).
  const s = memoryStore(), rows2 = { days: s.fn("sql_calendar_days", { students: [PUPILS.mira.key], from_on: TODAY, until_on: "2027-02-01" }) as unknown[], left_out: s.fn("sql_left_out", { students: [PUPILS.mira.key] }) as unknown[] };
  expect(board.parse({ ...b, ...rows2 })).toMatchObject(rows2);
  expect(rows2.days).toEqual([{ key: "2027-01-13|all", revision: s.get("calendar_day", "2027-01-13|all")!.revision, day: "2027-01-13", kind: "closed", label: "Closed", student: "" }]);
  expect(settings.parse({})).toMatchObject({ language: "en", text_px: 18, scene: "3d", hide: "all_but_present" });
  expect(press.safeParse({ do: "judge_everything", tap: "tap-00001" }).success).toBe(false);
});

test("W1 every value and every refusal has a line in English and Korean", async () => {
  const lists: Record<string, readonly string[]> = {
    verdict: V.VERDICTS, decision: V.DECISION_KINDS, reason: V.REASON_CODES, correction: V.CORRECTIONS, proposer: V.PROPOSERS, outcome: V.OUTCOMES, cause: V.UNKNOWN_CAUSES, paper: V.PAPER_KINDS, paper_state: V.PAPER_STATES, marked_why: V.MARKED_WHYS, occasion: V.CLINIC_OCCASIONS, test: V.TEST_KINDS, source: V.RESULT_SOURCES, date: V.DATE_STATES, result: V.RESULTS,
    try: V.TRIES, help: V.HELP, grading: V.GRADINGS, level: V.UNIT_LEVELS, book: V.BOOK_STATES, homework: V.HOMEWORK_STATES, stuck: V.STUCK_LEVELS, stuck_end: V.STUCK_ENDS, note: V.NOTE_KINDS, way: V.NOTE_WAYS, photo: V.PHOTO_KINDS, record: V.RECORD_STATES, stray: V.STRAY_SOURCES, standard: V.STANDARD_STATES, calendar: V.CALENDAR_KINDS, weekday: V.WEEKDAYS, report: V.REPORT_STATES, effect: V.EFFECT_KINDS, effect_state: V.EFFECT_STATES, job: V.JOB_KINDS,
    step: V.STEP_KINDS, level_of_test: V.TEST_LEVELS, left: V.LEFT_KINDS, reminder: V.REMINDER_KINDS, exception: V.EXCEPTION_KINDS, there: V.THERE_KINDS, gate: V.GATES, rule: V.PROPOSING_RULES, rule_state: V.RULE_STATES, fault: V.RULE_FAULTS, sheets: V.SHEET_QUESTIONS,
    store: V.STORE_REFUSALS, service: V.SERVICE_REFUSALS, runner: V.RUNNER_REASONS, press: PRESS_NAMES,
  };
  const without = Object.entries(lists).flatMap(([list, values]) => values.filter((v) => !Object.hasOwn(WORDS, `${list}.${v}`) && !Object.hasOwn(WORDS, v)).map((v) => `${list}.${v}`));
  expect(without).toEqual([]);
  const schema = (await Bun.file(V7_PATH).json()) as { action_types: Record<string, { submission_criteria: { code: string }[] }> };
  // The inquiries of version 6 belong to the terminal; the screen never shows them.
  const codes = Object.entries(schema.action_types).flatMap(([n, a]) => (/inquiry|approval|written/.test(n) ? [] : a.submission_criteria.map((c) => c.code)));
  const machine = [...readFileSync(join(root, "contract/effect/states.ts"), "utf8").matchAll(/\| "([a-z_]+)"\s*(?:\/\/|;)/g)].map((m) => m[1]!).filter((c) => c !== "restore"), here = readdirSync(join(root, "contract/store")).flatMap((f) => [...readFileSync(join(root, "contract/store", f), "utf8").matchAll(/\bno\("([a-z_]+)"\)/g)].map((m) => m[1]!));
  expect(here.length).toBeGreaterThan(40);
  expect(machine.length).toBeGreaterThan(8);
  expect([...new Set([...codes, ...machine, ...here])].filter((c) => lineOf(c) === WORDS["any_other"])).toEqual([]);
  // One refusal that falls back to the line of its family is no line of its own: those of the new lists must have one.
  expect([...V.STORE_REFUSALS, ...V.SERVICE_REFUSALS, ...V.RUNNER_REASONS].filter((c) => !Object.hasOwn(WORDS, c))).toEqual([]);
  // What he can meet of edu-ops: every code that was ever recorded.
  const met = [...recordings(), ...realRecordings()].flatMap((r) => { const o = judge(r.op, ended(r)); return "code" in o ? [o.code] : []; });
  expect([...new Set(met)].filter((c) => !Object.hasOwn(WORDS, c))).toEqual([]);
  for (const [k, [en, ko]] of Object.entries(WORDS)) expect({ k, en: en.length > 0, ko: ko === "LMS" || /[가-힣]/.test(ko) }).toEqual({ k, en: true, ko: true });
  expect(TRANSITIONS.length).toBe(18);
});

test("W1 the words of a kind that is open once say what is in the way and what to do, and a class that begins later has words of its own", () => {
  expect(lineOf("kind_first_only")[0]).toMatch(/take back .*open it for all/i);
  for (const w of ["first_waits", "first_done"]) for (const line of WORDS[w] ?? [""]) expect([w, line.includes("{pupil}")]).toEqual([w, true]);
  expect((WORDS["class_begins_later"] ?? [""])[0]).toMatch(/End that one first/);
});

test("R68 no tap of a page can name an old decision, and the page has words for one", () => {
  const tap = copyTap("0123456789");
  expect([isCopied(decisionKey(tap)), isCopied(decisionKey("tap-copy-01")), isCopied(`${decisionKey(tap)}.1`)]).toEqual([true, false, true]);
  expect([tapId.safeParse(tap).success, tapId.safeParse("tap-copy-01").success, tapId.safeParse("copying-01").success]).toEqual([false, true, true]);
  expect(WORDS["from_old_records"]).toEqual(["from the old records", "옛 기록에서"]);
});

test("R68 a question names an old record as what it is: its day, no tap of his; and once he marked the answer, his mark", () => {
  const old = decisionKey(copyTap("0123456789")), D = (key: string) => storeRef("lesson_decision", key), base = { teacher: storeRef("teacher", "t-1"), device: "terminal", tapped_at: "2027-01-11T10:00:00Z", decided_at: "2027-01-11T10:00:01Z", choice: "checked_on_paper" };
  const kept: Record<string, Record<string, unknown>> = { "attempt_item:s|1": { state: "checked_on_paper", decision: D(old) }, "attempt_item:s|2": { state: "open", decision: D(old), mark: storeRef("answer_mark", "m-1") }, "attempt_item:s|3": { state: "done", decision: D("d-own") },
    [`lesson_decision:${old}`]: { ...base, copied_day: "2027-01-06" }, "lesson_decision:d-own": { ...base, device: "pc" }, "answer_mark:m-1": { ...base, device: "phone", result: "wrong" }, "outcome:o-1": { verdict: "held" } };
  const find = (type: string, key: string) => { const props = kept[`${type}:${key}`]; return props ? { key, revision: "r", props } : null; }, weeks: unknown[] = [];
  const ask = (fn: string, args: Record<string, unknown>) => { weeks.push([fn, args]); return [{ key: old, outcome: "o-1" }]; };
  const now = (p: object) => whatStandsThere(p as Press, { teacher: "t-1", find, ask }, null).map((x) => [x.object.split(":")[0], x.at, x.device, x.copied ?? false]);
  const judged = (n: number) => now({ do: "judge_item", tap: "tap-0000", attempt_item: `s|${n}`, saw: {}, decided: {} });
  expect(judged(1)).toEqual([["attempt_item", "2027-01-06", "", true], ["lesson_decision", "2027-01-06", "", true]]);
  expect(judged(2)[0]).toEqual(["attempt_item", base.tapped_at, "phone", false]);
  expect(judged(3)).toEqual([["attempt_item", base.tapped_at, "pc", false], ["lesson_decision", base.tapped_at, "pc", false]]);
  // The weekly list has it at the day of the old record, so its outcome is looked for there.
  expect([now({ do: "record_outcome", tap: "tap-0000", decision: old, saw: {} }).length, weeks]).toEqual([1, [["sql_week", { from_on: "2027-01-06", until_on: "2027-01-06" }]]]);
});

test("W3 no word stands in two files of words: the later one would hide the first in silence", () => {
  const all = WORD_FILES.flatMap((f) => Object.keys(f));
  expect(all.filter((k, i) => all.indexOf(k) !== i)).toEqual([]);
});

test("M8 a board and its events are asked for with the same words", () => {
  expect(boardAsk.parse({ day: TODAY, part: "2", after: "7" })).toEqual({ day: TODAY, part: 2, after: 7 });
  expect(boardAsk.parse({})).toEqual({ part: 1 });
  for (const wrong of [{ part: "3" }, { day: "today" }, { after: "-1" }]) expect(boardAsk.safeParse(wrong).success).toBe(false);
});

test("M9 the answer of a job holds the press for exactly the draft it shows", () => {
  expect(jobAsk.parse({ input: { student: PUPILS.vega.key } })).toEqual({ input: { student: PUPILS.vega.key }, edits: {}, size: "pc" });
  const shown = { job: "homework_check", view: { title: "homework_check", pages: [{ blocks: [] }], presses: [] }, digest: "", base: "", content: {}, recipient: "" };
  const saw = { "homework:h-invented-1": "r1" }, { tap: _t, at: _a, device: _d, saw: _s, ...bare } = presses.find((p) => p.do === "check_homework")!;
  const answer = jobAnswer.parse({ ...shown, press: bare, saw });
  expect(press.parse({ ...answer.press, saw: answer.saw, tap: "tap-from-job", at: timeAt(1), device: "pc" })).toMatchObject({ do: "check_homework", saw });
  expect(jobAnswer.parse(shown).press).toBeUndefined();
});

test("V1 nobody but the port touches the device", () => {
  expect(deviceCallsBelow(root)).toEqual([]);
});

test("V2 a planted call is found with its line, a word in a comment is not", () => {
  // Put together here, or this file itself would be the first finding.
  const [nav, shake, keep] = ["navi" + "gator", "vib" + "rate(", "local" + "Storage"];
  expect(deviceCallsIn("screen/a.ts", `const a = 1;\n${nav}.${shake}5);\n// ${nav} is not for us\n${keep}.x = 1;`)).toEqual([
    { file: "screen/a.ts", line: 2, word: nav }, { file: "screen/a.ts", line: 2, word: shake }, { file: "screen/a.ts", line: 4, word: keep },
  ]);
  expect(deviceCallsIn("screen/a.html", `<input ty${"pe"}="file">`).length).toBeGreaterThan(0);
});

test("V3 on a device that has nothing, each part says `not here` and nothing breaks", async () => {
  const d = webDevice({});
  expect([await d.photo(), d.voice("ko-KR", () => {}), await d.notice("a", "b"), await d.wake(), await d.copy("a"), await d.taps.all(), await d.taps.keep(presses[0]!)].map((x) => x.here)).toEqual([false, false, false, false, false, false, false]);
  expect([d.shape(), d.online()]).toEqual([{ width: 0, height: 0, fold: "unknown" }, true]);
  const bare = madeUpDevice({ without: PORT_PARTS });
  expect([(await bare.photo()).here, (await bare.copy("a")).here, (await bare.taps.all()).here]).toEqual([false, false, false]);
  const both = madeUpDevice();
  expect([(await both.copy("the summary")).here, both.copied]).toEqual([true, ["the summary"]]);
  // A browser that refuses is "not here" too; the page then shows the text selected.
  expect(await webDevice({ ["navi" + "gator"]: { ["clip" + "board"]: { writeText: () => Promise.reject(new Error("no")) } } } as never).copy("a")).toMatchObject({ here: false });
});

test("V4 waiting taps come back in their order, each once", async () => {
  const d = madeUpDevice(), [a, b] = [presses[0]!, presses[1]!];
  await d.taps.keep(a); await d.taps.keep(b); await d.taps.keep(a);
  expect(await d.taps.all()).toEqual({ here: true, taps: [a, b] });
  await d.taps.drop(a.tap);
  expect(await d.taps.all()).toEqual({ here: true, taps: [b] });
});

test("P1 nothing in this public package looks like a real key, an address of a person or a credential", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" ? [] : e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
  const bad = [/(?<![0-9])[0-9]{7}(?![0-9])/, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.(?:com|net|org|kr)\b/, /-{5}BEGIN/, /\b01[016789]-?[0-9]{3,4}-?[0-9]{4}\b/, /\b(?:10|100|172|192\.168)\.[0-9]{1,3}\.[0-9]{1,3}(?:\.[0-9]{1,3})?\b/];
  const found = files(root).filter((f) => !f.endsWith("bun.lock")).flatMap((f) => readFileSync(f, "utf8").split("\n").flatMap((l, i) => (bad.some((r) => r.test(l.replaceAll(String(2 ** 20), ""))) ? [`${relative(root, f)}:${i + 1}`] : [])));
  expect(found).toEqual([]);
});

test("P2 the page can import the contract: its bundle needs no Node and no Bun", async () => {
  const r = await Bun.build({ entrypoints: [join(root, "contract/index.ts")], target: "browser" });
  expect(r.success).toBe(true);
  expect(/from\s*["'](?:node|bun):|require\(["'](?:node|bun):|createHash/.test(await r.outputs[0]!.text())).toBe(false);
});

test("M8 a corrected mark changes the count of wrong answers, it does not add to it", () => {
  // The store in small: one answer that nobody has marked, beside one that is wrong already.
  let items_wrong = 1, revision = 0;
  const answer: Record<string, unknown> = { key: "s|1", revision: "r", number: 1, label: "1", result: "unread", grading: "ungraded", mark: "" }, other = { ...answer, key: "s|2", number: 2, label: "2", result: "wrong", grading: "graded" };
  const mark = (result: "right" | "wrong", correction?: "typo"): number => {
    const p = press.parse({ do: "mark_answers", tap: `tap-mark-${++revision}`, at: "2027-01-11T09:00:00Z", device: "pc", saw: { "sitting:s": "r" }, sitting: "s", answers: [{ attempt_item: "s|1", result }], ...(correction ? { correction } : {}) });
    const made = fromPress(p, { teacher: "t-1", now: p.at, find: (t, key) => (t === "sitting" ? { key, revision: "r", props: { items_wrong } } : null), ...NOTHING_READ, ask: (fn) => (fn === "sql_answers_of_sitting" ? [answer, other] : []), ruleOf: () => { throw new Error("no effect here"); }, draft: () => null });
    if (!made.ok) throw new Error(made.code);
    items_wrong = Number(made.batch.actions.at(-1)!.parameters["items_wrong"]);
    Object.assign(answer, { result, grading: "graded", mark: `m-tap-mark-${revision}.1` });
    return items_wrong;
  };
  expect([mark("wrong"), mark("right", "typo"), mark("wrong", "typo")]).toEqual([2, 1, 2]);
});

/** As much of a browser's table as `web.ts` asks for: rows by a growing number, found by their tap. */
function browserTable(): object {
  const rows = new Map<number, Press>(); let n = 0;
  const keyOf = (tap: string): number | undefined => [...rows].find(([, p]) => p.tap === tap)?.[0];
  const ask = (f: () => unknown): object => { const r: { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {}; queueMicrotask(() => { try { r.result = f(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } }); return r; };
  const store = {
    index: () => ({ getKey: (tap: string) => ask(() => keyOf(tap)) }), getAll: () => ask(() => structuredClone([...rows].sort(([a], [b]) => a - b).map(([, p]) => p))),
    add: (p: Press) => ask(() => { if (keyOf(p.tap) !== undefined) throw new Error("the tap is there"); rows.set(++n, structuredClone(p)); return n; }), put: (p: Press, k: number) => ask(() => { rows.set(k, structuredClone(p)); return k; }), delete: (k: number) => ask(() => { rows.delete(k); }),
  };
  const db = { close: () => {}, transaction: () => { const t: { objectStore: () => object; oncomplete?: () => void } = { objectStore: () => store }; setTimeout(() => t.oncomplete?.(), 5); return t; } };
  return { open: () => ask(() => db) };
}
test("V4 a tap that is kept again with what an earlier one left stands in its place as it is now, in a browser too", async () => {
  for (const d of [madeUpDevice(), webDevice({ ["indexed" + "DB"]: browserTable() } as never)]) {
    const [a, b] = [presses[0]!, presses[1]!], later = { ...a, saw: { "homework:h-invented-1": "a revision of his own" } } as Press;
    expect([await d.taps.keep(a), await d.taps.keep(b), await d.taps.keep(later)]).toEqual([{ here: true }, { here: true }, { here: true }]);
    expect(await d.taps.all()).toEqual({ here: true, taps: [later, b] });
    await d.taps.drop(a.tap);
    expect(await d.taps.all()).toEqual({ here: true, taps: [b] });
  }
});
