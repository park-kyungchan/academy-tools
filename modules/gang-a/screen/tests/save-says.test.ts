/** "Save" keeps the typing, reads the draft anew and only then sends (R2, R92). Wherever that ends before the end, the page says so where he pressed, and what he has to press. */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { recordKey, storeRef } from "../../contract/keys.ts";
import type { Desk } from "../desk.ts";
import { ServiceSaid, type JobShown } from "../transport/port.ts";
import { outcome, toTell } from "../views/outcome.ts";
import { act, Room, VEGA } from "./jobs/daily-record-day.ts";
import { all, text, until, wait } from "./jobs/open.ts";
import { quickPauses } from "./quick.ts";

quickPauses();
setDefaultTimeout(30_000);
let room: Room;
afterEach(async () => { await room?.close(); });
type Tool = Awaited<ReturnType<Room["tool"]>>;
const approvals = (): number => room.sent.filter((p) => p.do === "approve_text").length;
/** The foot in his words: how it stands, what it says, and what is on the key under his finger. */
const foot = (t: Tool): { is: unknown; says: string; key: string; off: boolean } => {
  const f = t.drawn().find((n) => String(n.props.class).startsWith("foot "))!, k = all(f).find((n) => String(n.props["data-press"]).startsWith("does:"))!;
  return { is: f.props["data-stand"], says: text(all(f).find((n) => String(n.props.class) === "state")).replace(/\s+/g, " ").trim(), key: text(k).replace(/\s+/g, " ").trim(), off: k.props["aria-disabled"] !== undefined };
};
async function typed(memo = "- last words"): Promise<Tool> {
  room = await new Room().open();
  const t = await room.tool();
  t.type("lessonMemo", memo);
  await until(() => t.job.ready && t.job.answer?.code !== "reading");
  return t;
}
/** "Save" is pressed, the typing is kept, and the draft that has to be read anew is in the hand of the test. */
async function pressed(): Promise<{ t: Tool; real: Room["desk"]["transport"]["job"]; end: (f: (real: () => Promise<JobShown>) => Promise<JobShown>) => Promise<void> }> {
  const t = await typed(), { transport } = room.desk, real = transport.job.bind(transport), waiting: ((x: Promise<JobShown>) => void)[] = [];
  let ask = (): Promise<JobShown> => Promise.reject(new Error("not asked"));
  transport.job = (kind, a) => { ask = () => real(kind, a); return new Promise((done) => waiting.push(done)); };
  expect(room.save(t)).toBe("");
  await until(() => !t.job.unkept && waiting.length > 0, "the typing is kept, the draft is asked for");
  expect([t.job.chained, foot(t).is, approvals()]).toEqual([true, "pressed", 0]);
  return { t, real, end: async (f) => { transport.job = real; for (const done of waiting.splice(0)) done(f(ask)); await until(() => !t.job.chained, "over"); } };
}

test("the line is lost after the typing was kept: at once the foot says that it is not saved, why, that the text stays, and names the key; when the line is back the key takes the press", async () => {
  const { t, real } = await pressed();
  room.desk.outbox.line = false; room.desk.outbox.lost();
  // In the same moment, not when the line is back and not after a minute.
  expect(t.job.chained).toBe(false);
  expect(foot(t)).toMatchObject({ is: "stopped", says: "Not saved No line. The text is kept. Once the line is back, press “Save again”." });
  // The reason stands above; the key does not say another one.
  expect([foot(t).key, foot(t).off]).toEqual(["Save again", true]);
  room.desk.transport.job = real; room.desk.outbox.wake();
  await until(() => !foot(t).off, "the key is his again", 5000); await t.settled();
  // The draft that came by itself meanwhile has taken nothing of it away.
  expect([foot(t).is, foot(t).says, approvals()]).toEqual(["stopped", "Not saved The line broke meanwhile. The text is kept. Press “Save again”.", 0]);
  expect(room.save(t)).toBe(""); expect(foot(t).is).toBe("pressed");
  await until(() => approvals() === 1, "approved", 8000); await until(() => foot(t).is !== "pressed"); expect(foot(t).key).not.toContain("again");
});

test("the line is lost before the typing is kept: it says that the text lies on this device, later that it is kept, and that it is not saved all the while", async () => {
  const t = await typed(), { transport } = room.desk, press = transport.press.bind(transport), outbox = transport.outbox.bind(transport);
  transport.press = () => Promise.reject(new Error("line_away")); transport.outbox = () => Promise.reject(new Error("line_away"));
  expect(room.save(t)).toBe("");
  await until(() => foot(t).is === "stopped", "it says so", 5000);
  expect([t.job.unkept, foot(t).says]).toEqual([true, "Not saved No line. The text is kept on this device. Once the line is back, press “Save again”."]);
  transport.press = press; transport.outbox = outbox; room.desk.outbox.wake();
  await until(() => !t.job.unkept && !foot(t).off, "kept by itself", 8000); await t.settled();
  expect([room.record()?.["lesson_memo"], foot(t).is, foot(t).says.includes("The text is kept. Press “Save again”."), approvals()]).toEqual(["- last words", "stopped", true, 0]);
});

test("the draft comes back with a code, or the store is silent: it says which, and what to press first", async () => {
  const a = await pressed();
  await a.end(async (ask) => { const x = await ask(); return { ...x, answer: { ...x.answer!, code: "academy_transport_failed" } }; });
  expect(foot(a.t)).toMatchObject({ is: "stopped", says: "Not saved The LMS does not answer. The text is kept. Press “Read again”, then “Save again”." });
  expect(a.t.press("stand:read_again")).toBe(""); await until(() => !foot(a.t).off, "read again", 5000);
  expect(foot(a.t).says).toBe("Not saved The LMS does not answer. The text is kept. Press “Save again”."); await room.close();

  const b = await pressed();
  await b.end(() => Promise.reject(new ServiceSaid("job", 503)));
  expect(foot(b.t)).toMatchObject({ is: "stopped", says: "Not saved The store does not answer. The text is kept. Press “Read again”, then “Save again”." }); expect(approvals()).toBe(0);
});

test("the new draft shows the same and its key is off, or another press holds the record: nothing went out, and it says so", async () => {
  const a = await pressed();
  await a.end(async (ask) => { const x = await ask(); return { ...x, view: { ...x.view, presses: x.view.presses.map((p) => ({ ...p, off: "nothing_changed" })) } }; });
  expect(foot(a.t).is).toBe("stopped"); expect(foot(a.t).says).toStartWith("Not saved"); expect(approvals()).toBe(0); await room.close();

  const b = await pressed(), held = b.t.job.heldForApproval.bind(b.t.job);
  b.t.job.heldForApproval = () => "being_kept"; await b.end((ask) => ask()); b.t.job.heldForApproval = held;
  expect(foot(b.t)).toMatchObject({ is: "stopped", says: "Not saved Another press was still being kept. The text is kept. Press “Save again”." }); expect(approvals()).toBe(0);
});

test("the service puts the kept typing aside: the save that waited for it says that it did not go, and that the text is only on this page", async () => {
  const t = await typed(), { transport } = room.desk;
  transport.press = async (p) => ({ is: "aside", tap: p.tap, code: "any_other" }); transport.outbox = async (ps) => ps.map((p) => ({ is: "aside", tap: p.tap, code: "any_other" }));
  expect(room.save(t)).toBe("");
  await until(() => !t.job.chained, "over", 5000);
  expect(foot(t).is).toBe("stopped"); expect(foot(t).says).toStartWith("Not saved The store could not take this press."); expect(foot(t).says).toContain("Kept only while this page is open. Press “Save again”."); expect(approvals()).toBe(0);
});

test("an earlier save of this record stands as done: what is said is that the new text is not saved, never 'Done'", async () => {
  const t = await typed();
  expect(room.save(t)).toBe(""); await until(() => approvals() === 1 && t.job.line !== undefined, "the first save", 8000);
  const effect = t.job.line!; room.desk.effects.set(effect.effect, { ...effect, state: "confirmed", ask: "nothing" }); await t.settled();
  t.type("lessonMemo", "- other words"); await t.settled(); const job = room.desk.transport.job;
  room.desk.transport.job = () => new Promise(() => {});
  expect(room.save(t)).toBe(""); await until(() => !t.job.unkept); room.desk.outbox.line = false; room.desk.outbox.lost();
  expect(foot(t)).toMatchObject({ is: "stopped" }); expect(foot(t).says).toStartWith("Not saved No line."); room.desk.transport.job = job;
});

test("an earlier save of this record has not ended yet: he reads that the new text is not saved AND how the earlier one stands, and what is to be pressed now", async () => {
  const t = await typed();
  expect(room.save(t)).toBe(""); await until(() => approvals() === 1 && t.job.line !== undefined, "the first save", 8000); await t.settled();
  const first = t.job.line!, stands = (state: typeof first.state, code = ""): void => { room.desk.effects.set(first.effect, { ...first, state, code, ask: "nothing" }); };
  stands("queued"); t.type("lessonMemo", "- other words"); await t.settled(); const job = room.desk.transport.job;
  room.desk.transport.job = () => new Promise(() => {});
  expect(room.save(t)).toBe(""); await until(() => !t.job.unkept); room.desk.outbox.line = false; room.desk.outbox.lost();
  const key = (): string | undefined => { const k = t.node("stand:cancel"); return k && (k.props["aria-disabled"] === undefined ? "on" : "off"); };
  expect([foot(t).says, key()]).toEqual(["Not saved No line. The text is kept. Your earlier save: Waiting its turn. Once the line is back, press \u201cSave again\u201d.", "off"]);
  room.desk.transport.job = job; room.desk.outbox.wake(); await until(() => room.desk.outbox.line && t.job.ready, "the line is back", 5000); await t.settled();
  // What waits can be taken back, or the new press takes its place.
  for (const [state, word] of [["queued", "Waiting its turn"], ["waiting", "Waits for the class list"]] as const) {
    stands(state); expect([foot(t).is, foot(t).says, foot(t).off, key()]).toEqual(["stopped", `Not saved The line broke meanwhile. The text is kept. Your earlier save: ${word}. Press \u201cSave again\u201d.`, false, "on"]);
  }
  // What is on its way cannot be taken back, and nothing goes beside it: he is not told to press a key that is off.
  stands("sending"); expect([foot(t).says, foot(t).off, key()]).toEqual(["Not saved The line broke meanwhile. The text is kept. Your earlier save: On its way. Once that has ended, press \u201cSave again\u201d.", true, undefined]);
  stands("uncertain", "answer_lost"); expect(foot(t).says).toContain(`Your earlier save: Not sure. ${room.desk.word("answer_lost")} It is being looked up. Nothing is sent again by itself. Once that has ended, press`); expect([foot(t).off, key()]).toEqual([true, undefined]);
  room.desk.settings = { ...room.desk.settings, language: "ko" }; stands("sending"); expect(foot(t).says).toContain("앞서 누르신 저장: 진행 중. 그것이 끝나면 ‘다시 저장’ 버튼을 눌러 주세요."); room.desk.settings = { ...room.desk.settings, language: "en" };
  stands("confirmed"); expect([foot(t).is, foot(t).says.includes("earlier save"), foot(t).off]).toEqual(["stopped", false, false]);
  // The new press names the one that waits, so the store puts it in its place and never beside it.
  stands("queued"); expect(room.save(t)).toBe(""); await until(() => approvals() === 2, "approved", 8000);
  expect((room.sent.filter((p) => p.do === "approve_text")[1] as { replaces?: string }).replaces).toBe(first.effect);
});

test("what he saw has changed meanwhile: the record says it in the same words, not that a first part is saved", async () => {
  const { t, end } = await pressed();
  await end(async (ask) => { const x = await ask(); return { ...x, view: { ...x.view, pages: x.view.pages.map((p) => ({ ...p, blocks: p.blocks.map((b) => (b.is === "edit" && b.field === "progress" ? { ...b, text: "- another line" } : b)) })) } }; });
  expect([t.job.stopped, foot(t).says]).toEqual(["not_what_you_saw", "Not saved It is not what you saw any more. The text is kept. Look, then press “Save again”."]);
});

test("he is elsewhere when it ends: the page that he looks at says whose record it is and why, and opens it; once read there it is not told again", async () => {
  const { t } = await pressed(), { desk } = room;
  desk.show(null); expect(toTell(desk)).toBeUndefined();
  desk.outbox.line = false; desk.outbox.lost();
  const card = (): ReturnType<typeof all> => all(outcome(desk, toTell(desk)!));
  expect(text(card()[0]).replace(/\s+/g, " ").trim()).toBe(`${PUPILS.vega.name}, Record Not saved The line broke meanwhile. Open it Close`);
  card().find((n) => n.props["data-press"] === `cut:open:${t.job.id}`)!.props.press!();
  await until(() => desk.sheet?.is === "job" && desk.sheet.job === t.job); expect([toTell(desk), foot(t).is, desk.pupil()?.key]).toEqual([undefined, "stopped", VEGA]);
  desk.show(null); await wait(20); expect(toTell(desk)).toBeUndefined();
});

/** On the phone he opens the same record, changes it perhaps, and saves it; the PC hears that it was read back. */
async function savedOnPhone(pc: Desk, memo = ""): Promise<void> {
  const before = approvals(), device = room.device; Object.assign(room, { device: madeUpDevice() });
  const phone = await room.page(), t = await room.tool();
  try {
    expect(t.value("lessonMemo")).toBe("- last words");
    if (memo) { t.type("lessonMemo", memo); await until(() => room.record()?.["lesson_memo"] === memo, "kept", 8000); await t.settled(); }
    expect(room.save(t)).toBe(""); await until(() => approvals() === before + 1 && room.record()?.["state"] === "approved" && t.job.line?.state === "queued", "approved on the phone", 8000);
    room.keep(act("settle_record", { this: storeRef("lesson_record", recordKey(VEGA, TODAY)), state: "on_lms" }));
    // The PC has heard of the save before it hears that it was read back.
    await until(() => pc.lineAt(t.job.line!.effect) !== undefined && pc.rows().some((r) => r.part === "record" && r.student === VEGA && r.state === "on_lms"), "the PC knows of it", 8000);
    pc.hear({ is: "effect", seq: 0, line: { ...t.job.line!, state: "confirmed", ask: "nothing" } });
  } finally { phone.close(); Object.assign(room, { device }); room.desk = pc; }
}
for (const earlier of [false, true]) test(`cut on the PC, then the same text is saved on the phone and read back: the cut is over, in the foot and outside the tool (${earlier ? "after an earlier save of this page" : "the first save"})`, async () => {
  const t = await typed(earlier ? "- first words" : undefined), { desk } = room;
  if (earlier) {
    expect(room.save(t)).toBe(""); await until(() => approvals() === 1 && t.job.line !== undefined, "the first save", 8000);
    room.keep(act("settle_record", { this: storeRef("lesson_record", recordKey(VEGA, TODAY)), state: "on_lms" }));
    desk.hear({ is: "effect", seq: 0, line: { ...t.job.line!, state: "confirmed", ask: "nothing" } }); await t.settled();
    t.type("lessonMemo", "- last words"); await until(() => room.record()?.["lesson_memo"] === "- last words", "kept", 8000); await t.settled();
  }
  const { transport } = desk, job = transport.job; transport.job = () => new Promise(() => {});
  expect(room.save(t)).toBe(""); await until(() => !t.job.unkept); desk.show(null);
  desk.outbox.line = false; desk.outbox.lost(); expect(toTell(desk)).toEqual({ cut: t.job });
  transport.job = job; desk.outbox.wake(); await until(() => desk.outbox.line && t.job.ready, "the line is back", 5000);
  expect(toTell(desk)).toEqual({ cut: t.job });
  await savedOnPhone(desk);
  await until(() => t.job.cut === "", "the cut is over", 5000);
  const f = all(t.drawn().find((n) => String(n.props.class).startsWith("foot "))!);
  expect([toTell(desk), f[0]!.props["data-stand"], /Not saved|again/.test(text(f[0]))]).toEqual([undefined, "confirmed", false]);
});

test("cut on the PC, then another text is saved on the phone: the PC, which still shows his own, goes on saying 'not saved', and its key does not say 'saved'", async () => {
  const { t, real } = await pressed(), { desk } = room;
  desk.outbox.line = false; desk.outbox.lost(); desk.transport.job = real; desk.outbox.wake(); await until(() => desk.outbox.line && t.job.ready, "the line is back", 5000);
  await savedOnPhone(desk, "- words of the phone");
  // The page draws at once, while the draft of before still lies there: that one must not count as what was read back.
  expect(t.job.ready).toBe(false); foot(t);
  await until(() => t.job.ready && t.job.answer?.saw?.[`lesson_record:${recordKey(VEGA, TODAY)}`] === room.h.revision(`lesson_record:${recordKey(VEGA, TODAY)}`), "read anew", 5000); await wait(30);
  expect(t.job.off(t.job.shown!.view.presses[0]!)).not.toBe("daily_record.saved_unchanged");
  expect([t.value("lessonMemo"), foot(t).is, foot(t).says.startsWith("Not saved")]).toEqual(["- last words", "stopped", true]);
});

test("in Korean", async () => {
  const { t } = await pressed(); room.desk.settings = { ...room.desk.settings, language: "ko" };
  room.desk.outbox.line = false; room.desk.outbox.lost();
  expect(foot(t).says).toBe("저장 안 됨 연결이 끊겼습니다. 쓰신 내용은 남아 있습니다. 연결되면 ‘다시 저장’ 버튼을 눌러 주세요."); expect(foot(t).key).toBe("다시 저장");
});
