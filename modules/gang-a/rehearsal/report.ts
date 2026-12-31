/**
 * JSONL metrics output (F11), verdict rules (F8), and private output writer (0700/0600).
 * No metric line may hold a text, name, number or key of a pupil.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COUNTED_FIELDS, MISS_CAUSES, TYPED_KINDS, type ComparisonResult } from "./compare.ts";
import { RehearsalRefusal } from "./decisions.ts";
import { judgeRuleDigest, type JudgeScoreResult } from "./judge.ts";
import type { PressResult } from "./presses.ts";

export interface PressReportLine {
  of: string;
  list: "first" | "second";
  day: string;
  kind: string;
  pressName: string | null;
  outcome: PressResult["outcome"];
  code: string | null;
}

/** Projects each R line into the private report shape without text or pupil name. */
export function pressReportLines(results: readonly PressResult[]): PressReportLine[] {
  return results.map((r) => ({
    of: r.id,
    list: r.list,
    day: r.day,
    kind: r.kind,
    pressName: r.pressName ?? null,
    outcome: r.outcome,
    code: r.code ?? null,
  }));
}

const SAFE_METRIC_CODE = /^[a-zA-Z0-9_.:-]+$/;

function countPresses(presses: readonly PressReportLine[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const p of presses) {
    const rawCode = p.code?.trim() ?? "";
    const code = rawCode === "" ? "none" : SAFE_METRIC_CODE.test(rawCode) ? rawCode : "other";
    const name = `presses.${p.outcome}.${code}`;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
}

export interface MetricLine {
  name: string;
  value: number | string | null;
  limit: number | string | null;
  ok: boolean | null;
  engine: string;
  denominator?: number;
}

export function buildMetrics(o: {
  comparison: ComparisonResult;
  undated: number;
  forbiddenCalls: number;
  changed: number;
  wayBack?: { ok: number; total: number };
  copyDifferences?: number | null;
  notResolved?: number;
  draftFailures?: number;
  draftLinesOfRow?: number;
  secondsToDraft?: Readonly<Record<string, number>>;
  secondsToView?: Readonly<Record<string, number>>;
  presses?: readonly PressReportLine[];
  judged?: JudgeScoreResult | null;
  ruleDigest?: string;
  unbuiltJobs: readonly string[];
  allDraftAsked: boolean;
  hasData: boolean;
  engine: string;
}): { metrics: MetricLine[]; verdict: "ready" | "trial" | "not_run"; exitCode: 0 | 1 | 3 } {
  const { comparison: c, engine } = o;
  const wayBack = o.wayBack ?? { ok: 0, total: 0 };
  const notResolved = o.notResolved ?? c.not_resolved;
  const draftFailures = o.draftFailures ?? c.draft_failures;

  const decisionMetrics: MetricLine[] = [];
  if (!o.judged) {
    decisionMetrics.push({ name: "decisions", value: "not_judged", limit: null, ok: null, engine });
  } else if (o.judged.status === "rule_changed") {
    decisionMetrics.push({ name: "decisions", value: "rule_changed", limit: null, ok: null, engine });
  } else if (o.judged.status === "judge_unfit") {
    decisionMetrics.push({ name: "decisions", value: "judge_unfit", limit: null, ok: null, engine });
    decisionMetrics.push({ name: "judge_unfit", value: o.judged.unfitCount, limit: null, ok: null, engine });
  } else {
    decisionMetrics.push({
      name: "decisions",
      value: o.judged.percent,
      limit: null,
      ok: null,
      engine,
      denominator: o.judged.total,
    });
    decisionMetrics.push({ name: "agreement", value: o.judged.agreement, limit: null, ok: null, engine });
    decisionMetrics.push({ name: "planted_checked", value: o.judged.plantedChecked, limit: null, ok: null, engine });
    decisionMetrics.push({ name: "judge_unfit", value: 0, limit: null, ok: null, engine });
    decisionMetrics.push({ name: "extra_judged", value: o.judged.extraJudged, limit: null, ok: null, engine });
    decisionMetrics.push({ name: "not_carried_judged", value: o.judged.notCarriedJudged, limit: null, ok: null, engine });
  }

  const ruleDigest = o.ruleDigest ?? (o.judged?.status === "scored" || o.judged?.status === "judge_unfit" ? o.judged.ruleDigest : judgeRuleDigest());

  const metrics: MetricLine[] = [
    ...(o.copyDifferences !== undefined
      ? [{ name: "copy_differences", value: o.copyDifferences, limit: 0, ok: o.copyDifferences === 0, engine } satisfies MetricLine]
      : []),
    { name: "pupil_days", value: c.pupil_days, limit: 1, ok: o.hasData && c.pupil_days >= 1, engine },
    { name: "rule_digest", value: ruleDigest, limit: null, ok: null, engine },
    ...decisionMetrics,
    { name: "decisions_letters", value: c.decisions.percent, limit: null, ok: null, engine, denominator: c.decisions.total },
    { name: "decisions_typed", value: c.decisions_typed.percent, limit: null, ok: null, engine, denominator: c.decisions_typed.total },
    { name: "too_many", value: c.too_many.length, limit: null, ok: null, engine },
    { name: "wrong_pupil", value: c.wrong_pupil.length, limit: 0, ok: c.wrong_pupil.length === 0, engine },
    { name: "wrong_pupil_own", value: c.wrong_pupil_own.length, limit: null, ok: null, engine },
    { name: "wrong_pupil_own.part_of_own_line", value: c.wrong_pupil_own.filter((f) => f.rule === "part_of_own_line").length, limit: null, ok: null, engine },
    { name: "wrong_pupil_own.bracket_in_own_line", value: c.wrong_pupil_own.filter((f) => f.rule === "bracket_in_own_line").length, limit: null, ok: null, engine },
    { name: "saved_unknown", value: c.saved_unknown, limit: null, ok: null, engine },
    { name: "own_words", value: c.own_words.percent, limit: null, ok: null, engine, denominator: c.own_words.total },
    { name: "from_record", value: c.from_record.percent, limit: null, ok: null, engine, denominator: c.from_record.total },
    { name: "by_code", value: c.by_code_count, limit: null, ok: null, engine, denominator: c.by_code.total },
    { name: "by_code_share", value: c.by_code.percent, limit: null, ok: null, engine, denominator: c.by_code.total },
    { name: "memo_from_record", value: c.memo_from_record.percent, limit: null, ok: null, engine, denominator: c.memo_from_record.total },
    ...Object.entries(c.by_day).map(([day, s]): MetricLine => ({ name: `by_day.${day}`, value: s.percent, limit: null, ok: null, engine, denominator: s.total })),
    ...COUNTED_FIELDS.map((f): MetricLine => ({ name: `by_field.${f}`, value: c.by_field[f].percent, limit: null, ok: null, engine, denominator: c.by_field[f].total })),
    ...MISS_CAUSES.map((cause): MetricLine => ({ name: `by_cause.${cause}`, value: c.by_cause[cause], limit: null, ok: null, engine })),
    ...Object.entries(c.by_miss_code).map(([code, count]): MetricLine => ({ name: `by_cause.${code}`, value: count, limit: null, ok: null, engine })),
    ...TYPED_KINDS.map((kind): MetricLine => ({ name: `typed_by_kind.${kind}`, value: c.typed_by_kind[kind], limit: null, ok: null, engine })),
    ...(o.draftLinesOfRow !== undefined
      ? [{ name: "draft_line_of_the_row", value: o.draftLinesOfRow, limit: null, ok: null, engine } satisfies MetricLine]
      : []),
    ...Object.entries(o.secondsToDraft ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, secs]): MetricLine => ({ name: `seconds_to_draft.${day}`, value: secs, limit: null, ok: null, engine })),
    ...Object.entries(o.secondsToView ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, secs]): MetricLine => ({ name: `seconds_to_view.${day}`, value: secs, limit: null, ok: null, engine })),
    ...countPresses(o.presses ?? []).map(([name, count]): MetricLine => ({ name, value: count, limit: null, ok: null, engine })),
    { name: "not_resolved", value: notResolved, limit: null, ok: null, engine },
    { name: "texts", value: c.texts_equal, limit: null, ok: null, engine, denominator: c.texts_total },
    { name: "texts_compared", value: c.texts_compared, limit: 1, ok: c.texts_compared >= 1, engine },
    { name: "texts_left", value: c.texts_left, limit: null, ok: null, engine },
    { name: "texts_refused", value: c.texts_refused, limit: null, ok: null, engine },
    { name: "texts_changed", value: c.texts_changed, limit: 0, ok: c.texts_changed === 0, engine },
    { name: "no_source", value: c.no_source, limit: null, ok: null, engine },
    { name: "undated", value: o.undated, limit: null, ok: null, engine },
    { name: "drift", value: c.drift, limit: null, ok: null, engine },
    { name: "way_back", value: wayBack.ok, limit: wayBack.total, ok: wayBack.ok === wayBack.total, engine, denominator: wayBack.total },
    { name: "forbidden_calls", value: o.forbiddenCalls, limit: 0, ok: o.forbiddenCalls === 0, engine },
    { name: "changed", value: o.changed, limit: 0, ok: o.changed === 0, engine },
  ];

  // F8: verdict is `ready` only when draft was asked for every pupil, zero drafts failed, zero saved_unknown, and no unbuilt job press is in D.
  const trialReasons: string[] = [];
  let verdict: "ready" | "trial" | "not_run";
  let exitCode: 0 | 1 | 3;
  if (!o.hasData || c.pupil_days === 0 || (c.decisions.total === 0 && notResolved === 0 && c.saved_unknown === 0)) {
    verdict = "not_run";
    exitCode = 3;
  } else {
    if (!o.allDraftAsked) trialReasons.push("draft_not_asked");
    if (draftFailures > 0) trialReasons.push("draft_failed");
    if (c.saved_unknown > 0) trialReasons.push("saved_unknown");
    for (const j of o.unbuiltJobs) trialReasons.push(`unbuilt_job:${j}`);
    if (!o.allDraftAsked || draftFailures > 0 || c.saved_unknown > 0 || o.unbuiltJobs.length > 0) {
      verdict = "trial";
      exitCode = 3;
    } else {
      const failedLimited = metrics.filter((m) => m.limit !== null && m.ok === false);
      if (failedLimited.length === 0) {
        verdict = "ready";
        exitCode = 0;
      } else {
        verdict = "trial";
        exitCode = 1;
      }
    }
    for (const m of metrics) {
      if (m.limit === null || m.ok !== false) continue;
      trialReasons.push(`limit_failed:${m.name}`);
    }
  }

  const uniqueReasons = [...new Set(trialReasons)];
  if (verdict === "trial" && uniqueReasons.length > 0) {
    metrics.push({ name: "trial_reasons", value: uniqueReasons.join(","), limit: null, ok: null, engine });
  }
  metrics.push({ name: "verdict", value: verdict, limit: "ready", ok: verdict === "ready", engine });
  return { metrics, verdict, exitCode };
}

export const formatMetrics = (metrics: readonly MetricLine[]): string =>
  `${metrics.map((m) => JSON.stringify(m)).join("\n")}\n`;

/** Throws if any private token (pupil name, number, key, text) appears in stdout metric lines. */
export function assertNoPrivateData(text: string, privateTokens: readonly string[]): void {
  for (const raw of privateTokens) {
    const token = raw.trim();
    if (token.length < 2) continue;
    if (text.includes(token)) {
      throw new RehearsalRefusal("private_data_leak_in_metrics");
    }
  }
}

/** Writes full details to `--out` (0700 dir, 0600 file), placing `too_many`, `wrong_pupil`, and `wrong_pupil_own` before every share. */
export function writePrivateReport(outDir: string, data: unknown, _privateTokens: readonly string[] = []): void {
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  let ordered: unknown = data;
  if (typeof data === "object" && data !== null && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    const cmp = obj["comparison"] as { too_many?: unknown; wrong_pupil?: unknown; wrong_pupil_own?: unknown } | undefined;
    const tooMany = obj["too_many"] ?? cmp?.too_many;
    const wrongPupil = obj["wrong_pupil"] ?? cmp?.wrong_pupil;
    const wrongPupilOwn = obj["wrong_pupil_own"] ?? cmp?.wrong_pupil_own;
    if (tooMany !== undefined || wrongPupil !== undefined || wrongPupilOwn !== undefined) {
      const rest = { ...obj };
      delete rest["too_many"];
      delete rest["wrong_pupil"];
      delete rest["wrong_pupil_own"];
      ordered = {
        too_many: tooMany ?? [],
        wrong_pupil: wrongPupil ?? [],
        wrong_pupil_own: wrongPupilOwn ?? [],
        ...rest,
      };
    }
  }
  writeFileSync(join(outDir, "report.json"), `${JSON.stringify(ordered, null, 2)}\n`, { mode: 0o600 });
}
