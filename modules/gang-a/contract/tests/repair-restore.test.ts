/** Repairs for restore detection (R15, R52), uncertain journal lines (R52), and stray text byte bounds (R53, R67). */
import { expect, test } from "bun:test";
import { bytesIn } from "../bounds.ts";
import { neverBegan, noteStray, readJournal, readPresses, restoreKey, strays, wasRestored, type CallLine, type JournalLine, type PressLine, type StoreNow } from "../effect/restore.ts";
import { TODAY } from "../invented/class.ts";
import { memoryStore } from "../schema/try/rules.ts";

const T = "2027-01-11T12:00:00Z";
const at = (min: number): string => new Date(Date.parse(T) + min * 60_000).toISOString().replace(".000Z", "Z");
const text = (...l: object[]): string => l.map((x) => `${JSON.stringify(x)}\n`).join("");
const J0: JournalLine[] = [
  { at: "2027-01-01T00:00:00Z", is: "new" },
  { at: "2027-01-01T00:00:01Z", is: "restored", since: "", restore: "" },
];
const P0: PressLine[] = [{ at: "2027-01-01T00:00:00Z", is: "new" }];
const callLine = (over: Partial<CallLine>): CallLine => ({
  at: T, is: "begun", effect: "e-1", kind: "print", subject: "p-inventedaa", day: TODAY, thing: "t-1", approve: "a".repeat(64), dir: "/d", state: "", ...over,
});
const storeOf = (o: { state?: string; restores?: readonly string[]; anyEffect?: boolean }): StoreNow => ({
  find: (type, key) => {
    if (type === "store_restore") return (o.restores ?? []).includes(key) ? { key, revision: "1", props: {} } : null;
    if (type === "effect" && o.state !== undefined) return { key, revision: "1", props: { state: o.state } };
    return null;
  },
  knows: () => true,
  anyEffect: o.anyEffect ?? true,
});
const wellFormedUtf8 = (s: string): boolean => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

test("R15/R52 trailing unreadable lines in journal or presses keep unknown time, so neverBegan is false and wasRestored is true", () => {
  const jTrailing = readJournal(`${text(...J0)}garbage\n`)!;
  const jAllBad = readJournal("garbage\n")!;
  expect(jTrailing).toEqual([...J0, { at: "", is: "new" }]);
  expect(jAllBad).toEqual([{ at: "", is: "new" }]);
  expect(neverBegan("e-1", T, jTrailing)).toBe(false);
  expect(neverBegan("e-1", T, jAllBad)).toBe(false);
  expect(wasRestored(false, jTrailing, P0, storeOf({ state: "queued" }))).toBe(true);
  expect(wasRestored(false, jAllBad, P0, storeOf({ state: "queued" }))).toBe(true);

  const pTrailing = readPresses(`${text(...P0)}garbage\n`)!;
  const pAllBad = readPresses("garbage\n")!;
  expect(pTrailing).toEqual([...P0, { at: "", is: "new" }]);
  expect(pAllBad).toEqual([{ at: "", is: "new" }]);
  expect(wasRestored(false, J0, pTrailing, storeOf({ state: "queued" }))).toBe(true);
  expect(wasRestored(false, J0, pAllBad, storeOf({ state: "queued" }))).toBe(true);
});

test("R52 after a restore is written and lines follow the hidden one, two starts in a row do not report it for ever", () => {
  const key = restoreKey(T);
  const restored: JournalLine = { at: T, is: "restored", since: T, restore: key };

  // Journal had a trailing unreadable line.
  const j1Text = `${text(...J0)}garbage\n`;
  const j1 = readJournal(j1Text)!;
  expect(wasRestored(false, j1, P0, storeOf({ state: "queued" }))).toBe(true);
  expect(neverBegan("e-1", at(-60), j1)).toBe(false);

  // Start 1 records the restore and appends `restored` after the hidden line.
  const j2 = readJournal(`${j1Text}${text(restored)}`)!;
  expect(j2).toEqual([...J0, { at: T, is: "new" }, restored]);
  expect(wasRestored(false, j2, P0, storeOf({ state: "queued", restores: [key] }))).toBe(false);
  expect(neverBegan("e-1", at(-60), j2)).toBe(false);
  expect(neverBegan("e-2", at(5), j2)).toBe(true);

  // Presses had a trailing unreadable line.
  const p1Text = `${text(...P0)}garbage\n`;
  const p1 = readPresses(p1Text)!;
  expect(wasRestored(false, J0, p1, storeOf({ state: "queued" }))).toBe(true);

  // Start 1 records the restore and a readable line is appended to presses after the hidden line.
  const p2 = readPresses(`${p1Text}${text({ at: T, is: "new" })}`)!;
  expect(p2).toEqual([...P0, { at: T, is: "new" }, { at: T, is: "new" }]);
  expect(wasRestored(false, [...J0, restored], p2, storeOf({ state: "queued", restores: [key] }))).toBe(false);
});

test("R52 journal ended uncertain ahead of store sending is a restore; plain crash between doubt_effect and ended is not", () => {
  const endedUncertain: CallLine = callLine({ is: "ended", state: "uncertain" });
  const begunOnly: CallLine = callLine({ is: "begun", state: "" });

  // Restored to a dump taken while sending or queued.
  expect(wasRestored(false, [...J0, endedUncertain], P0, storeOf({ state: "sending" }))).toBe(true);
  expect(wasRestored(false, [...J0, endedUncertain], P0, storeOf({ state: "queued" }))).toBe(true);

  // Normal state after doubt_effect + ended, and crash between doubt_effect (store write) and ended (journal write).
  expect(wasRestored(false, [...J0, begunOnly], P0, storeOf({ state: "uncertain" }))).toBe(false);
  expect(wasRestored(false, [...J0, endedUncertain], P0, storeOf({ state: "uncertain" }))).toBe(false);
  expect(wasRestored(false, [...J0, endedUncertain], P0, storeOf({ state: "refused" }))).toBe(false);
});

test("R53/R67 strays cuts what to at most 600 UTF-8 bytes without splitting a character, and note_stray fits the store", () => {
  const store = memoryStore();
  const find = () => null;
  const keep = (id: string, what: ReturnType<typeof strays>[number]): void => {
    const res = store.batch({ request_id: id, actions: [{ ...noteStray(what, T), request_id: "1" }] }, T);
    expect(res.ok).toBe(true);
  };

  // Journal stray with 200 Korean letters (600 bytes) + state/time suffix.
  const korean = "가".repeat(200);
  const [s1] = strays(T, [...J0, callLine({ effect: "e-ko", thing: korean })], find, { batches: [] }, { attempts: [] });
  expect(s1).toBeDefined();
  expect(bytesIn(s1!.what)).toBe(600);
  expect(s1!.what).toBe(korean);
  expect(wellFormedUtf8(s1!.what)).toBe(true);
  keep("req-1", s1!);

  // Boundary: 1 ASCII byte + 200 Korean letters = 601 bytes -> drops the last whole letter (598 bytes).
  const [s2] = strays(T, [...J0, callLine({ effect: "e-ko-cut", thing: `a${korean}` })], find, { batches: [] }, { attempts: [] });
  expect(bytesIn(s2!.what)).toBe(598);
  expect(s2!.what).toBe(`a${"가".repeat(199)}`);
  expect(wellFormedUtf8(s2!.what)).toBe(true);
  keep("req-2", s2!);

  // Journal stray with 200 4-byte emoji (800 bytes) -> 150 whole emoji (600 bytes).
  const emoji = "😀".repeat(200);
  const [s3] = strays(T, [...J0, callLine({ effect: "e-em", thing: emoji })], find, { batches: [] }, { attempts: [] });
  expect(bytesIn(s3!.what)).toBe(600);
  expect(s3!.what).toBe("😀".repeat(150));
  expect(wellFormedUtf8(s3!.what)).toBe(true);
  keep("req-3", s3!);

  // Non-journal stray (attempts): 200 4-byte emoji (800 bytes) previously sliced by code points exceeds 600 bytes.
  const [s4] = strays(T, J0, find, { batches: [] }, { attempts: [{ attemptId: "a-em", kind: "alimtalk", state: emoji, planSha256: "b".repeat(64), day: TODAY, openedAt: T }] });
  expect(bytesIn(s4!.what)).toBeLessThanOrEqual(600);
  expect(wellFormedUtf8(s4!.what)).toBe(true);
  keep("req-4", s4!);
});
