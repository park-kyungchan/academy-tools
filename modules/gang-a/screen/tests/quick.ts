/**
 * The page's two pauses after a letter (`TYPING_MS` before it asks, `KEEP_AFTER_MS` before a text is kept) at a tenth of their length,
 * for the test files that type a lot: the order and the proportion stay, only the waiting goes. Nothing else is touched. The real
 * lengths are held by `quick.test.ts`.
 */
import { afterAll, beforeAll } from "bun:test";
import { KEEP_AFTER_MS, TYPING_MS } from "../job.ts";

export const TENTH = 10;
const PAUSES = new Set([TYPING_MS, KEEP_AFTER_MS]);

export function quickPauses(): void {
  let real: typeof setTimeout | undefined;
  beforeAll(() => {
    const kept = real = globalThis.setTimeout;
    const quick = (f: (...a: unknown[]) => void, ms?: number, ...a: unknown[]): ReturnType<typeof setTimeout> => kept(f, ms !== undefined && PAUSES.has(ms) ? ms / TENTH : ms, ...a);
    globalThis.setTimeout = Object.assign(quick, kept) as unknown as typeof setTimeout;
  });
  afterAll(() => { if (real) globalThis.setTimeout = real; });
}
