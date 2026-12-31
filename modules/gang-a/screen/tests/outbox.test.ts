import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { PUPILS } from "../../contract/invented/class.ts";
import type { PressAnswer, ServerEvent } from "../../contract/messages/api.ts";
import { press as pressForm, type Press } from "../../contract/messages/press.ts";
import { say } from "../../contract/words.ts";
import { Desk } from "../desk.ts";
import type { Node0 } from "../dom.ts";
import { exampleOf } from "../faces.ts";
import { inventedBoard } from "../invented/make.ts";
import { AT_ONCE, Outbox } from "../outbox.ts";
import { InventedClass, NOTHING_BESIDE } from "../transport/invented.ts";
import { ServiceSaid } from "../transport/port.ts";
import { asideBar, counter } from "../views/head.ts";
import { outcome } from "../views/outcome.ts";
import { asideDrawer } from "../views/rest.ts";

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean): Promise<void> => { for (let i = 0; i < 400 && !f(); i++) await wait(5); expect(f()).toBe(true); };
const all = (n: unknown): Node0[] => (Array.isArray(n) ? n.flatMap(all) : typeof n === "object" && n !== null && "tag" in n ? [n as Node0, ...all((n as Node0).children)] : []);
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join(" ") : typeof n === "string" ? n : typeof n === "object" && n !== null && "children" in n ? text((n as Node0).children) : "");
let made = 0;
const base = () => ({ tap: `tap-box-${++made}`, at: "2027-01-11T09:00:00Z", device: "pc" as const, saw: {} });
const save = (): Press => pressForm.parse({ ...base(), do: "request_effect", kind: "print", subject: PUPILS.mira.key, digest: "0".repeat(64), base: "", content: {}, papers: [], pages_shown: 1, sheets_total: 1, thing: "x", day: "2027-01-11", recipient: "desk" });
const note = (): Press => pressForm.parse({ ...base(), do: "keep_note", student: PUPILS.mira.key, kind: "thought", way: "typed", text: "invented" });
const kept = (p: Press): PressAnswer => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: {} });

/** The desk over a line that answers as the test says. */
async function open(answer: (p: Press) => PressAnswer | Promise<PressAnswer>) {
  const page = new InventedClass(inventedBoard(), exampleOf), device = madeUpDevice(), sent: string[] = [];
  let tell: (e: ServerEvent) => void = () => {};
  const gone = (): void => { if (page.line.away) throw new Error("away"); };
  page.press = async (p) => { gone(); sent.push(p.tap); return answer(p); };
  page.outbox = async (l) => { gone(); sent.push(...l.map((p) => p.tap)); return Promise.all(l.map(answer)); };
  const events = page.events.bind(page);
  page.events = (part, after, on, line) => { if (part === 1) tell = on; return events(part, after, on, line); };
  const desk = new Desk(page, device, () => {});
  await desk.open();
  return { desk, page, device, sent, tell: (e: ServerEvent) => tell(e) };
}
const card = (d: Desk): string => { const s = d.unsettled()[0]; return s ? text(outcome(d, s)) : ""; };
const SAVED = /\b(kept|saved|sent)\b|저장됐|보냈/i;

test("X1 a refused save or send says in both languages that it is not saved, whatever the reason; it is never read as kept", async () => {
  for (const code of ["store_away", "text_too_long", "kind_locked", "decision_missing"]) {
    const { desk, device } = await open((p) => ({ is: "refused", tap: p.tap, code })), p = save();
    desk.give(p);
    await until(() => desk.unsettled().length === 1);
    expect(desk.said.get(p.tap)?.how).toBe("refused");
    expect(card(desk)).toMatch(/^Mira 미라, Print Not saved(, not sent\.| and not sent:)/);
    expect(card(desk)).toContain(say(code, "en"));
    desk.change({ language: "ko" });
    expect(card(desk)).toMatch(/저장·전송되지 않았습니다|저장도 전송도 되지 않았습니다/);
    expect(await device.taps.all()).toEqual({ here: true, taps: [] });
    expect(all(outcome(desk, desk.unsettled()[0]!)).some((n) => n.props["role"] === "alert")).toBe(true);
    desk.nod(p.tap);
    expect(desk.unsettled()).toEqual([]);
    desk.close();
  }
});

test("X2 without a line a save is refused at once, is not kept, and does not go out when the line is back; a note is and does", async () => {
  const { desk, page, device, sent } = await open(kept);
  page.setLine({ away: true });
  const s = save(), n = note();
  desk.give(s); desk.give(n);
  await until(() => desk.unsettled().length === 1);
  expect(card(desk)).toStartWith("Mira 미라, Print Not saved and not sent: there is no line.");
  await wait(20);
  expect((await device.taps.all() as { taps: Press[] }).taps.map((p) => p.tap)).toEqual([n.tap]);
  page.setLine({ away: false });
  await until(() => sent.includes(n.tap));
  await wait(50);
  expect(sent).toEqual([n.tap]);
  desk.close();
});

test("X3 when the line breaks after the sending he is told that nobody knows; its effect on the board is the answer", async () => {
  const { desk, sent, tell } = await open(() => { throw new Error("broken"); }), p = save();
  desk.give(p);
  await until(() => desk.unsettled().length === 1);
  expect([card(desk).startsWith("Mira 미라, Print Saved or sent? The line broke"), sent]).toEqual([true, [p.tap]]);
  tell({ is: "rows", seq: 5, gone: [], put: [{ part: "effect", student: PUPILS.mira.key, key: `e-${p.tap}`, revision: "r", about: "", label: "", state: "queued", kind: "print", day: "2027-01-11", n: 0, text: "", early: 0, copied: 0, was: "" }] });
  expect([desk.unsettled(), desk.said.get(p.tap)?.how]).toEqual([[], "kept"]);
  await wait(30);
  expect(sent).toEqual([p.tap]);
  desk.close();
});

test("X4 while the store is asked whether a save stands there he reads just that, and then its end", async () => {
  let n = 0;
  const { desk, sent } = await open((p) => (++n < 2 ? { is: "not_kept", tap: p.tap, retry_after_s: 1 } : kept(p))), p = save();
  desk.give(p);
  await until(() => desk.said.get(p.tap)?.how === "asking");
  expect(card(desk)).toContain("Not known yet whether it is saved");
  await until(() => desk.said.get(p.tap)?.how === "kept");
  expect(sent).toEqual([p.tap, p.tap]);
  desk.close();
  // And when that takes too long: nobody knows.
  const answers: PressAnswer[] = [], box = new Outbox(madeUpDevice(), { press: async (x) => ({ is: "not_kept", tap: x.tap, retry_after_s: 0 }), outbox: async () => [], here: async () => {} }, { answer: (_, a) => { answers.push(a); }, change: () => {} }, 5);
  box.add(save());
  await until(() => answers.length === 1);
  expect(answers[0]).toMatchObject({ is: "refused", code: "answer_lost" });
});

test("X5 what the outbox does not hold is never called kept", async () => {
  const { desk, page } = await open(kept);
  page.setLine({ away: true });
  expect(desk.away()).toBe("No line.");
  expect(String(counter(desk).props["aria-label"])).toBe("Not sent yet: 0. No line.");
  desk.give(note());
  await until(() => desk.outbox.held === 1);
  expect(desk.away()).toBe("No line. 1 kept here until it is back.");
  desk.close();
  // A device that keeps nothing.
  const device = madeUpDevice(), none = new InventedClass(inventedBoard(), exampleOf);
  device.taps.keep = async () => ({ here: false, why: "not_allowed" }); device.taps.all = async () => ({ here: false, why: "not_allowed" });
  const bare = new Desk(none, device, () => {});
  await bare.open(); none.setLine({ away: true }); bare.give(note()); await wait(20);
  expect(bare.away()).toBe("No line. Kept only while this page is open.");
  bare.close();
  // The store is silent and somebody is on the line: no "no line", and a job that cannot be read is no broken line either.
  const { desk: third, page: with3, tell } = await open(kept);
  tell({ is: "health", seq: 9, store: "away", lms: "here" });
  expect(third.away()).toBe("The store does not answer.");
  with3.job = () => Promise.reject(new ServiceSaid("job", 503));
  await third.openJob("print", PUPILS.mira.key, {});
  // The tool stands open all the same, with the reason in its strip: what he had left in it is still there.
  expect(third.sheet).toMatchObject({ is: "job", job: { why: "store_silent", shown: null } });
  third.close();
});

test("X6 one press that is not kept does not hold up the answers of those behind it", async () => {
  const { desk, device } = await open((p) => (p.do === "keep_note" && p.text === "bad" ? { is: "not_kept", tap: p.tap, retry_after_s: 30 } : kept(p)));
  const bad = { ...note(), text: "bad" } as Press, good = [note(), note()];
  desk.outbox.add(bad);
  await until(() => !desk.outbox.line || desk.outbox.waiting.length === 1);
  for (const p of good) desk.give(p);
  desk.outbox.wake();
  await until(() => desk.outbox.waiting.length === 1);
  expect(good.map((p) => desk.said.get(p.tap)?.how)).toEqual(["kept", "kept"]);
  expect((await device.taps.all() as { taps: Press[] }).taps.map((p) => p.tap)).toEqual([bad.tap]);
  desk.close();
});

test("X11 a long backlog goes in small groups, in the order of the presses", async () => {
  const { desk, page, sent } = await open(kept), sizes: number[] = [], outbox = page.outbox;
  page.outbox = (l) => { sizes.push(l.length); return outbox(l); };
  page.setLine({ away: true });
  const all = Array.from({ length: 30 }, note);
  for (const p of all) desk.give(p);
  page.setLine({ away: false });
  await until(() => desk.outbox.count === 0);
  expect([Math.max(...sizes) <= AT_ONCE, sent]).toEqual([true, all.map((p) => p.tap)]);
  desk.close();
});

test("X7 a press that was put aside leaves count and device, stands in sight with its reason, and he tries it again or lets it go", async () => {
  const { desk, page, device, tell } = await open((p) => ({ is: "aside", tap: p.tap, code: "store_failure" }));
  const MIRA5 = "attempt_item:lms:910000000005|5";
  desk.take(MIRA5); desk.press(desk.keys().find((k) => k.word === "waived")!);
  await until(() => desk.outbox.count === 0);
  const tap = "tap-put-aside";
  tell({ is: "beside", seq: 4, ...NOTHING_BESIDE, aside: [{ tap, do: "judge_item", object: MIRA5, student: "", choice: "waived", at: "2027-01-11T09:00:00Z", device: "pc", code: "store_failure" }] });
  expect(await device.taps.all()).toEqual({ here: true, taps: [] });
  expect([desk.owns.size, desk.undoable()]).toEqual([0, null]); // the plate says what the store says
  expect(text(asideBar(desk))).toContain("1 to look at");
  const drawn = asideDrawer(desk);
  expect(text(drawn)).toContain("Item: Waived"); expect(text(drawn)).toContain("Mira"); expect(text(drawn)).toContain(say("store_failure", "en"));
  const told: string[] = [];
  page.aside = async (t, then) => { told.push(`${then} ${t}`); return []; };
  for (const id of ["again", "let-go"]) all(drawn).find((n) => n.props["data-press"] === `${id}:${tap}`)!.props.press!();
  await until(() => told.length === 2 && desk.aside.length === 0);
  expect([told, asideBar(desk)]).toEqual([[`again ${tap}`, `let_go ${tap}`], false]);
  desk.close();
});

test("X8 something that went out without the store knowing is shown until he has looked", async () => {
  const { desk, sent, tell } = await open(kept);
  tell({ is: "beside", seq: 4, ...NOTHING_BESIDE, strays: [{ key: "s-1", revision: "r1", kind: "print", source: "print_queue", subject: PUPILS.mira.key, day: "2027-01-11", what: "7 sheets", found_at: "2027-01-11T08:00:00Z" }] });
  expect(text(asideBar(desk))).toContain("1 to look at");
  const drawn = asideDrawer(desk);
  expect(text(drawn)).toContain("7 sheets");
  all(drawn).find((n) => n.props["data-press"] === "stray:s-1")!.props.press!();
  await until(() => sent.length === 1);
  expect([...desk.said.values()][0]!.press).toMatchObject({ do: "see_stray", stray: "s-1", saw: { "stray_effect:s-1": "r1" } });
  desk.close();
});

test("X8b while the names are hidden, what was put aside shows no other pupil's name, nor do the two sheets that hold names of their own", async () => {
  const { desk, tell } = await open(kept);
  tell({ is: "beside", seq: 4, ...NOTHING_BESIDE,
    strays: [{ key: "s-1", revision: "r1", kind: "print", source: "print_queue", subject: PUPILS.mira.key, day: "2027-01-11", what: "7 sheets", found_at: "2027-01-11T08:00:00Z" }],
    aside: [{ tap: "tap-hidden", do: "judge_item", object: "attempt_item:lms:910000000005|5", student: PUPILS.mira.key, choice: "waived", at: "2027-01-11T09:00:00Z", device: "pc", code: "store_failure" }],
    restores: [{ key: "r-1", revision: "r1", since: "2027-01-11T08:00:00Z", found_at: "2027-01-11T08:30:00Z", lost: 1, presses: [{ at: "2027-01-11T08:10:00Z", do: "judge_item", object: "attempt_item:lms:910000000005|5", student: PUPILS.mira.key }] }] });
  const lines = (): string[] => all(asideDrawer(desk)).filter((n) => String(n.props["class"] ?? "").split(" ")[0] === "about").map((n) => `${text(n).includes("Mira")} ${n.props["class"]}`);
  expect(lines()).toEqual(["true about", "true about", "true about"]);
  desk.hide(true);
  expect(lines()).toEqual(["true about hides", "true about hides", "true about hides"]);
  // She herself sits there: her own name may stand.
  desk.present = PUPILS.mira.key; desk.change({ hide: "all_but_present" });
  expect(lines()).toEqual(["true about", "true about", "true about"]);
  const css = (path: string): string => readFileSync(join(import.meta.dir, "..", path), "utf8");
  expect(css("look.css")).toContain(" .about.hides { filter: blur(9px); }");
  expect(css("jobs/on-the-way.css")).toContain(".otw-names.hides .otw-name:not(.on) :is(span, b) { filter: blur(9px); }");
  expect(css("jobs/cism.css")).toMatch(/\.cism\.hidden \.cw :is\([^)]*\.cw-gone s, \.cw-both section p\)/);
  desk.close();
});

test("X9 every word for what is not saved stands in both languages and claims nothing", () => {
  for (const code of ["store_away", "no_line", "not_done_now"]) {
    expect(say(code, "en")).toStartWith("Not saved"); expect(say(code, "ko")).toMatch(/되지 않았/);
  }
  for (const code of ["line_away", "store_silent"]) { expect(say(code, "en")).not.toMatch(SAVED); expect(say(code, "ko")).not.toMatch(/남/); }
  expect(readFileSync(join(import.meta.dir, "../desk.ts"), "utf8")).toContain("this.outbox.held");
});

test("X10 a book that does not come takes no work off the board, and is asked for again", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf), book = page.book.bind(page);
  let there = false;
  page.book = (e) => (there ? book(e) : Promise.reject(new ServiceSaid("book", 503)));
  const desk = new Desk(page, madeUpDevice(), () => {});
  await desk.open();
  const open1 = desk.pupils().map((p) => p.count);
  expect(open1).toEqual([4, 2, 1]);
  there = true; await desk.reload();
  expect(desk.pupils().map((p) => p.count)).toEqual(open1);
  expect(desk.pupils()[0]!.units.some((u) => u.title !== "" && u.no !== "")).toBe(true);
  desk.close();
});
