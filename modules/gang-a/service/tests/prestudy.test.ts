/** R97: prestudy.json lifecycle beside results.json — separate film loop, atomic write, cut_on, unreadable, and House job event. */
import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { storeRef } from "../../contract/keys.ts";
import { jobAnswer } from "../../contract/messages/api.ts";
import { addDays } from "../../contract/rules.ts";
import { PRESTUDY_MOST } from "../../contract/rules/evidence.ts";
import type { FilmsAnswer, FilmsAsk, ResultsAnswer, ResultsAsk } from "../../runner/results.ts";
import { Results } from "../results.ts";
import { writeWhole } from "../service.ts";
import { House, memory, until } from "./house.ts";

afterAll(sweep);

const make = (
  dir: string,
  answer: ResultsAnswer | null,
  opts: { clock?: () => number; ask?: (q: ResultsAsk) => Promise<ResultsAnswer | null>; films?: (q: FilmsAsk) => Promise<FilmsAnswer | null>; filmsRead?: (student: string) => void } = {},
) => {
  const clock = opts.clock ?? (() => Date.parse("2026-12-28T05:00:00Z"));
  const behind = memory(() => new Date(clock()));
  const written: string[] = [];
  const results = new Results({
    store: behind.store,
    now: clock,
    file: join(dir, "results.json"),
    write: (path, text) => { written.push(path); writeWhole(path, text); },
    read: () => {},
    ask: opts.ask ?? (async () => answer),
    ...(opts.films ? { films: opts.films } : {}),
    ...(opts.filmsRead ? { filmsRead: opts.filmsRead } : {}),
  });
  return { results, written };
};
const waitRead = async (r: Results, student: string) => {
  for (let i = 0; i < 100; i++) {
    const row = r.rows.find((x) => x.student === student);
    if (row && row.asked === undefined && row.begun === undefined && row.again === undefined) return row;
    await Bun.sleep(5);
  }
  throw new Error("not finished");
};

test("R97 prestudy.json is written via writeWhole, preserves cut_on across restart and failure, and leaves results.json clean", async () => {
  const dir = scratch("prestudy-svc");
  const films = Array.from({ length: 45 }, (_, i) => ({
    key: String(500001 + i),
    on: i === 44 ? addDays("2026-12-28", -65) : addDays("2026-12-28", -i),
    name: `Unit ${i}`,
    looked_at: i % 2 === 0,
  }));
  const told: string[] = [];
  const first = make(dir, { at: "2026-12-28T05:00:00Z", differs: [], kept: 0, tests: 0 }, {
    films: async () => ({ at: "2026-12-28T04:58:00Z", copy: true, films, unreadable: 2 }),
    filmsRead: (s) => told.push(s),
  });
  first.results.want([PUPILS.vega.key], { press: true });
  await waitRead(first.results, PUPILS.vega.key);
  await until("prestudy written", () => first.written.includes(join(dir, "prestudy.json")));
  expect(first.written).toContain(join(dir, "prestudy.json"));
  expect(existsSync(join(dir, "prestudy.json.next"))).toBe(false);
  expect(told).toEqual([PUPILS.vega.key]);

  const rawResults = readFileSync(join(dir, "results.json"), "utf8");
  expect(rawResults).not.toContain("prestudy");
  expect(rawResults).not.toContain("films");

  const reopened = make(dir, null);
  const entry = reopened.results.prestudyOf(PUPILS.vega.key);
  expect(entry).toMatchObject({ at: "2026-12-28T04:58:00Z", copy: true, unreadable: 2, cut_on: addDays("2026-12-28", -PRESTUDY_MOST) });
  expect(entry!.films).toHaveLength(PRESTUDY_MOST);
  expect(entry!.films.some((f) => f.on === addDays("2026-12-28", -65))).toBe(false);

  // Newer failure keeps the last good answer and cut_on, and records code + failed_at.
  const failed = make(dir, { at: "2026-12-28T06:00:00Z", differs: [], kept: 0, tests: 0 }, {
    clock: () => Date.parse("2026-12-28T06:00:00Z"),
    films: async () => ({ code: "lms_down" }),
    filmsRead: (s) => told.push(s),
  });
  failed.results.want([PUPILS.vega.key], { fresh: true, press: true });
  await waitRead(failed.results, PUPILS.vega.key);
  await until("failure written", () => failed.written.includes(join(dir, "prestudy.json")));
  expect(failed.results.prestudyOf(PUPILS.vega.key)).toMatchObject({ at: "2026-12-28T04:58:00Z", copy: true, cut_on: addDays("2026-12-28", -PRESTUDY_MOST), failed: "lms_down" });
  expect(JSON.parse(readFileSync(join(dir, "prestudy.json"), "utf8"))[PUPILS.vega.key]).toMatchObject({ cut_on: addDays("2026-12-28", -PRESTUDY_MOST), failed: "lms_down", failed_at: "2026-12-28T06:00:00Z" });
  expect(told).toEqual([PUPILS.vega.key, PUPILS.vega.key]);

  // Not asked (none) or nobody answered (null): prestudy.json is untouched and filmsRead is not called.
  for (const ans of [{ none: true as const }, null]) {
    const untouched = make(dir, { at: "2026-12-28T07:00:00Z", differs: [], kept: 0, tests: 0 }, {
      clock: () => Date.parse("2026-12-28T07:00:00Z"),
      films: async () => ans,
      filmsRead: (s) => told.push(s),
    });
    untouched.results.want([PUPILS.vega.key], { fresh: true, press: true });
    await waitRead(untouched.results, PUPILS.vega.key);
    await Bun.sleep(15);
    expect(untouched.written).not.toContain(join(dir, "prestudy.json"));
    expect(untouched.results.prestudyOf(PUPILS.vega.key)).toMatchObject({ at: "2026-12-28T04:58:00Z", copy: true, cut_on: addDays("2026-12-28", -PRESTUDY_MOST), failed: "lms_down" });
  }
  expect(told).toEqual([PUPILS.vega.key, PUPILS.vega.key]);
});

test("R97 broken prestudy.json, old entry without cut_on, invalid cut_on, and unparseable films on load", () => {
  const brokenDir = scratch("prestudy-broken");
  writeFileSync(join(brokenDir, "prestudy.json"), "{broken");
  const broken = make(brokenDir, null);
  expect(broken.results.prestudyOf(PUPILS.vega.key)).toBeNull();

  const oldDir = scratch("prestudy-old");
  writeFileSync(join(oldDir, "results.json"), JSON.stringify([{ student: PUPILS.vega.key, at: "2026-12-27T05:00:00Z", fresh_results: 1 }]));
  const old = make(oldDir, null);
  expect(old.results.rows).toEqual([{ student: PUPILS.vega.key, at: "2026-12-27T05:00:00Z", fresh_results: 1 }]);
  expect(old.results.prestudyOf(PUPILS.vega.key)).toBeNull();

  const badDir = scratch("prestudy-bad-film");
  writeFileSync(join(badDir, "prestudy.json"), JSON.stringify({
    [PUPILS.vega.key]: {
      at: "2026-12-27T05:00:00Z",
      cut_on: "not-a-day",
      unreadable: 1,
      films: [{ key: "500001", on: "2026-12-26", name: "Good", looked_at: false }, { key: "bad" }, "junk"],
    },
    [PUPILS.mira.key]: { at: "2026-12-27T05:00:00Z", films: [{ key: "bad" }] },
  }));
  const loaded = make(badDir, null);
  const vegaEntry = loaded.results.prestudyOf(PUPILS.vega.key)!;
  expect(vegaEntry).toEqual({ at: "2026-12-27T05:00:00Z", unreadable: 3, films: [{ key: "500001", on: "2026-12-26", name: "Good", looked_at: false }] });
  expect(loaded.results.prestudyOf(PUPILS.mira.key)).toEqual({ at: "2026-12-27T05:00:00Z", unreadable: 1, films: [] });
});

test("R97 a hanging film call never blocks ending the row, reading another pupil, or pressing the first again", async () => {
  const dir = scratch("prestudy-hang");
  const filmCalls: string[] = [];
  const releases: ((a: FilmsAnswer | null) => void)[] = [];
  const { results } = make(dir, { at: "2026-12-28T05:00:00Z", differs: [], kept: 0, tests: 0 }, {
    films: (q) => {
      filmCalls.push(q.student);
      return new Promise((r) => { releases.push(r); });
    },
  });
  try {
    results.want([PUPILS.vega.key]);
    const firstEnd = await waitRead(results, PUPILS.vega.key);
    expect(firstEnd.ended).toBeDefined();
    await until("first film started", () => filmCalls.length === 1);

    results.want([PUPILS.rigel.key]);
    const rigelEnd = await waitRead(results, PUPILS.rigel.key);
    expect(rigelEnd.ended).toBeDefined();

    results.want([PUPILS.vega.key], { press: true, fresh: true });
    const secondEnd = await waitRead(results, PUPILS.vega.key);
    expect(secondEnd.ended).toBeDefined();
    expect(filmCalls).toEqual([PUPILS.vega.key]);
  } finally {
    results.stop();
    for (const r of releases.splice(0)) r(null);
  }
});

test("R97 films run only after the queue is empty, once per pupil with fresh winning, skipping not_known_there, and logging errors", async () => {
  const dir = scratch("prestudy-order");
  const order: string[] = [];
  const freshSeen: Record<string, boolean | undefined> = {};
  const { results } = make(dir, null, {
    ask: async (q) => {
      order.push(`read:${q.student}`);
      await Bun.sleep(5);
      return { at: "2026-12-28T05:00:00Z", differs: [], kept: 0, tests: 0, ...(q.student === PUPILS.mira.key ? { code: "not_known_there" } : {}) };
    },
    films: async (q) => {
      order.push(`films:${q.student}`);
      freshSeen[q.student] = q.fresh;
      if (q.student === PUPILS.vega.key) throw new Error("film boom");
      return { at: "2026-12-28T05:00:00Z", films: [] };
    },
    filmsRead: () => { throw new Error("listener boom"); },
  });
  results.want([PUPILS.vega.key, PUPILS.rigel.key, PUPILS.mira.key]);
  results.want([PUPILS.vega.key], { press: true, fresh: true });
  await until("all films attempted", () => order.filter((x) => x.startsWith("films:")).length === 2);
  expect(order).toEqual([
    `read:${PUPILS.vega.key}`,
    `read:${PUPILS.rigel.key}`,
    `read:${PUPILS.mira.key}`,
    `films:${PUPILS.vega.key}`,
    `films:${PUPILS.rigel.key}`,
  ]);
  expect(freshSeen[PUPILS.vega.key]).toBe(true);
  expect(freshSeen[PUPILS.rigel.key]).toBeUndefined();
});

test("R97 after stop() nothing is written and no next film starts", async () => {
  const dir = scratch("prestudy-stop");
  const filmCalls: string[] = [];
  const told: string[] = [];
  let release!: (a: FilmsAnswer | null) => void;
  const { results, written } = make(dir, { at: "2026-12-28T05:00:00Z", differs: [], kept: 0, tests: 0 }, {
    films: (q) => {
      filmCalls.push(q.student);
      if (q.student === PUPILS.vega.key) return new Promise((r) => { release = r; });
      return Promise.resolve({ at: "2026-12-28T05:00:00Z", films: [] });
    },
    filmsRead: (s) => told.push(s),
  });
  results.want([PUPILS.vega.key, PUPILS.rigel.key]);
  await until("vega film started", () => filmCalls.length === 1);
  results.stop();
  release({ at: "2026-12-28T05:00:00Z", films: [{ key: "500001", on: "2026-12-27", name: "Late", looked_at: false }] });
  await Bun.sleep(15);
  expect(written).not.toContain(join(dir, "prestudy.json"));
  expect(existsSync(join(dir, "prestudy.json"))).toBe(false);
  expect(told).toEqual([]);
  expect(filmCalls).toEqual([PUPILS.vega.key]);
});

test("R97 over House, a homework_check shown with films gets one job event with its exact input when films arrive", async () => {
  const h = new House();
  const nowIso = `${h.clock().toISOString().slice(0, 19)}Z`;
  const giveHw = (pupil: typeof PUPILS.vega | typeof PUPILS.mira, key: string) => {
    const a = h.behind.play.batch({
      request_id: `pre-hw-${key}`,
      actions: [{
        request_id: "1",
        action_type: "set_homework",
        parameters: {
          this: storeRef("lesson_decision", `d-${key}`),
          teacher: storeRef("teacher", TEACHER),
          device: "pc",
          tapped_at: nowIso,
          proposal_by: "nobody",
          seen: [],
          options: ["preview_video"],
          choice: "preview_video",
          expected: "film uploaded",
          check_on: TODAY,
          blind: false,
          on_paper_first: false,
          homework: storeRef("homework", key),
          student: storeRef("student", pupil.key),
          given_on: "2027-01-08",
          due_on: TODAY,
          text: "- 2027-01-11까지\nPrime factors 예습영상 업로드",
          units: [storeRef("book_unit", "ZZ01|11")],
          parts: [{ line: 0, on: "book_unit", key: "ZZ01|11", how: "preview_video" }],
          free_days: 3,
        },
      }],
    }, nowIso);
    expect(a.ok).toBe(true);
  };
  giveHw(PUPILS.vega, "h-pre-vega");
  giveHw(PUPILS.mira, "h-pre-mira");

  let gateOpen!: () => void;
  const gate = new Promise<void>((r) => { gateOpen = r; });
  let vegaFilmStarted = false;
  try {
    await h.open({
      ops: {
        ask: () => Promise.resolve(null),
        others: () => Promise.resolve({}),
        results: async () => ({ at: nowIso, differs: [], kept: 0, tests: 0 }),
        films: async (q) => {
          if (q.student === PUPILS.vega.key) {
            vegaFilmStarted = true;
            await gate;
            return { at: "2027-01-11T10:00:00Z", films: [{ key: "500001", on: "2027-01-09", name: "1-7 Synthetic Unit", looked_at: false }] };
          }
          return { none: true };
        },
      },
    });
    const page = h.page(1);
    await page.come();
    const vegaInput = { student: PUPILS.vega.key, homework: "h-pre-vega", day: TODAY };
    const miraInput = { student: PUPILS.mira.key, homework: "h-pre-mira", day: TODAY };
    const v1 = jobAnswer.parse(await (await h.ask("/api/job/homework_check", { body: { input: vegaInput, edits: {} } })).json());
    const m1 = jobAnswer.parse(await (await h.ask("/api/job/homework_check", { body: { input: miraInput, edits: {} } })).json());
    expect((v1.beside as { evidence: { films: unknown } }).evidence.films).toEqual({ as_of: null, list: [] });
    expect((m1.beside as { evidence: { films: unknown } }).evidence.films).toEqual({ as_of: null, list: [] });
    await until("vega film reached gate", () => vegaFilmStarted);
    expect(page.got.filter((e) => e.is === "job")).toEqual([]);

    gateOpen();
    await until("job event arrived", () => page.got.some((e) => e.is === "job"));
    await Bun.sleep(30);
    const jobEvents = page.got.filter((e) => e.is === "job");
    expect(jobEvents).toHaveLength(1);
    expect(jobEvents[0]).toMatchObject({ is: "job", kind: "homework_check", input: vegaInput });
    if (jobEvents[0]?.is === "job") expect(jobEvents[0].input).toEqual(vegaInput);

    const v2 = jobAnswer.parse(await (await h.ask("/api/job/homework_check", { body: { input: vegaInput, edits: {} } })).json());
    expect((v2.beside as { evidence: { films: unknown } }).evidence.films).toEqual({
      as_of: "2027-01-11T10:00:00Z",
      list: [{ key: "500001", on: "2027-01-09", name: "1-7 Synthetic Unit", looked_at: false }],
    });
  } finally {
    gateOpen?.();
    await h.close();
  }
});
