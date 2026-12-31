import {expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

// GHSA-wp8c-jm64-5g84: parse5 before 8.1.1.
const read = (path: string) => readFileSync(join(import.meta.dir, '../..', path), 'utf8');

test('every locked parse5 is 8.1.1 or later, and gang-a does not depend on it', () => {
  const locked = [...read('dc-gang-a/bun.lock').matchAll(/"parse5@([^"]+)"/g)].map(m => m[1]!);
  expect(locked.length).toBeGreaterThan(0);
  for (const version of locked) expect(Bun.semver.satisfies(version, '>=8.1.1')).toBe(true);
  expect(read('gang-a/package.json')).not.toContain('parse5');
  expect(read('gang-a/bun.lock')).not.toContain('parse5');
});
