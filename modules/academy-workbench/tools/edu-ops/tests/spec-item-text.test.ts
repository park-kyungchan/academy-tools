import { describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runCli } from '../src/cli.ts';
import { delegateToIsolatedWorker, ITEM_TEXT_LOCK_PATH } from '../src/delegate.ts';
import { consumeVisionFromEnv, createVertexVisionExtractor, parseItemTranscript, sanitizeCachedRecord, type VisionExtractor } from '../src/item-text.ts';
import { EXIT_OK } from '../src/types.ts';

// All keys, texts and answers below are invented.
const ANSWER = 'INVENTED-ANSWER-7731';
const EXPLAIN = 'INVENTED-EXPLANATION-5520';
const uid = process.getuid?.() ?? 0;

/** Card bytes: the extractor is faked, so any bytes stand for a card. */
function syntheticCard(): Uint8Array {
  return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
}

function fakes() {
  const calls = { fetch: [] as string[], transcribe: 0 };
  const itemCardFetch = async (url: string) => {
    calls.fetch.push(url);
    return syntheticCard();
  };
  const visionExtractor = (): VisionExtractor => ({
    model: 'fake-vision',
    async transcribe() {
      calls.transcribe++;
      return { stem: '합성 문제: 사과 8개의 1/4은 몇 개입니까?', choices: ['1개', '2개'], figure: null, answer: ANSWER, explanation: EXPLAIN };
    },
  });
  return { calls, itemCardFetch, visionExtractor };
}

function storeBytes(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => readFileSync(join(e.parentPath ?? (e as unknown as { path: string }).path, e.name)).toString('latin1'))
    .join('');
}

describe('edu_ops_item_bank_text', () => {
  test('a miss transcribes the whole card once into the Tier 0 cache, answer and explanation included; the next read is a local hit', async () => {
    const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-item-text-'));
    const f = fakes();
    const first = await runCli(['item-bank', 'text', '9100001', '9100002', '9100001'], { storeDir, env: {}, itemCardFetch: f.itemCardFetch, visionExtractor: f.visionExtractor });
    expect(first.exitCode).toBe(EXIT_OK);
    const a = JSON.parse(first.stdout);
    expect(a.data.items).toHaveLength(2);
    expect(a.data.items[0].stem).toContain('1/4');
    expect(a.data.items[0].choices).toEqual(['1개', '2개']);
    expect(a.data.items[0].answer).toBe(ANSWER);
    expect(a.data.items[0].explanation).toBe(EXPLAIN);
    expect(a.cache.lmsCalls).toBe(0);
    expect(f.calls.transcribe).toBe(2);
    expect(f.calls.fetch[0]).toBe('https://storage.studyq.net/data/contents/exam/d6-009/d4-10/d2-00/ek-9100001/9100001-examcard-obj.png');
    expect(storeBytes(storeDir)).toContain('item_bank:text:v4:9100001:obj');

    const second = await runCli(['item-bank', 'text', '9100001', '9100002', '--cache-only'], { storeDir, env: {}, itemCardFetch: f.itemCardFetch, visionExtractor: f.visionExtractor });
    const b = JSON.parse(second.stdout);
    expect(b.cache.hit).toBe(true);
    expect(b.cache.source).toBe('local_cache');
    expect(b.data.items[1].answer).toBe(ANSWER);
    expect(f.calls.transcribe).toBe(2);
  });

  test('--cache-only names the misses and sends nothing', async () => {
    const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-item-text-'));
    const f = fakes();
    const out = await runCli(['item-bank', 'text', '9100003', '--cache-only'], { storeDir, env: {}, itemCardFetch: f.itemCardFetch, visionExtractor: f.visionExtractor });
    expect(out.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(out.stdout).data.missingKeys).toEqual(['9100003']);
    expect(f.calls.fetch).toHaveLength(0);
  });

  test('a cached row without an answer (an earlier build) is never read as a hit', () => {
    expect(sanitizeCachedRecord({ stem: '합성 문제', choices: [], figure: null })).toBeNull();
    expect(sanitizeCachedRecord({ stem: '합성 문제', choices: [], figure: null, answer: ANSWER, explanation: '' })?.answer).toBe(ANSWER);
  });
  test('bad keys and types refuse before any request; a miss without a model credential is vision_unavailable', async () => {
    const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-item-text-'));
    const f = fakes();
    const bad = await runCli(['item-bank', 'text', '0123'], { storeDir, env: {}, itemCardFetch: f.itemCardFetch });
    expect(bad.stdout).toContain('item_card_key_invalid');
    const type = await runCli(['item-bank', 'text', '9100004', '--type', 'pdf'], { storeDir, env: {}, itemCardFetch: f.itemCardFetch });
    expect(type.stdout).toContain('item_card_type_invalid');
    const noCred = await runCli(['item-bank', 'text', '9100004'], { storeDir, env: {}, itemCardFetch: f.itemCardFetch });
    expect(noCred.stdout).toContain('vision_unavailable');
    expect(f.calls.fetch).toHaveLength(0);
  });

  test('a model answer of the wrong shape is item_text_transcript_invalid and is not cached', () => {
    expect(() => parseItemTranscript('not json')).toThrow('item_text_transcript_invalid');
    expect(() => parseItemTranscript(JSON.stringify({ stem: '', choices: [], answer: '1' }))).toThrow('item_text_transcript_invalid');
    expect(() => parseItemTranscript(JSON.stringify({ stem: 'x', choices: 'a', answer: '1' }))).toThrow('item_text_transcript_invalid');
    expect(() => parseItemTranscript(JSON.stringify({ stem: 'x', choices: [] }))).toThrow('item_text_transcript_invalid');
    expect(() => parseItemTranscript(JSON.stringify({ stem: 'x', choices: [], answer: ' ' }))).toThrow('item_text_transcript_invalid');
    expect(parseItemTranscript(JSON.stringify({ stem: ' 문제 ', choices: ['가'], figure: '', answer: 6, explanation: '' }))).toEqual({ stem: '문제', choices: ['가'], figure: null, answer: '6', explanation: '' });
    // An explanation the model left out is not read as "no explanation"; a figure note is one line.
    expect(() => parseItemTranscript(JSON.stringify({ stem: 'x', choices: [], answer: '1' }))).toThrow('item_text_transcript_invalid');
    expect(parseItemTranscript(JSON.stringify({ stem: 'x', choices: [], figure: '표\n  그림그래프', answer: '1', explanation: '' })).figure).toBe('표 그림그래프');
  });

  test('a Vertex answer of the wrong shape (HTTP 200) is a per-key transcript error, not a cache error', async () => {
    const shapes = [null, { candidates: [{ content: { parts: { text: 'x' } } }] }, { candidates: [] }];
    for (const shape of shapes) {
      const ex = createVertexVisionExtractor({ token: 'invented-token', project: 'invented-project', fetchImpl: (async () => new Response(JSON.stringify(shape))) as unknown as typeof fetch });
      await expect(ex.transcribe(new Uint8Array([1]))).rejects.toThrow('item_text_transcript_invalid');
    }
  });

  test('the Vertex extractor posts the card to the global endpoint and ignores thought parts', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const ex = createVertexVisionExtractor({
      token: 'invented-token',
      project: 'invented-project',
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, init };
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: JSON.stringify({ stem: 's', choices: [], figure: null, answer: '1', explanation: '' }) }] } }] }));
      }) as unknown as typeof fetch,
    });
    const t = await ex.transcribe(new Uint8Array([1]));
    expect(t.stem).toBe('s');
    expect(seen!.url).toBe('https://aiplatform.googleapis.com/v1/projects/invented-project/locations/global/publishers/google/models/gemini-helium:generateContent');
    expect((seen!.init.headers as Record<string, string>).authorization).toBe('Bearer invented-token');
  });

  test('the worker takes the Vertex token out of its environment', () => {
    const env: Record<string, string | undefined> = { EDU_OPS_VERTEX_TOKEN: 'invented-token', EDU_OPS_VERTEX_PROJECT: 'invented-project' };
    expect(consumeVisionFromEnv(env)).toEqual({ token: 'invented-token', project: 'invented-project' });
    expect('EDU_OPS_VERTEX_TOKEN' in env).toBe(false);
  });

  test('root delegation: item-bank text gets the Vertex token only, never the LMS pair, and its own lock', () => {
    const dir = mkdtempSync(join(tmpdir(), 'edu-ops-entry-'));
    const entry = join(dir, 'edu-ops.mjs');
    writeFileSync(entry, '// synthetic worker\n');
    chmodSync(entry, 0o644);
    let seen: { args: readonly string[]; env: Record<string, string> } | null = null;
    const base = {
      entryPath: entry,
      entryOwnerUid: uid,
      trustedRoot: dirname(entry),
      credentialPaths: { secretEnvPath: join(dir, 'absent'), identityPath: join(dir, 'absent'), expectedOwnerUid: uid },
      visionGrant: () => ({ token: 'invented-token', project: 'invented-project' }),
      spawner: (_c: string, args: readonly string[], opts: { env: Record<string, string> }) => {
        seen = { args, env: opts.env };
        launches.push(args.includes('--cache-only') ? 'local' : 'live');
        return { status: 0, stdout: JSON.stringify({ ok: true, data: { items: [], ...(warm ? {} : { missingKeys: ['9100001'] }) } }), stderr: '', error: undefined };
      },
    };
    const launches: string[] = [];
    let warm = false;
    let grants = 0;
    const counted = { ...base, visionGrant: () => { grants++; return base.visionGrant(); } };
    expect(delegateToIsolatedWorker(['item-bank', 'text', '9100001'], { DC_ACADEMY_HTTP_PASSWORD: 'x', DC_ACADEMY_HTTP_USERNAME: 'y' }, counted).exitCode).toBe(0);
    expect(launches).toEqual(['local', 'live']);
    expect(grants).toBe(1);
    expect(seen!.env.EDU_OPS_VERTEX_TOKEN).toBe('invented-token');
    expect(seen!.env.EDU_OPS_VERTEX_PROJECT).toBe('invented-project');
    expect(seen!.env.DC_ACADEMY_HTTP_PASSWORD).toBeUndefined();
    expect(seen!.args).toContain(ITEM_TEXT_LOCK_PATH);
    expect(seen!.args.join(' ')).not.toContain('invented-token');
    // A warm read asks the cache once and never asks for a token.
    warm = true;
    launches.length = 0;
    delegateToIsolatedWorker(['item-bank', 'text', '9100001'], {}, counted);
    expect(launches).toEqual(['local']);
    expect(grants).toBe(1);
    expect(seen!.env.EDU_OPS_VERTEX_TOKEN).toBeUndefined();
    // A warm read in --format table is rendered from the JSON of the cache read: no grant.
    const table = delegateToIsolatedWorker(['item-bank', 'text', '9100001', '--format', 'table'], {}, counted);
    expect(table.stdout).toContain('# edu-ops');
    expect(grants).toBe(1);
    expect(seen!.args).not.toContain('table');
    // A bad type or key refuses before any launch or grant, with --fresh too.
    launches.length = 0;
    expect(() => delegateToIsolatedWorker(['item-bank', 'text', '9100001', '--fresh', '--type', 'pdf'], {}, counted)).toThrow('item_card_type_invalid');
    expect(() => delegateToIsolatedWorker(['item-bank', 'text', '--fresh', '0123'], {}, counted)).toThrow('item_card_key_invalid');
    expect(launches).toEqual([]);
    expect(grants).toBe(1);
    // --cache-only needs no grant at all.
    delegateToIsolatedWorker(['item-bank', 'text', '9100001', '--cache-only'], {}, { ...base, visionGrant: () => { throw new Error('no grant'); } });
    expect(seen!.env.EDU_OPS_VERTEX_TOKEN).toBeUndefined();
  });

  test('a mixed batch keeps the good keys, lists the bad ones in input order; a refused model credential stops the call with exit 3', async () => {
    const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-item-text-'));
    const f = fakes();
    const { EduOpsError } = await import('../src/types.ts');
    const fetchCard = async (url: string) => {
      if (url.includes('9100007')) throw new EduOpsError(2, 'no_data', 'item_card_not_found', ['storage'], 'x');
      return f.itemCardFetch(url);
    };
    const mixed = await runCli(['item-bank', 'text', '9100007', '9100008'], { storeDir, env: {}, itemCardFetch: fetchCard, visionExtractor: f.visionExtractor });
    const m = JSON.parse(mixed.stdout);
    expect(mixed.exitCode).toBe(EXIT_OK);
    expect(m.data.items.map((i: { lectureKey: string }) => i.lectureKey)).toEqual(['9100008']);
    expect(m.data.failures).toEqual([{ lectureKey: '9100007', reasonCode: 'item_card_not_found' }]);

    let calls = 0;
    const refused = (): VisionExtractor => ({
      model: 'fake-vision',
      async transcribe() { calls++; throw new EduOpsError(3, 'permission_block', 'vision_auth_refused', ['vision'], 'x'); },
    });
    // The first key's card arrives at once; the others arrive after its 401: none of them reaches the model.
    const slowFetch = async (url: string) => {
      if (!url.includes('9200000')) await new Promise((r) => setTimeout(r, 30));
      return syntheticCard();
    };
    const keys = Array.from({ length: 20 }, (_, i) => String(9200000 + i));
    const stop = await runCli(['item-bank', 'text', ...keys], { storeDir, env: {}, itemCardFetch: slowFetch, visionExtractor: refused });
    expect(stop.exitCode).toBe(3);
    expect(stop.stdout).toContain('vision_auth_refused');
    expect(calls).toBe(1);
  });

  test('--fresh with --cache-only refuses; a different --type is a different cache entry', async () => {
    const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-item-text-'));
    const f = fakes();
    const both = await runCli(['item-bank', 'text', '9100009', '--fresh', '--cache-only'], { storeDir, env: {} });
    expect(both.stdout).toContain('fresh_cache_only_conflict');
    await runCli(['item-bank', 'text', '9100009'], { storeDir, env: {}, itemCardFetch: f.itemCardFetch, visionExtractor: f.visionExtractor });
    const sbj = await runCli(['item-bank', 'text', '9100009', '--type', 'sbj', '--cache-only'], { storeDir, env: {} });
    expect(JSON.parse(sbj.stdout).data.missingKeys).toEqual(['9100009']);
    await runCli(['item-bank', 'text', '9100009', '--fresh'], { storeDir, env: {}, itemCardFetch: f.itemCardFetch, visionExtractor: f.visionExtractor });
    expect(f.calls.transcribe).toBe(2);
  });

  test('strict root flags, table keeps misses, no write after a fatal error', async () => {
    const { delegateToIsolatedWorker: delegate } = await import('../src/delegate.ts');
    const dir = mkdtempSync(join(tmpdir(), 'edu-ops-entry-'));
    const entry = join(dir, 'edu-ops.mjs');
    writeFileSync(entry, '// synthetic worker\n');
    chmodSync(entry, 0o644);
    let launched = 0, granted = 0;
    const opts = {
      entryPath: entry, entryOwnerUid: uid, trustedRoot: dirname(entry),
      visionGrant: () => { granted++; return { token: 't', project: 'invented-project' }; },
      spawner: () => { launched++; return { status: 0, stdout: '{"ok":true,"data":{"items":[]}}', stderr: '', error: undefined }; },
    };
    expect(() => delegate(['item-bank', 'text', '9100001', '--format', 'yaml'], {}, opts)).toThrow('format_invalid');
    expect(() => delegate(['item-bank', 'text', '9100001', '--fresh', '--unknown'], {}, opts)).toThrow('unknown_flag');
    expect(() => delegate(['item-bank', 'text', '9100001', '--with-answer'], {}, opts)).toThrow('unknown_flag');
    expect(() => delegate(['item-bank', 'text', '9100001', '--type'], {}, opts)).toThrow('missing_flag_value');
    expect(launched + granted).toBe(0);

    const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-item-text-'));
    const table = await runCli(['item-bank', 'text', '9100012', '--cache-only', '--format', 'table'], { storeDir, env: {} });
    expect(table.stdout).toContain('missingKeys');
    expect(table.stdout).toContain('9100012');

    const { EduOpsError } = await import('../src/types.ts');
    // Key A's model answer arrives after key B's 401: A is not written to the cache.
    let order = 0;
    const ordered = (): VisionExtractor => ({
      model: 'fake-vision',
      async transcribe() {
        if (order++ === 0) { await new Promise((r) => setTimeout(r, 40)); return { stem: '합성 문제 A', choices: [], figure: null, answer: ANSWER, explanation: '' }; }
        throw new EduOpsError(3, 'permission_block', 'vision_auth_refused', ['vision'], 'x');
      },
    });
    const late = await runCli(['item-bank', 'text', '9100014', '9100015'], { storeDir, env: {}, itemCardFetch: async () => syntheticCard(), visionExtractor: ordered });
    expect(late.exitCode).toBe(3);
    const after = await runCli(['item-bank', 'text', '9100014', '--cache-only'], { storeDir, env: {} });
    expect(JSON.parse(after.stdout).data.missingKeys).toEqual(['9100014']);
  });

  test('root reads flags as the worker: --format table wins over --json, a repeated flag keeps its last value; a table lists every key whole', async () => {
    const { delegateToIsolatedWorker: delegate } = await import('../src/delegate.ts');
    const dir = mkdtempSync(join(tmpdir(), 'edu-ops-entry-'));
    const entry = join(dir, 'edu-ops.mjs');
    writeFileSync(entry, '// synthetic worker\n');
    chmodSync(entry, 0o644);
    let launched = 0;
    const opts = {
      entryPath: entry, entryOwnerUid: uid, trustedRoot: dirname(entry),
      visionGrant: () => ({ token: 't', project: 'invented-project' }),
      spawner: () => { launched++; return { status: 0, stdout: '{"ok":true,"command":"item-bank text","data":{"items":[{"lectureKey":"9100001"}]}}', stderr: '', error: undefined }; },
    };
    expect(() => delegate(['item-bank', 'text', '0123', '--cache-only'], {}, opts)).toThrow('item_card_key_invalid');
    expect(launched).toBe(0);
    const both = delegate(['item-bank', 'text', '9100001', '--format', 'table', '--json'], {}, opts);
    expect(both.stdout.startsWith('# edu-ops')).toBe(true);
    expect(delegate(['item-bank', 'text', '9100001', '--cache-only', '--format', 'yaml', '--format', 'table'], {}, opts).exitCode).toBe(0);
    expect(() => delegate(['item-bank', 'text', '9100001', '--cache-only', '--format', 'table', '--format', 'yaml'], {}, opts)).toThrow('format_invalid');
    const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-item-text-'));
    const worker = await runCli(['item-bank', 'text', '9100001', '--cache-only', '--format', 'yaml', '--format', 'table'], { storeDir, env: {} });
    expect(worker.stdout.startsWith('# edu-ops')).toBe(true);

    const keys = Array.from({ length: 13 }, (_, i) => String(9100100 + i));
    const table = await runCli(['item-bank', 'text', ...keys, '--cache-only', '--format', 'table'], { storeDir, env: {} });
    for (const k of keys) expect(table.stdout).toContain('| ' + k + ' |');
    const { formatCliOutput } = await import('../src/format.ts');
    const mixed = formatCliOutput({ ok: true, command: 'item-bank text', data: { items: [{ lectureKey: '9100001' }], failures: [
      { lectureKey: '9100002', reasonCode: 'item_card_not_found' }, { lectureKey: '9100003', reasonCode: 'item_card_not_found' },
    ] } } as never, 'table');
    expect(mixed).toContain('| 9100003 | item_card_not_found |');
  });

  test('round 7: no write after a fatal error seen in the same tick; a body that fails after HTTP 200 stops the call', async () => {
    const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-item-text-'));
    const { EduOpsError } = await import('../src/types.ts');
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let n = 0;
    const racing = (): VisionExtractor => ({
      model: 'fake-vision',
      async transcribe() {
        const mine = n++;
        await gate;
        if (mine === 0) throw new EduOpsError(3, 'permission_block', 'vision_auth_refused', ['vision'], 'x');
        return { stem: '합성 문제', choices: [], figure: null, answer: ANSWER, explanation: '' };
      },
    });
    setTimeout(() => release(), 20);
    const out = await runCli(['item-bank', 'text', '9100301', '9100302'], { storeDir, env: {}, itemCardFetch: async () => syntheticCard(), visionExtractor: racing });
    expect(out.exitCode).toBe(3);
    expect(out.stdout).toContain('vision_auth_refused');
    expect(storeBytes(storeDir)).not.toContain(ANSWER);

    const broken = new ReadableStream({ start(c) { c.error(new Error('reset')); } });
    const ex = createVertexVisionExtractor({ token: 'invented-token', project: 'invented-project', fetchImpl: (async () => new Response(broken, { status: 200 })) as unknown as typeof fetch });
    await expect(ex.transcribe(new Uint8Array([1]))).rejects.toThrow('vision_unreachable');
  });

  test('round 7: no --store-dir; root refuses as the worker does, before any launch; gcloud is a root-owned file only', async () => {
    const { delegateToIsolatedWorker: delegate, qualifyGcloud } = await import('../src/delegate.ts');
    const dir = mkdtempSync(join(tmpdir(), 'edu-ops-entry-'));
    const entry = join(dir, 'edu-ops.mjs');
    writeFileSync(entry, '// synthetic worker\n');
    chmodSync(entry, 0o644);
    let launched = 0;
    const opts = {
      entryPath: entry, entryOwnerUid: uid, trustedRoot: dirname(entry),
      visionGrant: () => ({ token: 't', project: 'invented-project' }),
      spawner: () => { launched++; return { status: 0, stdout: '{"ok":true,"data":{"items":[]}}', stderr: '', error: undefined }; },
    };
    expect(() => delegate(['item-bank', 'text', '9100001', '--store-dir', dir], {}, opts)).toThrow('unknown_flag');
    expect(() => delegate(['item-bank', 'text', '9100001', '--fresh=true'], {}, opts)).toThrow('boolean_flag_takes_no_value');
    expect(() => delegate(['item-bank', 'text', '9100001', '--fresh', '--cache-only'], {}, opts)).toThrow('fresh_cache_only_conflict');
    expect(launched).toBe(0);
    const worker = await runCli(['item-bank', 'text', '9100001', '--fresh=true'], { storeDir: dir, env: {} });
    expect(worker.stdout).toContain('boolean_flag_takes_no_value');
    const own = mkdtempSync(join(tmpdir(), 'edu-ops-store-'));
    const named = await runCli(['item-bank', 'text', '9100001', '--cache-only', '--store-dir', own], { env: {} });
    expect(named.stdout).toContain('unknown_flag');
    expect(readdirSync(own)).toEqual([]);

    const sdk = mkdtempSync(join(tmpdir(), 'edu-ops-sdk-'));
    chmodSync(sdk, 0o755);
    const g = join(sdk, 'gcloud');
    writeFileSync(g, '#!/bin/sh\n');
    chmodSync(g, 0o755);
    expect(qualifyGcloud([join(sdk, 'absent'), g], uid)).toBe(g);
    chmodSync(g, 0o777);
    expect(qualifyGcloud([g], uid)).toBeNull();
    chmodSync(g, 0o755);
    chmodSync(sdk, 0o777);
    expect(qualifyGcloud([g], uid)).toBeNull();
    expect(qualifyGcloud([g], uid + 1)).toBeNull();
  });

  test('round 8: a cache write error in one key stops the sibling key of the same tick from writing', async () => {
    const { readItemText } = await import('../src/item-text.ts');
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const writes: string[] = [];
    let puts = 0;
    const fakeStoreDir = mkdtempSync(join(tmpdir(), 'edu-ops-r8-mock-'));
    const cache = {
      storeDir: fakeStoreDir,
      getEnvelope: () => null,
      getActiveItemCard: () => null,
      recordItemCard: () => ({ inserted: true, superseded: 0 }),
      putEnvelope: (e: { cacheKey: string }) => { if (puts++ === 0) throw new Error('disk full'); writes.push(e.cacheKey); },
    } as never;
    const extractor = (): VisionExtractor => ({
      model: 'fake-vision',
      async transcribe() { await gate; return { stem: '합성 문제', choices: [], figure: null, answer: ANSWER, explanation: '' }; },
    });
    setTimeout(() => release(), 20);
    await expect(readItemText({ cache, fetchCard: async () => syntheticCard(), extractor }, { keys: ['9100401', '9100402'] })).rejects.toThrow('item_text_cache_write_failed');
    expect(writes).toEqual([]);

    // Non-EduOpsError from recordItemCard (before vision) is fatal item_text_cache_write_failed and aborts sibling key.
    let cardWrites = 0;
    let visionCalls = 0;
    const preWrites: string[] = [];
    const preCache = {
      storeDir: mkdtempSync(join(tmpdir(), 'edu-ops-r8-pre-')),
      getEnvelope: () => null,
      getActiveItemCard: () => null,
      recordItemCard: () => { if (cardWrites++ === 0) throw new Error('SQLITE_FULL'); return { inserted: true, superseded: 0 }; },
      putEnvelope: (e: { cacheKey: string }) => { preWrites.push(e.cacheKey); },
    } as never;
    const preExtractor = (): VisionExtractor => ({
      model: 'fake-vision',
      async transcribe() { visionCalls++; return { stem: '합성 문제', choices: [], figure: null, answer: ANSWER, explanation: '' }; },
    });
    await expect(readItemText({ cache: preCache, fetchCard: async () => syntheticCard(), extractor: preExtractor }, { keys: ['9100403', '9100404'] })).rejects.toThrow('item_text_cache_write_failed');
    expect(visionCalls).toBe(0);
    expect(preWrites).toEqual([]);
  });
});

describe('edu_ops_item_cache_r3_split_429_5xx_per_key_and_throttle', () => {
  test('edu_ops_item_cache_r3_split_429_5xx_per_key_and_throttle', async () => {
    const { ITEM_TEXT_PROMPT, readItemText } = await import('../src/item-text.ts');
    const { AcademyReadCache } = await import('../src/cache.ts');
    // Prompt covers both elementary and middle-school math.
    expect(ITEM_TEXT_PROMPT).toMatch(/elementary/i);
    expect(ITEM_TEXT_PROMPT).toMatch(/middle/i);

    // HTTP 429 -> vision_rate_limited; HTTP 503 -> vision_server_error; neither emits vision_busy.
    const ex429 = createVertexVisionExtractor({
      token: 'invented-token',
      project: 'invented-project',
      fetchImpl: (async () => new Response('rate limit', { status: 429, headers: { 'retry-after': '2' } })) as unknown as typeof fetch,
    });
    await expect(ex429.transcribe(syntheticCard())).rejects.toThrow('vision_rate_limited');

    const ex503 = createVertexVisionExtractor({
      token: 'invented-token',
      project: 'invented-project',
      fetchImpl: (async () => new Response('server err', { status: 503 })) as unknown as typeof fetch,
    });
    await expect(ex503.transcribe(syntheticCard())).rejects.toThrow('vision_server_error');

    // Concurrency throttles monotonically 8 -> 2 -> 1 upon 429 responses.
    const storeDir = mkdtempSync(join(tmpdir(), 'edu-ops-r3-'));
    const cache = new AcademyReadCache({ storeDir });
    const { EduOpsError } = await import('../src/types.ts');
    let activeAfterFirst429 = 0;
    let peakAfterFirst429 = 0;
    let activeAfterSecond429 = 0;
    let peakAfterSecond429 = 0;
    let seen429 = 0;
    let callIdx = 0;
    const keys = Array.from({ length: 10 }, (_, i) => String(9300001 + i));
    const res = await readItemText(
      {
        cache,
        fetchCard: async () => syntheticCard(),
        sleep: async () => {},
        random: () => 0.5,
        extractor: () => ({
          model: 'fake-vision',
          async transcribe() {
            const mine = callIdx++;
            // Count only calls that ENTER transcribe() after a 429 has already throttled the gate,
            // avoiding scheduling races with calls already admitted during the initial 8-wide wave.
            const afterFirst = seen429 >= 1;
            const afterSecond = seen429 >= 2;
            if (afterFirst) {
              activeAfterFirst429++;
              if (activeAfterFirst429 > peakAfterFirst429) peakAfterFirst429 = activeAfterFirst429;
            }
            if (afterSecond) {
              activeAfterSecond429++;
              if (activeAfterSecond429 > peakAfterSecond429) peakAfterSecond429 = activeAfterSecond429;
            }
            await new Promise((r) => setTimeout(r, 10));
            try {
              if (mine === 0 || mine === 1) {
                seen429++;
                throw new EduOpsError(3, 'system_error', 'vision_rate_limited', ['vision'], 'retry');
              }
              return { stem: `합성 ${mine}`, choices: [], figure: null, answer: ANSWER, explanation: '' };
            } finally {
              if (afterFirst) activeAfterFirst429--;
              if (afterSecond) activeAfterSecond429--;
            }
          },
        }),
      },
      { keys },
    );
    cache.close();
    expect(res.data.totalCount).toBe(10);
    expect(peakAfterFirst429).toBeLessThanOrEqual(2);
    expect(peakAfterSecond429).toBeLessThanOrEqual(1);
  });
});

describe('edu_ops_item_cache_r4_retry_budget_35s_and_partial_success', () => {
  test('edu_ops_item_cache_r4_retry_budget_35s_and_partial_success', async () => {
    const { readItemText, VisionRetryError } = await import('../src/item-text.ts');
    const { AcademyReadCache } = await import('../src/cache.ts');
    const { EduOpsError } = await import('../src/types.ts');

    // Partial success: 1 key hits 503 four times (exhausts 3 retries with 1s/2s/4s backoff), 1 key succeeds -> exit 0 + failures[].
    const cache2 = new AcademyReadCache({ storeDir: mkdtempSync(join(tmpdir(), 'edu-ops-r4-p-')) });
    let failCount = 0;
    const sleeps2: number[] = [];
    const mixed = await readItemText(
      {
        cache: cache2,
        fetchCard: async (url: string) => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, url.includes('9400001') ? 1 : 2]),
        sleep: async (ms: number) => { sleeps2.push(ms); },
        random: () => 1,
        extractor: () => ({
          model: 'fake-vision',
          async transcribe(png: Uint8Array) {
            if (png[8] === 1) {
              failCount++;
              throw new EduOpsError(3, 'system_error', 'vision_server_error', ['vision'], 'retry');
            }
            return { stem: '합성 성공', choices: [], figure: null, answer: ANSWER, explanation: '' };
          },
        }),
      },
      { keys: ['9400001', '9400002'] },
    );
    expect(failCount).toBe(4); // 1 initial + 3 retries
    expect(sleeps2).toEqual([1000, 2000, 4000]);
    expect(mixed.data.items).toHaveLength(1);
    expect(mixed.data.failures).toEqual([{ lectureKey: '9400001', reasonCode: 'vision_server_error' }]);
    cache2.close();

    // Non-numeric or over-budget Retry-After fails that key immediately with 0 sleep.
    const cacheRA = new AcademyReadCache({ storeDir: mkdtempSync(join(tmpdir(), 'edu-ops-r4-ra-')) });
    const raSleeps: number[] = [];
    await expect(
      readItemText(
        {
          cache: cacheRA,
          fetchCard: async () => syntheticCard(),
          sleep: async (ms: number) => { raSleeps.push(ms); },
          retryBudgetMs: 35_000,
          extractor: () => ({
            model: 'fake-vision',
            async transcribe() {
              throw new VisionRetryError('vision_rate_limited', 'HTTP 429', 60);
            },
          }),
        },
        { keys: ['9400010'] },
      ),
    ).rejects.toThrow('item_text_all_failed');
    expect(raSleeps).toEqual([]);
    cacheRA.close();

    // 35s retry budget caps sleep and returns item_text_all_failed (exit 3) when 0 keys succeed.
    const cache3 = new AcademyReadCache({ storeDir: mkdtempSync(join(tmpdir(), 'edu-ops-r4-b-')) });
    const sleeps3: number[] = [];
    await expect(
      readItemText(
        {
          cache: cache3,
          fetchCard: async () => syntheticCard(),
          sleep: async (ms: number) => { sleeps3.push(ms); },
          random: () => 1,
          retryBudgetMs: 3500,
          extractor: () => ({
            model: 'fake-vision',
            async transcribe() {
              throw new EduOpsError(3, 'system_error', 'vision_server_error', ['vision'], 'retry');
            },
          }),
        },
        { keys: ['9400003'] },
      ),
    ).rejects.toThrow('item_text_all_failed');
    expect(sleeps3.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3500);
    cache3.close();
  });
});
