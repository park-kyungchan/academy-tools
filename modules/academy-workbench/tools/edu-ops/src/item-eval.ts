import { lstatSync, readFileSync } from 'node:fs';
import type { AcademyReadCache } from './cache.ts';
import { findItems, listItemFindScopeItems, parseItemFindInput } from './item-find.ts';
import { NO_JOURNALS, type ItemIssues } from './item-issues.ts';
import { refuse, type CacheMeta } from './types.ts';

/**
 * Offline P0 filter evaluation harness (`edu-ops item-bank eval --bench <path> --mode filter`).
 * Reports text_coverage, precision_at_10, hard_filter_violations, unknown_mixed_count, and leak_count
 * (specs/edu-ops/item-cache-and-routing.md R14).
 */
interface BenchQuery {
  id: string;
  unit?: string;
  cl1?: number;
  cl2?: number;
  cl3?: number;
  cl4?: number;
  types?: string[];
  like?: string[];
  difficulty?: string[];
  form?: string;
  tag?: string[];
  notTag?: string[];
  explanation?: string;
  words?: string;
  wordsIn?: string;
  count?: number;
  expectedKeys?: string[];
  forbiddenKeys?: string[];
}

function hasLeakKey(row: Record<string, unknown>): boolean {
  for (const k of Object.keys(row)) {
    if (k === 'answer' || k === 'card_url' || k === 'cardUrl') return true;
  }
  return false;
}

export async function evalItemBankFilter(
  cache: AcademyReadCache,
  options: { benchPath: string; mode: string; issues?: ItemIssues },
): Promise<{ data: Record<string, unknown>; cache: CacheMeta; passed: boolean }> {
  const started = performance.now();
  if (options.mode !== 'filter') {
    refuse('invalid_input', 'invalid_input', ['--mode'], 'Only --mode filter is supported in P0.');
  }
  if (!options.benchPath) {
    refuse('invalid_input', 'invalid_input', ['--bench'], 'Pass --bench <path>.');
  }
  let st;
  try {
    st = lstatSync(options.benchPath);
  } catch {
    refuse('invalid_input', 'invalid_input', ['--bench'], 'Benchmark file is missing or unreadable.');
  }
  if (!st.isFile() || st.isSymbolicLink()) {
    refuse('invalid_input', 'invalid_input', ['--bench'], 'Benchmark file must be a regular non-symlink file.');
  }

  const lines = readFileSync(options.benchPath, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    refuse('invalid_input', 'invalid_input', ['--bench'], 'Benchmark file is empty.');
  }

  const queries: BenchQuery[] = [];
  for (const line of lines) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      refuse('invalid_input', 'invalid_input', ['--bench'], 'Benchmark file contains malformed JSON.');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      refuse('invalid_input', 'invalid_input', ['--bench'], 'Each benchmark line must be a JSON object.');
    }
    queries.push(parsed as BenchQuery);
  }

  const issues = options.issues ?? NO_JOURNALS;
  const scopeKeys = new Map<string, string>(); // key -> form
  let precisionSum = 0;
  let hardFilterViolations = 0;
  let unknownMixedCount = 0;
  let leakCount = 0;
  const perQuery: Record<string, unknown>[] = [];

  for (const q of queries) {
    const flagMap = new Map<string, string>();
    const multiMap = new Map<string, string[]>();
    if (q.unit) flagMap.set('unit', String(q.unit));
    if (q.cl1) flagMap.set('cl1', String(q.cl1));
    if (q.cl2) flagMap.set('cl2', String(q.cl2));
    if (q.cl3) flagMap.set('cl3', String(q.cl3));
    if (q.cl4) flagMap.set('cl4', String(q.cl4));
    if (q.types && q.types.length > 0) flagMap.set('type', q.types.join(','));
    if (q.like && q.like.length > 0) flagMap.set('like', q.like.join(','));
    if (q.difficulty && q.difficulty.length > 0) flagMap.set('difficulty', q.difficulty.join(','));
    if (q.form) flagMap.set('form', q.form);
    if (q.tag && q.tag.length > 0) multiMap.set('tag', q.tag);
    if (q.notTag && q.notTag.length > 0) multiMap.set('not-tag', q.notTag);
    if (q.explanation) flagMap.set('explanation', q.explanation);
    if (q.words) flagMap.set('words', q.words);
    if (q.wordsIn) flagMap.set('words-in', q.wordsIn);
    flagMap.set('count', String(q.count ?? 10));

    const input = parseItemFindInput(
      (name) => flagMap.get(name),
      () => false,
      (name) => multiMap.get(name) ?? [],
    );

    // Compute total_in_scope from the full unfiltered candidate universe in this query's unit/type scope (R14).
    const scopeOnlyFlagMap = new Map<string, string>();
    for (const key of ['unit', 'cl1', 'cl2', 'cl3', 'cl4', 'type', 'like']) {
      const v = flagMap.get(key);
      if (v !== undefined) scopeOnlyFlagMap.set(key, v);
    }
    const scopeInput = parseItemFindInput(
      (name) => scopeOnlyFlagMap.get(name),
      () => false,
      () => [],
    );
    for (const cand of listItemFindScopeItems(cache, scopeInput)) {
      if (!scopeKeys.has(cand.key)) scopeKeys.set(cand.key, cand.form);
    }

    const res = await findItems(
      {
        cache,
        issues,
        cacheOnly: true,
        itemBank: () => {
          throw new Error('eval runs offline with 0 LMS calls');
        },
        itemText: null,
      },
      input,
    );
    const items = (res.data.items ?? []) as Record<string, unknown>[];
    const unknownTag = (res.data.unknownTag ?? []) as Record<string, unknown>[];

    for (const row of [...items, ...unknownTag]) {
      const k = String(row.key ?? '');
      const f = String(row.form ?? 'obj');
      if (k && !scopeKeys.has(k)) scopeKeys.set(k, ['obj', 'sbj', 'des'].includes(f) ? f : 'obj');
      if (hasLeakKey(row)) leakCount++;
    }

    const forbidden = new Set(q.forbiddenKeys ?? []);
    const expected = new Set(q.expectedKeys ?? []);
    let qViolations = 0;
    let qUnknownMixed = 0;
    const top10 = items.slice(0, 10);
    let hits = 0;

    const tagFilterActive = Boolean((q.tag && q.tag.length > 0) || (q.notTag && q.notTag.length > 0) || (q.explanation && q.explanation !== 'any'));
    for (const row of items) {
      const k = String(row.key ?? '');
      if (forbidden.has(k)) qViolations++;
      // R12/R14: unknown-tag rows must never mix into confirmed matches; R4c `--words` keeps trailing unread items marked `words: "not known"`.
      if (row.status === 'not known' || row.tagStatus === 'not known' || (tagFilterActive && row.words === 'not known')) {
        qUnknownMixed++;
      }
    }
    for (const row of top10) {
      if (expected.has(String(row.key ?? ''))) hits++;
    }

    const qPrec = expected.size === 0 ? 1 : hits / Math.min(10, Math.max(top10.length, 1));
    precisionSum += qPrec;
    hardFilterViolations += qViolations;
    unknownMixedCount += qUnknownMixed;
    perQuery.push({
      id: q.id,
      returned: items.length,
      unknown: unknownTag.length,
      precision_at_10: Math.round(qPrec * 10000) / 10000,
      hard_filter_violations: qViolations,
      unknown_mixed_count: qUnknownMixed,
    });
  }

  let withV4Text = 0;
  for (const [k, f] of scopeKeys.entries()) {
    if (cache.getV4ItemTextCardSha(k, f) !== null) withV4Text++;
  }
  const totalInScope = scopeKeys.size;
  const ratio = totalInScope === 0 ? 0 : Math.round((withV4Text / totalInScope) * 10000) / 10000;
  const precisionAt10 = Math.round((precisionSum / queries.length) * 10000) / 10000;
  const passed = hardFilterViolations === 0 && unknownMixedCount === 0 && leakCount === 0;

  return {
    data: {
      mode: 'filter',
      queries: queries.length,
      text_coverage: { with_v4_text: withV4Text, total_in_scope: totalInScope, ratio },
      precision_at_10: precisionAt10,
      hard_filter_violations: hardFilterViolations,
      unknown_mixed_count: unknownMixedCount,
      leak_count: leakCount,
      perQuery,
    },
    cache: {
      tier: 'tier0_immutable',
      hit: true,
      source: 'local_cache',
      lmsCalls: 0,
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
    },
    passed,
  };
}
