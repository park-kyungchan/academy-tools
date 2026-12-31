import { expect, test } from "bun:test";
import { effectActions } from "../schema/actions.ts";
import { buildV7, render, V6_PATH, V7_PATH } from "../schema/build.ts";
import { STORIES, tellStory, UNREACHED } from "../schema/try/cases.ts";
import { memoryStore, NEW_ACTIONS, outcomes, tryAction } from "../schema/try/rules.ts";
import { TRANSITIONS } from "../effect/states.ts";
import { EXAM, itemKey, OPENED, PUPIL_LIST, PUPILS, SEED_TIME, TEACHER, TODAY } from "../invented/class.ts";
import { storeRef, studentBookKey } from "../keys.ts";
import { DECISION_KINDS, EFFECT_KINDS, STORE_REFUSALS } from "../vocabulary.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- the schema files are data
const v6: Any = await Bun.file(V6_PATH).json();
const v7: Any = await Bun.file(V7_PATH).json();

const SQL_FUNCTIONS = ["json_each", "json_extract", "length", "lower", "upper", "substr", "trim", "replace", "instr", "like", "abs", "round", "sign", "max", "min", "count", "sum", "avg", "coalesce", "nullif"];

test("S1 the candidate is what build.ts makes", async () => {
  expect((await Bun.file(V7_PATH).text()) === render(buildV7(v6))).toBe(true);
});

test("S2 version 7 only adds: every member of version 6 is there unchanged", () => {
  expect([v7.version, v7.pii_classification, v7.domain]).toEqual([7, "restricted", v6.domain]);
  for (const section of ["value_types", "object_types", "link_types", "action_types", "functions"]) for (const [name, was] of Object.entries<Any>(v6[section])) {
    const is = structuredClone(v7[section][name]);
    // What a type may gain is an optional property.
    if (section === "object_types") for (const p of Object.keys(is.properties)) if (!(p in was.properties)) { expect(is.properties[p].required).toBe(false); delete is.properties[p]; }
    expect({ name, is }).toEqual({ name, is: was });
  }
});

test("S3 every list of references is asked about by a function before anything is written", () => {
  let lists = 0;
  for (const name of NEW_ACTIONS) for (const [p, d] of Object.entries<Any>(v7.action_types[name].parameters)) {
    const type = d.type.array?.ref;
    if (!type) continue;
    lists++;
    expect({ name, p, asked: JSON.stringify(v7.action_types[name].submission_criteria).includes(`{"fn":"sql_missing_${type}","args":{"list":"$${p}"}}`) }).toEqual({ name, p, asked: true });
  }
  expect(lists).toBe(21);
});

test("S4 each decision has its own action, its own fields and its own object; no action takes a kind of decision", () => {
  const fields = new Set<string>();
  for (const k of DECISION_KINDS) {
    const a = v7.action_types[k], written = a.rules.map((r: Any) => r.create_object ?? r.modify_object);
    expect(a.rules[0]).toMatchObject({ create_object: "lesson_decision", set: { kind: k } });
    expect(written.length).toBeGreaterThan(1);
    fields.add(JSON.stringify(Object.keys(a.parameters).sort()));
  }
  expect(fields.size).toBe(DECISION_KINDS.length);
  for (const [name, a] of Object.entries<Any>(v7.action_types)) expect({ name, takes: Object.values<Any>(a.parameters).some((d) => d.type.value_type === "decision_kind") }).toEqual({ name, takes: name === "open_standard" });
});

test("S5 every SQL form runs on SQLite and can be rewritten for PostgreSQL, without a look-up for each row", () => {
  const store = memoryStore();
  const held = Object.values<Any>(v7.object_types).flatMap((t) => Object.entries<Any>(t.properties)).map(([p, d]) => [p, typeof d.type === "object" && ("ref" in d.type || "array" in d.type || "struct" in d.type)] as const);
  const asText = new Set(held.filter(([, json]) => !json).map(([p]) => p)), asJson = new Set(held.filter(([p, json]) => json && !asText.has(p)).map(([p]) => p));
  expect(asJson.has("units")).toBe(true);
  for (const [name, f] of Object.entries<Any>(v7.functions)) {
    if (name in v6.functions) continue;
    expect({ name, ok: /^SELECT /.test(f.sql) && !/\bWITH\b|;|\bPRAGMA\b|\bGLOB\b|\bIFNULL\b|\bstrftime\b/i.test(f.sql) && Buffer.byteLength(f.sql) <= 16384 }).toEqual({ name, ok: true });
    // A LIMIT ends the text or a subquery, and an ORDER BY stands before it at the same depth.
    expect({ name, ordered: (f.sql.match(/ORDER BY (?:[^()]|\([^()]*\))* LIMIT \d+(?=\)|$)/g) ?? []).length }).toEqual({ name, ordered: (f.sql.match(/\bLIMIT\b/g) ?? []).length });
    // The engine admits these functions and no other, no window function among them (ont-sql, SQL_FUNCTIONS).
    const called = [...f.sql.replace(/'[^']*'/g, "''").matchAll(/\b([a-z_]+)\(/g)].map((m) => m[1]!);
    expect({ name, unknown: called.filter((c) => !SQL_FUNCTIONS.includes(c)) }).toEqual({ name, unknown: [] });
    // A reference compared as a whole is text here and jsonb there.
    expect({ name, whole: /(?<![\w.(])\w+\.(student|section|sitting|item|paper|decision|supersedes|edition|unit)\s*(=|<>|IN)\s/.test(f.sql) }).toEqual({ name, whole: false });
    // PostgreSQL refuses a CASE of a JSON column and a text ("CASE types text and jsonb cannot be matched").
    const views = new Set([...f.sql.matchAll(/\bobject_\w+ AS (\w+)/g)].map((m) => m[1]!));
    expect({ name, mixed: [...f.sql.matchAll(/\b(?:THEN|ELSE) (?:coalesce\()?(\w+)\.(\w+)\b/g)].filter((m) => views.has(m[1]!) && asJson.has(m[2]!)).map((m) => m[2]!) }).toEqual({ name, mixed: [] });
    expect({ name, each_row: store.explain(name).filter((d) => d.includes("CORRELATED")) }).toEqual({ name, each_row: [] });
  }
});

test("S5b sql_type_wrong finds the test of an answer by its key; by the index of the day's state it read all answers again for each test (11 million steps on a real store, over the engine's bound)", () => {
  const sql: string = v7.functions.sql_type_wrong.sql;
  expect(sql.match(/coalesce\(t\.date_state,''\) = 'known' AND t\.taken_on IS NOT NULL AND coalesce\(t\.taken_on,''\) >= :since/g)?.length).toBe(2);
  expect(memoryStore().explain("sql_type_wrong").filter((d) => /idx_ont_sitting_(date_state|taken_on)/.test(d))).toEqual([]);
});

test("S6 the store's effect actions allow exactly the states of the table of transitions", () => {
  for (const t of TRANSITIONS) {
    const from = Object.values(effectActions).filter((e) => e.events.includes(t.event)).flatMap((e) => (e.action.submission_criteria.find((c) => c.code === "not_allowed_here")!.all![0] as Any).in[1]);
    // One action may serve two events; then it may be applied from the states of both, and from no others.
    const events = Object.values(effectActions).filter((e) => e.events.includes(t.event)).flatMap((e) => e.events);
    const may = TRANSITIONS.filter((x) => events.includes(x.event)).flatMap((x) => x.from);
    expect({ event: t.event, from: [...new Set(from)].sort() }).toEqual({ event: t.event, from: [...new Set(may)].sort() });
  }
  expect(Object.values(effectActions).filter((e) => e.events.length > 1).map((e) => [...e.events])).toEqual([["refuse", "checked_absent"]]);
});

/** Written by hand from R8 of the contract, and compared whole: the grant itself is made from the code, so it cannot judge itself. */
const RUNNER_MAY = {
  "the way of an effect": ["take_turn", "wait_for_row", "row_is_there", "refuse_effect", "begin_effect", "call_back", "found_there", "confirm_effect", "doubt_effect", "note_not_there", "give_back", "ask_him"],
  "after a restore": ["hold_effect", "doubt_restored", "note_stray", "note_restore"],
  "what followed from an effect": ["record_print", "move_paper", "settle_record", "settle_cism_week", "move_book_report", "tell_notice"],
  "results as the LMS has them": ["read_sitting", "read_answer", "complete_sitting", "open_section", "record_item", "record_item_type", "record_book", "record_edition", "record_unit", "note_book_no"],
};
test("S7 the runner may do what R8 names and nothing else, and what is his is not there; the card can write nothing", () => {
  const of = (role: string): string[] => v7.grants.find((g: Any) => g.role === role).actions;
  expect([...of("academy_runner")].sort()).toEqual(Object.values(RUNNER_MAY).flat().sort());
  const his = [...DECISION_KINDS, "request_effect", "still_yes", "replace_effect", "cancel_effect", "take_his_word", "count_sheets", "mark_answer", "mark_new_answer", "mark_unsolved", "check_homework", "give_homework_back", "name_first", "open_kind", "see_restore", "see_stray", "start_rule", "leave_out", "record_outcome",
    "waive_paper", "reopen_exam", "call_marked", "approve_record", "approve_cism_week", "hold_back_report", "hand_in_report", "close_reminder", "open_reminder", "accept_gaps", "register_student", "enroll_student", "end_enrollment", "stay_in_class", "unbegin_book", "set_book_role"];
  expect(his.filter((a) => of("academy_runner").includes(a) || !of("academy").includes(a))).toEqual([]);
  // Nothing of a pupil, and no decision with its texts.
  const card = v7.grants.find((g: Any) => g.role === "academy_card");
  expect([card.actions, card.read, card.functions]).toEqual([[], ["book_unit", "standard", "standard_version"], ["sql_book", "sql_standards"]]);
  expect(card.read.filter((t: string) => Object.values<Any>(v7.object_types[t].properties).some((p) => p.type?.ref === "student" || p.restricted))).toEqual([]);
});

test("S14 a printed clinic without a test becomes marked by his word alone, with the reason and who said it, and the items stay met (R8)", () => {
  const store = memoryStore(), paper = storeRef("paper", "c-try-s14"), item = storeRef("item", itemKey(11)), his = { teacher: storeRef("teacher", TEACHER), device: "terminal", tapped_at: SEED_TIME };
  let n = 0;
  const code = (action_type: string, parameters: Any): string => { const a = store.batch({ request_id: `s14-his-${++n}`, actions: [{ request_id: "1", action_type, parameters }] }, SEED_TIME); return a.ok ? "kept" : a.failed[0] ?? a.code; };
  expect(code("choose_clinic", { this: storeRef("lesson_decision", "d-try-s14"), ...his, proposal_by: "nobody", seen: [], options: ["1"], choice: "1", blind: false, on_paper_first: false, expected: "met", check_on: "2027-02-01", paper, student: storeRef("student", PUPILS.mira.key), kind: "similar_items", occasion: "book_or_lesson", title: "Old", sources: [], items: [item], types: [], dropped: [], made_on: "2026-12-01" })).toBe("kept");
  expect([code("move_paper", { this: paper, state: "printed" }), code("move_paper", { this: paper, state: "marked" })]).toEqual(["kept", "not_marked_yet"]);
  expect([code("call_marked", { this: paper, why: "old_record" }), code("call_marked", { this: paper, why: "because", ...his }), code("call_marked", { this: paper, why: "old_record", ...his })]).toEqual(["invalid_parameter", "invalid_parameter", "kept"]);
  expect(store.get("paper", "c-try-s14")!.props).toMatchObject({ state: "marked", marked_why: "old_record", marked_by: his.teacher, marked_device: "terminal", marked_at: SEED_TIME });
  expect([store.fn("sql_seen_items", { student: storeRef("student", PUPILS.mira.key), list: [item] }), store.fn("sql_sittings_of_paper", { paper: "c-try-s14", student: PUPILS.mira.key })]).toEqual([1, []]);
  expect([code("call_marked", { this: paper, why: "old_record", ...his }), code("call_marked", { this: storeRef("paper", EXAM), why: "not_entered", ...his })]).toEqual(["marked_already", "not_chosen_yet"]);
});

test("S14 the actions that the runner has cannot say what is his: no waiver, no approval, no hand-in, no mark without a graded test", () => {
  const store = memoryStore(), code = (action_type: string, parameters: Any): string => { const a = store.batch({ request_id: `s14-${++n}`, actions: [{ request_id: "1", action_type, parameters }] }, SEED_TIME); return a.ok ? "kept" : a.failed[0] ?? a.code; };
  let n = 0;
  const report = storeRef("book_report", studentBookKey(PUPILS.deneb.key, "ZZ02")), week = storeRef("cism_week", `${TEACHER}|${TODAY}`), exam = storeRef("paper", EXAM);
  expect([code("move_paper", { this: exam, state: "waived" }), code("move_paper", { this: exam, state: "marked" }), code("settle_cism_week", { this: week, state: "approved" }), code("move_book_report", { this: report, state: "held_back" }), code("move_book_report", { this: report, state: "submitted" })])
    .toEqual(["not_backwards", "not_marked_yet", "not_settled", "not_backwards", "not_backwards"]);
  // His word stands: what he waived or handed in the runner does not take up again. Handing in with undecided gaps refuses first.
  expect([code("waive_paper", { this: exam }), code("move_paper", { this: exam, state: "on_lms" }), code("hand_in_report", { this: report, submitted_on: TODAY }), code("accept_gaps", { this: report, gaps_accepted: [storeRef("book_unit", "ZZ02|10|1")] }), code("hand_in_report", { this: report, submitted_on: TODAY }), code("move_book_report", { this: report, state: "on_drive" })]).toEqual(["kept", "not_backwards", "sections_without_result", "kept", "kept", "handed_in_already"]);
});

test("S8 each new action is accepted once and refused by the name of each of its criteria", () => {
  const store = memoryStore(), o = outcomes(store);
  const shown = NEW_ACTIONS.flatMap((a) => tryAction(store, a, o));
  expect(shown.filter((x) => !x.ok)).toEqual([]);
  const unreached = Object.values(UNREACHED).flatMap((x) => Object.keys(x));
  expect(unreached).toEqual(["kind_locked"]);
  expect(shown.length).toBe(NEW_ACTIONS.reduce((n, a) => n + 1 + v7.action_types[a].submission_criteria.length, 0) - unreached.length);
});

test("S9 one function gives the whole board of six pupils", () => {
  const rows = memoryStore().fn("sql_board", { students: PUPIL_LIST.map((p) => p.key), today: TODAY, recent: "2027-01-04" }) as { part: string; student: string }[];
  expect(new Set(rows.map((r) => r.student)).size).toBe(6);
  expect([...new Set(rows.map((r) => r.part))].sort()).toEqual(["book", "class", "homework", "item", "note", "pupil", "reminder", "section", "stuck"]);
  expect(rows.filter((r) => r.student === PUPILS.mira.key && r.part === "item")).toHaveLength(4);
});

test("S11 what every decision asks about earlier ones is one question to a set, not a reading of them all", () => {
  // The engine answers `linked` by loading every object of the type: a year of decisions made a press slower than 0.15 s.
  for (const k of DECISION_KINDS) {
    const said = JSON.stringify(v7.action_types[k].submission_criteria);
    expect({ k, linked: said.includes('"linked"'), asks: said.includes('{"fn":"sql_corrections","args":{"decision":"$supersedes"}}') }).toEqual({ k, linked: false, asks: true });
  }
});

test.skipIf(Bun.which("ont") === null)("S10 `ont schema check` accepts the candidate (skipped where the engine is not installed)", () => {
  const p = Bun.spawnSync(["ont", "schema", "check", V7_PATH]);
  expect(p.exitCode).toBe(0);
  expect(JSON.parse(p.stdout.toString()).clean).toBe(true);
});

test("S12 each code that version 7 brings is asked for by an action, and a store with every kind opened takes them all", () => {
  const codes = new Set(NEW_ACTIONS.flatMap((a) => v7.action_types[a].submission_criteria.map((c: Any) => c.code)));
  expect(STORE_REFUSALS.filter((c) => !codes.has(c))).toEqual([]);
  const store = memoryStore(), r = store.batch({ request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  expect(r.ok ? [] : [r.item, r.code, ...r.failed]).toEqual([]);
  expect(EFFECT_KINDS.map((kind) => store.fn("sql_gate", { kind, subject: "anybody", but: "" }))).toEqual(EFFECT_KINDS.map(() => 0));
});

// What a single refusal cannot show; `schema/try/rules.ts` tells the same stories on both engines.
for (const name of Object.keys(STORIES)) test(`S13 ${name}`, () => {
  expect(tellStory(memoryStore(), name).filter((x) => !x.ok)).toEqual([]);
});
