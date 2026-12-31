/** A pupil with more wrong answers than one answer of the store may hold: his clinic and his homework open all the same. */
import { afterEach, expect, test } from "bun:test";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { itemKey, PUPIL_LIST, PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { seed } from "../../contract/invented/play.ts";
import { answerKey, storeRef as ref } from "../../contract/keys.ts";
import { scratch } from "../../contract/job/scratch.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { engineIsHere, ScratchEngine } from "../../contract/schema/try/engine.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import clinic from "../../contract/job/kinds/clinic.ts";
import { MemoryStore, type StoredObject } from "../../contract/store/memory.ts";
import { clinicSources } from "../clinic-sources.ts";
import { Jobs, nobodyAnswers } from "../jobs.ts";
import { OntStore, StoreRefused } from "../store.ts";
import { MemoryOnt } from "./house.ts";

const NOW = `${TODAY}T09:00:00Z`, VEGA = PUPILS.vega.key, FN = "sql_clinic_sources";
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const inMemory = (m: MemoryStore): MemoryOnt & { gets: NonNullable<OntStore["gets"]> } => {
  const s = new MemoryOnt(m, () => new Date(NOW), () => Promise.resolve());
  return Object.assign(s, { gets: (ids: readonly { type: string; key: string }[]) => Promise.all(ids.map(({ type, key }) => s.get(type, key))) });
};

/** Tests of thirty wrong answers each, as the reading of the LMS writes them. */
function manyWrong(store: { batch(b: Parameters<MemoryStore["batch"]>[0], now: string): { ok: boolean } }, tests: number): void {
  const student = ref("student", VEGA), each = 30;
  for (let t = 0; t < tests; t++) {
    const sitting = `lms:${97e10 + t}`, label = `Invented test ${t} ${"long title ".repeat(8)}`;
    const a = store.batch({ request_id: `many-${t}`, actions: [
      { request_id: "0", action_type: "read_sitting", parameters: { this: ref("sitting", sitting), student, label, kind: "lms_unit_test", date_state: "known", taken_on: TODAY, read_at: NOW, try_state: "later", items_total: each, items_wrong: each, grading: "graded" } },
      ...Array.from({ length: each }, (_, i) => ({ request_id: String(i + 1), action_type: "read_answer", parameters: { this: ref("attempt_item", answerKey(sitting, i + 1)), student, sitting: ref("sitting", sitting), item: ref("item", itemKey(i + 1)), number: i + 1, label: String(i + 1), result: "wrong", try_state: "later", help: "unknown", grading: "graded", opened_on: TODAY } })),
    ] }, NOW);
    if (!a.ok) throw new Error(JSON.stringify(a));
  }
}

test("in parts comes what the store says itself, for every pupil", async () => {
  const m = memoryStore();
  manyWrong(m, 3);
  let rows = 0;
  for (const p of PUPIL_LIST) {
    const is = m.fn(FN, { student: p.key }) as unknown[];
    expect(await clinicSources(inMemory(m), p.key)).toEqual(is);
    rows += is.length;
  }
  expect(rows).toBeGreaterThan(90);
});

test("what is not whole is no answer", async () => {
  const s = inMemory(memoryStore());
  expect(await clinicSources({ gets: s.gets, namingWhole: async (...a) => ({ ...(await s.namingWhole(...a)), whole: a[0] !== "sitting" }) }, VEGA)).toBeNull();
});

test("a wrong answer whose test does not name him: no answer without it", async () => {
  const m = memoryStore(), one = (m.fn(FN, { student: VEGA }) as { sitting: string }[])[0]!, test = m.get("sitting", one.sitting)!;
  m.take("sitting", [{ ...test, props: { ...test.props, student: ref("student", PUPILS.rigel.key) } }]);
  expect(await clinicSources(inMemory(m), VEGA)).toBeNull();
});

/**
 * An engine that needs no `ont`: it holds `wrong` wrong answers of one pupil, 30 to a test, finds the one long answer too long and gives all else as the
 * real one does, 1000 objects to a search. `sql_hold` answers when `go` is there. `most`: how many of its processes ran at one time.
 */
async function standIn(wrong: number): Promise<{ store: OntStore; rows: unknown[]; go: () => void; most: () => number; held: () => number }> {
  const dir = scratch("clinic-stand-in"), m = new MemoryStore(JSON.parse(await Bun.file(V7_PATH).text())), him = ref("student", VEGA);
  dirs.push(dir);
  const objects: Record<string, StoredObject[]> = {
    attempt_item: Array.from({ length: wrong }, (_, i) => ({ key: `t${Math.floor(i / 30)}|${i % 30}`, revision: "r", props: { student: him, sitting: ref("sitting", `t${Math.floor(i / 30)}`), item: ref("item", `i${i % 150}`), number: (i % 30) + 1, result: i % 7 ? "wrong" : "blank", state: "open", grading: "graded" } })),
    sitting: Array.from({ length: Math.ceil(wrong / 30) }, (_, i) => ({ key: `t${i}`, revision: "r", props: { student: him, label: `Test ${i}`, kind: "section", taken_on: `2026-${String((i % 12) + 1).padStart(2, "0")}-01`, section: ref("book_unit", `u${i}`), source: "lms", items_total: 30, items_wrong: 30, grading: "graded" } })),
    item: Array.from({ length: 150 }, (_, i) => ({ key: `i${i}`, revision: "r", props: { label: `Item ${i}`, item_type: ref("item_type", `y${i % 5}`), difficulty: 2 } })),
    item_type: Array.from({ length: 5 }, (_, i) => ({ key: `y${i}`, revision: "r", props: { label: `Type ${i}` } })),
    book_unit: Array.from({ length: Math.ceil(wrong / 30) }, (_, i) => ({ key: `u${i}`, revision: "r", props: { title: `Unit ${i}`, level: "section", edition: ref("book_edition", "e") } })),
    book_edition: [{ key: "e", revision: "r", props: { course_key: "7" } }],
    student_book: [{ key: "b", revision: "r", props: { student: him, edition: ref("book_edition", "e"), book_no: "9", state: "in_use" } }],
  };
  for (const [type, all] of Object.entries(objects)) m.take(type, all);
  const ont = join(dir, "ont"), log = join(dir, "log"), go = join(dir, "go");
  writeFileSync(log, "");
  writeFileSync(join(dir, "objects.json"), JSON.stringify(objects));
  writeFileSync(ont, `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync } = require("node:fs"), args = process.argv.slice(2), log = ${JSON.stringify(log)}, ask = JSON.parse(await Bun.stdin.text());
const objects = JSON.parse(readFileSync(${JSON.stringify(join(dir, "objects.json"))}, "utf8")), seen = (o) => ({ revision: o.revision, fields: Object.fromEntries(Object.entries(o.props).map(([k, value]) => [k, { kind: "value", value }])) });
const get = ({ id }) => { const o = (objects[id.object_type] ?? []).find((x) => x.key === id.native_key); return o ? { status: "ok", result: { objects: [{ head: o.revision, observations: [seen(o)] }] } } : { status: "refused", code: "unavailable" }; };
const fn = (name) => name === "${FN}" ? { status: "refused", code: "function_answer_too_large" } : { answer: [] };
const search = () => { const all = objects[ask.object_type] ?? [], from = Number(ask.continuation ?? 0), to = from + ask.limit; return { status: "ok", result: { objects: all.slice(from, to).map((o) => ({ id: { native_key: o.key }, head: seen(o) })), ...(to < all.length ? { continuation: String(to) } : {}) } }; };
appendFileSync(log, args.at(-1) === "sql_hold" ? "held\\n" : "+\\n");
await Bun.sleep(40);
if (args.at(-1) === "sql_hold") while (!existsSync(${JSON.stringify(go)})) await Bun.sleep(10);
const x = args.includes("log") ? { status: "ok", result: { head_seq: 1 } } : args.includes("search") ? search() : args.includes("get") ? get(ask) : args.includes("read") ? { status: "ok", answers: ask.reads.map((r) => { const answer = r.op === "get" ? get(r.request) : fn(r.name); return { exit: answer.status === "refused" ? 2 : 0, answer }; }) } : fn(args.at(-1));
if (args.at(-1) !== "sql_hold") appendFileSync(log, "-\\n");
await Bun.write(Bun.stdout, JSON.stringify(x));
process.exit(x.status === "refused" ? 2 : 0);
`);
  chmodSync(ont, 0o700);
  const lines = (): string[] => readFileSync(log, "utf8").split("\n");
  return {
    store: new OntStore({ ont, dir }), rows: m.fn(FN, { student: VEGA }) as unknown[], go: () => writeFileSync(go, ""), held: () => lines().filter((l) => l === "held").length,
    most: () => { let now = 0, most = 0; for (const l of lines()) { now += l === "+" ? 1 : l === "-" ? -1 : 0; most = Math.max(most, now); } return most; },
  };
}
const ASK = { op: "fn", name: FN, parameters: { student: VEGA } } as const, BESIDE = { op: "fn", name: "sql_students", parameters: {} } as const;

test("without the engine: all rows, alone and in a list; for the board never more than two processes at one time", async () => {
  const e = await standIn(600), other = await standIn(600);
  expect(e.rows).toHaveLength(600);
  expect(await e.store.read([ASK, BESIDE])).toEqual([{ ok: true, value: e.rows }, { ok: true, value: [] }]);
  expect(e.most()).toBeLessThanOrEqual(2);
  expect(await other.store.fn(FN, { student: VEGA })).toEqual(other.rows);
  expect(other.most()).toBeLessThanOrEqual(2);
}, 30_000);

test("his press waits for nothing that is read for the board, also not for the same answer", async () => {
  const e = await standIn(600), board: Promise<unknown>[] = [e.store.fn("sql_hold", {})];
  while (e.held() < 1) await Bun.sleep(10);
  // The board's own reading of the same rows has begun and then finds both places taken.
  board.push(e.store.fn(FN, { student: VEGA }), e.store.fn("sql_hold", {}));
  while (e.held() < 2) await Bun.sleep(10);
  const first = await Promise.race([e.store.fn(FN, { student: VEGA }, true), Bun.sleep(10_000).then(() => "it waited")]);
  e.go();
  expect(first).toEqual(e.rows);
  expect((await Promise.all(board))[1]).toEqual(e.rows);
}, 30_000);

test("more than 1000: the text ends there, so the store's refusal stays and nothing falls away unsaid", async () => {
  const [full, over] = [await standIn(1000), await standIn(1001)];
  expect([full.rows.length, over.rows.length]).toEqual([1000, 1000]);
  expect(await full.store.fn(FN, { student: VEGA })).toEqual(full.rows);
  const [a, b] = await over.store.read([ASK, BESIDE]);
  expect(a!.ok).toBe(false);
  expect((a as { error: unknown }).error).toBeInstanceOf(StoreRefused);
  expect(String((a as { error: Error }).error.message)).toContain("function_answer_too_large");
  expect(b).toEqual({ ok: true, value: [] });
}, 60_000);

test("an item that was not asked for is not called missing in our bank; one that was asked for and is not there is", () => {
  const row = (n: number) => ({ sitting: `t${n}`, label: `Test ${n}`, kind: "section", taken_on: "2026-12-01", section: "", answer: `a${n}`, item: `i${n}`, item_type: "1", state: "open", copied: 0, number: n, source: "lms", items_total: 1, items_wrong: 1, grading: "graded", result: "wrong", item_label: `Item ${n}`, type_label: "Type", difficulty: "2", form: "", section_title: "", course: "", book: "" });
  const sources = Array.from({ length: 565 }, (_, i) => row(i + 1)), info = ({ item, item_label }: { item: string; item_label: string }) => ({ key: item, label: item_label, unit: "", item_type: "1", item_type_label: "Type", difficulty: "2", form: "", outer_key: "" });
  const facts = clinic.facts.parse({ sources, items_info: sources.slice(0, 500).filter((r) => r.number !== 7).map(info), unfinished: [], papers_open: [], board: [], book: [], met_items: [] });
  const c = clinic.derive({ student: VEGA, day: TODAY, lms: "" }, facts, clinic.edits.parse({ tray: "wrong_items", sources: ["t7", "t8", "t565"] })).content as unknown as { items: { key: string; label: string }[]; missing_wrong_numbers: { sitting: string }[] };
  expect(c.items.map((x) => [x.key, x.label])).toEqual([["i8", "Item 8"], ["i565", "Item 565"]]);
  expect(c.missing_wrong_numbers.map((x) => x.sitting)).toEqual(["t7"]);
});

test.skipIf(!engineIsHere())("the engine refuses the one long answer; the service has all rows, alone and in a list, and both jobs open", async () => {
  const eng = new ScratchEngine(V7_PATH), dir = scratch("clinic-sources");
  dirs.push(eng.dir, dir);
  seed(eng);
  manyWrong(eng, 18);
  expect(eng.asked(FN, { student: VEGA }, "academy")).toBe("function_answer_too_large");
  const store = new OntStore({ ont: Bun.which("ont")!, dir: eng.dir, now: () => new Date(NOW) }), ask = { op: "fn", name: FN, parameters: { student: VEGA } } as const;
  const rows = (await store.fn(FN, { student: VEGA })) as { sitting: string }[];
  expect(rows.filter((r) => r.sitting.startsWith("lms:97"))).toHaveLength(540);
  // The same from an engine whose schema lets the answer through.
  const wide = JSON.parse(await Bun.file(V7_PATH).text()) as { functions: Record<string, { answer_bytes: number }> };
  wide.functions[FN]!.answer_bytes = 1048576;
  const path = join(dir, "wide.json");
  writeFileSync(path, JSON.stringify(wide));
  const other = new ScratchEngine(path);
  dirs.push(other.dir);
  seed(other);
  manyWrong(other, 18);
  expect(rows as unknown).toEqual(other.fn(FN, { student: VEGA }));
  const [listed, board] = await store.read([ask, { op: "fn", name: "sql_students", parameters: {} }]);
  expect([listed, board!.ok]).toEqual([{ ok: true, value: rows }, true]);
  const jobs = new Jobs({ store, ops: nobodyAnswers, now: () => Date.parse(NOW), dir: join(dir, "views") });
  for (const [kind, edits] of [["clinic", { tray: "wrong_items" }], ["next_time", {}]] as const)
    expect((await jobs.view(kind, { input: { student: VEGA, day: TODAY }, edits, size: "pc" }, TEACHER))?.code ?? "").toBe("");
}, 120_000);
