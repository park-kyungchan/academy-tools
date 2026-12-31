import { expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { PUPILS, TEACHER } from "../../contract/invented/class.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import { press as pressForm, type Press } from "../../contract/messages/press.ts";
import { NOTHING_READ } from "../../contract/invented/play.ts";
import { answerTo, fromPress } from "../../contract/store/from-press.ts";
import { Desk } from "../desk.ts";
import { freshStore, inventedBoard } from "../invented/make.ts";
import { findHeld } from "../model.ts";
import { InventedClass } from "../transport/invented.ts";

const wait = (ms = 25): Promise<void> => new Promise((r) => setTimeout(r, ms));
const settled = async (d: Desk): Promise<void> => { for (let i = 0; i < 60; i++) { await wait(10); if (!d.outbox.waiting.length) break; } await wait(10); };
const RIGEL3 = "attempt_item:lms:910000000003|3", RIGEL7 = "attempt_item:lms:910000000003|7", RIGEL_STEP = `section_state:${PUPILS.rigel.key}|ZZ01|12|1`;
const MIRA_OLD = `section_state:${PUPILS.mira.key}|ZZ01|11|2`, MIRA9 = "attempt_item:lms:910000000004|9", MIRA5 = "attempt_item:lms:910000000005|5";

async function open(device = madeUpDevice(), page = new InventedClass(inventedBoard(), () => { throw new Error("no job"); })) {
  const sent: Press[] = [], press = page.answer.bind(page);
  page.answer = (p) => { sent.push(pressForm.parse(p)); return press(p); };
  const desk = new Desk(page, device, () => {});
  await desk.open();
  const key = (word: string) => desk.keys().find((k) => k.word === word)!;
  const state = (o: string) => { const h = findHeld(desk.pupils(), o)?.held; return h ? { state: h.state, open: h.open } : null; };
  return { desk, page, sent, key, state, device };
}

test("B1 a verdict is two presses from the open board: the plate, the verdict", async () => {
  const { desk, sent, key, state } = await open();
  desk.take(RIGEL3); desk.press(key("done"));
  expect(state(RIGEL3)).toEqual({ state: "done", open: false }); // at once, before any answer
  await settled(desk);
  expect(sent.map((p) => p.do)).toEqual(["judge_item"]);
  expect(sent[0]).toMatchObject({ verdict: "done", solved_again: true, saw: { [RIGEL3]: expect.stringMatching(/.+/) } });
  expect(sent[0]!.do === "judge_item" && sent[0].decided.seen.map((s) => s.what)).toEqual(["item", "section", "item beside it"]);
  expect(desk.outbox.waiting.length).toBe(0);
  expect(state(RIGEL3)).toEqual({ state: "done", open: false }); // the row is gone, the plate still lies in its place
  desk.goPupil(PUPILS.rigel.key);
  expect(state(RIGEL3)).toBeNull();
});

test("B2 one press takes a verdict back, as a slip that nothing is learnt from; also before the first was answered", async () => {
  for (const early of [true, false]) {
    const { desk, sent, key, state } = await open();
    desk.take(MIRA_OLD); desk.press(key("checked_on_paper"));
    expect(state(MIRA9)).toEqual({ state: "checked_on_paper", open: false });
    if (!early) await settled(desk);
    desk.takeBack();
    expect([state(MIRA_OLD), state(MIRA9)]).toEqual([{ state: "open", open: true }, { state: "open", open: true }]);
    await settled(desk);
    expect(desk.asking()).toEqual([]);
    expect(sent[1]).toMatchObject({ do: "judge_section", verdict: "open", with_items: ["lms:910000000004|4", "lms:910000000004|9"], decided: { supersedes: `d-${sent[0]!.tap}`, correction: "typo" } });
    expect(desk.undoable()).toBeNull();
    // And again forward: the board does not name the item's decision, the answer does, and he is not asked.
    desk.take(MIRA9); desk.press(key("waived")); await settled(desk); await settled(desk);
    expect({ early, asking: desk.asking(), nine: state(MIRA9) }).toEqual({ early, asking: [], nine: { state: "waived", open: false } });
  }
});

test("B3 what the store would surely refuse is off, with the store's own word", async () => {
  const { desk, sent, key } = await open();
  desk.take(RIGEL_STEP);
  expect([key("done").off, key("done_no_working").off, key("waived").off, key("open").off]).toEqual(["items_open", "items_open", undefined, "nothing_changed"]);
  desk.press(key("done"));
  expect([desk.line?.word, sent.length]).toEqual(["items_open", 0]);
  desk.take(RIGEL3); desk.press(key("done")); desk.take(RIGEL_STEP);
  expect(key("done").off).toBe("answers_unmarked");
});

test("B4 a written answer is marked first, then the section can be done", async () => {
  const { desk, sent, key, state } = await open();
  desk.take(RIGEL7);
  expect(desk.keys().map((k) => k.word)).toEqual(["right", "wrong", "checked_on_paper", "assumed", "waived", "blank"]);
  // No row shows the test itself, so the first mark on it asks for its revision, and the page answers that alone; what he pressed meanwhile waits behind it.
  desk.press(key("right")); desk.take(RIGEL3); desk.press(key("done")); desk.take(RIGEL_STEP); desk.press(key("done"));
  await settled(desk);
  expect([sent.map((p) => p.do), state(RIGEL_STEP), desk.asking()]).toEqual([["mark_answers", "mark_answers", "judge_item", "judge_section"], { state: "done", open: false }, []]);
});

test("B5 a wrong mark: one press opens it again, the next one marks it", async () => {
  const { desk, sent, key, state } = await open();
  desk.take(RIGEL7); desk.press(key("right")); await settled(desk);
  desk.takeBack();
  expect([desk.hand, state(RIGEL7)?.state, key("wrong").word]).toEqual([RIGEL7, "ungraded", "wrong"]);
  desk.press(key("wrong")); await settled(desk);
  expect(sent.at(-1)).toMatchObject({ do: "mark_answers", correction: "typo" });
  expect([sent.length, state(RIGEL7), desk.asking()]).toEqual([3, { state: "open", open: true }, []]);
});

test("B6 no line: the presses count, stay on the device, and go in their order when it is back", async () => {
  const { desk, page, sent, key, state, device } = await open();
  page.setLine({ away: true });
  desk.take(RIGEL3); desk.press(key("done")); desk.take(MIRA_OLD); desk.press(key("waived")); desk.takeBack();
  await wait(60);
  expect([desk.outbox.waiting.length, desk.outbox.line, sent.length]).toEqual([3, false, 0]);
  expect(await device.taps.all()).toMatchObject({ here: true, taps: [{ do: "judge_item" }, { do: "judge_section" }, { do: "judge_section" }] });
  // The page is closed and opened again: the board shows what he pressed, and it still goes out.
  const second = new Desk(page, device, () => {});
  page.setLine({ away: false });
  await second.open(); await settled(second);
  expect(sent.map((p) => p.do).slice(0, 3)).toEqual(["judge_item", "judge_section", "judge_section"]);
  expect(findHeld(second.pupils(), RIGEL3)?.held.open ?? false).toBe(false);
  expect(await device.taps.all()).toEqual({ here: true, taps: [] });
  desk.close(); void state;
});

test("B7 another device was first: the plate asks, nothing is overwritten, one press settles it either way", async () => {
  for (const choice of ["keep_theirs", "take_mine"] as const) {
    const { desk, page, sent, key, state, device } = await open();
    page.otherFirst = true;
    desk.take(MIRA5); desk.press(key("done")); await settled(desk);
    expect(desk.asking().map((a) => [a.object, a.own.answer])).toMatchObject([[MIRA5, { is: "question", now: [{ label: "waived", device: "phone" }, {}] }]]);
    expect(await device.taps.all()).toMatchObject({ taps: [{ tap: sent[0]!.tap }] }); // it outlives a closed page until he has answered
    desk.settle(MIRA5, choice); await settled(desk);
    expect({ choice, state: state(MIRA5)?.state, asking: desk.asking(), sent: sent.length }).toEqual({ choice, state: choice === "take_mine" ? "done" : "waived", asking: [], sent: choice === "take_mine" ? 2 : 1 });
    expect(await device.taps.all()).toEqual({ here: true, taps: [] });
  }
});

test("B8 typing a number takes the plate of the present pupil; today's unit first, and the number again goes to the next", async () => {
  let now = 0;
  const desk = new Desk(new InventedClass(inventedBoard(), () => { throw new Error("no job"); }), madeUpDevice(), () => {}, () => now);
  await desk.open();
  desk.present = PUPILS.mira.key;
  desk.type("5"); expect(desk.hand).toBe(MIRA5);
  now += 2000; desk.type("9"); expect(desk.hand).toBe(MIRA9);
  now += 2000; desk.type("8"); expect([desk.hand, desk.line]).toEqual(["", { word: "no_such_item", fill: { n: "8" } }]);
  now += 100; desk.type("1"); expect(desk.digits).toBe("81");
  now += 2000; desk.type("1"); expect(desk.held()?.held.is === "item" && desk.held()!.unit.today).toBe(true);
});

test("B9 one press goes one level out, and the address opens the same place", async () => {
  const { desk } = await open();
  desk.goSection(PUPILS.mira.key, "ZZ01|11", "ZZ01|11|2");
  const address = desk.address();
  desk.out(); expect(desk.at).toEqual({ pupil: PUPILS.mira.key, unit: "ZZ01|11", section: "" });
  desk.out(); desk.out(); expect(desk.at).toEqual({ pupil: "", unit: "", section: "" });
  desk.goTo(address); expect(desk.at).toEqual({ pupil: PUPILS.mira.key, unit: "ZZ01|11", section: "ZZ01|11|2" });
});

/** Every press goes to the page's own class and to the store of the contract, which counts revisions in its own way. */
async function onBoth() {
  const { desk, page, key } = await open();
  const store = freshStore(), now = "2027-01-11T09:30:00Z", answers: PressAnswer[] = [], here = page.answer.bind(page);
  // The store counts revisions in its own way, so it is given its own for what the page saw.
  page.answer = (p) => {
    const saw = Object.fromEntries(Object.entries(p.saw).map(([k, r]) => [k, r === "" ? "" : store.get(k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1))?.revision ?? ""]));
    const made = fromPress(pressForm.parse({ ...p, saw }), { teacher: TEACHER, now, find: (t, k) => store.get(t, k), ...NOTHING_READ, ask: (fn, args) => store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null });
    answers.push(answerTo(p.tap, made.ok ? store.batch(made.batch, now) : made, 1));
    return here(p);
  };
  return { desk, key, store, answers };
}
/** From a mark that is right to the last verdict: seven presses. */
async function goesOn({ desk, key }: Awaited<ReturnType<typeof onBoth>>): Promise<void> {
  desk.take(RIGEL3); desk.press(key("done")); desk.takeBack(); desk.take(RIGEL3); desk.press(key("done_no_working"));
  desk.take(RIGEL_STEP); desk.press(key("done")); await settled(desk);
  desk.take(MIRA_OLD); desk.press(key("checked_on_paper")); desk.takeBack(); desk.take(MIRA_OLD); desk.press(key("assumed")); await settled(desk);
}
/** The first mark on a test: no row of the board shows its revision. The question brings it, and he hears nothing of it. */
const ITS_TEST = "question changed_since";
test("B10 every press the board makes is taken by the contract's own store", async () => {
  const both = await onBoth(), { desk, key, store, answers } = both;
  desk.take(RIGEL7); desk.press(key("right"));
  await goesOn(both);
  expect(answers.map((a) => a.is + ("code" in a ? ` ${a.code}` : ""))).toEqual([ITS_TEST, ...Array(8).fill("kept")]);
  expect(store.get("sitting", "lms:910000000003")?.props).toMatchObject({ grading: "graded", items_wrong: 1 });
});
test("B10 a mark that he takes back names the one it corrects, with a reason (contract R42)", async () => {
  const both = await onBoth(), { desk, key, store, answers } = both;
  desk.take(RIGEL7); desk.press(key("wrong")); await settled(desk); desk.takeBack(); desk.press(key("right"));
  await goesOn(both);
  expect(answers.map((a) => a.is + ("code" in a ? ` ${a.code}` : ""))).toEqual([ITS_TEST, ...Array(9).fill("kept")]);
  expect(store.get("sitting", "lms:910000000003")?.props).toMatchObject({ grading: "graded", items_wrong: 1 });
});
