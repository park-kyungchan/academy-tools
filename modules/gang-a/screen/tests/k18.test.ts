/**
 * K18: no press is lost, none lands on another pupil — one proof test for each of the 9 claims.
 */
import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { bytesIn, BYTES } from "../../contract/bounds.ts";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import type { Here } from "../../contract/device/port.ts";
import { HOMEWORK, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { job as makeJob, type Fixture } from "../../contract/job/kind.ts";
import { objectOf, show } from "../../contract/job/parts.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { effectKey } from "../../contract/keys.ts";
import type { EffectLine, JobAnswer, PressAnswer } from "../../contract/messages/api.ts";
import { press as pressForm, type Press } from "../../contract/messages/press.ts";
import { CORRECTIONS, type JobKindId } from "../../contract/vocabulary.ts";
import { Desk } from "../desk.ts";
import type { Face } from "../frame.ts";
import { shelf } from "../frame.ts";
import { inventedBoard } from "../invented/make.ts";
import { starMap } from "../invented/star-map/kind.ts";
import starFace from "../invented/star-map/face.ts";
import { layoutOf } from "../layout.ts";
import { MOMENT_MS, Outbox } from "../outbox.ts";
import { standOf } from "../stand.ts";
import { InventedClass, NOTHING_BESIDE } from "../transport/invented.ts";
import { absent } from "../views/absent.ts";
import { foot } from "../views/foot.ts";
import { pupilPage } from "../views/pupil.ts";
import { nextLesson, remindSlip } from "../views/remind.ts";
import { all, bench, text, until, wait } from "./jobs/open.ts";

afterAll(sweep);

const VEGA = PUPILS.vega.key;
const MIRA = PUPILS.mira.key;
const RIGEL3 = "attempt_item:lms:910000000003|3";
const MIRA5 = "attempt_item:lms:910000000005|5";
const HW_KEY = HOMEWORK.vega;
const HW_OBJ = `homework:${HW_KEY}`;

let tapSeq = 0;
const makeNote = (): Press => pressForm.parse({
  tap: `tap-k18-${++tapSeq}`, at: "2027-01-11T09:00:00Z", device: "pc", saw: {},
  do: "keep_note", student: MIRA, kind: "thought", way: "typed", text: "invented",
});
const makePhoto = (): Press => pressForm.parse({
  tap: `tap-k18-photo-${++tapSeq}`, at: "2027-01-11T09:00:00Z", device: "phone", saw: {},
  do: "keep_photo", student: MIRA, kind: "marked_sheet", digest: "7".repeat(64),
});
const makeSave = (): Press => pressForm.parse({
  tap: `tap-k18-save-${++tapSeq}`, at: "2027-01-11T09:00:00Z", device: "pc", saw: {},
  do: "request_effect", kind: "print", subject: MIRA, digest: "0".repeat(64), base: "", content: {},
  papers: [], pages_shown: 1, sheets_total: 1, thing: "p-1", day: TODAY, recipient: "desk",
});

const untilAsync = async (f: () => Promise<boolean>, what = "", ms = 2000): Promise<void> => {
  for (const end = Date.now() + ms; Date.now() < end;) { if (await f()) return; await wait(); }
  throw new Error(`never so: ${what}`);
};

/** Controllable device whose keep/drop/files.keep resolve only when the test says so. */
function gatedDevice() {
  const inner = madeUpDevice();
  const pendingKeeps: { p: Press; holdUntil?: number | undefined; resolve: (r?: Here) => void }[] = [];
  const pendingDrops: { tap: string; resolve: (r?: Here) => void }[] = [];
  const pendingFileKeeps: { digest: string; file: Blob; resolve: (r?: Here) => void }[] = [];
  const log: string[] = [];
  let holdKeep = false;
  let holdDrop = false;
  let holdFileKeep = false;

  const device = {
    ...inner,
    files: {
      ...inner.files,
      keep: (digest: string, file: Blob): Promise<Here> => {
        log.push(`files.keep:${digest.slice(0, 6)}`);
        if (!holdFileKeep) return inner.files.keep(digest, file);
        return new Promise<Here>((res) => {
          pendingFileKeeps.push({
            digest, file,
            resolve: (override) => {
              if (override) { res(override); return; }
              void inner.files.keep(digest, file).then(res);
            },
          });
        });
      },
    },
    taps: {
      all: () => inner.taps.all(),
      keep: (p: Press, holdUntil?: number): Promise<Here> => {
        log.push(`taps.keep:${p.tap}`);
        if (!holdKeep) return (inner.taps.keep as (p: Press, u?: number) => Promise<Here>)(p, holdUntil);
        return new Promise<Here>((res) => {
          pendingKeeps.push({
            p, holdUntil,
            resolve: (override) => {
              if (override) { res(override); return; }
              void (inner.taps.keep as (p: Press, u?: number) => Promise<Here>)(p, holdUntil).then(res);
            },
          });
        });
      },
      drop: (tap: string): Promise<Here> => {
        log.push(`taps.drop:${tap}`);
        if (!holdDrop) return inner.taps.drop(tap);
        return new Promise<Here>((res) => {
          pendingDrops.push({
            tap,
            resolve: (override) => {
              if (override) { res(override); return; }
              void inner.taps.drop(tap).then(res);
            },
          });
        });
      },
    },
  };
  return {
    device, log, pendingKeeps, pendingDrops, pendingFileKeeps,
    setHoldKeep(v: boolean) { holdKeep = v; },
    setHoldDrop(v: boolean) { holdDrop = v; },
    setHoldFileKeep(v: boolean) { holdFileKeep = v; },
  };
}

/** Minimal invented job for homework_check / record_outcome / edit-field tests. */
const k18Input = z.object({ student: z.string(), homework: z.string(), day: z.string() });
const k18Facts = z.object({ homework: objectOf({ state: z.string() }) });
const k18Edits = z.object({ note: z.string().optional(), correction: z.enum(CORRECTIONS).optional() });
const k18Fx: Fixture<z.infer<typeof k18Input>, z.infer<typeof k18Facts>, z.infer<typeof k18Edits>> = {
  input: { student: VEGA, homework: HW_KEY, day: TODAY },
  facts: { homework: { key: HW_KEY, revision: "r1", props: { state: "given" } } },
  edits: {}, stops: [], ends: "kept",
};
const k18Job = makeJob({
  id: "k18_tool" as JobKindId, input: k18Input, facts: k18Facts, edits: k18Edits,
  reads: (i) => [{ name: "homework", from: "object", type: "homework", key: i.homework }],
  derive: (i) => ({ subject: i.student, student: i.student, thing: i.homework, day: i.day, recipient: "", base: "", decisions: [], sittings: [], content: {}, stops: [] }),
  effects: [],
  view: (_d, size) => show(size, "homework_check", [{ is: "text", word: "homework", text: "k18" }], []),
  press: (i) => ({ do: "check_homework", homework: i.homework, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, sees: [`homework:${i.homework}`] }),
  fixtures: { ok: k18Fx, refused: { ...k18Fx, ends: "stopped" }, drift: { ...k18Fx, ends: "question" }, unverified: { ...k18Fx, ends: "not_kept" } },
});
const k18Face: Face = {
  kind: "k18_tool",
  waits: () => false,
  input: (p, _r, day) => (p ? { student: p.key, homework: HW_KEY, day } : null),
};

// ===========================================================================================================
// Claim 1: Lost by the page's own reload
// ===========================================================================================================
test("K18.1 mayReload stays false while keeping, sending, keeping photos, in a 6s moment, or picking/typing a reason", async () => {
  const g = gatedDevice();
  const b = await bench({ faces: [k18Face], kinds: [k18Job], device: g.device });
  b.page.job = async () => {
    const a: JobAnswer = {
      job: "k18_tool",
      view: { title: "homework_check", pages: [{ blocks: [{ is: "text", word: "homework", text: "hw" }] }], presses: [] },
      digest: "0".repeat(64), base: "", content: {}, recipient: "", saw: { [HW_OBJ]: "r1" },
    };
    return { view: a.view, example: false, answer: a };
  };

  // Signal a new version is waiting.
  b.desk.hear({ is: "reload", seq: 1, version: "2" });
  expect(b.desk.mayReload).toBe(true);

  // (a) Keeping: press a verdict while taps.keep has NOT finished yet.
  g.setHoldKeep(true);
  b.page.setLine({ away: true });
  b.desk.outbox.lost();
  b.desk.take(RIGEL3);
  expect(b.desk.mayReload).toBe(false);
  b.desk.press(b.desk.keys().find((k) => k.word === "done")!);
  // Hand is now empty, but taps.keep is STILL pending — reloading here would lose the press!
  expect(b.desk.hand).toBe("");
  expect(b.desk.mayReload).toBe(false);
  await until(() => g.pendingKeeps.length > 0);
  expect(b.desk.mayReload).toBe(false);
  // Resolve keep -> now safely on disk (offline, nothing else under way).
  g.pendingKeeps.splice(0).forEach((k) => k.resolve());
  await until(() => b.desk.outbox.held === 1 && !b.desk.outbox.busy);
  // Also wait until any non-required reason slip isn't open (done on RIGEL3 has no proposal).
  expect(b.desk.mayReload).toBe(true);

  // Clean up offline tap so we can test sending.
  b.page.setLine({ away: false });
  b.desk.outbox.wake();
  await until(() => b.desk.outbox.count === 0);
  g.setHoldKeep(false);

  // (b) Sending: non-offline press in flight (outbox.now) MUST block reload.
  let finishSend!: () => void;
  const origPress = b.page.press.bind(b.page);
  b.page.press = async (p) => {
    if (p.do === "request_effect") {
      await new Promise<void>((r) => { finishSend = r; });
      return { is: "kept", tap: p.tap, again: false, seq: 9, revisions: {} };
    }
    return origPress(p);
  };
  b.desk.give(makeSave());
  await until(() => b.desk.outbox.now.length === 1);
  expect(b.desk.mayReload).toBe(false);
  finishSend();
  await until(() => b.desk.outbox.now.length === 0);
  expect(b.desk.mayReload).toBe(true);

  // (c) Photos: files.keep pending OR failed MUST block reload.
  g.setHoldFileKeep(true);
  b.page.setLine({ away: true });
  b.desk.outbox.lost();
  const ph = makePhoto();
  b.desk.give(ph, undefined, new Blob(["img"]));
  expect(b.desk.mayReload).toBe(false);
  await until(() => g.pendingFileKeeps.length === 1);
  // File keep fails -> photo is NOT kept on device, must not reload!
  g.pendingFileKeeps.splice(0).forEach((k) => k.resolve({ here: false, why: "failed" }));
  await wait(20);
  expect(b.desk.mayReload).toBe(false);
  // Send it when line is back so outbox empties.
  g.setHoldFileKeep(false);
  b.page.setLine({ away: false });
  b.desk.outbox.wake();
  await until(() => b.desk.outbox.count === 0);

  // (d) 6-second moment: even after drawer closes and tap is on disk, must not reload during the moment.
  const t = await b.tool(VEGA, { student: VEGA, homework: HW_KEY, day: TODAY });
  const mTap = t.job.give(
    { do: "check_homework", homework: HW_KEY, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [HW_OBJ]: "r1" } },
    undefined, undefined, undefined, undefined, { moment: true },
  );
  expect(b.desk.outbox.inMoment(mTap)).toBe(true);
  b.desk.show(null); // close drawer
  await wait(20); // taps.keep finished
  expect(b.desk.mayReload).toBe(false);
  b.desk.flushMoments();
  await until(() => b.desk.outbox.count === 0 && !b.desk.outbox.busy);

  // (e) Reason being chosen / absence reason picker open -> must not reload.
  b.desk.askWhy(VEGA);
  expect(b.desk.mayReload).toBe(false);
  b.desk.askWhy("");
  expect(b.desk.mayReload).toBe(true);

  // 5s reason slip open (e.g. choosing against a proposal or correction slip) -> must not reload.
  b.desk.give(makeNote(), { is: "reason", was: "done", now: "waived" });
  expect(b.desk.why).not.toBeNull();
  expect(b.desk.mayReload).toBe(false);
  b.desk.because("too_easy");
  await until(() => b.desk.outbox.count === 0);
  expect(b.desk.mayReload).toBe(true);

  b.desk.close();
});

// ===========================================================================================================
// Claim 2: A second tab sends a press that he can still take back in the first
// ===========================================================================================================
test("K18.2 moment deadline is kept with the press; second tab does not send early and honours cancel from first tab", async () => {
  const sharedDevice = madeUpDevice();
  const clock = { ms: Date.parse("2027-01-11T09:30:00Z") };
  const sent: Press[] = [];
  const makePage = () => {
    const p = new InventedClass(inventedBoard(), () => { throw new Error("no job"); }, undefined, [k18Job]);
    p.press = async (pr) => { sent.push(pr); return { is: "kept", tap: pr.tap, again: false, seq: 1, revisions: { [HW_OBJ]: "r2" } }; };
    p.outbox = async (l) => { sent.push(...l); return l.map((pr) => ({ is: "kept" as const, tap: pr.tap, again: false, seq: 1, revisions: { [HW_OBJ]: "r2" } })); };
    p.job = async () => {
      const a: JobAnswer = {
        job: "k18_tool",
        view: { title: "homework_check", pages: [{ blocks: [{ is: "text", word: "homework", text: "hw" }] }], presses: [] },
        digest: "0".repeat(64), base: "", content: {}, recipient: "", saw: { [HW_OBJ]: "r1" },
      };
      return { view: a.view, example: false, answer: a };
    };
    return p;
  };

  // Tab 1 makes a judgement with 6-second take-back moment.
  const b1 = await bench({ faces: [k18Face], kinds: [k18Job], page: makePage(), device: sharedDevice, clock });
  const t1 = await b1.tool(VEGA, { student: VEGA, homework: HW_KEY, day: TODAY });
  const tap = t1.job.give(
    { do: "check_homework", homework: HW_KEY, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [HW_OBJ]: "r1" } },
    undefined, undefined, undefined, undefined, { moment: true },
  );
  await untilAsync(async () => {
    const a = await sharedDevice.taps.all();
    return a.here && a.taps.some((x) => x.tap === tap);
  });

  // 2 seconds pass (4 seconds still left in the moment). Tab 2 opens on the same device.
  clock.ms += 2000;
  const b2 = await bench({ faces: [k18Face], kinds: [k18Job], page: makePage(), device: sharedDevice, clock });
  await wait(40);
  // Tab 2 MUST NOT have sent the press before the 6s moment expires!
  expect(sent).toHaveLength(0);
  expect(b2.desk.outbox.inMoment(tap)).toBe(true);
  // Tab 2's opened tool restores the hold as a moment too.
  const t2 = await b2.tool(VEGA, { student: VEGA, homework: HW_KEY, day: TODAY });
  expect(t2.job.held(HW_OBJ)).toBe("marked_moment");

  // Teacher takes it back in Tab 1.
  expect(t1.job.takeBack()).toBe(true);
  await untilAsync(async () => {
    const a = await sharedDevice.taps.all();
    return a.here && a.taps.length === 0;
  });

  // Even if Tab 2's moment timer fires now, Tab 2 MUST NOT send the cancelled press!
  clock.ms += MOMENT_MS;
  b2.desk.outbox.releaseMoment(tap);
  await wait(50);
  expect(sent).toHaveLength(0);

  b1.desk.close();
  b2.desk.close();
});

// ===========================================================================================================
// Claim 3: Two steps on the disk where one is needed; cancel overtaken by in-flight keep
// ===========================================================================================================
test("K18.3 release updates in one transaction without drop; cancel is not overtaken by an in-flight keep", async () => {
  // Part A: release updates in one transaction (never drop then keep).
  const g1 = gatedDevice();
  const box1 = new Outbox(
    g1.device,
    { press: async () => { throw new Error("offline"); }, outbox: async () => { throw new Error("offline"); }, here: async () => { throw new Error("offline"); } },
    { answer: () => {}, change: () => {} },
  );
  box1.line = false;
  const p1 = makeNote();
  box1.add(p1, true); // held for 5s reason slip, kept on disk
  await until(() => g1.log.includes(`taps.keep:${p1.tap}`));
  g1.log.length = 0;

  box1.release(p1.tap, (x) => ({ ...x, text: "updated" } as Press));
  await until(() => g1.log.includes(`taps.keep:${p1.tap}`));
  // Must NOT drop before keep (a kill between drop and keep would lose the press).
  expect(g1.log).not.toContain(`taps.drop:${p1.tap}`);
  const stored1 = await g1.device.taps.all();
  expect(stored1.here && stored1.taps).toHaveLength(1);
  expect(stored1.here && (stored1.taps[0] as Extract<Press, { do: "keep_note" }>).text).toBe("updated");
  box1.close();

  // Part B: cancel while add's keep is still in flight -> keep finishes later, disk must STILL not hold the cancelled tap!
  const g2 = gatedDevice();
  g2.setHoldKeep(true);
  const box2 = new Outbox(
    g2.device,
    { press: async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: {} }), outbox: async () => [], here: async () => {} },
    { answer: () => {}, change: () => {} },
  );
  box2.line = false;
  const p2 = makeNote();
  box2.add(p2, false);
  await until(() => g2.pendingKeeps.length === 1);

  // Cancel WHILE keep is in flight!
  expect(box2.cancel(p2.tap)).toBe(true);
  // Now the slow in-flight keep finishes AFTER cancel ran.
  g2.pendingKeeps.splice(0).forEach((k) => k.resolve());
  await until(() => !box2.busy);

  // Disk MUST be empty so a reload never sends the cancelled press!
  const afterCancel = await g2.device.taps.all();
  expect(afterCancel).toEqual({ here: true, taps: [] });
  box2.close();
});

// ===========================================================================================================
// Claim 4: A press lands on another pupil
// ===========================================================================================================
test("K18.4 every pupil key names its pupil; when the pupil in front leaves from outside nothing acts until he picks a pupil", async () => {
  const b = await bench();
  const mira = b.desk.pupils().find((p) => p.key === MIRA)!;
  const vega = b.desk.pupils().find((p) => p.key === VEGA)!;

  // Part A: every key acting on a pupil names that pupil's key in data-press.
  const layout = layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 });
  const pageNodes = all(pupilPage(b.desk, mira, layout, "#ccc"));
  const shelfButtons = all(shelf(b.desk, mira, b.desk.faces)).filter((n) => n.tag === "button");
  expect(shelfButtons.length).toBeGreaterThan(0);
  for (const btn of shelfButtons) expect(String(btn.props["data-press"])).toContain(MIRA);

  const absBtn = all(absent(b.desk, mira)).find((n) => n.tag === "button")!;
  expect(String(absBtn.props["data-press"])).toContain(MIRA);
  b.desk.askWhy(MIRA);
  for (const btn of all(absent(b.desk, mira)).filter((n) => n.tag === "button")) {
    expect(String(btn.props["data-press"])).toContain(MIRA);
  }
  b.desk.askWhy("");

  const remBtn = all(remindSlip(b.desk, mira)).find((n) => n.tag === "button")!;
  expect(String(remBtn.props["data-press"])).toContain(MIRA);
  b.desk.slip(mira, { open: true, due: nextLesson(b.desk, mira) });
  for (const btn of all(remindSlip(b.desk, mira)).filter((n) => n.tag === "button")) {
    expect(String(btn.props["data-press"])).toContain(MIRA);
  }
  b.desk.slip(mira, { open: false });

  const readBtn = pageNodes.find((n) => String(n.props["data-press"] ?? "").startsWith("read-today"))!;
  expect(String(readBtn.props["data-press"])).toContain(MIRA);

  // Part B: Mira is in front; an external event removes Mira from this lesson part.
  b.desk.goPupil(MIRA);
  expect(b.desk.pupil()?.key).toBe(MIRA);
  b.desk.take(MIRA5);
  expect(b.desk.hand).toBe(MIRA5);

  const miraRows = b.desk.rows().filter((r) => r.student === MIRA).map((r) => ({ part: r.part, key: r.key }));
  b.desk.hear({ is: "rows", seq: 100, put: [], gone: miraRows }, 1);

  // Page MUST NOT silently switch to all[0] (Altair / Vega), and typing digits MUST NOT select another pupil's item!
  expect(b.desk.pupil()).toBeNull();
  expect(b.desk.hand).toBe("");
  b.desk.type("3");
  expect(b.desk.hand).toBe("");
  expect(b.desk.present).not.toBe(vega.key);

  // Only after he explicitly chooses a pupil does typing act again.
  b.desk.goPupil(VEGA);
  expect(b.desk.pupil()?.key).toBe(VEGA);
  b.desk.close();
});

// ===========================================================================================================
// Claim 5: Effect ended while phone slept stays "sending"; one confirmed before restore stays "confirmed"
// ===========================================================================================================
test("K18.5 whole board updates an effect that ended while asleep; restore clears confirmedSame", async () => {
  const b = await bench({ faces: [starFace], kinds: [starMap] });
  let digest = "a".repeat(64);
  b.page.job = async () => {
    const a: JobAnswer = {
      job: "star_map",
      view: { title: "star_map", pages: [{ blocks: [{ is: "text", word: "progress", text: "same" }] }], presses: [{ word: "send", does: "approve_text" }] },
      digest, base: "", content: { text: "same" }, recipient: "lms:record",
      press: { do: "approve_text", kind: "cism", subject: VEGA, student: VEGA, day: TODAY, recipient: "lms:record", content: { text: "same" }, base: "", digest, decisions: [], sittings: [], pages_shown: 1 },
      saw: {},
    };
    return { view: a.view, example: false, answer: a };
  };
  b.page.jobs.open("cism");
  b.page.jobs.open("cism");
  await wait(10);

  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.look();
  expect(t.press("does:send")).toBe("");
  await until(() => t.job.line !== undefined);
  const eff = t.job.line!.effect;

  // Part A: effect enters "sending", then phone sleeps and misses the event; whole board returns it as "confirmed" in rows (not in board.effects).
  b.desk.hear({ is: "effect", seq: 10, line: { ...t.job.line!, state: "sending" } });
  expect(t.stand().is).toBe("sending");

  const board = b.desk.board!;
  const confirmedRow = {
    part: "effect" as const, student: VEGA, key: eff, revision: "r2", about: "", label: "",
    state: "confirmed", kind: "cism", day: TODAY, n: 0, text: "", early: 0, copied: 0, was: "",
  };
  b.desk.hear({
    is: "board", seq: board.seq + 20,
    board: { ...board, seq: board.seq + 20, effects: [], rows: [...board.rows.filter((r) => r.key !== eff), confirmedRow] },
  });
  expect(b.desk.lineAt(eff)?.state).toBe("confirmed");
  expect(t.stand().is).toBe("confirmed");

  // Part B: he closes the confirmed line (#confirmedDigest is set), then store is restored and loses that effect.
  expect(t.press("stand:close")).toBe("");
  await wait(20);
  expect(t.stand().is).toBe("confirmed");

  // Store is restored, compared, he looks at the restore, and fresh board no longer has the confirmed effect.
  b.desk.hear({ is: "health", seq: board.seq + 21, store: "restored", lms: "here" });
  b.desk.hear({ is: "health", seq: board.seq + 22, store: "here", lms: "here" });
  b.desk.hear({
    is: "board", seq: board.seq + 23,
    board: { ...board, seq: board.seq + 23, store: "here", effects: [], rows: board.rows.filter((r) => r.key !== eff) },
  });
  await t.job.ask();
  t.look();
  expect(t.stand().is).toBe("idle");
  expect(t.off("does:send")).toBeUndefined();
  b.desk.close();
});

// ===========================================================================================================
// Claim 6: After a silent answer
// ===========================================================================================================
test("K18.6 non-offline press is not resent into a restored store; after answer_lost the send key stays shut until the page knows how it ended", async () => {
  // Part A: not_kept followed by store restore -> must NOT resend into the restored store.
  let pressCalls = 0;
  const page1 = new InventedClass(inventedBoard(), () => { throw new Error("no job"); });
  page1.press = async (p) => {
    pressCalls++;
    return { is: "not_kept", tap: p.tap, retry_after_s: 0 };
  };
  const desk1 = new Desk(page1, madeUpDevice(), () => {});
  await desk1.open();
  const s = makeSave();
  desk1.give(s);
  await until(() => pressCalls === 1);
  // Store becomes restored while #once is waiting to poll.
  desk1.hear({ is: "health", seq: 50, store: "restored", lms: "here" });
  // Then runner finishes comparing and store is "here" again.
  desk1.hear({ is: "health", seq: 51, store: "here", lms: "here" });
  await until(() => desk1.outbox.now.length === 0, "once ended without resending", 3000);
  expect(pressCalls).toBe(1);
  desk1.close();

  // Part B: after answer_lost, the send key MUST stay shut even after the line comes back, until the page learns how it ended.
  const b = await bench({ faces: [starFace], kinds: [starMap] });
  b.page.jobs.open("cism");
  b.page.jobs.open("cism");
  await wait(10);
  const origPress = b.page.press.bind(b.page);
  b.page.press = async (p) => {
    if (p.do === "approve_text") throw new Error("line cut");
    return origPress(p);
  };
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.look();
  expect(t.press("does:star_map.send")).toBe("");
  await until(() => t.job.said?.how === "refused");
  expect(t.stand()).toMatchObject({ is: "refused", code: "answer_lost" });

  // Line returns, but the board does NOT yet tell how the press ended.
  b.desk.outbox.line = true;
  const sendViewPress = t.job.shown!.view.presses.find((p) => p.word === "star_map.send")!;
  expect(t.job.off(sendViewPress)).not.toBe("");
  const footNodes = all(foot(t.job, standOf(t.job)));
  const mainSend = footNodes.find((n) => n.props["data-press"] === "does:star_map.send");
  expect(mainSend === undefined || mainSend.props["aria-disabled"] === "true").toBe(true);
  // Close button must not silently unlock the send key either.
  expect(t.stand().keys.find((k) => k.id === "close")).toBeUndefined();

  // Once the effect arrives on the board, the tool shows that effect.
  const eff = effectKey(t.job.tap);
  b.desk.hear({
    is: "effect", seq: 99,
    line: {
      effect: eff, kind: "cism", job: "", subject: VEGA, thing: "", day: TODAY,
      state: "confirmed", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: 0, stop_printer_first: false, printer: "",
    },
  });
  expect(t.stand().is).toBe("confirmed");
  b.desk.close();
});

// ===========================================================================================================
// Claim 7: Reminder >200 Korean letters refused after slip is gone; same at every text field of the frame
// ===========================================================================================================
test("K18.7 remind counts UTF-8 bytes and keeps typed text until kept; frame edit blocks enforce limit too", async () => {
  const b = await bench();
  const p = b.desk.pupils().find((x) => x.key === VEGA)!;
  b.desk.slip(p, { open: true, due: nextLesson(b.desk, p) });

  // 201 Korean letters = 603 UTF-8 bytes > BYTES.reminder (600).
  const ko201 = "가".repeat(201);
  expect(bytesIn(ko201)).toBe(603);
  b.desk.slip(p, { text: ko201 });
  const nodesOver = all(remindSlip(b.desk, p));
  const ta = nodesOver.find((n) => n.props["data-field"] === "remind")!;
  expect(ta.props["maxlength"]).not.toBe(300);
  expect(text(nodesOver)).toContain(`${bytesIn(ko201)} / ${BYTES.reminder}`);
  const followBtn = nodesOver.find((n) => String(n.props["data-press"] ?? "").startsWith("remind:follow_up"))!;
  expect(followBtn.props["aria-disabled"]).toBe("true");
  // Even calling desk.remind directly must NOT send or drop the slip text.
  b.desk.remind(p, "follow_up");
  expect(b.sent).toHaveLength(0);
  expect(b.desk.slipOf(p).text).toBe(ko201);

  // Valid text (301 ASCII letters = 301 bytes <= 600), but refused by the service -> typed text is kept in the slip!
  const en301 = "a".repeat(301);
  b.desk.slip(p, { text: en301 });
  b.page.answer = (pr) => ({ is: "refused", tap: pr.tap, code: "due_on_closed_day" });
  b.desk.remind(p, "follow_up");
  await until(() => b.desk.unsettled().length === 1);
  expect(b.desk.slipOf(p).text).toBe(en301);
  expect(b.desk.slipOf(p).open).toBe(true);

  // Frame edit block over its byte limit turns the main button off with text_too_long.
  const editFace: Face = { kind: "k18_edit", waits: () => false, input: (pu) => (pu ? { student: pu.key } : null), presses: { keep: () => {} } };
  const b2 = await bench({ faces: [editFace] });
  b2.page.job = async (_k, ask) => {
    const v = {
      title: "k18_edit",
      pages: [{ blocks: [{ is: "edit" as const, word: "homework", field: "note", text: String(ask?.edits["note"] ?? ""), limit: 12 }] }],
      presses: [{ word: "keep", does: "keep" }],
    };
    return { view: v, example: false, answer: { job: "k18_edit", view: v, digest: "0".repeat(64), base: "", content: {}, recipient: "", saw: {} } };
  };
  const t2 = await b2.tool(VEGA, { student: VEGA });
  t2.job.edits["note"] = "가나다라마"; // 15 UTF-8 bytes > 12
  expect(t2.job.off(t2.job.shown!.view.presses[0]!)).toBe("text_too_long");

  b.desk.close();
  b2.desk.close();
});

// ===========================================================================================================
// Claim 8: Yesterday's absence shows today after midnight; an unfinished clinic or print of yesterday is hidden
// ===========================================================================================================
test("K18.8 after midnight yesterday's absence does not show today; yesterday's unfinished clinic and print still show", async () => {
  const b = await bench();
  const vega = b.desk.pupils().find((p) => p.key === VEGA)!;
  const yesterday = b.desk.board!.day; // 2027-01-11
  const tomorrow = "2027-01-12";

  // Part A: Vega marked absent yesterday and kept.
  b.desk.notHere(vega, "ill");
  await until(() => b.desk.outbox.count === 0);
  expect(b.desk.absenceOf(VEGA)).toMatchObject({ reason: "ill" });

  // After midnight: new board arrives for tomorrow (no record for tomorrow yet).
  const board = b.desk.board!;
  b.desk.hear({
    is: "board", seq: board.seq + 10,
    board: { ...board, seq: board.seq + 10, day: tomorrow, rows: board.rows.filter((r) => r.part !== "record") },
  });
  expect(b.desk.absenceOf(VEGA)).toBeNull();

  // Part B: unfinished clinic and print from yesterday remain visible when tool opens today.
  const clinicFace: Face = { kind: "k18_clinic", effects: ["clinic"], waits: () => false, input: (p, _r, day) => (p ? { student: p.key, day } : null) };
  const printFace: Face = { kind: "k18_print", effects: ["print"], waits: () => false, input: (p, _r, day) => (p ? { student: p.key, day } : null) };
  const recordFace: Face = { kind: "k18_record", effects: ["daily_record"], waits: () => false, input: (p, _r, day) => (p ? { student: p.key, day } : null) };
  b.desk.faces = [...b.desk.faces, clinicFace, printFace, recordFace];

  const effClinic: EffectLine = {
    effect: "e-yday-clinic", kind: "clinic", job: "", subject: VEGA, thing: "paper-1", day: yesterday,
    state: "uncertain", code: "", cancel_s: 0, ahead: 0, ask: "happened", sheets_total: 0, stop_printer_first: false, printer: "",
  };
  const effPrint: EffectLine = {
    effect: "e-yday-print", kind: "print", job: "", subject: VEGA, thing: "paper-1", day: yesterday,
    state: "uncertain", code: "", cancel_s: 0, ahead: 0, ask: "sheets", sheets_total: 3, stop_printer_first: false, printer: "Desk",
  };
  const effRecord: EffectLine = {
    effect: "e-yday-record", kind: "daily_record", job: "", subject: VEGA, thing: "", day: yesterday,
    state: "uncertain", code: "", cancel_s: 0, ahead: 0, ask: "happened", sheets_total: 0, stop_printer_first: false, printer: "",
  };
  b.desk.hear({ is: "effect", seq: board.seq + 11, line: effClinic });
  b.desk.hear({ is: "effect", seq: board.seq + 12, line: effPrint });
  b.desk.hear({ is: "effect", seq: board.seq + 13, line: effRecord });

  expect(b.desk.linesOf(clinicFace, VEGA, { student: VEGA, day: tomorrow }).map((l) => l.effect)).toContain("e-yday-clinic");
  expect(b.desk.linesOf(printFace, VEGA, { student: VEGA, day: tomorrow }).map((l) => l.effect)).toContain("e-yday-print");
  // Day STILL counts for daily_record (text effect of yesterday is not today's record).
  expect(b.desk.linesOf(recordFace, VEGA, { student: VEGA, day: tomorrow }).map((l) => l.effect)).not.toContain("e-yday-record");
  b.desk.close();
});

// ===========================================================================================================
// Claim 9: Left over from the last press
// ===========================================================================================================
test("K18.9 typed number/printer_stopped do not leak to next effect; take_mine of record_outcome sets supersedes; failed firstThenApprove does not lock chained", async () => {
  // Part A: typed number and printer_stopped do not carry over to the next effect.
  const numFace: Face = { kind: "k18_num", effects: ["clinic"], number: "needed", waits: () => false, input: (p, _r, day) => (p ? { student: p.key, day } : null) };
  const prtFace: Face = { kind: "k18_prt", effects: ["print"], waits: () => false, input: (p, _r, day) => (p ? { student: p.key, day } : null) };
  const b = await bench({ faces: [numFace, prtFace, k18Face], kinds: [k18Job] });
  let hwRev = "r1";
  b.page.job = async (kind) => {
    const a: JobAnswer = {
      job: kind,
      view: { title: kind, pages: [{ blocks: [{ is: "text", word: "homework", text: "ok" }] }], presses: [{ word: "save", does: "approve_text" }] },
      digest: "0".repeat(64), base: "", content: {}, recipient: "", saw: { [HW_OBJ]: hwRev },
    };
    return { view: a.view, example: false, answer: a };
  };

  const jobNum = (await b.desk.openJob("k18_num", VEGA, { student: VEGA, day: TODAY }))!;
  const e1: EffectLine = { effect: "e-num-1", kind: "clinic", job: "", subject: VEGA, thing: "p-1", day: TODAY, state: "uncertain", code: "", cancel_s: 0, ahead: 0, ask: "happened", sheets_total: 0, stop_printer_first: false, printer: "" };
  const e2: EffectLine = { ...e1, effect: "e-num-2", thing: "p-2" };
  b.desk.hear({ is: "effect", seq: 10, line: e1 });
  // Type number into foot input for e1.
  const f1 = all(foot(jobNum, standOf(jobNum)));
  f1.find((n) => n.tag === "input")!.props.input!("940000000001");
  expect(standOf(jobNum).keys.find((k) => k.id === "yes")?.off).toBeUndefined();
  // Confirm e1, then e2 becomes uncertain and asks happened.
  b.desk.hear({ is: "effect", seq: 11, line: { ...e1, state: "confirmed", ask: "nothing" } });
  b.desk.readLine("e-num-1");
  b.desk.hear({ is: "effect", seq: 12, line: e2 });
  // e2 MUST NOT inherit e1's LMS number!
  expect(standOf(jobNum).keys.find((k) => k.id === "yes")?.off).toBe("number_missing");
  const f2 = all(foot(jobNum, standOf(jobNum)));
  expect(f2.find((n) => n.tag === "input")!.props["value"]).toBe("");

  // Same for printer_stopped on prints.
  const jobPrt = (await b.desk.openJob("k18_prt", VEGA, { student: VEGA, day: TODAY }))!;
  const p1: EffectLine = { effect: "e-prt-1", kind: "print", job: "", subject: VEGA, thing: "p-1", day: TODAY, state: "uncertain", code: "printer_not_reachable", cancel_s: 0, ahead: 0, ask: "sheets", sheets_total: 2, stop_printer_first: true, printer: "Desk" };
  const p2: EffectLine = { ...p1, effect: "e-prt-2", thing: "p-2" };
  b.desk.hear({ is: "effect", seq: 13, line: p1 });
  expect(standOf(jobPrt).is).toBe("stop_printer");
  standOf(jobPrt).keys.find((k) => k.id === "i_did_that")!.go();
  expect(standOf(jobPrt).is).toBe("sheets");
  b.desk.hear({ is: "effect", seq: 14, line: { ...p1, state: "confirmed", ask: "nothing" } });
  b.desk.readLine("e-prt-1");
  b.desk.hear({ is: "effect", seq: 15, line: p2 });
  // e2 MUST ask stop_printer first, NOT reuse printer_stopped from e1!
  expect(standOf(jobPrt).is).toBe("stop_printer");

  // Part B: "take mine" on record_outcome sets top-level `supersedes` from `outcome:<key>`.
  const outcomeJob = (await b.desk.openJob("k18_tool", VEGA, { student: VEGA, homework: HW_KEY, day: TODAY }))!;
  const sentOutcomes: Press[] = [];
  let firstQ = true;
  b.page.press = async (p) => {
    sentOutcomes.push(p);
    if (p.do === "record_outcome" && firstQ) {
      firstQ = false;
      return {
        is: "question", tap: p.tap, code: "judged_since", choices: ["keep_theirs", "take_mine"],
        now: [{ object: "outcome:o-prev-1", revision: "rev-o1", label: "held", at: "2027-01-11T09:00:00Z", device: "phone" }],
      };
    }
    return { is: "kept", tap: p.tap, again: false, seq: 20, revisions: {} };
  };
  outcomeJob.give({ do: "record_outcome", decision: "d-dec-1", verdict: "not_held", evidence: [], excused: false });
  await until(() => outcomeJob.said?.how === "question");
  outcomeJob.settle("take_mine");
  expect(b.desk.why?.required).toBe(true);
  b.desk.because("changed_mind");
  await until(() => sentOutcomes.length === 2);
  expect(sentOutcomes[1]).toMatchObject({ do: "record_outcome", supersedes: "o-prev-1", correction: "changed_mind" });

  // Part C: when first press in firstThenApprove fails to start, job.chained must not stay true forever.
  const chainJob = (await b.desk.openJob("k18_tool", MIRA, { student: MIRA, homework: HW_KEY, day: TODAY }))!;
  // Create a required correction slip so give(first) returns "" (blocked by reason_open_first) or hold on HW_OBJ.
  let releaseHold!: () => void;
  b.page.press = async (p) => {
    await new Promise<void>((r) => { releaseHold = r; });
    hwRev = "r2";
    return { is: "kept", tap: p.tap, again: false, seq: 21, revisions: { [HW_OBJ]: "r2" } };
  };
  chainJob.give({ do: "check_homework", homework: HW_KEY, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [HW_OBJ]: "r1" } });
  await wait(15); // first press is in flight, holding HW_OBJ
  // Now firstThenApprove tries to send a press on HW_OBJ -> blocked by hold, returns ""!
  chainJob.firstThenApprove({ do: "check_homework", homework: HW_KEY, all_done: true, not_done: [], done_percent: 100, grade: "3", blind: false, saw: { [HW_OBJ]: "r1" } });
  expect(chainJob.chained).toBe(false);
  releaseHold();
  await until(() => chainJob.held(HW_OBJ) === "");
  expect(chainJob.off(chainJob.shown!.view.presses[0]!)).not.toBe("pressed_now");
  b.desk.close();
});
