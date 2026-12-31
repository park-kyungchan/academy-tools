/**
 * Tests for `on_the_way` (R72 to R74, R84 of jobs.md; Q72 to Q74, Q84).
 * Covers the contract kind (through real `Jobs` of the service + `MemoryStore` of the invented class),
 * the model (`screen/jobs/model/on-the-way.ts`), the face (`screen/jobs/on-the-way.ts`),
 * offline photo + note keeping, and `screen/views/remind.ts` (R84).
 */
import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BYTES, bytesIn } from "../../../contract/bounds.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { BOOKS, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { NOTHING_READ } from "../../../contract/invented/play.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { draftOf } from "../../../contract/job/drawn.ts";
import { conform } from "../../../contract/job/conform.ts";
import onTheWayKind, { type Content } from "../../../contract/job/kinds/on-the-way.ts";
import { press as pressForm, type Press } from "../../../contract/messages/press.ts";
import { answerTo, fromPress } from "../../../contract/store/from-press.ts";
import { storeRef } from "../../../contract/keys.ts";
import { Jobs, nobodyAnswers } from "../../../service/jobs.ts";
import type { Store } from "../../../service/store.ts";
import { freshStore, inventedBoard } from "../../invented/make.ts";
import { exampleOf } from "../../faces.ts";
import { InventedClass } from "../../transport/invented.ts";
import { nextLesson, openDay, remindSlip } from "../../views/remind.ts";
import onTheWayFace from "../../jobs/on-the-way.ts";
import { model as otwModel, SILENCE_MS } from "../../jobs/model/on-the-way.ts";
import { layoutOf } from "../../layout.ts";
import { round } from "../../views/round.ts";
import { all, bench, text, until, wait, type Bench, type Tool } from "./open.ts";

const MIRA = PUPILS.mira.key;
const VEGA = PUPILS.vega.key;
const ALTAIR = PUPILS.altair.key;
const DENEB = PUPILS.deneb.key;
const DIGEST = "4".repeat(64);
const DIGEST_RE = /[0-9a-f]{32,}/i;

/** Wraps a seeded `MemoryStore` as the service `Store` interface so tests run through the real `Jobs` class. */
function storeOf(mem: ReturnType<typeof freshStore>): Store {
  return {
    get: async (type: string, key: string) => mem.get(type, key),
    fn: async (name: string, args: Record<string, unknown>) => mem.fn(name, args),
    naming: async () => [],
    lastSeq: async () => 1,
    batch: async () => ({ ok: false, code: "not_used" }),
  } as unknown as Store;
}

function sendToStore(mem: ReturnType<typeof freshStore>, p: Press, now = "2027-01-11T09:30:00Z") {
  const made = fromPress(p, {
    teacher: TEACHER,
    now,
    find: (t, k) => mem.get(t, k),
    ...NOTHING_READ,
    ask: (fn, args) => mem.fn(fn, args),
    ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
    draft: () => null,
  });
  return answerTo(p.tap, made.ok ? mem.batch(made.batch, now) : made, 1);
}

async function openOtw(o: Parameters<typeof bench>[0] = {}, subject = MIRA, input: object = { student: subject, day: TODAY }): Promise<Bench & { t: Tool }> {
  const b = await bench({ ...o, faces: [onTheWayFace], kinds: [onTheWayKind] });
  const t = await b.tool(subject, input);
  await until(() => t.job.ready, "on_the_way draft ready");
  return { ...b, t };
}

function seedOpenPaper(b: Bench, pupil = MIRA, paperKey = "c-otw-sheet-1"): void {
  const rows = [
    {
      part: "paper" as const,
      student: pupil,
      key: paperKey,
      revision: "r-paper-1",
      about: "d-otw-1",
      label: "Unit 1 Practice Sheet",
      state: "printed",
      kind: "wrong_items",
      day: "2027-01-09",
      n: 1,
      text: "print-otw-1",
      early: 0,
      copied: 0,
      was: "",
    },
  ];
  b.page.jobs.on.rows(rows, []);
}

const noSecrets = (s: string): void => {
  expect(s).not.toMatch(DIGEST_RE);
  expect(s).not.toContain("marked_sheet");
  expect(s).not.toContain("contents_page");
  expect(s).not.toContain("talk_needs_pupil");
  expect(s).not.toContain("sheet_needs_pupil");
  expect(s).not.toContain("contents_need_book");
  expect(s).not.toContain("file_missing");
  expect(s).not.toContain("field_note:");
  expect(s).not.toContain("photo:");
  expect(s).not.toContain("ZZ01|");
};

describe("contract kind and real service Jobs", () => {
  test("Q72 conform passes all four fixtures against seeded MemoryStore", async () => {
    expect(await conform(onTheWayKind, freshStore())).toEqual([]);
  });

  test("Q74 real service Jobs reads sql_unread, sql_students across both parts, and real at_unit (never falling back to first unit)", async () => {
    const mem = freshStore();
    const dir = join(tmpdir(), `otw-jobs-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const jobs = new Jobs({ store: storeOf(mem), ops: nobodyAnswers, now: () => Date.parse("2027-01-11T09:30:00Z"), dir });
    try {
      // Mira has ZZ01 with at_unit ZZ01|12 and unread field_note n-invented-1 (no unit -> inside cover).
      const miraView = await jobs.view("on_the_way", { input: { student: MIRA, day: TODAY }, edits: {}, size: "phone" }, TEACHER);
      expect(miraView).not.toBeNull();
      const content = miraView!.content as unknown as Content;
      expect(content.at_unit).toBe("ZZ01|12");
      expect(content.at_unit_title).toBe("Common divisors");
      // Cross-part pupils: Altair (part 2) is included alongside Mira (part 1).
      expect(content.students.map((s) => s.key)).toContain(ALTAIR);
      expect(content.students.map((s) => s.key)).toContain(MIRA);
      // Unread note n-invented-1 has no unit_key -> null title ("Inside the cover"), age 2 days (Jan 9 -> Jan 11).
      const n1 = content.unread.find((u) => u.key === "n-invented-1");
      expect(n1).toBeDefined();
      expect(n1!.unit_key).toBe("");
      expect(n1!.unit_title).toBeNull();
      expect(n1!.age_days).toBe(2);

      // Give a new pupil a book with NO at_unit: must stay "" / null, NEVER fall back to first unit ZZ01|10!
      mem.batch({
        request_id: "tap-no-unit-pupil",
        actions: [
          {
            action_type: "register_student",
            request_id: "1",
            parameters: { student: storeRef("student", "p-no-unit-1"), slug: "p-no-unit-1", name: "NoUnit Test", status: "active" },
          },
          {
            action_type: "give_book",
            request_id: "2",
            parameters: {
              this: storeRef("student_book", "p-no-unit-1|ZZ01"),
              student: storeRef("student", "p-no-unit-1"),
              edition: storeRef("book_edition", "ZZ01"),
              role: "main",
              from_on: "2027-01-01",
            },
          },
        ],
      }, "2027-01-11T09:00:00Z");
      const noUnitView = await jobs.view("on_the_way", { input: { student: "p-no-unit-1", day: TODAY }, edits: {}, size: "phone" }, TEACHER);
      const noUnitContent = noUnitView!.content as unknown as Content;
      expect(noUnitContent.at_unit).toBe("");
      expect(noUnitContent.at_unit_title).toBeNull();
      const madePress = noUnitView!.press as { do: string; unit?: string };
      expect(madePress.do).toBe("keep_note");
      expect(madePress.unit).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("Q73 real MemoryStore accepts the same photo twice with no error or question, and refuses missing pupil/book", () => {
    const mem = freshStore();
    const base = { at: "2027-01-11T09:30:00Z", device: "phone" as const, saw: {} };

    const p1 = pressForm.parse({ ...base, tap: "tap-photo-one", do: "keep_photo", kind: "marked_sheet", student: MIRA, digest: DIGEST });
    const a1 = sendToStore(mem, p1);
    expect(a1.is).toBe("kept");

    // Same bytes, same kind and pupil again: no error, no question.
    const p2 = pressForm.parse({ ...base, tap: "tap-photo-two", do: "keep_photo", kind: "marked_sheet", student: MIRA, digest: DIGEST });
    const a2 = sendToStore(mem, p2);
    expect(a2.is).toBe("kept");

    // Refusals: sheet_needs_pupil and contents_need_book.
    const noPupil = pressForm.parse({ ...base, tap: "tap-photo-nopupil", do: "keep_photo", kind: "marked_sheet", digest: "5".repeat(64) });
    expect(sendToStore(mem, noPupil)).toMatchObject({ is: "refused", code: "sheet_needs_pupil" });
    const noBook = pressForm.parse({ ...base, tap: "tap-photo-nobook", do: "keep_photo", kind: "contents_page", digest: "6".repeat(64) });
    expect(sendToStore(mem, noBook)).toMatchObject({ is: "refused", code: "contents_need_book" });

    // talk_needs_pupil.
    const badTalk = pressForm.parse({ ...base, tap: "tap-talk-nopupil", do: "keep_note", kind: "talk", way: "typed", text: "Spoke after class" });
    expect(sendToStore(mem, badTalk)).toMatchObject({ is: "refused", code: "talk_needs_pupil" });
  });

  test("Q74 text limit counts UTF-8 bytes (3 bytes per Korean letter), not letter count", () => {
    const fx = onTheWayKind.fixtures.ok;
    const korean4000 = "가".repeat(4000); // 12000 bytes === BYTES.field
    const korean4001 = "가".repeat(4001); // 12003 bytes > BYTES.field
    expect(bytesIn(korean4000)).toBe(12000);
    expect(bytesIn(korean4001)).toBe(12003);
    expect(BYTES.field).toBe(12000);

    const okDraft = draftOf(onTheWayKind, fx.input, fx.facts, { mode: "thought", text: korean4000 });
    expect(okDraft.stops).toEqual([]);
    const tooLongDraft = draftOf(onTheWayKind, fx.input, fx.facts, { mode: "thought", text: korean4001 });
    expect(tooLongDraft.stops).toEqual(["text_too_long"]);
  });

  test("Q74 draft refuses talk_needs_pupil, sheet_needs_pupil, contents_need_book, file_missing", () => {
    const fx = onTheWayKind.fixtures.ok;
    expect(draftOf(onTheWayKind, { day: TODAY }, fx.facts, { mode: "talk", student: "", text: "Hi" }).stops).toContain("talk_needs_pupil");
    expect(draftOf(onTheWayKind, { day: TODAY }, fx.facts, { mode: "photo", photo_kind: "marked_sheet", student: "", digest: DIGEST }).stops).toContain("sheet_needs_pupil");
    expect(draftOf(onTheWayKind, { day: TODAY }, fx.facts, { mode: "photo", photo_kind: "contents_page", edition: "", digest: DIGEST }).stops).toContain("contents_need_book");
    expect(draftOf(onTheWayKind, { student: MIRA, day: TODAY }, fx.facts, { mode: "photo", photo_kind: "other" }).stops).toContain("file_missing");
  });
});

/** He writes on the blank slip, as the keyboard does it. */
const write = (b: Bench & { t: Tool }, s: string): void => b.t.drawn().find((n) => n.props["data-field"] === "otw:text")!.props.input!(s);
/** The six seconds in which he can take it back are over. */
const letGo = (b: Bench): void => b.desk.flushMoments();
const keptAll = (b: Bench, n: number): Promise<void> => until(() => b.sent.length === n && [...b.desk.said.values()].filter((s) => s.how === "kept").length >= n, `${n} kept`);
/** The store says no to one kind of press. */
const refuse = (b: Bench, what: string): void => { const a = b.page.answer.bind(b.page); b.page.answer = (p) => { if (p.do !== what) return a(p); b.sent.push(p); return { is: "refused", tap: p.tap, code: "any_missing" }; }; };
/** A microphone that the test speaks into. */
function mouth(b0 = madeUpDevice()) {
  const said: { heard: (t: string, final: boolean) => void; stopped: number }[] = [];
  b0.voice = (_l, heard) => { const m = { heard, stopped: 0 }; said.push(m); return { here: true, stop: () => { m.stopped++; } }; };
  return { device: b0, said };
}

describe("R72 Talk, Thought, Photo on the phone", () => {
  test("Q72 the key that says what it is keeps it: a thought is one press in the tool, and is called kept only after readback", async () => {
    const b = await openOtw();
    expect(otwModel(b.t.job).pupil).toBe(MIRA);
    // Nothing written: both keys are off and say why to whoever hears the page.
    expect(b.t.off("keep:thought")).toBe(b.desk.word("text_empty"));
    write(b, "Needs a slower review on divisors");
    await until(() => b.t.job.ready);
    b.page.setLine({ slow: 40 });
    expect(b.t.press("keep:thought")).toBe("");
    // It lies in the book at once, with his words, and does not say that it is kept.
    const lies = otwModel(b.t.job).slips.at(-1)!;
    expect(lies).toMatchObject({ text: "Needs a slower review on divisors", state: "moment", own: true, unitText: "Common divisors" });
    expect(lies.says).toBe(b.desk.word("otw_in_a_moment"));
    expect(b.sent).toHaveLength(0);
    letGo(b);
    expect(otwModel(b.t.job).slips.at(-1)!.state).toBe("way");
    await keptAll(b, 1);
    expect(b.sent[0]).toMatchObject({ do: "keep_note", kind: "thought", way: "typed", text: "Needs a slower review on divisors", student: MIRA, unit: "ZZ01|12" });
    expect(b.t.job.work.presses).toBe(1);
    expect(b.t.stand().is).toBe("kept");
    // A new word on the slip under his thumb: the foot says at once that this one is not kept.
    write(b, "Second thought");
    expect(onTheWayFace.says!(b.t.job, b.t.stand().is)).toBe(b.desk.word("not_kept_yet"));
    noSecrets(b.t.says());
    b.desk.close();
  });

  test("Q72 the paper is empty after the press, so a second press keeps nothing twice", async () => {
    const b = await openOtw();
    write(b, "Only once");
    expect(b.t.press("keep:thought")).toBe("");
    expect(otwModel(b.t.job).text).toBe("");
    expect(b.t.press("keep:thought")).toBe(b.desk.word("text_empty"));
    letGo(b);
    await keptAll(b, 1);
    await wait(20);
    expect(b.sent).toHaveLength(1);
    b.desk.close();
  });

  test("Q72 taken back at the slip within six seconds: nothing is sent and his words lie on the paper again, before what he wrote since", async () => {
    const b = await openOtw();
    write(b, "Wrong pupil");
    expect(b.t.press("keep:talk")).toBe("");
    write(b, "Next");
    const back = otwModel(b.t.job).slips.at(-1)!.keys[0]!;
    expect(back.label).toBe(b.desk.word("otw_take_back"));
    expect(b.t.press(back.press)).toBe("");
    expect(otwModel(b.t.job).text).toBe("Wrong pupil\nNext");
    expect(otwModel(b.t.job).slips.map((s) => s.key)).toEqual(["n-invented-1"]);
    letGo(b);
    await wait(20);
    expect(b.sent).toHaveLength(0);
    b.desk.close();
  });

  test("Q72 a refused note says so on the slip and gives the words back with one press", async () => {
    const b = await openOtw();
    refuse(b, "keep_note");
    write(b, "Refused words");
    b.t.press("keep:thought");
    letGo(b);
    await until(() => otwModel(b.t.job).slips.at(-1)!.state === "no");
    const s = otwModel(b.t.job).slips.at(-1)!;
    expect(s.says).toContain(b.desk.word("not_saved"));
    expect(b.t.press(s.keys[0]!.press)).toBe("");
    expect(otwModel(b.t.job).text).toBe("Refused words");
    expect(otwModel(b.t.job).slips.some((x) => x.state === "no")).toBe(false);
    b.desk.close();
  });

  test("Q74 a slip that is too long says how many letters must go, and cannot be kept", async () => {
    const b = await openOtw();
    write(b, "가".repeat(4003));
    expect(onTheWayFace.says!(b.t.job, b.t.stand().is)).toBe(b.desk.word("otw_too_long_by", { n: 3 }));
    expect(b.t.off("keep:thought")).toBe(b.desk.word("otw_too_long"));
    write(b, "가".repeat(4000));
    expect(b.t.off("keep:thought")).toBeUndefined();
    b.desk.close();
  });

  test("Q72 switching pupil is one press, includes pupils from both lesson parts, and the drawer bears the name of the one it is about", async () => {
    const b = await openOtw();
    const m = otwModel(b.t.job);
    expect(m.names.some((p) => p.student === ALTAIR)).toBe(true);
    expect(m.names.some((p) => p.student === DENEB)).toBe(true);
    expect(b.t.press(`for:${ALTAIR}`)).toBe("");
    await until(() => b.t.job.ready);
    expect(otwModel(b.t.job).pupil).toBe(ALTAIR);
    const title = (): string => text(b.t.drawn().find((n) => n.tag === "h2"));
    expect(title()).toContain("Altair");
    expect(title()).not.toContain("Mira");
    // "No pupil" works for a thought; a talk needs one.
    expect(b.t.press("for:")).toBe("");
    await until(() => b.t.job.ready);
    write(b, "Who said it");
    expect(otwModel(b.t.job).pupil).toBe("");
    expect(title()).not.toContain("Altair");
    expect(b.t.off("keep:talk")).toBe(b.desk.word("talk_needs_pupil"));
    expect(b.t.off("keep:thought")).toBeUndefined();
    noSecrets(b.t.says());
    b.desk.close();
  });

  test("Q72 opened anew it is about the pupil whose tool he pressed, and words begun for another still lie with that one", async () => {
    const b = await openOtw();
    const again = async (): Promise<void> => { b.t.job.close(); await b.desk.openJob("on_the_way", MIRA, { student: MIRA, day: TODAY }); await until(() => b.t.job.ready); };
    b.t.press(`for:${VEGA}`);
    await until(() => b.t.job.ready);
    await again();
    expect(otwModel(b.t.job).pupil).toBe(MIRA);
    b.t.press(`for:${VEGA}`);
    write(b, "Half a word");
    await again();
    expect(otwModel(b.t.job)).toMatchObject({ pupil: MIRA, text: "" });
    expect(otwModel(b.t.job).names.filter((n) => n.begun).map((n) => n.student)).toEqual([VEGA]);
    b.t.press(`for:${VEGA}`);
    expect(otwModel(b.t.job).text).toBe("Half a word");
    // The tool opened from Vega's own page is another one, and the slip is the same.
    const own = (await b.desk.openJob("on_the_way", VEGA, { student: VEGA, day: TODAY }))!;
    expect(own).not.toBe(b.t.job);
    expect(otwModel(own)).toMatchObject({ pupil: VEGA, text: "Half a word" });
    b.desk.close();
  });

  test("Q72 words never change their pupil by a change of pupil: each has a slip of his own, and only the key that says so moves them", async () => {
    const b = await openOtw(), m = () => otwModel(b.t.job);
    write(b, "Begun for Mira");
    b.t.press(`for:${VEGA}`);
    expect(m()).toMatchObject({ pupil: VEGA, text: "" });
    write(b, "Of Vega");
    expect(m().bringKey).toBeNull();
    b.t.press(`for:${MIRA}`);
    expect(m().text).toBe("Begun for Mira");
    // Written on the wrong slip: one press says that it moves, and to whom.
    b.t.press(`for:${ALTAIR}`);
    expect(m()).toMatchObject({ pupil: ALTAIR, text: "" });
    expect(m().bringKey!.label).toContain("Mira");
    expect(b.t.press(m().bringKey!.press)).toBe("");
    expect(m().text).toBe("Begun for Mira");
    b.t.press(`for:${MIRA}`);
    expect(m().text).toBe("");
    b.t.press(`for:${VEGA}`);
    expect(m().text).toBe("Of Vega");
    // Words without a pupil get theirs by the name he presses, unless words of that one lie there.
    b.t.press("for:");
    write(b, "Nobody yet");
    b.t.press(`for:${VEGA}`);
    expect(m().text).toBe("Of Vega");
    b.t.press("for:");
    expect(m().text).toBe("Nobody yet");
    b.t.press(`for:${DENEB}`);
    expect(m()).toMatchObject({ pupil: DENEB, text: "Nobody yet" });
    expect(b.t.press("keep:talk")).toBe("");
    letGo(b);
    await keptAll(b, 1);
    expect(b.sent[0]).toMatchObject({ do: "keep_note", student: DENEB, text: "Nobody yet" });
    b.desk.close();
  });

  test("Q72 taken back from another pupil's page: the words go to the slip of their own pupil, and what lies on the other slip stays there", async () => {
    const b = await openOtw(), m = () => otwModel(b.t.job);
    write(b, "Family news of Mira");
    b.t.press("keep:talk");
    b.t.press(`for:${VEGA}`);
    write(b, "Of Vega");
    // It is still in sight there, without a press on "others", and says whose it is.
    expect(m().near).toHaveLength(1);
    expect(m().near[0]!.whose).toContain("Mira");
    expect(b.t.press(m().near[0]!.keys[0]!.press)).toBe("");
    expect(m()).toMatchObject({ pupil: MIRA, text: "Family news of Mira" });
    b.t.press(`for:${VEGA}`);
    expect(m().text).toBe("Of Vega");
    letGo(b);
    await wait(20);
    expect(b.sent).toHaveLength(0);
    b.desk.close();
  });

  test("Q72 voice shows maker disclosure BEFORE first use, never records, and keeps way=spoken", async () => {
    let voiceCalls = 0;
    const device = madeUpDevice({ says: "Asked for extra practice" });
    const realVoice = device.voice;
    device.voice = (lang, heard, failed) => { voiceCalls++; return realVoice(lang, heard, failed); };
    const b = await openOtw({ device });
    // Pressing Speak first shows the disclosure; device.voice is NOT called yet.
    expect(b.t.press("voice:start")).toBe("");
    expect(voiceCalls).toBe(0);
    expect(b.t.says()).toContain("browser may send the sound to its maker");
    // Korean disclosure check.
    b.desk.settings.language = "ko";
    expect(b.t.says()).toContain("브라우저가 음성을 제조사에 보낼 수 있습니다");
    b.desk.settings.language = "en";
    // After confirming disclosure, device.voice is called and sets spoken text.
    expect(b.t.press("voice:confirm")).toBe("");
    expect(voiceCalls).toBe(1);
    await until(() => b.t.job.ready);
    expect(otwModel(b.t.job).text).toBe("Asked for extra practice");
    expect(otwModel(b.t.job).way).toBe("spoken");
    expect(b.t.press("keep:talk")).toBe("");
    letGo(b);
    await keptAll(b, 1);
    expect(b.sent[0]).toMatchObject({ do: "keep_note", kind: "talk", way: "spoken", text: "Asked for extra practice", student: MIRA });
    // He has read it once: from now on one press speaks.
    expect(b.t.press("voice:start")).toBe("");
    expect(voiceCalls).toBe(2);
    b.desk.close();
  });

  test("Q72 the ear: sentences follow each other, typing ends it, and nothing listens after a keep, a closed drawer or a long silence", async () => {
    const { device, said } = mouth(), clock = { ms: Date.parse("2027-01-11T09:30:00Z") }, b = await openOtw({ device, clock });
    b.t.press("voice:start"); b.t.press("voice:confirm");
    said[0]!.heard("First sentence", true);
    said[0]!.heard("second", false);
    said[0]!.heard("second sentence", true);
    expect(otwModel(b.t.job).text).toBe("First sentence second sentence");
    expect(onTheWayFace.says!(b.t.job, b.t.stand().is)).toBe(b.desk.word("otw_voice_listening"));
    // He corrects by hand: the ear is closed and what is heard late writes over nothing.
    write(b, "First sentence, corrected");
    expect(said[0]!.stopped).toBe(1);
    said[0]!.heard("late", true);
    expect(otwModel(b.t.job).text).toBe("First sentence, corrected");
    b.t.press("voice:start");
    said[1]!.heard("and more", true);
    expect(b.t.press("keep:talk")).toBe("");
    expect(said[1]!.stopped).toBe(1);
    said[1]!.heard("and more after the keep", true);
    expect(otwModel(b.t.job).text).toBe("");
    // Silence: it stops by itself, and says so.
    b.t.press("voice:start");
    clock.ms += SILENCE_MS;
    await until(() => said[2]!.stopped === 1);
    expect(otwModel(b.t.job).voice.listening).toBe(false);
    expect(b.t.says()).toContain(b.desk.word("otw_voice_rested"));
    // The drawer is closed: so is the ear.
    b.t.press("voice:start");
    b.desk.sheet = null;
    await until(() => said[3]!.stopped === 1);
    b.desk.close();
  });

  test("Q72 device without microphone or camera says so at once and typing still goes on", async () => {
    const b = await openOtw({ device: madeUpDevice({ without: ["voice", "photo"] }) });
    // No microphone: disclosure -> confirm -> immediately told not available, typing still works.
    expect(b.t.press("voice:start")).toBe("");
    expect(b.t.press("voice:confirm")).toBe("");
    expect(b.t.says()).toContain("not available on this device");
    write(b, "Typed after mic missing");
    await until(() => b.t.job.ready);
    expect(b.t.press("keep:talk")).toBe("");
    letGo(b);
    await keptAll(b, 1);
    expect(b.sent[0]).toMatchObject({ do: "keep_note", kind: "talk", way: "typed", text: "Typed after mic missing" });

    // No camera: says so at once, and the paper still lies under his thumb.
    expect(b.t.press("photo:take")).toBe("");
    await until(() => otwModel(b.t.job).photoError !== "");
    expect(b.t.says()).toContain("Camera is not available on this device");
    write(b, "Still typing");
    expect(b.t.off("keep:thought")).toBeUndefined();
    b.desk.close();
  });

  test("Q72 a camera that he closes again is no fault, and nothing is said of it", async () => {
    const device = madeUpDevice();
    device.photo = () => Promise.resolve({ here: false, why: "given_up" });
    const b = await openOtw({ device });
    expect(b.t.press("photo:take")).toBe("");
    await wait(20);
    expect(otwModel(b.t.job)).toMatchObject({ photoError: "", photo: null });
    b.desk.close();
  });

  test("Q72 voice failing after start preserves existing typed text", async () => {
    const b = await openOtw({ device: madeUpDevice({ deaf: "not_allowed" }) });
    write(b, "Already typed");
    await until(() => b.t.job.ready);
    expect(b.t.press("voice:start")).toBe("");
    expect(b.t.press("voice:confirm")).toBe("");
    expect(otwModel(b.t.job).text).toBe("Already typed");
    expect(otwModel(b.t.job).voice.listening).toBe(false);
    expect(b.t.says()).toContain("Microphone permission was refused");
    b.desk.close();
  });

  test("Q72 offline notes are kept on device and counted, never called saved before readback", async () => {
    const b = await openOtw();
    b.page.setLine({ away: true });
    await wait(10);
    write(b, "Thought offline");
    expect(b.t.press("keep:thought")).toBe("");
    letGo(b);
    await until(() => b.desk.outbox.held === 1 && otwModel(b.t.job).slips.at(-1)!.says === b.desk.word("otw_on_device"));
    expect(otwModel(b.t.job).slips.at(-1)!.state).toBe("way");
    expect(b.t.says()).toContain("Not sent yet");
    expect(b.sent).toHaveLength(0);
    b.page.setLine({ away: false });
    b.desk.outbox.wake();
    await keptAll(b, 1);
    expect(b.t.stand().is).toBe("kept");
    b.desk.close();
  });

  test("Q72 with no line at the first opening he can write and keep at once", async () => {
    const b = await bench({ faces: [onTheWayFace], kinds: [onTheWayKind] });
    b.page.setLine({ away: true });
    await wait(10);
    const t = await b.tool(MIRA, { student: MIRA, day: TODAY });
    expect(t.job.shown).toBeFalsy();
    write({ ...b, t }, "In the tunnel");
    expect(t.press("keep:talk")).toBe("");
    letGo(b);
    await until(() => b.desk.outbox.held === 1);
    b.page.setLine({ away: false });
    b.desk.outbox.wake();
    await keptAll(b, 1);
    // The unit comes from the board, so it is not lost with the line.
    expect(b.sent[0]).toMatchObject({ do: "keep_note", kind: "talk", text: "In the tunnel", student: MIRA, unit: "ZZ01|12" });
    b.desk.close();
  });

  test("R72 the round key: on every page, for the pupil in hand, and for nobody where he touched none", async () => {
    const b = await openOtw({ size: "phone" }), look = { text_px: 18, parts_scale: 1, pupils: 3 };
    const key = (width: number, height: number) => all(round(b.desk, layoutOf({ width, height, fold: "flat" }, look))).find((n) => n.props["data-press"] === "round")!;
    b.desk.sheet = null; b.desk.at.pupil = VEGA;
    expect(String(key(360, 760).props["aria-label"])).toContain("Vega");
    // The proof of an unread slip sticks out of it only for the pupil who has one.
    expect(text(key(360, 760))).toBe("");
    b.desk.at.pupil = MIRA;
    expect(text(key(360, 760))).toContain("1");
    b.desk.at.pupil = ""; b.desk.present = "";
    const wide = key(1280, 800);
    expect(String(wide.props["aria-label"])).toBe(b.desk.word("on_the_way"));
    wide.props.press!();
    await until(() => b.desk.sheet?.is === "job");
    const job = (b.desk.sheet as unknown as { job: Tool["job"] }).job;
    expect(otwModel(job).pupil).toBe("");
    b.desk.close();
  });
});

describe("R73 Photo (marked sheet, contents page, other) and offline bytes", () => {
  const shoot = async (b: Bench & { t: Tool }): Promise<void> => { expect(b.t.press("photo:take")).toBe(""); await until(() => otwModel(b.t.job).photo?.asks === true && (b.t.job.ready || b.t.job.why !== ""), "the photo is asked about"); };
  const withPaper = async (b: Bench & { t: Tool }): Promise<void> => { seedOpenPaper(b, MIRA, "c-otw-sheet-1"); await wait(10); await b.t.job.ask(); await until(() => b.t.job.ready); };

  test("the sheet of one pupil that lies on the table offers no papers of another whom he has gone to", async () => {
    const b = await openOtw(), other = b.desk.pupils().find((p) => p.key !== MIRA)!.key;
    await withPaper(b); seedOpenPaper(b, other, "c-otw-sheet-2");
    await shoot(b);
    expect(b.t.press("photo:keep:marked_sheet")).toBe("");
    expect(otwModel(b.t.job).photo?.padOf).not.toBeNull();
    // As "write again" on a slip of the other one does it: the picture stays where it is.
    b.t.job.set({ student: other });
    await until(() => b.t.job.ready && (b.t.job.answer?.content as { student?: string } | undefined)?.student === other);
    expect(((b.t.job.answer!.content as { papers?: unknown[] }).papers ?? []).length).toBeGreaterThan(0);
    expect(otwModel(b.t.job).photo).toMatchObject({ padOf: null, which: [] });
    b.desk.close();
  });

  test("Q73 marked sheet photo with two wrong numbers takes 5 presses, keeps photo + marks, hides filename/digest, OCR is off", async () => {
    const b = await openOtw();
    await withPaper(b);
    // 1. The photo
    await shoot(b);
    // Before he has said what it is there is no number and no "all right": no stray press marks a sheet.
    expect(otwModel(b.t.job).photo).toMatchObject({ padOf: null, which: [] });
    expect(b.t.off("keep:sheet:print-otw-1")).toBe("not there");
    // 2. It is a marked sheet
    expect(b.t.press("photo:keep:marked_sheet")).toBe("");
    // Reading numbers from picture is off with "not here" word.
    expect(b.t.says()).toContain(b.desk.word("not_here"));
    expect(otwModel(b.t.job).ocrKey.off).toBe("not_here");
    // Filename and 64-hex digest NEVER stand on screen.
    noSecrets(b.t.says());
    // 3., 4. The wrong numbers, and 5. the key that keeps them
    expect(b.t.press("n:sheet:print-otw-1|2")).toBe("");
    expect(b.t.press("n:sheet:print-otw-1|5")).toBe("");
    expect(b.t.press("keep:sheet:print-otw-1")).toBe("");
    expect(b.sent).toHaveLength(0);
    letGo(b);
    await keptAll(b, 2);
    expect(b.sent.map((p) => p.do)).toEqual(["keep_photo", "mark_paper"]);
    expect(b.sent[0]).toMatchObject({ do: "keep_photo", kind: "marked_sheet", student: MIRA, digest: DIGEST });
    expect(b.sent[1]).toMatchObject({ do: "mark_paper", papers: ["c-otw-sheet-1"], wrong: [{ number: 2, blank: false }, { number: 5, blank: false }] });
    const p = otwModel(b.t.job).photo!;
    expect(p.state).toBe("kept");
    expect(p.marks).toMatchObject({ state: "kept", list: "Wrong 2, 5" });
    expect(b.t.job.work.presses).toBe(5);
    b.desk.close();
  });

  test("Q73 the picture and the numbers are two presses, and each says by itself what became of it: numbers refused", async () => {
    const b = await openOtw();
    await withPaper(b);
    refuse(b, "mark_paper");
    await shoot(b);
    b.t.press("photo:keep:marked_sheet");
    b.t.press("n:sheet:print-otw-1|2");
    b.t.press("keep:sheet:print-otw-1");
    letGo(b);
    await until(() => otwModel(b.t.job).photo?.marks?.state === "no");
    const p = otwModel(b.t.job).photo!;
    expect(p.state).toBe("kept");
    // The foot speaks of the numbers only, and the pricked number still stands on the pad for a second try.
    expect(onTheWayFace.says!(b.t.job, b.t.stand().is)).toBe(b.desk.word("otw_only_marks_refused"));
    expect(p.padOf!.marks(p.padOf!.runs[0]!).get(2)).toBe("wrong");
    // They are not lost by the way: the next photo waits for them, and putting it away says that they go.
    expect(b.t.off("photo:take")).toBe(b.desk.word("otw_numbers_first"));
    expect(p.awayKey.label).toBe(b.desk.word("otw_throw_numbers"));
    // A second try sends the numbers only: the picture is there.
    b.t.press("keep:sheet:print-otw-1");
    letGo(b);
    await until(() => b.sent.length === 3);
    expect(b.sent.map((x) => x.do)).toEqual(["keep_photo", "mark_paper", "mark_paper"]);
    b.desk.close();
  });

  test("Q73 the picture refused and the numbers kept: the picture alone is asked about again", async () => {
    const b = await openOtw();
    await withPaper(b);
    refuse(b, "keep_photo");
    await shoot(b);
    b.t.press("photo:keep:marked_sheet");
    b.t.press("n:sheet:print-otw-1|2");
    b.t.press("keep:sheet:print-otw-1");
    letGo(b);
    await until(() => otwModel(b.t.job).photo?.marks?.state === "kept" && otwModel(b.t.job).photo?.state === "no");
    const p = otwModel(b.t.job).photo!;
    expect(p.asks).toBe(true);
    expect(p.says).toContain(b.desk.word("not_saved"));
    expect(b.t.off("photo:keep:marked_sheet")).toBeUndefined();
    b.desk.close();
  });

  test("Q73 a photo kept before its numbers: the foot never calls the numbers kept", async () => {
    const b = await openOtw();
    await withPaper(b);
    await shoot(b);
    b.t.press("photo:keep:marked_sheet");
    b.t.press("n:sheet:print-otw-1|2");
    letGo(b);
    await keptAll(b, 1);
    expect(onTheWayFace.says!(b.t.job, b.t.stand().is)).toBe(b.desk.word("otw_numbers_not_kept"));
    b.t.press("keep:sheet:print-otw-1");
    letGo(b);
    await keptAll(b, 2);
    expect(b.sent[1]).toMatchObject({ do: "mark_paper", wrong: [{ number: 2, blank: false }] });
    expect(b.t.off("photo:take")).toBeUndefined();
    b.desk.close();
  });

  test("Q73 marks have the six seconds of every keep: a stray \"all right\" is taken back on its line, and what was pricked comes back", async () => {
    const b = await openOtw(), photo = () => otwModel(b.t.job).photo!;
    await withPaper(b);
    await shoot(b);
    b.t.press("photo:keep:marked_sheet");
    b.t.press("keep:sheet:print-otw-1");
    expect(photo().marks).toMatchObject({ state: "moment", list: b.desk.word("all_right") });
    expect(photo().padOf).toBeNull();
    expect(b.t.press(photo().marks!.back!.press)).toBe("");
    expect(photo().marks).toBeNull();
    // The same with a pricked number; the photo stays as it was said.
    b.t.press("n:sheet:print-otw-1|2");
    b.t.press("keep:sheet:print-otw-1");
    b.t.press(photo().marks!.back!.press);
    expect(photo().padOf!.marks(photo().padOf!.runs[0]!).get(2)).toBe("wrong");
    letGo(b);
    await keptAll(b, 1);
    await wait(20);
    expect(b.sent.map((p) => p.do)).toEqual(["keep_photo"]);
    b.t.press("keep:sheet:print-otw-1");
    letGo(b);
    await keptAll(b, 2);
    expect(photo().marks!.back).toBeNull();
    b.desk.close();
  });

  test("Q73 a photo of the wrong kind or for the wrong pupil is taken back within six seconds, also from the book and from another tool, and leaves no bytes behind", async () => {
    const b = await openOtw(), photo = () => otwModel(b.t.job).photo!;
    await shoot(b);
    b.t.press("photo:keep:other");
    await wait(20);
    expect(photo()).toMatchObject({ asks: false, state: "moment" });
    expect(b.t.press(photo().backKey!.press)).toBe("");
    expect(photo()).toMatchObject({ asks: true, state: "new", backKey: null });
    await wait(20);
    expect((await b.device.files.get(DIGEST)).here).toBe(false);
    // Put away at once: it lies in the book with its key, and comes back to the question with its pupil.
    b.t.press("photo:keep:marked_sheet");
    b.t.press("photo:away");
    b.t.press(`for:${VEGA}`);
    const lies = otwModel(b.t.job).near[0]!;
    expect(lies).toMatchObject({ what: "photo", state: "moment", student: MIRA });
    expect(b.t.press(lies.keys[0]!.press)).toBe("");
    expect(otwModel(b.t.job).pupil).toBe(MIRA);
    expect(photo().asks).toBe(true);
    // For the right one now, and taken back once more out of the tool of another page.
    b.t.press("photo:keep:marked_sheet");
    const other = (await b.desk.openJob("on_the_way", ALTAIR, { student: ALTAIR, day: TODAY }))!;
    otwModel(other).near[0]!.keys[0]!.run();
    expect(otwModel(other)).toMatchObject({ pupil: MIRA, photo: { asks: true } });
    letGo(b);
    await wait(20);
    expect(b.sent).toHaveLength(0);
    b.desk.close();
  });

  test("Q73 a sheet put away with its marks in their six seconds comes back with both, and a photo taken again keeps what he pricked", async () => {
    const b = await openOtw(), photo = () => otwModel(b.t.job).photo!;
    await withPaper(b);
    await shoot(b);
    b.t.press("photo:keep:marked_sheet");
    b.t.press("n:sheet:print-otw-1|5");
    b.t.press("keep:sheet:print-otw-1");
    b.t.press("photo:away");
    const lies = otwModel(b.t.job).slips.at(-1)!;
    expect(lies.says).toContain("Wrong 5");
    b.t.press(lies.keys[0]!.press);
    expect(photo()).toMatchObject({ asks: true, padOf: null, marks: null });
    await shoot(b);
    b.t.press("photo:keep:marked_sheet");
    expect(photo().padOf!.marks(photo().padOf!.runs[0]!).get(5)).toBe("wrong");
    letGo(b);
    await keptAll(b, 1);
    expect(b.sent.map((p) => p.do)).toEqual(["keep_photo"]);
    b.desk.close();
  });

  test("Q73 a kept photo in the book opens at full width with one press and closes with one", async () => {
    const b = await openOtw();
    await shoot(b);
    b.t.press("photo:keep:marked_sheet");
    letGo(b);
    await keptAll(b, 1);
    b.t.press("photo:away");
    await until(() => b.t.job.ready && otwModel(b.t.job).slips.some((x) => x.what === "photo" && x.state === "lies"));
    const lies = otwModel(b.t.job).slips.find((x) => x.what === "photo")!;
    expect(b.t.press(lies.openKey!.press)).toBe("");
    expect(otwModel(b.t.job).open).toMatchObject({ src: lies.photoSrc });
    expect(b.t.drawn().filter((n) => n.tag === "img").map((n) => n.props["src"])).toEqual([lies.photoSrc]);
    noSecrets(b.t.says());
    expect(b.t.press("photo:shut")).toBe("");
    expect(otwModel(b.t.job).open).toBeNull();
    b.desk.close();
  });

  test("Q73 two papers wait: he is asked which one it is, and no number stands before that", async () => {
    const b = await openOtw();
    seedOpenPaper(b, MIRA, "c-otw-sheet-1");
    b.page.jobs.on.rows([{ part: "paper", student: MIRA, key: "c-otw-sheet-2", revision: "r-paper-2", about: "d-otw-2", label: "Second Sheet", state: "printed", kind: "wrong_items", day: "2027-01-08", n: 1, text: "print-otw-2", early: 0, copied: 0, was: "" }], []);
    await wait(10); await b.t.job.ask(); await until(() => b.t.job.ready);
    await shoot(b);
    expect(otwModel(b.t.job).photo!.which).toHaveLength(0);
    b.t.press("photo:keep:marked_sheet");
    const p = otwModel(b.t.job).photo!;
    expect(p.which).toHaveLength(2);
    expect(p.padOf).toBeNull();
    expect(b.t.press(p.which.find((k) => k.label === "Second Sheet")!.press)).toBe("");
    expect(otwModel(b.t.job).photo!.padOf!.runs.map((r) => r.parts.map((x) => x.key))).toEqual([["c-otw-sheet-2"]]);
    b.desk.close();
  });

  test("Q73 offline photo is NOT called kept until device keeps both bytes and press, and uploads bytes first", async () => {
    const device = madeUpDevice();
    const realKeepFile = device.files.keep;
    let releaseFile = () => {};
    device.files.keep = (d, f) => new Promise((resolve) => {
      releaseFile = () => void realKeepFile(d, f).then(resolve);
    });
    const order: string[] = [];
    const b = await openOtw({ device });
    const realPutPhoto = b.page.putPhoto.bind(b.page);
    b.page.putPhoto = async (d, f) => { order.push("putPhoto"); return realPutPhoto(d, f); };
    const realAnswer = b.page.answer.bind(b.page);
    b.page.answer = (p) => { order.push(p.do); return realAnswer(p); };

    b.page.setLine({ away: true });
    await shoot(b);
    expect(b.t.press("photo:keep:other")).toBe("");
    letGo(b);
    await wait(20);
    // While bytes are NOT yet kept on the device, MUST NOT be called kept on device!
    expect(otwModel(b.t.job).photo).toMatchObject({ state: "way", says: b.desk.word("otw_only_open") });

    // Once device finishes keeping file + tap, it says kept on device (not sent yet).
    releaseFile();
    await until(() => otwModel(b.t.job).photo!.says === b.desk.word("otw_on_device"));
    expect(b.t.says()).toContain("Not sent yet");
    expect(otwModel(b.t.job).photo!.state).toBe("way");

    // Back online: bytes upload before keep_photo!
    b.page.setLine({ away: false });
    b.desk.outbox.wake();
    await until(() => otwModel(b.t.job).photo!.state === "kept");
    expect(order).toEqual(["putPhoto", "keep_photo"]);
    b.desk.close();
  });

  test("Q73 contents page requires a book, the key names it, and same photo twice is no error", async () => {
    const b = await openOtw();
    await shoot(b);
    // A photo without a pupil has no book: off with the word for it, and so is a marked sheet.
    b.t.press("for:");
    await until(() => b.t.job.ready);
    expect(b.t.off("photo:keep:contents_page")).toBe(b.desk.word("contents_need_book"));
    expect(b.t.off("photo:keep:marked_sheet")).toBe(b.desk.word("sheet_needs_pupil"));
    b.t.press(`for:${MIRA}`);
    await until(() => b.t.job.ready);
    const press = `photo:keep:contents_page:${BOOKS[0].code}`;
    expect(otwModel(b.t.job).photo!.kinds.find((k) => k.press === press)!.small).toBe("Orrery 1-1");
    expect(b.t.press(press)).toBe("");
    letGo(b);
    await until(() => b.sent.length === 1 && otwModel(b.t.job).photo!.state === "kept");
    expect(b.sent[0]).toMatchObject({ do: "keep_photo", kind: "contents_page", edition: BOOKS[0].code, digest: DIGEST });
    // Same photo again: no error, no question.
    await shoot(b);
    expect(b.t.press(press)).toBe("");
    letGo(b);
    await until(() => b.sent.length === 2 && otwModel(b.t.job).photo!.state === "kept");
    b.desk.close();
  });

  test("Q73 keep_photo without uploaded bytes is refused with file_missing", async () => {
    const b = await openOtw();
    const a = b.page.answer(pressForm.parse({
      do: "keep_photo",
      tap: "tap-no-bytes-1",
      at: "2027-01-11T09:30:00Z",
      device: "phone",
      saw: {},
      kind: "other",
      digest: "7".repeat(64),
    }));
    expect(a).toMatchObject({ is: "refused", code: "file_missing" });
    b.desk.close();
  });
});

describe("R74 unread slips in the book, unit, age, one-press mark read", () => {
  test("Q74 nothing waits on the bench, unread note shows that it has no unit + its age, one press marks read", async () => {
    const b = await openOtw();
    // Nothing waits for on_the_way (R74).
    const mira = b.desk.pupils().find((p) => p.key === MIRA)!;
    expect(mira.rest.some((r) => onTheWayFace.waits(r, TODAY))).toBe(false);

    const m = otwModel(b.t.job);
    const n1 = m.slips.find((u) => u.key === "n-invented-1")!;
    expect(n1).toBeDefined();
    expect(n1.unitText).toBe("No unit");
    expect(n1.age).toBe(2);
    expect(n1.ageText).toBe("2 days ago");
    noSecrets(b.t.says());

    // One press marks it read; for six seconds it can be taken back.
    expect(b.t.press("read:field_note:n-invented-1")).toBe("");
    expect(otwModel(b.t.job).slips.find((u) => u.key === "n-invented-1")!.state).toBe("leaves");
    expect(b.t.press("unread:field_note:n-invented-1")).toBe("");
    expect(otwModel(b.t.job).slips.find((u) => u.key === "n-invented-1")!.state).toBe("lies");
    expect(b.sent).toHaveLength(0);
    expect(b.t.press("read:field_note:n-invented-1")).toBe("");
    letGo(b);
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "mark_read", what: "field_note", key: "n-invented-1" });
    await until(() => !otwModel(b.t.job).slips.some((u) => u.key === "n-invented-1"));
    b.desk.close();
  });

  test("Q74 never uses p.today (which falls back to first unit) when student book has no at_unit", async () => {
    const b = await openOtw({}, VEGA, { student: VEGA, day: TODAY });
    // Even if p.today on the screen falls back to first unit, the model uses only the draft's at_unit.
    const vega = b.desk.pupils().find((p) => p.key === VEGA)!;
    expect(vega.today).not.toBe("");
    // Simulate a book row with empty at_unit on the invented transport.
    b.page.jobs.on.rows([
      { part: "book", student: VEGA, key: `${VEGA}|ZZ01`, revision: "r-book-empty", about: "ZZ01", label: "Orrery 1-1", state: "in_use", kind: "main", day: "2026-09-07", n: 0, text: "", early: 0, copied: 0, was: "" },
    ], []);
    await b.t.job.ask();
    await until(() => b.t.job.ready);
    expect(otwModel(b.t.job).atUnit).toBe("");
    expect(otwModel(b.t.job).hereText).toBe(b.desk.word("otw_goes_in_front"));
    write(b, "No unit known");
    await until(() => b.t.job.ready);
    expect(b.t.press("keep:thought")).toBe("");
    letGo(b);
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "keep_note", text: "No unit known" });
    expect((b.sent[0] as { unit?: string }).unit).toBeUndefined();
    b.desk.close();
  });

  test("Q74 Korean words have no English enum names or raw codes", async () => {
    const b = await openOtw();
    b.desk.settings.language = "ko";
    const s = b.t.says();
    expect(s).toContain("대화");
    expect(s).toContain("생각");
    expect(s).toContain("사진");
    expect(s).toContain("단원 없음");
    noSecrets(s);
    b.desk.close();
  });
});

describe("R84 remind.ts (For next time) non-lesson day and text/limit agreement", () => {
  test("Q84 remind.ts allows stepping onto a non-lesson day that is not closed, skipping closed days", async () => {
    const b = await bench({ page: new InventedClass(inventedBoard(), exampleOf) });
    b.page.jobs.beside.days = [{ key: "2027-01-13|all", revision: "1", day: "2027-01-13", kind: "closed", label: "Closed", student: "" }];
    b.page.jobs.tellBeside();
    await until(() => (b.desk.board?.days.length ?? 0) === 1);
    const p = b.desk.pupils().find((x) => x.key === VEGA)!;
    // Closed day is 2027-01-13 (Wed); 2027-01-14 (Thu) is NOT a lesson day for Vega (mon/wed), and NOT closed.
    b.desk.slip(p, { open: true, due: "2027-01-14" });
    const nodes = all(remindSlip(b.desk, p));
    const earlier = nodes.find((n) => n.props["data-press"] === `remind:earlier:${VEGA}`)!;
    expect(openDay(b.desk, p, "2027-01-13", -1)).toBe("2027-01-12");
    expect(openDay(b.desk, p, "2027-01-13", 1)).toBe("2027-01-14");
    earlier.props.press!();
    // Stepping earlier from Thu 14 skips closed Wed 13 and lands on Tue 12 (also a non-lesson day).
    expect(b.desk.slipOf(p).due).toBe("2027-01-12");
    expect(nextLesson(b.desk, p)).toBe("2027-01-18");
    b.desk.close();
  });

  test("Q84 remind.ts counts UTF-8 bytes against BYTES.reminder=600 (201 Korean letters blocked, 301 ASCII letters allowed)", async () => {
    const b = await bench({ page: new InventedClass(inventedBoard(), exampleOf) });
    const p = b.desk.pupils().find((x) => x.key === VEGA)!;
    b.desk.slip(p, { open: true, due: nextLesson(b.desk, p) });
    const ta = all(remindSlip(b.desk, p)).find((n) => n.props["data-field"] === "remind")!;
    // remind.ts no longer caps at maxlength=300 letters; it enforces BYTES.reminder = 600 UTF-8 bytes.
    expect(ta.props["maxlength"]).toBeUndefined();
    expect(BYTES.reminder).toBe(600);
    // 201 Korean letters = 603 UTF-8 bytes -> disabled in remindSlip and rejected by contract.
    const ko201 = "가".repeat(201);
    expect(bytesIn(ko201)).toBe(603);
    b.desk.slip(p, { text: ko201 });
    expect(all(remindSlip(b.desk, p)).find((n) => n.props["data-press"] === `remind:follow_up:${VEGA}`)!.props["aria-disabled"]).toBe("true");
    expect(pressForm.safeParse({ do: "remind", tap: "tap-rem-ko-over", at: "2027-01-11T09:30:00Z", device: "phone", saw: {}, student: VEGA, text: ko201, kind: "follow_up", due: "2027-01-18" }).success).toBe(false);
    // 301 ASCII letters = 301 UTF-8 bytes -> enabled in remindSlip and accepted by contract.
    const en301 = "a".repeat(301);
    expect(bytesIn(en301)).toBe(301);
    b.desk.slip(p, { text: en301 });
    expect(all(remindSlip(b.desk, p)).find((n) => n.props["data-press"] === `remind:follow_up:${VEGA}`)!.props["aria-disabled"]).toBeUndefined();
    expect(pressForm.safeParse({ do: "remind", tap: "tap-rem-en-ok", at: "2027-01-11T09:30:00Z", device: "phone", saw: {}, student: VEGA, text: en301, kind: "follow_up", due: "2027-01-18" }).success).toBe(true);
    b.desk.close();
  });
});
