/** What review round 1 of #369 found in the frame: nothing is called kept that the store never took, and nothing goes out later by itself. */
import { expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { HOMEWORK, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { recordKey } from "../../contract/keys.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { Desk } from "../desk.ts";
import { h, patch } from "../dom.ts";
import { exampleOf } from "../faces.ts";
import { inventedBoard } from "../invented/make.ts";
import star from "../invented/star-map/face.ts";
import { starMap } from "../invented/star-map/kind.ts";
import { CHAIN_MS } from "../job.ts";
import { press as pressForm, type Press } from "../../contract/messages/press.ts";
import sheetFace from "../invented/sky-sheet/face.ts";
import { skySheet } from "../invented/sky-sheet/kind.ts";
import { Outbox } from "../outbox.ts";
import { InventedClass } from "../transport/invented.ts";
import { pad, type Run } from "../views/pad.ts";
import { all, bench, until, wait } from "./jobs/open.ts";
import { Page } from "../page.ts";
import { SmallPage } from "./small-dom.ts";

const VEGA = PUPILS.vega.key, INPUT = { student: VEGA, day: TODAY }, BOTH = "does:star_map.both";
const asks = (tap: string): PressAnswer => ({ is: "question", tap, code: "changed_since", now: [{ object: `homework:${HOMEWORK.vega}`, revision: "r9", label: "checked", at: "2027-01-11T09:30:00Z", device: "phone" }], choices: ["keep_theirs", "take_mine"] });

// ---- p60 ----------------------------------------------------------------------------------------------------------

for (const how of ["question", "refused"] as const) test(`an absence that the store answered with "${how}" is no absence once he has closed the word`, async () => {
  const b = await bench(), vega = b.desk.pupils().find((p) => p.key === VEGA)!;
  b.page.press = (p) => Promise.resolve(how === "question" ? asks(p.tap) : { is: "refused", tap: p.tap, code: "conflict" });
  b.desk.notHere(vega, "ill");
  expect(b.desk.absenceOf(VEGA)).toEqual({ reason: "ill", how: "waiting" });
  await until(() => b.desk.unsettled().length === 1);
  expect(b.desk.absenceOf(VEGA)).toBeNull();
  b.desk.nod(b.desk.unsettled()[0]!.press.tap);
  expect(b.desk.absenceOf(VEGA)).toBeNull();
  b.desk.leave("homework", HOMEWORK.vega, VEGA, true);
  await until(() => b.desk.unsettled().length === 1);
  b.desk.nod(b.desk.unsettled()[0]!.press.tap);
  expect(b.desk.isLeft("homework", HOMEWORK.vega)).toBe(false);
  b.desk.close();
});

test("a kept absence stays one when he closes its word, and until a row brings it an older row does not take it away", async () => {
  const b = await bench(), vega = b.desk.pupils().find((p) => p.key === VEGA)!, key = recordKey(VEGA, TODAY);
  b.page.press = (p) => Promise.resolve({ is: "kept", tap: p.tap, again: false, seq: 50, revisions: { [`lesson_record:${key}`]: "r9" } });
  b.desk.notHere(vega, "ill");
  await until(() => b.desk.outbox.count === 0);
  const tap = [...b.desk.said.values()].find((s) => s.press.do === "not_here")!.press.tap;
  const row = (revision: string, kind: string, text: string): BoardRow => ({ part: "record", student: VEGA, key, revision, about: "", label: "", state: "", kind, day: TODAY, n: 0, text, early: 0, copied: 0, was: "" });
  b.desk.hear({ is: "rows", seq: 49, put: [row("r8", "Y", "")], gone: [] });
  expect(b.desk.absenceOf(VEGA)).toEqual({ reason: "ill", how: "kept" });
  b.desk.nod(tap);
  expect(b.desk.absenceOf(VEGA)).toEqual({ reason: "ill", how: "kept" });
  b.desk.hear({ is: "rows", seq: 51, put: [row("r9", "N", "ill")], gone: [] });
  expect(b.desk.absenceOf(VEGA)).toEqual({ reason: "ill", how: "kept" });
  b.desk.close();
});

test("on the board kept on this device no absence, nothing left out and no slip is taken, and what he typed stays", async () => {
  const lies = { kept: null as unknown }, device = { ...madeUpDevice(), board: {
    keep: (k: object) => { lies.kept = structuredClone(k); return Promise.resolve({ here: true as const }); },
    get: () => Promise.resolve({ here: true as const, kept: lies.kept }), drop: () => { lies.kept = null; return Promise.resolve({ here: true as const }); },
  } }, now = Date.parse(`${TODAY}T11:05:00Z`), page = new InventedClass(inventedBoard(), exampleOf), settings = page.settings.bind(page);
  page.settings = () => (page.line.away ? Promise.reject(new Error("line_away")) : settings());
  const first = new Desk(page, device, () => {}, () => now);
  await first.open(); first.keepBoard(true); await wait(25); first.close();
  page.setLine({ away: true });
  const desk = new Desk(page, device, () => {}, () => now);
  await desk.open();
  expect(desk.keptAt).not.toBe("");
  const vega = desk.pupils().find((p) => p.key === VEGA)!;
  desk.notHere(vega, "ill"); desk.leave("homework", HOMEWORK.vega, VEGA, true);
  expect([desk.absenceOf(VEGA), desk.isLeft("homework", HOMEWORK.vega)]).toEqual([null, false]);
  desk.slip(vega, { open: true, text: "Call about the book" }); desk.remind(vega, "follow_up");
  expect(desk.slipOf(vega).text).toBe("Call about the book");
  expect([desk.line?.word, desk.outbox.count]).toEqual(["kept_board_off", 0]);
  desk.close();
});

test("a field that he stood in while its text changed shows the new text once he has left it", () => {
  const g = globalThis as { document?: unknown }, had = g.document;
  class El { nodeType = 1; childNodes: El[] = []; attributes: Record<string, string> = {}; style = { setProperty: () => {}, removeProperty: () => {} }; value = ""; constructor(readonly localName: string) {} setAttribute(k: string, v: string): void { this.attributes[k] = v; } removeAttribute(k: string): void { delete this.attributes[k]; } insertBefore(n: El): void { this.childNodes.push(n); } remove(): void {} }
  const doc = { activeElement: null as unknown, createElement: (t: string) => new El(t), createTextNode: () => new El("#") };
  g.document = doc;
  try {
    const root = new El("div"), draw = (value: string): void => patch(root as unknown as Element, [h("input", { key: "f", value })]);
    draw("old"); const field = root.childNodes[0]!;
    doc.activeElement = field; draw("new"); expect(field.value).toBe("old");
    doc.activeElement = null; draw("new"); expect(field.value).toBe("new");
  } finally { g.document = had; }
});

// ---- p62 ----------------------------------------------------------------------------------------------------------

const opened = async () => {
  const b = await bench({ faces: [star], kinds: [starMap] });
  b.page.jobs.open("cism", "open", VEGA); await wait();
  const t = await b.tool(VEGA, INPUT); t.look();
  return { ...b, t };
};
test("a line lost between his press and the first `kept` ends the chain: the approval never goes by itself, and he is told", async () => {
  const b = await opened(), press = b.page.press.bind(b.page);
  b.page.press = () => Promise.reject(new Error("the line broke"));
  expect(b.t.press(BOTH)).toBe("");
  await until(() => b.desk.outbox.losses > 0);
  b.page.press = press; b.desk.outbox.wake();
  await until(() => b.t.stand().is === "stopped" && b.t.job.ready);
  await wait(60);
  expect(b.sent.map((p) => p.do)).toEqual(["keep_note"]);
  expect(b.t.says()).toContain("The rest did not go out");
  // It waits for a press of now.
  b.t.look(); expect(b.t.press("does:star_map.send")).toBe("");
  await until(() => b.sent.length === 2);
  b.desk.close();
});

test("a store that takes the first press only after a minute gets no approval behind it", async () => {
  const b = await opened(), press = b.page.press.bind(b.page);
  let asked = 0;
  b.page.press = (p) => { asked++; return Promise.resolve({ is: "not_kept", tap: p.tap, retry_after_s: 1 } as PressAnswer); };
  b.t.press(BOTH);
  await until(() => asked > 0);
  b.clock.ms += CHAIN_MS + 1000; b.page.press = press; b.desk.outbox.wake();
  await until(() => b.t.stand().is === "stopped" && b.t.job.ready, "stopped", 4000);
  await wait(60);
  expect([b.sent.map((p) => p.do), b.desk.outbox.losses]).toEqual([["keep_note"], 0]);
  b.desk.close();
});

test("a fact that nobody can read after the first press ends the chain: nothing goes when it can be read again", async () => {
  const b = await opened(), job = b.page.job.bind(b.page);
  b.page.job = async (kind, ask) => { const x = await job(kind, ask); return { ...x, ...(x.answer ? { answer: { ...x.answer, code: "target_unknown" } } : {}) }; };
  b.t.press(BOTH);
  await until(() => b.t.stand().is === "stopped");
  b.page.job = job; await b.t.job.ask(); await wait(60);
  expect([b.sent.map((p) => p.do), b.t.job.chained]).toEqual([["keep_note"], false]);
  b.desk.close();
});

// ---- p81: the presses that wait in their six seconds ---------------------------------------------------------------

const check = (tap: string): Press => pressForm.parse({ tap, at: "2027-01-11T09:00:00Z", device: "pc", do: "check_homework", homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [`homework:${HOMEWORK.vega}`]: "r1" } });
const keptOf = (p: Press): PressAnswer => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: {} });

test("what went out while the page closed is not taken back on this device alone after a reload: a press of its own does it", async () => {
  const device = madeUpDevice(), went: string[] = [], p = check("tap-r1-reload-1");
  const line = { press: (x: Press): Promise<PressAnswer> => { went.push(x.tap); return new Promise<PressAnswer>(() => {}); }, outbox: () => new Promise<PressAnswer[]>(() => {}), here: () => Promise.resolve() };
  const first = new Outbox(device, line, { answer: () => {}, change: () => {} });
  first.holdMoment(p.tap); first.add(p); await wait(15);
  first.releaseAllMoments(true);
  await until(() => went.length === 1);
  // The page is gone before the answer; the next one finds the press with its six seconds.
  const next = new Outbox(device, { ...line, press: (x: Press) => { went.push(x.tap); return Promise.resolve(keptOf(x)); } }, { answer: () => {}, change: () => {} });
  await next.start();
  expect([next.count, next.canCancel(p.tap), next.cancel(p.tap), next.count]).toEqual([1, false, false, 1]);
  first.close(); next.close();
});

test("a press that he takes back while the device is being read before it goes out is not sent", async () => {
  const inner = madeUpDevice(), went: string[] = [], p = check("tap-r1-race-1");
  let hold = false; const go: (() => void)[] = [];
  const device = { ...inner, taps: { ...inner.taps, all: async () => { const x = await inner.taps.all(); if (hold) await new Promise<void>((r) => { go.push(r); }); return x; } } };
  const box = new Outbox(device, { press: (x: Press) => { went.push(x.tap); return Promise.resolve(keptOf(x)); }, outbox: (l) => { went.push(...l.map((x) => x.tap)); return Promise.resolve(l.map(keptOf)); }, here: () => Promise.resolve() }, { answer: () => {}, change: () => {} });
  box.holdMoment(p.tap); box.add(p); await wait(15);
  hold = true; box.releaseMoment(p.tap); await wait(15);
  hold = false;
  expect(box.cancel(p.tap)).toBe(true);
  for (const g of go) g();
  await wait(30);
  expect([went, box.count]).toEqual([[], 0]);
  box.close();
});

test("a device that writes slowly loses no press: it goes out although it does not lie there yet", async () => {
  const inner = madeUpDevice(), went: string[] = [], dropped: string[] = [], p = check("tap-r1-slow-1");
  const device = { ...inner, taps: { ...inner.taps, keep: async (x: Press, until?: number) => { await wait(900); return inner.taps.keep(x, until); } } };
  const box = new Outbox(device, { press: (x: Press) => { went.push(x.tap); return Promise.resolve(keptOf(x)); }, outbox: () => Promise.resolve([]), here: () => Promise.resolve() }, { answer: () => {}, change: () => {}, dropped: (x) => { dropped.push(x.tap); } });
  box.holdMoment(p.tap); box.add(p); await wait(10);
  box.releaseMoment(p.tap);
  await until(() => went.length + dropped.length > 0);
  expect([went, dropped]).toEqual([[p.tap], []]);
  await wait(700); box.close();
});

// ---- Notes that cost a few lines -----------------------------------------------------------------------------------

test("a number that the sheet does not have stops the key that keeps it: nothing is kept as all right", async () => {
  const b = await bench({ kinds: [skySheet], faces: [sheetFace] }), t = await b.tool(VEGA, { student: VEGA, day: b.desk.board!.day });
  await until(() => t.job.ready);
  const kept: string[] = [], typed = new Map<string, string>([["pad.digits", "1"]]);
  const run = { id: "s", daily: false, days: 0, parts: [{ key: "a", title: "A", count: 10, first: 11 }] } as unknown as Run;
  const drawn = all(pad(b.desk, typed, { runs: [run], marks: () => new Map(), mark: () => {}, keep: (r) => { kept.push(r.id); } })), key = drawn.find((n) => n.props["data-press"] === "keep:s")!;
  key.props.press!();
  expect([kept, typed.get("pad.says")]).toEqual([[], "1"]);
  // He has read it: the next press is meant.
  key.props.press!();
  expect(kept).toEqual(["s"]);
  b.desk.close();
});

test("a key held down is one press: Enter on what has the keyboard next, Backspace and Ctrl+Z take nothing more", async () => {
  const dom = new SmallPage(), keys: ((e: unknown) => void)[] = [];
  Object.assign(document, { addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === "keydown") keys.push(fn); } });
  const page = new Page({ root: dom.root as unknown as HTMLElement, transport: new InventedClass(inventedBoard(), exampleOf), device: madeUpDevice(), relief: () => Promise.reject(new Error("none")), look: "today" }), { desk } = page;
  try {
    await page.open(); dom.frame();
    let took = 0, held = 0;
    desk.takeBack = () => { took++; };
    const down = (code: string, more: object = {}): void => { for (const f of keys) f({ code, key: code, target: dom.root, ctrlKey: false, metaKey: false, altKey: false, repeat: false, isComposing: false, preventDefault: () => { held++; }, ...more }); };
    for (const repeat of [false, true, true]) { down("Backspace", { repeat }); down("KeyZ", { ctrlKey: true, repeat }); }
    expect(took).toBe(2);
    held = 0; down("Enter"); expect(held).toBe(0);
    down("Enter", { repeat: true }); expect(held).toBe(1);
    await desk.openJob("clinic", VEGA, INPUT); page.render();
    held = 0; down("Enter"); expect(held).toBe(0);
    down("Enter", { repeat: true }); expect(held).toBe(1);
  } finally { desk.close(); dom.close(); }
});
