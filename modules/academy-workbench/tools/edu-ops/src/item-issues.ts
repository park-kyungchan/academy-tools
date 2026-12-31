import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Known defects of items, from the private selection journals (skill academy-item-selection:
 * `<days>/<YYYYMMDD>/selection-*.jsonl`, `issue` lines). Only the key, the code and the impact are taken: the
 * free text of a line stays in the journal. The journals belong to root, so the root front reads them and hands
 * the codes to the uid 10000 worker in ITEM_ISSUES_ENV.
 */
export const DEFAULT_JOURNAL_DAYS = '/root/workspace/work/edu-lessons/days' as const;
export const ITEM_ISSUES_ENV = 'EDU_OPS_ITEM_ISSUES' as const;
/** One environment string holds at most 128 KiB on Linux. */
const MAX_ENV_BYTES = 100_000;
const JOURNAL_FILE = /^selection-.+\.jsonl$/;
const DAY_DIR = /^\d{8}$/;

export interface ItemIssue { key: string; code: string; impact: string }
/** `complete` false: at least one journal or line could not be read, so an item without an issue is "not known", never "none". */
export interface ItemIssues { complete: boolean; issues: ItemIssue[] }

export const NO_JOURNALS: ItemIssues = { complete: false, issues: [] };

function issueOf(line: unknown): ItemIssue | null {
  if (line === null || typeof line !== 'object') return null;
  const o = line as Record<string, unknown>;
  const key = String(o.lecture_key ?? '');
  if (!/^[1-9][0-9]{0,11}$/.test(key) || typeof o.code !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(o.code)) return null;
  if (typeof o.impact !== 'string' || !/^(exclude|caveat|with_passage|none)$/.test(o.impact)) return null;
  return { key, code: o.code, impact: o.impact };
}

export function readItemIssues(daysDir: string): ItemIssues {
  let days: string[];
  try {
    days = readdirSync(daysDir).filter((d) => DAY_DIR.test(d)).sort();
  } catch {
    return NO_JOURNALS;
  }
  const out: ItemIssues = { complete: true, issues: [] };
  const seen = new Set<string>();
  for (const day of days) {
    let files: string[];
    try {
      files = readdirSync(join(daysDir, day)).filter((f) => JOURNAL_FILE.test(f)).sort();
    } catch {
      out.complete = false;
      continue;
    }
    for (const file of files) {
      let lines: string[];
      try {
        lines = readFileSync(join(daysDir, day, file), 'utf8').split('\n').filter((l) => l.trim());
      } catch {
        out.complete = false;
        continue;
      }
      for (const raw of lines) {
        let line: unknown;
        try { line = JSON.parse(raw); } catch { out.complete = false; continue; }
        if ((line as { kind?: unknown } | null)?.kind !== 'issue') continue;
        const issue = issueOf(line);
        if (!issue) { out.complete = false; continue; }
        const id = `${issue.key}|${issue.code}|${issue.impact}`;
        if (!seen.has(id)) { seen.add(id); out.issues.push(issue); }
      }
    }
  }
  return out;
}

/**
 * Too many issues for one environment string: a part is sent as incomplete, so that the others are "not known", never
 * "none". The exclusions go first: one that is dropped brings a bad item back.
 */
export function encodeItemIssues(issues: ItemIssues): string {
  const whole = JSON.stringify(issues);
  if (Buffer.byteLength(whole) <= MAX_ENV_BYTES) return whole;
  const kept: ItemIssue[] = [];
  let size = Buffer.byteLength(JSON.stringify(NO_JOURNALS));
  for (const issue of [...issues.issues].sort((a, b) => Number(b.impact === 'exclude') - Number(a.impact === 'exclude'))) {
    size += Buffer.byteLength(JSON.stringify(issue)) + 1;
    if (size > MAX_ENV_BYTES) break;
    kept.push(issue);
  }
  return JSON.stringify({ complete: false, issues: kept });
}

export function decodeItemIssues(text: string): ItemIssues {
  try {
    const o = JSON.parse(text) as { complete?: unknown; issues?: unknown };
    if (typeof o.complete !== 'boolean' || !Array.isArray(o.issues)) return NO_JOURNALS;
    const issues = o.issues.flatMap((i) => issueOf({ ...(i as object), lecture_key: (i as { key?: unknown } | null)?.key }) ?? []);
    return { complete: o.complete && issues.length === o.issues.length, issues };
  } catch {
    return NO_JOURNALS;
  }
}
