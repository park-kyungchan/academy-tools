/**
 * K30 tests for `from-record` (Items 1 & 7):
 * - rest of a day copied before gives no new row, and copy run after gives none either
 * - run twice, the same rows
 * - a press stands beside a read-back of the same day (never replaced or doubled)
 * - differing standing row is reported in drift and never overwritten
 * - without --rest only set_homework runs
 * - device is "read_back" by default ("terminal" with --way terminal), copied_day empty, isCopied false, --said sets reason
 * Invented pupils only.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../contract/canonical.ts";
import { createHash } from "node:crypto";
import { isCopied, recordKey, storeRef as ref } from "../../contract/keys.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { engineIsHere, ScratchEngine } from "../../contract/schema/try/engine.ts";
import { asSix } from "../../copy/back.ts";
import { CLOCKED, derive, type Sources } from "../../copy/derive.ts";
import { books, MIRA, READINGS, TODAY, VEGA, writeAll } from "../../copy/invented/sources.ts";
import { readCache, readDays, readMemory } from "../../copy/sources.ts";
import { Engine, InMemory, settle, write } from "../../copy/store.ts";
import { homeworkStepsFromRecords, recordsFromStore, runFromRecord, type SavedRecord } from "../derive.ts";
import { main as runCli } from "../run.ts";

// Each batch and each question is a run of the engine: some tests need five seconds, the limit of bun, with nothing beside them.
setDefaultTimeout(60_000);

const dir = mkdtempSync(join(tmpdir(), "gang-a-from-record-"));
const NOW = "2027-01-11T01:00:00Z";
const KEYS = { "vega-star": "p-aaaaaaaaaa", "mira-star": "p-bbbbbbbbbb" };
const V = KEYS["vega-star"], M = KEYS["mira-star"];
const v7 = await Bun.file(V7_PATH).json();

let src: Sources;
beforeAll(() => {
  const at = writeAll(dir);
  src = {
    memory: readMemory(join(dir, "academy_memory.sqlite")),
    cache: readCache(join(dir, "edu-ops-cache.sqlite"), [VEGA, MIRA]),
    days: readDays(at.days),
    readings: READINGS,
    books: books(),
  };
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function storeWithPeopleAndBooks(): InMemory {
  const d = derive(src, KEYS, TODAY);
  const t = new InMemory(v7);
  // Seed everything except lesson_record, paper, homework, and lesson_decision for the target day.
  const baseSteps = d.steps.filter((s) =>
    !s.makes.some((m) => ["lesson_record", "paper", "homework"].includes(m.type))
  );
  write(t, baseSteps, CLOCKED, NOW);
  return t;
}

describe("K30.1 from-record set_homework", () => {
  test("creates non-copied set_homework with exact text, device read_back/terminal, optional --said, and idempotent second run", () => {
    const t = storeWithPeopleAndBooks();
    const day = "2027-01-09";
    const hwText = "- 2027-01-11까지\n- 가우스 중1-1 1-1 6문항";
    const recs: SavedRecord[] = [{
      student: V,
      lesson_on: day,
      homework: hwText,
      progress: "Prime factors",
      lesson_memo: "",
      attendance: "Y",
      daily_test: "-1",
      previous_homework: "-1",
      read_at: `${day}T10:00:00Z`,
    }];

    const first = runFromRecord(t, { day, records: recs, said: "saved in terminal in a hurry", now: NOW });
    expect(first.written.steps).toBe(1);
    expect(first.written.drift).toEqual([]);
    // Without --rest, no lesson_record is created.
    expect(t.all("lesson_record")).toEqual([]);

    const hws = t.all("homework");
    expect(hws).toHaveLength(1);
    expect(hws[0]!.props["text"]).toBe(hwText);
    expect(hws[0]!.props["given_on"]).toBe(day);
    expect(hws[0]!.props["due_on"]).toBe("2027-01-11");
    expect(hws[0]!.props["item_count"]).toBe(6);

    const decKey = (hws[0]!.props["decision"] as { native_key: string }).native_key;
    expect(isCopied(decKey)).toBe(false);
    const dec = t.store.get("lesson_decision", decKey)!;
    expect(dec.props["device"]).toBe("read_back");
    expect(dec.props["proposal_by"]).toBe("nobody");
    expect(dec.props["blind"]).toBe(false);
    expect(dec.props["reason"]).toBe("saved in terminal in a hurry");
    expect(dec.props["copied_day"]).toBeUndefined();

    // Second run writes nothing.
    const second = runFromRecord(t, { day, records: recs, now: NOW });
    expect(second.written.steps).toBe(0);
    expect(second.homework.skipped).toEqual([{ student: V, day, reason: "there" }]);
    expect(t.all("homework")).toHaveLength(1);

    // --way terminal sets device "terminal" on another pupil.
    const miraRec: SavedRecord[] = [{ ...recs[0]!, student: M }];
    const termRun = runFromRecord(t, { day, student: M, way: "terminal", records: miraRec, now: NOW });
    expect(termRun.written.steps).toBe(1);
    const miraHw = t.all("homework").find((h) => (h.props["student"] as { native_key: string }).native_key === M)!;
    const miraDec = t.store.get("lesson_decision", (miraHw.props["decision"] as { native_key: string }).native_key)!;
    expect(miraDec.props["device"]).toBe("terminal");
    expect(miraDec.props["copied_day"]).toBeUndefined();
    expect(isCopied(miraDec.key)).toBe(false);
  });

  test("a record of the store that is only a draft, or approved and not saved, is no homework he gave; once on the LMS it is", () => {
    const day = "2027-01-09", key = recordKey(V, day), t = storeWithPeopleAndBooks();
    const act = (id: string, action_type: string, parameters: object): void => { expect(t.batch({ request_id: id, actions: [{ request_id: "1", action_type, parameters }] } as never, NOW)).toMatchObject({ ok: true }); };
    act("draft", "write_record", { this: ref("lesson_record", key), student: ref("student", V), lesson_on: day, progress: "", homework: "- 2027-01-11까지\n- 4-2 풀이", lesson_memo: "", attendance: "Y", version: 1, written_at: `${day}T10:00:00Z` });
    const run = (): unknown => { const r = runFromRecord(t, { day, now: NOW }); return [r.homework.skipped, t.all("homework").length, t.all("lesson_decision").filter((d) => d.props["kind"] === "set_homework").length]; };
    expect(recordsFromStore(t, day).map((r) => r.state)).toEqual(["draft"]);
    expect(run()).toEqual([[{ student: V, day, reason: "not_on_lms" }], 0, 0]);
    const approved = homeworkStepsFromRecords(t, recordsFromStore(t, day).map((r) => ({ ...r, state: "approved" })), { day });
    expect([approved.steps, approved.skipped]).toEqual([[], [{ student: V, day, reason: "not_on_lms" }]]);
    act("saved", "settle_record", { this: ref("lesson_record", key), state: "on_lms" });
    expect(run()).toEqual([[], 1, 1]);
  });

  test("teacher's press stands beside a read-back of the same day: never replaced or doubled", () => {
    const t = storeWithPeopleAndBooks();
    const day = "2027-01-09";
    const pressRes = t.batch({
      request_id: "teacher-press-1",
      actions: [{
        request_id: "1",
        action_type: "set_homework",
        parameters: {
          this: ref("lesson_decision", "d-his-own-press"),
          homework: ref("homework", "h-his-own-press"),
          teacher: ref("teacher", "t-1"),
          proposal_by: "nobody",
          seen: [],
          options: ["his"],
          choice: "his text",
          expected: "all done",
          check_on: "2027-01-11",
          blind: false,
          on_paper_first: false,
          device: "pc",
          tapped_at: `${day}T09:00:00Z`,
          student: ref("student", V),
          given_on: day,
          due_on: "2027-01-11",
          text: "- 2027-01-11까지\n- teacher pressed homework",
          units: [],
          item_count: 4,
          free_days: 1,
        },
      }],
    }, NOW);
    expect(pressRes.ok).toBe(true);

    const recs: SavedRecord[] = [{
      student: V,
      lesson_on: day,
      homework: "- 2027-01-11까지\n- different terminal text 9문항",
      progress: "",
      lesson_memo: "",
      attendance: "Y",
      daily_test: "-1",
      previous_homework: "-1",
      read_at: `${day}T10:00:00Z`,
    }];
    const res = runFromRecord(t, { day, records: recs, now: NOW });
    expect(res.written.steps).toBe(0);
    expect(res.homework.skipped).toEqual([{ student: V, day, reason: "explained" }]);
    expect(t.all("homework")).toHaveLength(1);
    expect(t.all("homework")[0]!.key).toBe("h-his-own-press");
    expect(t.all("homework")[0]!.props["text"]).toBe("- 2027-01-11까지\n- teacher pressed homework");
  });

  test("does not guess units when book name is missing or ambiguous", () => {
    const t = storeWithPeopleAndBooks();
    const day = "2027-01-09";
    const recs: SavedRecord[] = [{
      student: V,
      lesson_on: day,
      homework: "- 2027-01-11까지\n- some note without book 3문항",
      progress: "",
      lesson_memo: "",
      attendance: "Y",
      daily_test: "-1",
      previous_homework: "-1",
      read_at: `${day}T10:00:00Z`,
    }];
    const res = homeworkStepsFromRecords(t, recs, { day });
    expect(res.steps).toHaveLength(1);
    const hw = res.steps[0]!.makes.find((m) => m.type === "homework")!;
    expect(hw.props["units"]).toEqual([]);
  });
});

describe("K30.7 from-record --rest", () => {
  test("rest of a day copied before gives no new row, and copy run after gives none either; run twice gives same rows", () => {
    const d = derive(src, KEYS, TODAY);
    const targetDay = src.cache.records.find((r) => r.pupil === VEGA && r.cut === 0 && (r.progress || r.homework || r.memo))!.day;

    // Case A: copy ran BEFORE from-record --rest -> 0 new rows, 0 drift.
    const copied = new InMemory(v7);
    write(copied, d.steps, CLOCKED, NOW);
    const afterCopy = runFromRecord(copied, { day: targetDay, derived: d, rest: true, records: [], now: NOW });
    expect(afterCopy.written.steps).toBe(0);
    expect(afterCopy.written.drift).toEqual([]);

    // Case B: from-record --rest ran BEFORE copy -> copy writes the day's rows as `there`, 0 drift.
    const fresh = storeWithPeopleAndBooks();
    const firstRest = runFromRecord(fresh, { day: targetDay, derived: d, rest: true, records: [], now: NOW });
    expect(firstRest.written.steps).toBeGreaterThan(0);
    expect(firstRest.written.drift).toEqual([]);
    const recordKeysAfterFirst = fresh.all("lesson_record").map((o) => o.key).sort();
    const paperKeysAfterFirst = fresh.all("paper").map((o) => o.key).sort();

    // Run from-record --rest a second time -> 0 new rows, exact same keys.
    const secondRest = runFromRecord(fresh, { day: targetDay, derived: d, rest: true, records: [], now: NOW });
    expect(secondRest.written.steps).toBe(0);
    expect(secondRest.written.drift).toEqual([]);
    expect(fresh.all("lesson_record").map((o) => o.key).sort()).toEqual(recordKeysAfterFirst);
    expect(fresh.all("paper").map((o) => o.key).sort()).toEqual(paperKeysAfterFirst);

    // Now run full copy -> all rows made by from-record --rest match copy's exact keys (0 drift).
    const copyAfter = write(fresh, d.steps, CLOCKED, NOW);
    expect(copyAfter.drift).toEqual([]);
    // Exact same lesson_record and paper counts as a pure copy.
    expect(fresh.all("lesson_record").map((o) => o.key).sort()).toEqual(copied.all("lesson_record").map((o) => o.key).sort());
    expect(fresh.all("paper").map((o) => o.key).sort()).toEqual(copied.all("paper").map((o) => o.key).sort());
  });

  test("paper day copied before gives no new paper row, and standing differing row is reported in drift and never overwritten", () => {
    const d = derive(src, KEYS, TODAY);
    const paperDay = src.days.papers.find((p) => p.printed === true && !p.replaced)!.day;

    const copied = new InMemory(v7);
    write(copied, d.steps, CLOCKED, NOW);
    const restOnCopied = runFromRecord(copied, { day: paperDay, derived: d, rest: true, records: [], now: NOW });
    expect(restOnCopied.written.steps).toBe(0);
    expect(restOnCopied.written.drift).toEqual([]);

    // Differing lesson_record is reported in drift and never overwritten.
    const recDay = "2027-01-09";
    const key = recordKey(V, recDay);
    const t = storeWithPeopleAndBooks();
    t.batch({
      request_id: "seed-existing-record",
      actions: [
        { request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", key), student: ref("student", V), lesson_on: recDay, progress: "original text", homework: "", lesson_memo: "", version: 1, written_at: NOW } },
        { request_id: "2", action_type: "settle_record", parameters: { this: ref("lesson_record", key), state: "on_lms" } },
      ],
    }, NOW);
    const res = runFromRecord(t, {
      day: recDay,
      rest: true,
      records: [{
        student: V,
        lesson_on: recDay,
        homework: "",
        progress: "different text from later read",
        lesson_memo: "",
        attendance: "Y",
        daily_test: "-1",
        previous_homework: "-1",
        read_at: NOW,
      }],
      now: NOW,
    });
    expect(res.written.drift.length).toBeGreaterThan(0);
    expect(res.written.drift[0]).toMatchObject({ type: "lesson_record", key });
    expect(res.written.drift[0]!.fields).toContain("progress");
    expect(t.store.get("lesson_record", key)!.props["progress"]).toBe("original text");
  });
});

describe.skipIf(!engineIsHere())("K32.5 from-record run.ts prints skipped reason counts", () => {
  test("CLI output adds a `skipped:` line with count per reason and no pupil names or keys", () => {
    const cliDir = mkdtempSync(join(tmpdir(), "gang-a-fr-cli-"));
    const se = new ScratchEngine(V7_PATH);
    try {
      const storeDir = se.dir;
      const d = derive(src, KEYS, TODAY);
      const baseSteps = d.steps.filter((s) => !s.makes.some((m) => ["lesson_record", "paper", "homework"].includes(m.type)));
      const eng = new Engine(storeDir);
      write(eng, baseSteps, CLOCKED, NOW);
      const day = "2027-01-09";
      // One already-explained homework for V, one without due day for M, one without due day for unknown pupil.
      eng.batch({
        request_id: "seed-explained",
        actions: [{
          request_id: "1",
          action_type: "set_homework",
          parameters: {
            this: ref("lesson_decision", "d-fr-existing"),
            homework: ref("homework", "h-fr-existing"),
            teacher: ref("teacher", "t-1"),
            proposal_by: "nobody",
            seen: [],
            options: ["his"],
            choice: "his",
            expected: "done",
            check_on: "2027-01-11",
            blind: false,
            on_paper_first: false,
            device: "pc",
            tapped_at: `${day}T09:00:00Z`,
            student: ref("student", V),
            given_on: day,
            due_on: "2027-01-11",
            text: "- 2027-01-11까지\n- existing",
            units: [],
            item_count: 1,
            free_days: 1,
          },
        }],
      }, NOW);
      settle(storeDir);

      const recordsFile = join(cliDir, "records.json");
      writeFileSync(recordsFile, JSON.stringify([
        { student: V, lesson_on: day, homework: "- 2027-01-11까지\n- different" },
        { student: M, lesson_on: day, homework: "no due line here" },
        { student: "p-unknown-xyz", lesson_on: day, homework: "- 2027-01-11까지\n- unknown pupil" },
      ]));

      const lines: string[] = [];
      const origWrite = process.stdout.write.bind(process.stdout);
      process.stdout.write = ((chunk: string | Uint8Array) => {
        lines.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;
      try {
        const code = runCli(["--store", storeDir, "--day", day, "--records", recordsFile], { now: NOW });
        expect(code).toBe(0);
      } finally {
        process.stdout.write = origWrite;
      }

      const out = lines.join("").trim().split("\n");
      expect(out).toHaveLength(2);
      expect(out[0]).toBe(`from-record ${day}: 0 steps written (0 actions), 3 skipped, 0 differ and were left`);
      expect(out[1]).toBe("skipped: explained 1, no_due_day 1, unknown_student 1");
      expect(out[1]).not.toContain(V);
      expect(out[1]).not.toContain(M);
      expect(out[1]).not.toContain("p-unknown-xyz");
    } finally {
      rmSync(se.dir, { recursive: true, force: true });
      rmSync(cliDir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!engineIsHere())("W24 from-record --steps-out", () => {
  test("writes mode 0600 steps file with digest; replaying on a second copy gives the same objects; second run has 0 batches; already_applied excluded", () => {
    const cliDir = mkdtempSync(join(tmpdir(), "gang-a-fr-steps-"));
    const se1 = new ScratchEngine(V7_PATH);
    const se2 = new ScratchEngine(V7_PATH);
    try {
      const d = derive(src, KEYS, TODAY);
      const baseSteps = d.steps.filter((s) => !s.makes.some((m) => ["lesson_record", "paper", "homework"].includes(m.type)));
      const e1 = new Engine(se1.dir);
      const e2 = new Engine(se2.dir);
      write(e1, baseSteps, CLOCKED, NOW);
      write(e2, baseSteps, CLOCKED, NOW);

      // Seed a teacher press for M on day: must stay untouched and NOT appear in steps-out.
      const day = "2027-01-09";
      const pressBatch = {
        request_id: "teacher-press-m-w24",
        actions: [{
          request_id: "1",
          action_type: "set_homework",
          parameters: {
            this: ref("lesson_decision", "d-his-m-w24"),
            homework: ref("homework", "h-his-m-w24"),
            teacher: ref("teacher", "t-1"),
            proposal_by: "nobody",
            seen: [],
            options: ["his"],
            choice: "his text",
            expected: "all done",
            check_on: "2027-01-11",
            blind: false,
            on_paper_first: false,
            device: "pc",
            tapped_at: `${day}T09:00:00Z`,
            student: ref("student", M),
            given_on: day,
            due_on: "2027-01-11",
            text: "- 2027-01-11까지\n- teacher pressed m",
            units: [],
            item_count: 3,
            free_days: 1,
          },
        }],
      };
      expect(e1.batch(pressBatch, NOW).ok).toBe(true);
      expect(e2.batch(pressBatch, NOW).ok).toBe(true);
      settle(se1.dir);
      settle(se2.dir);

      const recordsFile = join(cliDir, "records.json");
      writeFileSync(recordsFile, JSON.stringify([
        { student: V, lesson_on: day, homework: "- 2027-01-11까지\n- 가우스 중1-1 1-1 6문항", progress: "Prime", read_at: `${day}T10:00:00Z` },
        { student: M, lesson_on: day, homework: "- 2027-01-11까지\n- terminal text for m 9문항", progress: "Div", read_at: `${day}T10:00:00Z` },
      ]));

      const steps1Path = join(cliDir, "steps-1.json");
      const code1 = runCli(["--store", se1.dir, "--day", day, "--way", "terminal", "--rest", "--records", recordsFile, "--steps-out", steps1Path], { now: NOW });
      expect(code1).toBe(0);

      // Mode 0600 and valid digest over canonical { day, batches }.
      expect(statSync(steps1Path).mode & 0o777).toBe(0o600);
      const steps1 = JSON.parse(readFileSync(steps1Path, "utf8")) as {
        day: string;
        batches: { domain: string; agent?: string; session?: string; request_id: string; actions: unknown[] }[];
        sha256: string;
      };
      expect(steps1.day).toBe(day);
      expect(steps1.batches.length).toBeGreaterThan(0);
      const expectedDigest = createHash("sha256").update(canonical({ day: steps1.day, batches: steps1.batches })).digest("hex");
      expect(steps1.sha256).toBe(expectedDigest);
      // Every recorded batch carries domain, request_id, actions, and who/way (agent/session).
      for (const b of steps1.batches) {
        expect(b.domain).toBe("academy_memory");
        expect(typeof b.request_id).toBe("string");
        expect(b.agent).toBeTruthy();
        expect(b.session).toBeTruthy();
        expect(b.actions.length).toBeGreaterThan(0);
      }

      // Replay batches on the second copy via `ont action batch`: exact same objects as the first copy.
      for (const b of steps1.batches) {
        const res = e2.call(["action", "batch"], b);
        expect(res.status).toBe("ok");
        expect(res.result.outcome).toBe("applied");
      }
      // Replaying the same batch again returns already_applied.
      const again = e2.call(["action", "batch"], steps1.batches[0]!);
      expect(again.status).toBe("ok");
      expect(again.result.outcome).toBe("already_applied");

      for (const objType of ["homework", "lesson_decision", "lesson_record", "paper"] as const) {
        // The times (`decided_at`, `written_at`) are the clock of the engine at the batch, so they alone may differ.
        const all = (e: typeof e1): unknown[] => e.all(objType).map((x) => ({ ...x, props: Object.fromEntries(Object.entries(x.props).map(([k, v]) => [k, k.endsWith("_at") ? "engine" : v])) }));
        expect(all(e2)).toEqual(all(e1));
      }
      // Teacher's press on M is intact.
      expect(e2.all("homework").find((h) => h.key === "h-his-m-w24")?.props["text"]).toBe("- 2027-01-11까지\n- teacher pressed m");

      // Running from-record a second time on the same store writes 0 batches.
      const steps2Path = join(cliDir, "steps-2.json");
      const code2 = runCli(["--store", se1.dir, "--day", day, "--way", "terminal", "--rest", "--records", recordsFile, "--steps-out", steps2Path], { now: NOW });
      expect(code2).toBe(0);
      const steps2 = JSON.parse(readFileSync(steps2Path, "utf8")) as { day: string; batches: unknown[]; sha256: string };
      expect(steps2.day).toBe(day);
      expect(steps2.batches).toEqual([]);
      expect(steps2.sha256).toBe(createHash("sha256").update(canonical({ day, batches: [] })).digest("hex"));
    } finally {
      rmSync(se1.dir, { recursive: true, force: true });
      rmSync(se2.dir, { recursive: true, force: true });
      rmSync(cliDir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!engineIsHere())("after the move: --from holds the store of version 7 itself, as gang-a-install bring gives it", () => {
  test("a day that is only on the server comes in with its record; the store reads as version 6 had it; no corrected.json is needed", () => {
    const cliDir = mkdtempSync(join(tmpdir(), "gang-a-fr-moved-")), se = new ScratchEngine(V7_PATH);
    try {
      const d = derive(src, KEYS, TODAY), eng = new Engine(se.dir);
      const day = String(d.steps.flatMap((s) => s.makes).filter((m) => m.type === "lesson_record").map((m) => m.props["lesson_on"]).sort().at(-1));
      const ofDay = d.steps.flatMap((s) => s.makes).filter((m) => m.type === "lesson_record" && m.props["lesson_on"] === day).map((m) => m.key).sort();
      expect(ofDay.length).toBeGreaterThan(0);
      write(eng, d.steps.filter((s) => !s.makes.some((m) => m.type === "lesson_record" && m.props["lesson_on"] === day)), CLOCKED, NOW);
      settle(se.dir);
      const byKey = (a: { type: string; key: string }, b: { type: string; key: string }): number => `${a.type}|${a.key}`.localeCompare(`${b.type}|${b.key}`);
      const six = asSix(eng);
      expect(six.objects.map(({ type, key }) => ({ type, key })).sort(byKey)).toEqual(src.memory.objects.map(({ type, key }) => ({ type, key })).sort(byKey));

      const from = join(cliDir, "from"), pupils = join(cliDir, "pupils.json"), steps = join(cliDir, "steps.json");
      mkdirSync(from);
      copyFileSync(join(se.dir, "academy_memory.sqlite"), join(from, "academy_memory.sqlite"));
      copyFileSync(join(dir, "edu-ops-cache.sqlite"), join(from, "edu-ops-cache.sqlite"));
      copyFileSync(join(dir, "readings.json"), join(from, "readings.json"));
      // One of the two is on no list, as a pupil who came by the screen.
      writeFileSync(pupils, JSON.stringify({ "vega-star": V }));
      const code = runCli([`--store=${se.dir}`, `--day=${day}`, "--way=terminal", "--rest", `--from=${from}`, `--days=${join(dir, "days")}`, `--pupils=${pupils}`, `--steps-out=${steps}`], { now: NOW, books: books() });
      expect(code).toBe(0);
      expect(eng.all("lesson_record").filter((r) => r.props["lesson_on"] === day).map((r) => r.key).sort()).toEqual(ofDay);
      expect((JSON.parse(readFileSync(steps, "utf8")) as { batches: unknown[] }).batches.length).toBeGreaterThan(0);
    } finally {
      rmSync(se.dir, { recursive: true, force: true });
      rmSync(cliDir, { recursive: true, force: true });
    }
  }, 180_000);
});
