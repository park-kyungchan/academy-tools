/**
 * What the page says it saw (contract R23). A press that forgets an object is a question he does not understand, and whoever is asked
 * needlessly learns to press "take mine" unread. So every form of press is tried here, and every way in which the board makes one.
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { DAY, timeAt } from "../../contract/invented/day.ts";
import { NOTHING_READ } from "../../contract/invented/play.ts";
import type { Board, PressAnswer } from "../../contract/messages/api.ts";
import { press as pressForm, PRESS_NAMES, type Press, type PressName } from "../../contract/messages/press.ts";
import { EFFECT_KINDS } from "../../contract/vocabulary.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { answerTo, fromPress, whatStandsThere } from "../../contract/store/from-press.ts";
import { Desk } from "../desk.ts";
import type { Node0 } from "../dom.ts";
import { freshStore, inventedBoard, rowsOf } from "../invented/make.ts";
import { objectOf } from "../model.ts";
import { AT_ONCE } from "../outbox.ts";
import { InventedClass, NOTHING_BESIDE } from "../transport/invented.ts";
import { question } from "../views/rest.ts";

const noJob = (): never => { throw new Error("no job here"); }, NOW = "2027-01-11T09:30:00Z";
const wait = (ms = 10): Promise<void> => new Promise((r) => setTimeout(r, ms));
const settled = async (d: Desk): Promise<void> => { for (let i = 0; i < 200 && (i === 0 || d.outbox.count); i++) await wait(); expect(d.outbox.count).toBe(0); };
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join(" ") : typeof n === "string" ? n : typeof n === "object" && n !== null && "children" in n ? text((n as Node0).children) : "");
const MIRA = PUPILS.mira.key, VEGA = PUPILS.vega.key;
const RIGEL3 = "attempt_item:lms:910000000003|3", RIGEL7 = "attempt_item:lms:910000000003|7", MIRA_OLD = `section_state:${MIRA}|ZZ01|11|2`, MIRA4 = "attempt_item:lms:910000000004|4", MIRA9 = "attempt_item:lms:910000000004|9";

/** The page's other side is the contract's own store, asked and answered as the service does it. No row comes by itself. */
class Real extends InventedClass {
  readonly sent: Press[] = []; readonly answers: PressAnswer[] = [];
  constructor(readonly store = freshStore()) { super(inventedBoard(), noJob); }
  override board(part: 1 | 2): Promise<Board> { return Promise.resolve({ seq: this.answers.length, day: TODAY, part, read_at: SEED_TIME, rows: structuredClone(rowsOf(this.store, part)), ...NOTHING_BESIDE, effects_waiting: 0, store: "here", lms: "here" }); }
  keep(p: Press): PressAnswer {
    const c = { teacher: TEACHER, now: NOW, ...NOTHING_READ, find: (t: string, k: string) => this.store.get(t, k), ask: (fn: string, args: Readonly<Record<string, unknown>>) => this.store.fn(fn, args), ruleOf: (k: string) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null };
    const made = fromPress(pressForm.parse(p), c), said = made.ok ? this.store.batch(made.batch, NOW) : made, a = answerTo(p.tap, said, this.answers.length + 1);
    return a.is === "question" ? answerTo(p.tap, said, this.answers.length + 1, whatStandsThere(p, c, null)) : a;
  }
  override answer(p: Press): PressAnswer { this.sent.push(p); const a = this.keep(p); this.answers.push(a); return a; }
  revision(o: string): string { return this.store.get(o.slice(0, o.indexOf(":")), o.slice(o.indexOf(":") + 1))?.revision ?? ""; }
  said(): string[] { return this.answers.map((a) => a.is + ("code" in a ? ` ${a.code}` : "")); }
}
async function open(page = new Real(), device = madeUpDevice()) {
  const desk = new Desk(page, device, () => {});
  await desk.open();
  return { desk, page, device, judge: (o: string, word: string) => { desk.hand = ""; desk.take(o); desk.press(desk.keys().find((k) => k.word === word)!); } };
}

/** By hand and not by `writesOver`: when the contract lets a press write over something more, somebody must say so here. */
type Of<N extends PressName> = Extract<Press, { do: N }>;
const OVER: { [N in PressName]?: (p: Of<N>) => string[] } = {
  judge_item: (p) => [`attempt_item:${p.attempt_item}`], judge_section: (p) => [`section_state:${p.section_state}`, ...p.with_items.map((k) => `attempt_item:${k}`)],
  choose_clinic: (p) => (p.decided.supersedes?.startsWith("d-") ? [`paper:p-${p.decided.supersedes.slice(2)}`] : []), choose_next: (p) => [`student_book:${p.student_book}`], choose_exam_items: (p) => [`paper:${p.paper}`],
  adopt_standard: (p) => [`standard:${p.standard}`], retire_standard: (p) => [`standard:${p.standard}`], check_homework: (p) => [`homework:${p.homework}`], uncheck_homework: (p) => [`homework:${p.homework}`],
  write_record: (p) => [`lesson_record:${p.student}|${p.day}`], not_here: (p) => [`lesson_record:${p.student}|${p.day}`, ...(p.homework ? [`homework:${p.homework}`] : [])],
  mark_answers: (p) => [`sitting:${p.sitting}`, ...p.answers.map((a) => `attempt_item:${a.attempt_item}`)],
  ask_stuck: (p) => [`stuck_point:${p.stuck_point}`], close_stuck: (p) => [`stuck_point:${p.stuck_point}`], take_out: (p) => [`paper:${p.paper}`], call_marked: (p) => [`paper:${p.paper}`],
  leave_out: (p) => [`left_out:${p.what}|${p.object}`, ...(p.what === "paper" ? [`paper:${p.object}`] : [])], reminded: (p) => [`reminder:${p.reminder}`], mark_read: (p) => [`${p.what}:${p.key}`], keep_photo: (p) => [`photo:${p.digest}`],
  keep_counselling: (p) => [`counseling:${p.student}|${p.day}`, ...p.closes.map((k) => `reminder:${k}`)], write_cism: (p) => [`cism_week:${TEACHER}|${p.week}`], keep_there: (p) => [`${p.what}:${p.object}`],
  end_book: (p) => [`student_book:${p.student_book}`], begin_book: (p) => (p.edition ? [`student_book:${p.student}|${p.edition}`] : []), unbegin_book: (p) => [`student_book:${p.student_book}`], set_book_role: (p) => [`student_book:${p.student_book}`], check_book_report: (p) => [`book_report:${p.student_book}`], move_book_report: (p) => [`book_report:${p.book_report}`], set_exam_slot: (p) => [`exam_slot:${p.paper}|${p.number}`, `paper:${p.paper}`],
  take_in: (p) => (p.student ? [`student:${p.student}`] : []), join_class: (p) => [`student:${p.student}`, ...(p.ends ? [`enrollment:${p.ends}`] : [])], end_class: (p) => [`enrollment:${p.enrollment}`], stay_in_class: (p) => [`enrollment:${p.enrollment}`], end_exception: (p) => [`standard_exception:${p.exception}`],
  set_exception: (p) => (p.replaces ? [`standard_exception:${p.replaces}`] : []),
  set_day: (p) => [`calendar_day:${p.day}|${p.student ?? "all"}`], name_first: (p) => [`effect_gate:${p.kind}`], open_kind: (p) => [`effect_gate:${p.kind}`], see_stray: (p) => [`stray_effect:${p.stray}`], see_restore: (p) => [`store_restore:${p.restore}`], start_rule: (p) => [`proposing_rule:${p.rule.split("@")[0]}`],
};
/** They add an object, and an effect is changed by its machine, which the press names. */
const ADDS: readonly PressName[] = [
  "set_homework", "approve_text", "request_effect", "cancel", "still_yes", "his_word", "count_sheets", "mark_paper", "note_stuck", "keep_note", "record_outcome", "keep_step", "take_test", "remind", "begin_exam",
];

test("R23 every form of press leaves the page with each object that it writes over, at the revision that stands on the page, and \"\" for one that does not", async () => {
  expect([...Object.keys(OVER), ...ADDS].sort()).toEqual([...PRESS_NAMES].sort());
  const presses = DAY.flatMap((s) => (s.by === "teacher" ? [{ ...s.press, at: timeAt(s.min), saw: {} } as unknown as Press] : [])).filter((p, i, l) => l.findIndex((q) => q.tap === p.tap) === i);
  // On the invented day the time that ends is one that began on it, which no board of the morning shows.
  const ends = inventedBoard().rows[1].find((r) => r.part === "class" && r.student === VEGA)!.key;
  presses.push({ do: "join_class", tap: "tap-other-days", at: NOW, device: "pc", saw: {}, student: VEGA, ends, class_label: "Part 1", part: 1, weekdays: ["wed"], from_on: "2027-02-01" });
  // The board shows a record for each day that is written, and a gate for each kind.
  const page = new InventedClass(inventedBoard(), noJob), records = [...new Set(presses.flatMap((p) => (p.do === "write_record" || p.do === "not_here" ? [`${p.student}|${p.day}`] : [])))], board = page.board.bind(page);
  const row = (key: string): BoardRow => ({ part: "record", student: key.slice(0, key.indexOf("|")), key, revision: `record ${key}`, about: "", label: "", state: "draft", kind: "", day: TODAY, n: 1, text: "", early: 0, copied: 0, was: "" });
  page.board = async (part) => { const b = await board(part); return { ...b, rows: [...b.rows, ...(part === 1 ? records.map(row) : [])], gates: EFFECT_KINDS.map((kind) => ({ kind, revision: `gate ${kind}`, state: "locked", subject: "", confirmed: 0 })) }; };
  const sent: Press[] = [], kept = (p: Press): PressAnswer => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: 0, revisions: {} }; };
  page.press = (p) => Promise.resolve(kept(p)); page.outbox = (l) => Promise.resolve(l.map(kept));
  const { desk } = await open(page as Real), stands = new Map<string, string>();
  for (const part of [1, 2] as const) { const b = await page.board(part); for (const r of b.rows) stands.set(objectOf(r), r.revision); for (const g of b.gates) stands.set(`effect_gate:${g.kind}`, g.revision); }
  for (const p of presses) desk.give(p);
  await settled(desk);
  const known = new Set<string>();
  for (const p of presses) {
    const over = (OVER[p.do] as ((p: Press) => string[]) | undefined)?.(p) ?? [], saw = sent.find((s) => s.tap === p.tap)!.saw;
    expect({ do: p.do, tap: p.tap, saw }).toEqual({ do: p.do, tap: p.tap, saw: Object.fromEntries(over.map((o) => [o, stands.get(o) ?? ""])) });
    for (const o of over) if (stands.has(o)) known.add(o.slice(0, o.indexOf(":")));
  }
  // Each kind of object that a board can show was met there, so that "" everywhere would not pass.
  expect([...known].sort()).toEqual(["attempt_item", "effect_gate", "enrollment", "field_note", "homework", "lesson_record", "reminder", "section_state", "stuck_point", "student", "student_book"]);
  desk.close();
});

test("R23 there is one way out of the page, and it names them", () => {
  const dir = join(import.meta.dir, ".."), files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.startsWith("tests/")), all = files.map((f) => [f, readFileSync(join(dir, f), "utf8")] as const);
  expect(all.flatMap(([f, t]) => [...t.matchAll(/outbox\.add\(.*$/gm)].map((m) => `${f}: ${m[0]}`))).toEqual(["desk.ts: outbox.add(this.#whole(p), holds);"]);
  expect(all.filter(([f, t]) => /transport\.(press|outbox)\(/.test(t) && f !== "outbox.ts").map(([f]) => f)).toEqual([]);
});

test("R23 every way in which the board makes a press names what it judges and what it takes along, and his own words ask him nothing", async () => {
  for (const line of ["here", "away"] as const) {
    const { desk, page, judge } = await open();
    if (line === "away") page.setLine({ away: true });
    const next = async (): Promise<void> => { if (line === "here") await settled(desk); };
    judge(RIGEL7, "right"); await next();
    judge(RIGEL3, "done"); await next(); desk.takeBack(); await next(); judge(RIGEL3, "done_no_working"); await next();
    judge(MIRA_OLD, "checked_on_paper"); await next(); desk.takeBack(); await next(); judge(MIRA_OLD, "waived"); await next(); desk.takeBack(); await next();
    judge(MIRA9, "assumed"); await next(); judge(MIRA_OLD, "waived"); await next();
    page.setLine({ away: false }); desk.outbox.wake();
    await settled(desk);
    // The board does not name the decision of an answer; the first question about MIRA9 supplies it, and the page answers that by itself.
    // Nor does it show the revision of a test: the first mark on it brings that, and the page answers this one by itself too.
    const asked = page.answers.flatMap((a, i) => (a.is === "kept" ? [] : [a.is === "question" && page.sent[i]!.do === "mark_answers" ? `its test: ${a.now.filter((n) => n.revision !== page.sent[i]!.saw[n.object]).map((n) => n.object)}` : a.is + ("code" in a ? ` ${a.code}` : "")]));
    expect({ line, asked: asked.filter((a) => a !== "question judged_since"), asking: desk.asking() }).toEqual({ line, asked: ["its test: sitting:lms:910000000003"], asking: [] });
    expect(asked.length).toBeLessThan(3);
    expect([MIRA_OLD, MIRA4, MIRA9].map((o) => page.store.get(o.slice(0, o.indexOf(":")), o.slice(o.indexOf(":") + 1))!.props["state"])).toEqual(["waived", "waived", "waived"]);
    for (const p of page.sent) {
      const judged = p.do === "judge_section" ? [`section_state:${p.section_state}`, ...p.with_items.map((k) => `attempt_item:${k}`)] : p.do === "judge_item" ? [`attempt_item:${p.attempt_item}`] : p.do === "mark_answers" ? [`sitting:${p.sitting}`, ...p.answers.map((a) => `attempt_item:${a.attempt_item}`)] : [];
      expect({ do: p.do, names: Object.keys(p.saw).sort() }).toEqual({ do: p.do, names: judged.sort() });
      // All of these stood on the board, so none was "not there", but for a test, which no row shows.
      expect(Object.entries(p.saw).filter(([o, r]) => r === "" && !o.startsWith("sitting:"))).toEqual([]);
    }
    desk.close();
  }
});

test("R23 his later press on the same thing rests on his earlier one: over two calls, while the first is on its way, and after the page was opened again", async () => {
  // More than go in one call, each correcting the one before it.
  const a = await open();
  a.page.setLine({ away: true });
  for (let i = 0; i < AT_ONCE; i++) { a.judge(RIGEL3, "done"); a.desk.takeBack(); }
  a.page.setLine({ away: false });
  await settled(a.desk);
  expect([a.page.said(), a.desk.asking()]).toEqual([Array(2 * AT_ONCE).fill("kept"), []]);
  a.desk.close();
  // The answer to the first is not here yet when he presses again.
  const b = await open();
  b.page.setLine({ slow: 60 });
  b.judge(MIRA_OLD, "waived"); await wait(20); b.desk.takeBack(); b.judge(MIRA_OLD, "checked_on_paper");
  await settled(b.desk);
  expect([b.page.said(), b.desk.asking()]).toEqual([Array(3).fill("kept"), []]);
  b.desk.close();
  // Closed before anything went out.
  const c = await open();
  c.page.setLine({ away: true });
  c.judge(MIRA_OLD, "waived"); c.desk.takeBack(); await wait(20); c.desk.close();
  c.page.setLine({ away: false });
  const again = await open(c.page, c.device);
  await settled(again.desk);
  expect([c.page.said(), again.desk.asking()]).toEqual([["kept", "kept"], []]);
  again.desk.close();
});

const write = (tap: string, more: string): Press => ({ do: "write_record", tap, at: NOW, device: "pc", saw: {}, student: VEGA, day: TODAY, text: { progress: more } });
test("R23 a second text rests on the first one of his, also when no row has brought it; one of another device is a question that holds both", async () => {
  for (const offline of [false, true]) {
    const { desk, page } = await open(), record = `lesson_record:${VEGA}|${TODAY}`;
    page.setLine({ away: offline });
    desk.give(write("tap-text-one", "step 1")); if (!offline) await settled(desk);
    desk.give(write("tap-text-two", "step 1 and 2"));
    page.setLine({ away: false }); desk.outbox.wake();
    await settled(desk);
    expect({ offline, said: page.said(), text: page.store.get("lesson_record", `${VEGA}|${TODAY}`)!.props["progress"] }).toEqual({ offline, said: ["kept", "kept"], text: "step 1 and 2" });
    expect(page.sent.map((p) => p.saw[record] === "")).toEqual([true, false]);
    // The phone writes; this page has not heard of it.
    expect(page.keep({ ...write("tap-text-phone", "written on the phone"), device: "phone", saw: { [record]: page.revision(record) } }).is).toBe("kept");
    desk.give(write("tap-text-three", "step 3")); await settled(desk);
    expect(desk.said.get("tap-text-three")).toMatchObject({ how: "question", press: { text: { progress: "step 3" } }, answer: { code: "changed_since", now: [{ object: record, fields: { progress: "written on the phone" } }] } });
    expect(page.store.get("lesson_record", `${VEGA}|${TODAY}`)!.props["progress"]).toBe("written on the phone");
    desk.close();
  }
});

test("R23 (a) the phone called one answer done, the page still shows it open and checks the whole section: he is told which one, and nothing is lost before he chooses", async () => {
  for (const choice of ["keep_theirs", "take_mine"] as const) {
    const { desk, page, judge } = await open(), key = MIRA4.slice(MIRA4.indexOf(":") + 1);
    const phone = await open(new Real(page.store));
    phone.judge(MIRA4, "done"); await settled(phone.desk); phone.desk.close();
    const state = (o: string): unknown => page.store.get(o.slice(0, o.indexOf(":")), o.slice(o.indexOf(":") + 1))!.props["state"];
    judge(MIRA_OLD, "checked_on_paper"); await settled(desk);
    expect([page.said(), state(MIRA4), state(MIRA_OLD), state(MIRA9)]).toEqual([["question changed_since"], "done", "open", "open"]);
    // It hangs on the section he judged, and names the answer and the word that stands.
    expect(desk.asking().map((a) => a.object)).toEqual([MIRA_OLD]);
    const card = text(question(desk, MIRA_OLD, desk.asking()[0]!.own));
    expect(card).toContain(`There now: ${desk.thingOf(MIRA4)}: Done`); expect(desk.thingOf(MIRA4)).toContain("4"); expect(card).not.toContain(desk.thingOf(MIRA9));
    desk.settle(MIRA_OLD, choice); await settled(desk);
    expect({ choice, four: state(MIRA4), section: state(MIRA_OLD), asking: desk.asking() }).toEqual({ choice, four: choice === "take_mine" ? "checked_on_paper" : "done", section: choice === "take_mine" ? "checked_on_paper" : "open", asking: [] });
    if (choice === "take_mine") expect(page.sent.at(-1)).toMatchObject({ do: "judge_section", saw: { [MIRA_OLD]: expect.any(String), [MIRA4]: expect.any(String) }, with_items: expect.arrayContaining([key]) });
    desk.close();
  }
});
