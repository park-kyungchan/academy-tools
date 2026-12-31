/**
 * The four rules that propose (R47; R5, R15, R19, R30 of jobs.md). Pure: what the store said goes in, the fields of a press come out.
 * A changed rule gets a new version here, and its cases are counted anew.
 */
import type { StoreAction } from "../effect/store.ts";
import { storeRef as ref } from "../keys.ts";
import { PROPOSING_RULES, RULE_FAULTS, type ClinicKind, type ProposingRule, type Verdict, isFinished } from "../vocabulary.ts";

import { isUnitTest } from "./homework-how.ts";

export const RULES: Readonly<Record<ProposingRule, { by: "code"; version: string }>> = {
  all_done_a: { by: "code", version: "1" }, homework_amount: { by: "code", version: "2" }, done_all_solved: { by: "code", version: "1" }, clinic_from_wrong: { by: "code", version: "1" },
};
/** Q13: rule version in the store is `<base>` or `<base>+d<days_per_unit>m<most_units>`. */
export function parseVersion(version: string): { base: string; settings: HomeworkSettings | null } {
  const plus = version.indexOf("+");
  if (plus < 0) return { base: version, settings: null };
  const base = version.slice(0, plus), tail = version.slice(plus + 1);
  const m = /^d(\d+(?:\.\d+)?)m(\d+)$/.exec(tail);
  if (!m) return { base, settings: null };
  const days_per_unit = Number(m[1]), most_units = Number(m[2]);
  if (!(days_per_unit > 0) || !Number.isInteger(most_units) || most_units < 1) return { base, settings: null };
  return { base, settings: { days_per_unit, most_units } };
}
export const printVersion = (base: string, settings: HomeworkSettings | null): string =>
  settings === null ? base : `${base}+d${settings.days_per_unit}m${settings.most_units}`;
export const baseVersion = (version: string): string => parseVersion(version).base;
export const ruleSettings = (version: string): HomeworkSettings | null => parseVersion(version).settings;
/** How a page names a rule: `<name>@<version>`. Its key in the store is the name alone. */
export const ruleId = (name: ProposingRule, storedVersion?: string): string =>
  `${name}@${storedVersion !== undefined && baseVersion(storedVersion) === RULES[name].version ? storedVersion : RULES[name].version}`;
export const ruleName = (rule: string): string => rule.split("@", 1)[0]!;

/** At the start of the service, before the first press: a decision may name only a rule that the store knows. A stopped one stays stopped. */
export const rulesToRegister = (stored: (name: string) => { version: string } | null): StoreAction[] => PROPOSING_RULES.flatMap((name) => {
  const { by, version } = RULES[name], there = stored(name), rule = ref("proposing_rule", name);
  return there === null ? [{ action_type: "register_rule", parameters: { this: rule, by, version } }] : baseVersion(there.version) === version ? [] : [{ action_type: "renew_rule", parameters: { this: rule, version } }];
});
/** `failing` is the answer of `sql_rule_failing`: 0, or the place of the fault counted from 1. */
export const stopFailing = (rule: string, failing: number): StoreAction | null =>
  (failing === 0 ? null : { action_type: "stop_rule", parameters: { this: ref("proposing_rule", ruleName(rule)), fault: RULE_FAULTS[failing - 1] ?? RULE_FAULTS[0] } });
/** A rule that is stopped, or that the store does not hold in this version yet, proposes nothing. */
export const mayPropose = (name: ProposingRule, stored: { state: string; version: string } | null): boolean =>
  stored?.state === "in_use" && baseVersion(stored.version) === RULES[name].version;

// ---- Homework ----------------------------------------------------------------------------------------------
/** The grades of the LMS in its own order: not done, C, B, B+, A, A+. */
export const HOMEWORK_GRADES = [["0", "미숙제"], ["1", "C"], ["2", "B"], ["3", "B+"], ["4", "A"], ["5", "A+"]] as const;
/** The only grade that is ever lit. */
export const allDoneA = (): { all_done: true; grade: "4" } => ({ all_done: true, grade: "4" });

export interface HomeworkPart { text: string; items: number | null }
/** His homework as a strip: the line of the deadline is its head, each other line one tab. The words stay as he wrote them. */
export function partsOf(text: string): { due: string | null; parts: HomeworkPart[] } {
  let due: string | null = null;
  const parts = text.split("\n").flatMap((line): HomeworkPart[] => {
    const head = due === null ? /^\s*-?\s*(\d{4}-\d{2}-\d{2})까지\s*[:,]?\s*(.*)$/.exec(line) : null, own = (head ? head[2]! : line).trim();
    if (head) due = head[1]!;
    if (own === "") return [];
    // Two numbers of items in one line, or a rest of something, tell no number for the tab.
    const found = [...own.matchAll(/(\d+)\s*문항/g)];
    return [{ text: own, items: found.length === 1 && !/남은|나머지/.test(own) ? Number(found[0]![1]) : null }];
  });
  return { due, parts };
}
/** Which lines of a homework were not done, by their words; `unmatched`: lines that it no longer has. */
export function matchTorn(parts: readonly { text: string }[], notDone: readonly string[]): { indices: number[]; unmatched: string[] } {
  const used = new Set<number>();
  const unmatched: string[] = [];
  for (const line of notDone) {
    const idx = parts.findIndex((p, i) => !used.has(i) && p.text === line);
    if (idx >= 0) used.add(idx);
    else unmatched.push(line);
  }
  return { indices: [...used].sort((a, b) => a - b), unmatched };
}
/** The share of tabs that are there, as a plain fact beside the grades. */
export const shareDone = (parts: number, torn: number): number => (parts === 0 ? 0 : Math.max(0, Math.round((100 * (parts - torn)) / parts)));

import { leftOutFromPast } from "./kept.ts";

/** `small`: the small unit above a section; without it the line is its own. */
export interface WorkLine { unit: string; items: number | null; small?: string }
/** `done_percent` -1: excused, and then `absent_reason` says why; null: result read from next record without a pressed check (see `grade`). `units`: the list of references as JSON, as `sql_homework_past` gives it. `not_done`: torn-off lines as JSON. `seen`: the decision's `seen` rows as JSON. */
export interface PastHomework {
  key?: string;
  given_on?: string;
  due_on?: string;
  item_count: number;
  free_days: number;
  done_percent?: number | null | undefined;
  /** 1: out of an old record. */
  copied: number;
  absent_reason?: string;
  units?: string;
  not_done?: string;
  text?: string;
  /** How each line was to be done, as JSON; empty for an older homework. */
  parts?: string;
  seen?: string;
  /** 1: the proposal was hidden from him (`lesson_decision.blind`); 0: shown or unknown. */
  blind?: number;
  /** LMS grade code when known without a pressed check (from `sql_homework_results`). */
  grade?: string;
  result_source?: string;
  from_day?: string;
}
/** Row shape returned by `sql_homework_results`. */
export interface HomeworkResultRow {
  homework: string;
  given_on: string;
  due_on: string;
  text: string;
  item_count: number;
  free_days: number;
  units: string;
  parts: string;
  copied: number;
  seen: string;
  source: string;
  grade: string;
  from_day: string;
  next_day: string;
  cause: string;
  done_percent: string;
  state: string;
}
/**
 * Merge code-read homework results (`sql_homework_results`, where no `homework_check` stands and the next
 * `lesson_record.previous_homework` gives a grade) into `past`, newest first. A pressed check always wins.
 * Nothing is guessed: `done_percent` stays `null` and `grade` carries the LMS code.
 */
export function withHomeworkResults(
  past: readonly PastHomework[],
  results: readonly Partial<HomeworkResultRow & { key?: string }>[] = [],
): PastHomework[] {
  const seenKeys = new Set(past.map((h) => h.key ?? "").filter((k) => k !== ""));
  const added: PastHomework[] = [];
  for (const r of results) {
    const key = r.homework ?? r.key ?? "";
    if (!key || seenKeys.has(key)) continue;
    if (r.source !== "record" || !r.grade) continue;
    seenKeys.add(key);
    added.push({
      key,
      given_on: r.given_on ?? "",
      due_on: r.due_on ?? "",
      text: r.text ?? "",
      item_count: r.item_count ?? -1,
      free_days: r.free_days ?? 0,
      done_percent: null,
      copied: r.copied ?? 0,
      absent_reason: "",
      units: r.units ?? "[]",
      not_done: "[]",
      parts: r.parts ?? "[]",
      seen: r.seen ?? "[]",
      grade: r.grade,
      result_source: "record",
      from_day: r.from_day ?? "",
    });
  }
  return [...past, ...added].sort((a, b) => {
    const ad = a.due_on ?? "", bd = b.due_on ?? "";
    if (ad !== bd) return ad > bd ? -1 : 1;
    const ak = a.key ?? "", bk = b.key ?? "";
    return ak < bk ? -1 : ak > bk ? 1 : 0;
  });
}
/** The days he has for a homework due then: those between, without the closed ones (`sql_days_ahead`). */
export const freeDays = (ahead: readonly { day: string; what: string }[], today: string, due: string): number =>
  Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000) - 1 - ahead.filter((d) => d.what === "closed" && d.day > today && d.day < due).length;
const keysIn = (json: string | undefined): string[] => {
  try {
    const raw = JSON.parse(json || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return (raw as (string | { native_key: string })[]).map((u) => (typeof u === "string" ? u : u.native_key)).filter((k) => k !== "");
  } catch {
    return [];
  }
};
const stringsIn = (json: string | undefined): string[] => {
  try {
    const raw = JSON.parse(json || "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x !== "") : [];
  } catch {
    return [];
  }
};
/** The units whose lines he tore off the last homework, where it says which line is about which unit; null: it does not say. `looked`: they were only to be looked at beforehand, which is no item. */
export function tornOf(last: PastHomework): { unit: string; looked: boolean }[] | null {
  let parts: { line: number; on: string; key: string; how: string }[];
  try { parts = JSON.parse(last.parts || "[]") as { line: number; on: string; key: string; how: string }[]; } catch { return null; }
  if (!Array.isArray(parts) || parts.length === 0) return null;
  const stripDash = (s: string): string => s.trim().replace(/^-\s*/, "");
  const tabs = partsOf(last.text ?? "").parts.map((t) => ({ ...t, text: stripDash(t.text) }));
  const torn = new Set(last.done_percent === 0 ? tabs.keys() : matchTorn(tabs, stringsIn(last.not_done).map(stripDash)).indices);
  const its = Map.groupBy(parts.filter((p) => p.on === "book_unit" && torn.has(p.line)), (p) => p.key);
  return [...its].map(([unit, rows]) => ({ unit, looked: rows.every((p) => p.how !== "solve" && p.how !== "correct") }));
}

// ---- homework_amount@2 (Q1 to Q3, Q5 of loop.md) -----------------------------------------------------------
export const HOMEWORK_START = { days_per_unit: 2, most_units: 2 } as const;
/** Record-grade code below this (4 = A) caps new small units at 1 (his word, round 10 question 10-1). */
export const HOMEWORK_WEAK_GRADE = 4;
export interface HomeworkSettings { days_per_unit: number; most_units: number }
export interface HomeworkBookSection {
  unit: string;
  small: string;
  chapter: string;
  test: boolean;
  items: number | null;
  state: "" | Verdict;
}
export interface HomeworkPastEntry {
  units: string[];
  done_percent: number | null;
  not_done: string[];
  reason: string;
  grade?: string;
  given_on?: string;
}
export interface HomeworkInput {
  book: HomeworkBookSection[];
  at: string;
  past: HomeworkPastEntry[];
  days: number;
  left_out: string[];
  /** Open sections judged done before (non-typo), newest unit of the book first, collected before the book is cut. */
  reopened?: string[];
}
export type HomeworkReason =
  | "hw_same_again"
  | "hw_undone"
  | "hw_reopened"
  | "hw_rest_of_unit"
  | "hw_next_units"
  | "hw_chapter_test"
  | "hw_less_after_undone";
export interface HomeworkFacts {
  days: number;
  small_units: number;
  last_done_percent: number | null;
  last_day: string;
  last_grade: string;
}
export interface HomeworkProposal {
  units: string[];
  item_count?: number;
  reason: HomeworkReason;
  pale: string[];
  facts: HomeworkFacts;
}

const isPassedState = (state: "" | Verdict): boolean => state !== "" && isFinished(state);

/** Expand whole small unit keys to their non-test section keys using `book`. Used by `agrees` for `homework_amount` only. */
export function normalizeHomeworkUnits(
  units: readonly string[],
  book: readonly Pick<HomeworkBookSection, "unit" | "small" | "test">[],
): string[] {
  const bySmall = new Map<string, string[]>();
  for (const s of book) {
    if (s.test || !s.small) continue;
    const list = bySmall.get(s.small) ?? [];
    list.push(s.unit);
    bySmall.set(s.small, list);
  }
  const out = new Set<string>();
  for (const u of units) {
    const secs = bySmall.get(u);
    if (secs && secs.length > 0) for (const s of secs) out.add(s);
    else out.add(u);
  }
  return [...out].sort();
}

function buildBookMaps(book: readonly HomeworkBookSection[]) {
  const byUnit = new Map<string, HomeworkBookSection>();
  const unitIndex = new Map<string, number>();
  const smallSections = new Map<string, HomeworkBookSection[]>();
  const smallOrder = new Map<string, number>();
  const chapters: { key: string; smalls: { key: string; sections: HomeworkBookSection[] }[]; tests: HomeworkBookSection[] }[] = [];
  const chapterByKey = new Map<string, (typeof chapters)[number]>();

  book.forEach((s, idx) => {
    byUnit.set(s.unit, s);
    unitIndex.set(s.unit, idx);
    let ch = chapterByKey.get(s.chapter);
    if (!ch) {
      ch = { key: s.chapter, smalls: [], tests: [] };
      chapterByKey.set(s.chapter, ch);
      chapters.push(ch);
    }
    if (s.test) {
      ch.tests.push(s);
    } else {
      const sk = s.small || s.unit;
      let sm = ch.smalls.find((x) => x.key === sk);
      if (!sm) {
        sm = { key: sk, sections: [] };
        ch.smalls.push(sm);
        smallOrder.set(sk, idx);
      }
      sm.sections.push(s);
      const list = smallSections.get(sk) ?? [];
      list.push(s);
      smallSections.set(sk, list);
    }
  });
  return { byUnit, unitIndex, smallSections, smallOrder, chapters, chapterByKey };
}

/** Sections marked passed by state, by non-excused past homework (not torn), or by standing before a passed section of the same small unit. */
function passedSections(
  book: readonly HomeworkBookSection[],
  past: readonly HomeworkPastEntry[],
  smallSections: ReadonlyMap<string, readonly HomeworkBookSection[]>,
): Set<string> {
  const passed = new Set<string>();
  for (const s of book) if (isPassedState(s.state)) passed.add(s.unit);
  for (const hw of past) {
    if (hw.done_percent === -1) continue;
    if (hw.done_percent === null && (hw.grade === undefined || hw.grade === "" || hw.grade === "0")) continue;
    const torn = new Set(hw.not_done);
    if (hw.done_percent === 0 && torn.size === 0) continue;
    for (const u of hw.units) {
      if (torn.has(u)) continue;
      const secs = smallSections.get(u);
      if (secs && secs.length > 0) {
        for (const s of secs) if (!torn.has(s.unit)) passed.add(s.unit);
      } else {
        passed.add(u);
      }
    }
  }
  for (const secs of smallSections.values()) {
    let lastIdx = -1;
    secs.forEach((s, idx) => { if (passed.has(s.unit)) lastIdx = idx; });
    if (lastIdx > 0) for (let idx = 0; idx < lastIdx; idx++) passed.add(secs[idx]!.unit);
  }
  return passed;
}

/** Find the position and small unit of `at` (a section, small unit, or chapter key), or null if not in `book`. */
function locateAt(
  at: string,
  book: readonly HomeworkBookSection[],
  maps: ReturnType<typeof buildBookMaps>,
): { index: number; small: string; chapter: string; isTest: boolean } | null {
  if (!at) return null;
  const sec = maps.byUnit.get(at);
  if (sec) return { index: maps.unitIndex.get(at)!, small: sec.test ? "" : (sec.small || sec.unit), chapter: sec.chapter, isTest: sec.test };
  const smSecs = maps.smallSections.get(at);
  if (smSecs && smSecs.length > 0) return { index: maps.unitIndex.get(smSecs[0]!.unit)!, small: at, chapter: smSecs[0]!.chapter, isTest: false };
  const ch = maps.chapterByKey.get(at);
  if (ch) {
    const first = ch.smalls[0]?.sections[0] ?? ch.tests[0];
    if (first) return { index: maps.unitIndex.get(first.unit)!, small: first.test ? "" : (first.small || first.unit), chapter: first.chapter, isTest: first.test };
  }
  return null;
}

/** Locate the present place in `book`: furthest passed section, or `at` if further, else first section of the book. */
function findPresent(
  book: readonly HomeworkBookSection[],
  at: string,
  passed: ReadonlySet<string>,
  maps: ReturnType<typeof buildBookMaps>,
): { chapterIdx: number; smallIdx: number; afterChapterTest: boolean } {
  let furthestPassedIdx = -1;
  book.forEach((s, idx) => { if (passed.has(s.unit)) furthestPassedIdx = idx; });
  const atInfo = locateAt(at, book, maps);
  // Compare `at` against furthest passed section.
  let chosenIdx = furthestPassedIdx;
  let useAt = false;
  if (atInfo !== null && (furthestPassedIdx < 0 || atInfo.index > furthestPassedIdx)) {
    chosenIdx = atInfo.index;
    useAt = true;
  }
  if (chosenIdx < 0) {
    // Nothing passed and no `at`: first of the book.
    const chIdx = maps.chapters.findIndex((c) => c.smalls.length > 0 || c.tests.length > 0);
    return { chapterIdx: Math.max(0, chIdx), smallIdx: 0, afterChapterTest: false };
  }
  const sec = book[chosenIdx]!;
  const chapterIdx = maps.chapters.findIndex((c) => c.key === sec.chapter);
  const ch = maps.chapters[chapterIdx]!;
  if (sec.test) {
    return { chapterIdx, smallIdx: ch.smalls.length, afterChapterTest: !useAt };
  }
  const smallKey = sec.small || sec.unit;
  const smallIdx = Math.max(0, ch.smalls.findIndex((sm) => sm.key === smallKey));
  return { chapterIdx, smallIdx, afterChapterTest: false };
}

/**
 * Pure decision rule `homework_amount@2` (Q1 to Q3, Q5 of loop.md).
 * Proposes in steps of the book (undone, rest of unit, next small units, chapter test, next chapter), never numbers of items.
 */
export function homeworkSteps(i: HomeworkInput, settings: HomeworkSettings = HOMEWORK_START): HomeworkProposal | null {
  if (i.book.length === 0) return null;
  const maps = buildBookMaps(i.book);
  const { byUnit, unitIndex, smallSections, smallOrder, chapters } = maps;
  const passed = passedSections(i.book, i.past, smallSections);
  const last = i.past[0];
  const lastDonePercent = last && last.done_percent !== null && last.done_percent >= 0 ? last.done_percent : null;
  const lastDay = last?.given_on ?? "";
  const lastGrade = last?.grade ?? "";

  const orderPos = (u: string): number => {
    const idx = unitIndex.get(u);
    if (idx !== undefined) return idx;
    const sm = smallOrder.get(u);
    return sm !== undefined ? sm : Number.MAX_SAFE_INTEGER;
  };
  const uniqueInOrder = (units: readonly string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const u of units) {
      if (u === "" || seen.has(u)) continue;
      seen.add(u);
      out.push(u);
    }
    return out;
  };
  const sortUnique = (units: readonly string[]): string[] => {
    const seen = new Set<string>();
    const list: { u: string; pos: number; first: number }[] = [];
    units.forEach((u, first) => {
      if (u === "" || seen.has(u)) return;
      seen.add(u);
      list.push({ u, pos: orderPos(u), first });
    });
    return list.sort((a, b) => a.pos - b.pos || a.first - b.first).map((x) => x.u);
  };
  const smallOfKey = (u: string): string | null => {
    const sec = byUnit.get(u);
    if (sec) return sec.test ? null : (sec.small || sec.unit);
    if (smallSections.has(u)) return u;
    return u;
  };
  const itemsOfKey = (u: string): number | null => {
    const sec = byUnit.get(u);
    if (sec) return sec.items;
    const secs = smallSections.get(u);
    if (!secs || secs.length === 0) return null;
    let sum = 0;
    for (const s of secs) {
      if (s.items === null) return null;
      sum += s.items;
    }
    return sum;
  };
  const countItems = (units: readonly string[]): number | undefined => {
    let total = 0;
    for (const u of units) {
      const n = itemsOfKey(u);
      if (n === null) return undefined;
      total += n;
    }
    return total;
  };
  const nameSmallOrSections = (sm: { key: string; sections: HomeworkBookSection[] }, exclude: ReadonlySet<string>): string[] => {
    const left = sm.sections.filter((s) => !passed.has(s.unit) && !exclude.has(s.unit));
    if (left.length === 0) return [];
    if (left.length === sm.sections.length && sm.key !== "") return [sm.key];
    return left.map((s) => s.unit);
  };
  const applyLeftOut = (candidate: readonly string[], reason: HomeworkReason): HomeworkProposal | null => {
    // Preserve caller order so earlier-chapter reopened sections stay before new units.
    const ordered = uniqueInOrder(candidate);
    if (ordered.length === 0) return null;
    const leftOutSet = new Set(i.left_out);
    const pale: string[] = [];
    const kept: string[] = [];
    for (const u of ordered) {
      if (leftOutSet.has(u)) {
        pale.push(u);
        continue;
      }
      const secs = smallSections.get(u);
      if (secs && secs.length > 0 && secs.some((s) => leftOutSet.has(s.unit))) {
        for (const s of secs) {
          if (leftOutSet.has(s.unit)) pale.push(s.unit);
          else kept.push(s.unit);
        }
      } else {
        kept.push(u);
      }
    }
    // Never an empty proposal because of `left_out`.
    const finalUnits = kept.length > 0 ? uniqueInOrder(kept) : ordered;
    const finalPale = kept.length > 0 ? uniqueInOrder(pale) : [];
    const item_count = countItems(finalUnits);
    const small_units = new Set(finalUnits.map(smallOfKey).filter((x): x is string => x !== null)).size;
    return {
      units: finalUnits,
      ...(item_count === undefined ? {} : { item_count }),
      reason,
      pale: finalPale,
      facts: { days: i.days, small_units, last_done_percent: lastDonePercent, last_day: lastDay, last_grade: lastGrade },
    };
  };

  // a. Last one excused: the same units again; "said_today": and the next two small units.
  if (last?.done_percent === -1) {
    const same = sortUnique(last.units);
    if (same.length === 0) return null;
    const sameSet = new Set(same);
    const coveredSmalls = new Set<string>();
    let furthestSameIdx = -1;
    for (const u of same) {
      const sec = byUnit.get(u);
      if (sec) {
        if (!sec.test) coveredSmalls.add(sec.small || sec.unit);
        furthestSameIdx = Math.max(furthestSameIdx, unitIndex.get(u)!);
      } else {
        const secs = smallSections.get(u);
        if (secs && secs.length > 0) {
          coveredSmalls.add(u);
          furthestSameIdx = Math.max(furthestSameIdx, ...secs.map((s) => unitIndex.get(s.unit)!));
        }
      }
    }
    const more: string[] = [];
    if (last.reason === "said_today") {
      const pickedSmalls: string[] = [];
      const fromIdx = furthestSameIdx >= 0 ? furthestSameIdx + 1 : 0;
      for (let idx = fromIdx; idx < i.book.length && pickedSmalls.length < 2; idx++) {
        const s = i.book[idx]!;
        if (s.test || sameSet.has(s.unit) || isPassedState(s.state)) continue;
        const sk = s.small || s.unit;
        if (coveredSmalls.has(sk) || pickedSmalls.includes(sk)) continue;
        pickedSmalls.push(sk);
      }
      for (const sk of pickedSmalls) {
        const secs = (smallSections.get(sk) ?? []).filter((s) => !s.test && !sameSet.has(s.unit) && !isPassedState(s.state));
        const allSecs = smallSections.get(sk) ?? [];
        if (secs.length > 0 && secs.length === allSecs.length) more.push(sk);
        else more.push(...secs.map((s) => s.unit));
      }
    }
    return applyLeftOut(sortUnique([...same, ...more]), "hw_same_again");
  }

  // b. `undone` = torn units of the last one that are not finished. They come first.
  const isFinishedUnit = (u: string): boolean => {
    const sec = byUnit.get(u);
    if (sec) return isPassedState(sec.state);
    const secs = smallSections.get(u);
    if (secs && secs.length > 0) return secs.every((s) => isPassedState(s.state));
    return false;
  };
  const undone = last ? sortUnique(last.not_done.filter((u) => !isFinishedUnit(u))) : [];
  const undoneSet = new Set<string>();
  for (const u of undone) {
    undoneSet.add(u);
    const secs = smallSections.get(u);
    if (secs) for (const s of secs) undoneSet.add(s.unit);
  }
  const reopened = uniqueInOrder((i.reopened ?? []).filter((u) => !isFinishedUnit(u) && !undoneSet.has(u))).slice(0, 2);
  const front = [...undone, ...reopened];
  const frontSet = new Set<string>(undoneSet);
  for (const u of reopened) {
    frontSet.add(u);
    const secs = smallSections.get(u);
    if (secs) for (const s of secs) frontSet.add(s.unit);
  }
  const frontSmalls = new Set(front.map(smallOfKey).filter((x): x is string => x !== null));

  // g. Compute how many new small units may be added. Where a grade (0..5) stands, grade alone decides.
  const rawN = Math.max(1, Math.min(settings.most_units, Math.floor(Math.max(0, i.days) / Math.max(1, settings.days_per_unit))));
  const hasGrade = last !== undefined && last.grade !== undefined && /^[0-5]$/.test(last.grade);
  const lastWeak = hasGrade
    ? Number(last.grade) < HOMEWORK_WEAK_GRADE
    : last !== undefined && last.done_percent !== null && last.done_percent >= 0 && last.done_percent < 80;
  let n = lastWeak ? Math.min(rawN, 1) : rawN;
  if (front.length > 0) n = Math.max(0, n - frontSmalls.size);

  if (front.length > 0 && n === 0) {
    return applyLeftOut(front, undone.length > 0 ? "hw_undone" : "hw_reopened");
  }

  // c. Present small unit.
  const present = findPresent(i.book, i.at, passed, maps);
  const newUnits: string[] = [];
  let newReason: HomeworkReason | null = null;

  const takeSmallsFromChapter = (chIdx: number, startSmallIdx: number): string[] => {
    const ch = chapters[chIdx];
    if (!ch) return [];
    const picked: string[] = [];
    let count = 0;
    for (let si = startSmallIdx; si < ch.smalls.length && count < n; si++) {
      const sm = ch.smalls[si]!;
      const named = nameSmallOrSections(sm, frontSet);
      if (named.length === 0) continue;
      picked.push(...named);
      count++;
    }
    return picked;
  };
  const takeTestFromChapter = (chIdx: number): string[] => {
    const ch = chapters[chIdx];
    if (!ch) return [];
    const test = ch.tests.find((t) => !passed.has(t.unit) && !frontSet.has(t.unit));
    return test ? [test.unit] : [];
  };

  // d. Rest of the present small unit when it is under way: one of its sections is passed. One that he only set for this lesson counts among the next (as on his records of December).
  const curCh = chapters[present.chapterIdx];
  const curSm = curCh && !present.afterChapterTest && present.smallIdx < curCh.smalls.length ? curCh.smalls[present.smallIdx] : undefined;
  if (curSm) {
    const hasPassed = curSm.sections.some((s) => passed.has(s.unit));
    const rest = curSm.sections.filter((s) => !passed.has(s.unit) && !frontSet.has(s.unit));
    if (rest.length > 0 && hasPassed) {
      newUnits.push(...(rest.length === curSm.sections.length && curSm.key !== "" ? [curSm.key] : rest.map((s) => s.unit)));
      newReason = "hw_rest_of_unit";
    }
  }

  // e. Otherwise `n` following small units of the same chapter.
  if (newReason === null && n > 0 && curCh && !present.afterChapterTest) {
    const nextInCh = takeSmallsFromChapter(present.chapterIdx, present.smallIdx);
    if (nextInCh.length > 0) {
      newUnits.push(...nextInCh);
      newReason = "hw_next_units";
    }
  }

  // f. No small unit left in the chapter: its test section alone, unless passed. After it: e. in the next chapter.
  if (newReason === null && n > 0) {
    if (curCh && !present.afterChapterTest) {
      const chTest = takeTestFromChapter(present.chapterIdx);
      if (chTest.length > 0) {
        newUnits.push(...chTest);
        newReason = "hw_chapter_test";
      }
    }
    if (newReason === null) {
      for (let ci = present.chapterIdx + 1; ci < chapters.length; ci++) {
        const nextSmalls = takeSmallsFromChapter(ci, 0);
        if (nextSmalls.length > 0) {
          newUnits.push(...nextSmalls);
          newReason = "hw_next_units";
          break;
        }
        const chTest = takeTestFromChapter(ci);
        if (chTest.length > 0) {
          newUnits.push(...chTest);
          newReason = "hw_chapter_test";
          break;
        }
      }
    }
  }

  const combined = [...front, ...newUnits];
  if (combined.length === 0) return null;
  const reason: HomeworkReason = undone.length > 0
    ? "hw_undone"
    : reopened.length > 0
      ? "hw_reopened"
      : lastWeak
        ? "hw_less_after_undone"
        : (newReason ?? "hw_next_units");
  return applyLeftOut(combined, reason);
}

export interface HomeworkInputRows {
  book: readonly { key: string; parent: string; level: string; title: string; position?: number }[];
  sections: readonly { section: string; parent: string; state: string; items: string; since_on?: string; reopened?: number }[];
  at: string;
  past: readonly PastHomework[];
  today: string;
  due: string;
  left_out?: readonly string[];
}

/** Resolve torn unit keys of a past homework row without text heuristics beyond `partsOf`/`matchTorn`. */
function resolveNotDone(h: PastHomework, units: readonly string[], knownUnits: ReadonlySet<string>): string[] {
  if (h.done_percent === -1) return [];
  const raw = stringsIn(h.not_done);
  if (raw.length === 0) return h.done_percent === 0 ? [...units] : [];
  const said = tornOf(h);
  if (said) return [...new Set(said.map((x) => x.unit))];
  if (raw.every((x) => knownUnits.has(x))) return [...new Set(raw)];
  if (h.done_percent === 0 || units.length === 1) return [...units];
  const stripDash = (s: string): string => s.trim().replace(/^-\s*/, "");
  const tabs = partsOf(h.text ?? "").parts.map((t) => ({ ...t, text: stripDash(t.text) }));
  if (tabs.length === units.length) {
    return [...new Set(matchTorn(tabs, raw.map(stripDash)).indices.map((idx) => units[idx]).filter((u): u is string => u !== undefined))];
  }
  return [];
}

/**
 * The ONE shared builder of `homeworkSteps` input from store rows, used by both `service/proposals.ts` and
 * `contract/job/kinds/next-time.ts` so page and service can never differ.
 */
export function homeworkInputFrom(rows: HomeworkInputRows): HomeworkInput | null {
  if (rows.sections.length === 0) return null;
  const byKey = new Map(rows.book.map((u) => [u.key, u]));
  const chapterOf = (key: string): string => {
    let at = byKey.get(key);
    const seen = new Set<string>();
    while (at?.parent && byKey.has(at.parent) && !seen.has(at.key)) {
      seen.add(at.key);
      at = byKey.get(at.parent);
    }
    return at?.key ?? key;
  };
  const fullBook: HomeworkBookSection[] = rows.sections.map((s) => {
    const info = byKey.get(s.section);
    const itemsNum = s.items === "" ? null : Number(s.items);
    return {
      unit: s.section,
      small: s.parent,
      chapter: chapterOf(s.section),
      test: isUnitTest(info?.title ?? ""),
      items: itemsNum !== null && Number.isFinite(itemsNum) && itemsNum >= 0 ? itemsNum : null,
      state: (s.state || "") as "" | Verdict,
    };
  });
  const knownUnits = new Set<string>();
  for (const s of fullBook) { knownUnits.add(s.unit); if (s.small) knownUnits.add(s.small); if (s.chapter) knownUnits.add(s.chapter); }

  const past: HomeworkPastEntry[] = rows.past.slice(0, 3).map((h) => {
    const units = keysIn(h.units);
    return {
      units,
      done_percent: h.done_percent === undefined ? -1 : h.done_percent,
      not_done: resolveNotDone(h, units, knownUnits),
      reason: h.absent_reason ?? "",
      ...(h.grade !== undefined && h.grade !== "" ? { grade: h.grade } : {}),
      ...(h.given_on !== undefined && h.given_on !== "" ? { given_on: h.given_on } : {}),
    };
  });

  // Collect reopened sections from the full book (newest unit first) before trimming to the present chapter.
  // Skip any that stood in one of the last three homeworks given on or after reopening and came back not torn.
  const reopened: string[] = [];
  for (let idx = rows.sections.length - 1; idx >= 0; idx--) {
    const s = rows.sections[idx]!;
    if (s.reopened !== 1 || s.state !== "open") continue;
    const sinceOn = s.since_on ?? "";
    const cameBackWell = past.some((hw) => {
      if (hw.done_percent === -1) return false;
      if (hw.done_percent === null && (hw.grade === undefined || hw.grade === "" || hw.grade === "0")) return false;
      if (!hw.given_on || !sinceOn || hw.given_on < sinceOn) return false;
      const torn = new Set(hw.not_done);
      if (hw.done_percent === 0 && torn.size === 0) return false;
      const covers = hw.units.includes(s.section) || (s.parent !== "" && hw.units.includes(s.parent));
      if (!covers) return false;
      return !torn.has(s.section) && !(s.parent !== "" && torn.has(s.parent));
    });
    if (!cameBackWell) reopened.push(s.section);
  }

  // Drop torn units that are already finished in the full book (even if their chapter is trimmed below).
  const fullMaps = buildBookMaps(fullBook);
  if (past[0] && past[0].done_percent !== null && past[0].done_percent !== -1) {
    past[0].not_done = past[0].not_done.filter((u) => {
      const sec = fullMaps.byUnit.get(u);
      if (sec) return !isPassedState(sec.state);
      const secs = fullMaps.smallSections.get(u);
      if (secs && secs.length > 0) return !secs.every((s) => isPassedState(s.state));
      return true;
    });
  }

  const passed = passedSections(fullBook, past, fullMaps.smallSections);
  const present = findPresent(fullBook, rows.at, passed, fullMaps);
  const presentChapter = fullMaps.chapters[present.chapterIdx]?.key ?? "";
  const startIdx = presentChapter === "" ? 0 : Math.max(0, fullBook.findIndex((s) => s.chapter === presentChapter));
  const book = fullBook.slice(startIdx, startIdx + 60);

  const days = rows.due !== "" && rows.due > rows.today
    ? Math.max(0, Math.round((Date.parse(`${rows.due}T00:00:00Z`) - Date.parse(`${rows.today}T00:00:00Z`)) / 86_400_000))
    : 0;
  const left_out = rows.left_out !== undefined ? [...rows.left_out] : leftOutFromPast(rows.past, fullBook);

  return { book, at: rows.at, past, days, left_out, reopened };
}

// ---- Done ----------------------------------------------------------------------------------------------------
/**
 * "Done" is lit on a section when each wrong answer of it was settled, none is unmarked, and no clinic from a test of it waits for
 * marks. A section without a single test has nothing to rest on. A word out of an old record settles nothing here (R68): that a section is done
 * he then says himself, unasked.
 */
export const doneAllSolved = (i: { tests: number; answers: readonly { result: string; state: Verdict; grading: string; copied: number }[]; clinics_waiting: number }): boolean =>
  i.tests > 0 && i.clinics_waiting === 0 && i.answers.every((a) => (a.result === "right" && a.grading === "graded") || (a.copied === 0 && isFinished(a.state) && (a.grading === "graded" || a.state === "checked_on_paper")));

// ---- Clinic --------------------------------------------------------------------------------------------------
/** One row of `sql_clinic_sources`. */
export interface SourceRow { sitting: string; label: string; kind: string; taken_on: string; section: string; answer: string; item: string; item_type: string; state: string; copied: number; number: number }
export interface FoundItem { item: string; type: string; difficulty: number | null; met: boolean }
export interface Tray { sources: string[]; items: { item: string; section: string; day: string; for: string }[]; without: { answer: string; number: number; type: string }[]; split: string[][] }
/** Above this many items he is offered one paper a section (r5 L2, his). */
export const SPLIT_ABOVE = 15;
/**
 * The tests a new clinic begins with (his, 2026-12-26: "처음부터 적게 골라둬", choose few from the start): the newest whole tests whose wrong answers
 * fit on one paper, and always at least one. The older ones stand beside it, not chosen. What he leaves out calls no older one in. The page and the proposal behind "Fill" begin with the same ones.
 */
export function firstTests(rows: readonly Pick<SourceRow, "sitting" | "taken_on">[]): Set<string> {
  const newest = [...Map.groupBy(rows, (r) => r.sitting)].sort(([a, x], [b, y]) => (y[0]!.taken_on < x[0]!.taken_on ? -1 : y[0]!.taken_on > x[0]!.taken_on ? 1 : a < b ? -1 : 1));
  const first = new Set<string>();
  let n = 0;
  for (const [sitting, its] of newest) {
    if (first.size > 0 && n + its.length > SPLIT_ABOVE) break;
    first.add(sitting); n += its.length;
  }
  return first;
}
/** The hardest level of the LMS, which an exception of the pupil leaves out (r5 L3, his). */
export const HARDEST = 4;
/**
 * Fills one tray: the wrong items themselves, or for a similar clinic and a retest one new item of the same type for each. A daily test
 * is no source until he adds it (`with_daily`), and an answer that is finished is none, also by an old record: it is off his board as well. What cannot be filled is named in `without`, never left out in silence.
 */
export function clinicFromWrong(kind: ClinicKind, i: { rows: readonly SourceRow[]; found: readonly FoundItem[]; without_hardest: boolean; with_daily: readonly string[] }): Tray {
  const tray: Tray = { sources: [], items: [], without: [], split: [] }, taken = new Set<string>();
  for (const r of i.rows) {
    if (isFinished(r.state as Verdict) || (r.kind === "daily_test" && !i.with_daily.includes(r.sitting))) continue;
    const item = kind === "wrong_items" ? r.item : i.found.find((f) => f.type === r.item_type && r.item_type !== "" && !f.met && f.item !== r.item && !taken.has(f.item) && !(i.without_hardest && f.difficulty === HARDEST))?.item ?? "";
    if (!tray.sources.includes(r.sitting)) tray.sources.push(r.sitting);
    if (item === "") { tray.without.push({ answer: r.answer, number: r.number, type: r.item_type }); continue; }
    // The same item wrong in two tests stands on the paper once.
    if (taken.has(item)) continue;
    taken.add(item); tray.items.push({ item, section: r.section, day: r.taken_on, for: r.answer });
  }
  if (tray.items.length > SPLIT_ABOVE) tray.split = [...Map.groupBy(tray.items, (x) => x.section).values()].map((xs) => xs.map((x) => x.item));
  return tray;
}
