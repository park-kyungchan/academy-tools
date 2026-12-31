import {sourceDomParser} from './academyHttpClient';

const MAX_SCRIPT_FUNCTION_CHARS = 65_536;

/**
 * The inline `<script>` functions on `DayRecordServlet` `Main` that `dayRecordReadProtocol.ts`
 * already inspects (`on*`, `set*`, `open*`).
 */
export const DAY_RECORD_VIEW_FUNCTIONS = [
  'onAttn',
  'onFoPrg',
  'onFoHw',
  'onFoMm',
  'onFoStuMemo',
  'onOpenDaysMain',
  'onDailyReport',
  'setDailyTest',
  'openHomeWorkRate',
] as const;

export type DayRecordViewFunctionName = (typeof DAY_RECORD_VIEW_FUNCTIONS)[number];
const DAY_RECORD_VIEW_FUNCTION_SET: ReadonlySet<string> = new Set(DAY_RECORD_VIEW_FUNCTIONS);

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'typeof',
  'void',
  'delete',
  'in',
  'instanceof',
  'new',
  'of',
  'else',
  'do',
]);

function canStartRegex(prevNonWsChar: string, prevWord: string): boolean {
  if (!prevNonWsChar) return true;
  if ('(,=:[!&|?{};+-*%~^<>'.includes(prevNonWsChar)) return true;
  if (prevWord && REGEX_PRECEDING_KEYWORDS.has(prevWord)) return true;
  return false;
}

function skipJsString(source: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < source.length) {
    const c = source[i]!;
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === quote) return i + 1;
    i++;
  }
  return source.length;
}

function skipJsRegex(source: string, start: number): number {
  let i = start + 1;
  let inClass = false;
  while (i < source.length) {
    const c = source[i]!;
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '\n' || c === '\r') return i;
    if (inClass) {
      if (c === ']') inClass = false;
      i++;
      continue;
    }
    if (c === '[') {
      inClass = true;
      i++;
      continue;
    }
    if (c === '/') {
      i++;
      while (i < source.length && /[a-z]/i.test(source[i]!)) i++;
      return i;
    }
    i++;
  }
  return source.length;
}

function scanBalancedFunctionBody(source: string, fnStart: number, openBrace: number): string | null {
  let depth = 0;
  let prevNonWsChar = '';
  let prevWord = '';
  for (let i = openBrace; i < source.length; i++) {
    if (i - fnStart > MAX_SCRIPT_FUNCTION_CHARS) return null;
    const c = source[i]!;
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      const nl = source.indexOf('\n', i + 2);
      if (nl < 0) return null;
      i = nl;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) return null;
      i = end + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      i = skipJsString(source, i, c) - 1;
      prevNonWsChar = c;
      prevWord = '';
      continue;
    }
    if (c === '/' && canStartRegex(prevNonWsChar, prevWord)) {
      i = skipJsRegex(source, i) - 1;
      prevNonWsChar = '/';
      prevWord = '';
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < source.length && /[A-Za-z0-9_$]/.test(source[j]!)) j++;
      prevWord = source.slice(i, j);
      prevNonWsChar = source[j - 1]!;
      i = j - 1;
      continue;
    }
    if (!/\s/.test(c)) {
      prevNonWsChar = c;
      prevWord = '';
    }
    if (c === '{') {
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(fnStart, i + 1);
      }
    }
  }
  return null;
}

/**
 * Extracts the full source text of each allowlisted inline `<script>` function on a `DayRecordServlet` `Main` page.
 * Does not execute JavaScript and skips external `<script src="...">` tags.
 */
export function extractDayRecordViewFunctions(
  html: string,
): {
  scriptFunctions: Partial<Record<DayRecordViewFunctionName, string>>;
  functionsFound: DayRecordViewFunctionName[];
  functionsMissing: DayRecordViewFunctionName[];
} {
  const doc = sourceDomParser.parseFromString(html, 'text/html');
  const collected = new Map<DayRecordViewFunctionName, string>();

  for (const script of doc.querySelectorAll('script')) {
    if (script.hasAttribute('src')) continue;
    const source = script.textContent ?? '';
    if (!source) continue;

    let prevNonWsChar = '';
    let prevWord = '';
    for (let i = 0; i < source.length; i++) {
      const c = source[i]!;
      const next = source[i + 1];
      if (c === '/' && next === '/') {
        const nl = source.indexOf('\n', i + 2);
        if (nl < 0) break;
        i = nl;
        continue;
      }
      if (c === '/' && next === '*') {
        const end = source.indexOf('*/', i + 2);
        if (end < 0) break;
        i = end + 1;
        continue;
      }
      if (c === "'" || c === '"' || c === '`') {
        i = skipJsString(source, i, c) - 1;
        prevNonWsChar = c;
        prevWord = '';
        continue;
      }
      if (c === '/' && canStartRegex(prevNonWsChar, prevWord)) {
        i = skipJsRegex(source, i) - 1;
        prevNonWsChar = '/';
        prevWord = '';
        continue;
      }
      if (/[A-Za-z_$]/.test(c)) {
        let j = i + 1;
        while (j < source.length && /[A-Za-z0-9_$]/.test(source[j]!)) j++;
        const word = source.slice(i, j);
        if (word === 'function') {
          const rest = source.slice(i);
          const m = /^function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\([^)]*\)\s*\{/.exec(rest);
          if (m && DAY_RECORD_VIEW_FUNCTION_SET.has(m[1]!)) {
            const fnName = m[1]! as DayRecordViewFunctionName;
            const openBrace = i + m[0].length - 1;
            const fullSource = scanBalancedFunctionBody(source, i, openBrace);
            if (fullSource && !collected.has(fnName)) {
              collected.set(fnName, fullSource);
            }
          }
        }
        prevWord = word;
        prevNonWsChar = source[j - 1]!;
        i = j - 1;
        continue;
      }
      if (!/\s/.test(c)) {
        prevNonWsChar = c;
        prevWord = '';
      }
    }
  }

  const scriptFunctions: Partial<Record<DayRecordViewFunctionName, string>> = {};
  const functionsFound: DayRecordViewFunctionName[] = [];
  const functionsMissing: DayRecordViewFunctionName[] = [];
  for (const name of DAY_RECORD_VIEW_FUNCTIONS) {
    const src = collected.get(name);
    if (src !== undefined) {
      scriptFunctions[name] = src;
      functionsFound.push(name);
    } else {
      functionsMissing.push(name);
    }
  }
  return { scriptFunctions, functionsFound, functionsMissing };
}
