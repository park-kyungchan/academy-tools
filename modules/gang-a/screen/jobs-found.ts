/**
 * The faces that the parts have brought: every `jobs/<job>.ts`, by its default export. Nobody writes a list, so two parts never touch the
 * same file. Here the directory is read; for the page `build.ts` writes the imports in place of this file.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Face } from "./frame.ts";

const dir = join(import.meta.dir, "jobs");
export const jobFiles = (): string[] => { try { return readdirSync(dir).filter((f) => f.endsWith(".ts")).sort(); } catch { return []; } };
export const FOUND: readonly Face[] = await Promise.all(jobFiles().map(async (f) => ((await import(join(dir, f))) as { default: Face }).default));
