import {
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  realpathSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import type { AcademyReadCache, ItemTagRow, ItemTagStatus } from './cache.ts';
import { computeItemCardUrl, ITEM_CARD_TYPES, type ItemCardType } from './item-bank.ts';
import { resolveCanonicalCardState } from './item-card.ts';
import { sanitizeCachedRecord, type ItemTextRecord } from './item-text.ts';
import {
  VERIFIED_PROOF_ENV,
  verifyWorkerProofFile,
  type ProofVerifyOptions,
} from './request-provenance.ts';
import { refuse, type CacheMeta } from './types.ts';

/**
 * Controlled tag taxonomy, deterministic v4 rule parser, tag CLI guards, and clean export
 * (specs/edu-ops/item-cache-and-routing.md R5–R8).
 */
export const ITEM_TAG_TAXONOMY: Readonly<Record<string, readonly string[]>> = Object.freeze({
  principle: Object.freeze(['law', 'subtract_to_add', 'number_line', 'procedure']),
  law_tags: Object.freeze(['commutative', 'associative', 'distributive']),
  explanation_quality: Object.freeze(['blank', 'nonblank', 'steps', 'answer_only', 'steps_with_reasons']),
  has_diagram: Object.freeze(['yes', 'no']),
  number_types: Object.freeze(['integer', 'fraction', 'decimal', 'mixed_number']),
  syntax_flags: Object.freeze(['sign_parens', 'grouping_parens', 'blank_parens', 'no_parentheses']),
});

export const ITEM_TAG_STATUSES: readonly ItemTagStatus[] = Object.freeze([
  'rule',
  'agent_read',
  'teacher_confirmed',
  'rejected',
  'unconfirmed',
]);

export const RULE_PARSER_VERSION = 'v1' as const;
const MAX_EVIDENCE_CHARS = 120;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

const URL_RE = /(?:https?:\/\/|www\.|storage\.studyq\.net)/i;
const PHONE_RE = /(?:\+?82[-.\s]?)?01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}|\b\d{2,3}[-.\s]\d{3,4}[-.\s]\d{4}\b/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export function validateTagValue(tag: string, value: string): void {
  const allowed = ITEM_TAG_TAXONOMY[tag];
  if (!allowed || !allowed.includes(value)) {
    refuse(
      'invalid_input',
      'invalid_input',
      ['tag', 'value'],
      `Invalid tag pair "${tag}=${value}". Use the controlled item_tag taxonomy.`,
    );
  }
}

export function validateTagStatus(status: string): asserts status is ItemTagStatus {
  if (!(ITEM_TAG_STATUSES as readonly string[]).includes(status)) {
    refuse(
      'invalid_input',
      'invalid_input',
      ['status'],
      `Invalid status "${status}". Allowed: ${ITEM_TAG_STATUSES.join(', ')}.`,
    );
  }
}

export function parseTagPairList(rawPairs: readonly string[], flagName: string): Array<{ tag: string; value: string }> {
  const out: Array<{ tag: string; value: string }> = [];
  for (const raw of rawPairs) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0 || eq === trimmed.length - 1) {
        refuse(
          'invalid_input',
          'invalid_input',
          [`--${flagName}`],
          `Flag --${flagName} expects tag=value pairs.`,
        );
      }
      const tag = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      validateTagValue(tag, value);
      out.push({ tag, value });
    }
  }
  return out;
}

/** Extracts the inner text of every balanced `(...)` span, including nested groups. */
function extractParentheticals(text: string): string[] {
  const spans: string[] = [];
  const stack: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') {
      stack.push(i);
    } else if (ch === ')' && stack.length > 0) {
      const start = stack.pop()!;
      spans.push(text.slice(start + 1, i));
    }
  }
  return spans;
}

function classifyExplanation(explanation: string): 'blank' | 'nonblank' | 'steps' {
  const trimmed = explanation.trim();
  if (trimmed.length === 0) return 'blank';
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length >= 2) return 'steps';
  const arrows = (trimmed.match(/=>|→|⇒|∴/g) ?? []).length;
  const eqSteps = (trimmed.replace(/=>|!=|<=|>=|==/g, '').match(/=/g) ?? []).length;
  if (arrows >= 2 || eqSteps >= 2) return 'steps';
  return 'nonblank';
}

function classifySyntaxFlags(stemAndChoices: string): string[] {
  const parens = extractParentheticals(stemAndChoices);
  let sign = false;
  let grouping = false;
  let blank = false;

  const blankRe = /^[\s_□☐▢○◯△◇?？㉠-㉻]*$/;
  const labelRe = /^(?:\d{1,2}|[a-zA-Z]|[가-힣])$/;
  const hangulRe = /[가-힣]/;
  const signRe = /^[+\-−]\s*(?:\d+(?:\.\d+|\s+\d+\/\d+|\/\d+)?|[a-zA-Z])$/;
  const opRe = /[+\-−×÷*]/;

  for (const rawInner of parens) {
    const inner = rawInner.trim();
    // Blank parens: empty/whitespace/underscore/box/circle/question mark/circled jamo.
    if (blankRe.test(inner)) {
      blank = true;
      continue;
    }
    // Non-math labels or Korean parentheticals: (1), (가), (나), (단, ...), (교환법칙), etc.
    if (labelRe.test(inner) || hangulRe.test(inner)) {
      continue;
    }
    // Signed number/variable parens: (+3), (-5), (−2/3), (+1.5), (- 2 1/3).
    if (signRe.test(inner)) {
      sign = true;
      continue;
    }
    // Grouping parens: multi-term math expression containing a binary operator.
    if (opRe.test(inner)) {
      grouping = true;
    }
  }

  const flags: string[] = [];
  if (sign) flags.push('sign_parens');
  if (grouping) flags.push('grouping_parens');
  if (blank) flags.push('blank_parens');
  if (flags.length === 0) flags.push('no_parentheses');
  return flags;
}

function classifyNumberTypes(stemAndChoices: string): string[] {
  // Mask parenthetical single labels like (1), (2) so pure-fraction items are not labeled integer from sub-question numbering.
  let masked = stemAndChoices.replace(/\(\s*\d{1,2}\s*\)/g, ' ');
  const found = new Set<string>();

  if (/\d+\s+\d+\/\d+/.test(masked)) {
    found.add('mixed_number');
    masked = masked.replace(/\d+\s+\d+\/\d+/g, ' ');
  }
  if (/\d+\.\d+/.test(masked)) {
    found.add('decimal');
    masked = masked.replace(/\d+\.\d+/g, ' ');
  }
  if (/\d+\/\d+/.test(masked)) {
    found.add('fraction');
    masked = masked.replace(/\d+\/\d+/g, ' ');
  }
  if (/\d+/.test(masked)) {
    found.add('integer');
  }
  return [...found].sort();
}

function classifyLawCandidates(allText: string): string[] {
  const out: string[] = [];
  if (/교환법칙|\bcommutative\b/i.test(allText)) out.push('commutative');
  if (/결합법칙|\bassociative\b/i.test(allText)) out.push('associative');
  if (/분배법칙|\bdistributive\b/i.test(allText)) out.push('distributive');
  return out;
}

/** Deterministic R6 rule parser over a sanitized v4 ItemTextRecord. Zero network or model calls. */
export function parseItemRules(record: ItemTextRecord, verifiedAt: string): ItemTagRow[] {
  const base = {
    lecture_key: record.lectureKey,
    variant: record.type,
    card_sha256: record.cardSha256,
    method: 'rule_parser',
    method_version: RULE_PARSER_VERSION,
    verified_at: verifiedAt,
  };
  const stemAndChoices = [record.stem, ...record.choices].join('\n');
  const allText = [record.stem, ...record.choices, record.explanation].join('\n');
  const rows: ItemTagRow[] = [];

  rows.push({
    ...base,
    tag: 'explanation_quality',
    value: classifyExplanation(record.explanation),
    status: 'rule',
    evidence: `rule:${RULE_PARSER_VERSION}:explanation`,
  });
  rows.push({
    ...base,
    tag: 'has_diagram',
    value: record.figure !== null && record.figure.trim().length > 0 ? 'yes' : 'no',
    status: 'rule',
    evidence: `rule:${RULE_PARSER_VERSION}:figure`,
  });
  for (const flag of classifySyntaxFlags(stemAndChoices)) {
    rows.push({
      ...base,
      tag: 'syntax_flags',
      value: flag,
      status: 'rule',
      evidence: `rule:${RULE_PARSER_VERSION}:stem_choices`,
    });
  }
  for (const numType of classifyNumberTypes(stemAndChoices)) {
    rows.push({
      ...base,
      tag: 'number_types',
      value: numType,
      status: 'rule',
      evidence: `rule:${RULE_PARSER_VERSION}:stem_choices`,
    });
  }
  // Word-matched law_tags are ALWAYS unconfirmed, never rule (R6e).
  for (const law of classifyLawCandidates(allText)) {
    rows.push({
      ...base,
      tag: 'law_tags',
      value: law,
      status: 'unconfirmed',
      evidence: `rule:${RULE_PARSER_VERSION}:law_word`,
    });
  }
  return rows;
}

export function recomputeRuleTags(
  cache: AcademyReadCache,
  options: { unit?: string; keys?: readonly string[]; type?: string; nowMs?: number } = {},
): { data: Record<string, unknown>; cache: CacheMeta } {
  const started = performance.now();
  const variantFilter = options.type;
  if (variantFilter !== undefined && !(ITEM_CARD_TYPES as readonly string[]).includes(variantFilter)) {
    refuse('invalid_input', 'item_card_type_invalid', ['type'], 'Use --type obj, sbj or des.');
  }
  const keyFilter = options.keys && options.keys.length > 0 ? new Set(options.keys.map((k) => k.trim()).filter(Boolean)) : null;
  if (keyFilter) {
    for (const k of keyFilter) computeItemCardUrl(k, (variantFilter ?? 'obj') as ItemCardType);
  }
  const unitKeys = options.unit ? cache.keysInItemBankUnit(options.unit) : null;
  const nowIso = new Date(options.nowMs ?? cache.nowMs()).toISOString();

  const v4Rows = cache.listV4ItemTextRows();
  let itemsProcessed = 0;
  let ruleRowsDeleted = 0;
  let ruleRowsInserted = 0;
  let unconfirmedRowsInserted = 0;
  let netChanges = 0;

  for (const row of v4Rows) {
    if (keyFilter && !keyFilter.has(row.lectureKey)) continue;
    if (variantFilter && row.variant !== variantFilter) continue;
    if (unitKeys && !unitKeys.has(row.lectureKey)) continue;
    const sanitized = sanitizeCachedRecord(row.payload);
    if (!sanitized || !sanitized.cardSha256) continue;
    // Use authoritative key & variant from the cache key.
    const record: ItemTextRecord = {
      ...sanitized,
      lectureKey: row.lectureKey,
      type: row.variant as ItemCardType,
    };
    const tags = parseItemRules(record, nowIso);
    const stats = cache.replaceRuleTagsAtomic(record.lectureKey, record.type, record.cardSha256, tags);
    itemsProcessed++;
    ruleRowsDeleted += stats.deleted;
    ruleRowsInserted += stats.insertedRule;
    unconfirmedRowsInserted += stats.insertedUnconfirmed;
    netChanges += stats.netChanges;
  }

  return {
    data: {
      itemsProcessed,
      ruleRowsDeleted,
      ruleRowsInserted,
      unconfirmedRowsInserted,
      netChanges,
      methodVersion: RULE_PARSER_VERSION,
    },
    cache: {
      tier: 'tier0_immutable',
      hit: true,
      source: 'local_cache',
      lmsCalls: 0,
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
    },
  };
}

export function setItemTag(
  cache: AcademyReadCache,
  input: {
    lectureKey: string;
    type?: string;
    tag: string;
    value: string;
    status: string;
    method: string;
    evidence: string;
    cardSha256?: string;
    request?: string;
    verifiedProofPath?: string;
    proofVerifyOptions?: ProofVerifyOptions;
    nowMs?: number;
  },
): { data: Record<string, unknown>; cache: CacheMeta } {
  const started = performance.now();
  const variant = (input.type ?? 'obj') as ItemCardType;
  if (!(ITEM_CARD_TYPES as readonly string[]).includes(variant)) {
    refuse('invalid_input', 'item_card_type_invalid', ['type'], 'Use --type obj, sbj or des.');
  }
  computeItemCardUrl(input.lectureKey, variant);
  validateTagValue(input.tag, input.value);
  validateTagStatus(input.status);
  if (input.status === 'rule') {
    refuse(
      'invalid_input',
      'rule_status_reserved',
      ['status'],
      'status=rule is reserved for the deterministic rule parser (item-bank tag recompute-rules).',
    );
  }
  let verificationMode: 'settled' | 'transcript_matched' | undefined;
  if (input.status === 'teacher_confirmed') {
    const reqKey = input.request?.trim() ?? '';
    if (!reqKey) {
      refuse(
        'invalid_input',
        'request_required',
        ['request'],
        'status=teacher_confirmed requires --request <id> referencing the teacher decision.',
      );
    }
    // Root checked the request before it launched this worker (delegate.ts) and says so in a file of its own;
    // the variable only names that file, so the worker cannot say it for itself.
    verificationMode = verifyWorkerProofFile(input.verifiedProofPath ?? process.env[VERIFIED_PROOF_ENV], reqKey, {
      ...input.proofVerifyOptions,
      nowMs: input.nowMs ?? Date.now(),
    }).verificationMode;
  }
  const method = input.method.trim();
  if (!method || method.length > 64) {
    refuse('invalid_input', 'invalid_input', ['method'], 'Provide a non-empty --method (at most 64 chars).');
  }

  let cardSha256 = input.cardSha256?.trim();
  if (cardSha256) {
    if (!SHA256_HEX_RE.test(cardSha256)) {
      refuse('invalid_input', 'invalid_input', ['card-sha256'], '--card-sha256 must be 64 lowercase hex characters.');
    }
  } else {
    const state = resolveCanonicalCardState(cache, input.lectureKey, variant);
    if (!state.canonicalSha256) {
      refuse(
        'invalid_input',
        'item_card_missing',
        ['item_card', 'item_bank_text'],
        'No active item_card or v4 item_bank_text found for this item; persist the card or pass --card-sha256.',
      );
    }
    cardSha256 = state.canonicalSha256;
  }

  const evidence = input.evidence.trim();
  const scan = cache.extractCachedStudentNames();
  if (!evidence || evidence.length > MAX_EVIDENCE_CHARS) {
    refuse(
      'invalid_input',
      'evidence_rejected',
      ['evidence'],
      `Evidence must be non-empty and at most ${MAX_EVIDENCE_CHARS} characters.`,
    );
  }
  if (URL_RE.test(evidence) || PHONE_RE.test(evidence) || EMAIL_RE.test(evidence)) {
    refuse(
      'invalid_input',
      'evidence_rejected',
      ['evidence'],
      'Evidence must not contain URLs, phone numbers, or email addresses.',
    );
  }
  const normEvidence = evidence.normalize('NFC').replace(/\s+/g, '');
  if (scan.names.some((name) => normEvidence.includes(name))) {
    refuse(
      'invalid_input',
      'evidence_rejected',
      ['evidence', 'student_names'],
      'Evidence must not contain a cached student name.',
    );
  }

  const verifiedAt = new Date(input.nowMs ?? cache.nowMs()).toISOString();
  const row: ItemTagRow = {
    lecture_key: input.lectureKey,
    variant,
    card_sha256: cardSha256,
    tag: input.tag,
    value: input.value,
    status: input.status,
    method,
    method_version: input.request?.trim() ? input.request.trim() : 'v1',
    evidence,
    verified_at: verifiedAt,
  };
  cache.upsertItemTag(row);

  return {
    data: {
      ...row,
      ...(verificationMode ? { verificationMode } : {}),
      nameScanCoverage: scan.coverage,
    },
    cache: {
      tier: 'tier0_immutable',
      hit: true,
      source: 'local_cache',
      lmsCalls: 0,
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
    },
  };
}

function writeNewFileAtomicNoFollow(outPath: string, content: string): number {
  const bytes = Buffer.from(content, 'utf8');
  const dir = dirname(outPath);
  const tmpPath = join(dir, `.export.tmp.${process.pid}.${Math.random().toString(36).slice(2, 10)}`);
  let tmpFd: number | null = null;
  try {
    tmpFd = openSync(
      tmpPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    if (bytes.byteLength > 0) writeSync(tmpFd, bytes, 0, bytes.byteLength, 0);
    fsyncSync(tmpFd);
    closeSync(tmpFd);
    tmpFd = null;
    // linkSync fails atomically with EEXIST if outPath already exists (regular file OR symlink!).
    linkSync(tmpPath, outPath);
    unlinkSync(tmpPath);
    const dirFd = openSync(dir, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      fsyncSync(dirFd);
    } finally {
      closeSync(dirFd);
    }
    return bytes.byteLength;
  } catch {
    if (tmpFd !== null) {
      try {
        closeSync(tmpFd);
      } catch {
        /* ignore */
      }
    }
    try {
      unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
    refuse(
      'invalid_input',
      'output_exists_or_unwritable',
      ['--out'],
      'Pass a new non-existing --out path under a writable directory.',
    );
  }
}

export function exportItemTags(
  cache: AcademyReadCache,
  options: { unit?: string; out?: string } = {},
): { data: Record<string, unknown>; cache: CacheMeta } {
  const started = performance.now();
  const unitKeys = options.unit ? cache.keysInItemBankUnit(options.unit) : null;
  const canonicalMemo = new Map<string, string | null>();
  const getCanonical = (key: string, variant: string): string | null => {
    const k = `${key}|${variant}`;
    if (!canonicalMemo.has(k)) {
      canonicalMemo.set(k, resolveCanonicalCardState(cache, key, variant).canonicalSha256);
    }
    return canonicalMemo.get(k)!;
  };

  const exported = cache
    .listAllItemTags()
    .filter((r) => !unitKeys || unitKeys.has(r.lecture_key))
    .map((r) => {
      const canonical = getCanonical(r.lecture_key, r.variant);
      return {
        lecture_key: r.lecture_key,
        variant: r.variant,
        card_sha256: r.card_sha256,
        tag: r.tag,
        value: r.value,
        status: r.status,
        method: r.method,
        method_version: r.method_version,
        evidence: r.evidence,
        verified_at: r.verified_at,
        stale: canonical !== null && r.card_sha256 !== canonical,
      };
    });

  if (options.out) {
    const allowedRoot = resolve(cache.storeDir, 'files');
    const resolvedOut = resolve(options.out);
    if (!resolvedOut.startsWith(allowedRoot + sep)) {
      refuse(
        'invalid_input',
        'worker_path_inaccessible',
        ['--out'],
        `Tag export --out must be inside ${allowedRoot}.`,
      );
    }
    const parent = dirname(resolvedOut);
    if (parent === allowedRoot && !existsSync(allowedRoot)) {
      mkdirSync(allowedRoot, { recursive: true, mode: 0o700 });
    }
    if (existsSync(allowedRoot) && existsSync(parent)) {
      const realRoot = realpathSync(allowedRoot);
      const realParent = realpathSync(parent);
      if (realParent !== realRoot && !realParent.startsWith(realRoot + sep)) {
        refuse(
          'invalid_input',
          'worker_path_inaccessible',
          ['--out'],
          `Tag export --out must stay inside ${allowedRoot} (symlink escape refused).`,
        );
      }
    }
    const jsonl = exported.map((r) => JSON.stringify(r)).join('\n') + (exported.length > 0 ? '\n' : '');
    const bytes = writeNewFileAtomicNoFollow(resolvedOut, jsonl);
    return {
      data: {
        out: resolvedOut,
        bytes,
        totalCount: exported.length,
      },
      cache: {
        tier: 'tier0_immutable',
        hit: true,
        source: 'local_cache',
        lmsCalls: 0,
        latencyMs: Math.round((performance.now() - started) * 100) / 100,
      },
    };
  }

  return {
    data: {
      rows: exported,
      totalCount: exported.length,
    },
    cache: {
      tier: 'tier0_immutable',
      hit: true,
      source: 'local_cache',
      lmsCalls: 0,
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
    },
  };
}
