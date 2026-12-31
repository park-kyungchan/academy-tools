/**
 * What holds for every job (R1 to R13, R88 of jobs.md), with an invented one that no part knows. The rule of a part is tried the same way, with its own face:
 * `bench()` gives the class, `tool()` the open drawer.
 */
import { expect, test } from "bun:test";
import { PUPILS, TODAY } from "../../../contract/invented/class.ts";
import { view as viewForm, type EffectLine } from "../../../contract/messages/api.ts";
import { effectKey } from "../../../contract/keys.ts";
import { say, WORDS } from "../../../contract/words.ts";
import type { Face } from "../../frame.ts";
import { shelf, toolSays, waitingFor } from "../../frame.ts";
import star from "../../invented/star-map/face.ts";
import { starMap } from "../../invented/star-map/kind.ts";
import { TYPING_MS } from "../../job.ts";
import { asideBar } from "../../views/head.ts";
import { asideDrawer } from "../../views/rest.ts";
import { knows } from "../../words.ts";
import { all, bench, text, until, wait, type Bench, type Tool } from "./open.ts";

const VEGA = PUPILS.vega.key, MIRA = PUPILS.mira.key, SEND = "does:star_map.send", INPUT = { student: VEGA, day: TODAY };
const open = async (o: Parameters<typeof bench>[0] = {}, gate: "locked" | "first" | "open" = "open"): Promise<Bench & { t: Tool }> => {
  const b = await bench({ faces: [star], kinds: [starMap], ...o });
  if (gate !== "locked") b.page.jobs.open("cism", gate, VEGA);
  await wait();
  return { ...b, t: await b.tool(VEGA, INPUT) };
};
/** Pressed and kept; the effect stands in the queue. */
const sentOff = async (o: Parameters<typeof bench>[0] = {}): Promise<Bench & { t: Tool; effect: string }> => {
  const b = await open(o);
  b.t.look(); expect(b.t.press(SEND)).toBe("");
  await until(() => b.t.job.line !== undefined, "an effect line");
  return { ...b, effect: b.t.job.line!.effect };
};

test("Q1 the drawer is there at once, what the LMS tells comes later into its own place, and closed and opened again it is the same reading", async () => {
  const b = await bench({ faces: [star], kinds: [starMap] });
  b.page.jobs.open("cism"); b.page.jobs.reading = true; b.page.setLine({ slow: 30 }); await wait(40);
  const opening = b.desk.openJob("star_map", VEGA, INPUT);
  expect(b.desk.sheet).toMatchObject({ is: "job" }); // before any answer
  await opening;
  const t = await b.tool(VEGA, INPUT), strip = (): unknown => t.drawn().find((n) => String(n.props.class).startsWith("strip"));
  expect(text(strip())).toContain("Reading the LMS");
  b.desk.hear({ is: "progress", seq: 1, job: "star_map", word: "reading", n: 3, of: 8 });
  expect(text(strip())).toContain("3 / 8");
  b.desk.show(null);
  b.page.setLine({ slow: 0 }); b.page.jobs.read();
  await until(() => t.job.ready && !t.job.reading, "the draft");
  expect(b.desk.sheet).toBeNull(); // nothing springs open by itself
  t.job.set({ text: "Mine" }); await until(() => t.job.ready);
  const again = await b.tool(VEGA, INPUT);
  expect([again.job === t.job, again.says().includes("Mine"), text(strip())]).toEqual([true, true, "All of it is read"]);
  b.desk.close();
});

test("Q2 two messages for one act: the second goes after `kept` of the first, and only when the new draft shows what he saw", async () => {
  const b = await open(); b.t.look();
  expect(b.t.press("does:star_map.both")).toBe("");
  expect(b.t.press("does:star_map.both")).not.toBe(""); // a second tap is no second act
  await until(() => b.sent.length === 2);
  expect(b.sent.map((p) => p.do)).toEqual(["keep_note", "approve_text"]);
  b.desk.close();
  // What he saw has moved between the two: the first stays kept, the second waits for him.
  const c = await open(); c.t.look();
  c.t.press("does:star_map.both"); c.page.jobs.there.set(VEGA, "Another hand drew here");
  await until(() => c.t.stand().is === "stopped");
  expect([c.sent.map((p) => p.do), c.t.says().includes("The first part is kept")]).toEqual([["keep_note"], true]);
  c.t.look(); expect(c.t.press(SEND)).toBe("");
  await until(() => c.sent.length === 2);
  c.desk.close();
  // The first one refused: nothing goes after it.
  const d = await open(), answer = d.page.answer.bind(d.page); d.page.answer = (p) => (p.do === "keep_note" ? { is: "refused", tap: p.tap, code: "not_yours" } : answer(p));
  d.t.look(); d.t.press("does:star_map.both"); await until(() => d.t.stand().is === "refused"); await wait(20);
  expect(d.sent).toEqual([]);
  d.desk.close();
});

test("Q3 an edit shows at once, the button waits for the draft of exactly these edits, and an answer to older ones is thrown away", async () => {
  const b = await open(), { t } = b, real = b.page.job.bind(b.page), held: { text: unknown; go: () => void }[] = [];
  t.look(); expect(t.off(SEND)).toBeUndefined();
  b.page.job = (kind, ask) => new Promise((r) => { held.push({ text: ask?.edits["text"], go: () => r(real(kind, ask)) }); });
  t.job.set({ text: "first" }, true); await wait(TYPING_MS + 30);
  t.job.set({ text: "second" }, true);
  expect([t.says().includes("second"), t.off(SEND)]).toEqual([true, "Being made ready"]);
  await wait(TYPING_MS + 30);
  expect(held.map((x) => x.text)).toEqual(["first", "second"]);
  held[1]!.go(); await until(() => t.job.ready);
  held[0]!.go(); await wait(10);
  expect(t.job.answer!.content["text"]).toBe("second");
  t.look(); expect(t.press(SEND)).toBe(""); await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ content: { text: "second" }, digest: t.job.answer!.digest });
  b.desk.close();
});

test("Q4 he sees all that his press approves: the button waits for the last block, on the phone too, and the press says how many pages he saw", async () => {
  for (const size of ["pc", "phone"] as const) {
    const b = await open({ size }), { t } = b, v = viewForm.parse(t.job.shown!.view), blocks = v.pages.flatMap((p) => p.blocks);
    expect([size, v.pages.length, v.pages.every((p) => p.blocks.length <= (size === "pc" ? 10 : 4))]).toEqual([size, size === "pc" ? 1 : 2, true]);
    // Every value of the content stands on the drawn sheets, and whom it goes to in words.
    const shown = t.says(), c = t.job.answer!.content as { title: string; text: string; stars: string[] };
    for (const x of [c.title, c.text, ...c.stars, "The observatory on the hill"]) expect([size, x, shown.includes(x)]).toEqual([size, x, true]);
    expect(t.off(SEND)).toBe("Look at all of it first");
    t.job.saw([0, 1]); expect(t.press(SEND)).toBe("Look at all of it first");
    t.job.saw(blocks.map((_, i) => i)); expect(t.press(SEND)).toBe("");
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ pages_shown: v.pages.length, decided: { proposal_by: "nobody", options: ["star_map.send", "star_map.both", "star_map.less"] } });
    // What the service changes under him must be looked at again; what he typed himself he has seen.
    b.desk.close();
  }
  const b = await open(); b.t.look(); b.t.job.set({ text: "typed by himself" }); await until(() => b.t.job.ready);
  expect(b.t.off(SEND)).toBeDefined(); // the block beside it, which holds his text too, is another one now
  b.t.job.shown!.answer!.bytes = { content: 36_000, request: 37_000 };
  expect(b.t.says()).toContain("90 % of one save");
  b.desk.close();
});

const STATES: [name: string, to: Partial<EffectLine>, stand: string, words: string[], keys: string[]][] = [
  ["waiting its turn", { ahead: 2 }, "queued", ["Waiting its turn", "2 before it"], ["cancel"]],
  ["on its way", { state: "sending" }, "sending", ["On its way"], []],
  ["can be taken back", { cancel_s: 42 }, "counting", ["On its way", "Take back 42"], ["cancel"]],
  ["ok", { state: "confirmed" }, "confirmed", ["Done and read back", "Go on: the map of tomorrow"], ["next", "close"]],
  ["refused", { state: "refused", code: "text_empty" }, "refused", ["Not sent", "There is no text yet."], ["close"]],
  ["drift", { state: "refused", code: "plan_differs", there: JSON.stringify({ title: "Winter evening, looking south", text: "Rain", stars: [] }) }, "drift", ["Not sent", "It is not what you saw any more.", "Rain", "Mine", "What is there"], ["take_mine", "keep_there"]],
  ["not certain", { state: "uncertain", code: "look_failed" }, "uncertain", ["Not sure", "It could not be looked up.", "Nothing is sent again by itself."], []],
  ["did it happen", { state: "uncertain", ask: "happened", code: "partly_done" }, "happened", ["Did it happen? Please look.", "Number that stands there"], ["yes", "no"]],
  ["sheets", { kind: "print", state: "uncertain", ask: "sheets", sheets_total: 3, printer: "Bench" }, "sheets", ["How many sheets came out?", "None came out", "Printer: Bench"], ["sheets:0", "sheets:1", "sheets:2", "sheets:3"]],
  ["the printer goes on", { kind: "print", state: "uncertain", ask: "sheets", sheets_total: 3, stop_printer_first: true }, "stop_printer", ["The printer may still print."], ["i_did_that"]],
  ["waits for the row", { state: "waiting" }, "row", ["Waits for the class list", `since ${TODAY}`], ["cancel"]],
  ["older than ten minutes", { ask: "still_yes" }, "still_yes", ["More than ten minutes ago. Still this text?"], ["still_yes", "cancel"]],
  ["restored", { state: "refused", code: "restored" }, "restored", ["this did not go out. Press again."], []],
];
test.each(STATES)("Q8 %s: said in words in the foot of the drawer, with its presses and no other", async (name, to, stand, words, keys) => {
  const b = await sentOff(), { t } = b;
  b.page.jobs.step(b.effect, to);
  await until(() => t.stand().is === stand && Object.entries(to).every(([k, v]) => t.job.line?.[k as keyof EffectLine] === v), name);
  const foot = t.drawn().find((n) => n.tag === "footer")!;
  for (const w of words) expect([name, w, t.says().includes(w)]).toEqual([name, w, true]);
  expect(t.stand().keys.map((k) => k.id)).toEqual(keys);
  expect(text(foot)).toContain(t.stand().says);
  // Never by colour or movement alone, and in Korean as well.
  b.desk.settings.language = "ko"; expect(t.stand().says).toMatch(/[가-힣]/); b.desk.settings.language = "en";
  // While its end is open nothing offers to send the same again; what is proven not to have gone out may be pressed anew.
  t.look();
  if (["sending", "uncertain", "happened", "sheets", "stop_printer"].includes(stand)) expect(t.off(SEND)).toBeDefined();
  if (stand === "restored") { expect(t.press(SEND)).toBe(""); await until(() => b.sent.length === 2); expect(b.sent[1]).not.toHaveProperty("replaces"); }
  // Closed, the tool says the same in one line, unless it is done.
  const line = toolSays(b.desk, star, VEGA);
  expect(line !== null).toBe(!["confirmed"].includes(t.stand().is));
  b.desk.close();
});

test("Q8 every question about an effect is answered in the drawer, and what the answer must name is asked for first", async () => {
  const answers: [Partial<EffectLine>, (t: Tool) => void, object][] = [
    [{ ask: "still_yes" }, (t) => t.press("stand:still_yes"), { do: "still_yes" }],
    [{ cancel_s: 30 }, (t) => t.press("stand:cancel"), { do: "cancel" }],
    [{ state: "uncertain", ask: "happened" }, (t) => { expect(t.press("stand:yes")).toBe("Which number stands there on the LMS?"); t.job.typed.set("number", "9100"); t.press("stand:yes"); }, { do: "his_word", happened: true, number: "9100" }],
    [{ state: "uncertain", ask: "happened" }, (t) => { t.press("no-number"); t.press("stand:yes"); }, { do: "his_word", happened: true, no_number: true }],
    [{ state: "uncertain", ask: "happened" }, (t) => t.press("stand:no"), { do: "his_word", happened: false }],
    [{ kind: "print", state: "uncertain", ask: "sheets", sheets_total: 2, stop_printer_first: true }, (t) => { expect(t.off("stand:sheets:1")).toBe("not there"); t.press("stand:i_did_that"); t.press("stand:sheets:1"); }, { do: "count_sheets", sheets: 1, printer_stopped: true }],
  ];
  for (const [to, act, press] of answers) {
    const b = await sentOff(); b.page.jobs.step(b.effect, to); await until(() => b.t.job.line?.ask === (to.ask ?? "nothing") && b.t.job.line.cancel_s === (to.cancel_s ?? 0));
    act(b.t); await until(() => b.sent.length === 2, JSON.stringify(press));
    expect(b.sent[1]).toMatchObject({ ...press, effect: b.effect });
    // The tool goes on standing for the effect, not for the answer to its question.
    expect(b.t.job.line?.effect ?? b.effect).toBe(b.effect);
    b.desk.close();
  }
});

test("Q8 the seconds to take it back run down on this device, and at none the key is gone", async () => {
  const b = await sentOff(); b.page.jobs.step(b.effect, { cancel_s: 60 }); await until(() => b.t.stand().is === "counting");
  b.clock.ms += 41_000; expect(b.t.says()).toContain("Take back 19");
  b.clock.ms += 20_000; expect(b.t.stand().is).toBe("queued");
  b.desk.close();
});

test("Q8 drift: his is kept beside what stands there; one press takes his on the new ground, the other keeps what is there, and neither loses a word", async () => {
  for (const choice of ["take_mine", "keep_there"] as const) {
    const b = await open(), { t } = b; t.job.set({ text: "Orion stood high" }); await until(() => t.job.ready); t.look(); t.press(SEND);
    await until(() => t.job.line !== undefined);
    b.page.jobs.there.set(VEGA, "Another hand drew here"); b.page.jobs.step(t.job.line!.effect, { state: "refused", code: "plan_differs", there: JSON.stringify({ text: "Rain" }) });
    await until(() => t.stand().is === "drift");
    expect(t.stand().both).toContainEqual({ word: "text", his: "Orion stood high", there: "Rain" });
    t.press(`stand:${choice}`); await until(() => t.job.ready && (choice === "take_mine" || b.sent.length === 2));
    if (choice === "take_mine") { expect([t.job.answer!.content["text"], b.sent.length]).toEqual(["Orion stood high", 1]); t.look(); expect(t.press(SEND)).toBe(""); await until(() => b.sent.length === 2); }
    else expect(b.sent[1]).toMatchObject({ do: "keep_there", what: "cism_week", object: VEGA });
    b.desk.close();
  }
});

test("Q8 locked, open for one, open for all: the kind is opened for one pupil, another one hears which is first, and after the read back it is opened for all", async () => {
  const b = await open({}, "locked"), { t } = b; t.look();
  expect([t.stand().is, t.off(SEND), t.says().includes("Opens with the first real use")]).toEqual(["locked", "Opens with the first real use", true]);
  t.press("stand:name_first"); await until(() => t.stand().is === "first");
  expect([b.sent[0], t.says().includes("Open for Vega")]).toMatchObject([{ do: "name_first", kind: "cism", subject: VEGA }, true]);
  const other = await b.tool(MIRA, { student: MIRA, day: TODAY }); other.look();
  const mira = other.job.answer!.press as Record<string, unknown>; mira["student"] = MIRA; mira["subject"] = MIRA;
  t.press(SEND); await until(() => t.job.line !== undefined);
  other.press(SEND); await until(() => other.stand().is === "first_waits");
  expect(other.says()).toContain("What you pressed for Vega 베가, 2027-01-11, is in the way: Waiting its turn");
  other.press("stand:close");
  b.page.jobs.step(t.job.line!.effect, { state: "confirmed" }); await until(() => t.stand().is === "confirmed");
  t.press("stand:open_kind"); await until(() => b.desk.gateOf("cism").state === "open");
  other.look(); expect(other.off(SEND)).toBeUndefined();
  b.desk.close();
});

test("Q8 after a restore nothing goes out before he has looked: the lost presses stand above every tool that sends, and one press of his lifts it", async () => {
  const b = await open(), { t } = b; t.look();
  b.page.jobs.beside.restores = [{ key: "restore-1", revision: "r1", since: "2027-01-11T08:00:00Z", found_at: "2027-01-11T09:00:00Z", lost: 2, presses: [{ at: "2027-01-11T08:10:00Z", do: "remind", object: "", student: MIRA }] }];
  b.page.jobs.tellBeside(); await until(() => t.stand().is === "restore_unseen");
  expect(t.off(SEND)).toBe("The store was restored. First look at what is missing.");
  for (const w of ["The store lost these presses", "2 presses are missing here", "Mira 미라", "Looking does not press any of them again."]) expect([w, t.says().includes(w)]).toEqual([w, true]);
  // The same above the board, for whoever opens no tool; and on this page only, no press of a kind goes out.
  expect(text(asideBar(b.desk))).toContain("The store was restored"); expect(text(asideDrawer(b.desk))).toContain("I have looked");
  t.press("stand:see_restore"); await until(() => t.stand().is === "idle");
  expect(b.sent).toMatchObject([{ do: "see_restore", restore: "restore-1", saw: { "store_restore:restore-1": "r1" } }]);
  t.look(); expect(t.press(SEND)).toBe(""); await until(() => b.sent.length === 2);
  b.desk.close();
});

test("Q8 while the restored store is compared no press is taken: one that cannot wait is off, one that can is kept, and after a minute he hears who is missing", async () => {
  const b = await open(), { t } = b; t.look();
  b.page.jobs.store = "restored"; b.desk.hear({ is: "health", seq: 99, store: "restored", lms: "here" });
  expect(t.off(SEND)).toBeDefined(); expect(t.says()).toContain("The store was restored and is being compared.");
  expect(t.says()).not.toContain("Waits for the runner");
  b.clock.ms += 61_000; expect(t.says()).toContain("Waits for the runner since");
  b.desk.give({ ...(t.job.answer!.press as object), tap: "tap-by-hand", at: "2027-01-11T09:30:00Z", device: "pc", saw: {} } as never);
  expect([b.desk.said.get("tap-by-hand")?.answer, b.sent]).toMatchObject([{ is: "refused", code: "store_restored" }, []]);
  b.desk.close();
});

test("Q8 something that went out unknown to the store stops its kind until he has looked", async () => {
  const b = await open(), { t } = b; t.look();
  b.page.jobs.beside.strays = [{ key: "s1", revision: "r", kind: "cism", source: "journal", subject: VEGA, day: TODAY, what: "one map", found_at: "2027-01-11T09:00:00Z" }]; b.page.jobs.tellBeside();
  await until(() => t.stand().is === "stray_unseen"); expect(t.off(SEND)).toContain("Something went out that this store does not know");
  t.press("stand:look"); expect(b.desk.sheet).toEqual({ is: "aside" });
  b.desk.seeStray(b.desk.strays[0]!); await until(() => t.stand().is === "idle");
  b.desk.close();
});

test("Q8 no line: the button is off with the reason, what he wrote stays, and nothing goes later by itself", async () => {
  const b = await open(), { t } = b; t.look(); t.job.set({ text: "written without a line" });
  b.page.setLine({ away: true }); await until(() => t.job.why !== "");
  expect([t.off(SEND), t.says().includes("written without a line"), t.stand().is]).toEqual(["No line.", true, "no_line"]);
  t.press(SEND); b.desk.show(null);
  b.page.setLine({ away: false }); await until(() => b.desk.outbox.line); await t.job.ask(); await wait(30);
  expect([b.sent, (await b.tool(VEGA, INPUT)).says().includes("written without a line")]).toEqual([[], true]);
  t.look(); expect(t.off(SEND)).toBeUndefined();
  b.desk.close();
});

test("Q8 a press is seen at once and never lost: a double tap, a line cut in the middle, the page opened again, a second device", async () => {
  const b = await open(), { t } = b; b.page.setLine({ slow: 40 }); t.look();
  expect(t.press(SEND)).toBe(""); expect([t.stand().is, t.press(SEND)]).toEqual(["pressed", "Pressed, being kept"]); // at once, and once
  await until(() => t.job.line !== undefined);
  expect(b.sent.length).toBe(1);
  const effect = t.job.line!.effect;
  b.page.setLine({ slow: 0 });
  // The page is opened again, and a phone beside it: both show the effect from the row, without the press.
  for (const size of ["pc", "phone"] as const) {
    const c = await bench({ faces: [star], page: b.page, size }), u = await c.tool(VEGA, INPUT);
    expect([size, u.stand().is, u.job.line?.effect]).toEqual([size, "queued", effect]);
    c.desk.close();
  }
  // It was sent and the line broke: nobody knows, he is told so, and the effect on the board is the answer.
  const d = await open(), answer = d.page.press.bind(d.page); d.t.look();
  d.page.press = async (p) => { await answer(p); throw new Error("cut"); };
  d.t.press(SEND); await until(() => d.t.job.line !== undefined);
  expect([d.t.stand().is, d.t.job.line!.effect]).toEqual(["queued", effectKey(d.t.job.tap)]);
  b.desk.close(); d.desk.close();
});

test("Q8 a second press for the same thing asks whether it takes the place of the first, and names it", async () => {
  const b = await sentOff(), { t } = b;
  // The second half of a double tap: the same again takes no place of anything.
  t.look(); expect([t.off(SEND), t.press(SEND), b.sent.length]).toEqual(["Nothing has changed.", "Nothing has changed.", 1]);
  t.job.set({ text: "a better word" }); await until(() => t.job.ready); t.look();
  expect(t.press(SEND)).toBe(""); await until(() => b.sent.length === 2);
  expect(b.sent[1]).toMatchObject({ replaces: b.effect });
  b.desk.close();
  // Another device pressed first, and this page has not heard of it.
  const c = await open(); c.t.look(); const phone = c.t.job.answer!.press as Record<string, unknown>;
  c.page.setLine({ away: true }); c.page.answer({ ...phone, tap: "tap-of-phone", at: "2027-01-11T09:00:00Z", device: "phone", saw: {}, decided: { proposal_by: "nobody", seen: [], options: ["x"], blind: false, on_paper_first: false } } as never); await wait(10); c.page.setLine({ away: false });
  await until(() => c.desk.outbox.line); (c.desk as unknown as { effects: Map<string, unknown> }).effects.clear(); c.desk.linesOf = () => [];
  await until(() => c.t.off(SEND) === undefined); c.t.press(SEND); await until(() => c.t.stand().is === "slot_taken");
  c.t.press("stand:take_mine"); await until(() => c.sent.length === 3);
  expect(c.sent[2]).toMatchObject({ do: "approve_text", replaces: effectKey("tap-of-phone") });
  c.desk.close();
});

/** The same tool without an effect: its press is one that may wait. */
const quiet: Face = { ...star, effects: [], leave: () => null, presses: { ...star.presses, approve_text: (job) => { job.give({ do: "keep_note", student: job.subject, kind: "thought", way: "typed", text: String(job.answer?.content["text"]) }); } } };
test("Q9 a job without an effect outside knows kept, refused, changed since and no line; there a press is kept on the device and counted", async () => {
  const b = await open({ faces: [quiet] }), { t } = b; t.look();
  expect(t.drawn().filter((n) => /^station( |$)/.test(String(n.props.class))).length).toBe(2); // Pressed, Kept
  b.page.setLine({ away: true }); await wait(5);
  expect(t.press(SEND)).toBe(""); await until(() => t.stand().is === "kept_here");
  expect([b.desk.outbox.count, t.says().includes("Not sent yet"), (await b.device.taps.all() as { taps: unknown[] }).taps.length]).toEqual([1, true, 1]);
  b.page.setLine({ away: false }); b.desk.outbox.wake(); await until(() => t.stand().is === "kept");
  expect(b.sent.length).toBe(1);
  const answer = b.page.answer.bind(b.page); let first = true;
  b.page.answer = (p) => (first ? ((first = false), { is: "question", tap: p.tap, code: "changed_since", now: [{ object: "field_note:x", revision: "r2", label: "", at: "2027-01-11T09:00:00Z", device: "phone", fields: { text: "from the phone" } }], choices: ["keep_theirs", "take_mine", "look"] }) : answer(p));
  t.look(); t.press(SEND); await until(() => t.stand().is === "changed");
  expect(t.stand().both).toEqual([{ word: "text", his: "Seen from the roof, wind from the west.", there: "from the phone" }]);
  t.press("stand:take_mine"); await until(() => t.stand().is === "kept"); expect(b.sent.length).toBe(2);
  b.desk.close();
});

test("Q10 the phone shows the same words and values in the same order, four blocks a page, and no value fewer", async () => {
  const pc = await open(), phone = await open({ size: "phone" }), words = (t: Tool): string[] => t.drawn().filter((n) => String(n.props.class).startsWith("block")).map((n) => text(n).replace(/\s+/g, " "));
  expect(words(phone.t)).toEqual(words(pc.t));
  expect(phone.t.drawn().filter((n) => String(n.props["data-press"]).startsWith("does:")).map((n) => n.props["data-press"])).toEqual(pc.t.drawn().filter((n) => String(n.props["data-press"]).startsWith("does:")).map((n) => n.props["data-press"]));
  pc.desk.close(); phone.desk.close();
});

test("Q11 no code, key, digest or name of a tool stands on the sheet or in the foot; the code of a refusal stands behind Details", async () => {
  const b = await sentOff(), { t } = b; b.page.jobs.step(b.effect, { state: "refused", code: "text_too_long" }); await until(() => t.stand().is === "refused");
  const no = [b.effect, t.job.answer!.digest, t.job.answer!.base, VEGA, "text_too_long", "approve_text", "edu-ops"];
  for (const x of no) expect([x, t.says().includes(x)]).toEqual([x, false]);
  t.press("details"); expect(t.says()).toContain("text_too_long");
  // Every state has its words in both languages.
  for (const c of ["restored_press_again", "waits_for_runner", "look_all_first"]) expect([knows(c), say(c, "ko") !== say(c, "en")]).toEqual([true, true]);
  expect(Object.keys(WORDS).length).toBeGreaterThan(100);
  b.desk.close();
});

test("Q12 a tool hangs out for what our store says, of any day, until it is done or he says \"Not this time\"; that can be taken back", async () => {
  const b = await bench({ faces: [star], kinds: [starMap] }), p = (): ReturnType<Bench["desk"]["pupils"]>[number] => b.desk.pupils().find((x) => x.key === MIRA)!, rows = (): number => waitingFor(b.desk, star, p()).length;
  b.page.jobs.open("cism"); await wait();
  expect(rows()).toBe(1);
  const machine = all(shelf(b.desk, p(), b.desk.faces)).find((n) => n.props["data-press"] === `job:star_map:${MIRA}`)!;
  expect([machine.props.class, machine.props["aria-label"]]).toEqual(["machine waits", "Star map, 1 open"]);
  const t = await b.tool(MIRA, star.input(p(), waitingFor(b.desk, star, p())[0], TODAY) as object);
  t.press("stand:leave_out"); expect([rows(), b.desk.sheet]).toEqual([0, null]); // at once
  await until(() => b.sent.length === 1 && b.desk.leftOf(MIRA).length === 1);
  expect(b.sent[0]).toMatchObject({ do: "leave_out", what: "report", student: MIRA, on: TODAY, in_force: true, saw: { [`left_out:report|${t.job.input["note"]}`]: "" } });
  // Another page has the same from the board.
  const c = await bench({ faces: [star], page: b.page }); expect(waitingFor(c.desk, star, c.desk.pupils().find((x) => x.key === MIRA)!).length).toBe(0); c.desk.close();
  const x = b.desk.leftOf(MIRA)[0]!; b.desk.leave(x.what, x.object, MIRA, false); expect([rows(), b.desk.leftOf(MIRA)]).toMatchObject([1, [{ back: true, sent: false }]]);
  await until(() => b.sent.length === 2); expect(b.sent[1]).toMatchObject({ in_force: false, saw: { [`left_out:report|${t.job.input["note"]}`]: expect.stringMatching(/.+/) } });
  await until(() => b.desk.leftOf(MIRA).length === 0);
  b.desk.close();
});

test("Q8 what came to its end while the line was gone is read from the whole board: the tool says it is done, not that nobody knows", async () => {
  const b = await open(); b.page.answer = () => { throw new Error("the line broke"); };
  b.t.look(); b.t.press(SEND); await until(() => b.t.job.said?.how === "refused"); expect(b.t.stand()).toMatchObject({ is: "refused", code: "answer_lost" });
  expect(b.t.stand().says).not.toMatch(/Not sent/);
  const row = (state: string) => ({ part: "effect" as const, student: VEGA, key: effectKey(b.t.job.tap), revision: "r", about: "", label: "", state, kind: "cism", day: TODAY, n: 0, text: "", early: 0, copied: 0, was: "" }), board = b.desk.board!;
  b.desk.hear({ is: "board", seq: board.seq + 1, board: { ...board, seq: board.seq + 1, rows: [...board.rows, row("confirmed")] } });
  expect([b.t.job.said?.how, b.t.stand().is, b.desk.unsettled()]).toEqual(["kept", "confirmed", []]);
  b.desk.close();
});

test("Q13 a tool knows when it was opened, how often he pressed and when it ended, and no word of what he wrote", async () => {
  const b = await open(), { t } = b; t.look(); b.clock.ms += 5000; t.press(SEND); await until(() => t.job.line !== undefined);
  expect(t.job.work).toMatchObject({ opened: 1, presses: 1, typed: 0, from: Date.parse("2027-01-11T09:30:00Z"), until: Date.parse("2027-01-11T09:30:05Z") });
  b.desk.close();
});

test("Q88 after each end a key goes on or the tool is as before: no state is a dead end", async () => {
  const b = await sentOff(), { t } = b; b.page.jobs.step(b.effect, { state: "confirmed" }); await until(() => t.stand().is === "confirmed");
  t.press("stand:next"); await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.input["day"] === "2027-01-12");
  b.desk.close();
  for (const [name, to] of STATES.map((s) => [s[0], s[1]] as const)) {
    const c = await sentOff(); c.page.jobs.step(c.effect, to); await until(() => c.t.job.line?.state === (to.state ?? "queued"), name); c.t.look();
    // Either a press of his, or it goes on by itself.
    expect([name, c.t.stand().keys.length > 0 || c.t.stand().ball === "rolls" || c.t.off(SEND) === undefined || c.t.says().includes("looked up")]).toEqual([name, true]);
    c.desk.close();
  }
  const d = await sentOff(); d.page.jobs.step(d.effect, { state: "refused", code: "text_empty" }); await until(() => d.t.stand().is === "refused");
  d.t.press("stand:close"); await until(() => d.t.stand().is === "idle"); d.t.look(); expect(d.t.off(SEND)).toBeUndefined();
  d.desk.close();
});
