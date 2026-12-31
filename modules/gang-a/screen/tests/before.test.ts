/** The work from before his time, on the contract's own store: what `sql_board` marks, and what the page makes of it. */
import { expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import type { StoreAction } from "../../contract/effect/store.ts";
import { itemKey, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { answerKey, sectionStateKey, storeRef as ref } from "../../contract/keys.ts";
import type { Board, BookUnit, PressAnswer } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { NOTHING_READ } from "../../contract/invented/play.ts";
import { answerTo, fromPress } from "../../contract/store/from-press.ts";
import type { MemoryStore } from "../../contract/store/memory.ts";
import { Desk } from "../desk.ts";
import type { Node0 } from "../dom.ts";
import { freshStore, inventedBoard, rowsOf } from "../invented/make.ts";
import { layoutOf } from "../layout.ts";
import { beforeOf, findHeld, stopOf } from "../model.ts";
import { InventedClass, NOTHING_BESIDE } from "../transport/invented.ts";
import { deck } from "../views/deck.ts";
import { lane } from "../views/lane.ts";
import { pupilPage } from "../views/pupil.ts";
import { list } from "../views/rest.ts";

const MIRA = PUPILS.mira.key, who = ref("student", MIRA);
/** Mira came on 2026-10-05. Two sections whole from before, one old answer in a section she worked on since, one without a place. */
const OLD: readonly [sitting: string, section: string, on: string, numbers: readonly number[]][] = [
  ["lms:910000000091", "ZZ01|11|1", "2026-09-01", [2, 3, 8]], ["lms:910000000092", "ZZ01|21|1", "2026-10-04", [1]], ["lms:910000000093", "ZZ01|11|2", "2026-09-20", [6]], ["lms:910000000094", "", "2026-09-21", [1]],
];
function store(): MemoryStore {
  const s = freshStore(), act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters });
  const actions = OLD.flatMap(([key, section, on, numbers]) => [
    act("record_sitting", { this: ref("sitting", key), student: who, label: "Old", kind: "section", source: "lms", ...(section ? { section: ref("book_unit", section) } : {}), date_state: "known", taken_on: on, read_at: SEED_TIME, try_state: "unknown", items_total: 10, items_wrong: numbers.length, grading: "graded" }),
    ...numbers.map((n) => act("record_answer", { this: ref("attempt_item", answerKey(key, n)), student: who, sitting: ref("sitting", key), item: ref("item", itemKey(n)), ...(section ? { section: ref("book_unit", section) } : {}), number: n, label: String(n), result: "wrong", try_state: "unknown", help: "unknown", grading: "graded", opened_on: on })),
  ]);
  for (const [, section, on] of OLD.slice(0, 2)) actions.push(act("open_section", { this: ref("section_state", sectionStateKey(MIRA, section)), student: who, section: ref("book_unit", section), since_on: on }));
  const a = s.batch({ request_id: "seed-before", actions: actions.map((x, i) => ({ ...x, request_id: String(i + 1) })) }, SEED_TIME);
  if (!a.ok) throw new Error(JSON.stringify(a));
  return s;
}
/** The page's other side: every press goes into the store by the contract's own way, every board is the store's answer. */
class Kept extends InventedClass {
  readonly sent: Press[] = [];
  constructor(readonly store: MemoryStore) { super(inventedBoard(), () => { throw new Error("no job"); }); }
  override board(part: 1 | 2): Promise<Board> { return Promise.resolve({ seq: this.sent.length, day: TODAY, part, read_at: SEED_TIME, rows: structuredClone(rowsOf(this.store, part)), ...NOTHING_BESIDE, effects_waiting: 0, store: "here", lms: "here" }); }
  override book(e: string): Promise<BookUnit[]> { return Promise.resolve(this.from.books[e] ?? []); }
  override answer(p: Press): PressAnswer {
    this.sent.push(p);
    const now = "2027-01-11T09:30:00Z", made = fromPress(p, { teacher: TEACHER, now, find: (t, k) => this.store.get(t, k), ...NOTHING_READ, ask: (fn, args) => this.store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null });
    return answerTo(p.tap, made.ok ? this.store.batch(made.batch, now) : made, 1);
  }
}
const open = async (): Promise<{ desk: Desk; page: Kept }> => { const page = new Kept(store()), desk = new Desk(page, madeUpDevice(), () => {}); await desk.open(); return { desk, page }; };
const settled = async (d: Desk): Promise<void> => { for (let i = 0; i < 100 && (i === 0 || d.outbox.count); i++) await new Promise((r) => setTimeout(r, 10)); expect(d.outbox.count).toBe(0); };
const mira = (d: Desk) => d.pupils().find((p) => p.key === MIRA)!;
const press = (d: Desk, word: string): void => d.press(d.keys().find((k) => k.word === word)!);
const all = (n: unknown): Node0[] => (Array.isArray(n) ? n.flatMap(all) : typeof n === "object" && n !== null && "tag" in n ? [n as Node0, ...all((n as Node0).children)] : []);
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join(" ") : typeof n === "string" ? n : typeof n === "object" && n !== null && "children" in n ? text((n as Node0).children) : "");
const early = (s: MemoryStore): string[] => (rowsOf(s, 1) as BoardRow[]).filter((r) => r.student === MIRA && r.early).map((r) => `${r.part} ${r.key}`).sort();
const ALL = "before:" + MIRA, THREE = "attempt_item:lms:910000000091|3";

test("E1 the store marks what was open before her first day with him, and nothing of his own time", () => {
  const s = store();
  expect(early(s)).toEqual(["item lms:910000000091|2", "item lms:910000000091|3", "item lms:910000000091|8", "item lms:910000000092|1", "item lms:910000000093|6", "item lms:910000000094|1", `section ${MIRA}|ZZ01|11|1`, `section ${MIRA}|ZZ01|21|1`]);
});

test("E2 they stand as one plate with their number; what is of his time stays as it was: count, days, ball and plates", async () => {
  const { desk } = await open(), plain = new Desk(new InventedClass(inventedBoard(), () => { throw new Error(); }), madeUpDevice(), () => {});
  await plain.open();
  const p = mira(desk), was = mira(plain), own = (x: typeof p) => x.units.map((u) => [u.key, u.count, u.days, u.open, u.sections.map((s) => [s.key, s.open, s.items.map((i) => i.object)])]);
  expect(p.before).toBe(6);
  expect([own(p).filter(([k]) => k !== "other"), p.count, p.days, stopOf(p)]).toEqual([own(was), was.count, was.days, stopOf(was)]);
  for (const width of [1280, 1920]) {
    const l = layoutOf({ width, height: 800, fold: "unknown" }, { text_px: 18, parts_scale: 1, pupils: 3 }), drawn = all(lane(desk, p, l, "#ffffff", true)), plates = drawn.filter((n) => String(n.props["data-press"]).startsWith("before:"));
    expect(plates.map((n) => [text(n).replace(/\s+/g, " ").trim(), n.props["aria-label"]])).toEqual([["Before your time, end not known 6", "Before your time, end not known: 6 open"]]);
    expect(drawn.filter((n) => String(n.props["data-press"]).includes("9100000000 9".replace(" ", ""))).length).toBe(0);
  }
  // Also on a phone and in the list, once each.
  desk.goPupil(MIRA);
  const phone = layoutOf({ width: 360, height: 880, fold: "unknown" }, { text_px: 18, parts_scale: 1, pupils: 3 });
  for (const drawn of [pupilPage(desk, mira(desk), phone, "#ffffff"), list(desk, [mira(desk)])]) expect(all(drawn).filter((n) => n.props["data-press"] === ALL).length).toBe(1);
  expect(await inventedAlone()).toBe(0);
});
/** The invented class itself has none, so nothing of it changes. */
const inventedAlone = async (): Promise<number> => { const d = new Desk(new InventedClass(inventedBoard(), () => { throw new Error(); }), madeUpDevice(), () => {}); await d.open(); return [1, 2].flatMap((part) => { d.goPart(part as 1 | 2); return d.pupils(); }).reduce((n, p) => n + p.before, 0); };

test("E3 he opens the plate and finds each where it lies in the book; one alone can be settled, or said to be truly open", async () => {
  const { desk, page } = await open();
  desk.goUnit(MIRA, "before");
  expect(desk.address()).toBe(`1/${MIRA}/before`);
  expect(beforeOf(mira(desk)).flatMap((u) => u.sections.map((s) => [s.key, s.items.map((i) => i.number)]))).toEqual([["ZZ01|11|1", [2, 3, 8]], ["ZZ01|11|2", [6]], ["ZZ01|21|1", [1]], ["other", [1]]]);
  const drawn = all(pupilPage(desk, mira(desk), layoutOf({ width: 1280, height: 800, fold: "unknown" }, { text_px: 18, parts_scale: 1, pupils: 3 }), "#ffffff"));
  expect(OLD.flatMap(([k, , , n]) => n.map((x) => `attempt_item:${k}|${x}`)).filter((o) => !drawn.some((n) => n.props["data-press"] === o))).toEqual([]);
  // A number typed here is one of these.
  desk.present = MIRA; desk.type("3");
  expect([desk.hand, desk.at.unit]).toEqual([THREE, "before"]);
  press(desk, "done"); await settled(desk);
  expect(page.sent.at(-1)).toMatchObject({ do: "judge_item", verdict: "done", attempt_item: "lms:910000000091|3" });
  expect([mira(desk).before, early(page.store).includes("item lms:910000000091|3")]).toEqual([5, false]);
  // "Open", pressed by him, is his word: from now on it is a plate like any other.
  expect(desk.keys().every((k) => !k.off)).toBe(true);
  desk.take("attempt_item:lms:910000000093|6"); press(desk, "waived"); await settled(desk); await desk.reload();
  expect(findHeld([mira(desk)], "attempt_item:lms:910000000093|6")).toBeNull();
  desk.close();
});

test("E4 all at once: only what is true of all may be said, each section with its answers in one press, his own time untouched", async () => {
  const { desk, page } = await open(), own = mira(desk).count;
  desk.take(ALL);
  expect(text(deck(desk, layoutOf({ width: 1280, height: 800, fold: "unknown" }, { text_px: 18, parts_scale: 1, pupils: 3 })))).toContain("All 6 : Before your time, end not known".replace(" :", ":"));
  expect(desk.keys().filter((k) => !k.off).map((k) => k.word)).toEqual(["checked_on_paper", "waived"]);
  press(desk, "done");
  expect([desk.line?.word, page.sent.length]).toEqual(["one_by_one", 0]);
  press(desk, "waived");
  expect([mira(desk).before, mira(desk).count, desk.hand]).toEqual([0, own, ""]); // at once
  await settled(desk);
  expect(page.sent.map((p) => (p.do === "judge_section" ? [p.section_state.slice(MIRA.length + 1), p.with_items.length] : p.do === "judge_item" ? p.attempt_item : p.do))).toEqual([["ZZ01|11|1", 3], "lms:910000000093|6", ["ZZ01|21|1", 1], "lms:910000000094|1"]);
  expect([early(page.store), desk.asking()]).toEqual([[], []]);
  await desk.reload();
  expect([mira(desk).before, mira(desk).count]).toEqual([0, own]);
  desk.close();
});

test("E5 one press takes all of it back, before or after the answer and also from another page: it is one plate again, not six open ones", async () => {
  for (const when of ["at once", "answered", "gone from the board"] as const) {
    const { desk, page } = await open(), own = mira(desk).count, was = early(page.store);
    desk.take(ALL); press(desk, "checked_on_paper");
    if (when !== "at once") await settled(desk);
    if (when === "gone from the board") { await desk.reload(); desk.goPupil(PUPILS.vega.key); desk.goPart(1); }
    expect(desk.undoable()?.all?.length).toBe(4);
    desk.takeBack(); await settled(desk);
    expect({ when, asking: desk.asking(), store: early(page.store) }).toEqual({ when, asking: [], store: was });
    if (when !== "gone from the board") expect([mira(desk).before, mira(desk).count]).toEqual([6, own]);
    await desk.reload();
    expect({ when, before: mira(desk).before, count: mira(desk).count, undo: desk.undoable() }).toEqual({ when, before: 6, count: own, undo: null });
    desk.close();
  }
});

test("E6 one of them called open by him is no longer of before his time", async () => {
  const { desk, page } = await open(), own = mira(desk).count;
  desk.take(THREE); press(desk, "assumed"); await settled(desk); await desk.reload();
  desk.take(THREE); press(desk, "open"); await settled(desk); await desk.reload();
  expect([early(page.store).includes("item lms:910000000091|3"), mira(desk).before, mira(desk).count]).toEqual([false, 5, own + 1]);
  // And the rest of its section is now settled answer by answer.
  desk.take(ALL); press(desk, "waived"); await settled(desk);
  expect(page.sent.filter((p) => p.do === "judge_section").length).toBe(1);
  expect([mira(desk).before, mira(desk).count]).toEqual([0, own + 1]);
  desk.close();
});
