/**
 * Tries version 7 on the real engine, on a scratch store it makes itself, with the invented class:
 *   1. each new action is accepted once; 2. each criterion refuses by its own name; 3. the runner and the card
 *   cannot do what is his; 4. the stories of `cases.ts`, each on a store of its own; 5. every function answers;
 *   6. with `--day`, the whole lesson day runs in place of 1 to 4. `--refusals` runs 1 to 3 and `--stories` 4 alone, for two at a time;
 *   7. with `--term`, a whole term from a store that holds one teacher and nothing else (Q88), and nothing hangs at its end.
 * The store in memory gets the same calls, and every difference is an error.
 *
 *   bun contract/schema/try/rules.ts [--day | --term | --refusals | --stories] [--quiet] [--postgres=<socket directory of a throw-away server>]
 */
import { canonical } from "../../effect/approval.ts";
import { play, seed } from "../../invented/play.ts";
import { hanging, walk } from "../../invented/term.ts";
import { EXAM, PUPIL_LIST, PUPILS, SEED_TIME, TODAY } from "../../invented/class.ts";
import { storeRef } from "../../keys.ts";
import { MemoryStore } from "../../store/memory.ts";
import { PRESS_NAMES } from "../../messages/press.ts";
import { RUNNER_ACTIONS } from "../actions.ts";
import { V6_PATH, V7_PATH } from "../build.ts";
import { casesOf, FIRST_OUTCOME, goodCall, secondOutcome, STORIES, tellStory, type Outcomes } from "./cases.ts";
import { engineIsHere, ScratchEngine } from "./engine.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- the schema file is data
const schema: Any = await Bun.file(V7_PATH).json();
const older: Any = await Bun.file(V6_PATH).json();
export const NEW_ACTIONS: string[] = Object.keys(schema.action_types).filter((a) => !(a in older.action_types));

type Store = Pick<MemoryStore, "batch" | "scenario" | "get">;
export function outcomes(s: Store): Outcomes {
  const make = (id: string, a: { action_type: string; parameters: Record<string, unknown> }): string => {
    const r = s.batch({ request_id: id, actions: [{ ...a, request_id: "1" }] }, SEED_TIME);
    if (!r.ok) throw new Error(`${id}: ${r.failed.join(" ")}`);
    return r.edits[0]!.key;
  };
  const first = make("try-outcome-1", FIRST_OUTCOME);
  return { first, second: make("try-outcome-2", secondOutcome(first)) };
}
export interface Shown { action: string; code: string; ok: boolean; failed: string[] }
/** Accepted call and refusals of one action, in one scenario per case, so that no case leaves a trace. */
export function tryAction(s: Store, action: string, o: Outcomes): Shown[] {
  const accepted = s.scenario(goodCall(action), SEED_TIME);
  const bad = accepted.find((x) => !x.ok);
  return [
    { action, code: "accepted", ok: !bad, failed: bad ? [bad.code, ...bad.failed] : [] },
    ...casesOf(schema, action, o).map((c) => {
      const all = s.scenario(c.steps, SEED_TIME), last = all.at(-1)!;
      const setUp = all.slice(0, -1).every((x) => x.ok);
      // Where another criterion reads a property of the named object, the engine refuses before it comes to the
      // name of ours; it is refused all the same, and the table of words has a line for that code too.
      const named = last.failed.includes(c.code) || (c.code.endsWith("_missing") && last.code === "rule_reference_unavailable");
      return { action, code: c.code, ok: setUp && !last.ok && named, failed: setUp ? (last.failed.length ? last.failed : [last.code || "accepted"]) : ["set-up refused", ...all.slice(0, -1).flatMap((x) => x.failed)] };
    }),
  ];
}
let seeded: MemoryStore | undefined;
/** The seeded store, a new one at each call. It is made once, and nobody but `copy` touches the first. */
export function memoryStore(): MemoryStore {
  if (!seeded) seed(seeded = new MemoryStore(schema));
  return seeded.copy();
}

if (import.meta.main) {
  if (!engineIsHere()) { console.error("ont is not on this host: nothing was tried"); process.exit(3); }
  const quiet = Bun.argv.includes("--quiet");
  const socket = Bun.argv.find((a) => a.startsWith("--postgres="))?.slice("--postgres=".length);
  if (Bun.argv.includes("--term")) {
    const t = walk(new ScratchEngine(V7_PATH, socket)), wrong = [...t.wrong, ...PRESS_NAMES.filter((n) => !t.pressed.has(n)).map((n) => `never pressed: ${n}`), ...hanging(t.store).map((h) => `hangs: ${h}`)];
    for (const w of wrong) console.log(`NOT term: ${w}`);
    console.log(`${t.pressed.size} kinds of press, ${wrong.length} wrong`);
    process.exit(wrong.length ? 1 : 0);
  }
  const engine = new ScratchEngine(V7_PATH, socket), memory = memoryStore();
  seed(engine);
  console.log(`scratch store ${engine.dir}`);
  let wrong = 0, shown = 0;
  const say = (ok: boolean, line: string): void => { shown++; if (!ok) wrong++; if (!ok || !quiet) console.log(`${ok ? "ok " : "NOT"} ${line}`); };

  if (Bun.argv.includes("--day")) {
    const real = play(engine), inMemory = play(memory);
    for (const [i, r] of real.entries()) say(r.wrong.length === 0 && r.got === inMemory[i]!.got, `day ${r.step}: ${r.why} | ${r.got}${r.wrong.length ? ` | ${r.wrong.join("; ")}` : ""}`);
  } else {
    if (!Bun.argv.includes("--stories")) {
      const eo = outcomes(engine), mo = outcomes(memory);
      for (const action of NEW_ACTIONS) {
        const inMemory = tryAction(memory, action, mo);
        for (const [i, r] of tryAction(engine, action, eo).entries()) {
          const same = canonical(r.failed) === canonical(inMemory[i]!.failed);
          say(r.ok && same, `${r.action}: ${r.code}${r.ok ? "" : ` | got ${r.failed.join(" ")}`}${same ? "" : ` | memory ${inMemory[i]!.failed.join(" ")}`}`);
        }
      }
      // What only he may do is not granted to the runner, and the card that a model fills may write nothing.
      const his = NEW_ACTIONS.filter((a) => !RUNNER_ACTIONS.includes(a));
      for (const [role, action] of [...his.map((a) => ["academy_runner", a] as const), ["academy_card", "keep_field_note"], ["academy_card", "take_turn"], ["academy_card", "read_sitting"]] as const) {
        const a = engine.batch({ request_id: `try-${role}-${action}`.slice(0, 60), actions: [{ ...goodCall(action).at(-1)!, request_id: "1" }] }, SEED_TIME, role);
        say(!a.ok && a.code === "not_granted", `${role} may not ${action}${a.ok ? " | accepted" : a.code === "not_granted" ? "" : ` | ${a.code}`}`);
      }
      const days = { from_on: "2026-12-01", until_on: "2027-01-31" };
      for (const [name, args, may] of [["sql_book", { edition: "ZZ01" }, true], ["sql_standards", {}, true], ["sql_decisions_due", { today: "2027-03-01" }, false], ["sql_week", days, false], ["sql_student_by_alias", { alias: PUPILS.vega.lms }, false]] as const) {
        const code = engine.asked(name, args, "academy_card");
        say(may ? code === "" : code === "not_granted", `academy_card ${may ? "may" : "may not"} ask ${name}${code ? ` | ${code}` : ""}`);
      }
      // And what the runner keeps, it may: each is taken, or refused for what the store holds, never for the role.
      for (const action of RUNNER_ACTIONS.filter((a) => NEW_ACTIONS.includes(a))) {
        // The store in memory knows no roles; it gets the same, so that both hold the same for the questions below.
        const b = { request_id: `try-may-${action}`.slice(0, 60), actions: [{ ...goodCall(action).at(-1)!, request_id: "1" }] }, a = engine.batch(b, SEED_TIME, "academy_runner"), m = memory.batch(b, SEED_TIME);
        say((a.ok || a.code !== "not_granted") && a.ok === m.ok, `academy_runner may ${action}`);
      }
    }
    for (const name of Bun.argv.includes("--refusals") ? [] : Object.keys(STORIES)) {
      const its = new ScratchEngine(V7_PATH, socket);
      seed(its);
      const inMemory = tellStory(memoryStore(), name);
      for (const [i, x] of tellStory(its, name).entries()) {
        // Keys that the store makes itself are its own.
        const own = (y: string | undefined): string => (y ?? "").replace(/act-[A-Za-z0-9-]+|"[0-9a-f-]{20,}"/g, "own");
        const same = own(x.got) === own(inMemory[i]?.got);
        say(x.ok && same, `${name} | ${x.what}${x.ok ? "" : ` | got ${x.got.slice(0, 400)}`}${same ? "" : ` | memory ${(inMemory[i]?.got ?? "nothing").slice(0, 400)}`}`);
      }
    }
  }
  // The same question to both stores gives the same answer; revisions and the keys of outcomes are made by each store itself.
  const same = (x: unknown): string => canonical(JSON.parse(JSON.stringify(x, (k, v: unknown) => (k === "revision" || k === "section_state_revision" || k === "sitting_revision" ? undefined : k === "outcome" ? v !== "" : v))));
  const asks: [string, Record<string, unknown>][] = [
    ["sql_board", { students: PUPIL_LIST.map((p) => p.key), today: TODAY, recent: "2027-01-04" }], ["sql_lesson_part", { today: TODAY, weekday: "mon" }], ["sql_next_lessons", { today: "2027-01-10" }], ["sql_day_reasons", {}], ["sql_records_open", { since: "2026-01-01", today: TODAY }], ["sql_book", { edition: "ZZ01" }], ["sql_student_by_alias", { alias: PUPILS.vega.lms }],
    ["sql_effects_open", {}], ["sql_unread", {}], ["sql_exam_slots", { paper: EXAM }], ["sql_decisions_due", { today: "2027-03-01" }], ["sql_week", { from_on: "2026-12-01", until_on: "2027-01-31" }], ["sql_first_tries", { student: PUPILS.vega.key, since: "2026-10-13" }], ["sql_tries_after_done", { student: PUPILS.vega.key }], ["sql_standards", {}],
    ["sql_gates", {}], ["sql_restores", {}], ["sql_rules", {}], ["sql_steps", { student: PUPILS.vega.key, edition: "ZZ01" }], ["sql_exam_marks", { paper: EXAM }], ["sql_homework_past", { student: PUPILS.altair.key }],
    ["sql_unfinished", { students: PUPIL_LIST.map((p) => p.key), since: "2026-09-01" }], ["sql_reminders_due", { students: PUPIL_LIST.map((p) => p.key), day: TODAY }], ["sql_reminders_due", { students: PUPIL_LIST.map((p) => p.key), day: "" }], ["sql_class_reminders", {}], ["sql_records_past", { student: PUPILS.vega.key, before_day: TODAY }], ["sql_day_told", { student: PUPILS.altair.key, day: "2027-01-06" }], ["sql_talk_facts", { student: PUPILS.vega.key, since: "2026-09-01" }],
    ["sql_due_count", { teacher: "t-1", today: "2027-03-01" }], ["sql_pupils_of", { teacher: "t-1" }], ["sql_edition_book", { edition: "ZZ01" }], ["sql_tries_of_due", { students: PUPIL_LIST.map((p) => p.key), since: "2026-10-13" }], ["sql_exam_outcomes", { papers: [EXAM] }], ["sql_week_records", { teacher: "t-1", from_on: TODAY, until_on: "2027-01-17" }],
    ["sql_weeks_open", { teacher: "t-1", weeks: [{ week: TODAY, until_on: "2027-01-17" }], this_week: TODAY, today: TODAY, days: [{ day: TODAY, weekday: "mon" }] }], ["sql_book_work", { student: PUPILS.vega.key, edition: "ZZ01" }],
    ["sql_days_ahead", { student: PUPILS.altair.key, today: TODAY }], ["sql_days_ahead", { student: PUPILS.altair.key, today: "" }], ["sql_clinic_sources", { student: PUPILS.mira.key }], ["sql_first_tries_by_unit", { students: PUPIL_LIST.map((p) => p.key), since: "2026-09-01" }], ["sql_last_effect", { kind: "daily_record", subject: "" }], ["sql_sheet_of_paper", { paper: "c-try" }], ["sql_exams_open", {}], ["sql_exams_of_pupil", { student: PUPILS.vega.key }], ["sql_left_out", { students: PUPIL_LIST.map((p) => p.key) }], ["sql_calendar_days", { students: PUPIL_LIST.map((p) => p.key), from_on: "2027-01-01", until_on: "2027-03-31" }], ["sql_records_saved", { records: [`${PUPILS.vega.key}|${TODAY}`] }], ["sql_sittings_by_number", { student: PUPILS.vega.key, lms_paper_no: "940000000011" }], ["sql_answers_of_sitting", { sitting: "lms:910000000003" }],
    ["sql_sittings_behind", { student: PUPILS.vega.key, from_on: "2026-11-01", until_on: TODAY, from_at: "2026-11-01T00:00:00Z", until_at: `${TODAY}T00:00:00Z`, decisions: [], records: [] }],
    ["sql_open_in_section", { student: storeRef("student", PUPILS.altair.key), section: storeRef("book_unit", "ZZ01|21|1") }],
    ["sql_items_met", { students: PUPIL_LIST.map((p) => p.key), items: ["900000004005", "900000004021"] }], ["sql_items_by_keys", { list: ["900000004007", "900000004022"] }], ["sql_item_types", { list: ["900000003001", "900000003002"] }], ["sql_type_wrong", { students: PUPIL_LIST.map((p) => p.key), types: ["900000003001", "900000003002", "900000003003"], since: "2026-11-12" }], ["sql_pupils_by_grade", { grade: "M1", day: TODAY }], ["sql_pupils_by_grade", { grade: "", day: TODAY }], ["sql_last_exam", { grade: "M1", student: "" }], ["sql_last_exam", { grade: "", student: "" }], ["sql_printers_used", {}], ["sql_prints_short", { subject: "" }], ["sql_last_effect", { kind: "drive", subject: "", thing: "" }],
    ["sql_clinics_unfinished", { student: PUPILS.mira.key }], ["sql_papers_marked_on", { students: PUPIL_LIST.map((p) => p.key), day: TODAY }],
    ["sql_decisions_of_day", { student: PUPILS.altair.key, from_at: "2027-01-01T00:00:00Z", until_at: "2027-02-01T00:00:00Z" }],
    ["sql_decisions_missing", { from_on: "2026-12-01", until_on: "2027-01-31", teacher: "t-1" }],
  ];
  for (const [name, args] of asks) {
    const a = engine.fn(name, args), b = memory.fn(name, args);
    say(same(a) === same(b), `${name} answers the same in both stores${Array.isArray(a) ? `, ${a.length} rows` : ""}`);
  }
  console.log(`${shown} shown, ${wrong} wrong`);
  process.exit(wrong ? 1 : 0);
}
