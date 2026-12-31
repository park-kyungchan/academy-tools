/**
 * Order homework-6 tests: Points 1–11 and the 300-run property test.
 * Point 12 is tested in service/tests/boards-null-dirty.test.ts.
 */
import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { HOMEWORK, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { NOTHING_READ } from "../../contract/invented/play.ts";
import { job as makeJob, type Fixture } from "../../contract/job/kind.ts";
import homeworkKind from "../../contract/job/kinds/homework-check.ts";
import { objectOf, show } from "../../contract/job/parts.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { recordKey, storeRef as ref } from "../../contract/keys.ts";
import type { JobAnswer, PressAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../contract/messages/press.ts";
import { partsOf, rulesToRegister } from "../../contract/rules/propose.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import { afterKept, type KeptPress } from "../../contract/messages/saw.ts";
import { fromPress } from "../../contract/store/from-press.ts";
import type { JobKindId } from "../../contract/vocabulary.ts";
import { Jobs, nobodyAnswers } from "../../service/jobs.ts";
import type { Store } from "../../service/store.ts";
import { Desk } from "../desk.ts";
import { exampleOf, FACES } from "../faces.ts";
import type { Face } from "../frame.ts";
import { inventedBoard } from "../invented/make.ts";
import starFace from "../invented/star-map/face.ts";
import { starMap } from "../invented/star-map/kind.ts";
import homeworkFace from "../jobs/homework-check.ts";
import { MOMENT_MS, Outbox } from "../outbox.ts";
import { Page } from "../page.ts";
import { Service, type Stream } from "../transport/http.ts";
import { InventedClass } from "../transport/invented.ts";
import { bringWords } from "../words.ts";
import { bench, until, wait } from "./jobs/open.ts";
import { quickPauses } from "./quick.ts";

quickPauses();

afterAll(sweep);

const VEGA = PUPILS.vega.key;
const MIRA = PUPILS.mira.key;
const ALTAIR = PUPILS.altair.key;
const OBJ_A = `homework:${HOMEWORK.vega}`;
const OBJ_B = `homework:${HOMEWORK.altair}`;
const MULTI_TEXT = "- 2027-01-11까지\nPrime factors, step 1, 3문항\nCommon divisors, step 1, 2문항\nCommon divisors, step 1, 2문항";

const hwInput = z.object({ student: z.string(), homework: z.string(), day: z.string() });
const hwFacts = z.object({ homework: objectOf({ state: z.string() }) });
const hwEdits = z.object({ note: z.string().optional() });
const fx: Fixture<z.infer<typeof hwInput>, z.infer<typeof hwFacts>, z.infer<typeof hwEdits>> = {
  input: { student: VEGA, homework: HOMEWORK.vega, day: TODAY },
  facts: { homework: { key: HOMEWORK.vega, revision: "r1", props: { state: "given" } } },
  edits: {}, stops: [], ends: "kept",
};
const miniJob = makeJob({
  id: "mini_hw6" as JobKindId, input: hwInput, facts: hwFacts, edits: hwEdits,
  reads: () => [],
  derive: (i) => ({ subject: i.student, student: i.student, thing: i.homework, day: i.day, recipient: "", base: "", decisions: [], sittings: [], content: {}, stops: [] }),
  effects: [],
  view: (_d, size) => show(size, "homework_check", [{ is: "text", word: "homework", text: "mini" }], []),
  press: (i) => ({ do: "check_homework", homework: i.homework, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, sees: [`homework:${i.homework}`] }),
  fixtures: { ok: fx, refused: { ...fx, ends: "stopped" }, drift: { ...fx, ends: "question" }, unverified: { ...fx, ends: "not_kept" } },
});
const miniFace: Face = {
  kind: "mini_hw6",
  waits: (r, day) => r.part === "homework" && r.state === "given" && (!r.day || r.day <= day),
  input: (p, row, day) => (p && row && (!row.day || row.day <= day) ? { student: p.key, homework: row.key, day } : null),
};
const draft = (obj: string, rev: string, more: Partial<JobAnswer> = {}): JobAnswer => ({
  job: "mini_hw6",
  view: { title: "homework_check", pages: [{ blocks: [{ is: "text", word: "homework", text: `given:${rev}` }] }], presses: [] },
  digest: "0".repeat(64), base: "", content: { state: "given" }, recipient: "", saw: { [obj]: rev },
  ...more,
});
const pressHw = (hw: string, rev: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  do: "check_homework", homework: hw, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [`homework:${hw}`]: rev }, ...more,
});
const makePress = (tap: string, more: Record<string, unknown>): Press =>
  pressSchema.parse({ tap, at: "2027-01-11T09:30:00Z", device: "pc", saw: {}, ...more });

/** Fake clock holding MOMENT_MS timers in hand; all other timers run normally. */
function fakeMomentClock() {
  const origSet = globalThis.setTimeout;
  const origClear = globalThis.clearTimeout;
  const timers = new Map<number, { fn: () => void; at: number }>();
  let nextId = 1;
  let nowMs = 0;
  globalThis.setTimeout = ((fn: () => void, ms = 0) => {
    if (ms === MOMENT_MS) {
      const id = nextId++;
      timers.set(id, { fn, at: nowMs + ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    }
    return origSet(fn, ms);
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    if (!timers.delete(id as unknown as number)) origClear(id);
  }) as typeof clearTimeout;
  return {
    get now() { return nowMs; },
    get pendingCount() { return timers.size; },
    advance(ms: number) {
      nowMs += ms;
      for (const [id, x] of [...timers]) {
        if (x.at <= nowMs) { timers.delete(id); x.fn(); }
      }
    },
    restore() {
      globalThis.setTimeout = origSet;
      globalThis.clearTimeout = origClear;
    },
  };
}

function makeHwService(id: string, o: { checked?: boolean } = {}) {
  const store = memoryStore();
  let seq = 0;
  const reg = rulesToRegister((name) => { const r = store.get("proposing_rule", name); return r ? { version: String(r.props["version"]) } : null; });
  if (reg.length) store.batch({ request_id: `r-${++seq}`, actions: reg.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  store.batch({
    request_id: `seed-${id}-${++seq}`,
    actions: [{
      request_id: "1", action_type: "set_homework",
      parameters: {
        this: ref("lesson_decision", `d-${id}-${seq}`), teacher: ref("teacher", TEACHER), proposal_by: "nobody", seen: [], options: ["hw"], choice: "hw",
        blind: false, on_paper_first: false, device: "pc", tapped_at: SEED_TIME, expected: "all done", check_on: TODAY,
        homework: ref("homework", id), student: ref("student", VEGA), given_on: "2027-01-05", due_on: TODAY,
        text: MULTI_TEXT, units: [], item_count: 7, free_days: 4,
      },
    }],
  }, SEED_TIME);
  const ctx = { teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t: string, k: string) => store.get(t, k), ...NOTHING_READ, ask: (fn: string, args: Readonly<Record<string, unknown>>) => store.fn(fn, args), ruleOf: (k: string) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null };
  if (o.checked) {
    const lines = partsOf(MULTI_TEXT).parts.map((p) => p.text);
    const seed = pressSchema.parse({ tap: `tap-nd-${id}-${++seq}`, at: "2027-01-11T09:20:00Z", device: "pc", saw: { [`homework:${id}`]: store.get("homework", id)!.revision }, do: "check_homework", homework: id, all_done: false, not_done: lines, done_percent: 0, grade: "0", blind: false });
    const m = fromPress(seed, ctx);
    if (m.ok) store.batch(m.batch, "2027-01-11T09:20:00Z");
  }
  const wrapped: Store = {
    get: (t, k) => Promise.resolve(store.get(t, k)), fn: (name, args) => Promise.resolve(store.fn(name, args)), was: (t, k, r) => Promise.resolve(store.was(t, k, r)),
    any: (t) => Promise.resolve(store.keys(t).length > 0), naming: () => Promise.resolve([]), batch: (b) => Promise.resolve(store.batch(b, "2027-01-11T09:30:00Z")), applied: () => Promise.resolve(false), lastSeq: () => Promise.resolve(0),
  };
  const jobs = new Jobs({ store: wrapped, ops: nobodyAnswers, now: () => Date.parse("2027-01-11T09:30:00Z"), dir: scratch(`hw6-${id}`) });
  return { store, jobs, ctx, nextSeq: () => ++seq };
}

// ---- Point 1 ----
test("Point 1: press cancelled while #upload runs is not sent; cancel returns false once handed to transport", async () => {
  const device = madeUpDevice();
  let uploadStarted!: () => void;
  const uploadReady = new Promise<void>((r) => { uploadStarted = r; });
  let releaseUpload!: () => void;
  const uploadGate = new Promise<void>((r) => { releaseUpload = r; });
  let releaseSend!: () => void;
  const sendGate = new Promise<void>((r) => { releaseSend = r; });
  const sent: Press[] = [];

  const box = new Outbox(device, {
    putPhoto: async () => { uploadStarted(); await uploadGate; },
    press: async (p) => { sent.push(p); await sendGate; return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: {} }; },
    outbox: async (batch) => { sent.push(...batch); await sendGate; return batch.map((p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: {} })); },
    here: async () => {},
  }, { answer: () => {}, change: () => {} });

  const photo = makePress("tap-p1-photo", { do: "keep_photo", digest: "a".repeat(64), student: VEGA, kind: "marked_sheet", saw: { [`photo:${"a".repeat(64)}`]: "" } });
  const hw = makePress("tap-p1-hw", { do: "check_homework", homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [OBJ_A]: "r1" } });

  box.carry(photo, new Blob(["img"], { type: "image/jpeg" }));
  box.add(photo);
  box.add(hw);

  await uploadReady;
  // Cancel `hw` while `#upload` is running: MUST succeed and MUST NOT be sent.
  expect(box.cancel(hw.tap)).toBe(true);
  releaseUpload();

  // Wait until `photo` is handed to transport.
  await until(() => sent.some((p) => p.tap === photo.tap));
  // Once handed to transport, cancel() MUST say false.
  expect(box.cancel(photo.tap)).toBe(false);
  expect(sent.map((p) => p.tap)).toEqual([photo.tap]);
  releaseSend();
  await until(() => box.count === 0);
  box.close();
});

// ---- Point 2 ----
test("Point 2: device that keeps nothing has no moment: press goes at once and takeBack says false", async () => {
  const clock = fakeMomentClock();
  try {
    const device = madeUpDevice();
    device.taps.keep = async () => ({ here: false, why: "not_allowed" });
    device.taps.all = async () => ({ here: false, why: "not_allowed" });
    const sent: Press[] = [];
    const b = await bench({ faces: [miniFace], kinds: [miniJob], device });
    b.page.job = async () => { const a = draft(OBJ_A, "r1"); return { view: a.view, example: false, answer: a }; };
    b.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } }; };
    expect(b.desk.outbox.keeps).toBe(false);
    const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
    const tap = t.job.give(pressHw(HOMEWORK.vega, "r1"), undefined, undefined, undefined, undefined, { moment: true });
    expect(tap).not.toBe("");
    expect(b.desk.outbox.inMoment(tap)).toBe(false);
    expect(clock.pendingCount).toBe(0);
    expect(t.job.takeBack()).toBe(false);
    await until(() => sent.length === 1);
    expect(sent[0]!.tap).toBe(tap);
    b.desk.close();
  } finally {
    clock.restore();
  }
});

// ---- Point 3 ----
test("Point 3: flushMoments(true) uses keepalive: true under 60 kB, omits keepalive for >= 60 kB, and keeps tap on device until answer", async () => {
  const origFetch = globalThis.fetch;
  const calls: { url: string; keepalive: unknown; bytes: number }[] = [];
  let releaseFetch!: () => void;
  const fetchGate = new Promise<void>((r) => { releaseFetch = r; });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url: String(input), keepalive: init?.keepalive, bytes: new TextEncoder().encode(body).length });
    await fetchGate;
    return Response.json({ is: "kept", tap: JSON.parse(body).tap, again: false, seq: 1, revisions: {} });
  }) as unknown as typeof fetch;

  try {
    const quiet = (): Stream => ({ onopen: null, onerror: null, onmessage: null, readyState: 1, close() {} });
    const service = new Service("http://127.0.0.1:1", "", quiet);
    const device = madeUpDevice();
    const box = new Outbox(device, service, { answer: () => {}, change: () => {} });

    const small = makePress("tap-p3-small", { do: "check_homework", homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [OBJ_A]: "r1" } });
    box.holdMoment(small.tap);
    box.add(small);
    await wait(15);
    expect(calls).toHaveLength(0);
    expect(((await device.taps.all()) as { taps: Press[] }).taps.map((t) => t.tap)).toEqual([small.tap]);

    // Flush with keepalive (pagehide).
    (box.releaseAllMoments as (keepalive?: boolean) => void)(true);
    await until(() => calls.length === 1);
    expect(calls[0]!.bytes).toBeLessThan(60 * 1024);
    expect(calls[0]!.keepalive).toBe(true);
    // Still kept on device until answer arrives.
    expect(((await device.taps.all()) as { taps: Press[] }).taps.map((t) => t.tap)).toEqual([small.tap]);
    releaseFetch();
    await until(() => box.count === 0);
    expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(0);

    // Large body (>= 60 kB): keepalive must NOT be true.
    releaseFetch = () => {};
    const bigNote = { tap: "tap-p3-big", at: "2027-01-11T09:30:00Z", device: "pc", saw: {}, do: "keep_note", student: VEGA, kind: "thought", way: "typed", text: "x".repeat(61 * 1024) } as unknown as Press;
    const bigPromise = (service.press as (p: Press, o?: { keepalive?: boolean }) => Promise<PressAnswer>)(bigNote, { keepalive: true });
    await bigPromise;
    expect(calls[1]!.bytes).toBeGreaterThanOrEqual(60 * 1024);
    expect(calls[1]!.keepalive).toBeUndefined();
    box.close();
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ---- Point 4 ----
test("Point 4: visibilitychange to hidden flushes moments with keepalive", async () => {
  const listeners = new Map<string, EventListener[]>();
  const winListeners = new Map<string, EventListener[]>();
  const prevDoc = (globalThis as Record<string, unknown>)["document"];
  const prevAdd = (globalThis as Record<string, unknown>)["addEventListener"];
  const prevRaf = (globalThis as Record<string, unknown>)["requestAnimationFrame"];

  const fakeDoc = {
    visibilityState: "visible",
    addEventListener: (type: string, fn: EventListener) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    getElementById: () => null,
  };
  const fakeAdd = (type: string, fn: EventListener) => {
    const list = winListeners.get(type) ?? [];
    list.push(fn);
    winListeners.set(type, list);
  };
  (globalThis as Record<string, unknown>)["document"] = fakeDoc;
  (globalThis as Record<string, unknown>)["addEventListener"] = fakeAdd;
  (globalThis as Record<string, unknown>)["requestAnimationFrame"] = () => 0;

  try {
    const keepaliveFlags: (boolean | undefined)[] = [];
    const sent: Press[] = [];
    const transport = new InventedClass(inventedBoard(), exampleOf, undefined, [miniJob]);
    transport.job = async () => { const a = draft(OBJ_A, "r1"); return { view: a.view, example: false, answer: a }; };
    transport.press = (async (p: Press, o?: { keepalive?: boolean }) => {
      sent.push(p);
      keepaliveFlags.push(o?.keepalive);
      return { is: "kept" as const, tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } };
    }) as typeof transport.press;

    const fakeRoot = { addEventListener: () => {}, querySelector: () => null, querySelectorAll: () => [] } as unknown as HTMLElement;
    const page = new Page({ root: fakeRoot, transport, device: madeUpDevice(), relief: async () => { throw new Error("none"); } });
    page.desk.faces = [...FACES, miniFace];
    await page.desk.open();
    const job = (await page.desk.openJob("mini_hw6", VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY }))!;
    job.give(pressHw(HOMEWORK.vega, "r1"), undefined, undefined, undefined, undefined, { moment: true });
    await wait(15);
    expect(sent).toHaveLength(0);

    // Visibility changes to hidden -> must flush immediately with keepalive.
    fakeDoc.visibilityState = "hidden";
    for (const fn of listeners.get("visibilitychange") ?? []) fn(new Event("visibilitychange"));
    await until(() => sent.length === 1);
    expect(keepaliveFlags[0]).toBe(true);
    page.desk.close();
  } finally {
    (globalThis as Record<string, unknown>)["document"] = prevDoc;
    (globalThis as Record<string, unknown>)["addEventListener"] = prevAdd;
    (globalThis as Record<string, unknown>)["requestAnimationFrame"] = prevRaf;
  }
});

// ---- Point 5 ----
test("Point 5: offline correction -> give reason -> pick another grade takes first correction, asks nothing, persists on device", async () => {
  const device = madeUpDevice();
  const s = makeHwService("h-hw6-p5", { checked: true });
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind], device });
  b.page.job = async (_k, ask) => { const raw = await s.jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER); return { view: raw!.view, example: false, answer: raw! }; };
  b.page.setLine({ away: true });
  b.desk.outbox.lost();

  const t = await b.tool(VEGA, { student: VEGA, homework: "h-hw6-p5", day: TODAY });
  // First correction: grade 3 -> asks required correction reason.
  expect(t.press("grade:3")).toBe("");
  expect(b.desk.why?.required).toBe(true);
  // Give reason.
  expect(t.press("why:changed_mind")).toBe("");
  expect(b.desk.why).toBeNull();
  await wait(15);
  expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(1);

  // Pick another grade (2) before it was sent: MUST inherit correction: "changed_mind", ask nothing, and stay kept on device.
  expect(t.press("grade:2")).toBe("");
  expect(b.desk.why).toBeNull();
  await wait(15);
  const stored = ((await device.taps.all()) as { taps: Press[] }).taps;
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ do: "check_homework", grade: "2", correction: "changed_mind" });

  // Leaving (closing drawer and switching pupil) loses nothing.
  b.desk.show(null);
  b.desk.goPupil(MIRA);
  await wait(15);
  const afterLeave = ((await device.taps.all()) as { taps: Press[] }).taps;
  expect(afterLeave).toHaveLength(1);
  expect(afterLeave[0]).toMatchObject({ do: "check_homework", grade: "2", correction: "changed_mind" });
  b.desk.close();
});

// ---- Point 6 ----
test("Point 6: restoreHolds restores hold on another tool, but sets tap only when press belongs to that tool", async () => {
  bringWords([...FACES, homeworkFace, starFace]);
  const device = madeUpDevice();
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [homeworkKind, starMap]);
  page.job = async (kind) => {
    if (kind === "star_map") {
      const a: JobAnswer = {
        job: "star_map",
        view: { title: "star_map", pages: [{ blocks: [{ is: "text", word: "homework", text: "star" }] }], presses: [] },
        digest: "0".repeat(64), base: "", content: {}, recipient: "parent",
        saw: { [OBJ_A]: "r1" },
        press: { do: "approve_text", kind: "cism", subject: VEGA, student: VEGA, day: TODAY, recipient: "parent", digest: "0".repeat(64), base: "", content: {}, decisions: [], sittings: [] },
      };
      return { view: a.view, example: false, answer: a };
    }
    const a: JobAnswer = {
      job: "homework_check",
      view: { title: "homework_check", pages: [{ blocks: [{ is: "text", word: "homework", text: "hw" }] }], presses: [] },
      digest: "0".repeat(64), base: "", content: {}, recipient: "",
      saw: { [OBJ_A]: "r1" },
      press: { do: "check_homework", homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false },
    };
    return { view: a.view, example: false, answer: a };
  };
  page.setLine({ away: true });

  const b1 = await bench({ faces: [homeworkFace, starFace], kinds: [homeworkKind, starMap], page, device });
  const hw1 = await b1.desk.openJob("homework_check", VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const hwTap = hw1!.give(pressHw(HOMEWORK.vega, "r1"));
  await wait(15);
  b1.desk.close();

  // Reload and open star_map (shares OBJ_A in saw, but is NOT homework_check).
  const b2 = await bench({ faces: [homeworkFace, starFace], kinds: [homeworkKind, starMap], page, device });
  const star = await b2.desk.openJob("star_map", VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  expect(star!.held(OBJ_A)).toBe("kept_offline_wait");
  // star_map did NOT make hwTap -> its tap MUST stay empty!
  expect(star!.tap).toBe("");
  // When hwTap is kept, star_map must NOT say "Kept".
  page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } });
  page.setLine({ away: false });
  b2.desk.outbox.wake();
  await until(() => b2.desk.outbox.count === 0);
  expect(star!.said).toBeUndefined();
  expect(star!.tap).toBe("");
  b2.desk.close();
});

// ---- Point 7 ----
test("Point 7: press skipped because of a waiting one also blocks its own objects so later presses never overtake it", async () => {
  const clock = fakeMomentClock();
  try {
    const device = madeUpDevice();
    const sent: Press[] = [];
    const box = new Outbox(device, {
      press: async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: {} }; },
      outbox: async (batch) => { sent.push(...batch); return batch.map((p) => ({ is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: {} })); },
      here: async () => {},
    }, { answer: () => {}, change: () => {} });

    const p1 = makePress("tap-p7-1", { do: "check_homework", homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [OBJ_A]: "r1" } });
    const p2 = makePress("tap-p7-2", { do: "not_here", student: VEGA, day: TODAY, here: false, reason: "ill", homework: HOMEWORK.vega, saw: { [OBJ_A]: "r1", [`lesson_record:${recordKey(VEGA, TODAY)}`]: "rec0" } });
    const p3 = makePress("tap-p7-3", { do: "write_record", student: VEGA, day: TODAY, text: { lesson_memo: "after" }, saw: { [`lesson_record:${recordKey(VEGA, TODAY)}`]: "rec0" } });
    const p4 = makePress("tap-p7-4", { do: "check_homework", homework: HOMEWORK.altair, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [OBJ_B]: "r1" } });

    box.holdMoment(p1.tap);
    box.add(p1);
    box.add(p2);
    box.add(p3);
    box.add(p4);

    // Only p4 (disjoint) may go while p1 waits; p3 shares lesson_record with skipped p2 and MUST NOT overtake p2.
    await until(() => sent.some((p) => p.tap === p4.tap));
    await wait(20);
    expect(sent.map((p) => p.tap)).toEqual([p4.tap]);

    clock.advance(MOMENT_MS);
    await until(() => sent.length === 4);
    expect(sent.map((p) => p.tap)).toEqual([p4.tap, p1.tap, p2.tap, p3.tap]);
    box.close();
  } finally {
    clock.restore();
  }
});

// ---- Point 8 ----
test("Point 8: replaced or taken-back check keeps rule/proposed; a proposal he has seen is never blind: true afterwards", async () => {
  const clock = fakeMomentClock();
  try {
    // Case A: visible offer, replaced while in 6s moment -> replacement keeps rule, proposed, blind: false.
    {
      const s = makeHwService("h-hw6-p8a");
      const sent: Press[] = [];
      const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
      b.page.job = async (_k, ask) => { const raw = await s.jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER); return { view: raw!.view, example: false, answer: raw! }; };
      b.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: { "homework:h-hw6-p8a": "r2" } }; };
      b.page.jobs.beside.proposals = [{ object: "homework:h-hw6-p8a", rule: "all_done_a@1", value: { all_done: true, grade: "4" }, reason: "all_done_a", hidden: false }];
      b.page.jobs.tellBeside();
      await wait(10);
      const t = await b.tool(VEGA, { student: VEGA, homework: "h-hw6-p8a", day: TODAY });
      expect(t.press("grade:3")).toBe("");
      // Replace while waiting in moment.
      expect(t.press("grade:4")).toBe("");
      clock.advance(MOMENT_MS);
      await until(() => sent.length === 1);
      expect(sent[0]).toMatchObject({ do: "check_homework", grade: "4", rule: "all_done_a@1", proposed: { all_done: true, grade: "4" }, blind: false });
      b.desk.close();
    }

    // Case B: blind offer -> first check reveals it; take back -> second check carries rule, proposed, and blind: false!
    {
      const s = makeHwService("h-hw6-p8b");
      const sent: Press[] = [];
      const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
      b.page.job = async (_k, ask) => { const raw = await s.jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER); return { view: raw!.view, example: false, answer: raw! }; };
      b.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: { "homework:h-hw6-p8b": "r2" } }; };
      b.page.jobs.beside.proposals = [{ object: "homework:h-hw6-p8b", rule: "all_done_a@1", value: { all_done: true, grade: "4" }, reason: "all_done_a", hidden: true }];
      b.page.jobs.tellBeside();
      await wait(10);
      const t = await b.tool(VEGA, { student: VEGA, homework: "h-hw6-p8b", day: TODAY });
      expect(t.press("grade:3")).toBe("");
      // Proposal was revealed after first check; take back and check again.
      expect(t.job.takeBack()).toBe(true);
      expect(t.press("grade:4")).toBe("");
      clock.advance(MOMENT_MS);
      await until(() => sent.length === 1);
      expect(sent[0]).toMatchObject({ do: "check_homework", grade: "4", rule: "all_done_a@1", proposed: { all_done: true, grade: "4" }, blind: false });
      b.desk.close();
    }
  } finally {
    clock.restore();
  }
});

// ---- Point 9 ----
test("Point 9: when reading after typed text fails, approval waiting for it says not_read_again_yet with its key", async () => {
  const recObj = `lesson_record:${recordKey(VEGA, TODAY)}`;
  const clock = { ms: Date.parse("2027-01-11T09:30:00Z") };
  const b = await bench({ faces: [miniFace], kinds: [miniJob], clock });
  let mode: "initial" | "reading" | "fresh" = "initial";
  b.page.job = async () => {
    const a: JobAnswer = mode === "reading"
      ? { job: "mini_hw6", code: "reading", view: { title: "homework_check", pages: [], presses: [] }, digest: "0".repeat(64), base: "", content: {}, recipient: "", saw: {} }
      : draft(recObj, mode === "fresh" ? "r2" : "r1");
    return { view: a.view, example: false, answer: a };
  };
  b.page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [recObj]: "r2" } });

  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  mode = "reading";
  const w = t.job.give({ do: "write_record", student: VEGA, day: TODAY, text: { lesson_memo: "hello" }, saw: { [recObj]: "r1" } });
  expect(w).not.toBe("");
  await until(() => t.job.said?.how === "kept");
  clock.ms += 11_000;
  await t.job.ask();

  expect(t.job.heldForApproval(recObj)).toBe("not_read_again_yet");
  expect(t.job.heldWord()).toBe("not_read_again_yet");
  expect(t.stand().keys.some((k) => k.id === "read_again")).toBe(true);
  expect(t.says()).toContain("Not read again yet");

  mode = "fresh";
  expect(t.press("stand:read_again")).toBe("");
  await until(() => t.job.heldForApproval(recObj) === "");
  b.desk.close();
});

// ---- Point 10 ----
test("Point 10: a correction has its 6 seconds counted from when the reason is given; take_mine too", async () => {
  const clock = fakeMomentClock();
  try {
    // 1. Correction counts 6s from given reason.
    {
      const sent: Press[] = [];
      const b = await bench({ faces: [miniFace], kinds: [miniJob] });
      b.page.job = async () => { const a = draft(OBJ_A, "r2", { content: { state: "checked" } }); return { view: a.view, example: false, answer: a }; };
      b.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r3" } }; };
      const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
      const tap = t.job.give(pressHw(HOMEWORK.vega, "r2"), { is: "correction", was: "checked", now: "hw_grade_4" }, undefined, undefined, undefined, { moment: true });
      expect(tap).not.toBe("");
      // Wait 4s before giving reason: nothing sent, no moment timer yet.
      clock.advance(4_000);
      await wait(15);
      expect(sent).toHaveLength(0);
      expect(clock.pendingCount).toBe(0);
      // Give reason: 6s moment starts NOW.
      expect(t.press("why:changed_mind")).toBe("");
      expect(b.desk.outbox.inMoment(tap)).toBe(true);
      clock.advance(5_000);
      await wait(15);
      expect(sent).toHaveLength(0);
      expect(t.job.takeBack()).toBe(true);
      b.desk.close();
    }

    // 2. Take back at +5s after reason sends nothing; letting it reach +6s sends once; take_mine also gets 6s.
    {
      const sent: Press[] = [];
      const b = await bench({ faces: [miniFace], kinds: [miniJob] });
      b.page.job = async () => { const a = draft(OBJ_A, "r1"); return { view: a.view, example: false, answer: a }; };
      b.page.press = async (p) => {
        sent.push(p);
        if (sent.length === 1) {
          return {
            is: "question", tap: p.tap, code: "changed_since",
            now: [{ object: OBJ_A, revision: "r2", label: "checked", at: "2027-01-11T09:30:00Z", device: "phone" }],
            choices: ["keep_theirs", "take_mine", "look"],
          };
        }
        return { is: "kept", tap: p.tap, again: false, seq: 2, revisions: { [OBJ_A]: "r3" } };
      };
      const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
      t.job.give(pressHw(HOMEWORK.vega, "r1"), undefined, undefined, undefined, undefined, { moment: true });
      clock.advance(MOMENT_MS);
      await until(() => t.stand().is === "changed");

      // Take mine asks correction reason, then waits 6s from given reason.
      t.job.settle("take_mine");
      expect(b.desk.why?.is).toBe("correction");
      expect(t.press("why:new_fact")).toBe("");
      clock.advance(5_000);
      await wait(15);
      expect(sent).toHaveLength(1);
      expect(b.desk.outbox.inMoment(t.job.tap)).toBe(true);
      clock.advance(1_000);
      await until(() => sent.length === 2);
      expect(sent[1]).toMatchObject({ do: "check_homework", correction: "new_fact", saw: { [OBJ_A]: "r2" } });
      b.desk.close();
    }
  } finally {
    clock.restore();
  }
});

// ---- Point 11 ----
test("Point 11: Not here replaces an unsent waiting grade; when grade was perhaps sent, Not here waits for its answer", async () => {
  const clock = fakeMomentClock();
  try {
    // Sub-case A: grade waits in 6s moment -> Not here replaces it (grade never sent).
    {
      const sent: Press[] = [];
      const b = await bench({ faces: [miniFace], kinds: [miniJob] });
      const hwKey = b.desk.pupils().find((p) => p.key === VEGA)!.rest.find((r) => r.part === "homework" && r.day <= TODAY)!.key;
      const hwObj = `homework:${hwKey}`;
      b.page.job = async () => { const a = draft(hwObj, "r1"); return { view: a.view, example: false, answer: a }; };
      b.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: {} }; };
      b.page.outbox = async (batch) => { sent.push(...batch); return batch.map((p) => ({ is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: {} })); };
      const t = await b.tool(VEGA, { student: VEGA, homework: hwKey, day: TODAY });
      const gTap = t.job.give(pressHw(hwKey, "r1"), undefined, undefined, undefined, undefined, { moment: true });
      expect(b.desk.outbox.inMoment(gTap)).toBe(true);

      const vega = b.desk.pupils().find((p) => p.key === VEGA)!;
      b.desk.notHere(vega, "ill");
      await until(() => sent.length === 1);
      clock.advance(MOMENT_MS);
      await wait(20);
      expect(sent.map((p) => p.do)).toEqual(["not_here"]);
      expect(t.job.ownsTap(gTap)).toBe(false);
      b.desk.close();
    }

    // Sub-case B: grade was perhaps sent (answered `not_kept`) -> Not here waits for its answer, never in same batch.
    {
      const batches: Press[][] = [];
      let answerGrade = false;
      const b = await bench({ faces: [miniFace], kinds: [miniJob] });
      const hwKey = b.desk.pupils().find((p) => p.key === VEGA)!.rest.find((r) => r.part === "homework" && r.day <= TODAY)!.key;
      const hwObj = `homework:${hwKey}`;
      const startRev = b.desk.revisionOf(hwObj);
      b.page.job = async () => { const a = draft(hwObj, startRev); return { view: a.view, example: false, answer: a }; };
      const handle = (p: Press): PressAnswer => {
        if (p.do === "check_homework" && !answerGrade) return { is: "not_kept", tap: p.tap, retry_after_s: 30 };
        return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [hwObj]: p.do === "check_homework" ? "r2" : "r3" } };
      };
      b.page.press = async (p) => { batches.push([p]); return handle(p); };
      b.page.outbox = async (batch) => { batches.push([...batch]); return batch.map(handle); };

      const t = await b.tool(VEGA, { student: VEGA, homework: hwKey, day: TODAY });
      t.job.give(pressHw(hwKey, startRev));
      await until(() => batches.length === 1);
      // Grade was perhaps sent (got not_kept). Press Not here now.
      const vega = b.desk.pupils().find((p) => p.key === VEGA)!;
      b.desk.notHere(vega, "ill");
      b.desk.outbox.wake();
      await until(() => batches.length === 2);
      // Batch 2 must contain ONLY check_homework, NOT not_here!
      expect(batches[1]!.map((p) => p.do)).toEqual(["check_homework"]);
      // Let the not_kept answer settle, then answer grade `kept`: not_here goes next with updated saw!
      await wait(10);
      answerGrade = true;
      b.desk.outbox.wake();
      await until(() => batches.some((bt) => bt.some((p) => p.do === "not_here")));
      const nh = batches.flat().find((p) => p.do === "not_here")!;
      expect(nh.saw[hwObj]).toBe("r2");
      b.desk.close();
    }
  } finally {
    clock.restore();
  }
});

// ---- Property test: 300 random runs, up to 12 acts, 3 pupils ----
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1_664_525 + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

test("Property test: 300 random runs of up to 12 acts on 3 pupils, including a shared exam", async () => {
  const clock = fakeMomentClock();
  const PUPIL_LIST = [VEGA, MIRA, ALTAIR] as const;
  const EXAM_KEY = "ex-prop-hw6";
  const EXAM_OBJ = `paper:${EXAM_KEY}`;
  const examInput = z.object({ paper: z.string(), day: z.string() });
  const examFacts = z.object({ paper: objectOf({ state: z.string() }) });
  const examEdits = z.object({});
  const examFx: Fixture<z.infer<typeof examInput>, z.infer<typeof examFacts>, z.infer<typeof examEdits>> = {
    input: { paper: EXAM_KEY, day: TODAY },
    facts: { paper: { key: EXAM_KEY, revision: "r1", props: { state: "printed" } } },
    edits: {}, stops: [], ends: "kept",
  };
  const miniExamJob = makeJob({
    id: "mini_exam_prop" as JobKindId, input: examInput, facts: examFacts, edits: examEdits,
    reads: () => [],
    derive: (i) => ({ subject: i.paper, student: "", thing: i.paper, day: i.day, recipient: "", base: "", decisions: [], sittings: [], content: {}, stops: [] }),
    effects: [],
    view: (_d, size) => show(size, "marks", [{ is: "text", word: "homework", text: "exam" }], []),
    press: (i) => ({ do: "mark_paper", papers: [i.paper], on: i.day, items_total: 5, wrong: [], sees: [`paper:${i.paper}`] }),
    fixtures: { ok: examFx, refused: { ...examFx, ends: "stopped" }, drift: { ...examFx, ends: "question" }, unverified: { ...examFx, ends: "not_kept" } },
  });
  const miniExamFace: Face = { kind: "mini_exam_prop", waits: () => false, input: (_p, _r, day) => ({ paper: EXAM_KEY, day }) };
  const ACTS = ["grade", "another_grade", "take_back", "not_here", "mark_exam", "mark_exam_again", "take_back_exam", "line_gone", "line_back", "reload", "page_left", "time_passes"] as const;

  try {
    for (let seed = 1; seed <= 300; seed++) {
      const rand = rng(seed);
      const actCount = 1 + Math.floor(rand() * 14);
      const device = madeUpDevice();
      const baseBoard = inventedBoard();
      // Give every pupil a due homework on the board so all 3 pupils support check_homework + not_here.
      const hwByPupil: Record<string, string> = {};
      for (const pKey of PUPIL_LIST) {
        const existing = baseBoard.rows["1"].find((r) => r.part === "homework" && r.student === pKey && r.day <= TODAY);
        if (existing) hwByPupil[pKey] = existing.key;
        else {
          const key = `hw-prop-${pKey}`;
          baseBoard.rows["1"].push({ part: "homework", student: pKey, key, revision: "r1", about: "", label: "HW", state: "given", kind: "", day: TODAY, n: 1, text: "", early: 0, copied: 0, was: "" });
          hwByPupil[pKey] = key;
        }
      }

      const page = new InventedClass(baseBoard, exampleOf, undefined, [miniJob, miniExamJob]);
      const storeByTap = new Map<string, Press>();
      const appliedOrder: Press[] = [];
      const revs = new Map<string, string>([[EXAM_OBJ, "r1"]]);
      for (const r of baseBoard.rows["1"]) {
        if (r.part === "homework") revs.set(`homework:${r.key}`, r.revision);
        if (r.part === "record") revs.set(`lesson_record:${r.key}`, r.revision);
      }
      let revSeq = 1;
      const revOf = (obj: string): string => revs.get(obj) ?? "";
      const lastWordByObj = new Map<string, string[]>(); // obj -> stack of words pushed for active/committed taps
      const wordOfTap = new Map<string, { word: string; objects: string[] }>();
      const expectedTaps = new Set<string>();
      const activeTapByPupil = new Map<string, string>(); // tap currently waiting unsent on pupil homework
      const activeExamTapByPupil = new Map<string, string>(); // tap currently waiting unsent on shared exam per pupil
      const lastExamWordByPupil = new Map<string, string[]>(); // pupil -> stack of exam words
      const examPupilOfTap = new Map<string, string>(); // tap -> pupil
      const forbiddenTaps = new Set<string>(); // taps taken back or replaced

      const pushWord = (tap: string, word: string, objects: string[]) => {
        wordOfTap.set(tap, { word, objects });
        for (const obj of objects) {
          const st = lastWordByObj.get(obj) ?? [];
          st.push(word);
          lastWordByObj.set(obj, st);
        }
      };
      const undoWord = (tap: string) => {
        const info = wordOfTap.get(tap);
        if (!info) return;
        wordOfTap.delete(tap);
        for (const obj of info.objects) {
          const st = lastWordByObj.get(obj);
          if (st && st.at(-1) === info.word) st.pop();
        }
      };
      const pushExamWord = (tap: string, pKey: string, word: string) => {
        examPupilOfTap.set(tap, pKey);
        wordOfTap.set(tap, { word, objects: [] });
        const st = lastExamWordByPupil.get(pKey) ?? [];
        st.push(word);
        lastExamWordByPupil.set(pKey, st);
      };
      const undoExamWord = (tap: string) => {
        const pKey = examPupilOfTap.get(tap);
        const info = wordOfTap.get(tap);
        if (!pKey || !info) return;
        wordOfTap.delete(tap);
        examPupilOfTap.delete(tap);
        const st = lastExamWordByPupil.get(pKey);
        if (st && st.at(-1) === info.word) st.pop();
      };

      const apply = (p: Press): PressAnswer => {
        if (page.line.away) throw new Error("away");
        if (storeByTap.has(p.tap)) {
          return { is: "kept", tap: p.tap, again: true, seq: storeByTap.size, revisions: {} };
        }
        for (const [obj, r] of Object.entries(p.saw)) {
          if (r && revOf(obj) !== r) {
            return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: obj, revision: revOf(obj), label: "checked", at: "2027-01-11T09:30:00Z", device: "pc" }], choices: ["keep_theirs", "take_mine", "look"] };
          }
        }
        storeByTap.set(p.tap, p);
        appliedOrder.push(p);
        const outRevs: Record<string, string> = {};
        for (const obj of Object.keys(p.saw)) {
          const next = `r${++revSeq}`;
          revs.set(obj, next);
          outRevs[obj] = next;
          // Keep the mock server's board in sync so a reload reads the store's current revisions.
          if (obj.startsWith("homework:")) {
            const k = obj.slice("homework:".length);
            const row = baseBoard.rows["1"].find((r) => r.part === "homework" && r.key === k);
            if (row) row.revision = next;
          } else if (obj.startsWith("lesson_record:")) {
            const k = obj.slice("lesson_record:".length);
            const row = baseBoard.rows["1"].find((r) => r.part === "record" && r.key === k);
            if (row) row.revision = next;
            else baseBoard.rows["1"].push({ part: "record", student: k.split("|")[0]!, key: k, revision: next, about: "", label: TODAY, state: "draft", kind: "N", day: TODAY, n: 1, text: "ill", early: 0, copied: 0, was: "" });
          }
        }
        return { is: "kept", tap: p.tap, again: false, seq: storeByTap.size, revisions: outRevs };
      };
      page.job = async (kind, ask) => {
        if (kind === "mini_exam_prop") {
          const a = draft(EXAM_OBJ, revOf(EXAM_OBJ));
          return { view: a.view, example: false, answer: a };
        }
        const hw = String(ask?.input["homework"] ?? "");
        const a = draft(`homework:${hw}`, revOf(`homework:${hw}`));
        return { view: a.view, example: false, answer: a };
      };
      page.press = async (p) => apply(p);
      page.outbox = async (batch) => {
        const keptSoFar: KeptPress[] = [];
        return batch.map((raw) => {
          const p = afterKept(raw, keptSoFar);
          const a = apply(p);
          if (a.is === "kept") keptSoFar.push({ press: raw, revisions: a.revisions });
          return a;
        });
      };

      let b = await bench({ faces: [miniFace, miniExamFace], kinds: [miniJob, miniExamJob], page, device });
      const trace: string[] = [];

      const syncSent = () => {
        for (const [pKey, tap] of activeTapByPupil) {
          if (!b.desk.outbox.canCancel(tap)) activeTapByPupil.delete(pKey);
        }
        for (const [pKey, tap] of activeExamTapByPupil) {
          if (!b.desk.outbox.canCancel(tap)) activeExamTapByPupil.delete(pKey);
        }
      };

      try {
        for (let step = 0; step < actCount; step++) {
          const act = ACTS[Math.floor(rand() * ACTS.length)]!;
          const pKey = PUPIL_LIST[Math.floor(rand() * PUPIL_LIST.length)]!;
          const hwKey = hwByPupil[pKey]!;
          const hwObj = `homework:${hwKey}`;
          const recObj = `lesson_record:${recordKey(pKey, TODAY)}`;
          syncSent();
          trace.push(`${act}(${pKey})`);

          if (act === "grade" || act === "another_grade") {
            const grade = act === "grade" ? "4" : String(1 + Math.floor(rand() * 3));
            const t = await b.tool(pKey, { student: pKey, homework: hwKey, day: TODAY });
            const prevTap = activeTapByPupil.get(pKey);
            const canRep = prevTap ? b.desk.outbox.canCancel(prevTap) : false;
            const tap = t.job.give(pressHw(hwKey, revOf(hwObj), { grade }), undefined, undefined, undefined, undefined, { moment: true });
            if (tap) {
              if (prevTap && canRep && !storeByTap.has(prevTap) && !b.desk.outbox.waiting.some((w) => w.tap === prevTap)) {
                expectedTaps.delete(prevTap);
                forbiddenTaps.add(prevTap);
                undoWord(prevTap);
              }
              expectedTaps.add(tap);
              activeTapByPupil.set(pKey, tap);
              pushWord(tap, `hw:${grade}`, [hwObj]);
            }
          } else if (act === "take_back") {
            const t = await b.tool(pKey, { student: pKey, homework: hwKey, day: TODAY });
            const prevTap = activeTapByPupil.get(pKey);
            if (t.job.takeBack() && prevTap) {
              expectedTaps.delete(prevTap);
              forbiddenTaps.add(prevTap);
              undoWord(prevTap);
              activeTapByPupil.delete(pKey);
            }
          } else if (act === "mark_exam" || act === "mark_exam_again") {
            const wrongNo = act === "mark_exam" ? 1 : 2 + Math.floor(rand() * 3);
            const examJob = (await b.desk.openJob("mini_exam_prop", EXAM_KEY, { paper: EXAM_KEY, day: TODAY }))!;
            syncSent();
            const prevTap = activeExamTapByPupil.get(pKey);
            const canRep = prevTap ? b.desk.outbox.canCancel(prevTap) : false;
            const tap = examJob.give({
              do: "mark_paper", papers: [EXAM_KEY], student: pKey, on: TODAY, items_total: 5,
              wrong: [{ number: wrongNo, blank: false }], saw: { [EXAM_OBJ]: revOf(EXAM_OBJ) },
            }, undefined, undefined, undefined, undefined, { moment: true });
            if (tap) {
              if (prevTap && canRep && !storeByTap.has(prevTap) && !b.desk.outbox.waiting.some((w) => w.tap === prevTap)) {
                expectedTaps.delete(prevTap);
                forbiddenTaps.add(prevTap);
                undoExamWord(prevTap);
              }
              expectedTaps.add(tap);
              activeExamTapByPupil.set(pKey, tap);
              pushExamWord(tap, pKey, `exam:${wrongNo}`);
            }
          } else if (act === "take_back_exam") {
            const examJob = (await b.desk.openJob("mini_exam_prop", EXAM_KEY, { paper: EXAM_KEY, day: TODAY }))!;
            const candidate = examJob.momentObjects().reverse().find((m) => b.desk.outbox.canCancel(m.tap))?.tap;
            if (examJob.takeBack() && candidate) {
              expectedTaps.delete(candidate);
              forbiddenTaps.add(candidate);
              const takenPupil = examPupilOfTap.get(candidate);
              undoExamWord(candidate);
              if (takenPupil && activeExamTapByPupil.get(takenPupil) === candidate) activeExamTapByPupil.delete(takenPupil);
            }
          } else if (act === "not_here") {
            const prevTap = activeTapByPupil.get(pKey);
            const canRep = prevTap ? b.desk.outbox.canCancel(prevTap) : false;
            const pupil = b.desk.pupils().find((p) => p.key === pKey);
            if (pupil) {
              const beforeTaps = new Set(b.desk.outbox.waiting.map((w) => w.tap));
              b.desk.notHere(pupil, "ill");
              const newTap = b.desk.outbox.waiting.find((w) => !beforeTaps.has(w.tap))?.tap;
              if (prevTap && canRep && !storeByTap.has(prevTap) && !b.desk.outbox.waiting.some((w) => w.tap === prevTap)) {
                expectedTaps.delete(prevTap);
                forbiddenTaps.add(prevTap);
                undoWord(prevTap);
                activeTapByPupil.delete(pKey);
              }
              if (newTap) {
                expectedTaps.add(newTap);
                pushWord(newTap, "not_here", [hwObj, recObj]);
              }
            }
          } else if (act === "line_gone") {
            page.setLine({ away: true });
            b.desk.outbox.lost();
          } else if (act === "line_back") {
            page.setLine({ away: false });
            b.desk.outbox.wake();
            await wait(10);
          } else if (act === "reload") {
            await wait(5);
            b.desk.close();
            b = await bench({ faces: [miniFace, miniExamFace], kinds: [miniJob, miniExamJob], page, device });
            activeTapByPupil.clear();
            activeExamTapByPupil.clear();
          } else if (act === "page_left") {
            (b.desk.outbox.releaseAllMoments as (k?: boolean) => void)(true);
            await wait(10);
            syncSent();
          } else if (act === "time_passes") {
            clock.advance(MOMENT_MS + 100);
            await wait(10);
            syncSent();
          }
        }

        // Bring line back and let all moments expire so queue drains.
        page.setLine({ away: false });
        clock.advance(MOMENT_MS + 1000);
        b.desk.outbox.wake();
        await until(() => b.desk.outbox.count === 0, `seed=${seed} queue did not drain`);

        // Assertions:
        for (const tap of forbiddenTaps) {
          expect(storeByTap.has(tap), `seed=${seed} forbidden tap ${tap} in store; trace=${trace.join(",")}`).toBe(false);
        }
        for (const tap of expectedTaps) {
          expect(storeByTap.has(tap), `seed=${seed} expected tap ${tap} missing from store; trace=${trace.join(",")}`).toBe(true);
        }
        // Each tap in store applied exactly once.
        expect(appliedOrder.length, `seed=${seed} duplicate store application`).toBe(storeByTap.size);
        // Last word on each object equals his last non-taken-back word.
        const actualLastByObj = new Map<string, string>();
        const actualLastExamByPupil = new Map<string, string>();
        for (const p of appliedOrder) {
          if (p.do === "mark_paper" && p.student) {
            actualLastExamByPupil.set(p.student, `exam:${p.wrong[0]?.number ?? 0}`);
            continue;
          }
          const w = p.do === "check_homework" ? `hw:${p.grade}` : p.do === "not_here" ? "not_here" : p.do;
          for (const obj of Object.keys(p.saw)) actualLastByObj.set(obj, w);
        }
        for (const [obj, stack] of lastWordByObj) {
          const expectedLast = stack.at(-1);
          if (expectedLast !== undefined) {
            expect(actualLastByObj.get(obj), `seed=${seed} object ${obj} last word mismatch; trace=${trace.join(",")}`).toBe(expectedLast);
          }
        }
        for (const [pKey, stack] of lastExamWordByPupil) {
          const expectedLast = stack.at(-1);
          if (expectedLast !== undefined) {
            expect(actualLastExamByPupil.get(pKey), `seed=${seed} exam pupil ${pKey} last word mismatch; trace=${trace.join(",")}`).toBe(expectedLast);
          }
        }
        expect(b.desk.outbox.count, `seed=${seed} queue not empty`).toBe(0);
      } catch (e) {
        console.error(`PROPERTY TEST FAILED seed=${seed} trace=${trace.join(",")}`);
        throw e;
      } finally {
        b.desk.close();
      }
    }
  } finally {
    clock.restore();
  }
}, 30_000);
