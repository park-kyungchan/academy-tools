import { Database } from "bun:sqlite";
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { V6_PATH, V7_PATH } from "../../contract/schema/build.ts";
import { storeRef as ref } from "../../contract/keys.ts";
import { leftOver, oldPart, wordsBack, writeOld } from "../back.ts";
import { OLD_ORDER, V7_ONLY } from "../derive.ts";
import { main as command } from "../run.ts";
import { Engine } from "../store.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- JSON schema and engine rows
const dir = mkdtempSync(join(tmpdir(), "gang-a-reminder-back-"));
const NOW = "2027-01-11T01:00:00Z";
const DUE = "2027-01-11";
const UNTIL = "2027-01-25";
const PUPIL_KEY = "p-aaaaaaaaaa";
const SLUG = "vega-star";

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const quiet = (f: () => number): { code: number; lines: string[] } => {
  const lines: string[] = [], old = console.log;
  console.log = (...xs: unknown[]) => lines.push(xs.map(String).join(" "));
  try { return { code: f(), lines }; } finally { console.log = old; }
};

const act = (request_id: string, action_type: string, parameters: Record<string, unknown>) => ({ request_id, action_type, parameters });

function seedReminders(storeDir: string): Engine {
  const v7 = Engine.open(storeDir, V7_PATH);
  const res = v7.batch({
    request_id: "b21-seed",
    actions: [
      act("1", "register_student", { student: ref("student", PUPIL_KEY), slug: SLUG, name: "Vega", status: "active" }),
      // 1. Whole-class notice with until_on (no student).
      act("2", "open_reminder", { reminder: ref("reminder", "R-CLASS"), text: "Winter break", due: DUE, kind: "parent_notice", provenance: "teacher_confirmed" }),
      act("3", "edit_reminder", { this: ref("reminder", "R-CLASS"), until_on: UNTIL, updated_at: NOW }),
      // 2. Pupil reminder with until_on.
      act("4", "open_reminder", { reminder: ref("reminder", "R-PUPIL"), student: ref("student", PUPIL_KEY), text: "Bring workbook", due: DUE, kind: "follow_up", provenance: "teacher_confirmed" }),
      act("5", "edit_reminder", { this: ref("reminder", "R-PUPIL"), until_on: UNTIL, updated_at: NOW }),
      // 3. Closed reminder with until_on.
      act("6", "open_reminder", { reminder: ref("reminder", "R-CLOSED"), student: ref("student", PUPIL_KEY), text: "Old notice", due: DUE, kind: "parent_notice", provenance: "teacher_confirmed" }),
      act("7", "edit_reminder", { this: ref("reminder", "R-CLOSED"), until_on: UNTIL, updated_at: NOW }),
      act("8", "close_reminder", { reminder: ref("reminder", "R-CLOSED"), updated_at: NOW }),
      // 4. Reminder without until_on.
      act("9", "open_reminder", { reminder: ref("reminder", "R-PLAIN"), student: ref("student", PUPIL_KEY), text: "Plain follow-up", due: DUE, kind: "follow_up", provenance: "teacher_confirmed" }),
    ],
  }, NOW);
  expect(res).toMatchObject({ ok: true });
  return v7;
}

describe("C44 v7-only properties on OLD_ORDER types (B9)", () => {
  test("C44 schema guard: every v7 property or enum value on OLD_ORDER lacking in v6 is listed in V7_ONLY", async () => {
    const v6 = await Bun.file(V6_PATH).json() as Any;
    const v7 = await Bun.file(V7_PATH).json() as Any;
    const unlisted: string[] = [];
    for (const type of OLD_ORDER) {
      const p6 = v6.object_types[type]?.properties ?? {};
      const p7 = v7.object_types[type]?.properties ?? {};
      const listed = new Set(V7_ONLY[type] ?? []);
      for (const [prop, def] of Object.entries<Any>(p7)) {
        if (!(prop in p6) && !listed.has(prop)) unlisted.push(`${type}.${prop}`);
        const vt = typeof def?.type === "object" ? def.type?.value_type ?? def.type?.items?.value_type : undefined;
        if (typeof vt === "string" && Array.isArray(v7.value_types[vt]?.enum)) {
          const e6 = new Set<string>(v6.value_types[vt]?.enum ?? []);
          for (const val of v7.value_types[vt].enum as string[]) {
            if (!e6.has(val)) unlisted.push(`${type}.${prop} (${vt}: ${val})`);
          }
        }
      }
    }
    expect(unlisted).toEqual([]);
  });

  test("C44 V7_ONLY contains no stale entries", async () => {
    const v6 = await Bun.file(V6_PATH).json() as Any;
    const v7 = await Bun.file(V7_PATH).json() as Any;
    const stale: string[] = [];
    for (const [type, props] of Object.entries(V7_ONLY)) {
      const p6 = v6.object_types[type]?.properties ?? {};
      const p7 = v7.object_types[type]?.properties ?? {};
      for (const prop of props ?? []) {
        if (!(prop in p7) || prop in p6) stale.push(`${type}.${prop}`);
      }
    }
    expect(stale).toEqual([]);
  });

  test.skipIf(!Engine.here())("C44 writeOld and leftOver handle class notice and pupil reminders with and without until_on", () => {
    const v7 = seedReminders(join(dir, "direct-v7"));
    const words = wordsBack(v7);
    const old = oldPart(v7);
    expect(old.objects.filter((o) => o.type === "reminder").every((o) => !("until_on" in o.props))).toBe(true);

    const v6 = Engine.open(join(dir, "direct-v6"), V6_PATH);
    writeOld(v7, v6, NOW);

    const got = new Map(v6.all("reminder").map((o) => [o.key, o.props]));
    expect([...got.keys()].sort()).toEqual(["R-CLASS", "R-CLOSED", "R-PLAIN", "R-PUPIL"]);
    expect(got.get("R-CLASS")).toMatchObject({ text: "Winter break", status: "open", due: DUE });
    expect(got.get("R-CLASS")?.["student"]).toBeUndefined();
    expect(got.get("R-CLASS")?.["until_on"]).toBeUndefined();
    expect(got.get("R-PUPIL")).toMatchObject({ student: ref("student", SLUG), text: "Bring workbook", status: "open", due: DUE });
    expect(got.get("R-PUPIL")?.["until_on"]).toBeUndefined();
    expect(got.get("R-CLOSED")).toMatchObject({ student: ref("student", SLUG), text: "Old notice", status: "closed", due: DUE });
    expect(got.get("R-CLOSED")?.["until_on"]).toBeUndefined();
    expect(got.get("R-PLAIN")).toMatchObject({ student: ref("student", SLUG), text: "Plain follow-up", status: "open", due: DUE });

    const left = leftOver(v7, ["reminder"], words, null);
    expect(left.counts).toEqual({ reminder: { all: 3, since: null } });
    expect(left.rows.sort((a, b) => a.key.localeCompare(b.key))).toEqual([
      { type: "reminder", key: "R-CLASS", pupil: "", since: null, props: { until_on: UNTIL } },
      { type: "reminder", key: "R-CLOSED", pupil: SLUG, since: null, props: { until_on: UNTIL } },
      { type: "reminder", key: "R-PUPIL", pupil: SLUG, since: null, props: { until_on: UNTIL } },
    ]);
  }, 60_000);

  test.skipIf(!Engine.here())("C44 copy/run.ts back --version-6 writes all reminders, keeps until_on in left.json, and exits 0", () => {
    const store = join(dir, "cli-v7");
    seedReminders(store);
    const db = new Database(join(store, "academy_memory.sqlite"));
    db.query("PRAGMA wal_checkpoint(TRUNCATE)").get();
    db.close();

    const copyStore = join(dir, "cli-copy");
    mkdirSync(copyStore, { recursive: true });
    rmSync(join(copyStore, "academy_memory.sqlite"), { force: true });
    writeFileSync(join(copyStore, "academy_memory.sqlite"), readFileSync(join(store, "academy_memory.sqlite")));
    const cdb = new Database(join(copyStore, "academy_memory.sqlite"));
    cdb.query("PRAGMA journal_mode=DELETE").get();
    cdb.close();

    const out = join(dir, "cli-out");
    const r = quiet(() => command(["back", `--store=${copyStore}`, `--out=${out}`, "--version-6"], { today: DUE }));
    const left = JSON.parse(readFileSync(join(out, "back", "left.json"), "utf8")) as { rows: Any[] };
    expect(left.rows.filter((x) => x.type === "reminder").sort((a, b) => a.key.localeCompare(b.key))).toMatchObject([
      { type: "reminder", key: "R-CLASS", pupil: "", props: { until_on: UNTIL } },
      { type: "reminder", key: "R-CLOSED", pupil: SLUG, props: { until_on: UNTIL } },
      { type: "reminder", key: "R-PUPIL", pupil: SLUG, props: { until_on: UNTIL } },
    ]);
    expect(existsSync(join(out, "back", "academy", "academy_memory.sqlite"))).toBe(true);
    const v6 = new Engine(join(out, "back", "academy"));
    expect(v6.all("reminder").map((o) => o.key).sort()).toEqual(["R-CLASS", "R-CLOSED", "R-PLAIN", "R-PUPIL"]);
    expect(r.code).toBe(0);
  }, 60_000);
});
