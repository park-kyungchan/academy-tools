/**
 * Order F2i: quick-mode `daily_record` save keeps fields filled in by the draft
 * before sending `approve_text`, so the save ends `confirmed` (not `text_not_shown`).
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runEffectsWith } from "../effects.ts";
import { engineIsHere } from "./stand-in.ts";

setDefaultTimeout(300_000);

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

test.skipIf(!engineIsHere())("F2i quick mode keeps draft-filled record fields before saving and ends confirmed", async () => {
  const out = makeOut("f2i");
  const lines: Line[] = [];
  const code = await runEffectsWith({
    out,
    quickMode: true,
    eachLine: (l) => lines.push(l),
  });
  expect({ code, lines }).toMatchObject({ code: 0 });
  expect(lines.find((l) => l.name === "effects_confirmed.daily_record")).toMatchObject({
    name: "effects_confirmed.daily_record",
    value: 1,
    limit: 1,
    ok: true,
    engine: "sqlite",
  });
  expect(lines.find((l) => l.name === "effects_not_ended")).toMatchObject({ value: 0, limit: 0, ok: true });
  expect(lines.find((l) => l.name === "calls_twice")).toMatchObject({ value: 0, limit: 0, ok: true });
  expect(lines.find((l) => l.name === "mismatches")).toBeUndefined();
  const callsPath = join(out, "fake", "calls.jsonl");
  const drafts = existsSync(callsPath)
    ? readFileSync(callsPath, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { command: string }).filter((c) => c.command === "dailyrecord draft")
    : [];
  expect(drafts.length).toBeGreaterThanOrEqual(2);
});
