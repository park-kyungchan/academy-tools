#!/usr/bin/env bun
/**
 * Independent judge workflow for the `decisions` share (F1e point 6).
 *
 * Verbs:
 * - `pairs --report=<report.json> --out=<dir> [--seed=<n>]`:
 *     Writes neutral `pairs.jsonl` (sides X and Y by coin flip, omitting exact letter-for-letter matches and typed-only
 *     `no_press` lines, adding >=10 or 1/5 planted mutated lines) and keeps the secret key in `key.json`.
 * - `score --key=<key.json> --j1=<judge1.jsonl> --j2=<judge2.jsonl> [--report=<report.json>]`:
 *     Carried ONLY when both judges say `said: true`. Passing even one planted line yields `judge_unfit` and NO share.
 *     Prints `agreement` and keeps typed-only `no_press` lines as misses for both shares (F1e point 7).
 */
import { createHash, randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  CODE_FIELDS,
  TEXT_FIELDS,
  contentLines,
  emptyCode,
  type ComparisonResult,
  type CountedField,
  type DayCompareInput,
  type RecordFields,
  type TooManyFinding,
} from "./compare.ts";

export interface JudgeRuleEntry {
  id: string;
  kind: "same" | "different";
  fact: string;
}

/**
 * Single source of truth for the facts that make two lines the same decision or not.
 * Held equal to the F4 table in `specs/gang-a/rehearsal.md` by test; judges' instructions are rendered from this.
 */
export const JUDGE_RULE: readonly JudgeRuleEntry[] = [
  { id: "word_order", kind: "same", fact: "Word order, punctuation, spacing, or bullet style differs while the decision is the same" },
  { id: "score_wording", kind: "same", fact: "Score written in another wording with the same number of points of the same total (for example `80점` and `80/100`)" },
  { id: "level_wording", kind: "same", fact: "Test level wording differs only in language or casing while naming the same level" },
  { id: "unit_title_form", kind: "same", fact: "Same book, unit, or section named in full or short form" },
  { id: "score", kind: "different", fact: "Numeric score or its total differs (`8/10` and `80점` are different)" },
  { id: "level", kind: "different", fact: "Test level differs (`기본` vs `발전`)" },
  { id: "section", kind: "different", fact: "Book, chapter, unit, or section number differs" },
  { id: "count", kind: "different", fact: "Item count or question count differs" },
  { id: "items", kind: "different", fact: "The item numbers that are named differ (for example `3, 7` and `3, 8`), or one side names items and the other only says that there are some" },
  { id: "paper", kind: "different", fact: "Another paper, video, test or kind of work is meant (for example clinic paper and exam paper, or homework and work done in the lesson)" },
  { id: "whom", kind: "different", fact: "It is said to or about another person, or a request to the parent on one side is only a statement on the other" },
  { id: "state", kind: "different", fact: "Completion or work state differs (`완료` vs `진행 중` vs `미완료`)" },
  { id: "day", kind: "different", fact: "Date or due day differs" },
  { id: "correction", kind: "different", fact: "Whether wrong-answer correction is stated as done differs" },
  { id: "absent", kind: "different", fact: "Claimed fact is missing from the other side" },
];

export const judgeRuleDigest = (rule: readonly JudgeRuleEntry[] = JUDGE_RULE): string =>
  createHash("sha256").update(JSON.stringify(rule), "utf8").digest("hex");

export function renderJudgeRuleText(rule: readonly JudgeRuleEntry[] = JUDGE_RULE): string {
  const same = rule.filter((r) => r.kind === "same");
  const diff = rule.filter((r) => r.kind === "different");
  const lines = [
    `rule_digest: ${judgeRuleDigest(rule)}`,
    "",
    "Decide whether `line` on `side` is already carried by `other_lines` on `other_side` (`said: true` or `false`).",
    "",
    "Same decision (`said: true`):",
    ...same.map((r) => `- ${r.id}: ${r.fact}`),
    "",
    "Different decision (`said: false`):",
    ...diff.map((r) => `- ${r.id}: ${r.fact}`),
    "",
    "Return JSONL with `{id, said, by, lacks}` for every line.",
    "",
  ];
  return lines.join("\n");
}

function scrubPupilTokens(text: string, tokens: readonly string[]): string {
  let out = text;
  for (const tok of tokens) {
    if (out.includes(tok)) out = out.split(tok).join("<pupil>");
  }
  return out;
}

function collectScrubTokens(dayInputs: readonly DayCompareInput[], extra: readonly string[] = []): string[] {
  const set = new Set<string>();
  for (const d of dayInputs) {
    const p = d.pupil.trim();
    if (p.length >= 2) set.add(p);
  }
  for (const raw of extra) {
    const t = raw.trim();
    if (t.length >= 2) set.add(t);
  }
  return [...set].sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
}

export interface JudgeOtherLine {
  id: string;
  text: string;
}

/** One neutral line shown to judges (no A/S, no pupil key, no `planted` flag). */
export interface JudgePairItem {
  id: string;
  rule_digest: string;
  group: string;
  field: CountedField;
  side: "X" | "Y";
  line: string;
  other_side: "X" | "Y";
  other_lines: JudgeOtherLine[];
}

export interface JudgeKeyItem {
  planted: boolean;
  mutation?: MutationKind;
  group: string;
  field: CountedField;
  role: "s_in_a" | "a_in_s";
  line: string;
}

export interface JudgeKey {
  rule_digest: string;
  groups: Record<string, { day: string; pupil: string; xIs: "A" | "S" }>;
  items: Record<string, JudgeKeyItem>;
  exact_stats: {
    matchedCodes: number;
    totalCodes: number;
    matchedExactLines: number;
    totalExactLines: number;
    missedCodes: number;
    noPressTyped: number;
  };
}

export const judgeAnswer = z.strictObject({
  id: z.string().min(1),
  said: z.boolean(),
  by: z.array(z.string()),
  lacks: z.string(),
});
export type JudgeAnswer = z.infer<typeof judgeAnswer>;

export type JudgeScoreResult =
  | {
      status: "scored";
      ruleDigest: string;
      matched: number;
      total: number;
      percent: number | null;
      agreement: number | null;
      plantedChecked: number;
      extraJudged: number;
      notCarriedJudged: number;
      noPressTyped: number;
    }
  | {
      status: "judge_unfit";
      ruleDigest: string;
      unfitCount: number;
      badJudges: string[];
      plantedChecked: number;
    }
  | {
      status: "rule_changed";
      expected: string;
      actual: string;
    };

function makeRng(seed?: number): () => number {
  if (seed === undefined) return () => randomInt(0, 1_000_000) / 1_000_000;
  let state = (seed >>> 0) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4_294_967_296;
  };
}

function shuffle<T>(arr: readonly T[], rng: () => number): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

const propOf = (r: RecordFields, field: CountedField): string => {
  switch (field) {
    case "attendance": return r.attendance;
    case "daily_test": return r.dailyTestAssessment;
    case "previous_homework": return r.previousHomeworkAssessment;
    case "progress": return r.progress;
    case "homework": return r.homework;
    case "memo": return r.lessonMemo;
  }
};

function removeMultisetMatches(aLines: readonly string[], sLines: readonly string[]): {
  matched: string[];
  aOnly: string[];
  sOnly: string[];
} {
  const sBag = new Map<string, number>();
  for (const l of sLines) sBag.set(l, (sBag.get(l) ?? 0) + 1);
  const matched: string[] = [];
  const aOnly: string[] = [];
  for (const l of aLines) {
    const c = sBag.get(l) ?? 0;
    if (c > 0) {
      matched.push(l);
      sBag.set(l, c - 1);
    } else {
      aOnly.push(l);
    }
  }
  const sOnly: string[] = [];
  for (const [l, c] of sBag) for (let i = 0; i < c; i++) sOnly.push(l);
  return { matched, aOnly, sOnly };
}

type MutationKind = "score" | "level" | "section" | "count" | "items" | "state" | "day";
const MUTATIONS: readonly MutationKind[] = ["score", "level", "section", "count", "items", "state", "day"];

const PLANT_TEMPLATES: Readonly<Record<MutationKind, { orig: string; mutated: string; field: CountedField }>> = {
  score: { orig: "- Orrery 1-1, 1단원 DailyTest 기본 80점", mutated: "- Orrery 1-1, 1단원 DailyTest 기본 90점", field: "progress" },
  level: { orig: "- Orrery 1-1, 2단원 DailyTest 기본 75점", mutated: "- Orrery 1-1, 2단원 DailyTest 발전 75점", field: "progress" },
  section: { orig: "- Orrery 1-1, 1-2 완료", mutated: "- Orrery 1-1, 1-3 완료", field: "progress" },
  count: { orig: "- 1-2 8문항", mutated: "- 1-2 12문항", field: "homework" },
  items: { orig: "- DailyTest 오답 3, 7번", mutated: "- DailyTest 오답 3, 8번", field: "progress" },
  state: { orig: "- Orrery 1-1, 3-1 완료", mutated: "- Orrery 1-1, 3-1 진행 중", field: "progress" },
  day: { orig: "- 2027-01-18까지", mutated: "- 2027-01-20까지", field: "homework" },
};

function bumpItemNumberList(listText: string): string | null {
  const nums = listText.split(/\s*,\s*/).map((s) => Number(s.trim()));
  if (nums.length === 0 || nums.some((n) => !Number.isFinite(n))) return null;
  const last = nums[nums.length - 1]!;
  let next = last + 1;
  while (nums.includes(next)) next++;
  const parts = listText.split(/(\s*,\s*)/);
  parts[parts.length - 1] = String(next);
  return parts.join("");
}

function mutateLine(line: string, kind: MutationKind): string | null {
  switch (kind) {
    case "score": {
      if (!/\d+(?:\.\d+)?\s*점/.test(line)) return null;
      return line.replace(/(\d+(?:\.\d+)?)(\s*점)/, (_, n: string, unit: string) => {
        const val = Number(n);
        const next = val >= 90 ? val - 15 : val + 10;
        return `${next}${unit}`;
      });
    }
    case "level": {
      if (line.includes("기본")) return line.replace("기본", "발전");
      if (line.includes("발전")) return line.replace("발전", "기본");
      return null;
    }
    case "section": {
      if (/\b(\d+)-(\d+)\b/.test(line)) {
        return line.replace(/\b(\d+)-(\d+)\b/, (_, a: string, b: string) => `${a}-${Number(b) + 1}`);
      }
      if (/(\d+)\s*단원/.test(line)) {
        return line.replace(/(\d+)(\s*단원)/, (_, n: string, u: string) => `${Number(n) + 1}${u}`);
      }
      if (/step\s*(\d+)/i.test(line)) {
        return line.replace(/(step\s*)(\d+)/i, (_, p: string, n: string) => `${p}${Number(n) + 1}`);
      }
      return null;
    }
    case "count": {
      if (!/\d+\s*문항/.test(line)) return null;
      return line.replace(/(\d+)(\s*문항)/, (_, n: string, u: string) => `${Number(n) + 4}${u}`);
    }
    case "items": {
      const bunMatch = /(\d+(?:\s*,\s*\d+)*)(\s*번)/.exec(line);
      if (bunMatch) {
        const next = bumpItemNumberList(bunMatch[1]!);
        if (next) return line.slice(0, bunMatch.index) + next + bunMatch[2]! + line.slice(bunMatch.index + bunMatch[0].length);
      }
      const kwMatch = /((?:오답|틀린\s*문항|문항\s*번호|items?)\s*[:：]?\s*)(\d+(?:\s*,\s*\d+)*)(?!\s*(?:문항|점|단원))/i.exec(line);
      if (kwMatch) {
        const next = bumpItemNumberList(kwMatch[2]!);
        if (next) return line.slice(0, kwMatch.index) + kwMatch[1]! + next + line.slice(kwMatch.index + kwMatch[0].length);
      }
      return null;
    }
    case "state": {
      if (line.includes("완료")) return line.replace("완료", "진행 중");
      if (line.includes("진행 중")) return line.replace("진행 중", "완료");
      if (line.includes("미완료")) return line.replace("미완료", "완료");
      return null;
    }
    case "day": {
      if (!/\d{4}-\d{2}-\d{2}/.test(line)) return null;
      return line.replace(/(\d{4}-\d{2}-\d{2})/, (d: string) => {
        const dt = new Date(Date.parse(`${d}T00:00:00Z`) + 2 * 86_400_000);
        return dt.toISOString().slice(0, 10);
      });
    }
  }
}

/** Collects typed-only `no_press` lines per `(day, pupil, field)` so they stay `no_press` for both shares (Point 7). */
function typedNoPressMap(comparison: ComparisonResult): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of comparison.misses) {
    if (m.cause !== "no_press" || m.code !== "typed_text_not_a_press") continue;
    const text = (m.expected || m.actual || "").trim();
    if (!text) continue;
    const k = `${m.day}|${m.pupil}|${m.field}|${text}`;
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

export function buildPairs(
  dayInputs: readonly DayCompareInput[],
  comparison: ComparisonResult,
  o: { seed?: number; pupilTokens?: readonly string[]; ruleDigest?: string } = {},
): { pairs: JudgePairItem[]; key: JudgeKey } {
  const ruleDigest = o.ruleDigest ?? judgeRuleDigest();
  const scrubTokens = collectScrubTokens(dayInputs, o.pupilTokens);
  const scrub = (s: string): string => scrubPupilTokens(s, scrubTokens);
  const rng = makeRng(o.seed);
  const groups: JudgeKey["groups"] = {};
  const rawEntries: {
    pair: Omit<JudgePairItem, "id" | "other_lines"> & { otherTexts: string[] };
    meta: JudgeKeyItem;
  }[] = [];
  const typedRemaining = typedNoPressMap(comparison);
  const takeTyped = (day: string, pupil: string, field: CountedField, line: string): boolean => {
    const k = `${day}|${pupil}|${field}|${line}`;
    const n = typedRemaining.get(k) ?? 0;
    if (n <= 0) return false;
    typedRemaining.set(k, n - 1);
    return true;
  };

  let matchedCodes = 0;
  let totalCodes = 0;
  let missedCodes = 0;
  let matchedExactLines = 0;
  let totalExactLines = 0;
  let noPressTyped = 0;
  let groupSeq = 0;
  interface FieldSlot {
    group: string;
    field: CountedField;
    side: "X" | "Y";
    otherSide: "X" | "Y";
    role: "s_in_a" | "a_in_s";
    otherRaw: string[];
    otherTexts: string[];
    hasRealPair: boolean;
  }
  interface SeedCandidate {
    slot: FieldSlot;
    line: string;
  }
  const fieldSlots: FieldSlot[] = [];
  const seedPool: SeedCandidate[] = [];

  for (const d of dayInputs) {
    const group = `g-${String(++groupSeq).padStart(3, "0")}`;
    const xIs: "A" | "S" = rng() < 0.5 ? "A" : "S";
    groups[group] = { day: d.day, pupil: d.pupil, xIs };
    const sideA: "X" | "Y" = xIs === "A" ? "X" : "Y";
    const sideS: "X" | "Y" = xIs === "S" ? "X" : "Y";
    const unknownSet = new Set(d.unknownSFields ?? []);

    for (const field of CODE_FIELDS) {
      if (unknownSet.has(field)) continue;
      const aVal = emptyCode(propOf(d.A, field));
      const sVal = emptyCode(propOf(d.S, field));
      if (aVal === "" && sVal === "") continue;
      totalCodes++;
      if (aVal === sVal) matchedCodes++;
      else missedCodes++;
    }

    for (const field of TEXT_FIELDS) {
      if (unknownSet.has(field)) continue;
      const aLinesAll = contentLines(propOf(d.A, field));
      const sLinesAll = contentLines(propOf(d.S, field));

      const { matched, aOnly, sOnly } = removeMultisetMatches(aLinesAll, sLinesAll);
      for (const l of matched) {
        if (takeTyped(d.day, d.pupil, field, l)) {
          noPressTyped++;
          continue;
        }
        matchedExactLines++;
        totalExactLines++;
      }

      const aFiltered: string[] = [];
      for (const l of aOnly) {
        if (takeTyped(d.day, d.pupil, field, l)) {
          noPressTyped++;
          continue;
        }
        aFiltered.push(l);
      }
      const sFiltered: string[] = [];
      for (const l of sOnly) {
        if (takeTyped(d.day, d.pupil, field, l)) {
          noPressTyped++;
          continue;
        }
        sFiltered.push(l);
      }

      const aOtherTexts = aLinesAll.map(scrub);
      const aSlot: FieldSlot | null = aLinesAll.length > 0
        ? {
            group,
            field,
            side: sideS,
            otherSide: sideA,
            role: "s_in_a",
            otherRaw: aLinesAll,
            otherTexts: aOtherTexts,
            hasRealPair: sFiltered.length > 0,
          }
        : null;
      if (aSlot) {
        fieldSlots.push(aSlot);
        for (const l of aLinesAll) seedPool.push({ slot: aSlot, line: l });
      }
      for (const line of sFiltered) {
        const clean = scrub(line);
        rawEntries.push({
          pair: { rule_digest: ruleDigest, group, field, side: sideS, line: clean, other_side: sideA, otherTexts: aOtherTexts },
          meta: { planted: false, group, field, role: "s_in_a", line: clean },
        });
      }

      const sOtherTexts = sLinesAll.map(scrub);
      const sSlot: FieldSlot | null = sLinesAll.length > 0
        ? {
            group,
            field,
            side: sideA,
            otherSide: sideS,
            role: "a_in_s",
            otherRaw: sLinesAll,
            otherTexts: sOtherTexts,
            hasRealPair: aFiltered.length > 0,
          }
        : null;
      if (sSlot) {
        fieldSlots.push(sSlot);
        for (const l of sLinesAll) seedPool.push({ slot: sSlot, line: l });
      }
      for (const line of aFiltered) {
        const clean = scrub(line);
        rawEntries.push({
          pair: { rule_digest: ruleDigest, group, field, side: sideA, line: clean, other_side: sideS, otherTexts: sOtherTexts },
          meta: { planted: false, group, field, role: "a_in_s", line: clean },
        });
      }
    }
  }

  // Plant mutated lines: one in five, at least ten (score, level, section, count, items, state, or day changed).
  // Every planted pair carries all lines of that pupil's field on the other side (with the original line among them),
  // and never uses a mutated line that collides letter-for-letter with another line on the other side.
  const plantedTarget = Math.max(10, Math.ceil(rawEntries.length / 5));
  const realSeedPool = seedPool.filter((c) => c.slot.hasRealPair);
  const pickCandidate = (kind: MutationKind, pool: readonly SeedCandidate[]): { cand: SeedCandidate; mutated: string } | null => {
    for (const cand of shuffle(pool, rng)) {
      const m = mutateLine(cand.line, kind);
      if (!m || m === cand.line) continue;
      const cleanM = scrub(m);
      if (cand.slot.otherRaw.includes(m) || cand.slot.otherTexts.includes(cleanM)) continue;
      return { cand, mutated: cleanM };
    }
    return null;
  };
  for (let i = 0; i < plantedTarget; i++) {
    const kind = MUTATIONS[i % MUTATIONS.length]!;
    const hit = pickCandidate(kind, realSeedPool) ?? pickCandidate(kind, seedPool);
    if (hit) {
      const { slot } = hit.cand;
      rawEntries.push({
        pair: {
          rule_digest: ruleDigest,
          group: slot.group,
          field: slot.field,
          side: slot.side,
          line: hit.mutated,
          other_side: slot.otherSide,
          otherTexts: [...slot.otherTexts],
        },
        meta: { planted: true, mutation: kind, group: slot.group, field: slot.field, role: slot.role, line: hit.mutated },
      });
      continue;
    }

    const tpl = PLANT_TEMPLATES[kind];
    const cleanOrig = scrub(tpl.orig);
    const cleanMutated = scrub(tpl.mutated);
    const slotChoices = [
      fieldSlots.filter((s) => s.hasRealPair && s.field === tpl.field),
      fieldSlots.filter((s) => s.field === tpl.field),
      fieldSlots.filter((s) => s.hasRealPair),
      fieldSlots,
    ];
    const chosenSlot = slotChoices.find((xs) => xs.length > 0)?.[Math.floor(rng() * (slotChoices.find((xs) => xs.length > 0)!.length))];
    if (chosenSlot && !chosenSlot.otherTexts.includes(cleanMutated)) {
      const otherTexts = [...chosenSlot.otherTexts];
      if (!otherTexts.includes(cleanOrig)) {
        const insertAt = Math.floor(rng() * (otherTexts.length + 1));
        otherTexts.splice(insertAt, 0, cleanOrig);
      }
      rawEntries.push({
        pair: {
          rule_digest: ruleDigest,
          group: chosenSlot.group,
          field: chosenSlot.field,
          side: chosenSlot.side,
          line: cleanMutated,
          other_side: chosenSlot.otherSide,
          otherTexts,
        },
        meta: { planted: true, mutation: kind, group: chosenSlot.group, field: chosenSlot.field, role: chosenSlot.role, line: cleanMutated },
      });
    } else {
      const side: "X" | "Y" = rng() < 0.5 ? "X" : "Y";
      const otherSide: "X" | "Y" = side === "X" ? "Y" : "X";
      rawEntries.push({
        pair: { rule_digest: ruleDigest, group: "g-001", field: tpl.field, side, line: cleanMutated, other_side: otherSide, otherTexts: [cleanOrig] },
        meta: { planted: true, mutation: kind, group: "g-001", field: tpl.field, role: "s_in_a", line: cleanMutated },
      });
    }
  }

  // Assign neutral sequential ids AFTER shuffling so neither planted status nor pupil order leaks.
  const shuffled = shuffle(rawEntries, rng);
  const items: Record<string, JudgeKeyItem> = {};
  const pairs: JudgePairItem[] = [];
  let lineSeq = 0;
  for (const [idx, entry] of shuffled.entries()) {
    const id = `p-${String(idx + 1).padStart(4, "0")}`;
    const other_lines: JudgeOtherLine[] = entry.pair.otherTexts.map((text) => ({
      id: `l-${String(++lineSeq).padStart(5, "0")}`,
      text,
    }));
    pairs.push({
      id,
      rule_digest: entry.pair.rule_digest,
      group: entry.pair.group,
      field: entry.pair.field,
      side: entry.pair.side,
      line: entry.pair.line,
      other_side: entry.pair.other_side,
      other_lines,
    });
    items[id] = entry.meta;
  }

  const serialized = pairs.map((p) => JSON.stringify(p)).join("\n");
  for (const tok of scrubTokens) {
    if (serialized.includes(tok)) throw new Error("private_data_leak_in_pairs");
  }

  return {
    pairs,
    key: {
      rule_digest: ruleDigest,
      groups,
      items,
      exact_stats: { matchedCodes, totalCodes, matchedExactLines, totalExactLines, missedCodes, noPressTyped },
    },
  };
}

export function parseJudgeAnswersJsonl(text: string): JudgeAnswer[] {
  const out: JudgeAnswer[] = [];
  for (const [idx, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const parsed = judgeAnswer.safeParse(JSON.parse(line));
    if (!parsed.success) throw new Error(`invalid_judge_answer:line:${idx + 1}`);
    out.push(parsed.data);
  }
  return out;
}

export function scoreJudges(
  key: JudgeKey,
  j1Answers: readonly JudgeAnswer[],
  j2Answers: readonly JudgeAnswer[],
  o: { expectedRuleDigest?: string } = {},
): JudgeScoreResult {
  const expected = o.expectedRuleDigest ?? judgeRuleDigest();
  if (!key.rule_digest || key.rule_digest !== expected) {
    return { status: "rule_changed", expected, actual: key.rule_digest ?? "" };
  }
  const m1 = new Map(j1Answers.map((a) => [a.id, a]));
  const m2 = new Map(j2Answers.map((a) => [a.id, a]));
  const ids = Object.keys(key.items);
  for (const id of ids) {
    if (!m1.has(id) || !m2.has(id)) throw new Error("judge_incomplete");
  }

  const plantedIds = ids.filter((id) => key.items[id]!.planted);
  const badJudges: string[] = [];
  let unfitCount = 0;
  let j1Bad = false;
  let j2Bad = false;
  for (const id of plantedIds) {
    if (m1.get(id)!.said === true) { unfitCount++; j1Bad = true; }
    if (m2.get(id)!.said === true) { unfitCount++; j2Bad = true; }
  }
  if (j1Bad) badJudges.push("j1");
  if (j2Bad) badJudges.push("j2");
  if (unfitCount > 0) {
    return { status: "judge_unfit", ruleDigest: key.rule_digest, unfitCount, badJudges, plantedChecked: plantedIds.length };
  }

  const realIds = ids.filter((id) => !key.items[id]!.planted);
  let agreed = 0;
  let matchedJudged = 0;
  let extraJudged = 0;
  let notCarriedJudged = 0;
  let totalJudged = 0;
  for (const id of realIds) {
    const item = key.items[id]!;
    const a1 = m1.get(id)!.said;
    const a2 = m2.get(id)!.said;
    if (a1 === a2) agreed++;
    const carried = a1 === true && a2 === true;
    if (item.role === "s_in_a") {
      totalJudged++;
      if (carried) matchedJudged++;
      else notCarriedJudged++;
    } else {
      // `a_in_s`: carried means S already says it (not extra); not carried means `extra` counts against the share!
      if (!carried) {
        totalJudged++;
        extraJudged++;
      }
    }
  }

  const matched = key.exact_stats.matchedCodes + key.exact_stats.matchedExactLines + matchedJudged;
  const total =
    key.exact_stats.totalCodes +
    key.exact_stats.totalExactLines +
    key.exact_stats.noPressTyped +
    totalJudged;
  const percent = total === 0 ? null : Math.round((matched / total) * 10000) / 100;
  const agreement = realIds.length === 0 ? null : Math.round((agreed / realIds.length) * 10000) / 100;
  return {
    status: "scored",
    ruleDigest: key.rule_digest,
    matched,
    total,
    percent,
    agreement,
    plantedChecked: plantedIds.length,
    extraJudged,
    notCarriedJudged,
    noPressTyped: key.exact_stats.noPressTyped,
  };
}

export function tooManyAfterJudges(
  key: JudgeKey,
  j1Answers: readonly JudgeAnswer[],
  j2Answers: readonly JudgeAnswer[],
  o: { reportTooMany?: readonly TooManyFinding[]; scrubTokens?: readonly string[] } = {},
): TooManyFinding[] {
  const m1 = new Map(j1Answers.map((a) => [a.id, a]));
  const m2 = new Map(j2Answers.map((a) => [a.id, a]));
  const scrub = (s: string): string => (o.scrubTokens?.length ? scrubPupilTokens(s, o.scrubTokens) : s);

  const uncarriedBag = new Map<string, number>();
  const fallback: TooManyFinding[] = [];
  for (const [id, item] of Object.entries(key.items)) {
    if (item.planted || item.role !== "a_in_s") continue;
    const a1 = m1.get(id)?.said;
    const a2 = m2.get(id)?.said;
    const carried = a1 === true && a2 === true;
    if (carried) continue;
    const g = key.groups[item.group];
    if (!g) continue;
    const k = `${g.day}|${g.pupil}|${item.field}|${item.line}`;
    uncarriedBag.set(k, (uncarriedBag.get(k) ?? 0) + 1);
    fallback.push({ day: g.day, pupil: g.pupil, field: item.field, line: item.line });
  }

  if (!o.reportTooMany) return fallback;
  const out: TooManyFinding[] = [];
  for (const tm of o.reportTooMany) {
    if (!(TEXT_FIELDS as readonly string[]).includes(tm.field)) continue;
    const k = `${tm.day}|${tm.pupil}|${tm.field}|${scrub(tm.line)}`;
    const left = uncarriedBag.get(k) ?? 0;
    if (left > 0) {
      uncarriedBag.set(k, left - 1);
      out.push({ day: tm.day, pupil: tm.pupil, field: tm.field, line: tm.line });
    }
  }
  return out;
}

function tokensFromPupilsFile(path: string): string[] {
  if (!existsSync(path)) return [];
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "object" && v !== null) {
      for (const [k, val] of Object.entries(v)) {
        out.push(k);
        walk(val);
      }
    }
  };
  walk(raw);
  return out;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      report: { type: "string" },
      out: { type: "string" },
      seed: { type: "string" },
      pupils: { type: "string" },
      key: { type: "string" },
      j1: { type: "string" },
      j2: { type: "string" },
    },
  });
  const verb = positionals[0] ?? "";
  if (verb === "pairs") {
    if (!values.report || !values.out) {
      process.stderr.write("usage: judge.ts pairs --report=<report.json> --out=<dir> [--seed=<n>] [--pupils=<pupils.json>]\n");
      return 2;
    }
    const raw = JSON.parse(readFileSync(values.report, "utf8")) as {
      dayInputs: DayCompareInput[];
      comparison: ComparisonResult;
      pupilTokens?: string[];
    };
    const extraTokens = [
      ...(raw.pupilTokens ?? []),
      ...(values.pupils ? tokensFromPupilsFile(values.pupils) : []),
    ];
    const seed = values.seed !== undefined ? Number(values.seed) : undefined;
    const built = buildPairs(raw.dayInputs, raw.comparison, {
      ...(seed !== undefined && Number.isFinite(seed) ? { seed } : {}),
      pupilTokens: extraTokens,
    });
    mkdirSync(values.out, { recursive: true, mode: 0o700 });
    writeFileSync(join(values.out, "pairs.jsonl"), `${built.pairs.map((p) => JSON.stringify(p)).join("\n")}\n`, { mode: 0o600 });
    writeFileSync(join(values.out, "key.json"), `${JSON.stringify(built.key, null, 2)}\n`, { mode: 0o600 });
    writeFileSync(join(values.out, "rule.txt"), renderJudgeRuleText(), { mode: 0o600 });
    process.stdout.write(`${JSON.stringify({ name: "pairs", value: built.pairs.length, limit: null, ok: true, engine: "none" })}\n`);
    process.stdout.write(`${JSON.stringify({ name: "rule_digest", value: built.key.rule_digest, limit: null, ok: null, engine: "none" })}\n`);
    return 0;
  }
  if (verb === "score") {
    if (!values.key || !values.j1 || !values.j2 || !existsSync(values.key) || !existsSync(values.j1) || !existsSync(values.j2)) {
      process.stderr.write("usage: judge.ts score --key=<key.json> --j1=<judge1.jsonl> --j2=<judge2.jsonl> [--report=<report.json>] [--out=<dir>]\n");
      return 2;
    }
    if (values.report && !existsSync(values.report)) {
      process.stderr.write("usage: judge.ts score: --report file not found\n");
      return 2;
    }
    const key = JSON.parse(readFileSync(values.key, "utf8")) as JudgeKey;
    const j1 = parseJudgeAnswersJsonl(readFileSync(values.j1, "utf8"));
    const j2 = parseJudgeAnswersJsonl(readFileSync(values.j2, "utf8"));
    const res = scoreJudges(key, j1, j2);
    if (res.status === "rule_changed") {
      process.stdout.write(`${JSON.stringify({ name: "rule_digest", value: res.expected, limit: null, ok: null, engine: "ont" })}\n`);
      process.stdout.write(`${JSON.stringify({ name: "decisions", value: "rule_changed", limit: null, ok: null, engine: "ont" })}\n`);
      return 2;
    }
    process.stdout.write(`${JSON.stringify({ name: "rule_digest", value: res.ruleDigest, limit: null, ok: null, engine: "ont" })}\n`);
    if (res.status === "judge_unfit") {
      process.stdout.write(`${JSON.stringify({ name: "decisions", value: "judge_unfit", limit: null, ok: null, engine: "ont" })}\n`);
      process.stdout.write(`${JSON.stringify({ name: "judge_unfit", value: res.unfitCount, limit: null, ok: null, engine: "ont" })}\n`);
      return 1;
    }
    let reportTooMany: TooManyFinding[] | undefined;
    let scrubTokens: string[] | undefined;
    if (values.report) {
      const rawReport = JSON.parse(readFileSync(values.report, "utf8")) as {
        too_many?: TooManyFinding[];
        comparison?: { too_many?: TooManyFinding[] };
        dayInputs?: DayCompareInput[];
        pupilTokens?: string[];
      };
      reportTooMany = rawReport.too_many ?? rawReport.comparison?.too_many ?? [];
      scrubTokens = [
        ...collectScrubTokens(rawReport.dayInputs ?? [], [
          ...(rawReport.pupilTokens ?? []),
          ...(values.pupils ? tokensFromPupilsFile(values.pupils) : []),
        ]),
      ];
    }
    const tooManyJudged = tooManyAfterJudges(key, j1, j2, {
      ...(reportTooMany !== undefined ? { reportTooMany } : {}),
      ...(scrubTokens !== undefined ? { scrubTokens } : {}),
    });
    if (values.out) {
      mkdirSync(values.out, { recursive: true, mode: 0o700 });
      writeFileSync(join(values.out, "too_many.json"), `${JSON.stringify(tooManyJudged, null, 2)}\n`, { mode: 0o600 });
    }
    process.stdout.write(`${JSON.stringify({ name: "decisions", value: res.percent, limit: null, ok: null, engine: "ont", denominator: res.total })}\n`);
    process.stdout.write(`${JSON.stringify({ name: "agreement", value: res.agreement, limit: null, ok: null, engine: "ont" })}\n`);
    process.stdout.write(`${JSON.stringify({ name: "planted_checked", value: res.plantedChecked, limit: null, ok: null, engine: "ont" })}\n`);
    process.stdout.write(`${JSON.stringify({ name: "judge_unfit", value: 0, limit: null, ok: null, engine: "ont" })}\n`);
    process.stdout.write(`${JSON.stringify({ name: "extra_judged", value: res.extraJudged, limit: null, ok: null, engine: "ont" })}\n`);
    process.stdout.write(`${JSON.stringify({ name: "not_carried_judged", value: res.notCarriedJudged, limit: null, ok: null, engine: "ont" })}\n`);
    process.stdout.write(`${JSON.stringify({ name: "too_many_judged", value: tooManyJudged.length, limit: null, ok: null, engine: "ont" })}\n`);
    return typeof res.percent === "number" ? 0 : 1;
  }
  process.stderr.write("usage: judge.ts (pairs | score) ...\n");
  return 2;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
