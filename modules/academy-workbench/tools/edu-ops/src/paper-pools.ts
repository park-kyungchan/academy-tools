import type { AcademyHttpClient } from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import type { TestPoolListRow } from '../../../../../apps/academy/dc-gang-a/src/lms/testPoolListProtocol.ts';
import { MAX_ITEM_TEXT_FILL } from './item-text.ts';
import { withReadOnlyLmsClient, type ReaderRuntime } from './readers.ts';
import { refuse, resolveDateInput, seoulDateString, type CacheMeta } from './types.ts';

/**
 * `edu-ops paper pools` and `edu-ops paper pool` (specs/edu-ops/cli-and-cache.md R4b): the test pools, where
 * papers such as the monthly exams stand. Always live and never stored: a pool can still change, and its titles are private.
 */
export const DEFAULT_POOL_PAGES = 20;
export const MAX_POOL_PAGES = 60;

const DRIFT = new Set(['pool_list_page_drift', 'pool_items_invalid', 'pool_search_word_not_echoed']);

async function named<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'pool_absent_or_refused') {
      refuse('no_data', code, ['getPool'], 'The server gave no items for this pool number; take the number from edu-ops paper pools.');
    }
    if (DRIFT.has(code)) refuse('parser_drift', code, ['TestPoolServlet'], 'Report the upstream format drift; do not retry unchanged.');
    throw error;
  }
}

function refuseCacheOnly(rt: ReaderRuntime): void {
  if (rt.cacheOnly) refuse('invalid_input', 'pool_never_cached', ['--cache-only'], 'Pools are read live and never stored; drop --cache-only.');
}

const fold = (value: string): string => value.normalize('NFC').toLowerCase();

export interface TestPoolWalk {
  seen: Map<string, TestPoolListRow>;
  pagesRead: number;
  totalPages: number;
  stoppedBy: 'end_of_list' | 'since_reached' | 'page_bound';
  /**
   * The rows came newest first and went back beyond `since`: only then is every pool made since that day among them. The end of the list alone
   * does not say it, because the number of pages is read from the page's links and is 1 when the links are missing.
   */
  passedSince: boolean;
}

/** Reads the list page by page, newest first, back to `since` (null: to its end), at most `maxPages`. */
export function walkTestPools(
  client: AcademyHttpClient,
  { since, maxPages, serverWord }: { since: string | null; maxPages: number; serverWord: string },
): Promise<TestPoolWalk> {
  return named(async () => {
    const seen = new Map<string, TestPoolListRow>();
    let newestFirst = true;
    let last: TestPoolListRow | null = null;
    for (let page = 1; ; page++) {
      const answer = await client.readTestPoolListPage({ page, searchWord: serverWord });
      if (answer.rows.length === 0) {
        // An empty page is an answer only as the first page of a search; any other says that the list was not read.
        if (page > 1 || serverWord === '') refuse('parser_drift', 'pool_list_unexpectedly_empty', ['TestPoolServlet'], 'The server answered an empty page where pools must stand; run the command again.');
        return { seen, pagesRead: page, totalPages: 0, stoppedBy: 'end_of_list', passedSince: false };
      }
      for (const row of answer.rows) {
        if (last && row.madeOn > last.madeOn && !seen.has(row.poolNo)) newestFirst = false;
        last = row;
        seen.set(row.poolNo, row);
      }
      const passedSince = since !== null && newestFirst && last!.madeOn < since;
      const done = { seen, pagesRead: page, totalPages: answer.totalPages, passedSince };
      if (page >= answer.totalPages) return { ...done, stoppedBy: 'end_of_list' };
      if (passedSince) return { ...done, stoppedBy: 'since_reached' };
      if (page >= maxPages) return { ...done, stoppedBy: 'page_bound' };
    }
  });
}

export interface PaperPoolsInput {
  query?: string;
  since?: string;
  maxPages?: number;
}

export async function readPaperPools(
  rt: ReaderRuntime,
  input: PaperPoolsInput,
): Promise<{ data: Record<string, unknown>; cache: CacheMeta }> {
  refuseCacheOnly(rt);
  const started = performance.now();
  const nowMs = rt.cache.nowMs();
  const since = input.since === undefined ? null : resolveDateInput(input.since, nowMs, 'today');
  if (since !== null && since > seoulDateString(nowMs)) refuse('invalid_input', 'since_in_future', ['--since'], 'Give a --since that is not after today.');
  const maxPages = input.maxPages ?? DEFAULT_POOL_PAGES;
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_POOL_PAGES) {
    refuse('invalid_input', 'max_pages_invalid', ['--max-pages'], `Use --max-pages 1..${MAX_POOL_PAGES}.`);
  }
  const words = fold(input.query ?? '').split(/\s+/).filter(Boolean);
  if (input.query !== undefined && words.length === 0) refuse('invalid_input', 'pool_query_empty', ['--query'], 'Give --query a word of the title or sub-title.');
  // The server matches a digit run in the title or the sub-title, as the filter below does, so sending one drops no match.
  // Letters stay here: whether the server ignores their case is not known.
  const serverWord = words.flatMap((word) => word.match(/[0-9]{1,40}/g) ?? []).sort((a, b) => b.length - a.length)[0] ?? '';

  const { value, lmsCalls } = await withReadOnlyLmsClient(rt, (client) => walkTestPools(client, { since, maxPages, serverWord }));

  const read = [...value.seen.values()];
  const pools = read.filter((row) => {
    const names = fold(`${row.title}\n${row.subTitle ?? ''}`);
    return (since === null || row.madeOn >= since) && words.every((word) => names.includes(word));
  });
  const days = read.map((row) => row.madeOn).sort();
  const oldest = days[0] ?? null;
  const complete = value.stoppedBy !== 'page_bound';
  const state = pools.length > 0 ? (complete ? 'found' : 'found_list_cut') : complete ? 'none_in_range' : 'unknown_list_cut';
  const cut =
    `The list was cut after ${value.pagesRead} of ${value.totalPages} pages: pools made on or before ${oldest} may be missing` +
    (pools.length === 0 ? ', so this is no evidence that there is none' : '') +
    `. Put the year into --query (digits are searched by the server and shorten the list), give a later --since, or raise --max-pages (at most ${MAX_POOL_PAGES}).`;
  const none =
    `No pool ${since === null ? '' : `made since ${since} `}has every word of the query in its title or sub-title. A pool under other words is not excluded: try fewer words.`;
  return {
    data: {
      query: input.query ?? null,
      since,
      state,
      matchCount: pools.length,
      pools,
      searched: {
        complete,
        stoppedBy: value.stoppedBy,
        serverWord: serverWord || null,
        pagesRead: value.pagesRead,
        totalPages: value.totalPages,
        poolsRead: read.length,
        newestMadeOn: days.at(-1) ?? null,
        oldestMadeOn: oldest,
      },
      hint: !complete ? cut : pools.length === 0 ? none : null,
      observedAt: new Date(rt.cache.nowMs()).toISOString(),
      academyWrites: 0,
    },
    cache: { tier: 'none', hit: false, source: 'lms_live', lmsCalls, latencyMs: Math.round((performance.now() - started) * 100) / 100 },
  };
}

export async function readPaperPool(
  rt: ReaderRuntime,
  input: { poolNo: string | undefined },
): Promise<{ data: Record<string, unknown>; cache: CacheMeta }> {
  refuseCacheOnly(rt);
  const started = performance.now();
  const poolNo = input.poolNo?.trim() ?? '';
  if (!/^[1-9][0-9]{0,8}$/.test(poolNo)) refuse('invalid_input', 'pool_no_invalid', ['--pool-no'], 'Pass --pool-no <n> (digits) from edu-ops paper pools.');
  const { value: items, lmsCalls } = await withReadOnlyLmsClient(rt, (client) => named(() => client.readTestPoolItems(poolNo)));
  // The card of an item differs by its type, and item-bank text takes one type a call.
  const itemText = (['obj', 'sbj', 'des'] as const).flatMap((type) => {
    const keys = [...new Set(items.filter((item) => item.type === type).map((item) => item.lectureKey))];
    const calls: { type: string; keyCount: number; command: string }[] = [];
    for (let i = 0; i < keys.length; i += MAX_ITEM_TEXT_FILL) {
      const part = keys.slice(i, i + MAX_ITEM_TEXT_FILL);
      calls.push({ type, keyCount: part.length, command: `edu-ops item-bank text ${part.join(' ')} --type ${type}` });
    }
    return calls;
  });
  return {
    data: {
      poolNo,
      itemCount: items.length,
      items,
      answerKey: 'not_returned',
      itemText,
      hint: 'The author can still change a pool: read it again just before it is used.',
      observedAt: new Date(rt.cache.nowMs()).toISOString(),
      academyWrites: 0,
    },
    cache: { tier: 'none', hit: false, source: 'lms_live', lmsCalls, latencyMs: Math.round((performance.now() - started) * 100) / 100 },
  };
}
