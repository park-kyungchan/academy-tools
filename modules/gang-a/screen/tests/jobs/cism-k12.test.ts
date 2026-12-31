/**
 * K12 self-attack tests for `cism`:
 * 1) Save whose answer never came and that DID arrive is found by reading, never sent again.
 * 2) Two pupils in one go where the second fails stops as partly_done; re-draft sends only the second.
 * 3) Closed week (all lesson days closed) is omitted by sql_weeks_open; already-saved identical text stops as nothing_changed.
 * 4) readMissingRecord keeps "reading", "empty" and "failed" distinct.
 * 5) editNarrativeText marks his_words only for that field without fabricating edits.evidence, and never backs an unbacked draft claim.
 * 6) stand.ts fieldsOf compares CISM drift field-by-field.
 * 7) One bound, 6,000 letters, is shared by press and runner.
 */
import { afterAll, afterEach, expect, test } from "bun:test";
import { CLOSED_DAY, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { draftOf } from "../../../contract/job/drawn.ts";
import cismKind, { type CismFacts } from "../../../contract/job/kinds/cism.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { recordKey } from "../../../contract/keys.ts";
import { press as pressSchema } from "../../../contract/messages/press.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { Both } from "../../../runner/tests/both.ts";
import { Desk } from "../../desk.ts";
import { FACES } from "../../faces.ts";
import { fieldsOf } from "../../stand.ts";
import { bringWords } from "../../words.ts";
import { cismModel, editNarrativeText, readMissingRecord } from "../../jobs/model/cism.ts";
import type { Transport } from "../../transport/port.ts";

const houses: Both[] = [];
afterEach(async () => {
  for (const h of houses.splice(0)) await h.close();
});
afterAll(sweep);

async function house(): Promise<Both> {
  const h = new Both();
  houses.push(h);
  await h.open();
  return h;
}

async function confirmRecord(h: Both, student: string, day: string, progress: string, tap: string): Promise<string> {
  const rk = recordKey(student, day);
  expect((await h.press({ do: "write_record", tap: `wr-${tap}`, student, day, text: { progress, homework: "", lesson_memo: "", attendance: "Y" } }, [`lesson_record:${rk}`])).is).toBe("kept");
  const v = await h.record({ student, day }, `re-${tap}`);
  expect((await h.send(v, `ap-${tap}`)).is).toBe("kept");
  await h.live(30, () => h.effect(`ap-${tap}`).state === "confirmed");
  return rk;
}

function transportReturning(answer: { base: string; code?: string }): Transport {
  return {
    board: async () => ({ day: TODAY, part: 1, rows: [], effects: [], effects_waiting: 0, strays: [], aside: [], gates: [], restores: [], rules_stopped: [], results: [], proposals: [], days: [], left_out: [], unfinished: [], decisions_due: [], wording: "not_here", store: "here", lms: "here" } as never),
    book: async () => [],
    press: async (p) => ({ is: "kept", tap: p.tap, rev: {} } as never),
    outbox: async () => [],
    aside: async () => [],
    putPhoto: async () => {},
    photo: (d) => `/api/photo/${d}`,
    here: async () => {},
    events: () => () => {},
    job: async (kind) => {
      if (kind === "daily_record") {
        return {
          view: { title: "daily_record", pages: [{ blocks: [] }], presses: [] },
          example: false,
          answer: { job: "daily_record", view: { title: "daily_record", pages: [{ blocks: [] }], presses: [] }, digest: "", base: answer.base, content: {}, recipient: "lms:record", ...(answer.code ? { code: answer.code } : {}) },
        };
      }
      return {
        view: {
          title: "to_weekly",
          pages: [{ blocks: [{ is: "list", word: "cism.missing", lines: [{ text: "Mira", key: JSON.stringify({ student: PUPILS.mira.key, studentName: PUPILS.mira.name, lms: PUPILS.mira.lms, day: TODAY, object: recordKey(PUPILS.mira.key, TODAY) }) }] }] }],
          presses: [],
        },
        example: false,
        answer: { job: "cism", view: { title: "to_weekly", pages: [{ blocks: [{ is: "list", word: "cism.missing", lines: [{ text: "Mira", key: JSON.stringify({ student: PUPILS.mira.key, studentName: PUPILS.mira.name, lms: PUPILS.mira.lms, day: TODAY, object: recordKey(PUPILS.mira.key, TODAY) }) }] }] }], presses: [] }, digest: "", base: "", content: {}, recipient: "lms:weekly" },
      };
    },
    read: async () => {},
    card: (item) => `/api/card/${item}`,
    page: (digest, n) => `/api/page/${digest}/${n}`,
    settings: async () => ({ language: "en", theme: "light", no_reasons_day: "", notice_22: false } as never),
    keepSettings: async () => {},
  };
}

test("K12-1 save whose answer never came and that did arrive is confirmed by reading, never sent again", async () => {
  const h = await house();
  const rk = await confirmRecord(h, PUPILS.vega.key, TODAY, "- Lost answer test", "lost-1");
  const wkObj = `${TEACHER}|${TODAY}`;

  await h.press({ do: "write_cism", tap: "tap-tw-lost", week: TODAY, fields: [{ field: "i_1", before: "", proposal: "", text: "Arrived without reply", evidence: [rk] }] }, [`cism_week:${wkObj}`]);
  const v = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  h.mode = "cism save=die";
  expect((await h.send(v, "tap-ap-lost")).is).toBe("kept");

  await h.live(10, () => h.effect("tap-ap-lost").state === "uncertain");
  expect(h.effect("tap-ap-lost").state).toBe("uncertain");
  expect(h.world.week["i_1"]).toBe("Arrived without reply");

  h.mode = "ok";
  await h.live(60, () => h.effect("tap-ap-lost").state === "confirmed");
  expect(h.effect("tap-ap-lost").state).toBe("confirmed");
  expect(h.ran("cism save")).toBe(1);

  // Also: a new approval whose exact text is already on the LMS finishes as there_already with 0 saves.
  await h.press({ do: "write_cism", tap: "tap-tw-there", week: TODAY, fields: [{ field: "i_1", before: "Arrived without reply", proposal: "", text: "Already persisted text", evidence: [rk] }] }, [`cism_week:${wkObj}`]);
  const v2 = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  const r2 = await h.send(v2, "tap-ap-there");
  expect(r2).toMatchObject({ is: "kept" });
  h.world.week["i_1"] = "Already persisted text";
  const savesBefore = h.ran("cism save");
  await h.live(30, () => h.effect("tap-ap-there").state === "confirmed");
  expect(h.effect("tap-ap-there").state).toBe("confirmed");
  expect(h.ran("cism save")).toBe(savesBefore);
});

test("K12-2 two pupils in one go where the second fails stops as partly_done; re-draft sends only the second", async () => {
  const h = await house();
  const rkVega = await confirmRecord(h, PUPILS.vega.key, TODAY, "- Vega done", "two-v");
  const rkRigel = await confirmRecord(h, PUPILS.rigel.key, TODAY, "- Rigel done", "two-r");
  const wkObj = `${TEACHER}|${TODAY}`;

  await h.press(
    {
      do: "write_cism",
      tap: "tap-tw-two",
      week: TODAY,
      fields: [
        { field: "i_1", before: "", proposal: "", text: "Vega weekly line", evidence: [rkVega] },
        { field: "s_1", before: "", proposal: "", text: "Rigel weekly line", evidence: [rkRigel] },
      ],
    },
    [`cism_week:${wkObj}`],
  );
  const v = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  h.mode = "cism save=unverified";
  expect((await h.send(v, "tap-ap-two")).is).toBe("kept");

  await h.live(30, () => h.effect("tap-ap-two").state === "uncertain");
  expect(h.world.week["i_1"]).toBe("Vega weekly line");
  expect(h.world.week["s_1"]).toBeUndefined();

  await h.live(90, () => h.effect("tap-ap-two").askHim);
  expect(h.effect("tap-ap-two")).toMatchObject({ state: "uncertain", askHim: true, askWhy: "partly_done" });

  // Re-reading the draft sees i_1 already on LMS and proposes ONLY s_1!
  h.mode = "ok";
  const vNext = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  const changes = vNext.content["changes"] as { field: string; after: string }[];
  expect(changes.map((c) => c.field)).toEqual(["s_1"]);
});

test("K12-3 closed week is omitted by sql_weeks_open and already-matching week stops as nothing_changed", async () => {
  const h = await house();
  const days = [
    { day: "2027-01-11", weekday: "mon" },
    { day: "2027-01-12", weekday: "tue" },
    { day: CLOSED_DAY, weekday: "wed" },
    { day: "2027-01-14", weekday: "thu" },
    { day: "2027-01-15", weekday: "fri" },
    { day: "2027-01-16", weekday: "sat" },
    { day: "2027-01-17", weekday: "sun" },
  ];
  for (const d of days) {
    if (d.day === CLOSED_DAY) continue;
    await h.press({ do: "set_day", tap: `close-${d.day}`, day: d.day, kind: "closed", label: "Break" }, [`calendar_day:${d.day}|all`]);
  }
  const open = h.store.m.fn("sql_weeks_open", { teacher: TEACHER, weeks: [{ week: TODAY, until_on: "2027-01-17" }], this_week: TODAY, today: TODAY, days }) as { day: string }[];
  expect(open).toEqual([]);

  // Already matching week text on LMS produces nothing_changed.
  h.world.week["i_1"] = "Closed week text";
  const rk = await confirmRecord(h, PUPILS.vega.key, TODAY, "- Closed", "closed-rec");
  await h.press({ do: "write_cism", tap: "tw-closed", week: TODAY, fields: [{ field: "i_1", before: "", proposal: "", text: "Closed week text", evidence: [rk] }] }, [`cism_week:${TEACHER}|${TODAY}`]);
  const v = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  expect(v.view.presses[0]?.off).toBe("nothing_changed");
});

test("K12-4 readMissingRecord distinguishes reading, empty, and failed states", async () => {
  bringWords(FACES);
  const rk = recordKey(PUPILS.mira.key, TODAY);

  const dReading = new Desk(transportReturning({ base: "", code: "reading" }), madeUpDevice(), () => {}, () => 0);
  dReading.faces = FACES;
  await dReading.open();
  const oReading = await dReading.openJob("cism", `teacher:${TEACHER}`, { teacher: TEACHER, week: TODAY });
  await readMissingRecord(oReading!, PUPILS.mira.key, TODAY);
  expect(cismModel(oReading!).missing[0]).toMatchObject({ readState: "reading", reading: true, error: null });
  expect(cismModel(oReading!).readErrors[rk]).toBeUndefined();

  const dEmpty = new Desk(transportReturning({ base: "", code: "no_record_on_date" }), madeUpDevice(), () => {}, () => 0);
  dEmpty.faces = FACES;
  await dEmpty.open();
  const oEmpty = await dEmpty.openJob("cism", `teacher:${TEACHER}`, { teacher: TEACHER, week: TODAY });
  await readMissingRecord(oEmpty!, PUPILS.mira.key, TODAY);
  expect(cismModel(oEmpty!).missing[0]).toMatchObject({ readState: "empty", reading: false, error: "No saved text was found on the LMS for this day." });

  const dFailed = new Desk(transportReturning({ base: "", code: "academy_transport_failed" }), madeUpDevice(), () => {}, () => 0);
  dFailed.faces = FACES;
  await dFailed.open();
  const oFailed = await dFailed.openJob("cism", `teacher:${TEACHER}`, { teacher: TEACHER, week: TODAY });
  await readMissingRecord(oFailed!, PUPILS.mira.key, TODAY);
  expect(cismModel(oFailed!).missing[0]).toMatchObject({ readState: "failed", reading: false, error: "Could not read this record from the LMS." });
});

test("K12-5 editNarrativeText marks his_words only for that field and never backs an unbacked draft claim", async () => {
  bringWords(FACES);
  const d = new Desk(transportReturning({ base: "", code: "reading" }), madeUpDevice(), () => {}, () => 0);
  d.faces = FACES;
  await d.open();
  const open = await d.openJob("cism", `teacher:${TEACHER}`, { teacher: TEACHER, week: TODAY });
  editNarrativeText(open!, "i_2", "Teacher own line");
  expect((open!.edits["evidence"] as Record<string, string[]> | undefined)?.["i_2"] ?? []).toEqual([]);
  expect(open!.edits["his_words"]).toEqual({ i_2: true });

  // Unbacked stored claim with the exact same text stays refused even if his_words is true.
  const facts: CismFacts = {
    week: { key: `${TEACHER}|${TODAY}`, revision: "r1", props: { state: "draft", fields: [{ field: "i_1", before: "", proposal: "", text: "Unbacked draft", evidence: [] }] } },
  };
  const dr = draftOf(cismKind, { teacher: TEACHER, week: TODAY }, facts, { texts: { i_1: "Unbacked draft" }, his_words: { i_1: true } });
  expect(dr.stops).toContain("evidence_missing");
});

test("K12-6 fieldsOf splits CISM changes JSON field-by-field for drift comparison", () => {
  const his = JSON.stringify({ changes: [{ field: "i_1", before: "", after: "Mine", evidence: ["p|2027-01-11"] }, { field: "s_1", before: "", after: "Second", evidence: ["p|2027-01-11"] }] });
  expect(fieldsOf(his)).toEqual([["i_1", "Mine"], ["s_1", "Second"]]);
});

test("K12-7 one bound for press and runner: 6,000 letters, also Korean ones", () => {
  const basePress = { do: "write_cism", tap: "tap-byte-1", at: "2027-01-11T12:00:00Z", device: "pc", saw: {}, week: TODAY };
  expect(pressSchema.safeParse({ ...basePress, fields: [{ field: "i_1", before: "", proposal: "", text: "가".repeat(6000), evidence: ["r1"] }] }).success).toBe(true);
  expect(pressSchema.safeParse({ ...basePress, fields: [{ field: "i_1", before: "", proposal: "", text: "a".repeat(6001), evidence: ["r1"] }] }).success).toBe(false);
  const schema = cismKind.effects[0]!.content;
  expect(schema.safeParse({ changes: [{ field: "i_1", before: "", after: "a".repeat(6000), evidence: ["r1"] }] }).success).toBe(true);
  expect(schema.safeParse({ changes: [{ field: "i_1", before: "", after: "a".repeat(6001), evidence: ["r1"] }] }).success).toBe(false);
});
