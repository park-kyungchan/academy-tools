/** Tests for counselling (R65 to R67, R68 model/logic, R84 promise with its day). */
import { expect, test } from "bun:test";
import { BYTES, bytesIn } from "../../../contract/bounds.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { PUPILS, TODAY, NEXT_LESSON } from "../../../contract/invented/class.ts";
import counsellingKind, { pointsFromForm } from "../../../contract/job/kinds/counselling.ts";
import { conform } from "../../../contract/job/conform.ts";
import { recordKey } from "../../../contract/keys.ts";
import { fromPress, answerTo } from "../../../contract/store/from-press.ts";
import { NOTHING_READ } from "../../../contract/invented/play.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { WORDS } from "../../../contract/words.ts";
import { draftOf, drawn } from "../../../contract/job/drawn.ts";
import { TYPING_MS } from "../../job.ts";
import counsellingFace from "../../jobs/counselling.ts";
import { formThatFits, model as talkModel, type TalkModel } from "../../jobs/model/counselling.ts";
import { bench, until, wait } from "./open.ts";

const ALTAIR = PUPILS.altair.key;
const VEGA = PUPILS.vega.key;
const TALK_DAY = "2027-01-12";
const TALK_KEY = recordKey(ALTAIR, TALK_DAY);

const realStoreFacts = (student: string, day: string) => {
  const store = memoryStore();
  const talk = store.get("counseling", recordKey(student, day));
  const facts = store.fn("sql_talk_facts", { student, since: "2026-10-14" });
  return { store, talk, facts };
};

test("Q65 six parts filled from sql_talk_facts with dates, leftover and promises on top; unmarked is no result; empty day says unknown", async () => {
  const { store, talk, facts: baseFacts } = realStoreFacts(ALTAIR, TALK_DAY);
  expect(Array.isArray(baseFacts)).toBe(true);
  // Seed a real store with: an ungraded result, a result with empty day, a graded result with right/total, a promise from a note (not counselling), and a leftover.
  store.batch({
    request_id: "tap-seed-talk-1",
    actions: [
      {
        action_type: "record_sitting",
        request_id: "1",
        parameters: {
          this: { object_type: "sitting", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: "lms:910000000099" },
          student: { object_type: "student", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: ALTAIR },
          label: "Unknown day quiz",
          kind: "section",
          source: "lms",
          date_state: "unknown",
          read_at: "2027-01-10T03:00:00Z",
          try_state: "first",
          items_total: 10,
          items_wrong: 2,
          grading: "graded",
        },
      },
      {
        action_type: "record_sitting",
        request_id: "2",
        parameters: {
          this: { object_type: "sitting", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: "lms:910000000098" },
          student: { object_type: "student", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: ALTAIR },
          label: "Written test waiting",
          kind: "section",
          source: "lms",
          date_state: "known",
          taken_on: "2027-01-08",
          read_at: "2027-01-10T03:00:00Z",
          try_state: "first",
          items_total: 8,
          items_wrong: 1,
          grading: "ungraded",
        },
      },
      {
        action_type: "open_reminder",
        request_id: "3",
        parameters: {
          reminder: { object_type: "reminder", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: "n-note-promise" },
          student: { object_type: "student", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: ALTAIR },
          text: "Send workbook PDF",
          kind: "follow_up",
          due: "2027-01-15",
        },
      },
      {
        action_type: "open_reminder",
        request_id: "4",
        parameters: {
          reminder: { object_type: "reminder", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: "n-prev-left" },
          student: { object_type: "student", namespace: { instance: "vps://palantirkc", account: "root" }, native_key: ALTAIR },
          text: "Discuss next book choice",
          kind: "follow_up",
          lesson_date: "2027-01-04",
        },
      },
    ],
  }, "2027-01-10T04:00:00Z");

  const sqlFacts = store.fn("sql_talk_facts", { student: ALTAIR, since: "2026-10-14" });
  const d = draftOf(
    counsellingKind,
    { student: ALTAIR, day: TALK_DAY },
    { talk, facts: sqlFacts },
    { text: "" },
  );
  expect(d.beside).toBeDefined();
  const b = d.beside as {
    leftOver: { key: string; day: string; text: string }[];
    promises: { key: string; day: string; text: string }[];
    parts: {
      purpose: string;
      background: { day: string; text: string; kind: string }[];
      lessons: { day: string; text: string }[];
      results: { day: string; dayUnknown: boolean; label: string; fraction: string; ungraded: boolean }[];
      homework: { day: string; text: string; excused: boolean }[];
      points: string[];
    };
  };

  // Top: leftover from previous talk and promise (even from a note that was no counselling).
  expect(b.leftOver.map((x) => x.text)).toContain("Discuss next book choice");
  expect(b.promises.map((x) => ({ text: x.text, day: x.day }))).toContainEqual({ text: "Send workbook PDF", day: "2027-01-15" });

  // Six parts exist.
  expect(Object.keys(b.parts).sort()).toEqual(["background", "homework", "lessons", "points", "purpose", "results"]);

  // Empty day stays dayUnknown=true, day=""; NEVER the reading day 2027-01-10!
  const unknownDay = b.parts.results.find((r) => r.label === "Unknown day quiz")!;
  expect(unknownDay).toMatchObject({ day: "", dayUnknown: true, fraction: "8/10", ungraded: false });

  // Ungraded sitting has ungraded=true and NO fraction/score!
  const ungraded = b.parts.results.find((r) => r.label === "Written test waiting")!;
  expect(ungraded).toMatchObject({ day: "2027-01-08", dayUnknown: false, fraction: "", ungraded: true });

  // Check rendered view/model shows no reading day as the test day, no score/percentage for ungraded, and has Korean/English words.
  const b2 = await bench({ kinds: [counsellingKind], faces: [counsellingFace] });
  b2.page.jobs.there.clear();
  const t = await b2.tool(ALTAIR, { student: ALTAIR, day: TALK_DAY });
  await until(() => t.job.ready);
  const m = talkModel(t.job);
  expect(m.parts.map((p) => p.key)).toEqual(["purpose", "background", "lessons", "results", "homework", "points"]);
  expect(t.says()).not.toMatch(/Entered on the LMS|LMS에 입력/);
  // No raw key/enum on screen.
  expect(t.says()).not.toContain("ungraded");
  expect(t.says()).not.toContain(ALTAIR);
  b2.desk.close();
});

test("Q65 conform holds all four fixtures of counselling", async () => {
  expect(await conform(counsellingKind, memoryStore())).toEqual([]);
});

test("Q66 full flow: keep form -> toggle cards on page only -> keep result in ONE batch with promise & leftover -> copy -> entered in app -> finished", async () => {
  const b = await bench({ kinds: [counsellingKind], faces: [counsellingFace] });
  const day = "2027-01-19";
  const t = await b.tool(VEGA, { student: VEGA, day });
  await until(() => t.job.ready);

  // Before the form is kept nothing is offered that needs a result: the model knows why, the page shows no dead key.
  let m: TalkModel = talkModel(t.job);
  expect(m.status).toBe("none");
  expect(m.keys.entered.off).toBe("not_held");
  expect(m.keys.close.off).toBe("not_held");
  expect(t.off("talk:close")).toBe("not there");
  expect(t.off("talk:entered")).toBe("not there");

  // Press Keep the form with empty text: refused/off with text_empty.
  t.job.set({ form: "" });
  await until(() => t.job.ready);
  expect(talkModel(t.job).keys.prepare.off).toBe("text_empty");

  // Fill purpose & form and keep the form.
  t.job.set({ purpose: "Winter check-in", form: "6. Points to cover\n- Pace\n- Homework load\n- Next book" });
  await until(() => t.job.ready);
  expect(t.press("talk:prepare")).toBe("");
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({
    do: "keep_counselling",
    student: VEGA,
    day,
    step: "prepare",
    purpose: "Winter check-in",
  });
  await until(() => talkModel(t.job).status === "prepared");

  // During the call: cards live on the page alone (no press sent, no job.ask reload!).
  const beforeSent = b.sent.length;
  m = talkModel(t.job);
  expect(m.cards.length).toBeGreaterThanOrEqual(2);
  expect(t.press("card:0")).toBe("");
  expect(talkModel(t.job).cards[0]!.said).toBe(true);
  // Way back: toggle card back to unsaid and press again.
  expect(t.press("card:0")).toBe("");
  expect(talkModel(t.job).cards[0]!.said).toBe(false);
  expect(t.press("card:0")).toBe("");
  expect(b.sent.length).toBe(beforeSent);

  // Typing result & promise is preserved when toggling another card.
  t.job.set({ result: "Agreed on shorter sets.", promise_text: "Send revised plan", promise_due: NEXT_LESSON }, true);
  await wait(TYPING_MS + 30);
  expect(t.press("card:1")).toBe("");
  expect(t.press("card:1")).toBe("");
  expect(talkModel(t.job).resultText).toBe("Agreed on shorter sets.");
  expect(talkModel(t.job).promiseText).toBe("Send revised plan");

  // While result is unsaved: close & entered are still off with not_held.
  expect(talkModel(t.job).keys.close.off).toBe("not_held");
  expect(talkModel(t.job).keys.entered.off).toBe("not_held");

  // Keep the result in ONE batch with promise (R84) and each card that is left unsaid.
  const expectedLeft = talkModel(t.job).cards.filter((c) => !c.said).map((c) => c.text);
  expect(expectedLeft.length).toBeGreaterThan(0);
  expect(t.press("talk:result")).toBe("");
  await until(() => b.sent.length === 2);
  expect(b.sent[1]).toMatchObject({
    do: "keep_counselling",
    student: VEGA,
    day,
    step: "result",
    text: "Agreed on shorter sets.",
    left: expectedLeft,
    promise: { text: "Send revised plan", due: NEXT_LESSON },
  });
  await until(() => talkModel(t.job).status === "held");

  // Copy result text via DevicePort.
  expect(t.press("talk:copy")).toBe("");
  await until(() => b.device.copied.length === 1);
  expect(b.device.copied[0]).toBe("Agreed on shorter sets.");
  expect(talkModel(t.job).copied).toBe(true);

  // Entered in the counselling app (never "LMS"!).
  expect(t.press("talk:entered")).toBe("");
  await until(() => b.sent.length === 3);
  expect(b.sent[2]).toMatchObject({ do: "keep_counselling", step: "entered", student: VEGA, day });
  await until(() => talkModel(t.job).enteredOn !== "");
  expect(t.says()).not.toMatch(/LMS에 입력|Entered on the LMS/i);

  // Counselling finished (close).
  expect(t.press("talk:close")).toBe("");
  await until(() => b.sent.length === 4);
  expect(b.sent[3]).toMatchObject({ do: "keep_counselling", step: "close", student: VEGA, day });
  await until(() => talkModel(t.job).status === "closed");

  // Once closed, prepare/result/close are all off with counselling_closed.
  m = talkModel(t.job);
  expect(m.keys.prepare.off).toBe("counselling_closed");
  expect(m.keys.result.off).toBe("counselling_closed");
  expect(m.keys.close.off).toBe("counselling_closed");

  // Check real store roundtrip with the same sequence (R88/R66/R84).
  const store = memoryStore();
  const runPress = (p: Press) => {
    const made = fromPress(p, {
      teacher: "t-1",
      now: "2027-01-19T10:00:00Z",
      find: store.get.bind(store),
      ...NOTHING_READ,
      ask: store.fn.bind(store),
      ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
      draft: (x) => {
        if (x.do !== "keep_counselling") return null;
        return drawn(counsellingKind, { student: x.student, day: x.day }, { talk: store.get("counseling", recordKey(x.student, x.day)), facts: store.fn("sql_talk_facts", { student: x.student, since: "2026-10-14" }) }, { text: x.text, ...(x.purpose ? { purpose: x.purpose } : {}) });
      },
    });
    if (!made.ok) return made.code;
    const ans = answerTo(p.tap, store.batch(made.batch, "2027-01-19T10:00:00Z"), 1);
    return ans.is === "kept" ? "kept" : ans.is;
  };
  for (const [i, p] of b.sent.entries()) {
    const prev = store.get("counseling", recordKey(VEGA, day));
    const res = runPress({ ...p, tap: `tap-real-${i + 1}`, saw: { [`counseling:${recordKey(VEGA, day)}`]: prev?.revision ?? "" } } as Press);
    expect(res).toBe("kept");
  }
  const savedTalk = store.get("counseling", recordKey(VEGA, day))!;
  expect(savedTalk.props["status"]).toBe("closed");
  expect(savedTalk.props["entered_on"]).toBeTruthy();

  // Next talk's sql_talk_facts has the promise with its due day AND the leftover without a due day!
  const nextFacts = store.fn("sql_talk_facts", { student: VEGA, since: "2026-10-14" }) as { what: string; day: string; text: string }[];
  expect(nextFacts.filter((x) => x.what === "promise").map((x) => ({ text: x.text, day: x.day }))).toContainEqual({ text: "Send revised plan", day: NEXT_LESSON });
  expect(nextFacts.filter((x) => x.what === "left").map((x) => x.text)).toEqual(expectedLeft);

  // Keeping the NEXT form closes nothing: the call may never come. Only the next RESULT closes them, in its batch (R66).
  const nextDraft = draftOf(counsellingKind, { student: VEGA, day: "2027-01-26" }, { talk: null, facts: nextFacts }, { text: "Follow-up form" });
  const nextLeft = (nextDraft.beside as { leftOver: { key: string; text: string }[] }).leftOver;
  expect(nextLeft.length).toBe(expectedLeft.length);
  const next = { do: "keep_counselling" as const, at: "2027-01-26T09:00:00Z", device: "pc" as const, student: VEGA, left: [] };
  expect(runPress({ ...next, tap: "tap-real-next-form", day: "2027-01-26", step: "prepare", purpose: "Second talk", text: "Points to cover\n- Follow-up", closes: [], saw: { [`counseling:${recordKey(VEGA, "2027-01-26")}`]: "" } })).toBe("kept");
  const factsNow = () => store.fn("sql_talk_facts", { student: VEGA, since: "2026-10-14" }) as { what: string; key: string; day: string; text: string }[];
  expect(factsNow().filter((x) => x.what === "left").map((x) => x.text)).toEqual(expectedLeft);
  // Two days later the call comes: that form is the form of the call, with its points and what was left over.
  const later = draftOf(counsellingKind, { student: VEGA, day: "2027-01-28" }, { talk: null, facts: factsNow() }, {});
  expect(later.content).toMatchObject({ status: "prepared", step: "result", purpose: "Second talk", form_of: recordKey(VEGA, "2027-01-26"), form_day: "2027-01-26" });
  expect((later.beside as { storedForm: string }).storedForm).toBe("Points to cover\n- Follow-up");
  expect(runPress({ ...next, tap: "tap-real-next-result", day: "2027-01-28", step: "result", text: "Reached her", form_of: recordKey(VEGA, "2027-01-26"), closes: nextLeft.map((x) => x.key),
    saw: { [`counseling:${recordKey(VEGA, "2027-01-28")}`]: "", ...Object.fromEntries(nextLeft.map((x) => [`reminder:${x.key}`, store.get("reminder", x.key)!.revision])) } })).toBe("kept");
  expect(store.get("counseling", recordKey(VEGA, "2027-01-28"))!.props).toMatchObject({ status: "held", purpose: "Second talk", form: "Points to cover\n- Follow-up", result: "Reached her" });
  expect(factsNow().filter((x) => x.what === "left" || x.what === "form")).toEqual([]);
  b.desk.close();
});

test("Q67 refusals: text_empty, counselling_closed, not_held; copy unavailable selects text with copy_by_hand", async () => {
  // Device without copy support.
  const device = madeUpDevice({ without: ["copy"] });
  const b = await bench({ kinds: [counsellingKind], faces: [counsellingFace], device });
  const t = await b.tool(ALTAIR, { student: ALTAIR, day: TALK_DAY });
  await until(() => t.job.ready);

  // Refused: not_held on close and entered before result.
  expect(talkModel(t.job).keys.close.off).toBe("not_held");
  expect(talkModel(t.job).keys.entered.off).toBe("not_held");

  // Save result first.
  t.job.set({ result: "Parent asked for extra practice" });
  await until(() => t.job.ready);
  expect(t.press("talk:result")).toBe("");
  await until(() => talkModel(t.job).status === "held");

  // Copy fails gracefully -> manual copy mode with selected text & copy_by_hand.
  expect(t.press("talk:copy")).toBe("");
  await until(() => talkModel(t.job).copyManual);
  expect(t.says()).toContain(WORDS["copy_by_hand"]![0]);
  expect(t.says()).toContain("Parent asked for extra practice");

  // Nothing is pressed before job.answer is loaded.
  const b2 = await bench({ kinds: [counsellingKind], faces: [counsellingFace] });
  b2.page.jobs.reading = true;
  const opening = b2.desk.openJob("counselling", VEGA, { student: VEGA, day: TODAY });
  await opening;
  const loadingJob = [...b2.desk.jobs.values()][0]!;
  expect(talkModel(loadingJob).loaded).toBe(false);
  expect(talkModel(loadingJob).keys.prepare.off).toBeTruthy();
  expect(talkModel(loadingJob).keys.result.off).toBeTruthy();
  expect(talkModel(loadingJob).keys.entered.off).toBeTruthy();
  expect(talkModel(loadingJob).keys.close.off).toBeTruthy();

  // Check Korean language has no stray English enums and translates copy_by_hand, counselling_entered, etc.
  b.desk.settings.language = "ko";
  expect(talkModel(t.job).labels.copyByHand).toBe("직접 복사해 주세요");
  expect(talkModel(t.job).labels.entered).toBe("상담 앱에 입력함");
  expect(talkModel(t.job).labels.close).toBe("상담 끝");
  expect(talkModel(t.job).labels.copy).toBe("복사");

  // Check 'saved'/'kept' disappears when a new unsaved change is typed!
  t.job.set({ result: "Edited after saving" }, true);
  expect(talkModel(t.job).dirty).toBe(true);
  expect(talkModel(t.job).savedNotice).toBe(false);

  // Refusals in real store: text_empty, counselling_closed, not_held.
  const store = memoryStore();
  const tryStore = (p: Record<string, unknown>, rev = ""): string => {
    const k = recordKey(VEGA, "2027-01-20");
    const r = fromPress({ do: "keep_counselling", tap: `tap-q67-${Math.random().toString(36).slice(2, 10)}`, at: "2027-01-20T09:00:00Z", device: "pc", student: VEGA, day: "2027-01-20", left: [], closes: [], saw: { [`counseling:${k}`]: rev }, ...p } as unknown as Press, {
      teacher: "t-1", now: "2027-01-20T09:00:00Z", find: store.get.bind(store), ...NOTHING_READ, ask: store.fn.bind(store), ruleOf: (x) => EFFECT_RULES[x as keyof typeof EFFECT_RULES],
      // In service/jobs.ts, `keep_counselling` has no cached approval view, so `fromPress` receives null here and applies its own checks.
      draft: () => null,
    });
    return r.ok ? answerTo("tap-x", store.batch(r.batch, "2027-01-20T09:00:00Z"), 1).is : r.code;
  };
  expect(tryStore({ step: "prepare", text: "   " })).toBe("text_empty");
  expect(tryStore({ step: "close", text: "" })).toBe("not_held");
  expect(tryStore({ step: "result", text: "Held once" })).toBe("kept");
  const heldRev = store.get("counseling", recordKey(VEGA, "2027-01-20"))!.revision;
  expect(tryStore({ step: "close", text: "" }, heldRev)).toBe("kept");
  const closedRev = store.get("counseling", recordKey(VEGA, "2027-01-20"))!.revision;
  expect(tryStore({ step: "result", text: "Again" }, closedRev)).toBe("counselling_closed");

  b.desk.close();
  b2.desk.close();
});

test("Q84 promise with its day is validated and kept in one batch with the result", async () => {
  const b = await bench({ kinds: [counsellingKind], faces: [counsellingFace] });
  const t = await b.tool(ALTAIR, { student: ALTAIR, day: TALK_DAY });
  await until(() => t.job.ready);

  // Promise text without valid day stops the press with day_missing.
  t.job.set({ result: "Good talk", promise_text: "Call next Friday", promise_due: "bad-day" });
  await until(() => t.job.ready);
  expect(talkModel(t.job).keys.result.off).toBe("day_missing");

  // Valid day clears it and sends promise in the same keep_counselling batch.
  t.job.set({ promise_due: NEXT_LESSON });
  await until(() => t.job.ready);
  expect(talkModel(t.job).keys.result.off).toBe("");
  expect(t.press("talk:result")).toBe("");
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "keep_counselling", step: "result", promise: { text: "Call next Friday", due: NEXT_LESSON } });

  // No big duplicate button in foot (view.presses is empty when drawing has the keys).
  expect(t.job.shown!.view.presses).toEqual([]);
  b.desk.close();
});

test("R65 R66 Korean words and no raw codes appear on screen; bytes counter is used", async () => {
  const b = await bench({ kinds: [counsellingKind], faces: [counsellingFace] });
  b.desk.settings.language = "ko";
  const t = await b.tool(ALTAIR, { student: ALTAIR, day: TALK_DAY });
  await until(() => t.job.ready);
  const shown = t.says();
  expect(shown).toContain("상담");
  expect(shown).not.toMatch(/counselling_closed|text_empty|not_held|keep_counselling|follow_up|LMS에 입력/);
  b.desk.close();
});

/** An open counselling whose form is kept, on a day of its own. */
async function prepared(day: string, form = "6. Points to cover\n- Pace\n- Homework load"): Promise<{ b: Awaited<ReturnType<typeof bench>>; t: Awaited<ReturnType<Awaited<ReturnType<typeof bench>>["tool"]>> }> {
  const b = await bench({ kinds: [counsellingKind], faces: [counsellingFace] }), t = await b.tool(VEGA, { student: VEGA, day });
  await until(() => t.job.ready);
  t.job.set({ form });
  await until(() => t.job.ready);
  expect(t.press("talk:prepare")).toBe("");
  await until(() => talkModel(t.job).status === "prepared");
  return { b, t };
}

test("Q66 a kept result that is corrected sends neither its promise nor a card again, and a second press while it is on its way sends nothing", async () => {
  const { b, t } = await prepared("2027-01-20");
  t.job.set({ result: "Agreed on shorter sets.", promise_text: "Send revised plan", promise_due: NEXT_LESSON });
  await until(() => t.job.ready);
  const result = talkModel(t.job).keys.result;
  result.go();
  // The key as it is drawn after the press is off, whether the answer is here or not.
  expect(talkModel(t.job).keys.result.off).not.toBe("");
  await until(() => talkModel(t.job).status === "held");
  expect(b.sent.filter((p) => p.do === "keep_counselling" && p.step === "result")).toHaveLength(1);
  // The field shows the promise that stands; left as it is, it is not sent a second time.
  expect(talkModel(t.job).promiseText).toBe("Send revised plan");
  expect(t.press("talk:fix")).toBe("");
  t.job.set({ result: "Agreed on shorter sets until March." });
  await until(() => t.job.ready);
  expect(t.press("talk:result")).toBe("");
  await until(() => b.sent.filter((p) => p.do === "keep_counselling" && p.step === "result").length === 2);
  const again = b.sent.at(-1)!;
  expect(again).toMatchObject({ step: "result", text: "Agreed on shorter sets until March.", left: [] });
  expect("promise" in again).toBe(false);
  b.desk.close();
});

test("Q65 one press makes a card of a stored fact, it goes into the form that is kept, and the same press takes it out", async () => {
  const b = await bench({ kinds: [counsellingKind], faces: [counsellingFace] }), t = await b.tool(PUPILS.deneb.key, { student: PUPILS.deneb.key, day: TODAY });
  await until(() => t.job.ready);
  const fact = talkModel(t.job).parts.find((p) => p.key === "results")!.lines[0]!, n = talkModel(t.job).cards.length;
  expect(fact.picked).toBe(false);
  expect(t.press(fact.press)).toBe("");
  const card = talkModel(t.job).cards.at(-1)!;
  expect(talkModel(t.job).cards).toHaveLength(n + 1);
  expect(card.text).toContain(fact.text);
  expect(t.press(fact.press)).toBe("");
  expect(talkModel(t.job).cards).toHaveLength(n);
  expect(t.press(fact.press)).toBe("");
  expect(t.press("talk:prepare")).toBe("");
  await until(() => b.sent.length === 1);
  expect((b.sent[0] as { text: string }).text).toContain(`- ${card.text}`);
  b.desk.close();
});

test("Q65 a part that is empty in the form is no card, and what the form cannot hold is said, not dropped in silence", async () => {
  const { b, t } = await prepared("2027-01-21", "1. Purpose\n-\n6. Points to cover\n-");
  expect(talkModel(t.job).cards.filter((c) => c.text === "-" || c.text === "")).toEqual([]);
  b.desk.close();
  const many = Array.from({ length: 400 }, (_, i) => ({ key: `r-${i}`, day: "2026-11-02", dayUnknown: false, label: `A result of long ago, number ${i}`, fraction: "8/10", ungraded: false }));
  const fits = formThatFits(t.job, { leftOver: [], promises: [], parts: { purpose: "", background: [], lessons: [], results: many, homework: [], points: ["Pace"] } } as never, "");
  expect(bytesIn(fits.text)).toBeLessThanOrEqual(BYTES.talk);
  expect(fits.dropped).toBeGreaterThan(0);
  expect(fits.text).toContain("- Pace");
});

test("R66 a promise that is corrected takes the place of the old one, and one that is emptied ends", async () => {
  const { b, t } = await prepared("2027-01-22"), open = () => talkModel(t.job).promises.map((x) => x.text);
  t.job.set({ result: "Agreed.", promise_text: "Send the wrong plan", promise_due: NEXT_LESSON });
  await until(() => t.job.ready);
  expect(t.press("talk:result")).toBe("");
  await until(() => talkModel(t.job).status === "held");
  const old = talkModel(t.job).promises[0]!.key;
  expect(open()).toEqual(["Send the wrong plan"]);
  expect(t.press("talk:fix")).toBe("");
  t.job.set({ promise_text: "Send the right plan" });
  await until(() => t.job.ready);
  expect(t.press("talk:result")).toBe("");
  await until(() => open().includes("Send the right plan"));
  expect(b.sent.at(-1)).toMatchObject({ step: "result", text: "Agreed.", left: [], promise: { text: "Send the right plan", due: NEXT_LESSON }, closes: [old] });
  expect(open()).toEqual(["Send the right plan"]);
  t.job.set({ promise_text: "" });
  await until(() => t.job.ready);
  expect(t.press("talk:result")).toBe("");
  await until(() => open().length === 0);
  expect("promise" in b.sent.at(-1)!).toBe(false);
  b.desk.close();
});

test("R66 the form closes nothing; a promise pushed home ends with the result, one not reached stays as it is, and what was left over is taken in", async () => {
  // The invented talk of the 12th: one point left over, one promise.
  const b = await bench({ kinds: [counsellingKind], faces: [counsellingFace] }), t = await b.tool(ALTAIR, { student: ALTAIR, day: "2027-01-12" });
  await until(() => t.job.ready);
  const cards = () => talkModel(t.job).cards, at = (from: string) => cards().findIndex((c) => c.from === from);
  expect([at("left"), at("promise")].every((i) => i >= 0)).toBe(true);
  expect(t.press(`card:${at("promise")}`)).toBe("");
  t.job.set({ result: "She has the plan." });
  await until(() => t.job.ready);
  expect(t.press("talk:result")).toBe("");
  await until(() => talkModel(t.job).status === "held");
  const sent = b.sent.at(-1) as { left: string[]; closes: string[] };
  expect(sent.closes.sort()).toEqual(["n-invented-left-1", "n-invented-prom-1"]);
  expect(sent.left).toContain("Talk about next book pacing");
  expect(sent.left).not.toContain("Share study plan");
  expect(talkModel(t.job).promises).toEqual([]);
  b.desk.close();
});

test("R66 a promise ends when he says that it is kept, before any call", async () => {
  const b = await bench({ kinds: [counsellingKind], faces: [counsellingFace] }), t = await b.tool(ALTAIR, { student: ALTAIR, day: "2027-01-11" });
  await until(() => t.job.ready);
  expect(talkModel(t.job).status).toBe("none");
  const i = talkModel(t.job).cards.findIndex((c) => c.from === "promise");
  expect(t.press(`kept:${i}`)).toBe("");
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "reminded", reminder: "n-invented-prom-1" });
  expect([talkModel(t.job).promises, talkModel(t.job).cards.filter((c) => c.text === "Share study plan"), talkModel(t.job).formText.includes("Share study plan")]).toEqual([[], [], false]);
  b.desk.close();
});

test("R68 a form without a result is the form of the call on another day, and what was said there outlives a reload of the page", async () => {
  const b = await bench({ kinds: [counsellingKind], faces: [counsellingFace] });
  const first = await b.tool(ALTAIR, { student: ALTAIR, day: "2027-01-14" });
  await until(() => first.job.ready);
  const m = talkModel(first.job);
  expect([m.status, m.formDay, m.purpose]).toEqual(["prepared", "2027-01-12", "How the winter goes"]);
  const pace = m.cards.findIndex((c) => c.text === "Pace");
  expect(first.press(`card:${pace}`)).toBe("");
  talkModel(first.job).setNewCard("One more thing");
  expect(first.press("talk:add-card")).toBe("");
  await wait(20);
  // The page is loaded anew on the same device.
  const again = await bench({ kinds: [counsellingKind], faces: [counsellingFace], device: b.device }), t = await again.tool(ALTAIR, { student: ALTAIR, day: "2027-01-14" });
  await until(() => t.job.ready && talkModel(t.job).cards.some((c) => c.said));
  expect(talkModel(t.job).cards.filter((c) => c.said).map((c) => c.text)).toEqual(["Pace"]);
  expect(talkModel(t.job).cards.map((c) => c.text)).toContain("One more thing");
  t.job.set({ result: "Reached her today." });
  await until(() => t.job.ready);
  expect(t.press("talk:result")).toBe("");
  await until(() => talkModel(t.job).status === "held");
  expect(again.sent.at(-1)).toMatchObject({ day: "2027-01-14", step: "result", form_of: recordKey(ALTAIR, "2027-01-12") });
  await wait(20);
  expect((await b.device.files.get(`talk-said:${recordKey(ALTAIR, "2027-01-12")}`)).here).toBe(false);
  b.desk.close(); again.desk.close();
});

test("R68 only the lines under the heading are cards; without it there are none, and the page says so", async () => {
  expect(pointsFromForm("1. Lessons\n- Step 1\n6. 나눌 이야기\n- 속도\n-\n[메모]\n- 창가 자리", ["남은 말"])).toEqual(["남은 말", "속도"]);
  expect(pointsFromForm("1. Pace\n2. Homework", [])).toEqual([]);
  const { b, t } = await prepared("2027-01-23", "Pace\nHomework");
  expect(talkModel(t.job).cards.filter((c) => c.text === "Pace" || c.text === "Homework")).toEqual([]);
  expect(t.says()).toContain(WORDS["talk.no_heading"]![0]);
  b.desk.close();
});
