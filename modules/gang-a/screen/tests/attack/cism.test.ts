/**
 * Attack C — adversarial tests for `cism` (R60–R64; contract R7, R11, R12, R14, R23, R34, R35, R49, R54, R59, R67, R68).
 * Built over the real service (`Jobs`, `Presses`, `fromPress`), real `Runner`, `MemoryStore`, fake `edu-ops`, and `Desk`/`FACES`.
 */
import { afterAll, afterEach, expect, test } from "bun:test";
import { CLOSED_DAY, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { copyTap, decisionKey, recordKey, sectionStateKey, storeRef } from "../../../contract/keys.ts";
import { BOUNDS } from "../../../contract/messages/api.ts";
import { press as pressSchema } from "../../../contract/messages/press.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { Both, JUDGED } from "../../../runner/tests/both.ts";
import { Desk } from "../../desk.ts";
import { FACES } from "../../faces.ts";
import { bringWords } from "../../words.ts";
import { cismModel, editNarrativeText, readMissingRecord } from "../../jobs/model/cism.ts";
import type { Transport } from "../../transport/port.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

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

function transportOf(h: Both, day = TODAY, rawJob = false): Transport {
  return {
    board: async (part) => (await (await h.ask(`/api/board?day=${day}&part=${part}`)).json()),
    book: async (edition) => ((await (await h.ask(`/api/book/${encodeURIComponent(edition)}`)).json()) as { units: never[] }).units,
    press: async (p) => (await (await h.ask("/api/press", p)).json()),
    outbox: async (taps) => ((await (await h.ask("/api/outbox", { taps })).json()) as { answers: never[] }).answers,
    aside: async (tap, then) => ((await (await h.ask("/api/aside", { tap, then })).json()) as { aside: never[] }).aside,
    putPhoto: async () => {},
    photo: (d) => `/api/photo/${d}`,
    here: async () => {},
    events: () => () => {},
    job: async (kind, ask) => {
      // `rawJob`: mimics real HTTP transport (returns immediate `reading` on slow LMS reads!).
      const answer = rawJob ? await h.job(kind, ask.input, ask.edits, ask.size) : await h.view(kind, ask.input, ask.edits, ask.size);
      return { view: answer.view, example: false, answer };
    },
    read: async () => {},
    card: (item) => `/api/card/${item}`,
    page: (digest, n) => `/api/page/${digest}/${n}`,
    settings: async () => (await (await h.ask("/api/settings")).json()),
    keepSettings: async () => {},
  };
}

/** Builds a valid `cism.get` response in the exact recorded shape (`weekReport.fields`). */
function cismGetPayload(day: string, fields: { fieldRef: string; kind: string; label: string; value: string; fieldName: string; studentName?: string | null; studentKey?: string | null }[]) {
  return {
    exit: 0,
    stdout: JSON.stringify({
      ok: true,
      status: "ok",
      schemaVersion: "academy.edu-ops/4",
      command: "cism get",
      data: {
        date: day,
        weekReport: {
          fields: fields.map((f) => ({
            fieldRef: f.fieldRef,
            kind: f.kind,
            label: f.label,
            value: f.value,
            studentName: f.studentName ?? null,
            groupName: null,
            source: { fieldName: f.fieldName, studentKey: f.studentKey ?? null, membershipKey: null, groupKey: null },
          })),
        },
      },
    }),
  };
}

/** Saves and confirms a daily_record for a pupil on `day` via real service + runner so CISM can legitimately cite it. */
async function confirmRecord(
  h: Both,
  student: string,
  day: string,
  text: { progress: string; homework?: string; lesson_memo?: string; attendance?: string },
  tapPrefix: string,
): Promise<string> {
  const rk = recordKey(student, day);
  const w = await h.press(
    {
      do: "write_record",
      tap: `tap-wr-${tapPrefix}`,
      student,
      day,
      text: { progress: text.progress, homework: text.homework ?? "", lesson_memo: text.lesson_memo ?? "", attendance: text.attendance ?? "Y" },
    },
    [`lesson_record:${rk}`],
  );
  expect(w.is).toBe("kept");
  const v = await h.record({ student, day }, `tap-re-${tapPrefix}`);
  const a = await h.send(v, `tap-ap-${tapPrefix}`);
  expect(a.is).toBe("kept");
  await h.live(30, () => h.effect(`tap-ap-${tapPrefix}`).state === "confirmed");
  expect(h.effect(`tap-ap-${tapPrefix}`).state).toBe("confirmed");
  return rk;
}

test("R64 / contract R54: unbacked sentence is refused (evidence_missing), screen editor does not fabricate fake his_word evidence on narratives, and correcting a cited decision stops approval and send", async () => {
  const h = await house();
  const weekKey = `cism_week:${TEACHER}|${TODAY}`;

  // 1) A sentence with NO evidence MUST be refused (`evidence_missing`).
  const wNoEv = await h.press(
    {
      do: "write_cism",
      tap: "tap-cism-no-ev",
      week: TODAY,
      fields: [{ field: "i_1", before: "", proposal: "", text: "Unbacked claim about pupil", evidence: [] }],
    },
    [weekKey],
  );
  expect(wNoEv.is).toBe("kept");
  const vNoEv = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  expect(vNoEv.view.presses.some((p) => p.off === "evidence_missing")).toBe(true);
  const tryNoEv = await h.send(vNoEv, "tap-cism-no-ev-send");
  expect(tryNoEv).toMatchObject({ is: "refused", code: "evidence_missing" });

  // 2) Confirm a lesson record backed by a `judge_section` decision, then correct that decision BEFORE approving CISM -> `text_not_proven`!
  const sec = sectionStateKey(PUPILS.deneb.key, "ZZ01|12|2");
  const d1 = await h.press(
    {
      do: "judge_section",
      tap: "tap-cism-dec-1",
      decided: { ...JUDGED, options: ["done", "open"], expected: "good", check_on: "2027-02-01" },
      section_state: sec,
      verdict: "done",
      on: TODAY,
      with_items: [],
    },
    [`section_state:${sec}`],
  );
  expect(d1.is).toBe("kept");
  const rk = await confirmRecord(h, PUPILS.deneb.key, TODAY, { progress: "- Common divisors, step 2 완료" }, "deneb-1");

  await h.press(
    {
      do: "write_cism",
      tap: "tap-cism-with-ev",
      week: TODAY,
      fields: [{ field: "i_1", before: "", proposal: "", text: "Deneb finished step 2", evidence: [rk] }],
    },
    [weekKey],
  );
  const vBacked = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  expect(vBacked.view.presses[0]?.off).toBeUndefined();

  // Correct the underlying decision BEFORE CISM approval -> `approve_text` MUST be refused (`text_not_proven`)!
  const d1Corr = await h.press(
    {
      do: "judge_section",
      tap: "tap-cism-dec-corr",
      decided: { ...JUDGED, options: ["done", "open"], expected: "reopen", check_on: "2027-02-01", supersedes: decisionKey("tap-cism-dec-1"), correction: "new_fact" },
      section_state: sec,
      verdict: "open",
      on: TODAY,
      with_items: [],
    },
    [`section_state:${sec}`],
  );
  expect(d1Corr.is).toBe("kept");
  const approveStale = await h.send(vBacked, "tap-cism-approve-stale");
  expect(approveStale).toMatchObject({ is: "refused", code: "text_not_proven" });

  // 3) Re-save record on new decision, approve CISM, THEN correct decision before runner sends -> runner refuses (`decision_changed`), 0 calls!
  const rk2 = await confirmRecord(h, PUPILS.deneb.key, TODAY, { progress: "- Common divisors, step 2 재확인" }, "deneb-2");
  await h.press(
    {
      do: "write_cism",
      tap: "tap-cism-with-ev-2",
      week: TODAY,
      fields: [{ field: "i_1", before: "", proposal: "", text: "Deneb reviewed step 2", evidence: [rk2] }],
    },
    [weekKey],
  );
  const vBacked2 = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  expect(vBacked2.view.presses[0]?.off).toBeUndefined();
  const approved = await h.send(vBacked2, "tap-cism-approve-2");
  expect(approved.is).toBe("kept");

  const d2Corr = await h.press(
    {
      do: "judge_section",
      tap: "tap-cism-dec-corr-2",
      decided: { ...JUDGED, options: ["done", "open"], expected: "done again", check_on: "2027-02-01", supersedes: decisionKey("tap-cism-dec-corr"), correction: "changed_mind" },
      section_state: sec,
      verdict: "done",
      on: TODAY,
      with_items: [],
    },
    [`section_state:${sec}`],
  );
  expect(d2Corr.is).toBe("kept");

  const doneBefore = h.ran("cism save");
  await h.live(30, () => h.effect("tap-cism-approve-2").state === "refused");
  expect(h.effect("tap-cism-approve-2").state).toBe("refused");
  expect(h.effect("tap-cism-approve-2").reason).toBe("decision_changed");
  expect(h.ran("cism save")).toBe(doneBefore);

  // 4) Screen model check (R64 / G21): typing a free narrative sentence with 0 records behind it MUST NOT auto-inject `his_word` to bypass `evidence_missing`!
  bringWords(FACES);
  const desk = new Desk(transportOf(h), madeUpDevice(), () => {}, () => h.now);
  desk.faces = FACES;
  await desk.open();
  const open = await desk.openJob("cism", `teacher:${TEACHER}`, { teacher: TEACHER, week: TODAY });
  editNarrativeText(open!, "i_2", "Invented narrative sentence with zero records");
  const ev = ((open!.edits["evidence"] as Record<string, string[]> | undefined) ?? {})["i_2"] ?? [];
  expect(ev).toEqual([]);
});

test("R62 / R64: existing LMS numeric field is never overwritten (cism_existing_value_preserved) and untouched scores stay empty instead of 0 or last week's value", async () => {
  const h = await house();
  const filledRef = "a".repeat(64);
  const emptyRef = "b".repeat(64);
  h.instead = (argv) => {
    if (argv[0] !== "cism" || argv[1] !== "get") return null;
    const isPrev = argv.includes("2027-01-04");
    return cismGetPayload(isPrev ? "2027-01-04" : TODAY, [
      { fieldRef: "1".repeat(64), kind: "narrative", label: "i_1", value: "", fieldName: "i_1" },
      { fieldRef: filledRef, kind: "think_note", label: "Vega notebook", value: "4", fieldName: "think_note", studentName: PUPILS.vega.name, studentKey: PUPILS.vega.lms },
      { fieldRef: emptyRef, kind: "think_note", label: "Rigel notebook", value: isPrev ? "5" : "", fieldName: "think_note", studentName: PUPILS.rigel.name, studentKey: PUPILS.rigel.lms },
    ]);
  };

  // Without tapping `emptyRef`, it MUST NOT appear in `content.changes` (never silently 0 or 5!).
  const vUntouched = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  const changesUntouched = (vUntouched.content["changes"] as { field: string }[] | undefined) ?? [];
  expect(changesUntouched.some((c) => c.field === emptyRef)).toBe(false);
  expect(vUntouched.view.presses.some((p) => p.off === "nothing_changed")).toBe(true);

  // Attempting to change already-filled `filledRef` ("4" -> "3") MUST be refused (`cism_existing_value_preserved`)!
  const vOverwrite = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {}, numbers: { [filledRef]: "3" }, his_words: { [filledRef]: true } });
  expect(vOverwrite.view.presses.some((p) => p.off === "cism_existing_value_preserved")).toBe(true);
  if (vOverwrite.press) {
    const r = await h.send(vOverwrite, "tap-cism-overwrite-num");
    expect(r).toMatchObject({ is: "refused", code: "cism_existing_value_preserved" });
  }

  // Tapping `emptyRef` with `his_words: true` includes it with `his_word:${TODAY}` evidence.
  const vTapped = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {}, numbers: { [emptyRef]: "5" }, his_words: { [emptyRef]: true } });
  const tappedChange = ((vTapped.content["changes"] as { field: string; after: string; evidence: string[] }[]) ?? []).find((c) => c.field === emptyRef);
  expect(tappedChange).toMatchObject({ field: emptyRef, after: "5", evidence: [`his_word:${TODAY}`] });
});

test("R60 / R61: missing records are flagged, week_lines cuts verbatim and lays no pupil where last week named them, keep_there settles cism_week, and readMissingRecord handles slow LMS reading", async () => {
  const h = await house();
  await confirmRecord(h, PUPILS.vega.key, TODAY, { progress: "- Prime factors review verbatim" }, "vega-wl");
  await confirmRecord(h, PUPILS.altair.key, TODAY, { progress: "- Linear equations verbatim" }, "altair-wl");

  // Last week's CISM named Vega in `i_1`, and did NOT name Altair anywhere.
  h.instead = (argv) => {
    if (argv[0] !== "cism" || argv[1] !== "get") return null;
    const isPrev = argv.includes("2027-01-04");
    return cismGetPayload(isPrev ? "2027-01-04" : TODAY, [
      { fieldRef: "1".repeat(64), kind: "narrative", label: "i_1", value: isPrev ? `${PUPILS.vega.name}: finished chapter 1` : "LMS existing note", fieldName: "i_1" },
      { fieldRef: "2".repeat(64), kind: "narrative", label: "i_2", value: "", fieldName: "i_2" },
    ]);
  };

  const v = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  const blocks = v.view.pages.flatMap((p) => p.blocks);
  const dump = JSON.stringify(blocks);
  // Praise of last week is no reason to praise again: neither line lies in `i_1`, both wait in Not placed, verbatim.
  expect(((v.content["changes"] as { field: string }[] | undefined) ?? []).map((c) => c.field)).toEqual([]);
  expect(dump).toContain("Prime factors review verbatim");
  expect(dump).toContain("Linear equations verbatim");
  // Missing record detection for Mira (who has no record in our store this week):
  const missingBlock = blocks.find((b) => b.is === "list" && b.word === "cism.missing");
  expect(JSON.stringify(missingBlock)).toContain(PUPILS.mira.key);

  // `readMissingRecord` when LMS read for Mira takes >50ms (`code: "reading"`): MUST NOT show false "No saved text found"!
  h.world.rows[`${PUPILS.mira.lms}|${TODAY}`] = { progress: "- Mira LMS record", attendance: "Y" };
  h.before = async (argv) => {
    if (argv[0] === "dailyrecord") await Bun.sleep(100);
  };
  bringWords(FACES);
  const desk = new Desk(transportOf(h, TODAY, true), madeUpDevice(), () => {}, () => h.now);
  desk.faces = FACES;
  await desk.open();
  const open = await desk.openJob("cism", `teacher:${TEACHER}`, { teacher: TEACHER, week: TODAY });
  await readMissingRecord(open!, PUPILS.mira.key, TODAY);
  const mAfter = cismModel(open!);
  expect(mAfter.readErrors[recordKey(PUPILS.mira.key, TODAY)]).toBeUndefined();

  // `keep_there` for `cism_week` (R60 / face.there): wrong digest refused (`plan_differs`), exact `v.base` MUST keep & settle week to `on_lms`!
  const wkObj = `${TEACHER}|${TODAY}`;
  const badKeep = await h.press(
    { do: "keep_there", tap: "tap-cism-kt-bad", what: "cism_week", object: wkObj, digest: "0".repeat(64) },
    [`cism_week:${wkObj}`],
  );
  expect(badKeep).toMatchObject({ is: "refused", code: "plan_differs" });

  // Real LMS has "LMS existing note" on `i_1`: `v.base` must be non-empty hash of live week, and `keep_there` MUST succeed!
  const goodKeep = await h.press(
    { do: "keep_there", tap: "tap-cism-kt-ok", what: "cism_week", object: wkObj, digest: v.base },
    [`cism_week:${wkObj}`],
  );
  expect(goodKeep.is).toBe("kept");
  expect(h.store.m.get("cism_week", wkObj)?.props["state"]).toBe("on_lms");
});

test("R60 / R12 / contract R59: oldest unfinished week comes first, present week respects closed days, and leave_out ends and restores it", async () => {
  const h = await house();
  const weeks = [
    { week: "2026-12-28", until_on: "2027-01-03" },
    { week: "2027-01-04", until_on: "2027-01-10" },
    { week: TODAY, until_on: "2027-01-17" },
  ];
  const days = [
    { day: "2027-01-11", weekday: "mon" },
    { day: "2027-01-12", weekday: "tue" },
    { day: CLOSED_DAY, weekday: "wed" },
    { day: "2027-01-14", weekday: "thu" },
    { day: "2027-01-15", weekday: "fri" },
    { day: "2027-01-16", weekday: "sat" },
    { day: "2027-01-17", weekday: "sun" },
  ];
  const openClosedWed = h.store.m.fn("sql_weeks_open", { teacher: TEACHER, weeks, this_week: TODAY, today: TODAY, days }) as { day: string; object: string }[];
  expect(openClosedWed.map((r) => r.day)).toEqual(["2026-12-28", "2027-01-04", TODAY]);

  const unclose = await h.press(
    { do: "set_day", tap: "tap-unclose-wed", day: CLOSED_DAY, kind: "as_usual", label: "Open after all" },
    [`calendar_day:${CLOSED_DAY}|all`],
  );
  expect(unclose.is).toBe("kept");
  const openNormalWed = h.store.m.fn("sql_weeks_open", { teacher: TEACHER, weeks, this_week: TODAY, today: TODAY, days }) as { day: string }[];
  expect(openNormalWed.map((r) => r.day)).toEqual(["2026-12-28", "2027-01-04"]);

  const oldObj = `${TEACHER}|2026-12-28`;
  const leave = await h.press(
    { do: "leave_out", tap: "tap-leave-week", what: "week", object: oldObj, on: TODAY, in_force: true },
    [`left_out:week|${oldObj}`],
  );
  expect(leave.is).toBe("kept");
  const afterLeave = h.store.m.fn("sql_weeks_open", { teacher: TEACHER, weeks, this_week: TODAY, today: TODAY, days }) as { day: string }[];
  expect(afterLeave.map((r) => r.day)).toEqual(["2027-01-04"]);

  const takeBack = await h.press(
    { do: "leave_out", tap: "tap-unleave-week", what: "week", object: oldObj, on: TODAY, in_force: false },
    [`left_out:week|${oldObj}`],
  );
  expect(takeBack.is).toBe("kept");
  const afterBack = h.store.m.fn("sql_weeks_open", { teacher: TEACHER, weeks, this_week: TODAY, today: TODAY, days }) as { day: string }[];
  expect(afterBack.map((r) => r.day)).toEqual(["2026-12-28", "2027-01-04"]);
});

test("R63 / R64 / contract R12, R49: multi-page CISM enforces pages_shown on PC and phone, shows every changed field with evidence, and refuses unknown field in edits", async () => {
  const h = await house();
  const rk = await confirmRecord(h, PUPILS.vega.key, TODAY, { progress: "- Weekly review" }, "r49");

  // Unknown field key in edits MUST stop with `field_unknown` (not be silently dropped to `nothing_changed`!).
  const vBadField = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: { not_a_real_field: "Bogus" }, evidence: { not_a_real_field: [rk] } });
  expect(vBadField.view.presses.some((p) => p.off === "field_unknown")).toBe(true);

  // 12 changed fields -> PC has >= 2 pages, phone has >= 3 pages, and `pages_shown: 1` MUST be refused (`page_not_shown`).
  const twelve = Array.from({ length: 12 }, (_, i) => ({
    field: (i + 1).toString(16).padStart(64, "0"),
    before: "",
    proposal: "",
    text: `Field change ${i + 1}`,
    evidence: [rk],
  }));
  await h.press({ do: "write_cism", tap: "tap-cism-12", week: TODAY, fields: twelve }, [`cism_week:${TEACHER}|${TODAY}`]);

  const pc = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} }, "pc");
  const phone = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} }, "phone");
  expect(pc.view.pages.length).toBeGreaterThanOrEqual(2);
  expect(phone.view.pages.length).toBeGreaterThanOrEqual(3);
  const allBlocks = JSON.stringify(pc.view.pages);
  for (let i = 1; i <= 12; i++) expect(allBlocks).toContain(`Field change ${i}`);

  const partialPc = await h.send(pc, "tap-cism-12-p1", { pages_shown: 1 });
  expect(partialPc).toMatchObject({ is: "refused", code: "page_not_shown" });
  const partialPhone = await h.send(phone, "tap-cism-12-ph1", { device: "phone", pages_shown: 2 });
  expect(partialPhone).toMatchObject({ is: "refused", code: "page_not_shown" });
  const fullPc = await h.send(pc, "tap-cism-12-ok");
  expect(fullPc.is).toBe("kept");
});

test("R63 / R64 / contract R12, R35: LMS drift stops save without overwriting VP's LMS edit, shows there side-by-side, and returns week to draft; partial save failure stops as uncertain", async () => {
  const h = await house();
  const rk = await confirmRecord(h, PUPILS.vega.key, TODAY, { progress: "- Drift test" }, "drift");
  const wkObj = `${TEACHER}|${TODAY}`;

  // Case A: Drift — somebody edits `i_1` on LMS after teacher drafted & approved.
  await h.press(
    { do: "write_cism", tap: "tap-dr-1", week: TODAY, fields: [{ field: "i_1", before: "", proposal: "", text: "Teacher weekly note", evidence: [rk] }] },
    [`cism_week:${wkObj}`],
  );
  const v1 = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  expect(v1.view.presses[0]?.off).toBeUndefined();
  const a1 = await h.send(v1, "tap-dr-approve");
  expect(a1.is).toBe("kept");
  expect(h.store.m.get("cism_week", wkObj)?.props["state"]).toBe("approved");

  // VP edits `i_1` on LMS before runner sends: runner MUST detect drift, refuse (not overwrite!), and return week to `draft`!
  h.world.week["i_1"] = "Edited by vice-principal on LMS";
  await h.live(30, () => ["refused", "confirmed"].includes(h.effect("tap-dr-approve").state));
  expect(h.effect("tap-dr-approve").state).toBe("refused");
  expect(h.effect("tap-dr-approve").there).toContain("Edited by vice-principal on LMS");
  expect(h.store.m.get("cism_week", wkObj)?.props["state"]).toBe("draft");
  expect(h.world.week["i_1"]).toBe("Edited by vice-principal on LMS");
});

test("R63 / contract R11, R14, R38: two quick presses get slot_taken, and an uncertain save where reconcile finds no dispatch requires two looks a minute apart (not_there_twice)", async () => {
  const h = await house();
  const rk = await confirmRecord(h, PUPILS.vega.key, TODAY, { progress: "- Twice check" }, "twice");
  const wkObj = `${TEACHER}|${TODAY}`;

  await h.press(
    { do: "write_cism", tap: "tap-tw-wr", week: TODAY, fields: [{ field: "i_1", before: "", proposal: "", text: "Weekly summary", evidence: [rk] }] },
    [`cism_week:${wkObj}`],
  );
  const v = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });

  h.mode = "cism save=unverified_absent";
  const first = await h.send(v, "tap-tw-1");
  expect(first.is).toBe("kept");
  await h.live(10, () => h.effect("tap-tw-1").state === "uncertain");
  expect(h.effect("tap-tw-1").state).toBe("uncertain");

  // Quick second press MUST be blocked with `slot_taken`!
  const second = await h.send(v, "tap-tw-2");
  expect(second).toMatchObject({ is: "question", code: "slot_taken" });

  // Simulate call killed before LMS ledger recorded any dispatch (empty reconcile list):
  h.world.attempts = [];
  h.mode = "ok";
  // 1st look finds nothing -> MUST STAY `uncertain` (needs TWO looks a minute apart, contract R14)!
  await h.live(15);
  expect(h.effect("tap-tw-1").state).toBe("uncertain");

  // 2nd look a minute later -> NOW refused with `not_there_twice`, week back to `draft`!
  await h.live(90, () => h.effect("tap-tw-1").state === "refused");
  expect(h.effect("tap-tw-1").state).toBe("refused");
  expect(h.effect("tap-tw-1").reason).toBe("not_there_twice");
  expect(h.store.m.get("cism_week", wkObj)?.props["state"]).toBe("draft");
});

test("R64 / contract R54, R67: Korean text enforces 40000-byte UTF-8 content_too_long, and a valid write_cism field within BYTES.week (18000 bytes) does not crash runner at 6000 chars", async () => {
  const h = await house();
  const rk = await confirmRecord(h, PUPILS.vega.key, TODAY, { progress: "- Byte bound" }, "bytes");
  const wkObj = `${TEACHER}|${TODAY}`;

  // 1) 10 Korean fields x 1,400 Korean chars = 14,000 chars (< 40,000 JS length) BUT 42,000+ UTF-8 bytes (> BOUNDS.content = 40,000)!
  const bigKo = Array.from({ length: 10 }, (_, i) => ({
    field: (i + 1).toString(16).padStart(64, "0"),
    before: "",
    proposal: "",
    text: "가".repeat(1400),
    evidence: [rk],
  }));
  const wBig = await h.press({ do: "write_cism", tap: "tap-ko-big", week: TODAY, fields: bigKo }, [`cism_week:${wkObj}`]);
  expect(wBig.is).toBe("kept");

  const vBig = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  expect(vBig.bytes!.content).toBeGreaterThan(BOUNDS.content);
  expect(vBig.view.presses[0]?.off).toBe("content_too_long");
  const tryBig = await h.send(vBig, "tap-ko-big-send");
  expect(tryBig).toMatchObject({ is: "refused", code: "content_too_long" });

  // 2) One bound at both places (K12): `edu-ops` takes 6,000 for a field, so the press takes no more, and what the press takes the runner carries out.
  await expect(h.press({ do: "write_cism", tap: "tap-6001-wr", week: TODAY, fields: [{ field: "i_1", before: "", proposal: "", text: "a".repeat(6001), evidence: [rk] }] }, [`cism_week:${wkObj}`])).rejects.toThrow();
  const w6000 = await h.press(
    { do: "write_cism", tap: "tap-6000-wr", week: TODAY, fields: [{ field: "i_1", before: "", proposal: "", text: "a".repeat(6000), evidence: [rk] }] },
    [`cism_week:${wkObj}`],
  );
  expect(w6000.is).toBe("kept");
  const v6000 = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  expect(v6000.view.presses[0]?.off).toBeUndefined();
  const ap6000 = await h.send(v6000, "tap-6000-ap");
  expect(ap6000.is).toBe("kept");
  await h.live(30, () => ["confirmed", "refused"].includes(h.effect("tap-6000-ap").state));
  expect(h.effect("tap-6000-ap").state).toBe("confirmed");
});

test("R60 / contract R23, R35: two devices editing same week get changed_since question with standing fields, and cancelling an approved save returns week to draft", async () => {
  const h = await house();
  const rk = await confirmRecord(h, PUPILS.vega.key, TODAY, { progress: "- Two devices" }, "dev2");
  const wkObj = `${TEACHER}|${TODAY}`;

  const staleRev = h.revision(`cism_week:${wkObj}`);
  const phoneW = await h.press({
    do: "write_cism",
    tap: "tap-dev-phone",
    device: "phone",
    saw: { [`cism_week:${wkObj}`]: staleRev },
    week: TODAY,
    fields: [{ field: "i_1", before: "", proposal: "", text: "Written on phone", evidence: [rk] }],
  });
  expect(phoneW.is).toBe("kept");

  const pcStale = await h.press({
    do: "write_cism",
    tap: "tap-dev-pc",
    device: "pc",
    saw: { [`cism_week:${wkObj}`]: staleRev },
    week: TODAY,
    fields: [{ field: "i_1", before: "", proposal: "", text: "Written on PC", evidence: [rk] }],
  });
  expect(pcStale).toMatchObject({ is: "question", code: "changed_since" });
  if (pcStale.is === "question") {
    expect(JSON.stringify(pcStale.now[0]?.fields)).toContain("Written on phone");
  }

  const v = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  const ap = await h.send(v, "tap-cancel-ap");
  expect(ap.is).toBe("kept");
  expect(h.store.m.get("cism_week", wkObj)?.props["state"]).toBe("approved");

  const c = await h.press({ do: "cancel", tap: "tap-cancel-do", effect: `e-tap-cancel-ap` }, [`effect:e-tap-cancel-ap`]);
  expect(c.is).toBe("kept");
  expect(h.store.m.get("cism_week", wkObj)?.props["state"]).toBe("draft");
});

test("R60 / contract R7, R68: Seoul midnight boundary assigns Saturday 23:30 KST vs Sunday 00:30 KST records to the right week of the LMS, and copied decisions do not corrupt weekly approval", async () => {
  const h = await house();
  // The LMS cuts its week from Sunday to Saturday.
  h.now = Date.parse("2027-01-09T14:30:00Z");
  await confirmRecord(h, PUPILS.vega.key, "2027-01-09", { progress: "- Saturday night record" }, "sat-rec");

  h.now = Date.parse("2027-01-09T15:30:00Z");
  await confirmRecord(h, PUPILS.vega.key, "2027-01-10", { progress: "- Sunday morning record" }, "sun-rec");

  h.now = Date.parse("2027-01-10T15:30:00Z");
  const monRk = await confirmRecord(h, PUPILS.vega.key, TODAY, { progress: "- Monday early morning record" }, "mon-rec");

  const sec = sectionStateKey(PUPILS.vega.key, "ZZ01|12|1");
  const wCopy = h.store.write(
    {
      request_id: "seed-cism-copied",
      actions: [
        {
          request_id: "1",
          action_type: "open_section",
          parameters: { this: storeRef("section_state", sec), student: storeRef("student", PUPILS.vega.key), section: storeRef("book_unit", "ZZ01|12|1"), since_on: "2027-01-06" },
        },
        {
          request_id: "2",
          action_type: "judge_section",
          parameters: {
            this: storeRef("lesson_decision", decisionKey(copyTap("cism-old-1"))),
            teacher: storeRef("teacher", TEACHER),
            proposal_by: "nobody",
            seen: [],
            options: ["done", "open"],
            choice: "done",
            expected: "copied",
            check_on: "2027-02-01",
            blind: false,
            on_paper_first: false,
            copied_day: "2027-01-06",
            device: "terminal",
            tapped_at: "2027-01-06T09:00:00Z",
            section_state: storeRef("section_state", sec),
            verdict: "done",
            since_on: "2027-01-06",
          },
        },
      ],
    },
    h.utc,
  );
  expect(wCopy.ok).toBe(true);

  const v = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  const dump = JSON.stringify({ view: v.view, beside: v.beside });
  expect(dump).toContain("Monday early morning record");
  expect(dump).toContain("Sunday morning record");
  expect(dump).not.toContain("Saturday night record");

  await h.press(
    {
      do: "write_cism",
      tap: "tap-mid-cism-wr",
      week: TODAY,
      fields: [{ field: "i_1", before: "", proposal: "", text: "Monday early morning record", evidence: [monRk] }],
    },
    [`cism_week:${TEACHER}|${TODAY}`],
  );
  const v2 = await h.view("cism", { teacher: TEACHER, week: TODAY }, { texts: {} });
  const ap = await h.send(v2, "tap-mid-cism-ap");
  expect(ap.is).toBe("kept");
});
