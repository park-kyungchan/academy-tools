import { UNKNOWN_TAKEN_DATE, type AcademyReadCache, type PupilItemAttempt } from './cache.ts';
import { ITEM_CARD_TYPES, normalizeScope, readItemBankList, scopeKeyOf, type ItemBankRuntimeDeps, type ItemCardType } from './item-bank.ts';
import { resolveCanonicalCardState } from './item-card.ts';
import type { ItemIssues } from './item-issues.ts';
import { parseTagPairList } from './item-tags.ts';
import { itemTextCacheKey, readItemText, sanitizeCachedRecord, type ItemTextDeps } from './item-text.ts';
import { assessmentDaysRead, daysNotRead, sittingsWithoutItemsInLms } from './readers.ts';
import { EduOpsError, KEY_DIGITS, refuse, type CacheMeta } from './types.ts';

/**
 * `edu-ops item-bank find`: which items fit, in one call, from the cache alone, and what the cache lacks for the
 * question. Keys and joins decide; nothing is ranked by nearness of meaning. Filling is a word of its own
 * (`--fill`) with a limit: the bank is never fetched as a whole (the teacher's rule of 2026-12-24).
 */

export const FIND_COUNT_DEFAULT = 12;
export const FIND_COUNT_MAX = 50;
/** The LMS answers pages of 50, so a smaller limit could fetch nothing. A page is asked for only while so many items of the limit are left: how many it brings is
 * known afterwards, since the bank grows and the count of a kept type list is old. */
export const FILL_PAGE = 50;
export const FILL_LIMIT_DEFAULT = 50;
export const FILL_LIMIT_MAX = 100;
/** Types of a few items each would otherwise mean up to a hundred requests under the account lock. */
export const FILL_PAGES_MAX = 10;
const LEFT_OUT_SHOWN = 10;
const NOT_KNOWN = 'not known' as const;
/** Not met on the days of `pupil.daysRead`; the other days, or a sitting without items, may hold it. */
const NOT_KNOWN_IN_DAYS = 'not known in the days read' as const;

export type ExplanationFilter = 'blank' | 'nonblank' | 'steps' | 'any';
export type WordsInScope = 'stem' | 'all';
const EXPLANATION_FILTERS: readonly ExplanationFilter[] = ['blank', 'nonblank', 'steps', 'any'];
const WORDS_IN_SCOPES: readonly WordsInScope[] = ['stem', 'all'];
const CONFIRMED_TAG_STATUSES = new Set(['rule', 'agent_read', 'teacher_confirmed']);
const DECIDED_TAG_STATUSES = new Set(['rule', 'agent_read', 'teacher_confirmed', 'rejected']);

/** The flags of the command, shared with the root front so that both read an argv the same way. */
export const ITEM_FIND_FLAGS = {
  booleans: new Set(['fill', 'keep-met']),
  values: new Set(['unit', 'cl1', 'cl2', 'cl3', 'cl4', 'type', 'like', 'difficulty', 'form', 'words', 'words-in', 'tag', 'not-tag', 'explanation', 'for', 'count', 'fill-limit', 'journals']),
  repeatable: new Set(['tag', 'not-tag']),
} as const;

interface Scope { cl1: number; cl2: number; cl3: number; cl4: number }

export interface ItemFindInput {
  unit: string | null;
  scope: Scope | null;
  types: string[];
  like: string[];
  difficulty: string[];
  form: ItemCardType | null;
  words: string[];
  wordsIn: WordsInScope;
  tags: Array<{ tag: string; value: string }>;
  notTags: Array<{ tag: string; value: string }>;
  explanation: ExplanationFilter;
  pupil: string | null;
  keepMet: boolean;
  count: number;
  fill: boolean;
  fillLimit: number;
  /** The journals the caller named, so that the printed command searches with the same ones. */
  journals: string | null;
}

function keyList(raw: string | undefined, flag: string): string[] {
  if (raw === undefined) return [];
  const keys = [...new Set(raw.split(',').map((k) => k.trim()).filter(Boolean))];
  if (keys.length === 0 || keys.length > 50 || !keys.every((k) => KEY_DIGITS.test(k))) {
    refuse('invalid_input', `${flag}_invalid`, [`--${flag}`], `Pass 1 to 50 numeric keys to --${flag}, separated by commas.`);
  }
  return keys;
}

function boundedInt(raw: string | undefined, flag: string, fallback: number, min: number, max: number): number {
  if (raw === undefined) return fallback;
  const n = /^\d{1,6}$/.test(raw) ? Number(raw) : NaN;
  if (!(n >= min && n <= max)) refuse('invalid_input', `${flag.replaceAll('-', '_')}_invalid`, [`--${flag}`], `--${flag} is a number from ${min} to ${max}.`);
  return n;
}

export function parseItemFindInput(
  flag: (name: string) => string | undefined,
  bool: (name: string) => boolean,
  multiFlag?: (name: string) => string[],
): ItemFindInput {
  const unit = flag('unit') ?? null;
  if (unit !== null && !KEY_DIGITS.test(unit)) refuse('invalid_input', 'unit_invalid', ['--unit'], 'Pass the key of a unit (cl3) or of its part (cl4), as item-bank categories gives it.');
  const levels = ['cl1', 'cl2', 'cl3', 'cl4'].map((name) => boundedInt(flag(name), name, 0, 0, 999_999));
  let scope: Scope | null = null;
  if (levels.some((l) => l > 0)) {
    if (unit !== null) refuse('invalid_input', 'unit_given_twice', ['--unit', '--cl1'], 'Pass --unit or --cl1 to --cl4, not both.');
    scope = normalizeScope({ cl1: levels[0], cl2: levels[1], cl3: levels[2], cl4: levels[3] });
    if (scope.cl3 === 0) refuse('invalid_input', 'cl3_required', ['--cl3'], 'A search names one unit: pass --cl1, --cl2 and --cl3.');
  }
  const types = keyList(flag('type'), 'type');
  const like = keyList(flag('like'), 'like');
  if (unit === null && scope === null && types.length === 0 && like.length === 0) {
    refuse('invalid_input', 'find_scope_required', ['--unit', '--type', '--like'], 'Name a unit (--unit), a type (--type) or an item of the type (--like).');
  }
  const difficulty = (flag('difficulty') ?? '').split(',').map((d) => d.trim()).filter(Boolean);
  if (!difficulty.every((d) => /^[1-9]$/.test(d)) || (flag('difficulty') !== undefined && difficulty.length === 0)) {
    refuse('invalid_input', 'difficulty_invalid', ['--difficulty'], 'Pass levels such as 3 or 1,2.');
  }
  const form = flag('form') ?? null;
  if (form !== null && !(ITEM_CARD_TYPES as readonly string[]).includes(form)) refuse('invalid_input', 'form_invalid', ['--form'], 'Use --form obj (choices), sbj (short answer) or des (written).');
  const wordsInRaw = flag('words-in') ?? 'stem';
  if (!(WORDS_IN_SCOPES as readonly string[]).includes(wordsInRaw)) {
    refuse('invalid_input', 'invalid_input', ['--words-in'], 'Use --words-in stem or --words-in all.');
  }
  const explanationRaw = flag('explanation') ?? 'any';
  if (!(EXPLANATION_FILTERS as readonly string[]).includes(explanationRaw)) {
    refuse('invalid_input', 'invalid_input', ['--explanation'], 'Use --explanation blank, nonblank, steps, or any.');
  }
  const rawTags = multiFlag ? multiFlag('tag') : (flag('tag') !== undefined ? [flag('tag')!] : []);
  const rawNotTags = multiFlag ? multiFlag('not-tag') : (flag('not-tag') !== undefined ? [flag('not-tag')!] : []);
  const tags = parseTagPairList(rawTags, 'tag');
  const notTags = parseTagPairList(rawNotTags, 'not-tag');
  const pupil = flag('for') ?? null;
  // A name on the command line would stand in process lists and shell history.
  if (pupil !== null && !KEY_DIGITS.test(pupil)) refuse('invalid_input', 'pupil_key_required', ['--for'], 'Pass the numeric student key, not a name.');
  const fill = bool('fill');
  if (fill && types.length === 0 && like.length === 0) {
    refuse('invalid_input', 'fill_type_required', ['--fill'], 'A whole unit is never fetched: name the types with --type or --like (a call without --fill lists the missing ones).');
  }
  return {
    unit, scope, types, like, difficulty, form: form as ItemCardType | null,
    words: (flag('words') ?? '').normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean),
    wordsIn: wordsInRaw as WordsInScope,
    tags,
    notTags,
    explanation: explanationRaw as ExplanationFilter,
    pupil, keepMet: bool('keep-met'),
    count: boundedInt(flag('count'), 'count', FIND_COUNT_DEFAULT, 1, FIND_COUNT_MAX),
    fill, fillLimit: boundedInt(flag('fill-limit'), 'fill-limit', FILL_LIMIT_DEFAULT, FILL_PAGE, FILL_LIMIT_MAX),
    journals: flag('journals') ?? null,
  };
}

/** One type in one place of the curriculum: the unit in which the LMS lists items. */
interface Target {
  /** null: no cached list names a unit of this type, so it cannot be fetched yet. */
  scope: Scope | null;
  type: string;
  name: string | null;
  total: number | null;
  cached: number;
  missingPages: number[];
}

interface Candidate {
  key: string;
  type: string;
  typeName: string | null;
  difficulty: string | null;
  /** The form the item is printed in, then the other forms it has. */
  forms: ItemCardType[];
  passage: boolean;
  source: 'bank' | 'paper';
}

interface CachedPage { totalPages: number; totalRecords: number; labelExact: string; allItems: Record<string, unknown>[] }
interface TypeList { scope: Scope; types: { nativeId: number; labelExact: string; sourceQuestionCountRaw?: unknown }[] }

const LIST_KEY = /^item_bank:list:(\d+)_(\d+)_(\d+)_(\d+)_pat(\d+)_p(\d+)$/;
const inUnit = (s: Scope, u: Scope | null) =>
  u === null || (s.cl1 === u.cl1 && s.cl2 === u.cl2 && s.cl3 === u.cl3 && (u.cl4 === 0 || s.cl4 === u.cl4));
const scopeFlags = (s: Scope) => `--cl1 ${s.cl1} --cl2 ${s.cl2} --cl3 ${s.cl3}` + (s.cl4 ? ` --cl4 ${s.cl4}` : '');

function formsOf(sf: Record<string, unknown>): ItemCardType[] {
  const printed = ITEM_CARD_TYPES.filter((t) => sf[`${t}_option`] === 'D');
  return [...printed, ...ITEM_CARD_TYPES.filter((t) => sf[`${t}_option`] === 'Y')];
}

function resolveUnit(cache: AcademyReadCache, input: ItemFindInput, lists: TypeList[], listScopes: Scope[]) {
  const nodes = cache
    .listEnvelopesByPrefix<{ categories?: { title: string; scope: Scope }[] }>('item_bank:categories:')
    .flatMap((e) => e.payload.categories ?? []);
  let scope = input.scope;
  if (input.unit !== null) {
    const key = Number(input.unit);
    const node = nodes.find((n) => [n.scope.cl4, n.scope.cl3, n.scope.cl2, n.scope.cl1].find((l) => l > 0) === key);
    if (node && node.scope.cl3 === 0) refuse('invalid_input', 'unit_too_wide', ['--unit'], 'This key is a grade or a term; name one unit (cl3) or a part of it (cl4).');
    const seen = [...lists.map((l) => l.scope), ...listScopes].find((s) => s.cl3 === key || s.cl4 === key);
    scope = node?.scope ?? (seen ? { ...seen, cl4: seen.cl4 === key ? seen.cl4 : 0 } : null);
    if (!scope) refuse('invalid_input', 'unit_not_cached', ['--unit'], 'The cache does not know this unit key; walk down with edu-ops item-bank categories, or pass --cl1 --cl2 --cl3.');
  }
  if (!scope) return { scope: null, title: null, listsMissing: [] as { scope: Scope; title: string | null }[] };
  const u = scope;
  const title = nodes.find((n) => scopeKeyOf(n.scope) === scopeKeyOf(u))?.title ?? null;
  // The type list of a unit is known when it was read for the unit itself or for each of its parts.
  const has = (s: Scope) => lists.some((l) => scopeKeyOf(l.scope) === scopeKeyOf(s));
  const parts = u.cl4 === 0 ? nodes.filter((n) => n.scope.cl4 > 0 && inUnit(n.scope, u)) : [];
  const listsMissing = has(u) ? [] : parts.length > 0 ? parts.filter((p) => !has(p.scope)) : [{ scope: u, title }];
  return { scope: u, title, listsMissing: listsMissing.map((l) => ({ scope: l.scope, title: l.title })) };
}

/**
 * What the cache can prove of a pupil. "Not met" is proven only when every day from the first class day to today was read
 * and every sitting of these days is known with its items; anything less is a gap with a name.
 */
function pupilKnowledge(cache: AcademyReadCache, key: string) {
  const state = cache.pupilItemState(key);
  const firstClassDay = cache.firstClassDay(key);
  const daysRead = assessmentDaysRead(cache, key);
  const unread = firstClassDay === null ? null : daysNotRead(cache, firstClassDay, daysRead);
  const absent = sittingsWithoutItemsInLms(cache, key, state.withoutItems.map((s) => s.testing_no));
  const notInLms = state.withoutItems.filter((s) => absent.has(s.testing_no));
  const withoutItems = state.withoutItems.length - notInLms.length;
  return {
    ...state, firstClassDay, daysRead, unread, withoutItems, notInLms,
    complete: unread !== null && unread.length === 0 && state.withoutItems.length === 0,
    /** One run of the history fill closes these gaps; a sitting that the LMS itself gives no items for stays. */
    fillable: unread === null || unread.length > 0 || withoutItems > 0,
  };
}

/** From the first class day, always: one read then holds the whole range, whatever other ranges were kept before. */
const historyCommand = (key: string, firstClassDay: string | null) =>
  `edu-ops assessments --student-key ${key}${firstClassDay ? ` --since ${firstClassDay}` : ''} --fill`;

function collectCandidates(cache: AcademyReadCache, input: ItemFindInput) {
  const lists = cache.listEnvelopesByPrefix<TypeList>('item_bank:types:').map((e) => e.payload).filter((p) => p.scope && Array.isArray(p.types));
  const pages = new Map<string, { scope: Scope; type: string; pages: number[] }>();
  for (const key of cache.listEnvelopeKeys('item_bank:list:')) {
    const m = LIST_KEY.exec(key);
    if (!m) continue;
    const scope = { cl1: Number(m[1]), cl2: Number(m[2]), cl3: Number(m[3]), cl4: Number(m[4]) };
    const id = `${scopeKeyOf(scope)}|${m[5]}`;
    const entry = pages.get(id) ?? { scope, type: m[5]!, pages: [] };
    entry.pages.push(Number(m[6]));
    pages.set(id, entry);
  }
  const unit = resolveUnit(cache, input, lists, [...pages.values()].map((p) => p.scope));

  // The type of a named item: from the bank, a paper, an attempt or a lectures answer, whichever the cache holds.
  const likeTypes = cache.typesOfItems(input.like);
  const unknownLike = input.like.filter((k) => !likeTypes.has(k));
  const named = [...new Set([...input.like.flatMap((k) => likeTypes.get(k) ?? []), ...input.types])];
  const anyNamed = input.like.length > 0 || input.types.length > 0;

  // ---- targets: type x place ----
  const targets = new Map<string, Target>();
  const addTarget = (scope: Scope | null, type: string, name: string | null, total: number | null) => {
    const id = `${scope ? scopeKeyOf(scope) : '-'}|${type}`;
    if (!targets.has(id)) targets.set(id, { scope, type, name, total, cached: 0, missingPages: [] });
  };
  for (const list of lists.filter((l) => inUnit(l.scope, unit.scope))) {
    for (const t of list.types) {
      const count = Number(t.sourceQuestionCountRaw);
      if (!anyNamed || named.includes(String(t.nativeId))) addTarget(list.scope, String(t.nativeId), t.labelExact, t.sourceQuestionCountRaw != null && Number.isInteger(count) ? count : null);
    }
  }
  for (const p of pages.values()) if (inUnit(p.scope, unit.scope) && (!anyNamed || named.includes(p.type))) addTarget(p.scope, p.type, null, null);
  const notInUnit: string[] = [];
  for (const type of named) {
    if ([...targets.values()].some((t) => t.type === type)) continue;
    if (unit.scope && unit.listsMissing.length === 0) notInUnit.push(type);
    // With a part of the unit unread, only an exact place can be asked for the type.
    else addTarget(unit.scope && unit.listsMissing.some((l) => scopeKeyOf(l.scope) === scopeKeyOf(unit.scope!)) ? unit.scope : null, type, null, null);
  }
  const ordered = [...targets.values()];
  if (anyNamed) ordered.sort((a, b) => named.indexOf(a.type) - named.indexOf(b.type));

  // ---- candidates: the cached bank pages in the order of the LMS, then items of the same types seen on papers ----
  const byKey = new Map<string, Candidate>();
  for (const t of ordered) {
    const cachedPages = (t.scope ? pages.get(`${scopeKeyOf(t.scope)}|${t.type}`)?.pages ?? [] : []).sort((a, b) => a - b);
    for (const page of cachedPages) {
      const payload = cache.getEnvelope<CachedPage>(`item_bank:list:${scopeKeyOf(t.scope!)}_pat${t.type}_p${page}`)?.payload;
      if (!payload) continue;
      t.name = payload.labelExact;
      t.total = payload.totalRecords;
      t.cached += payload.allItems.length;
      for (const item of payload.allItems) {
        const key = String(item.lectureKey);
        const sf = (item.sourceFields ?? {}) as Record<string, unknown>;
        if (byKey.has(key)) continue;
        byKey.set(key, {
          key, type: t.type, typeName: payload.labelExact, difficulty: item.difficulty == null ? null : String(item.difficulty),
          forms: formsOf(sf), passage: sf.examtext_key != null && !['', '0'].includes(String(sf.examtext_key)), source: 'bank',
        });
      }
    }
    const pageCount = t.total === null ? 1 : Math.ceil(t.total / FILL_PAGE);
    t.missingPages = Array.from({ length: pageCount }, (_, i) => i + 1).filter((p) => !cachedPages.includes(p));
  }
  const unitNames = new Map<string, string>();
  for (const p of cache.paperItemsOfTypes([...new Set(ordered.map((t) => t.type))])) {
    if (p.unit_name && !unitNames.has(p.pat_no)) unitNames.set(p.pat_no, p.unit_name);
    if (byKey.has(p.lecture_key)) continue;
    byKey.set(p.lecture_key, {
      key: p.lecture_key, type: p.pat_no, typeName: p.pat_name, difficulty: p.difficulty === null ? null : String(p.difficulty),
      forms: p.item_type ? [p.item_type] : [], passage: false, source: 'paper',
    });
  }
  return { unit, unknownLike, named, anyNamed, ordered, notInUnit, byKey, unitNames };
}

/** Return all cached candidate items in a query's unit/type scope before attribute/tag filters (for eval R14). */
export function listItemFindScopeItems(cache: AcademyReadCache, input: ItemFindInput): { key: string; form: ItemCardType }[] {
  const { byKey } = collectCandidates(cache, input);
  return [...byKey.values()].map((c) => {
    const f = input.form ?? c.forms[0] ?? 'obj';
    return { key: c.key, form: (['obj', 'sbj', 'des'].includes(f) ? f : 'obj') as ItemCardType };
  });
}

function search(cache: AcademyReadCache, input: ItemFindInput, issues: ItemIssues) {
  const { unit, unknownLike, named, anyNamed, ordered, notInUnit, byKey, unitNames } = collectCandidates(cache, input);

  // ---- filters, each with the count it leaves ----
  let left = [...byKey.values()];
  const counts: { after: string; left: number }[] = [{ after: 'items of these types in the cache', left: left.length }];
  const keep = (after: string, test: (c: Candidate) => boolean) => {
    left = left.filter(test);
    counts.push({ after, left: left.length });
  };
  if (input.like.length) keep('not the named items themselves', (c) => !input.like.includes(c.key));
  if (input.difficulty.length) keep(`difficulty ${input.difficulty.join(',')}`, (c) => c.difficulty !== null && input.difficulty.includes(c.difficulty));
  if (input.form) keep(`form ${input.form}`, (c) => c.forms.includes(input.form!));
  const formOf = (c: Candidate): ItemCardType | null => input.form ?? c.forms[0] ?? null;

  const defects = new Map<string, { code: string; impact: string }[]>();
  for (const i of issues.issues) defects.set(i.key, [...(defects.get(i.key) ?? []), { code: i.code, impact: i.impact }]);
  const excluded = (c: Candidate) => (defects.get(c.key) ?? []).some((d) => d.impact === 'exclude');
  const leftOutDefect = left.filter(excluded).map((c) => ({ key: c.key, defect: defects.get(c.key)! }));
  if (leftOutDefect.length) keep('not excluded by a journal', (c) => !excluded(c));

  const attempts = new Map<string, PupilItemAttempt[]>();
  const state = input.pupil ? pupilKnowledge(cache, input.pupil) : null;
  const notMet = state?.complete ? 'no' : state?.daysRead.length ? NOT_KNOWN_IN_DAYS : NOT_KNOWN;
  for (const a of state?.attempts ?? []) attempts.set(a.lecture_key, [...(attempts.get(a.lecture_key) ?? []), a]);
  const metOf = (key: string) => (attempts.get(key) ?? []).map((a) => `${a.result} ${a.taken_date ?? UNKNOWN_TAKEN_DATE}`);
  let leftOutMet: { key: string; type: string; met: ReturnType<typeof metOf> }[] = [];
  if (state && state.attempts.length > 0 && !input.keepMet) {
    const wrong = (m: ReturnType<typeof metOf>) => (m.some((a) => a.startsWith('X')) ? 0 : 1);
    leftOutMet = left.filter((c) => attempts.has(c.key)).map((c) => ({ key: c.key, type: c.type, met: metOf(c.key) })).sort((a, b) => wrong(a.met) - wrong(b.met));
    keep(`not met by ${input.pupil} in the attempts of the cache`, (c) => !attempts.has(c.key));
  }

  // An item whose text was never read is neither a match nor a miss: it follows the matches, marked.
  const textKey = (c: Candidate) => { const form = formOf(c); return form ? itemTextCacheKey(c.key, form) : null; };
  const readTexts = (cs: Candidate[]) => {
    const found = cache.getEnvelopes(cs.flatMap((c) => textKey(c) ?? []));
    return new Map(cs.map((c) => { const k = textKey(c); return [c.key, k ? sanitizeCachedRecord(found.get(k)) : null] as const; }));
  };
  const unread = new Set<string>();
  if (input.words.length) {
    const texts = readTexts(left);
    let matches = 0;
    left = left.filter((c) => {
      const t = texts.get(c.key);
      if (!t) { unread.add(c.key); return true; }
      // --words-in stem (default): stem + choices; --words-in all: stem + choices + figure + explanation (NEVER answer!).
      const parts = input.wordsIn === 'all'
        ? [t.stem, ...t.choices, t.figure ?? '', t.explanation]
        : [t.stem, ...t.choices];
      const hay = parts.join(' ').normalize('NFKC').toLowerCase();
      const hit = input.words.every((w) => hay.includes(w));
      if (hit) matches++;
      return hit;
    });
    counts.push({ after: `words found: ${input.words.join(' ')}`, left: matches });
    if (unread.size) counts.push({ after: 'text not in the cache, so the words are not known', left: unread.size });
  }

  // ---- Tag, not-tag, and explanation filters (R11–R13) ----
  const tagFilterActive = input.tags.length > 0 || input.notTags.length > 0 || input.explanation !== 'any';
  const tagsViewByKey = new Map<string, Array<{ tag: string; value: string; status: string; stale: boolean }>>();
  let unknownTagCandidates: Array<{ c: Candidate; reasons: string[] }> = [];

  if (tagFilterActive) {
    const confirmed: Candidate[] = [];
    const unknown: Array<{ c: Candidate; reasons: string[] }> = [];

    const explanationAllowed =
      input.explanation === 'steps'
        ? new Set(['steps', 'steps_with_reasons'])
        : input.explanation === 'nonblank'
          ? new Set(['nonblank', 'steps', 'answer_only', 'steps_with_reasons'])
          : input.explanation === 'blank'
            ? new Set(['blank'])
            : null;

    for (const c of left) {
      const form = formOf(c);
      const canonical = form ? resolveCanonicalCardState(cache, c.key, form).canonicalSha256 : null;
      const allRows = form ? cache.listItemTagsForItem(c.key, form) : [];
      const view = allRows.map((r) => ({
        tag: r.tag,
        value: r.value,
        status: r.status,
        stale: canonical !== null && r.card_sha256 !== canonical,
      }));
      tagsViewByKey.set(c.key, view);

      const freshRows = canonical ? allRows.filter((r) => r.card_sha256 === canonical) : [];
      const decidedForTag = (tag: string) => freshRows.filter((r) => r.tag === tag && DECIDED_TAG_STATUSES.has(r.status));
      const confirmedForTag = (tag: string) => freshRows.filter((r) => r.tag === tag && CONFIRMED_TAG_STATUSES.has(r.status));
      // Single-valued mutually-exclusive tags: a confirmed non-rejected row of another value proves absence.
      // Multi-valued/partial tags (`principle`, `law_tags`, `number_types`) never prove absence of other values!
      const isSingleValuedTag = (tag: string) => tag === 'explanation_quality' || tag === 'has_diagram';
      const hasCompleteRuleSyntax = () =>
        freshRows.some((r) => r.tag === 'syntax_flags' && (r.status === 'rule' || (CONFIRMED_TAG_STATUSES.has(r.status) && r.value === 'no_parentheses')));

      let excludedByTag = false;
      const unknownReasons: string[] = [];

      // Query-time caveat exclusion (R13): blank_explanation excludes item when nonblank or steps requested.
      if (
        (input.explanation === 'nonblank' || input.explanation === 'steps') &&
        (defects.get(c.key) ?? []).some((d) => d.code === 'blank_explanation')
      ) {
        excludedByTag = true;
      }

      if (!excludedByTag && explanationAllowed) {
        const conf = confirmedForTag('explanation_quality');
        if (conf.some((r) => explanationAllowed.has(r.value))) {
          // matched
        } else if (conf.length > 0) {
          excludedByTag = true;
        } else {
          // Missing, stale, only unconfirmed, or only rejected (no other confirmed value) -> unknownTag (R12).
          unknownReasons.push('explanation_quality');
        }
      }

      if (!excludedByTag) {
        for (const req of input.tags) {
          const conf = confirmedForTag(req.tag);
          const dec = decidedForTag(req.tag);
          if (conf.some((r) => r.value === req.value)) {
            continue;
          }
          if (dec.some((r) => r.value === req.value && r.status === 'rejected')) {
            excludedByTag = true;
            break;
          }
          if (isSingleValuedTag(req.tag) && conf.length > 0) {
            excludedByTag = true;
            break;
          }
          if (req.tag === 'syntax_flags' && hasCompleteRuleSyntax()) {
            excludedByTag = true;
            break;
          }
          unknownReasons.push(`${req.tag}=${req.value}`);
        }
      }

      if (!excludedByTag) {
        for (const forbid of input.notTags) {
          const conf = confirmedForTag(forbid.tag);
          const dec = decidedForTag(forbid.tag);
          if (conf.some((r) => r.value === forbid.value)) {
            excludedByTag = true;
            break;
          }
          if (dec.some((r) => r.value === forbid.value && r.status === 'rejected')) {
            continue;
          }
          if (isSingleValuedTag(forbid.tag) && conf.length > 0) {
            continue;
          }
          if (forbid.tag === 'syntax_flags' && hasCompleteRuleSyntax()) {
            continue;
          }
          // Missing, stale, partial multi-valued, or only unconfirmed NEVER satisfies --not-tag (R12)!
          unknownReasons.push(`${forbid.tag}!=${forbid.value}`);
        }
      }

      if (excludedByTag) continue;
      if (unknownReasons.length > 0) {
        unknown.push({ c, reasons: unknownReasons });
      } else {
        confirmed.push(c);
      }
    }

    left = confirmed;
    unknownTagCandidates = unknown;
    counts.push({ after: 'tag/explanation filter matched', left: confirmed.length });
    if (unknown.length > 0) {
      counts.push({ after: 'tag not known', left: unknown.length });
    }
  }

  // One type after the other in turn, so that several named types all appear among the first items.
  const inTurn = (cs: Candidate[]) => {
    const queues = new Map<string, Candidate[]>(ordered.map((t) => [t.type, []]));
    for (const c of cs) queues.get(c.type)!.push(c);
    const out: Candidate[] = [];
    for (let i = 0; out.length < cs.length; i++) for (const q of queues.values()) if (q[i]) out.push(q[i]!);
    return out;
  };
  const matched = inTurn(left.filter((c) => !unread.has(c.key)));
  const shown = [...matched, ...inTurn(left.filter((c) => unread.has(c.key)))].slice(0, input.count);
  const shownText = readTexts(shown);
  const noText = shown.filter((c) => !shownText.get(c.key)).map((c) => ({ key: c.key, form: formOf(c) }));

  return {
    unit, ordered, counts, shown, noText, notInUnit, unknownLike, unitNames, leftOutMet, leftOutDefect, state, anyNamed,
    tagFilterActive,
    unknownTag: unknownTagCandidates.map(({ c, reasons }) => ({
      key: c.key,
      label: c.typeName ?? NOT_KNOWN,
      type: c.type,
      difficulty: c.difficulty ?? NOT_KNOWN,
      form: formOf(c) ?? NOT_KNOWN,
      status: NOT_KNOWN,
      unknownFor: reasons,
      ...(tagsViewByKey.get(c.key)?.length ? { tags: tagsViewByKey.get(c.key) } : {}),
    })),
    /** Fewer sure items than asked: only then is a further page of a type that is already in the cache worth a request. */
    short: Math.min(matched.length, input.count) < input.count,
    rows: shown.map((c) => ({
      key: c.key,
      label: c.typeName ?? NOT_KNOWN,
      type: c.type,
      difficulty: c.difficulty ?? NOT_KNOWN,
      form: formOf(c) ?? NOT_KNOWN,
      ...(input.pupil ? { met: attempts.has(c.key) ? metOf(c.key) : notMet } : {}),
      text: Boolean(shownText.get(c.key)),
      defect: defects.get(c.key) ?? (issues.complete ? 'none' : NOT_KNOWN),
      ...(tagFilterActive && tagsViewByKey.has(c.key) ? { tags: tagsViewByKey.get(c.key) } : {}),
      ...(c.passage ? { passage: true } : {}),
      ...(unread.has(c.key) ? { words: NOT_KNOWN } : {}),
      ...(c.source === 'paper' ? { seenOn: 'paper' } : {}),
    })),
  };
}
type Search = ReturnType<typeof search>;

interface PageNeed { target: Target; page: number; size: number }

/** The pages worth fetching, in order: types of which nothing is cached, then more of the others while items are short. */
function pageNeeds(s: Search): PageNeed[] {
  const need = (target: Target, page: number): PageNeed => ({
    target, page, size: target.total === null ? FILL_PAGE : Math.min(FILL_PAGE, target.total - FILL_PAGE * (page - 1)),
  });
  const open = s.ordered.filter((t) => t.scope && t.missingPages.length > 0);
  return [
    ...open.filter((t) => t.cached === 0).map((t) => need(t, t.missingPages[0]!)),
    ...(s.short ? open.flatMap((t) => (t.cached === 0 ? t.missingPages.slice(1) : t.missingPages).map((p) => need(t, p))) : []),
  ];
}

function planPages(s: Search, limit: number): PageNeed[] {
  const plan: PageNeed[] = [];
  let room = limit;
  for (const n of pageNeeds(s)) if (room >= FILL_PAGE && plan.length < FILL_PAGES_MAX) { plan.push(n); room -= n.size; }
  return plan;
}

function findCommand(input: ItemFindInput, types: string[] | null): string {
  const part = (flag: string, value: string | number | null) => (value === null || value === '' ? [] : [`--${flag} ${value}`]);
  const shell = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
  return [
    'edu-ops item-bank find',
    ...part('unit', input.unit),
    ...(input.scope ? [scopeFlags(input.scope)] : []),
    ...part('type', (types ?? input.types).join(',')),
    ...part('like', input.like.join(',')),
    ...part('difficulty', input.difficulty.join(',')),
    ...part('form', input.form),
    ...(input.words.length ? [`--words ${shell(input.words.join(' '))}`] : []),
    ...(input.wordsIn && input.wordsIn !== 'stem' ? [`--words-in ${input.wordsIn}`] : []),
    ...input.tags.map((t) => `--tag ${t.tag}=${t.value}`),
    ...input.notTags.map((t) => `--not-tag ${t.tag}=${t.value}`),
    ...(input.explanation && input.explanation !== 'any' ? [`--explanation ${input.explanation}`] : []),
    ...part('for', input.pupil),
    ...(input.keepMet ? ['--keep-met'] : []),
    ...(input.count !== FIND_COUNT_DEFAULT ? [`--count ${input.count}`] : []),
    ...(input.fillLimit !== FILL_LIMIT_DEFAULT ? [`--fill-limit ${input.fillLimit}`] : []),
    ...(input.journals !== null ? [`--journals ${shell(input.journals)}`] : []),
    '--fill',
  ].join(' ');
}

const textGroups = (noText: Search['noText']) =>
  ITEM_CARD_TYPES.map((form) => ({ form, keys: noText.filter((i) => i.form === form).map((i) => i.key) })).filter((g) => g.keys.length > 0);

function answer(input: ItemFindInput, s: Search, issues: ItemIssues): Record<string, unknown> {
  const plan = planPages(s, input.fillLimit);
  const textCommands = textGroups(s.noText).map((g) => `edu-ops item-bank text ${g.keys.join(' ')} --type ${g.form}`);
  const types = s.ordered.filter((t) => t.missingPages.length > 0).map((t) => ({
    type: t.type,
    name: t.name,
    items: t.total ?? NOT_KNOWN,
    cached: t.cached,
    ...(t.scope
      ? { unit: String(t.scope.cl4 || t.scope.cl3) }
      : { unit: NOT_KNOWN, ...(s.unitNames.has(t.type) ? { unitOnPapers: s.unitNames.get(t.type) } : {}) }),
  }));
  const command = s.anyNamed
    ? plan.length > 0 || textCommands.length > 0 ? findCommand(input, null) : null
    : plan.length > 0 ? findCommand(input, [...new Set(plan.map((p) => p.target.type))]) : textCommands[0] ?? null;
  const cut = <T>(rows: T[]) => ({ total: rows.length, items: rows.slice(0, LEFT_OUT_SHOWN) });
  return {
    ...(s.unit.scope ? { unit: { ...s.unit.scope, title: s.unit.title } } : {}),
    items: s.rows,
    ...(s.tagFilterActive ? { unknownTag: s.unknownTag } : {}),
    totalCount: s.rows.length,
    counts: [...s.counts, { after: `shown (at most ${input.count})`, left: s.rows.length }],
    ...(s.leftOutMet.length || s.leftOutDefect.length
      ? { leftOut: { ...(s.leftOutMet.length ? { met: cut(s.leftOutMet) } : {}), ...(s.leftOutDefect.length ? { defect: cut(s.leftOutDefect) } : {}) } }
      : {}),
    ...(s.state
      ? {
          pupil: {
            key: input.pupil, itemsMet: new Set(s.state.attempts.map((a) => a.lecture_key)).size, sittings: s.state.sittings, lastRead: s.state.last_read ?? NOT_KNOWN,
            firstClassDay: s.state.firstClassDay ?? NOT_KNOWN, daysRead: s.state.daysRead,
          },
        }
      : {}),
    missing: {
      nothing: types.length === 0 && s.unit.listsMissing.length === 0 && s.unknownLike.length === 0 && s.noText.length === 0
        && (s.state === null || s.state.complete),
      types,
      ...(types.some((t) => t.unit === NOT_KNOWN)
        ? { unitNotKnown: 'No cached type list names the unit of these types: walk down with edu-ops item-bank categories to the unit, read edu-ops item-bank types of it once, then ask again.' }
        : {}),
      ...(s.unit.listsMissing.length ? { typeLists: s.unit.listsMissing.map((l) => ({ title: l.title, command: `edu-ops item-bank types ${scopeFlags(l.scope)}` })) } : {}),
      ...(s.notInUnit.length ? { notInUnit: s.notInUnit } : {}),
      ...(s.unknownLike.length ? { like: { keys: s.unknownLike, command: `edu-ops item-bank lectures ${s.unknownLike.slice(0, 32).join(' ')}` } } : {}),
      ...(s.noText.length ? { text: { shownWithout: s.noText.length, commands: textCommands } } : {}),
      ...(s.state && !s.state.complete
        ? {
            attempts: {
              daysNotRead: s.state.unread ?? NOT_KNOWN,
              sittingsWithoutItems: s.state.withoutItems,
              ...(s.state.notInLms.length ? { notInLms: { count: s.state.notInLms.length, sittings: s.state.notInLms.slice(0, LEFT_OUT_SHOWN).map((x) => ({ testingNo: x.testing_no, day: x.taken_date ?? UNKNOWN_TAKEN_DATE })) } } : {}),
              command: s.state.fillable ? historyCommand(input.pupil!, s.state.firstClassDay) : null,
            },
          }
        : {}),
      ...(issues.complete ? {} : { defects: 'The selection journals could not be read or handed over whole: defect is "not known" where none was found.' }),
      command,
    },
    academyWrites: 0,
  };
}

export interface ItemFindDeps {
  cache: AcademyReadCache;
  issues: ItemIssues;
  cacheOnly?: boolean;
  /** Built only when a page is fetched, so a search needs no LMS credential. */
  itemBank: () => ItemBankRuntimeDeps;
  /** null: no model credential in this process; the texts are then named as left. */
  itemText: Omit<ItemTextDeps, 'cache'> | null;
}

export async function findItems(deps: ItemFindDeps, input: ItemFindInput): Promise<{ data: Record<string, unknown>; cache: CacheMeta }> {
  const started = performance.now();
  const { cache, issues } = deps;
  let s = search(cache, input, issues);
  let lmsCalls = 0;
  let filled = false;
  let fill: Record<string, unknown> | null = null;

  const pageRow = (n: PageNeed) => ({ type: n.target.type, name: n.target.name, page: n.page, items: n.size });
  if (input.fill && deps.cacheOnly) {
    fill = { limit: input.fillLimit, planned: planPages(s, input.fillLimit).map(pageRow), plannedText: textGroups(s.noText) };
  } else if (input.fill) {
    const fetched: ReturnType<typeof pageRow>[] = [];
    const asked = new Set<string>();
    const idOf = (n: PageNeed) => `${scopeKeyOf(n.target.scope!)}|${n.target.type}|${n.page}`;
    let room = input.fillLimit;
    while (room >= FILL_PAGE && fetched.length < FILL_PAGES_MAX) {
      const next = pageNeeds(s).find((n) => !asked.has(idOf(n)));
      if (!next) break;
      asked.add(idOf(next));
      const res = await readItemBankList({ ...deps.itemBank(), fresh: false, cacheOnly: false }, { ...next.target.scope!, patNo: next.target.type, page: next.page });
      const items = Number(res.data.totalCount);
      lmsCalls += res.cache.lmsCalls;
      room -= items;
      filled = true;
      s = search(cache, input, issues);
      fetched.push({ type: next.target.type, name: String(res.data.labelExact), page: next.page, items });
    }
    const text: { read: number; failures: unknown[]; notRead?: string } = { read: 0, failures: [] };
    if (s.noText.length > 0) {
      if (!deps.itemText) text.notRead = 'no_model_credential';
      else {
        for (const g of textGroups(s.noText)) {
          try {
            const res = await readItemText({ ...deps.itemText, cache }, { keys: g.keys, type: g.form });
            text.read += Number(res.data.transcribed);
            text.failures.push(...((res.data.failures as unknown[] | undefined) ?? []));
          } catch (error) {
            // The items stand without their text; a model that does not answer must not cost the search.
            if (!(error instanceof EduOpsError)) throw error;
            text.notRead = error.reasonCode;
          }
        }
        if (text.read > 0) { filled = true; s = search(cache, input, issues); }
      }
    }
    fill = fillReport(input.fillLimit, fetched, pageNeeds(s).map(pageRow), text);
  }

  const data = answer(input, s, issues);
  return {
    data: fill ? { ...data, fill } : data,
    cache: {
      tier: 'tier0_immutable', hit: !filled, source: filled ? 'hybrid_incremental' : 'local_cache', lmsCalls,
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
    },
  };
}

export type FilledPage = { type: string; name: string | null; page: number; items: number };

export function fillReport(limit: number, fetched: FilledPage[], left: FilledPage[], text: Record<string, unknown>): Record<string, unknown> {
  return {
    limit,
    fetchedItems: fetched.reduce((n, f) => n + f.items, 0),
    fetched,
    left: { items: left.reduce((n, f) => n + f.items, 0), pages: left },
    text,
  };
}
