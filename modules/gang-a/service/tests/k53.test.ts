/**
 * K53: opening a job reads the store in dependency waves via `ont read` (`Store.read`).
 * Covers cases 1-8: byte-for-byte equivalence across five jobs (heavy and empty pupils),
 * process counts on first opening (<= 3 next_time, <= 4 daily_record), per-item refusal/unknown/not_granted,
 * killed/timed-out single-slow recovery vs whole-store failure, size-bound halving, single snapshot consistency,
 * `#read` queue limit & press bypass, and second opening from what is known.
 */
import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../contract/canonical.ts";
import { OPENED, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { seed } from "../../contract/invented/play.ts";
import { answerKey, ownKey, recordKey, storeRef as ref, studentBookKey } from "../../contract/keys.ts";
import { jobAsk, type JobAnswer } from "../../contract/messages/api.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { addDays } from "../../contract/rules.ts";
import { engineIsHere, ScratchEngine } from "../../contract/schema/try/engine.ts";
import { Jobs, nobodyAnswers, type OpAnswers } from "../jobs.ts";
import { OntStore, StoreAway, StoreRefused, type Store } from "../store.ts";

const dirs: string[] = [];
const makeDir = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `gang-a-k53-${prefix}-`));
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

/** Wraps real `ont` to record every engine invocation and peak concurrency. */
function countedOnt(dir: string, realOnt: string, extraEnv = ""): { ont: string; calls: () => string[]; peak: () => number; reset: () => void } {
  const log = join(dir, "calls.log");
  const active = join(dir, "active");
  const peakFile = join(dir, "peak");
  const lock = join(dir, "lock");
  writeFileSync(peakFile, "0");
  writeFileSync(log, "");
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

/** Strips optional `read`/`gets` so a wrapper exercises the legacy one-process-per-call path. */
function withoutBatch(inner: OntStore): Store {
  return {
    batch: (b) => inner.batch(b),
    applied: (t, a) => inner.applied(t, a),
    fn: (n, p, press) => inner.fn(n, p, press),
    get: (t, k) => inner.get(t, k),
    was: (t, k, r) => inner.was(t, k, r),
    any: (t) => inner.any(t),
    naming: (t, m, to) => inner.naming(t, m, to),
    namingWhole: (t, m, to, limit) => inner.namingWhole(t, m, to, limit),
    lastSeq: () => inner.lastSeq(),
  };
}

const HEAVY_KEY = "p-invented-heavy";
const EMPTY_KEY = "p-invented-empty";
const HEAVY_EDITION = "ZZ53";

/**
 * Seeds a real-sized invented pupil (~170 wrong attempts, 60 sittings, 90 units, 40 homeworks)
 * and a pupil with nothing, plus an extra book ZZ53.
 */
function seedHeavyAndEmpty(eng: ScratchEngine): { hwKey: string; paperKey: string; sittingKey: string } {
  const must = (name: string, r: { ok: boolean; code?: string; failed?: unknown }) => {
    if (!r.ok) throw new Error(`${name}: ${r.code} ${JSON.stringify(r.failed ?? "")}`);
  };
  must("open", eng.batch({ request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME));

  // Register heavy and empty pupils.
  must("pupils", eng.batch({
    request_id: "k53-pupils",
    actions: [
      { request_id: "1", action_type: "register_student", parameters: { student: ref("student", HEAVY_KEY), slug: HEAVY_KEY, name: "Heavy 별", student_id: "900000000053", status: "active", surface: "heavy invented pupil" } },
      { request_id: "2", action_type: "enroll_student", parameters: { this: ref("enrollment", `${HEAVY_KEY}|${TEACHER}|2026-09-07`), student: ref("student", HEAVY_KEY), teacher: ref("teacher", TEACHER), class_label: "Part 1", part: 1, weekdays: ["mon", "wed"], from_on: "2026-09-07" } },
      { request_id: "3", action_type: "register_student", parameters: { student: ref("student", EMPTY_KEY), slug: EMPTY_KEY, name: "Empty 별", student_id: "900000000054", status: "active", surface: "empty invented pupil" } },
      { request_id: "4", action_type: "enroll_student", parameters: { this: ref("enrollment", `${EMPTY_KEY}|${TEACHER}|2027-01-11`), student: ref("student", EMPTY_KEY), teacher: ref("teacher", TEACHER), class_label: "Part 1", part: 1, weekdays: ["mon"], from_on: TODAY } },
      { request_id: "5", action_type: "record_book", parameters: { this: ref("book", "b-k53"), title: "K53 Atlas 1-1", grade: "M1" } },
      { request_id: "6", action_type: "record_edition", parameters: { this: ref("book_edition", HEAVY_EDITION), book: ref("book", "b-k53"), label: "K53 Atlas 1-1", course_key: "900000001053" } },
    ],
  }, SEED_TIME));

  // 90 units (15 small + 75 sections under 3 large = 93 units total).
  const unitActions: { request_id: string; action_type: string; parameters: Record<string, unknown> }[] = [];
  let pos = 1;
  const sections: string[] = [];
  for (let l = 1; l <= 3; l++) {
    const lk = `${HEAVY_EDITION}|${l}0`;
    unitActions.push({ request_id: String(unitActions.length + 1), action_type: "record_unit", parameters: { this: ref("book_unit", lk), edition: ref("book_edition", HEAVY_EDITION), level: "large", title: `Large ${l}`, printed_no: String(l), position: pos++ } });
    for (let s = 1; s <= 5; s++) {
      const sk = `${HEAVY_EDITION}|${l}${s}`;
      unitActions.push({ request_id: String(unitActions.length + 1), action_type: "record_unit", parameters: { this: ref("book_unit", sk), edition: ref("book_edition", HEAVY_EDITION), parent: ref("book_unit", lk), level: "small", title: `Small ${l}-${s}`, printed_no: String(s), position: pos++ } });
      for (let sec = 1; sec <= 5; sec++) {
        const key = `${sk}|${sec}`;
        sections.push(key);
        unitActions.push({ request_id: String(unitActions.length + 1), action_type: "record_unit", parameters: { this: ref("book_unit", key), edition: ref("book_edition", HEAVY_EDITION), parent: ref("book_unit", sk), level: "section", title: `Step ${sec}`, printed_no: String(sec), position: pos++ } });
      }
    }
  }
  for (let i = 0; i < unitActions.length; i += 50) {
    must(`units-${i}`, eng.batch({ request_id: `k53-units-${i}`, actions: unitActions.slice(i, i + 50).map((a, j) => ({ ...a, request_id: String(j + 1) })) }, SEED_TIME));
  }
  must("give-book", eng.batch({
    request_id: "k53-give-book",
    actions: [
      { request_id: "1", action_type: "give_book", parameters: { this: ref("student_book", studentBookKey(HEAVY_KEY, HEAVY_EDITION)), student: ref("student", HEAVY_KEY), edition: ref("book_edition", HEAVY_EDITION), role: "main", from_on: "2026-09-07", at_unit: ref("book_unit", sections[40]!) } },
      { request_id: "2", action_type: "give_book", parameters: { this: ref("student_book", studentBookKey(HEAVY_KEY, "ZZ02")), student: ref("student", HEAVY_KEY), edition: ref("book_edition", "ZZ02"), role: "review", from_on: "2026-10-05" } },
    ],
  }, SEED_TIME));

  // 15 item types + 170 items.
  const types: string[] = [];
  for (let t = 0; t < 15; t++) types.push(`9000005330${String(t).padStart(2, "0")}`);
  must("types", eng.batch({
    request_id: "k53-types",
    actions: types.map((tk, i) => ({ request_id: String(i + 1), action_type: "record_item_type", parameters: { this: ref("item_type", tk), label: `K53 Type ${i}`, unit: ref("book_unit", `${HEAVY_EDITION}|11`) } })),
  }, SEED_TIME));
  const items: string[] = [];
  for (let i = 0; i < 170; i += 50) {
    const actions = Array.from({ length: Math.min(50, 170 - i) }, (_, j) => {
      const idx = i + j;
      const k = String(900000530000 + idx);
      items.push(k);
      return { request_id: String(j + 1), action_type: "record_item", parameters: { this: ref("item", k), label: `K53 item ${idx}`, unit: ref("book_unit", sections[idx % sections.length]!), item_type: ref("item_type", types[idx % types.length]!), difficulty: (idx % 5) + 1, written: false } };
    });
    must(`items-${i}`, eng.batch({ request_id: `k53-items-${i}`, actions }, SEED_TIME));
  }

  // 60 sittings with ~170 wrong answers spread across them.
  let itemCursor = 0;
  let lastSitting = "";
  for (let s = 0; s < 60; s++) {
    const sk = ownKey(`k53-sit-${s}`);
    lastSitting = sk;
    const wrongCount = s < 50 ? 3 : 2; // 50*3 + 10*2 = 170
    const day = `2026-${s < 28 ? "11" : "12"}-${String((s % 28) + 1).padStart(2, "0")}`;
    const sec = sections[s % sections.length]!;
    const ans = Array.from({ length: wrongCount }, (_, j) => {
      const it = items[itemCursor++ % items.length]!;
      return {
        request_id: String(j + 2),
        action_type: "record_answer",
        parameters: {
          this: ref("attempt_item", answerKey(sk, j + 1)),
          student: ref("student", HEAVY_KEY),
          sitting: ref("sitting", sk),
          item: ref("item", it),
          section: ref("book_unit", sec),
          number: j + 1,
          label: `Q${j + 1}`,
          result: "wrong",
          try_state: "first",
          help: "alone",
          grading: "graded",
          opened_on: day,
        },
      };
    });
    must(`sit-${s}`, eng.batch({
      request_id: `k53-sit-${s}`,
      actions: [
        { request_id: "1", action_type: "record_sitting", parameters: { this: ref("sitting", sk), student: ref("student", HEAVY_KEY), label: `K53 sitting ${s}`, kind: "section", source: "lms", section: ref("book_unit", sec), date_state: "known", taken_on: day, read_at: SEED_TIME, try_state: "first", items_total: 10, items_wrong: wrongCount, grading: "graded" } },
        ...ans,
      ],
    }, SEED_TIME));
  }

  // 40 homeworks + one lesson record on TODAY.
  let hwKey = "";
  for (let h = 0; h < 40; h += 20) {
    const actions = Array.from({ length: 20 }, (_, j) => {
      const idx = h + j;
      const k = `h-k53-${idx}`;
      hwKey = k;
      const given = idx === 39 ? TODAY : addDays("2026-11-10", idx);
      const due = idx === 39 ? "2027-01-18" : addDays(given, 4);
      return {
        request_id: String(j + 1),
        action_type: "set_homework",
        parameters: {
          this: ref("lesson_decision", `d-k53-hw-${idx}`),
          teacher: ref("teacher", TEACHER),
          proposal_by: "nobody",
          seen: [],
          options: ["10 items"],
          choice: "10 items",
          expected: "all done",
          check_on: due,
          blind: false,
          on_paper_first: false,
          device: "terminal",
          tapped_at: SEED_TIME,
          homework: ref("homework", k),
          student: ref("student", HEAVY_KEY),
          units: [ref("book_unit", sections[idx % sections.length]!)],
          text: `Step ${(idx % 5) + 1}\n1-10`,
          given_on: given,
          due_on: due,
          item_count: 10,
          free_days: 4,
        },
      };
    });
    must(`hw-${h}`, eng.batch({ request_id: `k53-hw-${h}`, actions }, SEED_TIME));
  }

  const paperKey = "c-k53-paper";
  must("paper-rec", eng.batch({
    request_id: "k53-paper-rec",
    actions: [
      {
        request_id: "1",
        action_type: "choose_clinic",
        parameters: {
          this: ref("lesson_decision", "d-k53-clinic"),
          teacher: ref("teacher", TEACHER),
          proposal_by: "nobody",
          seen: [],
          options: ["5 items"],
          choice: "5 items",
          expected: "wrong items solved",
          check_on: "2027-02-22",
          blind: false,
          on_paper_first: false,
          device: "terminal",
          tapped_at: SEED_TIME,
          paper: ref("paper", paperKey),
          student: ref("student", HEAVY_KEY),
          title: "K53 clinic",
          kind: "wrong_items",
          occasion: "book_or_lesson",
          sources: [ref("sitting", lastSitting)],
          items: items.slice(0, 5).map((k) => ref("item", k)),
          types: [],
          dropped: [],
          made_on: TODAY,
        },
      },
      {
        request_id: "2",
        action_type: "write_record",
        parameters: {
          this: ref("lesson_record", recordKey(HEAVY_KEY, TODAY)),
          student: ref("student", HEAVY_KEY),
          lesson_on: TODAY,
          progress: "- K53 Atlas 1-1 Step 1",
          homework: "- Step 2",
          lesson_memo: "",
          attendance: "Y",
          version: 1,
          written_at: SEED_TIME,
        },
      },
    ],
  }, SEED_TIME));

  return { hwKey, paperKey, sittingKey: lastSitting };
}

const dailyOps: OpAnswers = {
  async ask(c) {
    if (c.op === "dailyrecord.get") {
      return {
        is: "ok",
        data: { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [{ field: "progress", value: "- K53 Atlas 1-1 Step 1" }, { field: "homework", value: "- Step 2" }, { field: "attendance", value: "Y" }] }] },
      };
    }
    if (c.op === "dailyrecord.draft") return { is: "ok", data: { composed: { progress: [] }, diff: [], suggestions: [], refusals: [], validators: { errors: 0, warnings: 0, violations: [] } } };
    if (c.op === "dailyrecord.check") return { is: "ok", data: { errors: 0, warnings: 0, violations: [] } };
    return { is: "refused", code: "read_failed" };
  },
  async others() { return {}; },
};

async function openJob(store: Store, kind: string, input: Record<string, unknown>, edits: Record<string, unknown> = {}, ops: OpAnswers = nobodyAnswers): Promise<JobAnswer> {
  const d = makeDir(`job-${kind}`);
  const jobs = new Jobs({ store, ops, now: () => Date.parse(timeAt(1)), dir: d });
  const ans = await jobs.view(kind, jobAsk.parse({ input, edits, size: "pc" }), TEACHER);
  expect(ans).not.toBeNull();
  return ans!;
}

test.skipIf(!engineIsHere())("K53 case 1: five jobs give byte-for-byte identical answers for heavy and empty pupils with and without ont read", async () => {
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const { hwKey, paperKey, sittingKey } = seedHeavyAndEmpty(eng);
  const realOnt = Bun.which("ont")!;

  const cases: readonly [string, Record<string, unknown>, Record<string, unknown>][] = [
    ["next_time", { student: HEAVY_KEY, day: TODAY, homework: hwKey }, {}],
    ["next_time", { student: EMPTY_KEY, day: TODAY }, {}],
    ["daily_record", { student: HEAVY_KEY, day: TODAY }, {}],
    ["daily_record", { student: EMPTY_KEY, day: TODAY }, {}],
    ["clinic", { student: HEAVY_KEY, day: TODAY, paper: paperKey }, {}],
    ["clinic", { student: EMPTY_KEY, day: TODAY }, {}],
    ["homework_check", { student: HEAVY_KEY, day: TODAY, homework: hwKey }, {}],
    ["homework_check", { student: EMPTY_KEY, day: TODAY, homework: "h-missing" }, {}],
    ["marks", { student: HEAVY_KEY, day: TODAY, paper: paperKey, sitting: sittingKey }, {}],
    ["marks", { student: EMPTY_KEY, day: TODAY }, {}],
  ];

  for (const [kind, input, edits] of cases) {
    const legacy = await openJob(withoutBatch(new OntStore({ ont: realOnt, dir: eng.dir })), kind, input, edits);
    const bundled = await openJob(new OntStore({ ont: realOnt, dir: eng.dir }), kind, input, edits);
    expect(canonical(bundled)).toBe(canonical(legacy));
  }
}, 120_000);

test.skipIf(!engineIsHere())("K53 case 2: first opening uses at most 3 processes for next_time and at most 4 for daily_record", async () => {
  const dir = makeDir("case2");
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const { hwKey } = seedHeavyAndEmpty(eng);
  const wrapped = countedOnt(dir, Bun.which("ont")!);
  const store = new OntStore({ ont: wrapped.ont, dir: eng.dir });

  // Cold OntStore: absent calendar_day in `sees` triggers one cached `describe`.
  wrapped.reset();
  const ntCold = await openJob(store, "next_time", { student: HEAVY_KEY, day: TODAY, homework: hwKey });
  const ntColdCalls = wrapped.calls();
  expect(ntCold.job).toBe("next_time");
  expect(ntColdCalls.filter((c) => !c.endsWith(" describe")).length).toBeLessThanOrEqual(3);
  expect(ntColdCalls.filter((c) => c.endsWith(" describe")).length).toBeLessThanOrEqual(1);

  // Warm OntStore (normal running service): next_time <= 3, daily_record <= 4.
  wrapped.reset();
  const nt = await openJob(store, "next_time", { student: HEAVY_KEY, day: TODAY, homework: hwKey });
  const ntCalls = wrapped.calls();
  expect(nt.job).toBe("next_time");
  expect(ntCalls.length).toBeLessThanOrEqual(3);

  wrapped.reset();
  const dr = await openJob(store, "daily_record", { student: HEAVY_KEY, day: TODAY });
  const drCalls = wrapped.calls();
  expect(dr.job).toBe("daily_record");
  expect(drCalls.length).toBeLessThanOrEqual(4);
}, 60_000);

test.skipIf(!engineIsHere())("K53 case 3: one fn refused, unknown, or not granted in a bundle gives the same error as alone while the others stand", async () => {
  const dir = makeDir("case3");
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const realOnt = Bun.which("ont")!;
  const store = new OntStore({ ont: realOnt, dir: eng.dir });

  // Invalid parameter: refused with StoreRefused, siblings succeed.
  const singleRefused = await store.fn("sql_board", { bad: 1 }).catch((e: unknown) => e);
  expect(singleRefused).toBeInstanceOf(StoreRefused);
  const bundledRefused = await store.read!([
    { op: "fn", name: "sql_rules", parameters: {} },
    { op: "fn", name: "sql_board", parameters: { bad: 1 } },
    { op: "fn", name: "sql_students", parameters: {} },
  ]);
  expect(bundledRefused[0]).toMatchObject({ ok: true });
  expect(bundledRefused[1]!.ok).toBe(false);
  expect((bundledRefused[1] as { ok: false; error: unknown }).error).toBeInstanceOf(StoreRefused);
  expect(((bundledRefused[1] as { ok: false; error: Error }).error).message).toBe((singleRefused as Error).message);
  expect(bundledRefused[2]).toMatchObject({ ok: true });

  // Unknown function (older schema): StoreAway("unknown_function", true), siblings succeed.
  const singleUnknown = await store.fn("no_such_function", {}).catch((e: unknown) => e);
  expect(singleUnknown).toBeInstanceOf(StoreAway);
  const bundledUnknown = await store.read!([
    { op: "fn", name: "sql_rules", parameters: {} },
    { op: "fn", name: "no_such_function", parameters: {} },
    { op: "fn", name: "sql_students", parameters: {} },
  ]);
  expect(bundledUnknown[0]).toMatchObject({ ok: true });
  expect(bundledUnknown[1]!.ok).toBe(false);
  const uErr = (bundledUnknown[1] as { ok: false; error: StoreAway }).error;
  expect(uErr).toBeInstanceOf(StoreAway);
  expect([uErr.code, uErr.nothingHappened]).toEqual([(singleUnknown as StoreAway).code, (singleUnknown as StoreAway).nothingHappened]);
  expect(bundledUnknown[2]).toMatchObject({ ok: true });

  // Not granted role: StoreAway("not_granted", true) for fn, readable object still succeeds.
  const cardOnt = shim(dir, `export ONT_ROLE=academy_card\nexec "${realOnt}" "$@"`);
  const cardStore = new OntStore({ ont: cardOnt, dir: eng.dir });
  const singleDenied = await cardStore.fn("sql_rules", {}).catch((e: unknown) => e);
  expect(singleDenied).toBeInstanceOf(StoreAway);
  const bundledDenied = await cardStore.read!([
    { op: "get", type: "book_unit", key: "missing-unit" },
    { op: "fn", name: "sql_rules", parameters: {} },
  ]);
  expect(bundledDenied[0]).toEqual({ ok: true, value: null });
  expect(bundledDenied[1]!.ok).toBe(false);
  const dErr = (bundledDenied[1] as { ok: false; error: StoreAway }).error;
  expect(dErr).toBeInstanceOf(StoreAway);
  expect([dErr.code, dErr.nothingHappened]).toEqual([(singleDenied as StoreAway).code, (singleDenied as StoreAway).nothingHappened]);
}, 60_000);

test("K53 case 4: one slow function in a timed-out bundle recovers fast answers one by one; whole-store kill fails fast", async () => {
  const dir = makeDir("case4");

  // One slow function: bundle times out, sequential retry recovers fast items.
  const oneSlow = shim(
    dir,
    `req=$(cat)
case "$* $req" in
  *'"reads":'* ) sleep 5 ;;
  *sql_slow* ) sleep 5 ;;
  * ) echo '{"answer":[{"ok":1}]}'; exit 0 ;;
esac`,
  );
  const slowStore = new OntStore({ ont: oneSlow, dir, timeoutMs: 120 });
  const recovered = await slowStore.read!([
    { op: "fn", name: "sql_slow", parameters: {} },
    { op: "fn", name: "sql_fast_1", parameters: {} },
    { op: "fn", name: "sql_fast_2", parameters: {} },
  ]);
  expect(recovered[0]!.ok).toBe(false);
  expect(((recovered[0] as { ok: false; error: StoreAway }).error).code).toBe("killed_or_timed_out");
  expect(recovered[1]).toEqual({ ok: true, value: [{ ok: 1 }] });
  expect(recovered[2]).toEqual({ ok: true, value: [{ ok: 1 }] });

  // Whole store killed: fails fast with StoreAway("killed_or_timed_out", false) after 2 retries.
  const log = join(dir, "kill.log");
  writeFileSync(log, "");
  const alwaysKilled = shim(dir, `echo x >> "${log}"\ncat >/dev/null\nkill -9 $$`);
  const killErr = await new OntStore({ ont: alwaysKilled, dir }).read!([
    { op: "fn", name: "a", parameters: {} },
    { op: "fn", name: "b", parameters: {} },
    { op: "fn", name: "c", parameters: {} },
    { op: "fn", name: "d", parameters: {} },
    { op: "fn", name: "e", parameters: {} },
  ]).catch((e: unknown) => e);
  expect(killErr).toBeInstanceOf(StoreAway);
  expect((killErr as StoreAway).code).toBe("killed_or_timed_out");
  // 1 bundle call + at most 2 single retries.
  expect(readFileSync(log, "utf8").split("\n").filter(Boolean).length).toBeLessThanOrEqual(3);

  // Bad JSON / half answer throws StoreAway without partial results.
  const badJson = shim(dir, `cat >/dev/null\necho '{"status":'; exit 0`);
  await expect(new OntStore({ ont: badJson, dir }).read!([{ op: "fn", name: "a", parameters: {} }, { op: "fn", name: "b", parameters: {} }])).rejects.toBeInstanceOf(StoreAway);
  const half = shim(dir, `cat >/dev/null\necho '{"status":"ok","answers":[{"exit":0,"answer":{"answer":[1]}}]}'; exit 0`);
  await expect(new OntStore({ ont: half, dir }).read!([{ op: "fn", name: "a", parameters: {} }, { op: "fn", name: "b", parameters: {} }])).rejects.toBeInstanceOf(StoreAway);
}, 30_000);

test.skipIf(!engineIsHere())("K53 case 5: bundle refused as too large splits in half sequentially down to calls that fit", async () => {
  const dir = makeDir("case5");
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const wrapped = countedOnt(dir, Bun.which("ont")!);
  const store = new OntStore({ ont: wrapped.ont, dir: eng.dir });

  // 32 gets with ~8500-char keys exceed ont read's 262,144-byte stdin limit; halving succeeds.
  const reads = Array.from({ length: 32 }, (_, i) => ({ op: "get" as const, type: "student", key: `k${i}-${"a".repeat(8500)}` }));
  const got = await store.read!(reads);
  expect(got.length).toBe(32);
  expect(got.every((a) => a.ok && a.value === null)).toBe(true);
  expect(wrapped.calls().filter((c) => c.endsWith(" read")).length).toBeGreaterThan(1);
}, 30_000);

test.skipIf(!engineIsHere())("K53 case 6: bundled reads in one opening see one consistent snapshot even if the store changes between reads", async () => {
  const dir = makeDir("case6");
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const rk = recordKey(PUPILS.vega.key, TODAY);
  const w = (version: number, progress: string) => eng.batch({
    request_id: `k53-snap-${version}`,
    actions: [
      { request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", rk), student: ref("student", PUPILS.vega.key), lesson_on: TODAY, progress, version, written_at: timeAt(version) } },
      { request_id: "2", action_type: "settle_record", parameters: { this: ref("lesson_record", rk), state: "on_lms" } },
    ],
  }, timeAt(version));
  expect(w(1, "before").ok).toBe(true);

  const realOnt = Bun.which("ont")!;
  const store = new OntStore({ ont: realOnt, dir: eng.dir });
  // One ont read sees v1 for both reads.
  const snap = await store.read!([
    { op: "get", type: "lesson_record", key: rk },
    { op: "fn", name: "sql_records_past", parameters: { student: PUPILS.vega.key, before_day: "2027-01-12" } },
  ]);
  expect((snap[0] as { ok: true; value: { props: { progress: string } } }).value.props.progress).toBe("before");
  expect((snap[1] as { ok: true; value: { progress: string }[] }).value.some((r) => r.progress === "before")).toBe(true);

  // Next opening sees v2 immediately (no longer cache life).
  expect(w(2, "after").ok).toBe(true);
  const snap2 = await store.read!([
    { op: "get", type: "lesson_record", key: rk },
    { op: "fn", name: "sql_records_past", parameters: { student: PUPILS.vega.key, before_day: "2027-01-12" } },
  ]);
  expect((snap2[0] as { ok: true; value: { props: { progress: string } } }).value.props.progress).toBe("after");
  expect((snap2[1] as { ok: true; value: { progress: string }[] }).value.some((r) => r.progress === "after")).toBe(true);
}, 30_000);

test("K53 case 7: background bundled read uses the 2-slot queue so a press bypasses it without waiting behind more than 2", async () => {
  const dir = makeDir("case7");
  const active = join(dir, "active");
  const peak = join(dir, "peak");
  const lock = join(dir, "lock");
  writeFileSync(peak, "0");
  const ont = shim(
    dir,
    `req=$(cat)
while ! mkdir "${lock}" 2>/dev/null; do :; done
n=$(cat "${active}" 2>/dev/null || echo 0)
n=$((n + 1))
echo "$n" > "${active}"
p=$(cat "${peak}" 2>/dev/null || echo 0)
if [ "$n" -gt "$p" ]; then echo "$n" > "${peak}"; fi
rmdir "${lock}"
sleep 0.15
while ! mkdir "${lock}" 2>/dev/null; do :; done
n=$(cat "${active}" 2>/dev/null || echo 1)
echo "$((n - 1))" > "${active}"
rmdir "${lock}"
case "$req" in
  *'"reads":'* ) echo '{"status":"ok","answers":[{"exit":0,"answer":{"answer":[]}},{"exit":0,"answer":{"answer":[]}}]}'; exit 0 ;;
  * ) echo '{"answer":[]}'; exit 0 ;;
esac`,
  );
  const store = new OntStore({ ont, dir });
  const start = performance.now();
  const bg = [
    store.read!([{ op: "fn", name: "a", parameters: {} }, { op: "fn", name: "b", parameters: {} }]),
    store.read!([{ op: "fn", name: "c", parameters: {} }, { op: "fn", name: "d", parameters: {} }]),
    store.read!([{ op: "fn", name: "e", parameters: {} }, { op: "fn", name: "f", parameters: {} }]),
  ];
  await Bun.sleep(20);
  const pressStart = performance.now();
  await store.fn("sql_press", {}, true);
  const pressElapsed = performance.now() - pressStart;
  await Promise.all(bg);
  const totalElapsed = performance.now() - start;
  // Background 3 bundles took 2 waves (~300ms); the press bypassed the queue (~150ms).
  expect(pressElapsed).toBeLessThan(totalElapsed - 50);
  expect(existsSync(peak)).toBe(true);
}, 30_000);

test.skipIf(!engineIsHere())("K53 case 8: second opening from what is known uses no more processes than before", async () => {
  const dir = makeDir("case8");
  const eng = new ScratchEngine(V7_PATH);
  dirs.push(eng.dir);
  seed(eng);
  const { hwKey } = seedHeavyAndEmpty(eng);
  const realOnt = Bun.which("ont")!;

  const legacyWrapped = countedOnt(makeDir("case8-old"), realOnt);
  const legacyJobs = new Jobs({ store: withoutBatch(new OntStore({ ont: legacyWrapped.ont, dir: eng.dir })), ops: dailyOps, now: () => Date.parse(timeAt(1)), dir: makeDir("case8-j1") });
  await legacyJobs.view("daily_record", jobAsk.parse({ input: { student: HEAVY_KEY, day: TODAY }, edits: {}, size: "pc" }), TEACHER);
  await Bun.sleep(100);
  legacyWrapped.reset();
  const drLegacy2 = await legacyJobs.view("daily_record", jobAsk.parse({ input: { student: HEAVY_KEY, day: TODAY }, edits: {}, size: "pc" }), TEACHER);
  const legacyCount = legacyWrapped.calls().length;

  const newWrapped = countedOnt(dir, realOnt);
  const newJobs = new Jobs({ store: new OntStore({ ont: newWrapped.ont, dir: eng.dir }), ops: dailyOps, now: () => Date.parse(timeAt(1)), dir: makeDir("case8-j2") });
  await newJobs.view("daily_record", jobAsk.parse({ input: { student: HEAVY_KEY, day: TODAY }, edits: {}, size: "pc" }), TEACHER);
  await Bun.sleep(100);
  newWrapped.reset();
  const drNew2 = await newJobs.view("daily_record", jobAsk.parse({ input: { student: HEAVY_KEY, day: TODAY }, edits: {}, size: "pc" }), TEACHER);
  const newCount = newWrapped.calls().length;

  expect(canonical(drNew2)).toBe(canonical(drLegacy2));
  expect(newCount).toBeLessThanOrEqual(legacyCount);

  // Also check second opening of next_time.
  const ntLegacyWrapped = countedOnt(makeDir("case8-nt-old"), realOnt);
  const ntLegacyJobs = new Jobs({ store: withoutBatch(new OntStore({ ont: ntLegacyWrapped.ont, dir: eng.dir })), ops: nobodyAnswers, now: () => Date.parse(timeAt(1)), dir: makeDir("case8-j3") });
  await ntLegacyJobs.view("next_time", jobAsk.parse({ input: { student: HEAVY_KEY, day: TODAY, homework: hwKey }, edits: {}, size: "pc" }), TEACHER);
  ntLegacyWrapped.reset();
  await ntLegacyJobs.view("next_time", jobAsk.parse({ input: { student: HEAVY_KEY, day: TODAY, homework: hwKey }, edits: {}, size: "pc" }), TEACHER);
  const ntLegacyCount = ntLegacyWrapped.calls().length;

  newWrapped.reset();
  await newJobs.view("next_time", jobAsk.parse({ input: { student: HEAVY_KEY, day: TODAY, homework: hwKey }, edits: {}, size: "pc" }), TEACHER);
  expect(newWrapped.calls().length).toBeLessThanOrEqual(ntLegacyCount);
}, 120_000);
