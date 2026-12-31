import type { CliResult, OutputFormat } from './types.ts';

function cellString(value: unknown, max = 120): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.replace(/[\r\n|]+/g, ' ').slice(0, max);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value).replace(/[\r\n|]+/g, ' ').slice(0, max);
}

/**
 * The teacher approves, settles or resolves a DailyRecord by what this prints, so no value is cut and none is altered:
 * one line per field, the value as JSON, where line breaks and other invisible controls show as escapes.
 */
function renderWholeFields(data: Record<string, unknown>): string {
  const whole = (value: unknown) =>
    JSON.stringify(value ?? null).replace(/[\x7f-\x9f\u{2028}\u{2029}]/gu, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return Object.entries(data).map(([field, value]) => `- ${field}: ${whole(value)}\n`).join('');
}

function renderMarkdownTable(rows: readonly Record<string, unknown>[], max?: number): string {
  if (rows.length === 0) return '(no rows)\n';
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].slice(0, 10);
  if (cols.length === 0) return '(empty)\n';
  const header = `| ${cols.join(' | ')} |`;
  const sep = `| ${cols.map(() => '---').join(' | ')} |`;
  const body = rows.map(
    (r) =>
      `| ${cols
        .map((c) =>
          (c === 'taken_date' || c === 'takenDate') && (r[c] === null || r[c] === undefined || r[c] === '')
            ? 'day not known'
            : cellString(r[c], max),
        )
        .join(' | ')} |`,
  );
  return [header, sep, ...body].join('\n') + '\n';
}

function findPrimaryRows(data: Record<string, unknown>): Record<string, unknown>[] | null {
  const detail = data.attemptDetail;
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const detailItems = (detail as Record<string, unknown>).items;
    if (
      Array.isArray(detailItems) &&
      detailItems.every((x) => x !== null && typeof x === 'object' && !Array.isArray(x))
    ) {
      return detailItems as Record<string, unknown>[];
    }
  }
  const candidates = [
    'items',
    'questions',
    'categories',
    'types',
    'labels',
    'students',
    'results',
    'rows',
    'records',
    'entries',
    'sections',
    'examList',
    'answers',
    'watermarks',
    'studentPrestudy',
    'pools',
  ];
  for (const key of candidates) {
    const val = data[key];
    if (Array.isArray(val) && val.every((x) => x !== null && typeof x === 'object' && !Array.isArray(x))) {
      return val as Record<string, unknown>[];
    }
  }
  return null;
}

/** What a search left out and what the cache lacks is half of its answer, and its commands are run: a table never drops or cuts it. */
function itemFindNotes(data: Record<string, unknown>): string[] {
  type Rows = Record<string, unknown>[];
  const missing = data.missing as Record<string, unknown>;
  const leftOut = (data.leftOut ?? {}) as Record<string, { total: number; items: Rows }>;
  const table = (rows: Rows) => renderMarkdownTable(rows, Infinity);
  const fields = (o: unknown) => table(Object.entries(o as Record<string, unknown>).map(([field, value]) => ({ field, value })));
  const { types, command, ...others } = missing;
  return [
    '\ncounts:\n', table(data.counts as Rows),
    ...(data.pupil ? ['\npupil:\n', fields(data.pupil)] : []),
    ...Object.entries(leftOut).flatMap(([why, cut]) => [`\nleft out, ${why} (${cut.total}):\n`, table(cut.items)]),
    ...((types as Rows).length ? ['\nmissing types:\n', table(types as Rows)] : []),
    '\nmissing:\n', fields(others),
    ...(data.fill ? ['\nfill:\n', fields(data.fill)] : []),
    ...(command ? [`\nfetch just that: ${String(command)}\n`] : []),
  ];
}

export function formatCliOutput(result: CliResult, format: OutputFormat): string {
  if (format === 'json' || !result.ok) {
    return JSON.stringify(result, null, 2) + '\n';
  }
  const lines: string[] = [];
  const cacheTag = result.cache
    ? ` [tier=${result.cache.tier} source=${result.cache.source} lmsCalls=${result.cache.lmsCalls} ${result.cache.latencyMs}ms]`
    : '';
  lines.push(`# edu-ops ${result.command}${cacheTag}\n`);
  const rows = findPrimaryRows(result.data);
  if (rows) {
    lines.push(renderMarkdownTable(rows));
    // Keys a command could not answer are part of the answer: a table never drops them.
    // One row per key, so no key or reason is cut.
    for (const key of ['missingKeys', 'failures'] as const) {
      const value = (result.data as Record<string, unknown>)[key];
      if (!Array.isArray(value) || value.length === 0) continue;
      const keyRows = value.map((v) =>
        v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { key: v },
      );
      lines.push(`\n${key}:\n`, renderMarkdownTable(keyRows));
    }
    // A note on rows the read left incomplete (assessments itemDetail, spec R3c) is part of the answer too.
    const itemDetail = (result.data as Record<string, unknown>).itemDetail;
    if (itemDetail !== null && typeof itemDetail === 'object' && !Array.isArray(itemDetail)) {
      const detailRows = Object.entries(itemDetail as Record<string, unknown>).map(([field, value]) => ({ field, value: cellString(value) }));
      lines.push('\nitemDetail:\n', renderMarkdownTable(detailRows));
    }
    if (result.command === 'item-bank find') lines.push(...itemFindNotes(result.data));
    // The sets that a filter or a limit cut, and what is not known of them (R23): whole, with `null` as null.
    const { setItems } = result.data as Record<string, unknown>;
    if (result.command === 'item-bank list' && setItems) {
      lines.push('\nsetItems:\n', renderWholeFields(setItems as Record<string, unknown>));
    }
    if (result.command === 'dailyrecord get') {
      const memo = (result.data as Record<string, unknown>).studentMemo;
      if (memo !== null && typeof memo === 'object' && !Array.isArray(memo) && typeof (memo as Record<string, unknown>).state === 'string') {
        const { state, courses, datesRefused } = memo as { state: string; courses?: { state?: string }[]; datesRefused?: string[] };
        const drift = (courses ?? []).filter((c) => c.state === 'drift').length;
        const gaps = [
          ...(drift ? [`${drift} of ${courses!.length} courses drift, their text was not read`] : []),
          ...(datesRefused?.length ? ['refused ' + datesRefused.join(',')] : []),
        ];
        lines.push('\nstudentMemo: ' + [state, ...gaps].join('; ') + ' (teacher-only; see JSON output).\n');
      }
    }
    // How far `paper pools` read the list, what an empty or cut answer means, and the text commands of `paper pool` (R4b): never cut.
    const { searched, itemText, hint } = result.data as Record<string, unknown>;
    if (result.command === 'paper pools' && searched !== null && typeof searched === 'object') {
      lines.push('\nsearched:\n', renderMarkdownTable([searched as Record<string, unknown>]));
    }
    if (result.command === 'paper pool' && Array.isArray(itemText)) {
      lines.push(...itemText.map((call) => `\n${String((call as Record<string, unknown>).command)}`));
    }
    if ((result.command === 'paper pools' || result.command === 'paper pool') && typeof hint === 'string') lines.push(`\n${hint}\n`);
  } else if (result.command.startsWith('dailyrecord ') && result.command !== 'dailyrecord get') {
    lines.push(renderWholeFields(result.data));
  } else {
    const kvRows = Object.entries(result.data).map(([key, value]) => ({
      field: key,
      value: cellString(value),
    }));
    lines.push(renderMarkdownTable(kvRows));
  }
  return lines.join('\n');
}
