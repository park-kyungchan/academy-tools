/**
 * The last round of the lesson record: what a fresh reader found (research/eval/daily_record/second), and his frequent endings.
 * On the service whole (`Room`) wherever the store has a word in it; on the invented class where several pupils follow each other.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { PUPILS, SITTINGS, TODAY } from "../../../contract/invented/class.ts";
import dailyRecord from "../../../contract/job/kinds/daily-record.ts";
import { answerKey, recordKey, storeRef as ref } from "../../../contract/keys.ts";
import { Desk } from "../../desk.ts";
import type { Node0 } from "../../dom.ts";
import { exampleOf, FACES } from "../../faces.ts";
import { inventedBoard } from "../../invented/make.ts";
import type { OpenJob } from "../../job.ts";
import face from "../../jobs/daily-record.ts";
import { ABSENT_LINE, model, movedOf } from "../../jobs/model/daily-record.ts";
import { layoutOf } from "../../layout.ts";
import { standOf } from "../../stand.ts";
import { InventedClass } from "../../transport/invented.ts";
import { drawer } from "../../views/rest.ts";
import { bringWords } from "../../words.ts";
import { act, check, core, fromLms, homework, judged, PAPERS, Room, VEGA, type Tool } from "./daily-record-day.ts";
import { all, text, until, wait } from "./open.ts";
import { quickPauses, TENTH } from "../quick.ts";

quickPauses();

setDefaultTimeout(30_000);
let room: Room | undefined, desk: Desk | undefined, page: InventedClass;
afterEach(async () => { await room?.close(); room = undefined; desk?.close(); desk = undefined; });

// ---- Several pupils, one after the other ----
async function opened(who: string, language: "en" | "ko" = "en"): Promise<OpenJob> {
  if (!desk) {
    page = new InventedClass(inventedBoard(), exampleOf, undefined, [dailyRecord]);
    page.jobs.open("daily_record", "open", who);
    bringWords([...FACES, face]);
    desk = new Desk(page, madeUpDevice(), () => {});
    desk.faces = [...FACES.filter((f) => f.kind !== face.kind), face];
    await desk.open();
    desk.settings = { ...desk.settings, language };
  }
  return (await desk.openJob("daily_record", who, { student: who, day: TODAY }))!;
}
const drawn = (): Node0[] => all(drawer(desk!, layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 })));
const key = (id: string): Node0 | undefined => drawn().find((n) => n.props["data-press"] === id);
const cls = (c: string): Node0 | undefined => drawn().find((n) => String(n.props.class).split(" ").includes(c));
const says = (n: Node0 | undefined): string => (n ? text(n).replace(/\s+/g, " ").trim() : "");
const see = (job: OpenJob): void => job.saw(job.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i));
async function saved(who: string): Promise<OpenJob> {
  const job = await opened(who, "ko");
  see(job);
  job.press(job.shown!.view.presses[0]!);
  await until(() => job.line?.state === "queued", "queued", 8000);
  return job;
}

test("0 the record just sent stands above the next leaf with its Cancel, and goes when it is read back", async () => {
  const vega = await saved(PUPILS.vega.key), effect = vega.line!.effect, name = PUPILS.vega.name;
  expect(cls("dr-way")).toBeUndefined();
  key("next_pupil")!.props.press!();
  await until(() => desk!.sheet?.is === "job" && desk!.sheet.job.subject !== PUPILS.vega.key && desk!.sheet.job.ready, "the next leaf");
  expect(says(cls("dr-way"))).toBe(`${name}: 순서 대기 취소`);
  page.jobs.step(effect, { state: "sending" });
  await until(() => says(cls("dr-way")) === `${name}: 진행 중`, "on its way");
  page.jobs.step(effect, { state: "confirmed" });
  await until(() => cls("dr-way") === undefined, "gone");
});

test("0 a refused record says so above every leaf, and one press opens it", async () => {
  const vega = await saved(PUPILS.vega.key), effect = vega.line!.effect;
  await opened(PUPILS.altair.key);
  page.jobs.step(effect, { state: "refused", code: "text_too_long" });
  await until(() => says(cls("dr-way")) === `${PUPILS.vega.name}: 저장 안 됨 열기`, "refused");
  await opened(PUPILS.mira.key);
  expect(says(cls("dr-way"))).toBe(`${PUPILS.vega.name}: 저장 안 됨 열기`);
  key("way:open")!.props.press!();
  await until(() => desk!.sheet?.is === "job" && desk!.sheet.job.subject === PUPILS.vega.key, "his leaf");
  // On his own leaf the foot says it.
  expect(cls("dr-way")).toBeUndefined();
});

test("0 Cancel from the next leaf takes it back, says so, and leads to it", async () => {
  const vega = await saved(PUPILS.vega.key);
  await opened(PUPILS.altair.key);
  key("way:cancel")!.props.press!();
  await until(() => vega.line?.state === "cancelled", "taken back");
  await until(() => says(cls("dr-way")) === `${PUPILS.vega.name}: 멈췄습니다. 보낸 것이 없습니다 열기`, "said");
});

test("0 of two on their way the newest stands there, and one that was refused before both", async () => {
  const vega = await saved(PUPILS.vega.key), altair = await saved(PUPILS.altair.key);
  await opened(PUPILS.mira.key);
  expect(says(cls("dr-way"))).toBe(`${PUPILS.altair.name}: 순서 대기 취소 외 1명`);
  page.jobs.step(vega.line!.effect, { state: "refused", code: "text_too_long" });
  await until(() => says(cls("dr-way")) === `${PUPILS.vega.name}: 저장 안 됨 열기 외 1명`, "refused first");
  expect(altair.line?.state).toBe("queued");
});

test("1 one letter after it was read back: the corrected text has not gone out, and Save is the only yellow key", async () => {
  const vega = await saved(PUPILS.vega.key);
  page.jobs.step(vega.line!.effect, { state: "confirmed" });
  await until(() => standOf(vega).is === "confirmed", "read back");
  expect(standOf(vega).says).toBe("확인됨");
  model(vega).fields.find((f) => f.field === "lessonMemo")!.input("- 한 마디 더");
  const s = standOf(vega);
  expect([s.says, s.ball, s.at, s.keys.map((k) => k.id)]).toEqual(["고친 글은 아직 안 나감", "rests", 0, []]);
  expect([cls("latch")!.props.class, key("next_pupil"), key("stand:next")]).toEqual(["latch", undefined, undefined]);
  expect(drawn().filter((n) => String(n.props.class).split(" ").includes("yellow") && n.props["data-press"] !== undefined).map((n) => n.props["data-press"])).toEqual(["does:save"]);
});

test("1 a letter changed while it waits its turn is said beside it", async () => {
  const vega = await saved(PUPILS.vega.key);
  await until(() => vega.ready && vega.went, "the same text");
  expect(standOf(vega).also).not.toContain("고친 글은 아직 안 나감");
  model(vega).fields.find((f) => f.field === "lessonMemo")!.input("- 한 마디 더");
  expect([standOf(vega).says, standOf(vega).also.includes("고친 글은 아직 안 나감")]).toEqual(["순서 대기", true]);
});

// ---- On the whole service ----
const UNMARKED = fromLms("920000000020", "ZZ01|12", "70", "940000000020", { grading: "ungraded" });
const settled = (state: "on_lms" | "draft"): void => room!.keep(act("settle_record", { this: ref("lesson_record", recordKey(VEGA, TODAY)), state }));

test("1 a correction that is kept and not sent stays open on a page that was loaded anew, and the pupil is not counted as saved", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  expect(room.save(t)).toBe("");
  await until(() => room!.record()?.["state"] === "approved", "approved", 8000);
  await until(() => t.job.line !== undefined, "its effect", 8000);
  settled("on_lms");
  const line = t.job.line!;
  room.desk.effects.set(line.effect, { ...line, state: "confirmed", ask: "nothing" });
  await t.settled();
  t.type("lessonMemo", "- corrected");
  await until(() => room!.record()?.["lesson_memo"] === "- corrected", "kept", 5000);
  await t.settled();
  room.desk.close();
  await room.page();
  const again = await room.tool();
  room.desk.effects.set(line.effect, { ...line, state: "confirmed", ask: "nothing" });
  expect(model(again.job).stand.savedUnchanged).toBe(false);
  expect(standOf(again.job).says).toBe("The corrected text has not gone out yet");
  expect(model(again.job).allSaved).toBe(false);
});

async function withUnmarked(): Promise<Tool> {
  room = await new Room().open(UNMARKED);
  const t = await room.tool();
  t.type("progress", "- first\n- Common divisors DailyTest 70점\n- last");
  await t.settled();
  return t;
}
const part = (t: Tool, field: string): (string | undefined)[] => model(t.job).fields.find((f) => f.field === field)!.parts.map((p) => (p.is === "ink" ? p.text : `~${p.text}`));

test("2 'Leave it out' leaves the line struck through at its place; one press inks it again", async () => {
  const t = await withUnmarked();
  expect(t.press("fix:take_line:progress:1")).toBe("");
  await t.settled();
  expect(part(t, "progress")).toEqual(["- first", "~- Common divisors DailyTest 70점", "- last"]);
  // It is not told: neither the page nor the store has it.
  expect(t.job.answer?.content["progress"]).toBe("- first\n- last");
  await until(() => room!.record()?.["progress"] === "- first\n- last", "kept without it");
  const struck = t.drawn().find((n) => n.props["data-press"] === "ink:progress:1")!;
  expect(text(all(struck).find((n) => n.tag === "s"))).toContain("- Common divisors DailyTest 70점");
  expect(t.press("ink:progress:1")).toBe("");
  await t.settled();
  expect(part(t, "progress")).toEqual(["- first\n- Common divisors DailyTest 70점\n- last"]);
});

test("2 what he writes above and below a struck line stays above and below it", async () => {
  const t = await withUnmarked();
  t.press("fix:take_line:progress:1");
  await t.settled();
  const ink = (): { text: string; input: (v: string) => void }[] => model(t.job).fields[0]!.parts.flatMap((p) => (p.is === "ink" ? [p] : []));
  ink()[0]!.input("- first\n- second");
  ink()[1]!.input("");
  expect(part(t, "progress")).toEqual(["- first\n- second", "~- Common divisors DailyTest 70점", ""]);
  ink()[1]!.input("- end");
  await t.settled();
  t.press("ink:progress:1");
  await t.settled();
  expect(t.value("progress")).toBe("- first\n- second\n- Common divisors DailyTest 70점\n- end");
});

test("2 Ctrl+Z takes it back too, a code as well as a line, the last first", async () => {
  const t = await withUnmarked();
  t.press("code:dailyTestAssessment"); t.press("choice:dailyTestAssessment:7");
  await t.settled();
  const code = (): string => model(t.job).codes.items.find((c) => c.field === "dailyTestAssessment")!.value;
  t.press("fix:take_line:progress:1");
  await t.settled();
  t.press("fix:take_line:code:dailyTestAssessment");
  await t.settled();
  expect([code(), t.value("progress")]).toEqual(["", "- first"]);
  t.job.desk.sheet = { is: "job", job: t.job };
  t.job.desk.takeBack();
  expect(code()).toBe("7");
  t.job.desk.takeBack();
  expect(t.value("progress")).toBe("- first\n- Common divisors DailyTest 70점\n- last");
  expect(t.job.stopped).toBe("");
  t.job.desk.takeBack();
  expect(t.job.stopped).toBe("nothing_to_take_back");
});

test("3 a guess that the text never named is taken out of the record, not saved: the key says so, and it can be put back", async () => {
  room = await new Room().open(act("judge_item", { ...core("d-t-guess"), ...check, choice: "assumed", attempt_item: ref("attempt_item", answerKey(SITTINGS.vega_after, 2)), verdict: "assumed", solved_again: false }));
  const t = await room.tool();
  t.type("progress", "- Step 1");
  await t.settled();
  const need = model(t.job).needs.find((n) => n.kind === "assumed")!, leave = need.presses.find((p) => p.press === "fix:leave_out:d-t-guess")!;
  expect([leave.words.ko.startsWith("일지에서 빼기"), leave.words.en.startsWith("Leave out of the record")]).toEqual([true, true]);
  leave.go();
  await t.settled();
  expect([model(t.job).needs.length, model(t.job).leftOut.map((x) => x.text)]).toEqual([0, [need.about]]);
  expect(t.press("ink:decision:d-t-guess")).toBe("");
  await t.settled();
  expect([model(t.job).needs.map((n) => n.kind), model(t.job).leftOut]).toEqual([["assumed"], []]);
});

test("4 the other value of a score is not asked while the unmarked one is open", async () => {
  room = await new Room().open(UNMARKED, fromLms("920000000002", "ZZ01|11", "80", "940000000012"));
  const t = await room.tool();
  t.press("code:dailyTestAssessment"); t.press("choice:dailyTestAssessment:7");
  await t.settled();
  const m = model(t.job), c = m.codes.items.find((x) => x.field === "dailyTestAssessment")!;
  expect(m.needs.map((n) => n.kind)).toContain("unmarked");
  expect([c.remark, c.takeDraftKey]).toEqual([null, null]);
});

test("5 an absent pupil: one line in pencil for the memo, on the strip that asks; never in ink by itself", async () => {
  const mira = await opened(PUPILS.mira.key);
  expect(ABSENT_LINE).toBe("결석하여 수업을 받지 못했습니다.");
  expect([mira.edits, model(mira).fields.map((f) => f.text)]).toEqual([{}, ["", "", ""]]);
  const strip = cls("dr-up-empty")!;
  expect(all(strip).filter((n) => n.props["data-press"] === "absent").length).toBe(1);
  key("absent")!.props.press!();
  expect(model(mira).fields[2]!.text).toBe(`- ${ABSENT_LINE}`);
  expect([drawn().filter((n) => n.props["data-press"] === "absent").length, key("absent")!.props["aria-pressed"]]).toEqual([1, "true"]);
  key("absent")!.props.press!();
  expect(model(mira).fields[2]!.text).toBe("");
  // Whoever was there is offered nothing of it.
  await opened(PUPILS.altair.key);
  expect(key("absent")).toBeUndefined();
});

// ---- His frequent endings ----
test("6 closed, the endings are one key and no line; open, at most four, each by one press in and the same press out", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool(), before = t.value("progress");
  expect(before).toBe("- Orrery 1-1, Common divisors Step 1 완료");
  expect([t.node("ends") !== undefined, t.drawn().filter((n) => String(n.props["data-press"]).startsWith("end:")).length, t.job.edits]).toEqual([true, 0, {}]);
  t.press("ends");
  expect(t.drawn().filter((n) => /^end:(?!count)/.test(String(n.props["data-press"]))).map((n) => n.props["data-press"])).toEqual(["end:havruta", "end:wrong:0", "end:ongoing:0"]);
  const twice = async (id: string, now: string): Promise<void> => {
    expect(t.press(id)).toBe("");
    expect(t.value("progress")).toBe(now);
    await t.settled();
    expect(t.node(id)!.props["aria-pressed"]).toBe("true");
    expect(t.press(id)).toBe("");
    expect(t.value("progress")).toBe(before);
    await t.settled();
  };
  await twice("end:havruta", `${before}\n- 하브루타 완료`);
  await twice("end:wrong:0", `${before}, 오답풀이까지 완료`);
  await twice("end:ongoing:0", "- Orrery 1-1, Common divisors Step 1 진행 중");
  // Ctrl+Z as well; and the line of the draft is not offered beside its own new ending.
  t.press("end:wrong:0");
  await t.settled();
  expect(model(t.job).offered.proposal).toEqual([]);
  t.job.desk.sheet = { is: "job", job: t.job };
  t.job.desk.takeBack();
  expect(t.value("progress")).toBe(before);
});

test("6 the number of a havruta is counted up by a press on it, before and after it is written", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool(), before = t.value("progress");
  t.press("ends"); t.press("end:count"); t.press("end:count");
  expect(t.value("progress")).toBe(before);
  t.press("end:havruta");
  expect(t.value("progress")).toBe(`${before}\n- 하브루타 2문항 완료`);
  t.press("end:count");
  expect(t.value("progress")).toBe(`${before}\n- 하브루타 3문항 완료`);
  await t.settled();
  t.press("end:havruta");
  expect(t.value("progress")).toBe(before);
});

test("6 a line that says it already stands as it is and is offered nothing; never more than four", async () => {
  room = await new Room().open();
  const t = await room.tool();
  t.type("progress", "- Orrery, 1-1 DailyTest 기본 90점, 오답풀이까지 완료\n- 오답클리닉 5문항 완료\n- Orrery 1-1, Step 1 완료\n- Orrery 1-1, Step 2 완료\n- Orrery 1-1, Step 3 완료");
  await t.settled();
  expect([model(t.job).needs, model(t.job).fields[0]!.lines.some((l) => l.lit)]).toEqual([[], false]);
  t.press("ends");
  const items = model(t.job).endings!.items;
  expect(items.length).toBe(4);
  expect(items.map((x) => x.press)).not.toContain("end:wrong:0");
  // A clinic is done or not: "in progress" is said of a unit only.
  expect(items.filter((x) => x.press.startsWith("end:ongoing")).map((x) => x.press)).toEqual(["end:ongoing:4"]);
});

// ---- The page has no act that clears a code on the LMS: what he emptied is left there, and the page says so ----
const LEAVES = { en: "On the LMS: 90 points. This save leaves it; it can be cleared on the LMS only", ko: "LMS에 있는 값: 90점. 저장해도 그대로 남습니다. 지우려면 LMS에서 지워 주세요" } as const;
for (const language of ["en", "ko"] as const) test(`a code that somebody set on the LMS stays, and the page says where it can be cleared (${language})`, async () => {
  room = await new Room().open(homework("h-t", "2027-01-18까지\nStep 2, 1-8"));
  room.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = { progress: "- a", attendance: "Y", dailyTestAssessment: "9" };
  await room.page(language);
  const t = await room.tool();
  t.type("lessonMemo", "- a memo");
  await t.settled();
  expect([t.says().includes(LEAVES[language]), t.job.answer!.content["dailyTestAssessment"]]).toEqual([true, undefined]);
  // It is a line to read, no key.
  expect(t.node("lms:dailyTestAssessment")).toBeUndefined();
  expect(t.says()).not.toContain(language === "en" ? "clears it" : "지워집니다");
});

for (const [field, prop, code, says] of [["dailyTestAssessment", "daily_test", "8", "On the LMS: 80 points. This save leaves it"], ["previousHomeworkAssessment", "previous_homework", "4", "This save leaves it"]] as const) test(`a code that he emptied: the save leaves the LMS as it is, no draft fills it again, and the record can be saved again (${field})`, async () => {
  room = await new Room().open(PAPERS, fromLms("920000000001", "ZZ01|11", "80", "940000000011"), homework("h-t", "2027-01-18까지\nStep 2, 1-8"));
  room.lms({ progress: [], dailyTest: { value: "8", sources: ["attempt:920000000001=80"] } });
  room.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = { progress: "- a", attendance: "Y", [field]: code };
  const save = async (t: Tool, before: string): Promise<void> => {
    expect(room!.save(t)).toBe("");
    await until(() => room!.record()?.["state"] === "approved" && t.job.line !== undefined && t.job.line.effect !== before, "approved", 8000);
    expect(JSON.stringify(t.job.answer!.content)).not.toContain('"-1"');
    settled("on_lms");
    room!.desk.effects.set(t.job.line!.effect, { ...t.job.line!, state: "confirmed", ask: "nothing" });
    await t.settled();
  };
  const empty = (t: Tool): void => { expect([t.job.answer!.content[field], t.says().includes(says), model(t.job).codes.items.find((c) => c.field === field)!.value]).toEqual([undefined, true, ""]); };
  const t = await room.tool();
  t.press(`code:${field}`); t.press(`choice:${field}:empty`);
  await until(() => room!.record()?.[prop] === "", "kept as empty", 5000);
  await t.settled();
  empty(t);
  await save(t, "");
  empty(t);
  // Read back: nothing is left to be sent.
  await until(() => movedOf(t.job) === "", "nothing changed since", 5000);
  t.type("lessonMemo", "- after the save");
  await until(() => room!.record()?.["lesson_memo"] === "- after the save", "kept", 5000);
  await t.settled();
  empty(t);
  const first = t.job.line!.effect;
  room.desk.close();
  await room.page();
  const again = await room.tool();
  await again.settled();
  empty(again);
  await save(again, first);
  empty(again);
});

// ---- "It has changed since you looked" never answers his own press ----
for (const to of ["on_lms", "draft"] as const) test(`the runner settles his record (${to}) while he types on: his own words never ask him`, async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"), homework("h-t", "2027-01-18까지\nStep 2, 1-8"));
  const t = await room.tool();
  expect(room.save(t)).toBe("");
  await until(() => room!.record()?.["state"] === "approved", "approved", 8000);
  await t.settled();
  t.type("lessonMemo", "- a");
  // After the page has asked (`TYPING_MS`) and before it keeps the text (`KEEP_AFTER_MS`).
  await wait(400 / TENTH);
  settled(to);
  await until(() => room!.record()?.["lesson_memo"] === "- a", "kept", 5000);
  await t.settled();
  t.type("lessonMemo", "- a b");
  await until(() => room!.record()?.["lesson_memo"] === "- a b", "kept again", 5000);
  expect([...room.desk.said.values()].filter((s) => s.how === "question")).toEqual([]);
});
