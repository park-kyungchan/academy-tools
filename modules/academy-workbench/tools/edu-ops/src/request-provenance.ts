import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  chownSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fchownSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { ONT_BIN, OWNER_UID } from './runner.ts';
import { EXIT_REFUSED, EXIT_UNAVAILABLE, EduOpsError } from './types.ts';

/**
 * The check behind `item-bank tag set --status teacher_confirmed`: the request that --request names is a current
 * request of the `work` store, and its words are the teacher's (specs/academy-memory/request-provenance.md).
 * The Rust twin is crates/edu-academy-memory/src/provenance.rs; both suites read its tests/fixtures/teacher-lines.json.
 */
const REQUEST_KEY_RE = /^act-rq-[0-9a-f]{32}$/;
const DEFAULT_WORK_STORE = '/var/lib/ontology-platform/ont/v2';
const WORK_ROLE = 'lead';
const WORK_NAMESPACE = { instance: 'vps://palantirkc', account: 'root' };
/** How long the `work` store may take to answer before the write is refused (R5). */
const STORE_LIMIT_MS = 10_000;
const DEFAULT_PROOF_DIR = '/run/edu-ops-verified';
export const VERIFIED_PROOF_ENV = 'EDU_OPS_VERIFIED_PROOF_PATH';
const PROOF_TTL_MS = 60_000;
const PROOF_NAME_RE = /^[0-9a-f]{32}$/;
const MAX_RECORD_PATH_BYTES = 400;
const MAX_PROOF_BYTES = 4096;

const ADMITTED_KINDS: readonly unknown[] = ['order', 'decision', 'answer'];
const MACHINE_ROWS: readonly unknown[] = ['harness', 'local', 'hook'];
/** A message of another agent session, whatever origin its line claims. */
const PEER = ['<cross-session-message', '[Cross-session delivery notice]'];
/** What a harness or a channel puts into the queue of messages. */
const ENVELOPES = [
  '<event>',
  '<event ',
  '<task-notification>',
  '<task-notification ',
  '<agent-message>',
  '<agent-message ',
  '<command-message>',
  '<local-command-',
];
const SESSION_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

/** What shows that the words are the teacher's: the store has them as verified, or a line he typed holds them. */
export type VerificationMode = 'settled' | 'transcript_matched';

export interface VerifiedRequestResult {
  request: string;
  verificationMode: VerificationMode;
}

export interface OntQueryResult {
  exitCode: number | null;
  stdout: string;
  error?: Error;
}

/** Tests only: production reads the host's store, engine and passwd home, and no environment variable names another. */
export interface VerifyRequestOptions {
  workStore?: string;
  ontBin?: string;
  home?: string;
  limitMs?: number;
  runOnt?: (args: readonly string[], stdin: string, env: Record<string, string>) => OntQueryResult;
}

export interface ProofCreateOptions {
  proofDir?: string;
  rootUid?: number;
  workerGid?: number;
  ttlMs?: number;
  nowMs?: number;
}

export interface ProofVerifyOptions {
  proofDir?: string;
  expectedRootUid?: number;
  nowMs?: number;
}

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

/** A session record of Claude Code below `<home>/.claude/projects/`. The string is compared. */
function isSessionRecord(path: string, home: string): boolean {
  const dir = `${home.replace(/\/+$/, '')}/.claude/projects/`;
  return (
    home !== '' &&
    Buffer.byteLength(path, 'utf8') <= MAX_RECORD_PATH_BYTES &&
    !/\p{Cc}/u.test(path) &&
    path.startsWith(dir) &&
    path.slice(dir.length).split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

/** The words of a message: a string, or a list with exactly one text and otherwise only images. */
function textOf(said: unknown): string | null {
  if (typeof said === 'string') return said;
  if (!Array.isArray(said)) return null;
  let text: string | null = null;
  for (const item of said.map(record)) {
    if (item.type === 'text' && text === null && typeof item.text === 'string') text = item.text;
    else if (item.type !== 'image') return null;
  }
  return text;
}

/** The words after a slash command, for a line that its record marks as one; any other line whole. */
function withoutCommand(content: string): string {
  if (!content.startsWith('<command-message>')) return content;
  const name = content.indexOf('<command-name>');
  const end = name < 0 ? -1 : content.indexOf('</command-name>', name);
  if (end < 0) return content;
  const open = content.indexOf('<command-args>', end);
  const close = content.lastIndexOf('</command-args>');
  return open >= 0 && close > open ? content.slice(open + '<command-args>'.length, close) : '';
}

/**
 * The words of a line that a person typed in a terminal session, else null (R3). A run that an agent started
 * leaves `origin` out, or can claim one itself; only `entrypoint` `cli` cannot be claimed by it. So the line has
 * to say both, and a line that says nothing is no person's.
 */
function teacherSaid(line: Json): string | null {
  if (line.isMeta === true || line.isCompactSummary === true || line.isSidechain === true) return null;
  if (line.entrypoint !== 'cli' || line.promptSource === 'sdk') return null;
  const attachment = record(line.attachment);
  let words: string | null = null;
  if (line.type === 'user' && record(line.origin).kind === 'human' && !MACHINE_ROWS.includes(line.rowSource)) {
    const content = textOf(record(line.message).content);
    if (content === null || PEER.some((p) => content.startsWith(p))) return null;
    words = withoutCommand(content);
  } else if (
    line.type === 'attachment' &&
    attachment.type === 'queued_command' &&
    record(attachment.origin).kind === 'human'
  ) {
    words = textOf(attachment.prompt);
    if (words !== null && [...PEER, ...ENVELOPES].some((p) => words!.startsWith(p))) return null;
  }
  words = words?.trim() ?? '';
  // `ORCH`: a message that a Lead's session types into another pane.
  return words === '' || /^ORCH(?![A-Za-z0-9_])/.test(words) ? null : words;
}

/** Whether the teacher typed exactly these words in the session record at `path`. */
function typedIn(path: string, home: string, words: string): boolean {
  if (!isSessionRecord(path, home)) return false;
  let fd: number | null = null;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    if (!fstatSync(fd).isFile()) return false;
    return readFileSync(fd, 'utf8').split('\n').some((line) => {
      try {
        return teacherSaid(record(JSON.parse(line))) === words.trim();
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** The records named after `session` in every project of `home`. */
function recordsOf(home: string, session: string): string[] {
  if (!SESSION_ID_RE.test(session) || session === '.' || session === '..') return [];
  const projects = `${home.replace(/\/+$/, '')}/.claude/projects`;
  try {
    return readdirSync(projects).map((project) => `${projects}/${project}/${session}.jsonl`);
  } catch {
    return [];
  }
}

function throwUnverified(detail: string): never {
  throw new EduOpsError(EXIT_REFUSED, 'permission_block', 'request_unverified', ['--request'], detail);
}

function throwStoreUnavailable(detail: string): never {
  throw new EduOpsError(EXIT_UNAVAILABLE, 'system_error', 'request_store_unavailable', ['work_store'], detail);
}

/** The home of the passwd entry of the user. `HOME` is the caller's to set and is not read; `userInfo()` of Bun does read it. */
export function passwdHome(): string {
  try {
    const uid = String(process.getuid?.() ?? '');
    const entry = readFileSync('/etc/passwd', 'utf8').split('\n').map((line) => line.split(':')).find((parts) => parts.length >= 6 && parts[2] === uid);
    return entry?.[5] ?? '';
  } catch {
    return '';
  }
}

/** The answer of `ont get` for the request, within the limit (R5). */
function askStore(key: string, options: VerifyRequestOptions): Json {
  const args = ['--sql-store', options.workStore ?? DEFAULT_WORK_STORE, 'get'];
  const input = JSON.stringify({ id: { object_type: 'request', namespace: WORK_NAMESPACE, native_key: key } });
  const env = { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', ONT_ROLE: WORK_ROLE };
  const run =
    options.runOnt ??
    ((): OntQueryResult => {
      const out = spawnSync(options.ontBin ?? ONT_BIN, args, {
        input,
        env,
        encoding: 'utf8',
        timeout: options.limitMs ?? STORE_LIMIT_MS,
        killSignal: 'SIGKILL',
        maxBuffer: 4 * 1024 * 1024,
      });
      return { exitCode: out.status, stdout: out.stdout ?? '', error: out.error };
    });
  const res = run(args, input, env);
  if (res.error) throwStoreUnavailable(`The work store did not answer: ${res.error.message}`);
  let answer: Json;
  try {
    answer = record(JSON.parse(res.stdout));
  } catch {
    throwStoreUnavailable('The work store gave no readable answer.');
  }
  if (answer.status === 'refused') {
    if (answer.code === 'unavailable' || answer.code === 'not_found') {
      throwUnverified(`Request ${key} is not in the work store.`);
    }
    throwStoreUnavailable(`The work store refused the request's reading: ${String(answer.code)}.`);
  }
  if (answer.status !== 'ok' || res.exitCode !== 0) throwStoreUnavailable("The work store's reading failed.");
  return answer;
}

/** Refuses unless `reqKey` is a current request of the teacher (R1 to R3, R5). It only reads. */
export function verifyTeacherRequest(reqKey: string, options: VerifyRequestOptions = {}): VerifiedRequestResult {
  const key = reqKey.trim();
  if (!REQUEST_KEY_RE.test(key)) throwUnverified('A request key is act-rq- and 32 hexadecimal digits.');

  const objects = record(askStore(key, options).result).objects;
  const object = record(Array.isArray(objects) ? objects[0] : null);
  const observations = Array.isArray(object.observations) ? object.observations.map(record) : [];
  const head = observations.find((o) => typeof o.revision === 'string' && o.revision === object.head);
  if (!head || head.change === 'retraction') throwUnverified(`Request ${key} is not in the work store.`);
  const fields = record(head.fields);
  const value = (name: string): unknown => {
    const field = record(fields[name]);
    return field.kind === 'value' ? field.value : undefined;
  };

  if (value('status') === 'superseded') {
    throw new EduOpsError(
      EXIT_REFUSED,
      'permission_block',
      'request_superseded',
      ['--request'],
      `Request ${key} was replaced; name the request that replaced it.`,
    );
  }
  if (value('status') !== 'current') throwUnverified(`Request ${key} is not current.`);
  if (value('route') === 'aside') throwUnverified(`Request ${key} was set aside.`);
  if (!ADMITTED_KINDS.includes(value('kind'))) throwUnverified(`Request ${key} is no order, decision or answer.`);

  const verified = value('words_verified');
  if (verified === true) return { request: key, verificationMode: 'settled' };
  if (verified !== false) throwUnverified(`Request ${key} does not say whether its words are verified.`);

  const home = options.home ?? passwdHome();
  const [words, path, session] = [value('words'), value('record'), value('session')];
  const records = typeof path === 'string' ? [path] : typeof session === 'string' ? recordsOf(home, session) : [];
  if (typeof words === 'string' && records.some((r) => typedIn(r, home, words))) {
    return { request: key, verificationMode: 'transcript_matched' };
  }
  throwUnverified(
    `The words of request ${key} are not verified, and no line that the teacher typed in its session holds them; ` +
      'record his message with ap request words_from and name that request.',
  );
}

export interface CreatedProof {
  path: string;
  cleanup: () => void;
}

/**
 * Root's word to the uid 10000 worker that it checked the request (R4): a file `<proofDir>/<128-bit hex>`,
 * `0640 root:10000`, that lives 60 seconds at most. The worker cannot write one.
 */
export function createVerifiedProofFile(
  reqKey: string,
  verificationMode: VerificationMode,
  options: ProofCreateOptions = {},
): CreatedProof {
  const proofDir = resolve(options.proofDir ?? DEFAULT_PROOF_DIR);
  const rootUid = options.rootUid ?? 0;
  const workerGid = options.workerGid ?? OWNER_UID;
  const ttlMs = options.ttlMs ?? PROOF_TTL_MS;
  const nowMs = options.nowMs ?? Date.now();

  if (!existsSync(proofDir)) {
    mkdirSync(proofDir, { recursive: true, mode: 0o750 });
  }
  const dirSt = lstatSync(proofDir);
  if (!dirSt.isDirectory() || dirSt.isSymbolicLink() || dirSt.uid !== rootUid || (dirSt.mode & 0o022) !== 0) {
    throw new EduOpsError(
      EXIT_UNAVAILABLE,
      'system_error',
      'proof_dir_unqualified',
      ['proof_dir'],
      `Proof directory ${proofDir} must be a non-symlink directory owned by uid ${rootUid} with mode 0750.`,
    );
  }
  if (process.getuid?.() === 0 && rootUid === 0) {
    try {
      chownSync(proofDir, 0, workerGid);
      chmodSync(proofDir, 0o750);
    } catch {
      /* a directory the worker cannot enter ends in its refusal */
    }
  }

  const nonce = randomBytes(16).toString('hex');
  const filePath = join(proofDir, nonce);
  const body = Buffer.from(
    JSON.stringify({
      request: reqKey,
      issued_at: nowMs,
      expires_at: nowMs + ttlMs,
      verification_mode: verificationMode,
    }),
    'utf8',
  );

  let fd: number | null = null;
  try {
    fd = openSync(
      filePath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o640,
    );
    if (process.getuid?.() === 0 && rootUid === 0) {
      fchownSync(fd, 0, workerGid);
    }
    // The mode given to open is cut by the caller's umask; under 077 the worker could not read the file.
    fchmodSync(fd, 0o640);
    writeSync(fd, body, 0, body.byteLength, 0);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    try {
      unlinkSync(filePath);
    } catch {
      /* ignore */
    }
    throw new EduOpsError(
      EXIT_UNAVAILABLE,
      'system_error',
      'proof_write_failed',
      ['proof_dir'],
      `Failed to write root verification proof: ${(err as Error).message}`,
    );
  }

  return {
    path: filePath,
    cleanup: () => {
      try {
        unlinkSync(filePath);
      } catch {
        /* ignore */
      }
    },
  };
}

function validateProofPayload(raw: string, expectedRequest: string, nowMs: number): VerifiedRequestResult {
  let token: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not object');
    }
    token = parsed as Record<string, unknown>;
  } catch {
    throwUnverified('Verification proof payload is invalid JSON.');
  }
  if (token.request !== expectedRequest) {
    throwUnverified('Verification proof does not match --request.');
  }
  if (token.verification_mode !== 'settled' && token.verification_mode !== 'transcript_matched') {
    throwUnverified('Verification proof has invalid verification_mode.');
  }
  const issuedAt = token.issued_at;
  const expiresAt = token.expires_at;
  if (typeof issuedAt !== 'number' || typeof expiresAt !== 'number' || !Number.isFinite(issuedAt) || !Number.isFinite(expiresAt)) {
    throwUnverified('Verification proof is missing numeric timestamps.');
  }
  if (nowMs > expiresAt || issuedAt > nowMs + 5_000 || expiresAt - issuedAt > PROOF_TTL_MS + 5_000) {
    throwUnverified('Verification proof is expired or has an invalid TTL.');
  }
  return {
    request: expectedRequest,
    verificationMode: token.verification_mode,
  };
}

function verifyProofFd(fd: number, expectedRequest: string, options: ProofVerifyOptions): VerifiedRequestResult {
  const expectedRootUid = options.expectedRootUid ?? 0;
  const nowMs = options.nowMs ?? Date.now();
  const st = fstatSync(fd);
  if (!st.isFile()) {
    throwUnverified('Verification proof must be a regular file.');
  }
  if (st.uid !== expectedRootUid || (st.mode & 0o022) !== 0) {
    throwUnverified(`Verification proof must be owned by uid ${expectedRootUid} and not group/other-writable.`);
  }
  if (st.size > MAX_PROOF_BYTES) {
    throwUnverified('Verification proof exceeds size bound.');
  }
  return validateProofPayload(readFileSync(fd, 'utf8'), expectedRequest, nowMs);
}

/** The worker's side of the proof (R4): a regular file of root, written by nobody else, unexpired, for this request. */
export function verifyWorkerProofFile(
  proofPath: string | undefined,
  expectedRequest: string,
  options: ProofVerifyOptions = {},
): VerifiedRequestResult {
  if (!proofPath || !isAbsolute(proofPath) || proofPath.includes('\0')) {
    throwUnverified('Missing the proof that root checked the request; run edu-ops as root.');
  }
  const expectedDir = resolve(options.proofDir ?? DEFAULT_PROOF_DIR);
  const resolved = resolve(proofPath);
  if (dirname(resolved) !== expectedDir || !PROOF_NAME_RE.test(basename(resolved))) {
    throwUnverified(`Verification proof must live directly under ${expectedDir} with a 128-bit hex name.`);
  }
  let fd: number | null = null;
  try {
    fd = openSync(resolved, constants.O_RDONLY | constants.O_NOFOLLOW);
    return verifyProofFd(fd, expectedRequest, options);
  } catch (err) {
    if (err instanceof EduOpsError) throw err;
    return throwUnverified('Verification proof file could not be opened safely with O_NOFOLLOW.');
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}