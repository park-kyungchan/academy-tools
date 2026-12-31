/**
 * Makes `board.json`: what the contract's own store answers for the invented class on the morning of the lesson day.
 * The page cannot run that store (it needs SQLite), so it gets the answers; a test compares them (S2).
 *
 *   bun screen/invented/make.ts [--check]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOOKS, PUPIL_LIST, SEED_TIME, TODAY } from "../../contract/invented/class.ts";
import { seed } from "../../contract/invented/play.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import type { Board, BookUnit } from "../../contract/messages/api.ts";
import { MemoryStore } from "../../contract/store/memory.ts";

export const SCHEMA = join(import.meta.dir, "../../contract/schema/academy-memory.v7.json");
/** How far back a verdict still shows on the board. */
export const RECENT = "2026-12-14";
export interface InventedBoard { day: string; read_at: string; rows: Record<"1" | "2", BoardRow[]>; books: Record<string, BookUnit[]>;
  /** Who comes when, and what else stands beside the rows; absent in the file, laid on by a day without a lesson. */ next?: NonNullable<Board["next"]>; beside?: Partial<Board> }

let seeded: MemoryStore | undefined, board: InventedBoard | undefined;
/** The seeded store, a new one at each call; it is made once. */
export function freshStore(): MemoryStore {
  if (!seeded) seed(seeded = new MemoryStore(JSON.parse(readFileSync(SCHEMA, "utf8"))));
  return seeded.copy();
}
export const rowsOf = (s: MemoryStore, part: 1 | 2): BoardRow[] => s.fn("sql_board", { students: PUPIL_LIST.filter((p) => p.part === part).map((p) => p.key), today: TODAY, recent: RECENT }) as BoardRow[];

export const inventedBoard = (): InventedBoard => structuredClone(board ??= made());
function made(): InventedBoard {
  const s = freshStore();
  return { day: TODAY, read_at: SEED_TIME, rows: { 1: rowsOf(s, 1), 2: rowsOf(s, 2) }, books: Object.fromEntries(BOOKS.map((b) => [b.code, s.fn("sql_book", { edition: b.code }) as BookUnit[]])) };
}

if (import.meta.main) {
  const path = join(import.meta.dir, "board.json"), text = JSON.stringify(inventedBoard(), null, 1) + "\n";
  if (process.argv.includes("--check")) process.exit(readFileSync(path, "utf8") === text ? 0 : 1);
  writeFileSync(path, text);
}
