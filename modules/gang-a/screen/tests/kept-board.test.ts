/** Today's last board on the device: this day only, only to look at, nothing of a pupil that the board does not show, and gone when the live one is there. */
import { afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import type { DevicePort } from "../../contract/device/port.ts";
import { PUPILS } from "../../contract/invented/class.ts";
import type { Board } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { Desk } from "../desk.ts";
import type { Node0 } from "../dom.ts";
import { exampleOf } from "../faces.ts";
import { waitingFor } from "../frame.ts";
import { inventedBoard } from "../invented/make.ts";
import { academyDay, keptOf, onlyLooks, restOfDay, sealed, SPARE_MS, todays } from "../kept-day.ts";
import { Page } from "../page.ts";
import { layoutOf } from "../layout.ts";
import { room } from "../room/room.ts";
import { ServiceSaid } from "../transport/port.ts";
import { InventedClass } from "../transport/invented.ts";
import { keptBand } from "../views/kept.ts";
import { SmallPage } from "./small-dom.ts";

const DAY = "2027-01-11", EVENING = Date.parse("2027-01-11T11:05:00Z"), wait = (ms = 25): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 3000): Promise<void> => { for (let i = 0; i < ms / 10 && !f(); i++) await wait(10); expect(f()).toBe(true); };
/** One device through several openings of the page: what lies on it stays. */
function device(): DevicePort & { lies: { kept: unknown }; dropped: number } {
  const lies = { kept: null as unknown }, d = { ...madeUpDevice(), lies, dropped: 0, board: {
    keep: (k: object) => { lies.kept = structuredClone(k); return Promise.resolve({ here: true as const }); },
    get: () => Promise.resolve({ here: true as const, kept: lies.kept }),
    drop: () => { lies.kept = null; d.dropped++; return Promise.resolve({ here: true as const }); },
  } };
  return d;
}
/** A row that he or the LMS wrote words into, with a sign that must not be found on the device. */
const SECRET = "ZZ-NOT-ON-THE-DEVICE";
const words = (part: BoardRow["part"], key: string, more: Partial<BoardRow> = {}): BoardRow => ({ part, student: PUPILS.mira.key, key, revision: `${SECRET}-rev`, about: SECRET, label: SECRET, state: "open", kind: "follow_up", day: DAY, n: 1, text: SECRET, early: 0, copied: 0, was: "", ...more });
let open: Desk[] = [];
afterEach(() => { for (const d of open.splice(0)) d.close(); });
function served(o: { rows?: BoardRow[] } = {}) {
  const from = inventedBoard(); from.rows["1"].push(...(o.rows ?? []));
  const c = new InventedClass(from, exampleOf), sent: Press[] = [], answer = c.answer.bind(c);
  c.answer = (p) => { sent.push(p); return answer(p); };
  const settings = c.settings.bind(c);
  c.settings = () => (c.line.away ? Promise.reject(new Error("line_away")) : settings());
  return { c, sent };
}
async function opened(c: InventedClass, d: DevicePort, now = { ms: EVENING }): Promise<Desk> { const desk = new Desk(c, d, () => {}, () => now.ms); open.push(desk); await desk.open(); return desk; }
/** An evening with a line, and what it left on the device. */
async function taught(o: { rows?: BoardRow[] } = {}, now = { ms: EVENING }) {
  const s = served(o), d = device(), first = await opened(s.c, d, now);
  first.keepBoard(true); await wait();
  return { ...s, d, first, now };
}
const shown = (d: Desk): unknown => d.pupils().map((p) => [p.name, p.count, p.units.flatMap((u) => u.sections.flatMap((x) => x.items.filter((i) => i.open).map((i) => [u.no, x.title, i.label, i.days, i.state])))]);

test("a page opened anew without its server shows today's last board instead of nothing, with its time", async () => {
  const { c, d, first, now } = await taught();
  const live = shown(first), look = first.pupils().map((p) => first.faces.map((f) => waitingFor(first, f, p).length));
  c.setLine({ away: true }); now.ms += 40 * 60_000;
  const desk = await opened(c, d, now);
  expect(desk.stands).toBe("lesson");
  expect(shown(desk)).toEqual(live);
  expect(desk.keptAt).toBe("2027-01-11T11:05:00Z");
  // What the machines say is what they said, though their rows are not here.
  expect(desk.pupils().map((p) => desk.faces.map((f) => waitingFor(desk, f, p).length))).toEqual(look);
  const band = keptBand(desk) as Node0;
  expect(JSON.stringify(band)).toContain(desk.clockAt("2027-01-11T11:05:00Z"));
  expect((band.children[0] as Node0).tag).toBe("strong");
});
test("a server that hangs is not waited for: the kept board comes after three seconds, and the live one when it answers", async () => {
  const { c, d, first } = await taught(), live = shown(first), board = c.board.bind(c), gate = Promise.withResolvers<void>();
  c.board = async (part) => { await gate.promise; return board(part); };
  const began = Date.now(), desk = await opened(c, d);
  expect(Date.now() - began).toBeGreaterThan(SPARE_MS - 200); expect(Date.now() - began).toBeLessThan(SPARE_MS + 1500);
  expect(desk.keptAt).not.toBe(""); expect(shown(desk)).toEqual(live);
  gate.resolve(); await until(() => desk.keptAt === "" && desk.board !== null);
  expect(shown(desk)).toEqual(live);
}, 15_000);
test("never another day's board: an older one is not shown and leaves the device at the next opening, with a line or without", async () => {
  for (const away of [true, false]) {
    const { c, d } = await taught();
    c.setLine({ away });
    const desk = await opened(c, d, { ms: EVENING + 86_400_000 });
    expect(desk.keptAt).toBe(""); expect(d.dropped).toBe(1); expect(d.lies.kept).toBeNull();
    if (away) expect(desk.stands).toBe("waiting");
    // The invented class is still of the day before: that board is shown while it is live, and not kept.
    desk.keepBoard(true); await wait(); expect(d.lies.kept).toBeNull();
  }
});
test("its day ends at midnight in Korea, whatever the zone of the device", () => {
  expect([academyDay(Date.parse("2027-01-11T14:59:59Z")), academyDay(Date.parse("2027-01-11T15:00:00Z"))]).toEqual(["2027-01-11", "2027-01-12"]);
  expect(restOfDay(Date.parse("2027-01-11T14:59:00Z"))).toBe(60_000);
});
test("it leaves page and device when its day ends while he looks at it", async () => {
  const { c, d, now } = await taught();
  c.setLine({ away: true }); now.ms = Date.parse("2027-01-11T14:59:59.900Z");
  const desk = await opened(c, d, now);
  expect(desk.keptAt).not.toBe("");
  now.ms += 200; await until(() => desk.keptAt === "" && desk.board === null);
  expect(d.lies.kept).toBeNull();
});
test("read only: nothing he does on it is a press, a tool or a setting", async () => {
  const { c, d, sent } = await taught();
  c.setLine({ away: true });
  const desk = await opened(c, d), mira = desk.pupils()[0]!, item = mira.units.flatMap((u) => u.sections.flatMap((s) => s.items))[0]!, was = JSON.stringify(desk.settings);
  const tries: [string, () => unknown][] = [["take", () => desk.take(item.object)], ["type", () => desk.type("5")], ["verdict", () => desk.press(desk.keys()[0]!)], ["back", () => desk.takeBack()], ["tool", () => desk.openJob("homework_check", mira.key, { student: mira.key, day: DAY })], ["class", () => desk.show({ is: "class" })], ["setting", () => desk.change({ text_px: 24 })], ["not here", () => desk.notHere(mira, "sick" as never)], ["say", () => desk.say({ do: "reminded", reminder: "r" })]];
  for (const [name, go] of tries) { desk.line = null; await go(); expect({ name, line: desk.line as unknown }).toEqual({ name, line: { word: "kept_board_off" } }); }
  expect([desk.hand, desk.sheet, desk.outbox.count, sent.length, JSON.stringify(desk.settings)]).toEqual(["", null, 0, 0, was]);
  // Going to a pupil is looking.
  desk.goPupil(mira.key); expect(desk.pupil()?.key).toBe(mira.key);
});
const pressable = (n: unknown): Node0[] => (Array.isArray(n) ? n.flatMap(pressable) : n && typeof n === "object" ? [...((n as Node0).props["data-press"] ? [n as Node0] : []), ...(n as Node0).children.flatMap(pressable)] : []);
test("in the room every key that does something is off, lies sunk and says why, on PC and phone, at home and at one pupil", async () => {
  const { c, d } = await taught();
  c.setLine({ away: true });
  const desk = await opened(c, d), why = desk.word("kept_board_off"), dom = new SmallPage();  try {
  for (const [width, height] of [[1440, 900], [412, 915]] as const) for (const pupil of ["", desk.pupils()[0]!.key]) {
    if (pupil) desk.goPupil(pupil); else desk.goPart(1);
    const l = layoutOf({ width, height, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 }), all = pressable(sealed(room(desk, l, height, () => "#ffffff", new Map(), false).nodes, desk)), off = all.filter((n) => !onlyLooks(String(n.props["data-press"])));
    expect(off.length).toBeGreaterThan(10);
    for (const n of off) {
      expect([n.props["data-press"], n.props["aria-disabled"]]).toEqual([n.props["data-press"], "true"]);
      if (n.props["data-b"] === "key") expect(n.props["data-off"]).toBe("1");
      desk.line = null; n.props.press!(); expect(desk.line as unknown).toEqual({ word: "kept_board_off" });
    }
    expect(off.filter((n) => typeof n.props["aria-label"] === "string").every((n) => String(n.props["aria-label"]).endsWith(why))).toBe(true);
    for (const n of all) if (/^(verdict|job|digit|scene|look|class|counter|take-back|attempt_item|section_state)/.test(String(n.props["data-press"]))) expect(onlyLooks(String(n.props["data-press"]))).toBe(false);
  }
  } finally { dom.close(); }
});
test("the real page, in both looks: the time stands above, and a key says why it is off", async () => {
  for (const look of ["today", "bench"] as const) {
    const { c, d } = await taught(); c.setLine({ away: true });
    const dom = new SmallPage();
    try {
      const page = new Page({ root: dom.root as unknown as HTMLElement, transport: c, device: { ...d, shape: () => ({ width: 1440, height: 900, fold: "flat" }) }, relief: () => Promise.reject(new Error("none")), look });
      Object.assign(page.desk, { clock: () => EVENING }); open.push(page.desk);
      await page.open(); dom.frame();
      expect([look, dom.root.querySelector(".kept-band")?.textContent.includes(page.desk.clockAt("2027-01-11T11:05:00Z"))]).toEqual([look, true]);
      const key = dom.key("verdict:0")!; expect([look, key.getAttribute("aria-disabled")]).toEqual([look, "true"]);
      key.click(); expect(page.desk.line).toEqual({ word: "kept_board_off" });
    } finally { dom.close(); }
  }
});
test("nothing of a pupil lies on the device but what the board shows, and nothing of the server", async () => {
  const rows = [words("note", "n1"), words("reminder", "r1"), words("stuck", "s1"), words("photo", "f1"), words("exception", "x1"), words("paper", "p1", { state: "chosen", kind: "daily_test" }), words("effect", "e1", { state: "refused", kind: "print" }),
    words("record", `${PUPILS.mira.key}|${DAY}`, { kind: "N", state: "draft" }), words("section", `${PUPILS.mira.key}|${SECRET}`, { about: "u-none", label: "A section", state: "done", kind: "" }), words("class", "c1", { state: "on" })];
  const { d, first } = await taught({ rows }), text = JSON.stringify(d.lies.kept);
  expect(text.length).toBeGreaterThan(500);
  // One thing alone may name the section: its key, by which a waiting press finds it.
  expect(text.replaceAll(`"key":"${PUPILS.mira.key}|${SECRET}"`, "")).not.toContain(SECRET);
  const kept = todays(d.lies.kept, EVENING)!;
  expect(kept.parts.flatMap((p) => p.board.rows).every((r) => r.revision === "" && ["pupil", "class", "book", "section", "item", "record"].includes(r.part))).toBe(true);
  expect(new Set(kept.parts.flatMap((p) => p.board.rows.filter((r) => r.part !== "book").map((r) => r.text)))).toEqual(new Set([""]));
  for (const p of kept.parts) for (const k of ["strays", "aside", "gates", "restores", "rules_stopped", "results", "proposals", "effects", "left_out", "class_notices", "unfinished"] as const) expect([k, p.board[k]]).toEqual([k, []]);
  expect(first.board!.rows.length).toBeGreaterThan(kept.parts[0]!.board.rows.length);
});
test("the parts beside the board that name a pupil stay with the server too", () => {
  const b = { seq: 9, day: DAY, part: 1, read_at: "2027-01-11T11:00:00Z", rows: [], effects_waiting: 0, store: "here", lms: "here", next: [{ student: "p-1", name: "Mira", part: 1, class_label: SECRET, day: DAY, weekdays: SECRET, from_on: "", until_on: "" }], days: [{ key: SECRET, revision: SECRET, day: DAY, kind: "closed", label: "Holiday", student: "" }, { key: "k", revision: "r", day: DAY, kind: "closed", label: SECRET, student: "p-1" }], records_open: [{ student: "p-1", name: SECRET, day: DAY }] } as unknown as Board;
  const desk = { pupilsIn: () => [], effects: new Map(), rows: () => [], isLeft: () => false, faces: [], settings: {} } as unknown as Desk, k = keptOf(desk, [b], new Map(), EVENING)!;
  expect(JSON.stringify(k)).not.toContain(SECRET);
  expect(k.parts[0]!.board.next).toMatchObject([{ student: "p-1", name: "Mira", day: DAY }]);
  expect(keptOf(desk, [{ ...b, day: "2027-01-10" }], new Map(), EVENING)).toBeNull();
});
test("when the server answers again the live board takes its place, and what waited goes out as ever", async () => {
  const { c, d, sent, first } = await taught(), item = first.pupils().flatMap((p) => p.units.flatMap((u) => u.sections.flatMap((s) => s.items))).find((i) => i.state === "open")!;
  c.setLine({ away: true });
  first.take(item.object); first.press(first.keys()[0]!); await wait(50);
  expect(first.outbox.waiting.length).toBe(1);
  const press = first.outbox.waiting[0]!;
  first.close();
  const desk = await opened(c, d);
  // On the kept board his press lies as he made it.
  expect(desk.keptAt).not.toBe(""); expect(desk.outbox.waiting.map((p) => p.tap)).toEqual([press.tap]);
  expect(desk.pupils().flatMap((p) => p.units.flatMap((u) => u.sections.flatMap((s) => s.items))).find((i) => i.object === item.object)!.own?.how).toBe("waiting");
  desk.line = { word: "kept_board_off" };
  c.setLine({ away: false }); desk.outbox.wake();
  await until(() => sent.some((p) => p.tap === press.tap) && desk.outbox.waiting.length === 0 && desk.keptAt === "");
  expect(sent.filter((p) => p.tap === press.tap)).toEqual([press]);
  expect({ line: desk.line as unknown, stands: desk.stands }).toEqual({ line: null, stands: "lesson" });
  desk.take(desk.pupils()[0]!.units.flatMap((u) => u.sections.flatMap((s) => s.items)).find((i) => i.open)!.object); expect(desk.hand).not.toBe("");
});
test("who is not let in sees no board here either, and none stays", async () => {
  const { c, d } = await taught();
  c.board = () => Promise.reject(new ServiceSaid("board", 403));
  const desk = await opened(c, d);
  expect([desk.keptAt, desk.stands, d.lies.kept]).toEqual(["", "waiting", null]);
});
test("what lies there broken is not shown, and a device that keeps nothing goes on as before", async () => {
  const { c, d } = await taught(); c.setLine({ away: true });
  d.lies.kept = { v: 1, day: DAY, at: "soon", parts: [] };
  expect((await opened(c, d)).keptAt).toBe("");
  const bare = await opened(c, madeUpDevice()); bare.keepBoard(true); expect([bare.keptAt, bare.stands]).toEqual(["", "waiting"]);
});
