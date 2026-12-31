/** The drawing of the lesson record: what stands on the leaf, and what lies under the thumb after "Save". */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { PUPILS, TODAY } from "../../../contract/invented/class.ts";
import dailyRecord from "../../../contract/job/kinds/daily-record.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { Desk } from "../../desk.ts";
import type { Node0 } from "../../dom.ts";
import { exampleOf, FACES } from "../../faces.ts";
import { inventedBoard } from "../../invented/make.ts";
import type { OpenJob } from "../../job.ts";
import face from "../../jobs/daily-record.ts";
import { model } from "../../jobs/model/daily-record.ts";
import { layoutOf } from "../../layout.ts";
import { InventedClass } from "../../transport/invented.ts";
import { drawer } from "../../views/rest.ts";
import { bringWords } from "../../words.ts";
import { all, text, until } from "./open.ts";

setDefaultTimeout(30_000);
let desk: Desk | undefined, page: InventedClass;
afterEach(() => { desk?.close(); desk = undefined; });
async function open(who: string): Promise<OpenJob> {
  page = new InventedClass(inventedBoard(), exampleOf, undefined, [dailyRecord]);
  page.jobs.open("daily_record", "open", who);
  bringWords([...FACES, face]);
  desk = new Desk(page, madeUpDevice(), () => {});
  desk.faces = [...FACES.filter((f) => f.kind !== face.kind), face];
  await desk.open();
  return (await desk.openJob("daily_record", who, { student: who, day: TODAY }))!;
}
const drawn = (): Node0[] => all(drawer(desk!, layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 })));
const key = (id: string): Node0 | undefined => drawn().find((n) => n.props["data-press"] === id);
const cls = (c: string): Node0 | undefined => drawn().find((n) => String(n.props.class).split(" ").includes(c));

test("the letters under each field are those of the field, so that it is as high as its text", async () => {
  const job = await open(PUPILS.altair.key);
  for (const f of model(job).fields) {
    const row = drawn().find((n) => n.props.key === `f:${f.field}`)!, ink = all(row).find((n) => n.props.class === "dr-ink")!;
    expect(ink.children.map((l) => text(l)).join("\n").trim()).toBe(f.text);
  }
});

test("only the three codes and the three texts bear the number that unlocks Save; the last block of the view bears none", async () => {
  const job = await open(PUPILS.altair.key), blocks = job.shown!.view.pages.flatMap((p) => p.blocks);
  const ns = drawn().map((n) => n.props["data-n"]).filter((n): n is number => typeof n === "number");
  for (const word of ["record_codes", "progress", "homework", "lessonMemo"]) expect(ns).toContain(blocks.findIndex((b) => b.word === word));
  expect(ns).not.toContain(blocks.length - 1);
});

test("Save, then the next pupil in its place; the rings shut only when the LMS was read back, and open with the next letter", async () => {
  const job = await open(PUPILS.vega.key);
  job.saw(job.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i));
  expect([key("next_pupil"), cls("dr-rings")!.props.class]).toEqual([undefined, "dr-rings"]);
  key("does:save")!.props.press!();
  await until(() => job.line?.state === "queued" && key("next_pupil") !== undefined, "the next pupil", 8000);
  // On its way is not stored; he can still take it back.
  expect([key("does:save"), key("stand:cancel") !== undefined, cls("dr-rings")!.props.class]).toEqual([undefined, true, "dr-rings"]);
  expect(String(key("next_pupil")!.props.class)).toContain("main");
  page.jobs.step(job.line!.effect, { state: "confirmed" });
  await until(() => cls("dr-rings")!.props.class === "dr-rings shut", "shut", 8000);
  expect([key("does:save"), key("stand:next"), key("stand:close")]).toEqual([undefined, undefined, undefined]);
  model(job).fields.find((f) => f.field === "lessonMemo")!.input("- One word more");
  expect([key("next_pupil"), key("does:save") !== undefined, cls("dr-rings")!.props.class]).toEqual([undefined, true, "dr-rings"]);
});

test("what is only offered is no ink, and the same tap takes it in and out", async () => {
  const job = await open(PUPILS.rigel.key), x = model(job).offered.clinics[0]!;
  const row = (): Node0 => key(x.press)!;
  expect([row().props["aria-pressed"], model(job).fields[1]!.text.includes(x.lineText)]).toEqual(["false", false]);
  row().props.press!();
  expect([row().props["aria-pressed"], model(job).fields[1]!.text.includes(x.lineText)]).toEqual(["true", true]);
  row().props.press!();
  expect([row().props["aria-pressed"], model(job).fields[1]!.text.includes(x.lineText)]).toEqual(["false", false]);
});

test("a record on its way is no next pupil, and not every record is saved while it is", async () => {
  const vega = await open(PUPILS.vega.key), order = desk!.pupils().map((p) => p.key), at = (n: number): string => order[(order.indexOf(PUPILS.vega.key) + n + order.length) % order.length]!;
  const before = (await desk!.openJob("daily_record", at(-1), { student: at(-1), day: TODAY }))!;
  expect(model(before).nextPupil?.key).toBe(PUPILS.vega.key);
  vega.saw(vega.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i));
  vega.press(vega.shown!.view.presses[0]!);
  await until(() => vega.line?.state === "queued", "on its way", 8000);
  expect([model(before).nextPupil?.key, model(before).allSaved]).toEqual([at(1), false]);
  // Taken back, it waits for him again.
  page.jobs.step(vega.line!.effect, { state: "cancelled" });
  await until(() => model(before).nextPupil?.key === PUPILS.vega.key, "his again", 8000);
});

test("what the marks of today say of a code stands once, in pencil, with one press that takes it", async () => {
  const job = await open(PUPILS.altair.key);
  key("code:dailyTestAssessment")!.props.press!();
  key("choice:dailyTestAssessment:7")!.props.press!();
  await until(() => job.ready && !job.unkept, "kept", 8000);
  const c = model(job).codes.items.find((x) => x.field === "dailyTestAssessment")!;
  expect(c.remark?.words).toEqual({ en: "By the marks of today it is 90 points", ko: "오늘 채점으로는 90점입니다" });
  expect(drawn().filter((n) => n.props["data-press"] === "draft:dailyTestAssessment").map((n) => n.props.class)).toEqual(["dr-offer"]);
  key("draft:dailyTestAssessment")!.props.press!();
  await until(() => job.ready && !job.unkept, "kept", 8000);
  const now = model(job).codes.items.find((x) => x.field === "dailyTestAssessment")!;
  expect([now.value, now.remark]).toEqual(["9", null]);
});
