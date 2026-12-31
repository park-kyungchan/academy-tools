/**
 * Order K9b screen tests: point 6 (one source of revisions for invented daily_record).
 */
import { expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import dailyRecord from "../../contract/job/kinds/daily-record.ts";
import { recordKey } from "../../contract/keys.ts";
import type { Press } from "../../contract/messages/press.ts";
import { Desk } from "../desk.ts";
import { FACES, exampleOf } from "../faces.ts";
import { inventedBoard } from "../invented/make.ts";
import face from "../jobs/daily-record.ts";
import { model } from "../jobs/model/daily-record.ts";
import { InventedClass } from "../transport/invented.ts";
import { bringWords } from "../words.ts";
import { until } from "./jobs/open.ts";

const NOW = "2027-01-11T09:30:00Z";
const ALTAIR = PUPILS.altair.key;
const RIGEL = PUPILS.rigel.key;
const MIRA = PUPILS.mira.key;
const VEGA = PUPILS.vega.key;

test("K9b.6 invented-daily-record seeded revisions are known to InventedClass.revisionOf and kept presses never ask changed_since", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf, () => NOW, [dailyRecord]);
  page.jobs.open("daily_record", "open", ALTAIR);

  // Opening daily_record for seeded pupils exposes their seeded revision through revisionOf too.
  for (const student of [ALTAIR, RIGEL, MIRA]) {
    const obj = `lesson_record:${recordKey(student, TODAY)}`;
    const shown = await page.job("daily_record", { input: { student, day: TODAY }, edits: {}, size: "pc" });
    const seededRev = shown.answer!.saw![obj]!;
    expect(seededRev).not.toBe("");
    expect(page.revisionOf(obj)).toBe(seededRev);
  }

  // First kept press after opening daily_record on Desk succeeds without changed_since.
  bringWords([...FACES, face]);
  const desk = new Desk(page, madeUpDevice(), () => {});
  desk.faces = [...FACES.filter((f) => f.kind !== face.kind), face];
  try {
    await desk.open();
    const job = (await desk.openJob("daily_record", ALTAIR, { student: ALTAIR, day: TODAY }))!;
    const obj = `lesson_record:${recordKey(ALTAIR, TODAY)}`;
    const beforeRev = page.revisionOf(obj);
    expect(beforeRev).not.toBe("");
    model(job).fields.find((f) => f.field === "lessonMemo")!.input("- Good work today");
    job.flush();
    await until(() => !job.unkept && job.ready, "first kept press settled", 5000);
    expect(job.keptSays).toBeUndefined();
    expect(page.revisionOf(obj)).not.toBe(beforeRev);
    expect(page.revisionOf(obj)).not.toBe("");
  } finally {
    desk.close();
  }
});

test("K9b.6 not_here, write_record, approve_text, and stale saw share one revision source on InventedClass", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf, () => NOW, [dailyRecord]);
  page.jobs.open("daily_record", "open", ALTAIR);

  // 1) Open daily_record for Altair (seeds revision), then press not_here with that revision -> kept, updates revisionOf.
  const altairObj = `lesson_record:${recordKey(ALTAIR, TODAY)}`;
  const altairDraft = (await page.job("daily_record", { input: { student: ALTAIR, day: TODAY }, edits: {}, size: "pc" })).answer!;
  const nh1 = page.answer({
    do: "not_here", tap: "t-k9b-nh-1", at: NOW, device: "pc",
    student: ALTAIR, day: TODAY, here: false, reason: "ill",
    saw: { [altairObj]: altairDraft.saw![altairObj]! },
  });
  expect(nh1).toMatchObject({ is: "kept" });
  const revAfterNh1 = nh1.is === "kept" ? nh1.revisions[altairObj]! : "";
  expect(revAfterNh1).not.toBe("");
  expect(page.revisionOf(altairObj)).toBe(revAfterNh1);

  // 2) Press not_here for Rigel BEFORE opening daily_record, then write_record with revisionOf -> kept (no changed_since).
  const rigelObj = `lesson_record:${recordKey(RIGEL, TODAY)}`;
  const nh2 = page.answer({
    do: "not_here", tap: "t-k9b-nh-2", at: NOW, device: "pc",
    student: RIGEL, day: TODAY, here: false, reason: "ill",
    saw: { [rigelObj]: page.revisionOf(rigelObj) },
  });
  expect(nh2).toMatchObject({ is: "kept" });
  const revAfterNh2 = page.revisionOf(rigelObj);
  expect(revAfterNh2).not.toBe("");
  const wrRigel = page.answer({
    do: "write_record", tap: "t-k9b-wr-rigel", at: NOW, device: "pc",
    student: RIGEL, day: TODAY, text: { lesson_memo: "- Called parent" }, own_fields: ["lesson_memo"],
    saw: { [rigelObj]: revAfterNh2 },
  });
  expect(wrRigel).toMatchObject({ is: "kept" });

  // 3) Stale saw on write_record asks changed_since with standing fields.
  const stale = page.answer({
    do: "write_record", tap: "t-k9b-wr-stale", at: NOW, device: "pc",
    student: RIGEL, day: TODAY, text: { lesson_memo: "- Overwrite" }, own_fields: ["lesson_memo"],
    saw: { [rigelObj]: revAfterNh2 },
  });
  expect(stale).toMatchObject({ is: "question", code: "changed_since" });
  if (stale.is === "question") {
    expect(stale.now[0]?.object).toBe(rigelObj);
    expect(stale.now[0]?.revision).toBe(page.revisionOf(rigelObj));
    expect(stale.now[0]?.fields?.["lesson_memo"]).toBe("- Called parent");
  }

  // 4) approve_text updates revisionOf and returns lesson_record revision; subsequent write_record with it is kept.
  const vegaObj = `lesson_record:${recordKey(VEGA, TODAY)}`;
  const wrVega = page.answer({
    do: "write_record", tap: "t-k9b-wr-vega-1", at: NOW, device: "pc",
    student: VEGA, day: TODAY, text: { progress: "- Prime factors, step 2", homework: "- Step 2", lesson_memo: "", attendance: "Y" },
    own_fields: ["progress", "homework"], saw: { [vegaObj]: page.revisionOf(vegaObj) },
  });
  expect(wrVega).toMatchObject({ is: "kept" });
  const vegaDraft = (await page.job("daily_record", { input: { student: VEGA, day: TODAY }, edits: {}, size: "pc" })).answer!;
  const app = page.answer({
    tap: "t-k9b-app-vega", at: NOW, device: "pc", ...vegaDraft.press, saw: vegaDraft.saw,
    pages_shown: vegaDraft.view.pages.length,
    decided: { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false, expected: "saved", check_on: TODAY },
  } as unknown as Press);
  expect(app).toMatchObject({ is: "kept" });
  const revAfterApp = app.is === "kept" ? app.revisions[vegaObj] : undefined;
  expect(revAfterApp).toBe(page.revisionOf(vegaObj));
  expect(revAfterApp).not.toBe("");
  const wrVega2 = page.answer({
    do: "write_record", tap: "t-k9b-wr-vega-2", at: NOW, device: "pc",
    student: VEGA, day: TODAY, text: { lesson_memo: "- Follow up" }, own_fields: ["lesson_memo"],
    saw: { [vegaObj]: page.revisionOf(vegaObj) },
  });
  expect(wrVega2).toMatchObject({ is: "kept" });
});
