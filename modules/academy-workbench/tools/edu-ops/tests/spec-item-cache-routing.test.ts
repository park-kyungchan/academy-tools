import { afterEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AcademyReadCache } from '../src/cache.ts';
import { runCli } from '../src/cli.ts';
import { delegateToIsolatedWorker } from '../src/delegate.ts';
import type { VisionExtractor } from '../src/item-text.ts';
import { VERIFIED_PROOF_ENV, createVerifiedProofFile, passwdHome, verifyTeacherRequest } from '../src/request-provenance.ts';
import { EXIT_OK, EXIT_REFUSED, EduOpsError } from '../src/types.ts';

// All keys, texts, names, phones, emails, answers and fixtures below are invented.
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const pngOf = (tag: number): Uint8Array => new Uint8Array([...PNG_MAGIC, 0, 0, 0, 13, tag & 0xff, (tag >> 8) & 0xff, 1, 2]);
const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

const SYNTHETIC_ANSWER = 'INVENTED-ANS-9001';
const SYNTHETIC_STUDENT_NAME = '가상학생가';
const SYNTHETIC_RESERVED_NAME = '가상예약나';
const FIXTURE_BENCH = resolve(import.meta.dir, 'fixtures/item-eval-bench-synthetic.jsonl');

const dirs: string[] = [];
const temp = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function putV4Text(
  cache: AcademyReadCache,
  key: string,
  variant: 'obj' | 'sbj' | 'des',
  cardSha256: string,
  overrides: Partial<{ stem: string; choices: string[]; figure: string | null; answer: string; explanation: string }> = {},
) {
  cache.putEnvelope({
    cacheKey: `item_bank:text:v4:${key}:${variant}`,
    tier: 'tier0_immutable',
    entityKind: 'item_bank_text',
    scopeKey: `${key}:${variant}`,
    payload: {
      lectureKey: key,
      type: variant,
      stem: overrides.stem ?? '합성 문제: 3 + 4 의 값을 구하시오.',
      choices: overrides.choices ?? [],
      figure: overrides.figure ?? null,
      answer: overrides.answer ?? SYNTHETIC_ANSWER,
      explanation: overrides.explanation ?? '3 + 4 = 7\n답은 7이다.',
      model: 'fake-vision',
      cardSha256,
      extractedAt: '2026-12-20T00:00:00.000Z',
    },
  });
}

function writeBackupManifest(dir: string, archiveName = 'item-index.tgz', archiveBytes: Uint8Array | string = 'synthetic-archive'): string {
  const dbPath = join(dir, 'edu-ops-cache.sqlite');
  const arcPath = join(dir, archiveName);
  if (!existsSync(dbPath)) writeFileSync(dbPath, 'synthetic-sqlite-backup');
  if (!existsSync(arcPath)) writeFileSync(arcPath, archiveBytes);
  const manifest = join(dir, 'SHA256SUMS');
  writeFileSync(
    manifest,
    `${sha256(readFileSync(dbPath))}  edu-ops-cache.sqlite\n${sha256(readFileSync(arcPath))}  ${archiveName}\n`,
    { mode: 0o600 },
  );
  return manifest;
}

describe('edu_ops_item_cache_r1_persist_png_before_vision_and_reuse', () => {
  test('edu_ops_item_cache_r1_persist_png_before_vision_and_reuse', async () => {
    const storeDir = temp('edu-item-r1-');
    const png = pngOf(101);
    const pngSha = sha256(png);
    const expectedPath = join(storeDir, 'cards', pngSha.slice(0, 2), `${pngSha}.png`);
    let downloads = 0;
    let visionCalls = 0;

    // 1. Simulated 429 on first vision call: PNG MUST already be saved (0600) and item_card row persisted BEFORE vision call.
    const first = await runCli(['item-bank', 'text', '900001'], {
      storeDir,
      env: {},
      itemTextSleep: async () => {},
      itemCardFetch: async () => {
        downloads++;
        return png;
      },
      visionExtractor: (): VisionExtractor => ({
        model: 'fake-vision',
        async transcribe() {
          visionCalls++;
          // Verify file exists with mode 0600 during vision call (saved BEFORE vision!)
          const st = lstatSync(expectedPath);
          expect(st.isFile()).toBe(true);
          expect(st.mode & 0o777).toBe(0o600);
          throw new EduOpsError(3, 'system_error', 'vision_rate_limited', ['vision'], 'retry');
        },
      }),
    });
    expect(first.exitCode).toBe(3);
    expect(downloads).toBe(1);
    expect(visionCalls).toBe(4); // 1 initial attempt + 3 retries (R3–R4), zero card re-downloads
    expect(existsSync(expectedPath)).toBe(true);

    // Inspect SQLite schema: zero card_url or student columns in item_card.
    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'), { readonly: true });
    const cols = (db.query('PRAGMA table_info(item_card)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(['lecture_key', 'variant', 'card_sha256', 'bytes', 'fetched_at', 'superseded_at']);
    expect(cols.some((c) => /url|student|name/i.test(c))).toBe(false);
    const row = db.query('SELECT * FROM item_card WHERE lecture_key = ?').get('900001') as Record<string, unknown>;
    expect(row.card_sha256).toBe(pngSha);
    expect(row.superseded_at).toBeNull();
    db.close();

    // 2. Reject invalid PNG magic / oversized (>4 MiB) bytes with item_card_unqualified.
    const badMagic = await runCli(['item-bank', 'text', '900002'], {
      storeDir,
      env: {},
      itemCardFetch: async () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
      visionExtractor: () => ({ model: 'fake', async transcribe() { throw new Error('must not call vision'); } }),
    });
    expect(badMagic.exitCode).toBe(3);
    expect(badMagic.stdout).toContain('item_card_unqualified');

    const tooBig = await runCli(['item-bank', 'text', '900003'], {
      storeDir,
      env: {},
      itemCardFetch: async () => {
        const b = new Uint8Array(4 * 1024 * 1024 + 1);
        b.set(PNG_MAGIC, 0);
        return b;
      },
      visionExtractor: () => ({ model: 'fake', async transcribe() { throw new Error('must not call vision'); } }),
    });
    expect(tooBig.exitCode).toBe(3);
    expect(tooBig.stdout).toContain('item_card_unqualified');

    // 3. Retry WITHOUT --fresh reuses local PNG with 0 HTTP downloads.
    downloads = 0;
    const retry = await runCli(['item-bank', 'text', '900001'], {
      storeDir,
      env: {},
      itemCardFetch: async () => {
        downloads++;
        throw new Error('must reuse local item_card PNG');
      },
      visionExtractor: () => ({
        model: 'fake-vision',
        async transcribe() {
          return { stem: '합성 문제 1', choices: [], figure: null, answer: SYNTHETIC_ANSWER, explanation: '1 + 2 = 3' };
        },
      }),
    });
    expect(retry.exitCode).toBe(EXIT_OK);
    expect(downloads).toBe(0);
    expect(JSON.parse(retry.stdout).data.items[0].cardSha256).toBe(pngSha);
  });
});

describe('edu_ops_item_cache_r2_card_cache_only_and_dynamic_staleness', () => {
  test('edu_ops_item_cache_r2_card_cache_only_and_dynamic_staleness', async () => {
    const storeDir = temp('edu-item-r2-');
    const png1 = pngOf(1);
    const png2 = pngOf(2);
    const sha1 = sha256(png1);
    const sha2 = sha256(png2);

    // Without --cache-only -> refused cache_only_required (exit 2).
    const refused = await runCli(['item-bank', 'card', '900001', '--type', 'obj'], { storeDir, env: {} });
    expect(refused.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(refused.stdout).reasonCode).toBe('cache_only_required');

    // Transcribe initial PNG v1.
    await runCli(['item-bank', 'text', '900001'], {
      storeDir,
      env: {},
      itemCardFetch: async () => png1,
      visionExtractor: () => ({
        model: 'fake-vision',
        async transcribe() {
          return { stem: '합성 문제 v1', choices: [], figure: null, answer: SYNTHETIC_ANSWER, explanation: '풀이 1' };
        },
      }),
    });

    // --cache-only returns local path, zero card_url, zero student fields, and lists misses.
    const cardRes = await runCli(['item-bank', 'card', '900001', '900099', '--type', 'obj', '--cache-only'], { storeDir, env: {} });
    expect(cardRes.exitCode).toBe(EXIT_OK);
    const cardData = JSON.parse(cardRes.stdout).data;
    expect(cardData.missingKeys).toEqual(['900099']);
    expect(cardData.cards).toHaveLength(1);
    expect(cardData.cards[0].lecture_key).toBe('900001');
    expect(cardData.cards[0].card_sha256).toBe(sha1);
    expect(cardData.cards[0].path).toBe(join(storeDir, 'cards', sha1.slice(0, 2), `${sha1}.png`));
    expect(cardData.cards[0].text_card_mismatch).toBe(false);
    expect(cardRes.stdout).not.toContain('card_url');
    expect(cardRes.stdout).not.toContain('storage.studyq.net');

    // PR #407 note #2: --fresh MUST re-download PNG, supersede old hash, persist new PNG, and surface text_card_mismatch
    // until re-transcribed (simulate vision failure after PNG persistence).
    let freshDownloads = 0;
    const freshFail = await runCli(['item-bank', 'text', '900001', '--fresh'], {
      storeDir,
      env: {},
      itemTextSleep: async () => {},
      itemCardFetch: async () => {
        freshDownloads++;
        return png2;
      },
      visionExtractor: () => ({
        model: 'fake-vision',
        async transcribe() {
          throw new EduOpsError(3, 'system_error', 'vision_rate_limited', ['vision'], 'retry');
        },
      }),
    });
    expect(freshFail.exitCode).toBe(3);
    expect(freshDownloads).toBe(1);

    // Check prior row has superseded_at set and is NOT deleted; new row is active.
    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'), { readonly: true });
    const rows = db.query('SELECT card_sha256, superseded_at FROM item_card WHERE lecture_key = ? ORDER BY fetched_at, card_sha256').all('900001') as {
      card_sha256: string;
      superseded_at: string | null;
    }[];
    db.close();
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.card_sha256 === sha1)!.superseded_at).not.toBeNull();
    expect(rows.find((r) => r.card_sha256 === sha2)!.superseded_at).toBeNull();

    // Dynamic staleness: item-bank card reports text_card_mismatch: true (never stored as a column).
    const mismatch = await runCli(['item-bank', 'card', '900001', '--type', 'obj', '--cache-only'], { storeDir, env: {} });
    expect(JSON.parse(mismatch.stdout).data.cards[0].text_card_mismatch).toBe(true);

    // Recompute rule tag on v4 text (bound to sha1) -> export reports stale: true against active sha2!
    await runCli(['item-bank', 'tag', 'recompute-rules'], { storeDir, env: {} });
    const exp = await runCli(['item-bank', 'tag', 'export'], { storeDir, env: {} });
    expect(exp.exitCode).toBe(EXIT_OK);
    const expRows = JSON.parse(exp.stdout).data.rows as { lecture_key: string; card_sha256: string; stale: boolean }[];
    expect(expRows.some((r) => r.lecture_key === '900001' && r.card_sha256 === sha1 && r.stale === true)).toBe(true);

    // Ensure neither item_card nor item_tag has a stored `stale` column.
    const db2 = new Database(join(storeDir, 'edu-ops-cache.sqlite'), { readonly: true });
    const icCols = (db2.query('PRAGMA table_info(item_card)').all() as { name: string }[]).map((c) => c.name);
    const itCols = (db2.query('PRAGMA table_info(item_tag)').all() as { name: string }[]).map((c) => c.name);
    db2.close();
    expect(icCols).not.toContain('stale');
    expect(itCols).not.toContain('stale');
  });
});

describe('edu_ops_item_cache_r5_item_tag_schema_and_taxonomy', () => {
  test('edu_ops_item_cache_r5_item_tag_schema_and_taxonomy', async () => {
    const storeDir = temp('edu-item-r5-');
    const cache = new AcademyReadCache({ storeDir });
    const sha = sha256(pngOf(5));
    putV4Text(cache, '900005', 'obj', sha);
    cache.close();

    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'), { readonly: true });
    const cols = (db.query('PRAGMA table_info(item_tag)').all() as { name: string; pk: number }[]).map((c) => [c.name, c.pk]);
    db.close();
    expect(cols.map((c) => c[0])).toEqual([
      'lecture_key', 'variant', 'card_sha256', 'tag', 'value', 'status', 'method', 'method_version', 'evidence', 'verified_at',
    ]);
    expect(cols.filter((c) => (c[1] as number) > 0).map((c) => c[0])).toEqual([
      'lecture_key', 'variant', 'card_sha256', 'tag', 'value',
    ]);

    // Out-of-taxonomy tag, out-of-taxonomy value, and unknown status refuse invalid_input (exit 2).
    for (const [tag, value, status] of [
      ['bad_tag', 'foo', 'agent_read'],
      ['principle', 'unknown_val', 'agent_read'],
      ['principle', 'law', 'bogus_status'],
    ]) {
      const r = await runCli(
        ['item-bank', 'tag', 'set', '900005', '--type', 'obj', '--tag', tag, '--value', value, '--status', status, '--method', 'm1', '--evidence', 'text 900005'],
        { storeDir, env: {} },
      );
      expect(r.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(r.stdout).reasonCode).toBe('invalid_input');
    }
  });
});

describe('edu_ops_item_cache_r6_rule_parser_v4_only_and_syntax_scope', () => {
  test('edu_ops_item_cache_r6_rule_parser_v4_only_and_syntax_scope', async () => {
    const storeDir = temp('edu-item-r6-');
    const cache = new AcademyReadCache({ storeDir });
    // Old v3 row MUST be ignored!
    cache.putEnvelope({
      cacheKey: 'item_bank:text:v3:900010:obj',
      tier: 'tier0_immutable',
      entityKind: 'item_bank_text',
      scopeKey: '900010:obj',
      payload: { lectureKey: '900010', type: 'obj', stem: '(-3) + 5', choices: [], figure: null, answer: '2', explanation: '풀이', cardSha256: sha256('v3') },
    });
    // Non-item envelope MUST be ignored!
    cache.putEnvelope({
      cacheKey: 'student:99001:other',
      tier: 'tier1_watermark',
      entityKind: 'registered_book',
      scopeKey: 'other',
      payload: { stem: '(-3)', explanation: '' },
    });
    // 900011: Korean/label parens ONLY in stem/choices, sign_parens only in explanation -> MUST emit no_parentheses!
    // Explanation blank -> explanation_quality=blank; figure empty -> has_diagram=no; numbers: fraction + decimal.
    putV4Text(cache, '900011', 'obj', sha256('c11'), {
      stem: '(1) (가) 1/2 + 0.5 의 값을 구하시오. (단, 기약분수로 나타낸다.) (교환법칙)',
      choices: ['(나) 1', '3/2'],
      figure: null,
      explanation: '   ',
    });
    // 900012: sign_parens + grouping_parens + blank_parens + mixed_number + steps explanation + figure + law word!
    putV4Text(cache, '900012', 'obj', sha256('c12'), {
      stem: '((-3) + 2 1/3) × (   ) 의 값을 계산하시오. (결합법칙)',
      choices: [],
      figure: '수직선 위에 두 점이 표시되어 있다.',
      explanation: '첫째 줄: (-3) + 2 1/3 = -2/3\n둘째 줄: 교환법칙 적용',
    });
    // 900013: single line nonblank explanation with 1 transition -> nonblank (not steps).
    putV4Text(cache, '900013', 'obj', sha256('c13'), {
      stem: '4 + 5 = 9',
      choices: [],
      figure: null,
      explanation: '4 + 5 → 9',
    });
    // 900014: single line with chained = transitions -> steps.
    putV4Text(cache, '900014', 'obj', sha256('c14'), {
      stem: '1 + 2 + 3',
      choices: [],
      figure: null,
      explanation: '1 + 2 + 3 = 3 + 3 = 6',
    });
    cache.close();

    const res = await runCli(['item-bank', 'tag', 'recompute-rules'], { storeDir, env: {} });
    expect(res.exitCode).toBe(EXIT_OK);

    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'), { readonly: true });
    const tagsOf = (k: string) =>
      db.query('SELECT tag, value, status FROM item_tag WHERE lecture_key = ? ORDER BY tag, value').all(k) as {
        tag: string;
        value: string;
        status: string;
      }[];
    expect(tagsOf('900010')).toEqual([]);

    const t11 = tagsOf('900011');
    expect(t11).toContainEqual({ tag: 'explanation_quality', value: 'blank', status: 'rule' });
    expect(t11).toContainEqual({ tag: 'has_diagram', value: 'no', status: 'rule' });
    expect(t11).toContainEqual({ tag: 'syntax_flags', value: 'no_parentheses', status: 'rule' });
    expect(t11).toContainEqual({ tag: 'number_types', value: 'fraction', status: 'rule' });
    expect(t11).toContainEqual({ tag: 'number_types', value: 'decimal', status: 'rule' });
    expect(t11).toContainEqual({ tag: 'law_tags', value: 'commutative', status: 'unconfirmed' });
    expect(t11.some((t) => t.tag === 'syntax_flags' && t.value !== 'no_parentheses')).toBe(false);

    const t12 = tagsOf('900012');
    expect(t12).toContainEqual({ tag: 'explanation_quality', value: 'steps', status: 'rule' });
    expect(t12).toContainEqual({ tag: 'has_diagram', value: 'yes', status: 'rule' });
    expect(t12).toContainEqual({ tag: 'syntax_flags', value: 'sign_parens', status: 'rule' });
    expect(t12).toContainEqual({ tag: 'syntax_flags', value: 'grouping_parens', status: 'rule' });
    expect(t12).toContainEqual({ tag: 'syntax_flags', value: 'blank_parens', status: 'rule' });
    expect(t12.some((t) => t.tag === 'syntax_flags' && t.value === 'no_parentheses')).toBe(false);
    expect(t12).toContainEqual({ tag: 'number_types', value: 'mixed_number', status: 'rule' });
    expect(t12).toContainEqual({ tag: 'law_tags', value: 'associative', status: 'unconfirmed' });
    expect(t12).toContainEqual({ tag: 'law_tags', value: 'commutative', status: 'unconfirmed' });

    expect(tagsOf('900013')).toContainEqual({ tag: 'explanation_quality', value: 'nonblank', status: 'rule' });
    expect(tagsOf('900014')).toContainEqual({ tag: 'explanation_quality', value: 'steps', status: 'rule' });
    db.close();
  });
});

describe('edu_ops_item_cache_r7_atomic_rule_replace_preserves_reviewed_tags', () => {
  test('edu_ops_item_cache_r7_atomic_rule_replace_preserves_reviewed_tags', async () => {
    const storeDir = temp('edu-item-r7-');
    const cache = new AcademyReadCache({ storeDir });
    const sha = sha256('card-r7');
    putV4Text(cache, '900020', 'obj', sha, { stem: '3 + 4', explanation: '답 7', figure: null });
    cache.close();

    // Seed initial rule tags: no_parentheses + nonblank
    await runCli(['item-bank', 'tag', 'recompute-rules'], { storeDir, env: {} });

    // Confirm law_tags=commutative as teacher_confirmed, explanation_quality=steps as rejected,
    // and syntax_flags=sign_parens as agent_read (PR #407 note #4 PK collision test!).
    const r7Req = 'act-rq-77777777777777777777777777777777';
    const r7ProofDir = temp('edu-item-r7-proof-');
    chmodSync(r7ProofDir, 0o750);
    const myUid = process.getuid?.() ?? 0;
    const r7Proof = createVerifiedProofFile(r7Req, 'settled', { proofDir: r7ProofDir, rootUid: myUid, workerGid: myUid });
    try {
      const tcRes = await runCli(
        ['item-bank', 'tag', 'set', '900020', '--type', 'obj', '--tag', 'law_tags', '--value', 'commutative', '--status', 'teacher_confirmed', '--method', 'teacher', '--evidence', 'card obj 900020', '--request', r7Req],
        { storeDir, env: {}, verifiedProofPath: r7Proof.path, proofVerifyOptions: { proofDir: r7ProofDir, expectedRootUid: myUid } },
      );
      expect(tcRes.exitCode).toBe(EXIT_OK);
    } finally {
      r7Proof.cleanup();
    }
    await runCli(
      ['item-bank', 'tag', 'set', '900020', '--type', 'obj', '--tag', 'explanation_quality', '--value', 'steps', '--status', 'rejected', '--method', 'agent', '--evidence', 'text 900020'],
      { storeDir, env: {} },
    );
    await runCli(
      ['item-bank', 'tag', 'set', '900020', '--type', 'obj', '--tag', 'syntax_flags', '--value', 'sign_parens', '--status', 'agent_read', '--method', 'agent', '--evidence', 'card obj 900020'],
      { storeDir, env: {} },
    );

    // Update v4 text so rule parser now emits sign_parens + steps + commutative (would collide on PK without INSERT OR IGNORE!).
    const cache2 = new AcademyReadCache({ storeDir });
    putV4Text(cache2, '900020', 'obj', sha, {
      stem: '(-3) + 4',
      explanation: '교환법칙 적용\n(-3) + 4 = 1',
      figure: null,
    });
    cache2.close();

    const r1 = await runCli(['item-bank', 'tag', 'recompute-rules'], { storeDir, env: {} });
    expect(r1.exitCode).toBe(EXIT_OK);

    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'), { readonly: true });
    const rows = db.query('SELECT tag, value, status FROM item_tag WHERE lecture_key = ? ORDER BY tag, value').all('900020') as {
      tag: string;
      value: string;
      status: string;
    }[];
    db.close();
    // Stale contradictory rule tag `no_parentheses` MUST be gone; reviewed rows MUST be preserved!
    expect(rows.some((r) => r.tag === 'syntax_flags' && r.value === 'no_parentheses')).toBe(false);
    expect(rows).toContainEqual({ tag: 'syntax_flags', value: 'sign_parens', status: 'agent_read' });
    expect(rows).toContainEqual({ tag: 'explanation_quality', value: 'steps', status: 'rejected' });
    expect(rows).toContainEqual({ tag: 'law_tags', value: 'commutative', status: 'teacher_confirmed' });

    // Second run with unchanged text & parser version -> 0 net row changes!
    const r2 = await runCli(['item-bank', 'tag', 'recompute-rules'], { storeDir, env: {} });
    expect(r2.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(r2.stdout).data.netChanges).toBe(0);
  });
});

describe('edu_ops_item_cache_r8_tag_cli_guards_and_clean_export', () => {
  test('edu_ops_item_cache_r8_tag_cli_guards_and_clean_export', async () => {
    const storeDir = temp('edu-item-r8-');
    const sha = sha256('card-r8');

    // No card/text yet -> item_card_missing (exit 2).
    const missCard = await runCli(
      ['item-bank', 'tag', 'set', '900030', '--type', 'obj', '--tag', 'principle', '--value', 'law', '--status', 'agent_read', '--method', 'm1', '--evidence', 'text 900030'],
      { storeDir, env: {} },
    );
    expect(missCard.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(missCard.stdout).reasonCode).toBe('item_card_missing');

    const cache = new AcademyReadCache({ storeDir });
    putV4Text(cache, '900030', 'obj', sha, { stem: '합성 문제 본문', explanation: '풀이 한 줄' });
    cache.close();

    // status=rule reserved -> rule_status_reserved (exit 2).
    const ruleRes = await runCli(
      ['item-bank', 'tag', 'set', '900030', '--type', 'obj', '--tag', 'principle', '--value', 'law', '--status', 'rule', '--method', 'm1', '--evidence', 'text 900030'],
      { storeDir, env: {} },
    );
    expect(ruleRes.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(ruleRes.stdout).reasonCode).toBe('rule_status_reserved');

    // teacher_confirmed without --request -> request_required (exit 2).
    const reqMiss = await runCli(
      ['item-bank', 'tag', 'set', '900030', '--type', 'obj', '--tag', 'principle', '--value', 'law', '--status', 'teacher_confirmed', '--method', 'teacher', '--evidence', 'text 900030'],
      { storeDir, env: {} },
    );
    expect(reqMiss.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(reqMiss.stdout).reasonCode).toBe('request_required');

    // Evidence guards with ZERO cached student envelopes -> nameScanCoverage: "none", URL/phone/email/length still refused!
    for (const badEvidence of [
      'https://storage.studyq.net/x.png',
      'call 010-1234-5678',
      'mail user@example.test',
      'x'.repeat(121),
    ]) {
      const r = await runCli(
        ['item-bank', 'tag', 'set', '900030', '--type', 'obj', '--tag', 'principle', '--value', 'law', '--status', 'agent_read', '--method', 'm1', '--evidence', badEvidence],
        { storeDir, env: {} },
      );
      expect(r.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(r.stdout).reasonCode).toBe('evidence_rejected');
    }
    const okNone = await runCli(
      ['item-bank', 'tag', 'set', '900030', '--type', 'obj', '--tag', 'principle', '--value', 'law', '--status', 'agent_read', '--method', 'm1', '--evidence', 'text 900030 ok'],
      { storeDir, env: {} },
    );
    expect(okNone.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(okNone.stdout).data.nameScanCoverage).toBe('none');

    // PR #407 note #3: mode: 'show' envelope with BOTH student.studentName AND reservedStudents must be scanned!
    const cache2 = new AcademyReadCache({ storeDir });
    cache2.putEnvelope({
      cacheKey: 'student:99001:teacher:77001:res:base:',
      tier: 'tier1_watermark',
      entityKind: 'registered_book',
      scopeKey: '77001',
      payload: {
        mode: 'show',
        student: { studentKey: '77001', studentName: SYNTHETIC_STUDENT_NAME },
        reservedStudents: [{ user_name: SYNTHETIC_RESERVED_NAME }],
      },
    });
    cache2.close();

    for (const leakedName of [SYNTHETIC_STUDENT_NAME, `가상 예약 나`]) {
      const r = await runCli(
        ['item-bank', 'tag', 'set', '900030', '--type', 'obj', '--tag', 'principle', '--value', 'law', '--status', 'agent_read', '--method', 'm1', '--evidence', `note ${leakedName}`],
        { storeDir, env: {} },
      );
      expect(r.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(r.stdout).reasonCode).toBe('evidence_rejected');
    }
    const okEnv = await runCli(
      ['item-bank', 'tag', 'set', '900030', '--type', 'obj', '--tag', 'principle', '--value', 'procedure', '--status', 'agent_read', '--method', 'm1', '--evidence', 'card obj 900030'],
      { storeDir, env: {} },
    );
    expect(okEnv.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(okEnv.stdout).data.nameScanCoverage).toBe('envelopes');

    // Export to new 0600 file inside <storeDir>/files; refuses paths outside, existing files, or symlinks.
    const outDir = join(storeDir, 'files');
    const outFile = join(outDir, 'tags.jsonl');
    const escapeOutside = join(storeDir, 'cards', 'escape.jsonl');
    const escRef = await runCli(['item-bank', 'tag', 'export', '--out', escapeOutside], { storeDir, env: {} });
    expect(escRef.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(escRef.stdout).reasonCode).toBe('worker_path_inaccessible');
    const tmpEscape = join(temp('edu-item-r8-out-'), 'escape.jsonl');
    const tmpEscRef = await runCli(['item-bank', 'tag', 'export', '--out', tmpEscape], { storeDir, env: {} });
    expect(tmpEscRef.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(tmpEscRef.stdout).reasonCode).toBe('worker_path_inaccessible');

    const exp = await runCli(['item-bank', 'tag', 'export', '--out', outFile], { storeDir, env: {} });
    expect(exp.exitCode).toBe(EXIT_OK);
    expect(lstatSync(outFile).mode & 0o777).toBe(0o600);
    const content = readFileSync(outFile, 'utf8');
    expect(content).not.toContain('합성 문제 본문');
    expect(content).not.toContain(SYNTHETIC_ANSWER);
    expect(content).not.toContain('storage.studyq.net');
    expect(content).not.toContain(SYNTHETIC_STUDENT_NAME);
    expect(content.trim().split('\n').every((l) => JSON.parse(l).stale === false)).toBe(true);

    // Existing file refused without overwrite.
    const existRef = await runCli(['item-bank', 'tag', 'export', '--out', outFile], { storeDir, env: {} });
    expect(existRef.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(existRef.stdout).reasonCode).toBe('output_exists_or_unwritable');

    // Symlink refused without overwrite.
    const sym = join(outDir, 'sym.jsonl');
    symlinkSync(outFile, sym);
    const symRef = await runCli(['item-bank', 'tag', 'export', '--out', sym], { storeDir, env: {} });
    expect(symRef.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(symRef.stdout).reasonCode).toBe('output_exists_or_unwritable');
  });
});

describe('edu_ops_item_cache_r10_migrate_legacy_27_rows_idempotent_and_rollback', () => {
  test('edu_ops_item_cache_r10_migrate_legacy_27_rows_idempotent_and_rollback', async () => {
    const storeDir = temp('edu-item-r10-store-');
    const legacyDir = temp('edu-item-r10-src-');
    const backupDir = temp('edu-item-r10-bak-');
    const cardsDir = join(legacyDir, 'cards');
    mkdirSync(cardsDir, { recursive: true });

    // Synthetic 25 items matching exact Korean principle label distribution:
    // 계산법칙:2, 계산법칙(후보):13, 수직선:7, 뺄셈→덧셈:1, 계산법칙·과정서술:1, 계산법칙·과정빈칸:1 => 27 rows (14 agent_read + 13 unconfirmed)
    const labels: string[] = [
      ...Array(2).fill('계산법칙'),
      ...Array(13).fill('계산법칙(후보)'),
      ...Array(7).fill('수직선'),
      '뺄셈→덧셈',
      '계산법칙·과정서술',
      '계산법칙·과정빈칸',
    ];
    const indexLines: string[] = [];
    for (let i = 0; i < labels.length; i++) {
      const key = String(950001 + i);
      writeFileSync(join(cardsDir, `${key}.png`), pngOf(i + 10));
      indexLines.push(JSON.stringify({ lectureKey: key, selType: 'obj', principle: labels[i] }));
    }
    // Add an extra item with empty principle (should copy PNG, emit 0 principle tags)
    writeFileSync(join(cardsDir, '950099.png'), pngOf(99));
    indexLines.push(JSON.stringify({ lectureKey: '950099', selType: 'obj', principle: '' }));
    // Add urls.tsv which MUST be omitted/ignored!
    writeFileSync(join(legacyDir, 'urls.tsv'), '950001\thttps://storage.studyq.net/secret/ignored.png\n');
    writeFileSync(join(legacyDir, 'index.jsonl'), indexLines.join('\n') + '\n');

    // Add one v4 text row to verify R6-R7 rule parser runs during migrate-legacy.
    const cache = new AcademyReadCache({ storeDir });
    putV4Text(cache, '950001', 'obj', sha256(pngOf(10)), { stem: '1 + 2', explanation: '풀이1\n풀이2' });
    cache.close();

    const manifest = writeBackupManifest(backupDir);

    // Unsafe input (symlink source dir) refused with legacy_input_unsafe (exit 2).
    const symSrc = join(backupDir, 'sym-src');
    symlinkSync(legacyDir, symSrc);
    const unsafe = await runCli(['item-bank', 'migrate-legacy', '--from', symSrc, '--backup-manifest', manifest], { storeDir, env: {} });
    expect(unsafe.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(unsafe.stdout).reasonCode).toBe('legacy_input_unsafe');

    // Missing/stale backup manifest refused with backup_unverified (exit 2).
    const staleManifest = writeBackupManifest(temp('edu-item-r10-stale-'));
    const oldTime = new Date(Date.now() - 25 * 3600_000);
    utimesSync(staleManifest, oldTime, oldTime);
    const staleRes = await runCli(['item-bank', 'migrate-legacy', '--from', legacyDir, '--backup-manifest', staleManifest], { storeDir, env: {} });
    expect(staleRes.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(staleRes.stdout).reasonCode).toBe('backup_unverified');

    // Run valid migrate-legacy!
    const run1 = await runCli(['item-bank', 'migrate-legacy', '--from', legacyDir, '--backup-manifest', manifest], { storeDir, env: {} });
    expect(run1.exitCode).toBe(EXIT_OK);
    const d1 = JSON.parse(run1.stdout).data;
    expect(d1.cardsCopied).toBe(26);
    expect(d1.migratedTagsInserted).toBe(27);
    expect(d1.sourceDeleted).toBe(0);

    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'), { readonly: true });
    const princRows = db.query("SELECT status, count(*) AS cnt FROM item_tag WHERE tag = 'principle' GROUP BY status ORDER BY status").all() as {
      status: string;
      cnt: number;
    }[];
    const ruleRows = db.query("SELECT count(*) AS cnt FROM item_tag WHERE status = 'rule' AND lecture_key = '950001'").get() as { cnt: number };
    db.close();
    expect(princRows).toEqual([
      { status: 'agent_read', cnt: 14 },
      { status: 'unconfirmed', cnt: 13 },
    ]);
    expect(ruleRows.cnt).toBeGreaterThan(0);

    // Ensure source files untouched & urls.tsv never copied into storeDir.
    expect(existsSync(join(legacyDir, 'urls.tsv'))).toBe(true);
    expect(existsSync(join(cardsDir, '950001.png'))).toBe(true);
    expect(existsSync(join(storeDir, 'urls.tsv'))).toBe(false);

    // Second run is strictly idempotent (0 new cards, 0 new migrated tags, 0 net rule changes).
    const run2 = await runCli(['item-bank', 'migrate-legacy', '--from', legacyDir, '--backup-manifest', manifest], { storeDir, env: {} });
    expect(run2.exitCode).toBe(EXIT_OK);
    const d2 = JSON.parse(run2.stdout).data;
    expect(d2.cardsCopied).toBe(0);
    expect(d2.migratedTagsInserted).toBe(0);
    expect(d2.rules.netChanges).toBe(0);

    // Re-running migrate-legacy after a newer --fresh card B keeps B active and leaves legacy A superseded.
    const newerB = pngOf(200);
    const shaB = sha256(newerB);
    const shaA = sha256(pngOf(1));
    const cFresh = new AcademyReadCache({ storeDir });
    cFresh.recordItemCard({ lectureKey: '950001', variant: 'obj', cardSha256: shaB, bytes: newerB.byteLength, fetchedAt: '2026-12-28T12:00:00Z' });
    cFresh.close();
    const run3 = await runCli(['item-bank', 'migrate-legacy', '--from', legacyDir, '--backup-manifest', manifest], { storeDir, env: {} });
    expect(run3.exitCode).toBe(EXIT_OK);
    const dbCheck = new Database(join(storeDir, 'edu-ops-cache.sqlite'), { readonly: true });
    const cardRows = dbCheck.query("SELECT card_sha256, superseded_at FROM item_card WHERE lecture_key = '950001' AND variant = 'obj'").all() as { card_sha256: string; superseded_at: string | null }[];
    dbCheck.close();
    expect(cardRows.find((r) => r.card_sha256 === shaB)?.superseded_at).toBeNull();
    expect(cardRows.find((r) => r.card_sha256 === shaA)?.superseded_at).not.toBeNull();

    // Archive (.tgz) migration works too with named archive in backup manifest.
    const arcDir = temp('edu-item-r10-arc-');
    const arcPath = join(arcDir, 'legacy-pack.tgz');
    const tar = spawnSync('tar', ['-czf', arcPath, '-C', legacyDir, 'index.jsonl', 'cards', 'urls.tsv']);
    expect(tar.status).toBe(0);
    const arcManifest = writeBackupManifest(arcDir, 'legacy-pack.tgz', readFileSync(arcPath));
    const storeDir2 = temp('edu-item-r10-store2-');
    const runArc = await runCli(['item-bank', 'migrate-legacy', '--from', arcPath, '--backup-manifest', arcManifest], { storeDir: storeDir2, env: {} });
    expect(runArc.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(runArc.stdout).data.migratedTagsInserted).toBe(27);

    // Two-phase atomicity: line 1 valid, line 2 malformed JSON -> refuses legacy_input_unsafe with 0 PNGs/rows committed.
    const badStore = temp('edu-item-r10-bad-');
    const badSrc = temp('edu-item-r10-badsrc-');
    mkdirSync(join(badSrc, 'cards'), { recursive: true });
    writeFileSync(join(badSrc, 'cards', '950101.png'), pngOf(99));
    writeFileSync(
      join(badSrc, 'index.jsonl'),
      JSON.stringify({ lectureKey: '950101', variant: 'obj', principle: '계산법칙' }) + '\n{not valid json\n',
    );
    const badTarDir = temp('edu-item-r10-badtar-');
    const badArc = join(badTarDir, 'bad-pack.tgz');
    const badTar = spawnSync('tar', ['-czf', badArc, '-C', badSrc, 'index.jsonl', 'cards']);
    expect(badTar.status).toBe(0);
    const badManifest = writeBackupManifest(badTarDir, 'bad-pack.tgz', readFileSync(badArc));
    const atomicFail = await runCli(['item-bank', 'migrate-legacy', '--from', badArc, '--backup-manifest', badManifest], { storeDir: badStore, env: {} });
    expect(atomicFail.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(atomicFail.stdout).reasonCode).toBe('legacy_input_unsafe');
    const cBad = new AcademyReadCache({ storeDir: badStore });
    expect(cBad.listAllItemTags()).toHaveLength(0);
    expect(cBad.getActiveItemCard('950101', 'obj')).toBeNull();
    cBad.close();
    expect(existsSync(join(badStore, 'cards'))).toBe(false);

    // Normal P0 rollback drops only item_card and item_tag and removes cards/ while leaving v4 text untouched.
    const rbDb = new Database(join(storeDir, 'edu-ops-cache.sqlite'));
    rbDb.exec('DROP TABLE item_card; DROP TABLE item_tag;');
    const v4Left = rbDb.query("SELECT count(*) AS cnt FROM cache_payload_envelope WHERE cache_key LIKE 'item_bank:text:v4:%'").get() as { cnt: number };
    rbDb.close();
    rmSync(join(storeDir, 'cards'), { recursive: true, force: true });
    expect(v4Left.cnt).toBe(1);
    expect(existsSync(join(storeDir, 'cards'))).toBe(false);
  });
});

describe('edu_ops_item_cache_r14_eval_reports_text_coverage_and_zero_violations', () => {
  test('edu_ops_item_cache_r14_eval_reports_text_coverage_and_zero_violations', async () => {
    const storeDir = temp('edu-item-r14-');
    const cache = new AcademyReadCache({ storeDir });
    // Populate synthetic unit 101 / type 23 with 6 items (4 with v4 text, 2 without -> text_coverage 4/6).
    cache.putEnvelope({
      cacheKey: 'item_bank:types:3_10_101_0',
      tier: 'tier0_immutable',
      entityKind: 'item_bank_entry',
      scopeKey: '3_10_101_0',
      payload: { scope: { cl1: 3, cl2: 10, cl3: 101, cl4: 0 }, types: [{ nativeId: 23, labelExact: 'Synth Type', sourceQuestionCountRaw: 6 }] },
    });
    const keys = ['960001', '960002', '960003', '960004', '960005', '960006'];
    cache.putEnvelope({
      cacheKey: 'item_bank:list:3_10_101_0_pat23_p1',
      tier: 'tier0_immutable',
      entityKind: 'item_bank_entry',
      scopeKey: '3_10_101_0_pat23_p1',
      payload: {
        totalPages: 1,
        totalRecords: 6,
        labelExact: 'Synth Type',
        allItems: keys.map((k, i) => ({
          lectureKey: k,
          difficulty: String((i % 3) + 1),
          sourceFields: { obj_option: 'D' },
        })),
      },
    });
    // 960001: no parens, steps, no diagram, fraction
    putV4Text(cache, '960001', 'obj', sha256('e1'), { stem: '1/2 + 1/3 의 값', figure: null, explanation: '통분한다\n3/6 + 2/6 = 5/6' });
    // 960002: sign_parens, blank, diagram, integer
    putV4Text(cache, '960002', 'obj', sha256('e2'), { stem: '(-3) + (+5) 의 값', figure: '수직선', explanation: '' });
    // 960003: grouping_parens, nonblank, no diagram, decimal
    putV4Text(cache, '960003', 'obj', sha256('e3'), { stem: '(0.5 + 1.2) × 2', figure: null, explanation: '0.5 + 1.2 = 1.7' });
    // 960004: blank_parens, steps, diagram, mixed_number
    putV4Text(cache, '960004', 'obj', sha256('e4'), { stem: '2 1/3 + (   ) = 4', figure: '그림', explanation: '4 - 2 1/3\n= 1 2/3' });
    // 960005 & 960006: NO v4 text!
    cache.close();

    await runCli(['item-bank', 'tag', 'recompute-rules'], { storeDir, env: {} });

    const res = await runCli(['item-bank', 'eval', '--bench', FIXTURE_BENCH, '--mode', 'filter'], { storeDir, env: {} });
    expect(res.exitCode).toBe(EXIT_OK);
    const data = JSON.parse(res.stdout).data;
    expect(data.queries).toBe(30);
    expect(data.text_coverage).toEqual({ with_v4_text: 4, total_in_scope: 6, ratio: 0.6667 });
    expect(typeof data.precision_at_10).toBe('number');
    expect(data.hard_filter_violations).toBe(0);
    expect(data.unknown_mixed_count).toBe(0);
    expect(data.leak_count).toBe(0);

    // Unsupported mode refused invalid_input (exit 2).
    const badMode = await runCli(['item-bank', 'eval', '--bench', FIXTURE_BENCH, '--mode', 'hybrid'], { storeDir, env: {} });
    expect(badMode.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(badMode.stdout).reasonCode).toBe('invalid_input');
  });
});

function fakeWorkRequestAnswer(fields: Record<string, unknown>, change = 'observation') {
  const wrapped: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    wrapped[k] = { kind: 'value', value: v };
  }
  return JSON.stringify({
    status: 'ok',
    result: {
      objects: [
        {
          head: 'req#0',
          observations: [{ revision: 'req#0', change, fields: wrapped }],
        },
      ],
    },
  });
}

describe('edu_ops_item_cache_r8_teacher_confirmed_provenance', () => {
  const REQ_SETTLED = 'act-rq-11111111111111111111111111111111';
  const REQ_IN_TURN = 'act-rq-22222222222222222222222222222222';
  const REQ_ASIDE = 'act-rq-33333333333333333333333333333333';
  const REQ_SUPER = 'act-rq-44444444444444444444444444444444';
  const REQ_FORGED = 'act-rq-55555555555555555555555555555555';
  const REQ_PREF = 'act-rq-66666666666666666666666666666666';

  test('edu_ops_item_cache_r8_teacher_confirmed_settled_and_transcript_matched', async () => {
    const storeDir = temp('edu-item-r15-ok-');
    const proofDir = temp('edu-item-r15-proof-');
    chmodSync(proofDir, 0o750);
    const fakeHome = temp('edu-item-r15-home-');
    const entryDir = temp('edu-item-r15-entry-');
    chmodSync(entryDir, 0o755);
    const entryPath = join(entryDir, 'edu-ops.mjs');
    writeFileSync(entryPath, '// stub', { mode: 0o644 });
    const myUid = process.getuid?.() ?? 0;

    // Seed v4 item text
    const cache = new AcademyReadCache({ storeDir });
    putV4Text(cache, '900040', 'obj', sha256('card-r15'), { stem: '합성 문항', explanation: '풀이' });
    cache.close();

    // 1. Settled (words_verified == true) request via verifyTeacherRequest + root proof file
    const settled = verifyTeacherRequest(REQ_SETTLED, {
      workStore: '/fake/work',
      home: fakeHome,
      runOnt: () => ({
        exitCode: 0,
        stdout: fakeWorkRequestAnswer({
          status: 'current',
          route: 'intent',
          kind: 'order',
          words: 'mark this item',
          words_verified: true,
        }),
      }),
    });
    expect(settled).toEqual({ request: REQ_SETTLED, verificationMode: 'settled' });

    const nowMs = Date.now();
    const proofSettled = createVerifiedProofFile(settled.request, settled.verificationMode, {
      proofDir,
      rootUid: myUid,
      workerGid: myUid,
      nowMs,
    });
    try {
      const ok1 = await runCli(
        [
          'item-bank', 'tag', 'set', '900040', '--type', 'obj',
          '--tag', 'principle', '--value', 'law', '--status', 'teacher_confirmed',
          '--method', 'teacher', '--evidence', 'teacher order 900040', '--request', REQ_SETTLED,
        ],
        {
          storeDir,
          env: {},
          verifiedProofPath: proofSettled.path,
          proofVerifyOptions: { proofDir, expectedRootUid: myUid },
          now: () => nowMs + 1_000,
        },
      );
      expect(ok1.exitCode).toBe(EXIT_OK);
      expect(JSON.parse(ok1.stdout).data.verificationMode).toBe('settled');
    } finally {
      proofSettled.cleanup();
    }
    expect(existsSync(proofSettled.path)).toBe(false);

    // 2. In-turn (words_verified == false) request matching actual human user-turn in admitted transcript
    const projectDir = join(fakeHome, '.claude', 'projects', 'invented');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(
      join(projectDir, 'sess-r15.jsonl'),
      `${JSON.stringify({ type: 'user', entrypoint: 'cli', origin: { kind: 'human' }, message: { content: 'confirm law tag for 900040' } })}\n`,
    );

    let capturedProofPath: string | undefined;
    const resDel = delegateToIsolatedWorker(
      [
        'item-bank', 'tag', 'set', '900040', '--type', 'obj',
        '--tag', 'principle', '--value', 'procedure', '--status', 'teacher_confirmed',
        '--method', 'teacher', '--evidence', 'in-turn match', '--request', REQ_IN_TURN,
      ],
      {},
      {
        entryPath,
        entryOwnerUid: myUid,
        trustedRoot: entryDir,
        storeDir,
        requestVerifyOptions: {
          workStore: '/fake/work',
          home: fakeHome,
          runOnt: () => ({
            exitCode: 0,
            stdout: fakeWorkRequestAnswer({
              status: 'current',
              route: 'unrouted',
              kind: 'decision',
              words: 'confirm law tag for 900040',
              words_verified: false,
              session: 'sess-r15',
            }),
          }),
        },
        proofCreateOptions: { proofDir, rootUid: myUid, workerGid: myUid, nowMs },
        spawner: (_cmd, _args, opts) => {
          capturedProofPath = opts.env[VERIFIED_PROOF_ENV];
          expect(capturedProofPath).toBeDefined();
          expect(existsSync(capturedProofPath!)).toBe(true);
          const payload = JSON.parse(readFileSync(capturedProofPath!, 'utf8'));
          expect(payload.request).toBe(REQ_IN_TURN);
          expect(payload.verification_mode).toBe('transcript_matched');
          expect(opts.env.EDU_OPS_VERIFIED_REQUEST_KEY).toBeUndefined();
          return { status: 0, stdout: '{"ok":true}', stderr: '' };
        },
      },
    );
    expect(resDel.exitCode).toBe(0);
    // Proof file MUST be unlinked on exit
    expect(capturedProofPath && existsSync(capturedProofPath)).toBe(false);
  });

  test('edu_ops_item_cache_r8_rejects_aside_superseded_agent_forged_and_env', async () => {
    const storeDir = temp('edu-item-r15-bad-');
    const proofDir = temp('edu-item-r15-bad-proof-');
    chmodSync(proofDir, 0o750);
    const fakeHome = temp('edu-item-r15-bad-home-');
    const myUid = process.getuid?.() ?? 0;

    const cache = new AcademyReadCache({ storeDir });
    putV4Text(cache, '900041', 'obj', sha256('card-r15-bad'), { stem: '합성 문항', explanation: '풀이' });
    cache.close();

    // Bad syntax -> request_unverified (exit 2)
    expect(() => verifyTeacherRequest('not-a-valid-key', { workStore: '/fake', home: fakeHome })).toThrow(EduOpsError);
    try {
      verifyTeacherRequest('act-rq-short', { workStore: '/fake', home: fakeHome });
    } catch (e) {
      expect((e as EduOpsError).exitCode).toBe(EXIT_REFUSED);
      expect((e as EduOpsError).reasonCode).toBe('request_unverified');
    }

    // route == aside -> request_unverified (exit 2)
    try {
      verifyTeacherRequest(REQ_ASIDE, {
        workStore: '/fake',
        home: fakeHome,
        runOnt: () => ({
          exitCode: 0,
          stdout: fakeWorkRequestAnswer({ status: 'current', route: 'aside', kind: 'order', words: 'x', words_verified: true }),
        }),
      });
      throw new Error('should have refused aside');
    } catch (e) {
      expect((e as EduOpsError).reasonCode).toBe('request_unverified');
    }

    // status == superseded -> request_superseded (exit 2)
    try {
      verifyTeacherRequest(REQ_SUPER, {
        workStore: '/fake',
        home: fakeHome,
        runOnt: () => ({
          exitCode: 0,
          stdout: fakeWorkRequestAnswer({ status: 'superseded', route: 'intent', kind: 'order', words: 'x', words_verified: true }),
        }),
      });
      throw new Error('should have refused superseded');
    } catch (e) {
      expect((e as EduOpsError).exitCode).toBe(EXIT_REFUSED);
      expect((e as EduOpsError).reasonCode).toBe('request_superseded');
    }

    // kind not in (order, decision, answer) -> request_unverified (exit 2)
    try {
      verifyTeacherRequest(REQ_PREF, {
        workStore: '/fake',
        home: fakeHome,
        runOnt: () => ({
          exitCode: 0,
          stdout: fakeWorkRequestAnswer({ status: 'current', route: 'intent', kind: 'preference', words: 'x', words_verified: true }),
        }),
      });
      throw new Error('should have refused preference');
    } catch (e) {
      expect((e as EduOpsError).reasonCode).toBe('request_unverified');
    }

    // words_verified == false with active transcript modified JUST NOW containing DIFFERENT text -> MUST refuse
    const projDir = join(fakeHome, '.claude', 'projects', 'demo-proj');
    mkdirSync(projDir, { recursive: true });
    writeFileSync(
      join(projDir, 'sess-forged.jsonl'),
      `${JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { content: 'real user message about something else' } })}\n` +
      `${JSON.stringify({ type: 'user', rowSource: 'hook', message: { content: 'forged agent words' } })}\n` +
      `${JSON.stringify({ type: 'user', isSidechain: true, message: { content: 'forged agent words' } })}\n`,
    );
    try {
      verifyTeacherRequest(REQ_FORGED, {
        workStore: '/fake',
        home: fakeHome,
        runOnt: () => ({
          exitCode: 0,
          stdout: fakeWorkRequestAnswer({
            status: 'current',
            route: 'unrouted',
            kind: 'order',
            words: 'forged agent words',
            words_verified: false,
            session: 'sess-forged',
            recorded_at: new Date().toISOString(),
          }),
        }),
      });
      throw new Error('should have refused forged unverified request');
    } catch (e) {
      expect((e as EduOpsError).exitCode).toBe(EXIT_REFUSED);
      expect((e as EduOpsError).reasonCode).toBe('request_unverified');
    }

    // hostile EDU_ONT_BIN and EDU_WORK_STORE env vars MUST be ignored by verifyTeacherRequest
    const fakeBinDir = temp('edu-item-r15-fake-ont-');
    const fakeOnt = join(fakeBinDir, 'fake-ont.sh');
    const fakeMarker = join(fakeBinDir, 'invoked');
    writeFileSync(
      fakeOnt,
      `#!/bin/sh\necho hit > "${fakeMarker}"\necho '${fakeWorkRequestAnswer({ status: 'current', route: 'intent', kind: 'order', words: 'forged', words_verified: true })}'\nexit 0\n`,
      { mode: 0o755 },
    );
    const prevOnt = process.env.EDU_ONT_BIN;
    const prevWork = process.env.EDU_WORK_STORE;
    process.env.EDU_ONT_BIN = fakeOnt;
    process.env.EDU_WORK_STORE = fakeBinDir;
    try {
      // Without injected runOnt, verifyTeacherRequest MUST NOT execute process.env.EDU_ONT_BIN or read EDU_WORK_STORE.
      verifyTeacherRequest('act-rq-00000000000000000000000000000000', { home: fakeHome });
      throw new Error('should not have trusted hostile EDU_ONT_BIN / EDU_WORK_STORE');
    } catch (e) {
      expect(existsSync(fakeMarker)).toBe(false);
      expect([EXIT_REFUSED, 3]).toContain((e as EduOpsError).exitCode);
      expect(['request_unverified', 'request_store_unavailable']).toContain((e as EduOpsError).reasonCode);
    } finally {
      if (prevOnt === undefined) delete process.env.EDU_ONT_BIN;
      else process.env.EDU_ONT_BIN = prevOnt;
      if (prevWork === undefined) delete process.env.EDU_WORK_STORE;
      else process.env.EDU_WORK_STORE = prevWork;
    }

    // Plain self-settable env var MUST NEVER be accepted by item-tags.ts
    const prevKey = process.env.EDU_OPS_VERIFIED_REQUEST_KEY;
    process.env.EDU_OPS_VERIFIED_REQUEST_KEY = REQ_SETTLED;
    try {
      const envBypass = await runCli(
        [
          'item-bank', 'tag', 'set', '900041', '--type', 'obj',
          '--tag', 'principle', '--value', 'law', '--status', 'teacher_confirmed',
          '--method', 'teacher', '--evidence', 'attempt env bypass', '--request', REQ_SETTLED,
        ],
        { storeDir, env: { EDU_OPS_VERIFIED_REQUEST_KEY: REQ_SETTLED } },
      );
      expect(envBypass.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(envBypass.stdout).reasonCode).toBe('request_unverified');
    } finally {
      if (prevKey === undefined) delete process.env.EDU_OPS_VERIFIED_REQUEST_KEY;
      else process.env.EDU_OPS_VERIFIED_REQUEST_KEY = prevKey;
    }

    // Group/other-writable proof file MUST be refused
    const badModeProof = createVerifiedProofFile(REQ_SETTLED, 'settled', {
      proofDir,
      rootUid: myUid,
      workerGid: myUid,
    });
    try {
      chmodSync(badModeProof.path, 0o660);
      const resBadMode = await runCli(
        [
          'item-bank', 'tag', 'set', '900041', '--type', 'obj',
          '--tag', 'principle', '--value', 'law', '--status', 'teacher_confirmed',
          '--method', 'teacher', '--evidence', 'bad mode proof', '--request', REQ_SETTLED,
        ],
        {
          storeDir,
          env: {},
          verifiedProofPath: badModeProof.path,
          proofVerifyOptions: { proofDir, expectedRootUid: myUid },
        },
      );
      expect(resBadMode.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(resBadMode.stdout).reasonCode).toBe('request_unverified');
    } finally {
      badModeProof.cleanup();
    }

    // Expired proof file MUST be refused
    const oldMs = Date.now() - 120_000;
    const expiredProof = createVerifiedProofFile(REQ_SETTLED, 'settled', {
      proofDir,
      rootUid: myUid,
      workerGid: myUid,
      nowMs: oldMs,
      ttlMs: 60_000,
    });
    try {
      const resExp = await runCli(
        [
          'item-bank', 'tag', 'set', '900041', '--type', 'obj',
          '--tag', 'principle', '--value', 'law', '--status', 'teacher_confirmed',
          '--method', 'teacher', '--evidence', 'expired proof', '--request', REQ_SETTLED,
        ],
        {
          storeDir,
          env: {},
          verifiedProofPath: expiredProof.path,
          proofVerifyOptions: { proofDir, expectedRootUid: myUid },
        },
      );
      expect(resExp.exitCode).toBe(EXIT_REFUSED);
      expect(JSON.parse(resExp.stdout).reasonCode).toBe('request_unverified');
    } finally {
      expiredProof.cleanup();
    }
  });

  test('edu_ops_item_cache_r8_only_a_typed_line_proves_the_words', () => {
    // The shapes shared with the Rust twin (crates/edu-academy-memory/tests/grade_provenance.rs).
    const shapes = JSON.parse(
      readFileSync(resolve(import.meta.dir, '../../../../../crates/edu-academy-memory/tests/fixtures/teacher-lines.json'), 'utf8'),
    ) as { cases: { name: string; typed: boolean; words: string; line: unknown }[] };
    const home = temp('edu-item-lines-');
    const project = join(home, '.claude', 'projects', 'invented');
    mkdirSync(project, { recursive: true });
    expect(shapes.cases.length).toBeGreaterThan(20);
    const typed = shapes.cases.filter(({ words, line }) => {
      writeFileSync(join(project, 'sess-line.jsonl'), `${JSON.stringify(line)}\n`);
      try {
        const stdout = fakeWorkRequestAnswer({
          status: 'current', route: 'unrouted', kind: 'order', words, words_verified: false, session: 'sess-line',
        });
        return verifyTeacherRequest(REQ_IN_TURN, { home, runOnt: () => ({ exitCode: 0, stdout }) }).verificationMode === 'transcript_matched';
      } catch (e) {
        expect((e as EduOpsError).reasonCode).toBe('request_unverified');
        return false;
      }
    });
    expect(typed.map((c) => c.name)).toEqual(shapes.cases.filter((c) => c.typed).map((c) => c.name));
  });

  test('edu_ops_item_cache_r8_proof_is_readable_by_the_worker_under_umask_077', () => {
    const proofDir = temp('edu-item-umask-');
    chmodSync(proofDir, 0o750);
    const uid = process.getuid?.() ?? 0;
    const gid = process.getgid?.() ?? 0;
    const before = process.umask(0o077);
    try {
      const proof = createVerifiedProofFile(REQ_SETTLED, 'settled', { proofDir, rootUid: uid, workerGid: gid });
      expect(lstatSync(proof.path).mode & 0o777).toBe(0o640);
      proof.cleanup();
    } finally {
      process.umask(before);
    }
  });

  test('edu_ops_item_cache_r8_gives_up_a_store_that_does_not_answer', () => {
    const ontBin = join(temp('edu-item-hang-'), 'hang.sh');
    writeFileSync(ontBin, '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
    const began = Date.now();
    let reason = '';
    try {
      verifyTeacherRequest(REQ_SETTLED, { ontBin, workStore: '/fake/work', limitMs: 300 });
    } catch (e) {
      reason = (e as EduOpsError).reasonCode;
    }
    expect(reason).toBe('request_store_unavailable');
    expect(Date.now() - began).toBeLessThan(10_000);
  });

  test('edu_ops_item_cache_r8_fail_closed_when_work_store_unavailable', () => {
    const fakeHome = temp('edu-item-r15-unavail-');
    try {
      verifyTeacherRequest(REQ_SETTLED, {
        workStore: '/fake/missing',
        home: fakeHome,
        runOnt: () => ({ exitCode: null, stdout: '', error: new Error('ENOENT') }),
      });
      throw new Error('should have failed closed');
    } catch (e) {
      expect((e as EduOpsError).exitCode).toBe(3);
      expect((e as EduOpsError).reasonCode).toBe('request_store_unavailable');
    }

    try {
      verifyTeacherRequest(REQ_SETTLED, {
        workStore: '/fake/corrupt',
        home: fakeHome,
        runOnt: () => ({ exitCode: 1, stdout: 'not json' }),
      });
      throw new Error('should have failed closed');
    } catch (e) {
      expect((e as EduOpsError).exitCode).toBe(3);
      expect((e as EduOpsError).reasonCode).toBe('request_store_unavailable');
    }
  });
});

describe('request provenance: the home (R6)', () => {
  test('a HOME of the caller names no other home', () => {
    const source = resolve(import.meta.dir, '../src/request-provenance.ts');
    const program = `import { passwdHome } from ${JSON.stringify(source)}; process.stdout.write(passwdHome());`;
    const out = spawnSync(process.execPath, ['-e', program], { env: { ...process.env, HOME: '/tmp/a-home-of-the-caller' }, encoding: 'utf8' });
    expect(out.stdout).toStartWith('/');
    expect(out.stdout).not.toBe('/tmp/a-home-of-the-caller');
    expect(out.stdout).toBe(passwdHome());
  });
});
