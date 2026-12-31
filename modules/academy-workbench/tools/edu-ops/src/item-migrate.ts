import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import type { AcademyReadCache } from './cache.ts';
import { ITEM_CARD_TYPES, type ItemCardType } from './item-bank.ts';
import { persistCardPngAtomic, resolveCanonicalCardState, sha256Hex, validatePngBytes } from './item-card.ts';
import { recomputeRuleTags } from './item-tags.ts';
import { KEY_DIGITS, refuse, type CacheMeta } from './types.ts';

/**
 * Safe, idempotent migration of a legacy single-unit item-index directory or archive
 * (specs/edu-ops/item-cache-and-routing.md R9–R10).
 * Never copies `urls.tsv`, never deletes source files, never reads unverified backups.
 */
const MAX_MANIFEST_AGE_MS = 24 * 3600_000;
const SHA256_LINE_RE = /^([0-9a-f]{64})  (.+)$/;
const SHA256_BIN_LINE_RE = /^([0-9a-f]{64}) \*(.+)$/;

export const LEGACY_PRINCIPLE_MAP: Readonly<
  Record<string, readonly { value: string; status: 'agent_read' | 'unconfirmed' }[]>
> = Object.freeze({
  '계산법칙': Object.freeze([{ value: 'law', status: 'agent_read' as const }]),
  '계산법칙(후보)': Object.freeze([{ value: 'law', status: 'unconfirmed' as const }]),
  '수직선': Object.freeze([{ value: 'number_line', status: 'agent_read' as const }]),
  '뺄셈→덧셈': Object.freeze([{ value: 'subtract_to_add', status: 'agent_read' as const }]),
  '계산법칙·과정서술': Object.freeze([
    { value: 'law', status: 'agent_read' as const },
    { value: 'procedure', status: 'agent_read' as const },
  ]),
  '계산법칙·과정빈칸': Object.freeze([
    { value: 'law', status: 'agent_read' as const },
    { value: 'procedure', status: 'agent_read' as const },
  ]),
});

export function verifyBackupManifest(
  manifestPath: string,
  sourceArchiveName?: string,
  nowMs: number = Date.now(),
): { verifiedFiles: number; manifestPath: string } {
  const fail = (msg: string): never =>
    refuse('invalid_input', 'backup_unverified', ['--backup-manifest'], msg);

  let st;
  try {
    st = lstatSync(manifestPath);
  } catch {
    return fail('Backup manifest file is missing or unreadable.');
  }
  if (!st.isFile() || st.isSymbolicLink()) {
    return fail('Backup manifest must be a regular non-symlink file.');
  }
  if (nowMs - st.mtimeMs > MAX_MANIFEST_AGE_MS) {
    return fail('Backup manifest is older than 24 hours.');
  }

  let content: string;
  try {
    content = readFileSync(manifestPath, 'utf8');
  } catch {
    return fail('Backup manifest could not be read.');
  }
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return fail('Backup manifest is empty.');
  }

  const manifestDir = dirname(manifestPath);
  const seenBasenames = new Set<string>();
  let verifiedFiles = 0;

  for (const line of lines) {
    const m = SHA256_LINE_RE.exec(line) ?? SHA256_BIN_LINE_RE.exec(line);
    if (!m) {
      return fail('Backup manifest contains a malformed SHA-256 entry.');
    }
    const expectedHash = m[1]!;
    const rawRel = m[2]!;
    if (isAbsolute(rawRel) || rawRel.includes('\0') || normalize(rawRel).startsWith('..') || rawRel.includes('/../')) {
      return fail('Backup manifest entry path is unsafe.');
    }
    const fullPath = join(manifestDir, rawRel);
    let entryStat;
    try {
      entryStat = lstatSync(fullPath);
    } catch {
      return fail(`Backup manifest references a missing file: ${basename(rawRel)}.`);
    }
    if (!entryStat.isFile() || entryStat.isSymbolicLink()) {
      return fail(`Backup manifest entry must be a regular non-symlink file: ${basename(rawRel)}.`);
    }
    const actualHash = createHash('sha256').update(readFileSync(fullPath)).digest('hex');
    if (actualHash !== expectedHash) {
      return fail(`SHA-256 mismatch for backup file: ${basename(rawRel)}.`);
    }
    seenBasenames.add(basename(rawRel));
    verifiedFiles++;
  }

  if (!seenBasenames.has('edu-ops-cache.sqlite')) {
    return fail('Backup manifest must list and verify edu-ops-cache.sqlite.');
  }
  const namedArchive = sourceArchiveName ? basename(sourceArchiveName) : null;
  const hasArchive =
    seenBasenames.has('item-index.tgz') ||
    (namedArchive !== null && seenBasenames.has(namedArchive));
  if (!hasArchive) {
    return fail('Backup manifest must list and verify item-index.tgz or the named source archive.');
  }

  return { verifiedFiles, manifestPath };
}

function isArchivePath(p: string): boolean {
  return /\.(?:tgz|tar\.gz|tar)$/i.test(p);
}

function safeExtractArchive(archivePath: string, destDir: string): void {
  const list = spawnSync('tar', ['-tzvf', archivePath], { encoding: 'utf8' });
  if (list.status !== 0) {
    // Fallback for plain uncompressed .tar
    const plain = spawnSync('tar', ['-tvf', archivePath], { encoding: 'utf8' });
    if (plain.status !== 0) {
      refuse('invalid_input', 'legacy_input_unsafe', ['--from'], 'Archive could not be listed safely.');
    }
    for (const line of plain.stdout.split(/\r?\n/).filter(Boolean)) {
      validateTarListingLine(line);
    }
    const ext = spawnSync('tar', ['--no-same-owner', '--no-same-permissions', '-xf', archivePath, '-C', destDir], { encoding: 'utf8' });
    if (ext.status !== 0) {
      refuse('invalid_input', 'legacy_input_unsafe', ['--from'], 'Archive extraction failed.');
    }
    return;
  }
  for (const line of list.stdout.split(/\r?\n/).filter(Boolean)) {
    validateTarListingLine(line);
  }
  const ext = spawnSync('tar', ['--no-same-owner', '--no-same-permissions', '-xzf', archivePath, '-C', destDir], { encoding: 'utf8' });
  if (ext.status !== 0) {
    refuse('invalid_input', 'legacy_input_unsafe', ['--from'], 'Archive extraction failed.');
  }
}

function validateTarListingLine(line: string): void {
  const typeChar = line[0];
  // Allow only regular files ('-') and directories ('d'). Reject symlinks, hardlinks, devices, FIFOs.
  if (typeChar !== '-' && typeChar !== 'd') {
    refuse('invalid_input', 'legacy_input_unsafe', ['--from'], 'Archive contains a symlink or non-regular entry.');
  }
  // Parse the full path field after the timestamp column of `tar -tvf` so spaces in member paths cannot hide `..`.
  const match = /^\S+\s+\S+\s+\d+\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?\s+(.+)$/.exec(line);
  const entryPath = match ? match[1]! : '';
  if (!entryPath || entryPath.includes(' -> ') || isAbsolute(entryPath) || entryPath.split('/').includes('..')) {
    refuse('invalid_input', 'legacy_input_unsafe', ['--from'], 'Archive contains an unsafe path.');
  }
}

function resolveVariant(row: Record<string, unknown>): ItemCardType {
  const raw = String(row.variant ?? row.selType ?? row.type ?? 'obj').trim().toLowerCase();
  if ((ITEM_CARD_TYPES as readonly string[]).includes(raw)) return raw as ItemCardType;
  return 'obj';
}

export function migrateLegacyIndex(
  cache: AcademyReadCache,
  options: { from: string; backupManifest: string; nowMs?: number },
): { data: Record<string, unknown>; cache: CacheMeta } {
  const started = performance.now();
  const nowMs = options.nowMs ?? cache.nowMs();
  const nowIso = new Date(nowMs).toISOString();

  if (!options.from || !options.backupManifest) {
    refuse('invalid_input', 'invalid_input', ['migrate-legacy'], 'Pass both --from and --backup-manifest.');
  }
  verifyBackupManifest(options.backupManifest, options.from, nowMs);

  let fromStat;
  try {
    fromStat = lstatSync(options.from);
  } catch {
    refuse('invalid_input', 'legacy_input_unsafe', ['--from'], 'Legacy source path is missing or unreadable.');
  }
  if (fromStat.isSymbolicLink()) {
    refuse('invalid_input', 'legacy_input_unsafe', ['--from'], 'Legacy source path must not be a symlink.');
  }

  let tempExtractDir: string | null = null;
  let rootDir: string;
  if (fromStat.isFile() && isArchivePath(options.from)) {
    tempExtractDir = mkdtempSync(join(tmpdir(), 'edu-ops-legacy-'));
    safeExtractArchive(options.from, tempExtractDir);
    rootDir = tempExtractDir;
  } else if (fromStat.isDirectory()) {
    rootDir = options.from;
  } else {
    refuse('invalid_input', 'legacy_input_unsafe', ['--from'], 'Legacy source must be a directory or .tgz archive.');
  }

  try {
    const indexPath = join(rootDir, 'index.jsonl');
    let indexStat;
    try {
      indexStat = lstatSync(indexPath);
    } catch {
      refuse('invalid_input', 'legacy_input_unsafe', ['index.jsonl'], 'Legacy source lacks index.jsonl.');
    }
    if (!indexStat.isFile() || indexStat.isSymbolicLink()) {
      refuse('invalid_input', 'legacy_input_unsafe', ['index.jsonl'], 'index.jsonl must be a regular non-symlink file.');
    }

    // Phase 1: validate ALL card PNGs and ALL index.jsonl lines BEFORE writing any PNG or SQLite row.
    const cardsDir = join(rootDir, 'cards');
    const resolvedRoot = resolve(rootDir);
    const cardShaByKey = new Map<string, string>();
    const pendingCards: Array<{ key: string; variant: ItemCardType; bytes: Uint8Array; sha256: string }> = [];

    if (existsSync(cardsDir)) {
      const cardsDirStat = lstatSync(cardsDir);
      if (!cardsDirStat.isDirectory() || cardsDirStat.isSymbolicLink()) {
        refuse('invalid_input', 'legacy_input_unsafe', ['cards'], 'Legacy cards directory must not be a symlink.');
      }
      for (const entry of readdirSync(cardsDir).sort()) {
        const full = join(cardsDir, entry);
        const st = lstatSync(full);
        if (!st.isFile() || st.isSymbolicLink()) {
          refuse('invalid_input', 'legacy_input_unsafe', ['cards', entry], 'Legacy card entry must be a regular non-symlink file.');
        }
        const m = /^([1-9][0-9]{0,8})(?:-(obj|sbj|des))?\.png$/.exec(entry);
        if (!m) continue;
        const key = m[1]!;
        const variant = (m[2] ?? 'obj') as ItemCardType;
        const bytes = new Uint8Array(readFileSync(full));
        validatePngBytes(bytes);
        const sha256 = sha256Hex(bytes);
        pendingCards.push({ key, variant, bytes, sha256 });
        cardShaByKey.set(`${key}|${variant}`, sha256);
        if (!cardShaByKey.has(key)) cardShaByKey.set(key, sha256);
      }
    }

    // Read and validate ALL index.jsonl lines (explicitly ignoring urls.tsv!).
    const rawLines = readFileSync(indexPath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let legacyRowsScanned = 0;
    const pendingTags: Array<{
      lecture_key: string;
      variant: ItemCardType;
      card_sha256: string;
      tag: 'principle';
      value: string;
      status: 'agent_read' | 'unconfirmed';
      method: string;
      method_version: string;
      evidence: string;
      verified_at: string;
    }> = [];

    for (const raw of rawLines) {
      let row: Record<string, unknown>;
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('not object');
        }
        row = parsed as Record<string, unknown>;
      } catch {
        refuse('invalid_input', 'legacy_input_unsafe', ['index.jsonl'], 'Legacy index.jsonl contains malformed JSON.');
      }
      legacyRowsScanned++;
      if (row.card !== undefined && row.card !== null && String(row.card).trim() !== '') {
        const rel = String(row.card).trim();
        const abs = resolve(resolvedRoot, rel);
        if (isAbsolute(rel) || rel.split('/').includes('..') || !abs.startsWith(resolvedRoot + sep)) {
          refuse('invalid_input', 'legacy_input_unsafe', ['index.jsonl', 'card'], 'Unsafe card path in index.jsonl.');
        }
        let cardSt;
        try {
          cardSt = lstatSync(abs);
        } catch {
          refuse('invalid_input', 'legacy_input_unsafe', ['index.jsonl', 'card'], `Referenced card file missing: ${rel}`);
        }
        if (!cardSt.isFile() || cardSt.isSymbolicLink()) {
          refuse('invalid_input', 'legacy_input_unsafe', ['index.jsonl', 'card'], `Referenced card must be a regular non-symlink file: ${rel}`);
        }
        validatePngBytes(new Uint8Array(readFileSync(abs)));
      }
      const rawPrinciple = typeof row.principle === 'string' ? row.principle.trim() : '';
      if (!rawPrinciple) continue;
      const mapped = LEGACY_PRINCIPLE_MAP[rawPrinciple];
      if (!mapped) {
        refuse(
          'invalid_input',
          'legacy_input_unsafe',
          ['index.jsonl', 'principle'],
          `Unknown legacy principle label: "${rawPrinciple}".`,
        );
      }
      const key = String(row.lectureKey ?? row.lecture_key ?? row.key ?? '').trim();
      if (!KEY_DIGITS.test(key)) {
        refuse('invalid_input', 'legacy_input_unsafe', ['index.jsonl', 'lectureKey'], 'Invalid lectureKey in index.jsonl.');
      }
      const variant = resolveVariant(row);
      const cardSha256 =
        cardShaByKey.get(`${key}|${variant}`) ??
        cardShaByKey.get(key) ??
        resolveCanonicalCardState(cache, key, variant).canonicalSha256;
      if (!cardSha256) {
        refuse(
          'invalid_input',
          'legacy_input_unsafe',
          ['index.jsonl', 'cards'],
          `Missing card PNG for legacy key ${key}.`,
        );
      }

      for (const m of mapped) {
        pendingTags.push({
          lecture_key: key,
          variant,
          card_sha256: cardSha256,
          tag: 'principle',
          value: m.value,
          status: m.status,
          method: 'legacy_migration',
          method_version: 'v1',
          evidence: `legacy index.jsonl key ${key}`,
          verified_at: nowIso,
        });
      }
    }

    // Phase 2: persist validated PNGs, then commit ALL item_card + item_tag rows in one SQLite transaction.
    let cardsCopied = 0;
    let cardsAlreadyPresent = 0;
    let migratedTagsInserted = 0;
    let migratedTagsAlreadyPresent = 0;

    const persistedCards = pendingCards.map((c) => {
      const persisted = persistCardPngAtomic(cache.storeDir, c.bytes);
      return { ...c, persisted };
    });

    cache.runInTransaction(() => {
      for (const c of persistedCards) {
        const rec = cache.recordItemCard({
          lectureKey: c.key,
          variant: c.variant,
          cardSha256: c.persisted.sha256,
          bytes: c.persisted.bytes,
          fetchedAt: nowIso,
          preserveActive: true,
        });
        if (rec.inserted || c.persisted.wrote) cardsCopied++;
        else cardsAlreadyPresent++;
      }
      for (const tagRow of pendingTags) {
        if (cache.insertItemTagIfAbsent(tagRow)) migratedTagsInserted++;
        else migratedTagsAlreadyPresent++;
      }
    });

    // Run R6-R7 rule parser over all cached v4 texts.
    const rulesRes = recomputeRuleTags(cache, { nowMs });

    return {
      data: {
        cardsCopied,
        cardsAlreadyPresent,
        legacyRowsScanned,
        migratedTagsInserted,
        migratedTagsAlreadyPresent,
        rules: rulesRes.data,
        sourceDeleted: 0,
      },
      cache: {
        tier: 'tier0_immutable',
        hit: false,
        source: 'local_cache',
        lmsCalls: 0,
        latencyMs: Math.round((performance.now() - started) * 100) / 100,
      },
    };
  } finally {
    if (tempExtractDir) {
      rmSync(tempExtractDir, { recursive: true, force: true });
    }
  }
}
