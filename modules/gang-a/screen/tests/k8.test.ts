/**
 * Order K8 screen tests covering all six points:
 * 1) `beside` via OpenJob.beside, shared helper in InventedJobs, dropped on drawer close when screen_only
 * 2) `OpenJob.off` for tools without effects defining their own press (plus offline baseline tests)
 * 3) `sheets_missing` offers "Print the rest" / "나머지 인쇄" via `face.rest?(job)` and the missing sheet count
 * 4) `print_earlier_unclear` names the earlier print (what, when, printer) and offers its counts before any new print
 * 5) `face.leaveWord` overrides "Not this time" / "이번에는 안 함"
 * 6) "1 sheets" singular in English, Korean stays "1장"
 */
import { expect, test } from "bun:test";
import { z } from "zod";
import { canonical } from "../../contract/canonical.ts";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { HOMEWORK, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { job, type JobKind } from "../../contract/job/kind.ts";
import { show, text as textBlock } from "../../contract/job/parts.ts";
import { BOUNDS, type EffectLine, type JobAnswer } from "../../contract/messages/api.ts";
import type { Face } from "../frame.ts";
import { foot } from "../views/foot.ts";
import { InventedClass } from "../transport/invented.ts";
import { InventedJobs } from "../transport/invented-jobs.ts";
import { inventedBoard } from "../invented/make.ts";
import { exampleOf } from "../faces.ts";
import { standOf } from "../stand.ts";
import { all, bench, text, until, wait } from "./jobs/open.ts";

const VEGA = PUPILS.vega.key;
const HW_KEY = HOMEWORK.vega;
const HW_OBJ = `homework:${HW_KEY}`;

function makeBesideKind(pad?: string, stop?: string): JobKind {
  return job<
    { student: string; day: string },
    { printers: { name: string; state: "ready" | "busy" }[]; pad?: string | undefined },
    Record<string, never>,
    { note: string }
  >({
    id: "marks",
    input: z.object({ student: z.string(), day: z.string() }),
    facts: z.object({ printers: z.array(z.object({ name: z.string(), state: z.enum(["ready", "busy"]) })), pad: z.string().optional() }),
    edits: z.object({}),
    reads: () => [],
    derive: (i) => ({ subject: i.student, thing: "t-k8", day: i.day, recipient: "printer:bench", content: { note: "hi" }, base: "", stops: stop ? [stop] : [], decisions: [], sittings: [] }),
    beside: (_d, f) => ({ printers: f.printers, ...(pad !== undefined ? { pad } : {}), dropped_extra: 123 }),
    besideShape: z.object({ printers: z.array(z.object({ name: z.string(), state: z.enum(["ready", "busy"]) })), pad: z.string().optional() }),
    effects: [],
    view: (_d, size) => show(size, "marks", [textBlock("sheets", "1")], [{ word: "keep", does: "keep_note" }]),
    press: () => ({ do: "keep_note", student: VEGA, kind: "thought", way: "typed", text: "hi", sees: [] }),
    fixtures: {
      ok: { input: { student: VEGA, day: TODAY }, facts: { printers: [{ name: "bench", state: "ready" }] }, edits: {}, stops: [], ends: "kept" },
      refused: { input: { student: VEGA, day: TODAY }, facts: { printers: [] }, edits: {}, stops: [], ends: "kept" },
      drift: { input: { student: VEGA, day: TODAY }, facts: { printers: [] }, edits: {}, stops: [], ends: "kept" },
      unverified: { input: { student: VEGA, day: TODAY }, facts: { printers: [] }, edits: {}, stops: [], ends: "kept" },
    },
  });
}

test("K8.1 OpenJob.beside reads from InventedJobs using the kind's beside/besideShape, enforces 16k bound, and drops on drawer close when screen_only", async () => {
  const k = makeBesideKind();
  const inv = new InventedJobs([k], { event: () => {}, rows: () => {}, revision: () => "r1", day: TODAY, now: () => `${TODAY}T09:00:00Z` });
  const a1 = inv.draw("marks", { input: { student: VEGA, day: TODAY }, edits: {}, size: "pc" }, { facts: { printers: [{ name: "bench", state: "ready" }] } });
  const a2 = inv.draw("marks", { input: { student: VEGA, day: TODAY }, edits: {}, size: "pc" }, { facts: { printers: [{ name: "bench", state: "busy" }] } });
  expect(a1.beside).toEqual({ printers: [{ name: "bench", state: "ready" }] });
  expect(a2.beside).toEqual({ printers: [{ name: "bench", state: "busy" }] });
  expect(a1.digest).toBe(a2.digest);
  expect(a1.press).toEqual(a2.press);

  // Over 16,000 bytes: omits beside, sets code beside_too_long only if nothing else stands there.
  const pad = "x".repeat(BOUNDS.beside);
  const invOver = new InventedJobs([makeBesideKind(pad)], { event: () => {}, rows: () => {}, revision: () => "r1", day: TODAY, now: () => `${TODAY}T09:00:00Z` });
  const aOver = invOver.draw("marks", { input: { student: VEGA, day: TODAY }, edits: {}, size: "pc" }, { facts: { printers: [] } });
  expect(aOver.beside).toBeUndefined();
  expect(aOver.code).toBe("beside_too_long");
  expect(canonical(aOver.beside ?? {}).length).toBeLessThanOrEqual(BOUNDS.beside);

  const invOverStop = new InventedJobs([makeBesideKind(pad, "printer_away")], { event: () => {}, rows: () => {}, revision: () => "r1", day: TODAY, now: () => `${TODAY}T09:00:00Z` });
  const aOverStop = invOverStop.draw("marks", { input: { student: VEGA, day: TODAY }, edits: {}, size: "pc" }, { facts: { printers: [] } });
  expect(aOverStop.beside).toBeUndefined();
  expect(aOverStop.code).toBe("printer_away");

  // OpenJob.beside and screen_only drop on drawer close.
  const face: Face = { kind: "marks", waits: () => false, input: () => ({ student: VEGA, day: TODAY }), presses: { keep_note: () => {} } };
  const b = await bench({ faces: [face], kinds: [k] });
  b.page.job = async () => ({ view: a1.view, example: false, answer: { ...a1, screen_only: true as const, beside: { answers: ["secret-7"] } } });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => t.job.ready, "draft loaded");
  expect(t.job.beside).toEqual({ answers: ["secret-7"] });
  b.desk.show(null);
  expect(t.job.beside).toBeUndefined();
  b.desk.close();
});

test("K8.2 OpenJob.off blocks own-press tools without effects on being_made_ready, answer.code, store_restored, and held reasons, while offline baseline stays alive", async () => {
  const pressDef = { word: "keep", does: "keep_note" };
  const face: Face = {
    kind: "note_k8",
    effects: [],
    waits: () => false,
    input: (p) => (p ? { student: p.key, homework: HW_KEY, day: TODAY } : null),
    presses: { keep_note: (j) => { j.give({ do: "keep_note", student: VEGA, kind: "thought", way: "typed", text: "ok" }); } },
  };
  const device = madeUpDevice();
  const page = new InventedClass(inventedBoard(), exampleOf);
  let answerOverride: Partial<JobAnswer> = {};
  const makeShown = () => ({
    example: false,
    view: { title: "note", pages: [{ blocks: [{ is: "text" as const, word: "note", text: "ok" }] }], presses: [pressDef] },
    answer: {
      job: "note_k8",
      view: { title: "note", pages: [{ blocks: [{ is: "text" as const, word: "note", text: "ok" }] }], presses: [pressDef] },
      digest: "0".repeat(64),
      base: "",
      content: {},
      recipient: "",
      press: { do: "keep_note", student: VEGA, kind: "thought", way: "typed", text: "ok" },
      saw: { [HW_OBJ]: page.revisionOf(HW_OBJ) },
      ...answerOverride,
    },
  });
  page.job = async (kind) => (kind === "note_k8" ? makeShown() : { example: true, view: { title: kind, pages: [{ blocks: [] }], presses: [] } });
  const b = await bench({ faces: [face], page, device });
  const t = await b.tool(VEGA, { student: VEGA, homework: HW_KEY, day: TODAY });
  await until(() => t.job.ready, "loaded");

  // Baseline: ready, no hold, no code, store here, LINE AWAY -> still alive!
  b.page.setLine({ away: true });
  await wait(10);
  expect(t.job.off(pressDef)).toBe("");

  // Also a tool WITH effects whose own press does not send -> still alive offline!
  const nonSendFace: Face = { kind: "ns_k8", effects: ["print"], waits: () => false, input: () => ({}), presses: { look_it: () => {} } };
  const b2 = await bench({ faces: [nonSendFace], page: new InventedClass(inventedBoard(), exampleOf), device: madeUpDevice() });
  b2.page.job = async () => ({
    example: false,
    view: { title: "ns", pages: [{ blocks: [{ is: "text" as const, word: "note", text: "ok" }] }], presses: [{ word: "look", does: "look_it" }] },
    answer: { job: "ns_k8", view: { title: "ns", pages: [{ blocks: [{ is: "text" as const, word: "note", text: "ok" }] }], presses: [{ word: "look", does: "look_it" }] }, digest: "0".repeat(64), base: "", content: {}, recipient: "", press: { do: "keep_note" }, saw: {} },
  });
  const t2 = await b2.tool(VEGA, {});
  await until(() => t2.job.ready, "ns loaded");
  b2.page.setLine({ away: true });
  await wait(10);
  expect(t2.job.off({ word: "look", does: "look_it" })).toBe("");
  b2.desk.close();

  // Also an OFFLINE press without a custom `own` press -> still alive offline once seenWhole!
  const offFace: Face = { kind: "off_k8", effects: [], waits: () => false, input: () => ({}) };
  const b3 = await bench({ faces: [offFace], page: new InventedClass(inventedBoard(), exampleOf), device: madeUpDevice() });
  b3.page.job = async () => ({
    example: false,
    view: { title: "off", pages: [{ blocks: [{ is: "text" as const, word: "note", text: "ok" }] }], presses: [{ word: "keep", does: "keep_note" }] },
    answer: { job: "off_k8", view: { title: "off", pages: [{ blocks: [{ is: "text" as const, word: "note", text: "ok" }] }], presses: [{ word: "keep", does: "keep_note" }] }, digest: "0".repeat(64), base: "", content: {}, recipient: "", press: { do: "keep_note", student: VEGA, kind: "thought", way: "typed", text: "ok" }, saw: {} },
  });
  const t3 = await b3.tool(VEGA, {});
  await until(() => t3.job.ready, "off loaded");
  t3.look();
  b3.page.setLine({ away: true });
  await wait(10);
  expect(t3.job.off({ word: "keep", does: "keep_note" })).toBe("");
  b3.desk.close();

  // Back online for the remaining checks on t.
  b.page.setLine({ away: false });
  await wait(10);

  // `store_restored`
  b.desk.hear({ is: "health", seq: 999, store: "restored", lms: "here" });
  expect(t.job.off(pressDef)).toBe("store_restored");
  b.desk.hear({ is: "health", seq: 1000, store: "here", lms: "here" });
  expect(t.job.off(pressDef)).toBe("");

  // `answer.code`
  answerOverride = { code: "not_known_yet" };
  await t.job.ask();
  expect(t.job.off(pressDef)).toBe("not_known_yet");
  answerOverride = {};
  await t.job.ask();
  expect(t.job.off(pressDef)).toBe("");

  // `being_made_ready`
  t.job.set({ draft: "typing" }, true);
  expect(t.job.off(pressDef)).toBe("being_made_ready");
  await until(() => t.job.ready, "settled typing");
  expect(t.job.off(pressDef)).toBe("");

  // `held` reasons: marked_moment -> kept_offline_wait -> being_kept -> say_why_first -> not_read_again_yet
  const hwPress = { do: "check_homework", homework: HW_KEY, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [HW_OBJ]: page.revisionOf(HW_OBJ) } };
  b.page.setLine({ slow: 500 });
  t.job.give(hwPress, undefined, undefined, [], undefined, { moment: true });
  expect(t.job.held(HW_OBJ)).toBe("marked_moment");
  expect(t.job.off(pressDef)).toBe("marked_moment");

  b.desk.flushMoments();
  b.page.setLine({ away: true });
  expect(t.job.held(HW_OBJ)).toBe("kept_offline_wait");
  expect(t.job.off(pressDef)).toBe("kept_offline_wait");

  b.page.setLine({ away: false });
  expect(t.job.held(HW_OBJ)).toBe("being_kept");
  expect(t.job.off(pressDef)).toBe("being_kept");

  // Clean up moment/pending hold via cancel, test say_why_first.
  b.page.setLine({ slow: 0 });
  const page4 = new InventedClass(inventedBoard(), exampleOf);
  const b4 = await bench({ faces: [face], page: page4, device: madeUpDevice() });
  const rev4 = page4.revisionOf(HW_OBJ);
  const makeShown4 = () => ({
    example: false,
    view: { title: "note", pages: [{ blocks: [{ is: "text" as const, word: "note", text: "ok" }] }], presses: [pressDef] },
    answer: {
      job: "note_k8",
      view: { title: "note", pages: [{ blocks: [{ is: "text" as const, word: "note", text: "ok" }] }], presses: [pressDef] },
      digest: "0".repeat(64),
      base: "",
      content: {},
      recipient: "",
      press: { do: "keep_note", student: VEGA, kind: "thought", way: "typed", text: "ok" },
      saw: { [HW_OBJ]: rev4 },
    },
  });
  page4.job = async () => makeShown4();
  const t4 = await b4.tool(VEGA, { student: VEGA, homework: HW_KEY, day: TODAY });
  await until(() => t4.job.ready, "t4 loaded");
  const hwPress4 = { ...hwPress, saw: { [HW_OBJ]: rev4 } };
  t4.job.give(hwPress4, { is: "correction", was: "hw_grade_3", now: "hw_grade_4" });
  expect(t4.job.off(pressDef)).toBe("say_why_first");
  b4.desk.cancelWhy("cancel");
  expect(t4.job.off(pressDef)).toBe("");

  // Test `not_read_again_yet` when rereading fails after `kept`.
  page4.job = async () => ({
    ...makeShown4(),
    answer: { ...makeShown4().answer, saw: { [HW_OBJ]: rev4 } },
  });
  t4.job.give(hwPress4);
  await until(() => t4.job.heldWord() === "not_read_again_yet", "reread failed", 8000);
  expect(t4.job.off(pressDef)).toBe("not_read_again_yet");

  b.desk.close();
  b4.desk.close();
});

test("K8.3 after a short print (sheets_missing), stand offers Print the rest via face.rest?(job) and the missing count", () => {
  let called = 0;
  const line: EffectLine = {
    effect: "e-p1", kind: "print", job: "print", subject: VEGA, thing: "c-1", day: TODAY,
    state: "refused", code: "sheets_missing", cancel_s: 0, ahead: 0, ask: "nothing",
    sheets_total: 5, sheets_out: 2, stop_printer_first: false, printer: "bench",
  };
  const face: Face = {
    kind: "print", effects: ["print"], waits: () => false, input: () => null,
    rest: () => ({ word: "print_the_rest", go: () => { called++; } }),
  };
  const runLang = (language: "en" | "ko") => {
    const words: Record<string, readonly [string, string]> = {
      not_sent: ["Not sent", "보내지 않음"],
      sheets_missing: ["Sheets are missing.", "나오지 않은 장이 있습니다."],
      sheets_missing_1: ["1 sheet missing", "1장 안 나옴"],
      sheets_missing_n: ["{n} sheets missing", "{n}장 안 나옴"],
      print_the_rest: ["Print the rest", "나머지 인쇄"],
      close: ["Close", "닫기"],
    };
    const desk = {
      word: (c: string, fill: Record<string, unknown> = {}) => (words[c]?.[language === "en" ? 0 : 1] ?? c).replace(/\{(\w+)\}/g, (_, k: string) => String(fill[k] ?? "")),
      restores: [], strays: [], outbox: { line: true }, device: { online: () => true }, kind: "pc",
      gateOf: () => ({ state: "open", confirmed: 1, subject: "" }), board: { store: "here" },
      nameOf: (k: string) => k, settings: { button_places: {} }, progress: new Map(), cancelLeft: () => 0, toldAt: () => "",
    };
    const job = { desk, face, line, said: undefined, answer: undefined, ready: true, reading: false, leave: null, about: VEGA, tap: "", typed: new Map(), stopped: "", chained: false, shown: undefined, off: () => "", press: () => {}, read: () => {} } as any;
    return standOf(job);
  };
  const en = runLang("en");
  expect(en.is).toBe("refused");
  expect(en.also).toContain("3 sheets missing");
  const restKey = en.keys.find((k) => k.id === "rest")!;
  expect(restKey.text).toBe("Print the rest");
  restKey.go();
  expect(called).toBe(1);

  const ko = runLang("ko");
  expect(ko.also).toContain("3장 안 나옴");
  expect(ko.keys.find((k) => k.id === "rest")?.text).toBe("나머지 인쇄");

  // Also check 1 missing sheet singular.
  line.sheets_out = 4;
  expect(runLang("en").also).toContain("1 sheet missing");
  expect(runLang("ko").also).toContain("1장 안 나옴");

  // Also check InventedJobs sets sheets_out on count_sheets refusal.
  const inv = new InventedJobs([], { event: () => {}, rows: () => {}, revision: () => "r1", day: TODAY, now: () => `${TODAY}T09:00:00Z` });
  inv.lines.set("e-inv", { ...line, effect: "e-inv", state: "uncertain", code: "", ask: "sheets", sheets_total: 4, sheets_out: undefined });
  inv.answer({ do: "count_sheets", tap: "t-c1", at: `${TODAY}T09:00:00Z`, device: "pc", saw: {}, effect: "e-inv", sheets: 1, printer_stopped: true });
  expect(inv.lines.get("e-inv")?.sheets_out).toBe(1);
});

test("K8.4 print_earlier_unclear names what, when, and printer and offers counts before any new print", async () => {
  const face: Face = { kind: "print", effects: ["print"], waits: () => false, input: () => null };
  const b = await bench({ faces: [face], page: new InventedClass(inventedBoard(), exampleOf), device: madeUpDevice() });
  const printPress = { word: "print", does: "request_effect" };
  b.page.job = async () => ({
    example: false,
    view: { title: "print", pages: [{ blocks: [{ is: "text" as const, word: "sheets", text: "2" }] }], presses: [printPress] },
    answer: { job: "print", view: { title: "print", pages: [{ blocks: [{ is: "text" as const, word: "sheets", text: "2" }] }], presses: [printPress] }, digest: "0".repeat(64), base: "", content: {}, recipient: "printer:bench", press: { do: "request_effect", kind: "print" }, saw: {} },
  });
  const t = await b.tool(VEGA, { subject: VEGA, day: TODAY, thing: "c-1" });
  await until(() => t.job.ready, "loaded");
  b.desk.hear({
    is: "effect",
    seq: 50,
    line: {
      effect: "e-prev", kind: "print", job: "print", subject: VEGA, thing: "c-1", day: TODAY,
      state: "refused", code: "print_earlier_unclear", cancel_s: 0, ahead: 0, ask: "nothing",
      sheets_total: 2, stop_printer_first: false, printer: "bench",
      earlier: [
        { print: "abababababab-1-0f3c", sheets: 2, what: "clinic.pdf", when: "2027-01-10", printer: "Hall" },
        { print: "cdcdcdcdcdcd-2-1a2b", sheets: 1, what: "quiz.pdf", when: "2027-01-11", printer: "Bench" },
      ],
    },
  });
  t.job.tap = "prev";
  b.desk.said.set("prev", { press: { do: "request_effect", kind: "print", tap: "prev", at: `${TODAY}T09:00:00Z`, device: "pc", saw: {}, subject: VEGA, thing: "c-1", day: TODAY, recipient: "printer:bench", content: {}, base: "", digest: "0".repeat(64), pages_shown: 1, papers: [], sheets_total: 2 }, how: "refused" });
  // Ensure job.line resolves to e-prev.
  const line = b.desk.effects.get("e-prev")!;
  Object.defineProperty(t.job, "line", { get: () => line, configurable: true });

  const s1 = standOf(t.job);
  expect(s1.is).toBe("sheets");
  expect(s1.also).toEqual(["clinic.pdf", "2027-01-10", "Printer: Hall"]);
  expect(s1.keys.map((k) => k.text)).toEqual(["None came out", "1 sheet", "2 sheets"]);
  // Foot hides the new print button while an earlier print is uncounted.
  const footNodes1 = all(foot(t.job, s1));
  expect(footNodes1.find((n) => n.props["data-press"] === "does:print")).toBeUndefined();

  // Count the first earlier print -> advances to the second.
  s1.keys[1]!.go();
  expect(t.job.edits["came_out"]).toEqual([{ print: "abababababab-1-0f3c", sheets: 1 }]);
  const s2 = standOf(t.job);
  expect(s2.is).toBe("sheets");
  expect(s2.also).toEqual(["quiz.pdf", "2027-01-11", "Printer: Bench"]);
  expect(s2.keys.map((k) => k.text)).toEqual(["None came out", "1 sheet"]);

  // Count the second earlier print -> main print button may appear again.
  s2.keys[0]!.go();
  expect(t.job.edits["came_out"]).toEqual([
    { print: "abababababab-1-0f3c", sheets: 1 },
    { print: "cdcdcdcdcdcd-2-1a2b", sheets: 0 },
  ]);
  const s3 = standOf(t.job);
  expect(s3.is).toBe("refused");
  const footNodes3 = all(foot(t.job, s3));
  expect(footNodes3.find((n) => n.props["data-press"] === "does:print")).toBeDefined();

  // Fallback when earlier entry lacks what/when/printer -> uses line fields.
  const fallbackLine: EffectLine = { ...line, thing: "paper-9", day: "2027-01-09", printer: "Desk", earlier: [{ print: "eeeeeeeeeeee-1-0001", sheets: 1 }] };
  Object.defineProperty(t.job, "line", { get: () => fallbackLine, configurable: true });
  t.job.edits = {};
  const sf = standOf(t.job);
  expect(sf.is).toBe("sheets");
  // Nothing is told of the earlier print: the page does not lend it the paper, day and printer of the new one.
  expect(sf.also).toEqual([]);
  b.desk.close();
});

test("K8.5 face.leaveWord overrides the label of the leave_out key", async () => {
  const hwFace: Face = { kind: "hw_k8", waits: () => false, input: () => ({ student: VEGA, homework: HW_KEY, day: TODAY }), leave: () => ({ what: "homework", object: `${VEGA}|${TODAY}` }), leaveWord: "no_homework" };
  const plainFace: Face = { kind: "pl_k8", waits: () => false, input: () => ({ student: VEGA, day: TODAY }), leave: () => ({ what: "report", object: `${VEGA}|${TODAY}` }) };
  const b1 = await bench({ faces: [hwFace] });
  const t1 = await b1.tool(VEGA, { student: VEGA, homework: HW_KEY, day: TODAY });
  expect(standOf(t1.job).keys.find((k) => k.id === "leave_out")?.text).toBe("No homework");
  b1.desk.settings.language = "ko";
  expect(standOf(t1.job).keys.find((k) => k.id === "leave_out")?.text).toBe("숙제 없음");
  b1.desk.close();

  const b2 = await bench({ faces: [plainFace] });
  const t2 = await b2.tool(VEGA, { student: VEGA, day: TODAY });
  expect(standOf(t2.job).keys.find((k) => k.id === "leave_out")?.text).toBe("Not this time");
  b2.desk.settings.language = "ko";
  expect(standOf(t2.job).keys.find((k) => k.id === "leave_out")?.text).toBe("이번에는 안 함");
  b2.desk.close();
});

test("K8.6 1 sheets uses singular in English and stays 1장 in Korean", async () => {
  const face: Face = { kind: "print", effects: ["print"], waits: () => false, input: () => null };
  const b = await bench({ faces: [face] });
  const t = await b.tool(VEGA, { subject: VEGA, day: TODAY, thing: "c-1" });
  const line: EffectLine = {
    effect: "e-s1", kind: "print", job: "print", subject: VEGA, thing: "c-1", day: TODAY,
    state: "uncertain", code: "", cancel_s: 0, ahead: 0, ask: "sheets",
    sheets_total: 2, stop_printer_first: false, printer: "bench",
  };
  Object.defineProperty(t.job, "line", { get: () => line, configurable: true });
  expect(standOf(t.job).keys.map((k) => k.text)).toEqual(["None came out", "1 sheet", "2 sheets"]);
  expect(b.desk.word("sheets_n", { n: 1 })).toBe("1 sheet");
  expect(b.desk.word("sheets_n", { n: 2 })).toBe("2 sheets");
  b.desk.settings.language = "ko";
  expect(standOf(t.job).keys.map((k) => k.text)).toEqual(["한 장도 안 나옴", "1장", "2장"]);
  expect(b.desk.word("sheets_n", { n: 1 })).toBe("1장");
  expect(b.desk.word("sheets_n", { n: 2 })).toBe("2장");
  b.desk.close();
});
