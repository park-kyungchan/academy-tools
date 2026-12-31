import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { seed } from "../../contract/invented/play.ts";
import { NAMESPACE, recordKey } from "../../contract/keys.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { engineIsHere, ScratchEngine } from "../../contract/schema/try/engine.ts";
import { Journal } from "../journal.ts";
import { Kept } from "../kept.ts";
import { Presses } from "../presses.ts";
import { OntStore, StoreAway, StoreRefused } from "../store.ts";

const dirs: string[] = [];
const makeDir = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `gang-a-${prefix}-`));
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

test.skipIf(!engineIsHere())("R-store-refusal real ont: get returns object or null for readable missing key, is away for unknown type and forbidden role, keeps history for was", async () => {
  const dir = makeDir("real-refusal");
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);

  const realOnt = Bun.which("ont")!;
  const store = new OntStore({ ont: realOnt, dir: eng.dir });

  // Present object.
  const student = await store.get("student", PUPILS.vega.key);
  expect(student?.key).toBe(PUPILS.vega.key);

  // The real answer of a function, which carries no status.
  expect(Array.isArray(await store.fn("sql_students", {}))).toBe(true);
  await expect(store.fn("no_such_function", {})).rejects.toBeInstanceOf(Error);

  // Readable type, key that never was -> null.
  expect(await store.get("student", "p-never-was")).toBeNull();

  // Type that schema does not have -> away (our own set-up), never null.
  await expect(store.get("no_such_type", "x")).rejects.toBeInstanceOf(StoreAway);

  // Role that may not read student -> away, never null.
  const cardOnt = shim(dir, `export ONT_ROLE=academy_card\nexec "${realOnt}" "$@"`);
  const cardStore = new OntStore({ ont: cardOnt, dir: eng.dir });
  await expect(cardStore.get("student", PUPILS.vega.key)).rejects.toBeInstanceOf(StoreAway);
  // Role may still read a missing key of a type it is granted.
  expect(await cardStore.get("book_unit", "missing-unit")).toBeNull();

  // Multi-observation object: get returns head, was finds older revision.
  const rk = recordKey(PUPILS.rigel.key, TODAY);
  const id = { object_type: "lesson_record", namespace: NAMESPACE, native_key: rk };
  const studentRef = { object_type: "student", namespace: NAMESPACE, native_key: PUPILS.rigel.key };
  const r1 = eng.batch(
    { request_id: "tap-sr-1", actions: [{ request_id: "1", action_type: "write_record", parameters: { this: id, student: studentRef, lesson_on: TODAY, progress: "first", homework: "", lesson_memo: "", attendance: "Y", version: 1, written_at: "2027-01-11T10:00:00Z" } }] },
    "2027-01-11T10:00:00Z",
  );
  const r2 = eng.batch(
    { request_id: "tap-sr-2", actions: [{ request_id: "1", action_type: "write_record", parameters: { this: id, student: studentRef, lesson_on: TODAY, progress: "second", homework: "", lesson_memo: "", attendance: "Y", version: 2, written_at: "2027-01-11T10:01:00Z" } }] },
    "2027-01-11T10:01:00Z",
  );
  if (!r1.ok || !r2.ok) throw new Error("seed lesson_record failed");
  const head = await store.get("lesson_record", rk);
  expect(head?.props["progress"]).toBe("second");
  const older = await store.was("lesson_record", rk, r1.edits[0]!.revision);
  expect(older?.props["progress"]).toBe("first");
}, 30_000);

test("R-store-refusal empty key returns null without invoking ont", async () => {
  const dir = makeDir("empty-key");
  const mark = join(dir, "called");
  const ont = shim(dir, `touch "${mark}"\ncat >/dev/null\necho '{"status":"refused","code":"invalid_request"}'\nexit 2`);
  const store = new OntStore({ ont, dir });
  expect(await store.get("paper", "")).toBeNull();
  expect(await store.was("paper", "", "rev-1")).toBeNull();
  expect(existsSync(mark)).toBe(false);
});

test("R-store-refusal get sends history: 1 and was omits history", async () => {
  const dir = makeDir("history-req");
  const log = join(dir, "reqs.jsonl");
  const ont = shim(
    dir,
    `req=$(cat)\nprintf '%s\\n' "$req" >> "${log}"\necho '{"status":"ok","result":{"kind":"objects","objects":[]}}'\nexit 0`,
  );
  const store = new OntStore({ ont, dir });
  expect(await store.get("student", "p-missing")).toBeNull();
  expect(await store.was("student", "p-missing", "rev-1")).toBeNull();
  const reqs = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  expect(reqs[0]?.["history"]).toBe(1);
  expect("history" in reqs[1]!).toBe(false);
});

test("R-store-refusal non-ok get answers throw StoreRefused or StoreAway(internal)", async () => {
  const dir = makeDir("shim-refusal");
  const reply = (body: string, exit: number) => shim(dir, `cat >/dev/null\nprintf '%s\\n' '${body}'\nexit ${exit}`);

  await expect(new OntStore({ ont: reply('{"status":"refused","code":"invalid_request"}', 2), dir }).get("student", "p-1")).rejects.toBeInstanceOf(StoreRefused);
  await expect(new OntStore({ ont: reply('{"status":"refused","code":"forbidden_custom"}', 2), dir }).get("student", "p-1")).rejects.toBeInstanceOf(StoreRefused);
  await expect(new OntStore({ ont: reply('{"status":"refused","code":"unavailable"}', 2), dir }).get("student", "p-1")).rejects.toBeInstanceOf(StoreRefused);

  const internalErr = await new OntStore({ ont: reply('{"status":"internal","code":"engine_panic"}', 2), dir })
    .get("student", "p-1")
    .catch((e: unknown) => e);
  expect(internalErr).toBeInstanceOf(StoreAway);
  expect((internalErr as StoreAway).code).toBe("engine_panic");
  expect((internalErr as StoreAway).nothingHappened).toBe(false);

  // Other readers also refuse status: internal as StoreAway and non-ok status as StoreRefused.
  const intOnt = reply('{"status":"internal","code":"db_down"}', 2);
  const intStore = new OntStore({ ont: intOnt, dir });
  await expect(intStore.fn("sql_board", {})).rejects.toBeInstanceOf(StoreAway);
  await expect(intStore.any("student")).rejects.toBeInstanceOf(StoreAway);
  await expect(intStore.naming("homework", "student", { object_type: "student", namespace: NAMESPACE, native_key: "p-1" })).rejects.toBeInstanceOf(StoreAway);
  await expect(intStore.applied("tap-1", TEACHER)).rejects.toBeInstanceOf(StoreAway);
  await expect(intStore.lastSeq()).rejects.toBeInstanceOf(StoreAway);
  await expect(intStore.batch({ request_id: "tap-1", actions: [] })).rejects.toBeInstanceOf(StoreAway);

  const weirdOnt = reply('{"status":"refused","code":"weird","answer":[],"result":{"rows":[],"head_seq":9}}', 2);
  const weirdStore = new OntStore({ ont: weirdOnt, dir });
  await expect(weirdStore.fn("sql_board", {})).rejects.toBeInstanceOf(StoreRefused);
  await expect(weirdStore.applied("tap-1", TEACHER)).rejects.toBeInstanceOf(StoreRefused);
  await expect(weirdStore.lastSeq()).rejects.toBeInstanceOf(StoreRefused);
});

test("R-store-refusal press whose read is refused is put aside and never calls batch", async () => {
  const dir = makeDir("press-refused");
  const journal = await Journal.open(join(dir, "taps.jsonl"), () => new Date("2027-01-11T10:00:00Z"));
  const kept = await Kept.open(join(dir, "presses"), () => new Date("2027-01-11T10:00:00Z"));
  let batches = 0;
  const store = {
    batch: async () => { batches++; return { ok: true as const, again: false, edits: [] }; },
    applied: async () => false,
    fn: async () => [],
    get: async () => { throw new StoreRefused("get: invalid_request"); },
    was: async () => { throw new StoreRefused("get: invalid_request"); },
    any: async () => false,
    naming: async () => [],
    lastSeq: async () => 1,
  };
  const presses = new Presses({
    store,
    journal,
    kept,
    now: () => new Date("2027-01-11T10:00:00Z"),
    seq: () => 1,
    draft: () => null,
    there: () => null,
    shown: () => null,
    onKept: () => {},
    onAway: () => {},
  });
  presses.here();
  const ans = await presses.submit(
    {
      do: "write_record",
      tap: "tap-refused-read",
      at: "2027-01-11T10:00:00Z",
      device: "pc",
      saw: {},
      student: PUPILS.vega.key,
      day: TODAY,
      text: { progress: "step 1", homework: "", lesson_memo: "", attendance: "Y" },
    },
    TEACHER,
  );
  expect(ans).toEqual({ is: "aside", tap: "tap-refused-read", code: "service_failure" });
  expect(batches).toBe(0);
  await presses.stop();
  await journal.close();
  await kept.close();
});
