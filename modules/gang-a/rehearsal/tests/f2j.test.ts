/**
 * Order F2j: clinic flow from `choose_clinic` (`tap-clinic-mira`) through
 * `request_effect` on phone (`tap-make-mira`) to `confirmed`.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runEffectsWith } from "../effects.ts";
import { engineIsHere } from "./stand-in.ts";

setDefaultTimeout(240_000);

const createdDirs: string[] = [];
const makeOut = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `ga-${prefix}-`));
  createdDirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of createdDirs) rmSync(d, { recursive: true, force: true });
});

type Line = { name: string; value: unknown; limit: unknown; ok: boolean | null; engine: "sqlite" | "postgresql" };

test.skipIf(!engineIsHere())("F2j clinic choice to phone make ends confirmed", async () => {
  const out = makeOut("f2j");
  const lines: Line[] = [];
  const code = await runEffectsWith({
    out,
    clinicMode: true,
    effectTimeoutMs: 90_000,
    eachLine: (l) => lines.push(l),
  });
  expect({ code, lines }).toMatchObject({ code: 0 });
  expect(lines.find((l) => l.name === "effects_confirmed.clinic")).toMatchObject({
    name: "effects_confirmed.clinic",
    value: 1,
    limit: 1,
    ok: true,
    engine: "sqlite",
  });
  expect(lines.find((l) => l.name === "effects_not_ended")).toMatchObject({ value: 0, limit: 0, ok: true });
  expect(lines.find((l) => l.name === "calls_twice")).toMatchObject({ value: 0, limit: 0, ok: true });
  expect(lines.find((l) => l.name === "mismatches")).toBeUndefined();
});
