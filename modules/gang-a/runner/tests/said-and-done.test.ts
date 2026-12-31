/**
 * K47: what the screen says of an effect is what the runner does.
 * Uses the real service and real runner over one store and the false `edu-ops` (`Both`).
 * Every kind in `EFFECT_KINDS` is exercised through cases a-f under one shared law.
 */
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { EXAM, itemKey, PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { reportForm } from "../../contract/invented/report.ts";
import { effectKey, paperKey, recordKey, storeRef, studentBookKey } from "../../contract/keys.ts";
import { event, type EffectLine, type JobAnswer, type PressAnswer } from "../../contract/messages/api.ts";
import { EFFECT_KINDS, type EffectKind } from "../../contract/vocabulary.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { Both, JUDGED } from "./both.ts";
import { DOES, row } from "./presses.ts";

setDefaultTimeout(5_000);

const open: Both[] = [];
const streams: AbortController[] = [];
afterEach(async () => {
  for (const s of streams.splice(0)) s.abort();
  for (const b of open.splice(0)) await b.close();
});
afterAll(sweep);

const VEGA = { student: PUPILS.vega.key, day: TODAY };
const MIRA = { student: PUPILS.mira.key, day: TODAY };
const DENEB_REPORT = studentBookKey(PUPILS.deneb.key, "ZZ02");
const AT_VEGA = `${PUPILS.vega.lms}|${TODAY}`;
const RECORD_VEGA = `lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`;

type CaseId = "a" | "b" | "c" | "d" | "e_found" | "e_absent" | "f";

/** What the page last heard of the press or its effect. */
interface Said {
  source: "press" | "board";
  state: string;
  code: string;
  ask: EffectLine["ask"] | "none";
}

/** Tracks every `effect` event sent by the service to an open page stream, surviving restarts. */
class PageWatcher {
  readonly lines = new Map<string, EffectLine>();
  #ctl: AbortController | null = null;
  #read: Promise<void> = Promise.resolve();
  constructor(readonly b: Both) {}
  async start(): Promise<void> {
    this.stop();
    const ctl = new AbortController();
    this.#ctl = ctl;
    streams.push(ctl);
    const r = await fetch(`http://gang-a/api/events?part=1&day=${TODAY}`, {
      unix: this.b.settings.socket,
      signal: ctl.signal,
      headers: { "tailscale-user-login": "teacher@tailnet.invalid" },
    } as RequestInit);
    if (r.status !== 200 || !r.body) throw new Error(`events: ${r.status}`);
    const dec = new TextDecoder();
    const first = Promise.withResolvers<void>();
    let seenFirst = false;
    this.#read = (async () => {
      let buf = "";
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true });
        for (let end = buf.indexOf("\n\n"); end >= 0; end = buf.indexOf("\n\n")) {
          const data = buf.slice(0, end).split("\n").find((l) => l.startsWith("data: "));
          buf = buf.slice(end + 2);
          if (!data) continue;
          const ev = event.safeParse(JSON.parse(data.slice(6)));
          if (!ev.success) continue;
          if (ev.data.is === "effect") this.lines.set(ev.data.line.effect, ev.data.line);
          if (ev.data.is === "board") {
            for (const line of ev.data.board.effects) this.lines.set(line.effect, line);
            if (!seenFirst) { seenFirst = true; first.resolve(); }
          }
        }
      }
    })().catch(() => { if (!seenFirst) first.resolve(); });
    await first.promise;
  }
  stop(): void {
    this.#ctl?.abort();
    this.#ctl = null;
  }
  get done(): Promise<void> {
    return this.#read;
  }
}

/** Counts acting outside calls for `kind` (reads do not count). `drive` passes `--kind`, not `--approve=`. */
function outsideCalls(b: Both, kind: EffectKind): number {
  if (kind === "drive") return b.asked.filter((a) => a[0] === "--kind").length;
  return b.ran(DOES[kind]);
}

function saidOf(tap: string, pressAnswer: PressAnswer, watcher: PageWatcher): Said {
  const line = watcher.lines.get(effectKey(tap));
  if (line) {
    return { source: "board", state: line.state, code: line.code, ask: line.ask };
  }
  if (pressAnswer.is === "refused") return { source: "press", state: "refused", code: pressAnswer.code, ask: "none" };
  if (pressAnswer.is === "not_kept") return { source: "press", state: "not_kept", code: "not_kept", ask: "none" };
  if (pressAnswer.is === "aside") return { source: "press", state: "aside", code: pressAnswer.code, ask: "happened" };
  if (pressAnswer.is === "question") return { source: "press", state: "question", code: pressAnswer.code, ask: "happened" };
  return { source: "press", state: "kept", code: "", ask: "nothing" };
}

/** One law for every kind and every case; prints kind, case, S and N when it breaks. */
function checkLaw(kind: EffectKind, caseId: CaseId, s: Said, n: number, deeds: number, expected = 1, phase = ""): void {
  const fmt = `kind=${kind} case=${caseId}${phase ? ` (${phase})` : ""} S=${JSON.stringify(s)} N=${n} deeds=${deeds}`;
  const fail = (why: string): never => {
    console.error(`LAW BROKEN: ${why} | ${fmt}`);
    throw new Error(`${why} | ${fmt}`);
  };
  if (n > expected) fail(`N > ${expected}`);
  const saysNo = ["refused", "not_kept", "cancelled", "replaced"].includes(s.state);
  const saysDone = s.state === "confirmed";
  const saysUnclear = s.state === "uncertain" || s.state === "aside" || s.state === "question" || (s.ask !== "nothing" && s.ask !== "none");
  // A call that the other side turned down went out and did nothing: then "refused" is true. The answer of the press itself is said before any call.
  // Every case waits ten minutes of the house's clock and more: what was called kept has gone out by then, or he is asked.
  if (!saysNo && !saysDone && !saysUnclear) fail("S says kept or on its way after ten minutes");
  if (saysNo && deeds !== 0) fail("S says refused/not sent/not kept but it was done");
  if (saysNo && s.source === "press" && n !== 0) fail("the press was answered refused/not kept but N !== 0");
  if (saysDone && n !== expected) fail(`S says confirmed but N !== ${expected}`);
  if (saysUnclear && n > expected) fail(`S says unclear/asks him but N > ${expected}`);
}

interface Prepared {
  view: JobAnswer;
  /** Opens a fresh view for a second press after refusal. */
  again: () => Promise<JobAnswer>;
  /** Extra fields for `b.send` when pressing. */
  extra?: object;
}

/** Prepares each kind over the real service and store so `b.send(p.view, tap)` produces a valid effect press. */
const SETUP: Record<EffectKind, (b: Both, tag: string) => Promise<Prepared>> = {
  daily_record: async (b, tag) => {
    b.world.rows[AT_VEGA] = {};
    const w = await b.press({
      do: "write_record",
      tap: `tap-${tag}-w`,
      student: PUPILS.vega.key,
      day: TODAY,
      text: { progress: "Common divisors", homework: "- step 1", lesson_memo: "Quiet", attendance: "Y" },
    }, [RECORD_VEGA]);
    expect(w.is).toBe("kept");
    const open = () => b.record(VEGA, `tap-${tag}-fill`);
    return { view: await open(), again: () => b.view("daily_record", VEGA) };
  },
  study_report: async (b) => {
    b.tests = [];
    b.world.rows[AT_VEGA] = { ...row };
    const open = () => b.view("study_report", VEGA, { total: "A" });
    return { view: await open(), again: open };
  },
  alimtalk: async (b) => {
    b.tests = [];
    b.world.rows[AT_VEGA] = { ...row };
    b.world.reports[AT_VEGA] = reportForm(PUPILS.vega.lms, row, "A");
    const open = () => b.view("alimtalk", VEGA, {});
    return { view: await open(), again: open };
  },
  clinic: async (b, tag) => {
    const paper = paperKey(`tap-${tag}-c`);
    const c = await b.press({
      do: "choose_clinic",
      tap: `tap-${tag}-c`,
      decided: JUDGED,
      student: PUPILS.mira.key,
      kind: "similar_items",
      occasion: "book_or_lesson",
      title: "Clinic S",
      sources: [SITTINGS.mira_mid],
      items: [],
      types: ["900000003001"],
      per_type: 1,
      dropped: [],
      on: TODAY,
    });
    expect(c.is).toBe("kept");
    const open = () => b.view("clinic", { ...MIRA, paper }, { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } });
    return { view: await open(), again: open };
  },
  print: async (b, tag) => {
    const paper = paperKey(`tap-${tag}-p`);
    const c = await b.press({
      do: "choose_clinic",
      tap: `tap-${tag}-p`,
      decided: { ...JUDGED, options: ["2 items"] },
      student: PUPILS.mira.key,
      kind: "similar_items",
      occasion: "weak_concept",
      title: "Print S",
      sources: [SITTINGS.mira_mid],
      items: [14, 11].map(itemKey),
      types: [],
      dropped: [],
      on: TODAY,
    });
    expect(c.is).toBe("kept");
    const open = () => b.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: paper, paper }, { printer: "bench" });
    return { view: await open(), again: open };
  },
  cism: async (b, tag) => {
    const fields = ["i_1", "s_1"].map((field) => ({ field, before: "", proposal: "", text: `Text of ${field}`, evidence: [recordKey(PUPILS.vega.key, TODAY)] }));
    const w = await b.press({ do: "write_cism", tap: `tap-${tag}-w`, week: TODAY, fields }, [`cism_week:t-1|${TODAY}`]);
    expect(w.is).toBe("kept");
    const open = () => b.view("cism", { teacher: "t-1", week: TODAY }, { texts: {} });
    return { view: await open(), again: open };
  },
  exam_paper: async (b, tag) => {
    const forms = b.store.write({
      request_id: `seed-item-forms-${tag}`,
      actions: [21, 22, 23].map((n, i) => ({
        request_id: String(i + 1),
        action_type: "record_item",
        parameters: { this: storeRef("item", itemKey(n)), label: `ZZ item ${n}`, written: false, form: "obj" },
      })),
    }, b.utc);
    expect(forms.ok).toBe(true);
    const s = await b.press({
      do: "set_exam_slot",
      tap: `tap-${tag}-s`,
      paper: EXAM,
      number: 3,
      candidates: [itemKey(23)],
      item: itemKey(23),
      meant_to_catch: "Takes one for a prime number",
      expected_percent: 50,
    }, [`exam_slot:${EXAM}|3`, `paper:${EXAM}`]);
    expect(s.is).toBe("kept");
    const c = await b.press({
      do: "choose_exam_items",
      tap: `tap-${tag}-i`,
      decided: { ...JUDGED, options: ["3"] },
      paper: EXAM,
      items: [21, 22, 23].map(itemKey),
    }, [`paper:${EXAM}`]);
    expect(c.is).toBe("kept");
    const open = () => b.view("exam_paper", { paper: EXAM, day: TODAY, group: "M1" }, { as: "paper" });
    return { view: await open(), again: open };
  },
  exam_assign: async (b, tag) => {
    const s = await b.press({
      do: "set_exam_slot",
      tap: `tap-${tag}-s`,
      paper: EXAM,
      number: 3,
      candidates: [itemKey(23)],
      item: itemKey(23),
      meant_to_catch: "Takes one for a prime number",
      expected_percent: 50,
    }, [`exam_slot:${EXAM}|3`, `paper:${EXAM}`]);
    expect(s.is).toBe("kept");
    const c = await b.press({
      do: "choose_exam_items",
      tap: `tap-${tag}-i`,
      decided: { ...JUDGED, options: ["3"] },
      paper: EXAM,
      items: [21, 22, 23].map(itemKey),
    }, [`paper:${EXAM}`]);
    expect(c.is).toBe("kept");
    // No press assigns an LMS paper number yet; seed `on_lms` like `OPENED` so the real HTTP view/press runs.
    const moved = b.store.write({
      request_id: `seed-on-lms-${tag}`,
      actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: storeRef("paper", EXAM), state: "on_lms", lms_paper_no: "940000000001" } }],
    }, b.utc);
    expect(moved.ok).toBe(true);
    const assign = {
      name: "Winter review M1",
      items: 3,
      minutes: 50,
      start: "2027-01-25 18:00",
      end: "2027-01-25 19:00",
      targets: [{ studentName: PUPILS.vega.name, studentKey: PUPILS.vega.lms, gradeNo: "7", clsNo: "1" }],
    };
    const open = () => b.view("exam_paper", { paper: EXAM, day: TODAY, group: "M1" }, { as: "paper", assign });
    return { view: await open(), again: open };
  },
  drive: async (b, tag) => {
    const noted = b.store.write({
      request_id: `seed-book-no-${tag}`,
      actions: [{ request_id: "1", action_type: "note_book_no", parameters: { this: storeRef("student_book", DENEB_REPORT), book_no: "900000002002" } }],
    }, b.utc);
    expect(noted.ok).toBe(true);
    const g = await b.press({
      do: "move_book_report",
      tap: `tap-${tag}-g`,
      book_report: DENEB_REPORT,
      state: "go_on",
      on: TODAY,
      gaps: ["ZZ02|10|1"],
    }, [`book_report:${DENEB_REPORT}`]);
    expect(g.is).toBe("kept");
    const open = () => b.view("book_report", { student: PUPILS.deneb.key, day: TODAY, report: DENEB_REPORT });
    return { view: await open(), again: open };
  },
};

function commandMode(kind: EffectKind, mode: string): string {
  return kind === "drive" ? `drive=${mode}` : `${DOES[kind]}=${mode}`;
}

async function openHouse(): Promise<{ b: Both; watcher: PageWatcher }> {
  const b = new Both();
  open.push(b);
  await b.open();
  const watcher = new PageWatcher(b);
  await watcher.start();
  return { b, watcher };
}

async function restartBoth(b: Both, watcher: PageWatcher): Promise<PageWatcher> {
  watcher.stop();
  await b.halt();
  await b.service.stop();
  await b.serve();
  await b.until("service is back after restart", async () => (await b.board()).store === "here");
  await b.run();
  await watcher.start();
  return watcher;
}

/** Lets an already-sent final effect line finish arriving on the SSE stream, without advancing the clock or hiding a stuck effect. */
async function drainLine(b: Both, tap: string, watcher: PageWatcher): Promise<void> {
  if (!b.store.m.get("effect", effectKey(tap))) return;
  const e = b.effect(tap);
  if (e.state !== "confirmed" && e.state !== "refused" && !e.askHim) return;
  await b.until("page receives final effect line", () => {
    const l = watcher.lines.get(effectKey(tap));
    return Boolean(l && (l.state === "confirmed" || l.state === "refused" || l.ask !== "nothing"));
  }, 500).catch(() => {});
}

async function waitSettled(b: Both, tap: string, watcher: PageWatcher, seconds = 600): Promise<void> {
  const lineFinal = (): boolean => {
    const l = watcher.lines.get(effectKey(tap));
    return Boolean(l && (l.state === "confirmed" || l.state === "refused" || l.ask !== "nothing"));
  };
  await b.live(seconds, () => {
    if (lineFinal()) return true;
    const obj = b.store.m.get("effect", effectKey(tap));
    if (!obj) return false;
    const e = b.effect(tap);
    return e.state === "confirmed" || e.state === "refused" || e.askHim;
  });
  if (b.store.m.get("effect", effectKey(tap))) {
    await b.until("page receives final effect line", lineFinal, 500).catch(() => {});
  }
}

/** Verifies the second press after a clean refusal produces exactly one deed. */
async function checkSecondPressAfterRefused(
  b: Both,
  kind: EffectKind,
  caseId: CaseId,
  prep: Prepared,
  watcher: PageWatcher,
  tap2: string,
): Promise<void> {
  b.mode = "ok";
  b.store.now = "here";
  const v2 = await prep.again();
  if (v2.code || v2.view.presses[0]?.off) return;
  const before = outsideCalls(b, kind);
  const deedsBefore = b.happened;
  const a2 = await b.send(v2, tap2, prep.extra);
  await waitSettled(b, tap2, watcher, 600);
  const s2 = saidOf(tap2, a2, watcher);
  const n2 = outsideCalls(b, kind) - before;
  checkLaw(kind, caseId, s2, n2, b.happened - deedsBefore, 1, "second press");
  expect(s2.state).toBe("confirmed");
  expect(n2).toBe(1);
}

// Guard at runtime as well as compile time so a new effect kind cannot slip past untested.
test("every kind in EFFECT_KINDS has a setup in said-and-done", () => {
  expect(Object.keys(SETUP).sort()).toEqual([...EFFECT_KINDS].sort());
});

for (const kind of EFFECT_KINDS) {
  describe(`said-and-done: ${kind}`, () => {
    test(`${kind} case a: store away for one beat while preparing press`, async () => {
      const { b, watcher } = await openHouse();
      const tag = `${kind}-a`, tap = `tap-${tag}`;
      const prep = await SETUP[kind](b, tag);
      expect(prep.view.code).toBeUndefined();
      expect(prep.view.view.presses[0]?.off).toBeUndefined();

      let triggered = false;
      let hold: Promise<void> | null = null;
      const origGet = b.store.get.bind(b.store);
      const origFn = b.store.fn.bind(b.store);
      // Hold every concurrent preparation read until the beat sees `gone`, so none short-circuits `#make`.
      const trip = (): Promise<void> => {
        if (!triggered) {
          triggered = true;
          b.store.now = "gone";
          hold = b.until("service notices store away", () => b.service.presses.away, 1000).then(() => {
            b.store.now = "here";
          });
        }
        return hold!;
      };
      b.store.get = async (t, k) => { await trip(); return origGet(t, k); };
      b.store.fn = async (n, p) => { await trip(); return origFn(n, p); };

      const pressAnswer = await b.send(prep.view, tap, prep.extra);
      expect(triggered).toBe(true);
      b.store.get = origGet;
      b.store.fn = origFn;
      await b.until("service sees store here again", () => !b.service.presses.away, 1000);

      // Ten minutes pass with nothing else pressed, then restart service and runner.
      await b.live(600);
      await drainLine(b, tap, watcher);
      const w2 = await restartBoth(b, watcher);
      await b.live(600);
      await drainLine(b, tap, w2);

      // Check the press answer directly: if it told the page refused/not_kept, nothing may have gone out.
      const pressSaid = saidOf(tap, pressAnswer, { lines: new Map() } as PageWatcher);
      const n = outsideCalls(b, kind);
      if (pressSaid.state === "refused" || pressSaid.state === "not_kept") checkLaw(kind, "a", pressSaid, n, b.happened, 1, "press answer after 10m + restart");
      const s = saidOf(tap, pressAnswer, w2);
      checkLaw(kind, "a", s, n, b.happened, 1, "after 10m + restart");
      if (s.state === "refused" || s.state === "not_kept") {
        await checkSecondPressAfterRefused(b, kind, "a", prep, w2, `${tap}-2`);
      }
    });

    test(`${kind} case b: store away for one beat after journal write and before batch`, async () => {
      const { b, watcher } = await openHouse();
      const tag = `${kind}-b`, tap = `tap-${tag}`;
      const prep = await SETUP[kind](b, tag);
      expect(prep.view.code).toBeUndefined();
      expect(prep.view.view.presses[0]?.off).toBeUndefined();

      let triggered = false;
      const origBatch = b.store.batch.bind(b.store);
      b.store.batch = async (batch) => {
        if (!triggered && batch.request_id === tap) {
          triggered = true;
          expect(b.read("state/taps.jsonl")).toContain(`"tap":"${tap}"`);
          expect(b.read("state/taps.jsonl")).toContain('"batch":');
          b.store.now = "gone";
          await b.until("service notices store away", () => b.service.presses.away, 1000);
          b.store.now = "here";
        }
        return origBatch(batch);
      };

      const pressAnswer = await b.send(prep.view, tap, prep.extra);
      expect(triggered).toBe(true);
      b.store.batch = origBatch;
      await b.until("service sees store here again", () => !b.service.presses.away, 1000);

      await b.live(600);
      await drainLine(b, tap, watcher);
      const w2 = await restartBoth(b, watcher);
      await b.live(600);
      await drainLine(b, tap, w2);

      // Check the press answer directly: if it told the page refused/not_kept, nothing may have gone out.
      const pressSaid = saidOf(tap, pressAnswer, { lines: new Map() } as PageWatcher);
      const n = outsideCalls(b, kind);
      if (pressSaid.state === "refused" || pressSaid.state === "not_kept") checkLaw(kind, "b", pressSaid, n, b.happened, 1, "press answer after 10m + restart");
      const s = saidOf(tap, pressAnswer, w2);
      checkLaw(kind, "b", s, n, b.happened, 1, "after 10m + restart");
      if (s.state === "refused" || s.state === "not_kept") {
        await checkSecondPressAfterRefused(b, kind, "b", prep, w2, `${tap}-2`);
      }
    });

    test(`${kind} case c: batch answer lost (deaf), then store is back`, async () => {
      const { b, watcher } = await openHouse();
      const tag = `${kind}-c`, tap = `tap-${tag}`;
      const prep = await SETUP[kind](b, tag);
      expect(prep.view.code).toBeUndefined();
      expect(prep.view.view.presses[0]?.off).toBeUndefined();

      let deafened = false;
      const origBatch = b.store.batch.bind(b.store);
      b.store.batch = async (batch) => {
        if (!deafened && batch.request_id === tap) {
          deafened = true;
          b.store.now = "deaf";
          try {
            return await origBatch(batch);
          } finally {
            b.store.now = "here";
          }
        }
        return origBatch(batch);
      };

      const pressAnswer = await b.send(prep.view, tap, prep.extra);
      expect(deafened).toBe(true);
      b.store.batch = origBatch;
      await b.until("service sees store here again", () => !b.service.presses.away, 1000);
      await waitSettled(b, tap, watcher, 600);

      const s = saidOf(tap, pressAnswer, watcher);
      const n = outsideCalls(b, kind);
      checkLaw(kind, "c", s, n, b.happened, 1);
      if (s.state === "refused" || s.state === "not_kept") {
        await b.live(600);
        const w2 = await restartBoth(b, watcher);
        await b.live(600);
        checkLaw(kind, "c", saidOf(tap, pressAnswer, w2), outsideCalls(b, kind), b.happened, 1, "after 10m + restart");
      }
    });

    test(`${kind} case d: outside call is refused`, async () => {
      const { b, watcher } = await openHouse();
      const tag = `${kind}-d`, tap = `tap-${tag}`;
      const prep = await SETUP[kind](b, tag);
      expect(prep.view.code).toBeUndefined();
      expect(prep.view.view.presses[0]?.off).toBeUndefined();

      b.mode = commandMode(kind, "refused");
      const pressAnswer = await b.send(prep.view, tap, prep.extra);
      await waitSettled(b, tap, watcher, 600);

      const s = saidOf(tap, pressAnswer, watcher);
      const n = outsideCalls(b, kind);
      checkLaw(kind, "d", s, n, b.happened, 1);
      if (s.state === "refused") {
        await b.live(600);
        const w2 = await restartBoth(b, watcher);
        await b.live(600);
        checkLaw(kind, "d", saidOf(tap, pressAnswer, w2), outsideCalls(b, kind), b.happened, 1, "after 10m + restart");
        await checkSecondPressAfterRefused(b, kind, "d", prep, w2, `${tap}-2`);
      }
    });

    test(`${kind} case e (found): call answer lost and look finds deed`, async () => {
      const { b, watcher } = await openHouse();
      const tag = `${kind}-ef`, tap = `tap-${tag}`;
      const prep = await SETUP[kind](b, tag);
      expect(prep.view.code).toBeUndefined();
      expect(prep.view.view.presses[0]?.off).toBeUndefined();

      // `drive` has no look command (`look: () => []`), so it settles at asking him rather than confirmed.
      b.mode = commandMode(kind, "die");
      const pressAnswer = await b.send(prep.view, tap, prep.extra);
      await waitSettled(b, tap, watcher, 900);
      await b.live(600);

      const s = saidOf(tap, pressAnswer, watcher);
      const n = outsideCalls(b, kind);
      checkLaw(kind, "e_found", s, n, b.happened, 1);
    });

    test(`${kind} case e (absent): call answer lost and look does not find deed`, async () => {
      const { b, watcher } = await openHouse();
      const tag = `${kind}-ea`, tap = `tap-${tag}`;
      const prep = await SETUP[kind](b, tag);
      expect(prep.view.code).toBeUndefined();
      expect(prep.view.view.presses[0]?.off).toBeUndefined();

      // `drive` has no look command (`look: () => []`), so it settles at asking him rather than refused.
      b.mode = commandMode(kind, "die_before");
      const pressAnswer = await b.send(prep.view, tap, prep.extra);
      await waitSettled(b, tap, watcher, 900);
      await b.live(600);

      const s = saidOf(tap, pressAnswer, watcher);
      const n = outsideCalls(b, kind);
      checkLaw(kind, "e_absent", s, n, b.happened, 1);
    });

    test(`${kind} case f: store restored unannounced while preparing press`, async () => {
      const { b, watcher } = await openHouse();
      const tag = `${kind}-f`, tap = `tap-${tag}`;
      const prep = await SETUP[kind](b, tag);
      expect(prep.view.code).toBeUndefined();
      expect(prep.view.view.presses[0]?.off).toBeUndefined();
      const dump = b.dump();

      let restored = false;
      const origGet = b.store.get.bind(b.store);
      const origFn = b.store.fn.bind(b.store);
      const flip = (): void => {
        if (restored) return;
        restored = true;
        b.restore(dump);
      };
      b.store.get = (t, k) => { flip(); return origGet(t, k); };
      b.store.fn = (n, p) => { flip(); return origFn(n, p); };

      const pressAnswer = await b.send(prep.view, tap, prep.extra);
      expect(restored).toBe(true);
      b.store.get = origGet;
      b.store.fn = origFn;

      await b.live(1000);
      await drainLine(b, tap, watcher);

      const s = saidOf(tap, pressAnswer, watcher);
      const n = outsideCalls(b, kind);
      checkLaw(kind, "f", s, n, b.happened, 1);
      if (s.state === "refused" || s.state === "not_kept") {
        await b.live(600);
        const w2 = await restartBoth(b, watcher);
        await b.live(600);
        checkLaw(kind, "f", saidOf(tap, pressAnswer, w2), outsideCalls(b, kind), b.happened, 1, "after 10m + restart");
      }
    });
  });
}
