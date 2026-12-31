/**
 * After the move the live store is of version 7. `gang-a-install answers` gives it to `questions`, which must ask and take the same as before
 * (B22); `make` must refuse it, for a new store made from it would lose what he pressed since.
 */
import { afterAll, expect, test } from "bun:test";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { books, READINGS, TODAY, writeAll } from "../invented/sources.ts";
import type { Question } from "../questions.ts";
import { main as command } from "../run.ts";
import { Engine } from "../store.ts";

const dir = mkdtempSync(join(tmpdir(), "gang-a-moved-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const main = (...argv: string[]): number => command(argv, { books: books(), today: TODAY });
const code = (f: () => unknown): string => { try { f(); } catch (e) { return (e as { code?: string }).code ?? String(e); } return "none"; };

test.skipIf(!Engine.here())("C24 a store that has moved is asked about and answered as before, and no new store is made from it", () => {
  const six = join(dir, "six"), seven = join(dir, "seven"), lists = join(dir, "lists");
  mkdirSync(six); mkdirSync(lists);
  const there = writeAll(six);
  rmSync(join(six, "readings.json"));
  const pupils = join(lists, "pupils.json"), made = join(dir, "made");
  expect(main("make", `--from=${six}`, `--days=${there.days}`, `--out=${made}`, `--pupils=${pupils}`)).toBe(0);
  cpSync(six, seven, { recursive: true });
  copyFileSync(join(made, "sqlite", "academy_memory.sqlite"), join(seven, "academy_memory.sqlite"));
  const kept = readFileSync(pupils, "utf8");

  const ask = (from: string, out: string, ...more: string[]): { exit: number; asked: Question[] } => {
    const exit = main("questions", `--from=${from}`, `--days=${there.days}`, `--out=${join(dir, out)}`, `--pupils=${pupils}`, ...more);
    return { exit, asked: (JSON.parse(readFileSync(join(dir, out, "questions.json"), "utf8")) as { questions: Question[] }).questions };
  };
  const before = ask(six, "out-six"), after = ask(seven, "out-seven");
  expect(before.asked.length).toBeGreaterThan(0);
  expect(after).toEqual(before);
  expect(readFileSync(pupils, "utf8")).toBe(kept);

  const page = join(dir, "answers.json");
  writeFileSync(page, JSON.stringify({ provenance: "teacher_confirmed", answers: READINGS.map(({ provenance: _, ...r }) => r) }));
  expect(ask(seven, "out-seven", `--answers=${page}`).exit).toBe(0);
  expect((JSON.parse(readFileSync(join(dir, "out-seven", "readings.json"), "utf8")) as unknown[]).length).toBe(READINGS.length);

  expect(code(() => main("make", `--from=${seven}`, `--days=${there.days}`, `--out=${join(dir, "again")}`, `--pupils=${pupils}`))).toBe("store_already_moved");
}, 180_000);
