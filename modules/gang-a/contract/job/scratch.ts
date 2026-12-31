/** Directories of a test or a trial: gone when the process ends, so that a thousand runs leave nothing in /tmp. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made: string[] = [];
/** `bun test` ends without the event, so each test file calls it itself. */
export const sweep = (): void => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); };
process.on("exit", sweep);

export function scratch(name: string): string {
  const d = mkdtempSync(join(tmpdir(), `gang-a-${name}-`));
  made.push(d);
  return d;
}
