/**
 * What a press writes over it names (contract R23). The list `writesOver` is held against the schema itself: over the invented day and the
 * term, in which every press is made, the objects that the rules of its actions would modify are those it names, or stand below with a reason.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { play } from "../invented/play.ts";
import { walk } from "../invented/term.ts";
import type { StoreAction } from "../effect/store.ts";
import type { PressContext } from "../messages/context.ts";
import type { Press } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { V7_PATH } from "../schema/build.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { fromPress } from "../store/from-press.ts";
import { MemoryStore } from "../store/memory.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- the schema file is data
const schema: Any = JSON.parse(readFileSync(V7_PATH, "utf8"));

/** What changes with a press and is not named by it, each with what stands in for the name. */
const FOLLOWS: Readonly<Record<string, string>> = {
  "approve_text lesson_record": "the digest proves the very text that he approves",
  "approve_text cism_week": "the digest proves the very text that he approves",
  "approve_text effect": "the one whose place it takes is named by `replaces` and goes through the machine",
  "cancel effect": "the machine says which event an effect takes",
  "still_yes effect": "the machine says which event an effect takes",
  "his_word effect": "the machine says which event an effect takes",
  "count_sheets effect": "the machine says which event an effect takes",
  "his_word cism_week": "settled with the effect",
  "take_test book_unit": "the number of the paper is a fact of the LMS, the same for whoever types it",
  "mark_paper paper": "marked with its test; the runner may have printed it since, and that is no news to him",
  "mark_paper sitting": "the service finds it, and a correction that did not see it is asked (R42)",
  "mark_paper attempt_item": "found with their sitting",
  "leave_out paper": "an exam is marked once each of its pupils has marks or did not sit it",
};
/** The same, of a test with a written answer: neither the day nor the term has one that hangs on a paper, but R48 in `from-press.test.ts` has. */
const WITH_WRITTEN: Readonly<Record<string, string>> = {
  "judge_section sitting": "graded by counting, when the last answer that waited was checked on paper",
  "judge_section paper": "marked with its test",
  "judge_item sitting": "graded by counting, when the last answer that waited was checked on paper",
  "judge_item paper": "marked with its test",
  "mark_answers paper": "marked with its test",
};
/** Named although it often stays as it is. */
const SOMETIMES: Readonly<Record<string, string>> = {
  "join_class student": "only one who was away becomes active again",
  "choose_clinic paper": "only the paper of a choice that it corrects",
  "begin_book student_book": "only when beginning again a book that was taken back",
};

/** The object that a rule means, as the engine finds it (action.md R108): the one reference of its type, else `this`, else the one of its name. */
function target(def: Any, rule: Any, type: string, given: Record<string, Any>): string | null {
  const named = Object.entries<Any>(def.parameters).filter(([, d]) => d.type?.ref === type && (rule.modify_object || d.required)).map(([n]) => n);
  const n = named.length === 1 ? named[0] : named.find((x) => x === "this") ?? named.find((x) => x === type) ?? named[0];
  return n === undefined ? null : (given[n]?.native_key ?? null);
}
/** What of the store the batch changes that stood there before it. */
function modified(actions: readonly StoreAction[], find: PressContext["find"]): string[] {
  const made = new Set<string>(), out = new Set<string>();
  for (const a of actions) for (const rule of schema.action_types[a.action_type].rules as Any[]) {
    const type: string = rule.create_object ?? rule.modify_object ?? rule.create_or_modify_object, key = target(schema.action_types[a.action_type], rule, type, a.parameters as Record<string, Any>);
    if (key === null) continue;
    const id = `${type}:${key}`;
    if (rule.create_object || find(type, key) === null) made.add(id); else if (!made.has(id)) out.add(id);
  }
  return [...out];
}

test("R23 whatever a press modifies stands in `writesOver`, or in a short list with its reason; so a new press cannot be forgotten", () => {
  const silent = new Set<string>(), changes = new Set<string>(), names = new Set<string>();
  const look = (p: Press, c: PressContext): void => {
    const over = writesOver(p, c.teacher), m = fromPress(p, c);
    for (const id of over) names.add(`${p.do} ${id.slice(0, id.indexOf(":"))}`);
    if (!m.ok) return;
    for (const id of modified(m.batch.actions, c.find)) { const what = `${p.do} ${id.slice(0, id.indexOf(":"))}`; changes.add(what); if (!over.includes(id)) silent.add(what); }
  };
  play(memoryStore(), undefined, look);
  walk(new MemoryStore(schema), look);
  expect([...silent].filter((x) => !Object.hasOwn(FOLLOWS, x) && !Object.hasOwn(WITH_WRITTEN, x)).sort()).toEqual([]);
  // No list may keep what is no longer so.
  expect([...names].filter((x) => !changes.has(x) && !Object.hasOwn(SOMETIMES, x)).sort()).toEqual([]);
  expect(Object.keys(FOLLOWS).filter((x) => !silent.has(x))).toEqual([]);
});

test("R23 a page that forgets to say what it saw is asked, for each press of the day and the term that changes something", () => {
  const over: string[] = [];
  const forget = (p: Press, c: PressContext): void => {
    const there = writesOver(p, c.teacher).filter((id) => c.find(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)));
    if (!there.length || !fromPress(p, c).ok) return;
    const m = fromPress({ ...p, saw: {} }, c);
    if (m.ok || !["revision_conflict", "judged_already"].includes(m.code)) over.push(`${p.do} ${p.tap}: ${m.ok ? "goes" : m.code}`);
  };
  play(memoryStore(), undefined, forget);
  walk(new MemoryStore(schema), forget);
  // R23: the same photo with the same content (digest, kind, pupil, book) is no error and no question whatever the page knew of its revision.
  expect(over).toEqual(["keep_photo term-photo-again: goes"]);
});
