import { describe, expect, test } from 'bun:test';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// install-worker.sh runs here from a scratch checkout with a staging base: `id` answers root, `install`
// drops the owner options, and `bun build` only writes its output file. Nothing of the host is written.

const REPO = resolve(import.meta.dir, '../../../../..');
const TOOL = 'modules/academy-workbench/tools/edu-ops';
const RECORDS = /record_(missing|unreadable)@/;
const BOOKS = { 'textbook-structure.json': 'academy.textbook-structure/2', 'textbook-structure-lms.json': 'academy.textbook-structure-lms/1' };

function put(path: string, text: string, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, mode);
}

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'edu-install-record-'));
  const repo = join(dir, 'repo');
  const script = join(repo, TOOL, 'scripts/install-worker.sh');
  for (const file of [`${TOOL}/scripts/install-worker.sh`, 'scripts/install-record.sh']) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    copyFileSync(join(REPO, file), join(repo, file));
  }
  // The checkout has the invented books, the host the real ones; the check of their contents is a program of its own (check-real-books.test.ts).
  for (const [name, schema] of Object.entries(BOOKS)) {
    put(join(repo, TOOL, 'data', name), JSON.stringify({ schemaVersion: schema, invented: true, records: [{}] }) + '\n');
    put(join(dir, 'books', name), JSON.stringify({ schemaVersion: schema, records: [{ of: 'this host' }] }) + '\n', 0o600);
  }
  put(join(repo, 'apps/academy/dc-gang-a/node_modules/jsdom/index.js'), '\n');
  put(join(repo, '.gitignore'), 'node_modules/\n');
  const env: Record<string, string> = {
    PATH: `${join(dir, 'shim')}:${process.env.PATH}`,
    EDU_OPS_WORKER_BASE: join(dir, 'base'),
    EDU_OPS_WORKER_STORE_DIR: join(dir, 'store'),
    EDU_OPS_WORKER_ALLOW_UNMERGED: '1',
    EDU_OPS_TEXTBOOK_DIR: join(dir, 'books'),
    EDU_OPS_FRONT_BIN: '',
    EDU_OPS_DRIVE_BIN_DIR: '',
    EDU_OPS_BUN_BIN: join(dir, 'shim/bun'),
  };
  put(join(dir, 'shim/id'), '#!/bin/sh\necho 0\n', 0o755);
  put(join(dir, 'shim/chown'), '#!/bin/sh\nexit 0\n', 0o755);
  put(
    join(dir, 'shim/install'),
    '#!/usr/bin/env bash\n[ -z "${STUB_INSTALL_FAIL:-}" ] || case "$*" in *"$STUB_INSTALL_FAIL") exit 1 ;; esac\nargs=()\nwhile [ $# -gt 0 ]; do case "$1" in -o|-g) shift 2 ;; *) args+=("$1"); shift ;; esac; done\nexec /usr/bin/install "${args[@]}"\n',
    0o755,
  );
  put(
    join(dir, 'shim/bun'),
    '#!/usr/bin/env bash\ncase "$*" in *check-real-books.ts*) echo "$*" >> "$STUB_REPO/../checks"; exit "${STUB_BOOKS_UNFIT:-0}" ;; esac\n[ -z "${STUB_BUILD_FAIL:-}" ] || exit 1\nwhile [ $# -gt 0 ]; do [ "$1" != --outfile ] || { git -C "$STUB_REPO" rev-parse HEAD > "$2"; exit 0; }; shift; done\n',
    0o755,
  );
  for (const name of ['ont', 'ap']) {
    put(join(dir, 'shim', name), `#!/bin/sh\necho "${name} $*" >> '${join(dir, 'store-calls')}'\nexit 1\n`, 0o755);
  }
  env.STUB_REPO = repo;

  const git = (...args: string[]) => {
    const r = Bun.spawnSync(
      ['git', '-C', repo, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
      { stdout: 'pipe', stderr: 'pipe' },
    );
    expect(r.exitCode).toBe(0);
    return r.stdout.toString().trim();
  };
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'one');

  const base = env.EDU_OPS_WORKER_BASE!;
  const record = join(base, 'installs.jsonl');
  return {
    dir,
    base,
    record,
    git,
    run(args: string[] = [], extra: Record<string, string> = {}) {
      const r = Bun.spawnSync(['bash', script, ...args], {
        env: { ...process.env, ...env, ...extra },
        stdout: 'pipe',
        stderr: 'pipe',
      });
      return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
    },
    lines: () => readFileSync(record, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l)),
  };
}

// A release is named by commit and second: a second run within the same second would reuse the name.
const nextSecond = () => Bun.sleepSync(1100);

describe('install-worker.sh: the install record', () => {
  // spec: specs/host/install-record.md#R10
  // spec: specs/host/install-record.md#R6
  // spec: specs/host/install-record.md#R8
  test('install_worker_records_the_release', () => {
    const f = fixture();
    const first = f.git('rev-parse', 'HEAD');
    expect(f.run().code).toBe(0);
    f.git('commit', '-q', '--allow-empty', '-m', 'two');
    const second = f.git('rev-parse', 'HEAD');
    nextSecond();
    expect(f.run().code).toBe(0);
    const what = join(f.base, 'current/edu-ops.mjs');
    const [one, two] = f.lines();
    expect(Object.keys(one)).toEqual(['at', 'kind', 'repository', 'commit', 'what', 'from', 'to', 'outcome']);
    expect(one).toMatchObject({ kind: 'forward', repository: 'park-kyungchan/academy-tools', commit: first, what, from: null, to: first, outcome: 'installed' });
    expect(two).toMatchObject({ commit: second, from: first, to: second, outcome: 'installed' });
    expect(statSync(f.record).mode & 0o777).toBe(0o600);
    expect(existsSync(join(f.dir, 'store-calls'))).toBe(false);
  });

  // spec: specs/host/install-record.md#R11
  test('install_worker_records_a_failed_run', () => {
    const f = fixture();
    expect(f.run([], { STUB_BUILD_FAIL: '1' }).code).not.toBe(0);
    expect(existsSync(f.record)).toBe(false);
    const first = f.git('rev-parse', 'HEAD');
    expect(f.run().code).toBe(0);
    f.git('commit', '-q', '--allow-empty', '-m', 'two');
    nextSecond();
    // The store directory cannot be made (a file is in its way): after `current` moved.
    put(join(f.dir, 'in-the-way'), '');
    expect(f.run([], { EDU_OPS_WORKER_STORE_DIR: join(f.dir, 'in-the-way/store') }).code).not.toBe(0);
    expect(f.lines().at(-1)).toMatchObject({ outcome: 'failed', from: first, to: f.git('rev-parse', 'HEAD') });
    // The release cannot be copied: `current` is as before.
    const before = f.git('rev-parse', 'HEAD');
    f.git('commit', '-q', '--allow-empty', '-m', 'three');
    nextSecond();
    expect(f.run([], { STUB_INSTALL_FAIL: '/data/textbook-structure-lms.json' }).code).not.toBe(0);
    expect(f.lines().at(-1)).toMatchObject({ outcome: 'not_started', from: before, to: before });
    expect(f.lines()).toHaveLength(3);
  });

  // spec: specs/host/install-record.md#R7
  test('install_worker_succeeds_without_a_record', () => {
    const f = fixture();
    mkdirSync(f.record, { recursive: true });
    const r = f.run();
    expect(r.code).toBe(0);
    expect(r.err).toContain(`record_missing@install-worker.sh:`);
    expect(r.err).toContain(f.record);
    expect(existsSync(join(f.base, 'current/edu-ops.mjs'))).toBe(true);
  });

  // spec: specs/host/install-record.md#R9
  test('install_worker_status_prints_the_record', () => {
    const f = fixture();
    const none = f.run(['--status']);
    expect(none.code).toBe(1);
    expect(none.err).toMatch(RECORDS);
    expect(existsSync(f.base)).toBe(false);
    expect(f.run().code).toBe(0);
    const before = readFileSync(f.record, 'utf8');
    const status = f.run(['--status']);
    expect(status.code).toBe(0);
    expect(status.out).toBe(before);
    expect(readFileSync(f.record, 'utf8')).toBe(before);
  });

  // spec: specs/host/install-record.md#R12
  test('install_worker_refuses_other_arguments', () => {
    const f = fixture();
    for (const args of [['--root', f.dir], ['--status', '--undo'], ['--help']]) {
      const r = f.run(args);
      expect(r.code).toBe(2);
      expect(r.err).toContain('usage:');
    }
    expect(existsSync(f.base)).toBe(false);
  });
});

describe('install-worker.sh: the books of the host', () => {
  const active = (f: ReturnType<typeof fixture>, name: string) => readFileSync(join(f.base, 'current/data', name), 'utf8');

  test('install_worker_takes_the_real_books_and_names_their_digests', () => {
    const f = fixture();
    expect(f.run().code).toBe(0);
    const made = JSON.parse(readFileSync(join(f.base, 'current/provenance.json'), 'utf8'));
    expect(made.sourceCommit).toBe(f.git('rev-parse', 'HEAD'));
    for (const name of Object.keys(BOOKS)) {
      const real = readFileSync(join(f.dir, 'books', name), 'utf8');
      expect(active(f, name)).toBe(real);
      expect(made.textbooks[name]).toBe(new Bun.CryptoHasher('sha256').update(real).digest('hex'));
    }
    expect(readFileSync(join(f.dir, 'checks'), 'utf8')).toBe('--no-env-file ' + join(f.dir, 'repo', TOOL, 'scripts/check-real-books.ts') + ' ' + join(f.dir, 'books') + '\n');
  });
  test('install_worker_refuses_the_invented_books_and_none_and_changes_nothing', () => {
    const f = fixture();
    expect(f.run().code).toBe(0);
    const before = f.lines().length;
    const refused = (reason: string, extra: Record<string, string> = {}) => {
      const r = f.run([], extra);
      expect([r.code, r.err]).toEqual([2, expect.stringContaining(reason)]);
      expect(f.lines()).toHaveLength(before);
    };
    refused('install_worker_textbooks_invented', { EDU_OPS_TEXTBOOK_DIR: join(f.dir, 'repo', TOOL, 'data') });
    refused('install_worker_textbooks_invented', { EDU_OPS_TEXTBOOK_DIR: resolve(import.meta.dir, '../data') });
    refused('install_worker_textbooks_missing', { EDU_OPS_TEXTBOOK_DIR: join(f.dir, 'nowhere') });
    refused('install_worker_textbooks_unfit', { STUB_BOOKS_UNFIT: '1' });
    for (const [name, schema] of Object.entries(BOOKS)) {
      const path = join(f.dir, 'books', name), real = readFileSync(path, 'utf8');
      for (const text of ['', '{}', real.replace(schema, 'another/1')]) {
        writeFileSync(path, text);
        refused('install_worker_textbooks_missing: ' + path);
      }
      writeFileSync(path, real);
    }
  });
});
