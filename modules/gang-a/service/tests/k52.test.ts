/**
 * K52: batched reads via `ont read` (`Store.gets`) and single-call collection in `known()`.
 * Covers cases 1-10: real engine equivalence and process counts, absent/ungranted/empty/NUL/duplicate keys,
 * process failures and half answers, bound halving, store_busy/replacement, revision change between rounds,
 * 165-item choose_clinic through the real service, and store doubles without `gets`.
 */
import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../contract/canonical.ts";
import { itemKey, PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { seed } from "../../contract/invented/play.ts";
import { answerKey, NAMESPACE, ownKey, recordKey, storeRef as ref } from "../../contract/keys.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { engineIsHere, ScratchEngine } from "../../contract/schema/try/engine.ts";
import { fromPress, type PressContext } from "../../contract/store/from-press.ts";
import type { StoredObject } from "../../contract/store/memory.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import type { EffectKind } from "../../contract/vocabulary.ts";
import { known } from "../known.ts";
import { OntStore, StoreAway, StoreRefused, type Store } from "../store.ts";
import { House } from "./house.ts";

const dirs: string[] = [];
const makeDir = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `gang-a-k52-${prefix}-`));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const shim = (dir: string, body: string): string => {
  const p = join(dir, "ont");
  writeFileSync(p, `#!/bin/sh\n${body}\n`);
  chmodSync(p, 0o700);
  return p;
};

/** Wraps real `ont` to count invocations (and optionally peak concurrency) in `dir`. */
function countedOnt(dir: string, realOnt: string, extraEnv = ""): { ont: string; calls: () => string[]; peak: () => number; reset: () => void } {
  const log = join(dir, "calls.log");
  const active = join(dir, "active");
  const peakFile = join(dir, "peak");
  writeFileSync(peakFile, "0");
  writeFileSync(log, "");
  // Uses mkdir lock for atomic active counter across concurrent spawns.
  const lock = join(dir, "lock");
  const ont = shim(
    dir,
    `
${extraEnv}
while ! mkdir "${lock}" 2>/dev/null; do :; done
echo "$*" >> "${log}"
n=$(cat "${active}" 2>/dev/null || echo 0)
n=$((n + 1))
echo "$n" > "${active}"
p=$(cat "${peakFile}" 2>/dev/null || echo 0)
if [ "$n" -gt "$p" ]; then echo "$n" > "${peakFile}"; fi
rmdir "${lock}"
"${realOnt}" "$@"
rc=$?
while ! mkdir "${lock}" 2>/dev/null; do :; done
n=$(cat "${active}" 2>/dev/null || echo 1)
echo "$((n - 1))" > "${active}"
rmdir "${lock}"
exit $rc
`,
  );
  return {
    ont,
    calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
    peak: () => Number(readFileSync(peakFile, "utf8").trim() || "0"),
    reset: () => { writeFileSync(log, ""); writeFileSync(peakFile, "0"); },
  };
}

/** Seeds `count` items (and item_types/sittings) directly into a ScratchEngine. */
function seedItems(eng: ScratchEngine, count: number): { items: string[]; types: string[]; sittings: string[] } {
  const types: string[] = [];
  for (let t = 0; t < 15; t++) {
    const tk = `t-k52-${t}`;
    types.push(tk);
    const r = eng.batch(
      { request_id: `k52-type-${t}`, actions: [{ request_id: "1", action_type: "record_item_type", parameters: { this: ref("item_type", tk), label: `Type ${t}`, unit: ref("book_unit", "ZZ01|11") } }] },
      "2027-01-11T09:00:00Z",
    );
    if (!r.ok) throw new Error(`seed type ${t}: ${r.code}`);
  }
  const items: string[] = [];
  for (let i = 0; i < count; i += 50) {
    const slice = Array.from({ length: Math.min(50, count - i) }, (_, j) => i + j);
    const actions = slice.map((idx) => {
      const k = String(900000520000 + idx);
      items.push(k);
      return {
        request_id: String(idx - i + 1),
        action_type: "record_item",
        parameters: {
          this: ref("item", k),
          label: `K52 item ${idx}`,
          unit: ref("book_unit", "ZZ01|11"),
          item_type: ref("item_type", types[idx % types.length]!),
          difficulty: (idx % 5) + 1,
          written: false,
        },
      };
    });
    const r = eng.batch({ request_id: `k52-items-${i}`, actions }, "2027-01-11T09:01:00Z");
    if (!r.ok) throw new Error(`seed items ${i}: ${r.code}`);
  }
  // Five sittings with wrong answers covering all 165 items.
  const sittings: string[] = [];
  for (let s = 0; s < 5; s++) {
    const sk = ownKey(`k52-sit-${s}`);
    sittings.push(sk);
    const rs = eng.batch(
      {
        request_id: `k52-sit-${s}`,
        actions: [{
          request_id: "1",
          action_type: "record_sitting",
          parameters: {
            this: ref("sitting", sk),
            student: ref("student", PUPILS.mira.key),
            label: `Sitting ${s}`,
            kind: "section",
            source: "lms",
            section: ref("book_unit", "ZZ01|11"),
            date_state: "known",
            taken_on: TODAY,
            read_at: "2027-01-11T09:02:00Z",
            try_state: "first",
            items_total: 33,
            items_wrong: 33,
            grading: "graded",
          },
        }],
      },
      "2027-01-11T09:02:00Z",
    );
    if (!rs.ok) throw new Error(`seed sitting ${s}: ${rs.code}`);
    const ansActions = Array.from({ length: 33 }, (_, j) => {
      const idx = s * 33 + j;
      if (idx >= items.length) return null;
      return {
        request_id: String(j + 1),
        action_type: "record_answer",
        parameters: {
          this: ref("attempt_item", answerKey(sk, j + 1)),
          student: ref("student", PUPILS.mira.key),
          sitting: ref("sitting", sk),
          item: ref("item", items[idx]!),
          section: ref("book_unit", "ZZ01|11"),
          number: j + 1,
          label: `Q${j + 1}`,
          result: "wrong",
          try_state: "first",
          help: "alone",
          grading: "graded",
          opened_on: TODAY,
        },
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);
    if (ansActions.length > 0) {
      const ra = eng.batch({ request_id: `k52-ans-${s}`, actions: ansActions }, "2027-01-11T09:03:00Z");
      if (!ra.ok) throw new Error(`seed answers ${s}: ${ra.code}`);
    }
  }
  return { items, types, sittings };
}

test.skipIf(!engineIsHere())("K52 case 1: gets matches get for 1, 32, 33 and 165 keys in 1, 1, 2 and 6 engine processes", async () => {
  const dir = makeDir("case1");
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const { items } = seedItems(eng, 165);
  const realOnt = Bun.which("ont")!;
  const wrapped = countedOnt(dir, realOnt);
  const store = new OntStore({ ont: wrapped.ont, dir: eng.dir });
  const plain = new OntStore({ ont: realOnt, dir: eng.dir });

  const expected = new Map<string, StoredObject | null>();
  for (const k of items) expected.set(k, await plain.get("item", k));

  for (const [n, expectedProcs] of [[1, 1], [32, 1], [33, 2], [165, 6]] as const) {
    wrapped.reset();
    const ask = items.slice(0, n).map((k) => ({ type: "item", key: k }));
    const got = await store.gets!(ask);
    expect(got.length).toBe(n);
    for (let i = 0; i < n; i++) expect(got[i]).toEqual(expected.get(ask[i]!.key)!);
    expect(wrapped.calls().length).toBe(expectedProcs);
    expect(wrapped.peak()).toBeLessThanOrEqual(4);
  }
}, 60_000);

test.skipIf(!engineIsHere())("K52 case 2: absent key among present ones returns null at its place", async () => {
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const store = new OntStore({ ont: Bun.which("ont")!, dir: eng.dir });
  const got = await store.gets!([
    { type: "student", key: PUPILS.vega.key },
    { type: "student", key: "p-never-was" },
    { type: "student", key: PUPILS.mira.key },
  ]);
  expect(got[0]?.key).toBe(PUPILS.vega.key);
  expect(got[1]).toBeNull();
  expect(got[2]?.key).toBe(PUPILS.mira.key);
}, 30_000);

test.skipIf(!engineIsHere())("K52 case 3: ungranted or unknown type among readable ones throws StoreAway(not_granted), never null", async () => {
  const dir = makeDir("case3");
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const realOnt = Bun.which("ont")!;
  const store = new OntStore({ ont: realOnt, dir: eng.dir });

  const unknownErr = await store.gets!([
    { type: "student", key: PUPILS.vega.key },
    { type: "no_such_type", key: "x" },
  ]).catch((e: unknown) => e);
  expect(unknownErr).toBeInstanceOf(StoreAway);
  expect((unknownErr as StoreAway).code).toBe("not_granted");

  const cardOnt = shim(dir, `export ONT_ROLE=academy_card\nexec "${realOnt}" "$@"`);
  const cardStore = new OntStore({ ont: cardOnt, dir: eng.dir });
  const roleErr = await cardStore.gets!([
    { type: "book_unit", key: "missing-unit" },
    { type: "student", key: PUPILS.vega.key },
  ]).catch((e: unknown) => e);
  expect(roleErr).toBeInstanceOf(StoreAway);
  expect((roleErr as StoreAway).code).toBe("not_granted");
}, 30_000);

test("K52 case 4: empty key returns null without calling ont, NUL key refuses, duplicate key in a round asked once", async () => {
  const dir = makeDir("case4");
  const mark = join(dir, "called");
  const log = join(dir, "reqs.jsonl");
  const ont = shim(
    dir,
    `touch "${mark}"\nreq=$(cat)\nprintf '%s\\n' "$req" >> "${log}"\necho '{"status":"ok","answers":[{"exit":0,"answer":{"status":"ok","result":{"objects":[]}}}]}'\nexit 0`,
  );
  const store = new OntStore({ ont, dir });

  // Empty keys alone: null without invoking ont.
  expect(await store.gets!([{ type: "paper", key: "" }, { type: "student", key: "" }])).toEqual([null, null]);
  expect(existsSync(mark)).toBe(false);

  // NUL key among good ones: refused without invoking ont.
  await expect(store.gets!([{ type: "student", key: "ok" }, { type: "student", key: "bad\0key" }])).rejects.toBeInstanceOf(StoreRefused);
  expect(existsSync(mark)).toBe(false);

  // Duplicate key + empty key in one call: asked once, empty mapped to null, duplicates filled in order.
  const res = await store.gets!([
    { type: "student", key: "" },
    { type: "student", key: "dup-1" },
    { type: "student", key: "dup-1" },
  ]);
  expect(res).toEqual([null, null, null]);
  const reqs = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { reads: unknown[] });
  expect(reqs.length).toBe(1);
  expect(reqs[0]!.reads.length).toBe(1);

  // known() also deduplicates repeated find()s in one round and sends one gets() call.
  const calls: { type: string; key: string }[][] = [];
  const obj: StoredObject = { key: "k1", revision: "r1", props: { x: 1 } };
  const fake: Store = {
    batch: async () => ({ ok: true, again: false, edits: [] }),
    applied: async () => false,
    fn: async () => [],
    get: async () => null,
    gets: async (ids) => { calls.push([...ids]); return ids.map((id) => (id.key === "k1" ? obj : null)); },
    was: async () => null,
    any: async () => false,
    naming: async () => [],
    lastSeq: async () => 0,
  };
  const out = await known(fake, ({ find }) => [find("student", "k1"), find("student", "k1"), find("student", "k2")]);
  expect(out).toEqual([obj, obj, null]);
  expect(calls).toEqual([[{ type: "student", key: "k1" }, { type: "student", key: "k2" }]]);
});

test("K52 case 5: killed, timed out, non-JSON or half answer throws StoreAway without using partial results", async () => {
  const dir = makeDir("case5");
  const ids = [{ type: "student", key: "a" }, { type: "student", key: "b" }];

  const killed = shim(dir, `cat >/dev/null\nkill -9 $$`);
  await expect(new OntStore({ ont: killed, dir }).gets!(ids)).rejects.toBeInstanceOf(StoreAway);

  const slow = shim(dir, `exec sleep 5`);
  const tErr = await new OntStore({ ont: slow, dir, timeoutMs: 100 }).gets!(ids).catch((e: unknown) => e);
  expect(tErr).toBeInstanceOf(StoreAway);
  expect((tErr as StoreAway).code).toBe("killed_or_timed_out");

  const badJson = shim(dir, `cat >/dev/null\necho '{"status":'; exit 0`);
  await expect(new OntStore({ ont: badJson, dir }).gets!(ids)).rejects.toBeInstanceOf(StoreAway);

  // Valid JSON with only 1 answer for 2 asked keys (half answer) must throw StoreAway.
  const half = shim(
    dir,
    `cat >/dev/null\necho '{"status":"ok","answers":[{"exit":0,"answer":{"status":"ok","result":{"objects":[{"head":"r1","observations":[{"revision":"r1","fields":{"n":{"kind":"value","value":1}}}]}]}}}]}'; exit 0`,
  );
  await expect(new OntStore({ ont: half, dir }).gets!(ids)).rejects.toBeInstanceOf(StoreAway);

  // Inner exit code outside 0/2 or internal status throws StoreAway.
  const innerInternal = shim(
    dir,
    `cat >/dev/null\necho '{"status":"ok","answers":[{"exit":0,"answer":{"status":"ok","result":{"objects":[]}}},{"exit":2,"answer":{"status":"internal","code":"engine_panic"}}]}'; exit 0`,
  );
  const intErr = await new OntStore({ ont: innerInternal, dir }).gets!(ids).catch((e: unknown) => e);
  expect(intErr).toBeInstanceOf(StoreAway);
  expect((intErr as StoreAway).code).toBe("engine_panic");

  // Inner role_not_admitted throws StoreAway(role_not_admitted, true).
  const innerRole = shim(
    dir,
    `cat >/dev/null\necho '{"status":"ok","answers":[{"exit":0,"answer":{"status":"ok","result":{"objects":[]}}},{"exit":2,"answer":{"status":"refused","code":"role_not_admitted"}}]}'; exit 0`,
  );
  const rErr = await new OntStore({ ont: innerRole, dir }).gets!(ids).catch((e: unknown) => e);
  expect(rErr).toBeInstanceOf(StoreAway);
  expect((rErr as StoreAway).code).toBe("role_not_admitted");
  expect((rErr as StoreAway).nothingHappened).toBe(true);
});

test.skipIf(!engineIsHere())("K52 case 6: request refused by engine size bound halves down to one, and single oversized key behaves as get", async () => {
  const dir = makeDir("case6");
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const realOnt = Bun.which("ont")!;
  const wrapped = countedOnt(dir, realOnt);
  const store = new OntStore({ ont: wrapped.ont, dir: eng.dir });

  // 32 keys of ~8500 chars exceed ont read's 262,144-byte stdin limit; halving to 16 fits and returns 32 nulls.
  const ids = Array.from({ length: 32 }, (_, i) => ({ type: "student", key: `k${i}-${"a".repeat(8500)}` }));
  const got = await store.gets!(ids);
  expect(got).toEqual(Array.from({ length: 32 }, () => null));
  expect(wrapped.calls().length).toBeGreaterThan(1);
  // First call was read (refused), halved calls succeeded as read (plus at most one describe for unavailable absent keys).
  const nonDescribe = wrapped.calls().filter((c) => !c.endsWith(" describe"));
  expect(nonDescribe.every((c) => c.endsWith(" read"))).toBe(true);
  expect(nonDescribe.length).toBeGreaterThan(1);

  // Single key > 65,536 bytes fails in ont read AND in ont get identically.
  const huge = { type: "student", key: "b".repeat(70_000) };
  const getErr = await store.get(huge.type, huge.key).catch((e: unknown) => e);
  const getsErr = await store.gets!([huge]).catch((e: unknown) => e);
  expect(getErr).toBeInstanceOf(StoreRefused);
  expect(getsErr).toBeInstanceOf(StoreRefused);
  expect((getsErr as Error).message).toBe((getErr as Error).message);
}, 30_000);

test.skipIf(!engineIsHere())("K52 case 7: store_busy and replaced store directory behave as get today", async () => {
  const dir = makeDir("case7");
  const busyOnt = shim(dir, `cat >/dev/null\necho '{"status":"refused","code":"store_busy"}'; exit 2`);
  const busyStore = new OntStore({ ont: busyOnt, dir });
  const getBusy = await busyStore.get("student", "p-1").catch((e: unknown) => e);
  const getsBusy = await busyStore.gets!([{ type: "student", key: "p-1" }]).catch((e: unknown) => e);
  expect(getBusy).toBeInstanceOf(StoreAway);
  expect(getsBusy).toBeInstanceOf(StoreAway);
  expect([(getsBusy as StoreAway).code, (getsBusy as StoreAway).nothingHappened]).toEqual([(getBusy as StoreAway).code, (getBusy as StoreAway).nothingHappened]);

  // Moving the store dir away yields store_not_found; replacing it with a fresh store serves the new revision.
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const store = new OntStore({ ont: Bun.which("ont")!, dir: eng.dir });
  const first = await store.gets!([{ type: "student", key: PUPILS.vega.key }]);
  expect(first[0]?.key).toBe(PUPILS.vega.key);

  const backup = `${eng.dir}.moved`;
  renameSync(eng.dir, backup);
  try {
    const awayErr = await store.gets!([{ type: "student", key: PUPILS.vega.key }]).catch((e: unknown) => e);
    expect(awayErr).toBeInstanceOf(StoreAway);
    expect((awayErr as StoreAway).code).toBe("store_not_found");
    expect((awayErr as StoreAway).nothingHappened).toBe(true);
  } finally {
    renameSync(backup, eng.dir);
  }
  const after = await store.gets!([{ type: "student", key: PUPILS.vega.key }]);
  expect(after[0]?.revision).toBe(first[0]?.revision);
}, 30_000);

test("K52 case 8: revision changing between two rounds discards the missed round and gives the same answer", async () => {
  const rk = recordKey(PUPILS.rigel.key, TODAY);
  let rev = "r1";
  let flipped = false;
  const studentObj = (): StoredObject => ({ key: PUPILS.rigel.key, revision: "rs1", props: { name: "Rigel" } });
  const recObj = (): StoredObject => ({ key: rk, revision: rev, props: { progress: rev === "r1" ? "old" : "new" } });
  const make = (useGets: boolean): Store => {
    rev = "r1"; flipped = false;
    const lookup = (type: string, key: string): StoredObject | null => {
      if (type === "student" && key === PUPILS.rigel.key) return studentObj();
      if (type === "lesson_record" && key === rk) return recObj();
      return null;
    };
    const base: Store = {
      batch: async () => ({ ok: true, again: false, edits: [] }),
      applied: async () => false,
      fn: async () => [],
      get: async (type, key) => {
        if (type === "student" && !flipped) { flipped = true; rev = "r2"; }
        return lookup(type, key);
      },
      was: async () => null,
      any: async () => false,
      naming: async () => [],
      lastSeq: async () => 1,
    };
    if (useGets) {
      base.gets = async (ids) => {
        if (ids.some((x) => x.type === "student") && !flipped) { flipped = true; rev = "r2"; }
        return ids.map(({ type, key }) => lookup(type, key));
      };
    }
    return base;
  };
  const run = (s: Store) => known(s, ({ find }) => {
    const st = find("student", PUPILS.rigel.key);
    const rec = st ? find("lesson_record", rk) : null;
    return { st: st?.revision, rec: rec?.revision, progress: rec?.props["progress"] };
  });
  const withoutGets = await run(make(false));
  const withGets = await run(make(true));
  expect(withGets).toEqual(withoutGets);
  expect(withGets).toEqual({ st: "rs1", rec: "r2", progress: "new" });
});

test("K52 known runs gets beside was/ask/knows without exceeding AT_ONCE (4) concurrent calls", async () => {
  let active = 0, peak = 0;
  let getsCalls = 0;
  const track = async <T>(fn: () => Promise<T>): Promise<T> => {
    active++;
    if (active > peak) peak = active;
    await Bun.sleep(15);
    try { return await fn(); } finally { active--; }
  };
  const obj = (k: string): StoredObject => ({ key: k, revision: "r1", props: {} });
  const store: Store = {
    batch: async () => ({ ok: true, again: false, edits: [] }),
    applied: (tap) => track(async () => tap === "t1"),
    fn: () => track(async () => [{ ok: true }]),
    get: () => track(async () => null),
    gets: (ids) => {
      getsCalls++;
      return track(async () => ids.map((x) => obj(x.key)));
    },
    was: (_t, k) => track(async () => obj(k)),
    any: async () => false,
    naming: async () => [],
    lastSeq: async () => 1,
  };

  // 20 finds (1 gets slot) + 3 was + 2 ask + 2 knows (7 other calls, max 3 slots alongside gets).
  const out = await known(store, ({ find, was, ask, knows }) => ({
    finds: Array.from({ length: 20 }, (_, i) => find("item", `i-${i}`)?.key ?? null),
    was: [was("item", "w1", "r0")?.key, was("item", "w2", "r0")?.key, was("item", "w3", "r0")?.key],
    asks: [ask("sql_a", { x: 1 }), ask("sql_b", { x: 2 })],
    knows: [knows("t1", TEACHER), knows("t2", TEACHER)],
  }));
  expect(getsCalls).toBe(1);
  expect(peak).toBeLessThanOrEqual(4);
  expect(out.finds.length).toBe(20);
  expect(out.knows).toEqual([true, false]);

  // 100 finds (4 gets slots): others must not run concurrently with gets.
  active = 0; peak = 0; getsCalls = 0;
  await known(store, ({ find, was, ask }) => ({
    finds: Array.from({ length: 100 }, (_, i) => find("item", `j-${i}`)?.key ?? null),
    was: was("item", "w1", "r0"),
    ask: ask("sql_c", {}),
  }));
  expect(getsCalls).toBe(1);
  expect(peak).toBeLessThanOrEqual(4);
});

test.skipIf(!engineIsHere())("K52 case 9: choose_clinic with 165 items produces identical batch byte-for-byte through the real service", async () => {
  const dir = makeDir("case9");
  const realOnt = Bun.which("ont")!;
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const { items, sittings } = seedItems(eng, 165);

  const p = pressSchema.parse({
    do: "choose_clinic",
    tap: "tap-k52-clinic-165",
    at: timeAt(10),
    device: "pc",
    saw: {},
    decided: {
      proposal_by: "nobody",
      seen: [],
      options: ["165 items"],
      blind: false,
      on_paper_first: false,
      expected: "wrong items solved",
      check_on: "2027-02-22",
    },
    student: PUPILS.mira.key,
    kind: "wrong_items",
    occasion: "book_or_lesson",
    title: "Clinic 165",
    sources: sittings,
    items,
    types: [],
    dropped: [],
    on: TODAY,
  });

  // Compare batches built with get-only store vs OntStore with gets.
  const ontWithGets = new OntStore({ ont: realOnt, dir: eng.dir });
  const ontWithoutGets: Store = {
    batch: (b) => ontWithGets.batch(b),
    applied: (t, a) => ontWithGets.applied(t, a),
    fn: (n, args, press) => ontWithGets.fn(n, args, press),
    get: (t, k) => ontWithGets.get(t, k),
    was: (t, k, r) => ontWithGets.was(t, k, r),
    any: (t) => ontWithGets.any(t),
    naming: (t, m, to) => ontWithGets.naming(t, m, to),
    lastSeq: () => ontWithGets.lastSeq(),
  };
  const ctx = (find: PressContext["find"], was: PressContext["was"], ask: PressContext["ask"]): PressContext => ({
    teacher: TEACHER,
    now: p.at,
    ruleOf: (k) => EFFECT_RULES[k as EffectKind],
    find,
    was,
    ask,
    draft: () => null,
    shown: () => null,
    there: () => null,
    offered: () => null,
  });
  const oldBatch = await known(ontWithoutGets, ({ find, was, ask }) => fromPress(p, ctx(find, was, ask)));
  const newBatch = await known(ontWithGets, ({ find, was, ask }) => fromPress(p, ctx(find, was, ask)));
  expect(JSON.stringify(newBatch)).toBe(JSON.stringify(oldBatch));

  // Also submit through the real service backed by the 165-item store and confirm batched reads are used.
  const wrapped = countedOnt(dir, realOnt);
  const h165 = new House(() => {
    const store = new OntStore({ ont: wrapped.ont, dir: eng.dir });
    return { store, beatMs: 1500, play: eng, mood: () => {}, calls: [], end: () => {} };
  });
  try {
    await h165.open();
    // The service is ready after one second also when the store has not answered yet, and a press of that moment is rightly "not_kept".
    const end = Date.now() + 15_000;
    while (((await (await h165.ask("/api/health")).json()) as { store: string }).store !== "here") { if (Date.now() > end) throw new Error("the store never answered"); await Bun.sleep(20); }
    wrapped.reset();
    const ans = await h165.press(p);
    expect(ans).toMatchObject({ is: "kept", again: false });
    expect(h165.behind.play.get("paper", "c-tap-k52-clinic-165")?.props["title"]).toBe("Clinic 165");
    expect(wrapped.calls().some((c) => c.endsWith(" read"))).toBe(true);
    expect(wrapped.calls().filter((c) => c.endsWith(" get")).length).toBe(0);
  } finally {
    await h165.close();
  }
}, 120_000);

test("K52 case 10: known works unchanged with a store double without gets", async () => {
  const obj: StoredObject = { key: itemKey(1), revision: "r1", props: { label: "One" } };
  let getsCalled = 0;
  const store: Store = {
    batch: async () => ({ ok: true, again: false, edits: [] }),
    applied: async () => false,
    fn: async () => [],
    get: async (_t, k) => { getsCalled++; return k === itemKey(1) ? obj : null; },
    was: async () => null,
    any: async () => false,
    naming: async () => [],
    lastSeq: async () => 1,
  };
  expect(store.gets).toBeUndefined();
  const res = await known(store, ({ find }) => [find("item", itemKey(1)), find("item", "missing")]);
  expect(res).toEqual([obj, null]);
  expect(getsCalled).toBe(2);
  expect(canonical(res[0])).toBe(canonical(obj));
});
