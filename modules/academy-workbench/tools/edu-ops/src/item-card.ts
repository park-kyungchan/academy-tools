import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { AcademyReadCache, ItemCardRow } from './cache.ts';
import { computeItemCardUrl, ITEM_CARD_TYPES, type ItemCardType } from './item-bank.ts';
import { EXIT_UNAVAILABLE, EduOpsError, refuse, type CacheMeta } from './types.ts';

/**
 * P0 item card PNG persistence and dynamic staleness (specs/edu-ops/item-cache-and-routing.md R1–R2).
 * Cards live at `<workerStoreDir>/cards/<sha[0:2]>/<sha>.png` (mode 0600), with zero card URLs or student fields.
 */
export const PNG_MAGIC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const MAX_CARD_BYTES = 4 * 1024 * 1024; // 4 MiB
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function validatePngBytes(bytes: Uint8Array): void {
  const unqualified = (msg: string) =>
    new EduOpsError(EXIT_UNAVAILABLE, 'parser_drift', 'item_card_unqualified', ['storage'], msg);
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_CARD_BYTES) {
    throw unqualified('The card file is empty or exceeds 4 MiB.');
  }
  if (bytes.byteLength < PNG_MAGIC.length) {
    throw unqualified('The card file is not a valid PNG image.');
  }
  for (let i = 0; i < PNG_MAGIC.length; i++) {
    if (bytes[i] !== PNG_MAGIC[i]) {
      throw unqualified('The card file does not start with valid PNG magic bytes.');
    }
  }
}

export function cardFilePath(workerStoreDir: string, sha256: string): string {
  if (!SHA256_HEX_RE.test(sha256)) {
    refuse('invalid_input', 'invalid_input', ['card_sha256'], 'card_sha256 must be 64 lowercase hex characters.');
  }
  return join(workerStoreDir, 'cards', sha256.slice(0, 2), `${sha256}.png`);
}

/**
 * Persists validated PNG bytes atomically (temp file -> fsync -> rename -> dir fsync, mode 0600).
 * Never overwrites or follows symlinks.
 */
export function persistCardPngAtomic(
  workerStoreDir: string,
  bytes: Uint8Array,
): { sha256: string; path: string; bytes: number; wrote: boolean } {
  validatePngBytes(bytes);
  const sha256 = sha256Hex(bytes);
  const finalPath = cardFilePath(workerStoreDir, sha256);
  const dir = dirname(finalPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  try {
    const existing = lstatSync(finalPath);
    if (existing.isFile() && !existing.isSymbolicLink() && existing.size === bytes.byteLength) {
      const current = readFileSync(finalPath);
      if (sha256Hex(current) === sha256) {
        return { sha256, path: finalPath, bytes: bytes.byteLength, wrote: false };
      }
    }
  } catch {
    // Missing file; proceed to write.
  }

  const tmpPath = join(dir, `.${sha256}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 10)}`);
  const fd = openSync(
    tmpPath,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) {
      throw new Error('card_temp_unqualified');
    }
    writeSync(fd, bytes, 0, bytes.byteLength, 0);
    fsyncSync(fd);
  } catch (err) {
    try {
      closeSync(fd);
    } catch {
      /* ignore */
    }
    try {
      unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
    throw err;
  }
  closeSync(fd);
  renameSync(tmpPath, finalPath);

  const dirFd = openSync(dir, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    fsyncSync(dirFd);
  } finally {
    closeSync(dirFd);
  }

  return { sha256, path: finalPath, bytes: bytes.byteLength, wrote: true };
}

export function readCardPngLocal(workerStoreDir: string, sha256: string): Uint8Array | null {
  if (!SHA256_HEX_RE.test(sha256)) return null;
  const path = cardFilePath(workerStoreDir, sha256);
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return null;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size === 0 || st.size > MAX_CARD_BYTES) return null;
    const buf = readFileSync(fd);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    validatePngBytes(bytes);
    return bytes;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

export interface CanonicalCardState {
  activeCard: ItemCardRow | null;
  textCardSha256: string | null;
  canonicalSha256: string | null;
  textCardMismatch: boolean;
}

/**
 * Dynamic staleness per R2: canonical hash precedence is active `item_card.card_sha256`
 * (`superseded_at IS NULL`) over `v4` `item_bank_text.cardSha256`.
 */
export function resolveCanonicalCardState(
  cache: AcademyReadCache,
  lectureKey: string,
  variant: string,
): CanonicalCardState {
  const activeCard = cache.getActiveItemCard(lectureKey, variant);
  const textCardSha256 = cache.getV4ItemTextCardSha(lectureKey, variant);
  const canonicalSha256 = activeCard?.card_sha256 ?? textCardSha256 ?? null;
  const textCardMismatch =
    activeCard !== null &&
    textCardSha256 !== null &&
    activeCard.card_sha256 !== textCardSha256;
  return { activeCard, textCardSha256, canonicalSha256, textCardMismatch };
}

export function readItemCardsCacheOnly(
  cache: AcademyReadCache,
  input: { keys: readonly string[]; type?: string; cacheOnly?: boolean },
): { data: Record<string, unknown>; cache: CacheMeta } {
  const started = performance.now();
  if (!input.cacheOnly) {
    refuse(
      'invalid_input',
      'cache_only_required',
      ['item-bank card'],
      'item-bank card reads local cached cards only; pass --cache-only.',
    );
  }
  const type = (input.type ?? 'obj') as ItemCardType;
  if (!(ITEM_CARD_TYPES as readonly string[]).includes(type)) {
    refuse('invalid_input', 'item_card_type_invalid', ['type'], 'Use --type obj, sbj or des.');
  }
  const keys = [...new Set(input.keys.map((k) => k.trim()).filter(Boolean))];
  if (keys.length === 0) {
    refuse('invalid_input', 'item_keys_required', ['keys'], 'Pass one or more lectureKeys.');
  }
  for (const k of keys) computeItemCardUrl(k, type); // validates key digits

  const cards: Record<string, unknown>[] = [];
  const missingKeys: string[] = [];
  for (const key of keys) {
    const state = resolveCanonicalCardState(cache, key, type);
    const active = state.activeCard;
    if (!active) {
      missingKeys.push(key);
      continue;
    }
    cards.push({
      lecture_key: active.lecture_key,
      variant: active.variant,
      card_sha256: active.card_sha256,
      bytes: active.bytes,
      fetched_at: active.fetched_at,
      superseded_at: active.superseded_at,
      path: cardFilePath(cache.storeDir, active.card_sha256),
      text_card_mismatch: state.textCardMismatch,
    });
  }

  return {
    data: {
      type,
      cards,
      missingKeys,
      totalCount: cards.length,
    },
    cache: {
      tier: 'tier0_immutable',
      hit: missingKeys.length === 0,
      source: 'local_cache',
      lmsCalls: 0,
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
    },
  };
}
