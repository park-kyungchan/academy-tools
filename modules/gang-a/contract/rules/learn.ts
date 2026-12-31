/**
 * The slow way of the decision loop (specs/gang-a/loop.md Q10–Q12). Pure: no store, no clock, no I/O.
 * A rule can be replayed on kept `rule.basis`; the older half of cases (by whole days) suggests a single-step
 * candidate, and the later half proves it. Weights (December 1, November 0.5, earlier 0) apply only in the older half.
 */
import { ruleOfRows, type SeenRow } from "./kept.ts";

export interface Replayable<Settings = unknown> {
  readonly name: string;
  readonly start: Settings;
  steps(settings: Settings): { settings: Settings; sentence: string }[];
  sentence(settings: Settings): string;
  run(basis: unknown, settings: Settings): { units: string[] } | null;
  /** Are both the same choice, by the basis both rest on? */
  same(a: readonly string[], b: readonly string[], basis: unknown): boolean;
}

export interface RuleCaseRow {
  decision: string;
  pupil: string;
  decided_at: string;
  blind: number;
  /** What he chose, when the decision gave no homework; else empty and `units` has it. Two columns: PostgreSQL holds the one as text and the other as JSON. */
  choice: string;
  units: string;
  seen: string;
  done_percent: string;
  copied: number;
}

export interface RuleCase {
  decision: string;
  pupil: string;
  decided_at: string;
  blind: number | boolean;
  choice: string[];
  basis: unknown | null;
  done_percent: number | null;
  copied: number;
  /** Pre-switch record weight (December: 1, November: 0.5, earlier: 0). Weighted cases enter the older half only, never the proof. */
  weight?: number;
}

export interface ReplayEntry {
  decision: string;
  pupil: string;
  decided_at: string;
  proposed: { units: string[] } | null;
  met: boolean;
  done_percent: number | null;
}

export interface OfferOutcome {
  as_new: number;
  as_other: number | null;
  n_new: number;
  n_other: number;
  total_back: number;
}

export interface Offer<Settings = unknown> {
  settings: Settings;
  sentence_now: string;
  sentence_new: string;
  met_now: number;
  met_new: number;
  of: number;
  pupils: number;
  cases: string[];
  outcome: OfferOutcome;
}

export const LEARN_BAR = {
  min_differ: 10,
  min_pupils: 3,
  min_met_num: 8,
  min_met_den: 10,
  min_back: 5,
  max_drop_points: 5,
  min_days_before_adopt: 28,
} as const;

/** Q16: weight of a pre-switch record by its day (December: 1, November: 0.5, earlier: 0). */
export function recordWeight(day: string): number {
  const month = day.slice(5, 7);
  return month === "12" ? 1 : month === "11" ? 0.5 : 0;
}

function parseUnits(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((x) => (typeof x === "string" ? x : x && typeof x === "object" && "native_key" in x ? String((x as { native_key: unknown }).native_key) : ""))
      .filter((s) => s !== "");
  } catch {
    return [];
  }
}

/** Convert rows returned by `sql_rule_cases` into `RuleCase` entries. */
export function casesFromRows(rows: readonly RuleCaseRow[]): RuleCase[] {
  return rows.map((r) => {
    let parsed: SeenRow[] = [];
    try {
      const raw = JSON.parse(r.seen || "[]") as unknown;
      if (Array.isArray(raw)) parsed = raw as SeenRow[];
    } catch {
      parsed = [];
    }
    const kept = ruleOfRows(parsed);
    const pct = r.done_percent.trim() === "" ? null : Number(r.done_percent);
    return {
      decision: r.decision,
      pupil: r.pupil,
      decided_at: r.decided_at,
      blind: r.blind,
      choice: parseUnits(r.choice === "" ? r.units : r.choice),
      basis: kept ? kept.basis : null,
      done_percent: pct !== null && Number.isFinite(pct) ? pct : null,
      copied: r.copied,
    };
  });
}

/** Q10: only non-copied decisions with a usable kept basis count as cases. */
export function eligibleCases(cases: readonly RuleCase[]): RuleCase[] {
  return cases.filter((c) => c.copied === 0 && c.basis !== null && c.basis !== "unknown");
}

/** Q11: pure replay of a rule over kept cases. Never reads the state of today. */
export function replay<S>(rule: Replayable<S>, settings: S, cases: readonly RuleCase[]): ReplayEntry[] {
  return eligibleCases(cases).map((c) => {
    const proposed = rule.run(c.basis, settings);
    return {
      decision: c.decision,
      pupil: c.pupil,
      decided_at: c.decided_at,
      proposed,
      met: proposed !== null && rule.same(proposed.units, c.choice, c.basis),
      done_percent: c.done_percent,
    };
  });
}

const sameAnswer = <S>(rule: Replayable<S>, a: { units: string[] } | null, b: { units: string[] } | null, basis: unknown): boolean =>
  a === null && b === null ? true : a === null || b === null ? false : rule.same(a.units, b.units, basis);

const dayOf = (at: string): string => at.slice(0, 10);

/** Split live cases into older half and later half by whole days. No case counts in both. */
function splitByDay(live: readonly RuleCase[]): { older: RuleCase[]; later: RuleCase[] } {
  const sorted = [...live].sort((a, b) =>
    dayOf(a.decided_at) < dayOf(b.decided_at) ? -1
    : dayOf(a.decided_at) > dayOf(b.decided_at) ? 1
    : a.decided_at < b.decided_at ? -1
    : a.decided_at > b.decided_at ? 1
    : a.decision < b.decision ? -1
    : a.decision > b.decision ? 1
    : 0);
  const days: string[] = [];
  const counts: number[] = [];
  for (const c of sorted) {
    const d = dayOf(c.decided_at);
    if (days.at(-1) === d) counts[counts.length - 1] = counts.at(-1)! + 1;
    else { days.push(d); counts.push(1); }
  }
  if (days.length < 2) return { older: [], later: sorted };
  const half = sorted.length / 2;
  let prefix = 0;
  let bestCut = 1;
  let bestDist = Infinity;
  for (let i = 0; i < days.length - 1; i++) {
    prefix += counts[i]!;
    const dist = Math.abs(prefix - half);
    if (dist < bestDist) {
      bestDist = dist;
      bestCut = i + 1;
    }
  }
  const splitDay = days[bestCut - 1]!;
  return {
    older: sorted.filter((c) => dayOf(c.decided_at) <= splitDay),
    later: sorted.filter((c) => dayOf(c.decided_at) > splitDay),
  };
}

/**
 * Q12: suggest a single-step candidate on the older half (weighted pre-switch records allowed here only),
 * then prove it on the later half (live cases only, never weighted records).
 */
export function offer<S>(rule: Replayable<S>, settings: S, cases: readonly RuleCase[], today?: string): Offer<S> | null {
  const usable = eligibleCases(cases).filter((c) => today === undefined || dayOf(c.decided_at) <= today);
  const weighted = usable.filter((c) => c.weight !== undefined);
  const live = usable.filter((c) => c.weight === undefined);
  const { older: olderLive, later } = splitByDay(live);
  const older = [...weighted, ...olderLive];
  if (older.length === 0 || later.length === 0) return null;

  const weightOf = (c: RuleCase): number => (c.weight === undefined ? 1 : c.weight);
  const score = (s: S): { total: number; wins: number } => {
    let total = 0;
    let wins = 0;
    for (const c of older) {
      const w = weightOf(c);
      if (w <= 0) continue;
      const nowProp = rule.run(c.basis, settings);
      const candProp = rule.run(c.basis, s);
      const candMet = candProp !== null && rule.same(candProp.units, c.choice, c.basis);
      const nowMet = nowProp !== null && rule.same(nowProp.units, c.choice, c.basis);
      if (candMet) total += w;
      if (candMet && !nowMet) wins += w;
    }
    return { total, wins };
  };

  const baseScore = score(settings).total;
  let best: { settings: S; sentence: string; total: number; wins: number } | null = null;
  for (const step of rule.steps(settings)) {
    const sc = score(step.settings);
    if (sc.total <= baseScore) continue;
    if (!best || sc.total > best.total || (sc.total === best.total && sc.wins > best.wins)) {
      best = { settings: step.settings, sentence: step.sentence, ...sc };
    }
  }
  if (!best) return null;

  // Prove strictly on the later half (live cases only; no weighted pre-switch record enters the proof).
  const differ: { c: RuleCase; nowMet: boolean; newMet: boolean }[] = [];
  const newBack: number[] = [];
  const otherBack: number[] = [];
  for (const c of later) {
    const nowProp = rule.run(c.basis, settings);
    const newProp = rule.run(c.basis, best.settings);
    const nowMet = nowProp !== null && rule.same(nowProp.units, c.choice, c.basis);
    const newMet = newProp !== null && rule.same(newProp.units, c.choice, c.basis);
    if (!sameAnswer(rule, nowProp, newProp, c.basis)) differ.push({ c, nowMet, newMet });
    if (c.done_percent !== null) {
      if (newMet) newBack.push(c.done_percent);
      else otherBack.push(c.done_percent);
    }
  }
  const of = differ.length;
  if (of < LEARN_BAR.min_differ) return null;
  const pupils = new Set(differ.map((d) => d.c.pupil)).size;
  if (pupils < LEARN_BAR.min_pupils) return null;
  const met_now = differ.filter((d) => d.nowMet).length;
  const met_new = differ.filter((d) => d.newMet).length;
  if (met_new * LEARN_BAR.min_met_den < of * LEARN_BAR.min_met_num) return null;

  const total_back = newBack.length + otherBack.length;
  if (total_back < LEARN_BAR.min_back || newBack.length === 0) return null;
  const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
  const as_new = mean(newBack);
  const as_other = otherBack.length > 0 ? mean(otherBack) : null;
  if (as_other !== null && as_new < as_other - LEARN_BAR.max_drop_points) return null;

  return {
    settings: best.settings,
    sentence_now: rule.sentence(settings),
    sentence_new: best.sentence,
    met_now,
    met_new,
    of,
    pupils,
    cases: differ.map((d) => d.c.decision),
    outcome: { as_new, as_other, n_new: newBack.length, n_other: otherBack.length, total_back },
  };
}

/** First non-copied decision time (ms UTC), or null if none. Used to enforce the 4-week wait (`too_early`). */
export function firstOwnDecisionAt(rows: readonly Pick<RuleCaseRow, "decided_at" | "copied">[]): string | null {
  const own = rows.filter((r) => r.copied === 0).map((r) => r.decided_at).sort();
  return own[0] ?? null;
}
