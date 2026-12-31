/** One runner and no second: a lock that the system frees when the process is gone, however it went. */
import { Database } from "bun:sqlite";
import { chmodSync } from "node:fs";

/** Null when another runner holds it. */
export function alone(path: string): { free: () => void } | null {
  const db = new Database(path, { create: true });
  chmodSync(path, 0o600);
  db.run("PRAGMA busy_timeout = 0");
  try { db.run("BEGIN EXCLUSIVE"); } catch (e) { db.close(); if ((e as { code?: string }).code?.startsWith("SQLITE_BUSY")) return null; throw e; }
  return { free: () => { db.run("ROLLBACK"); db.close(); } };
}
