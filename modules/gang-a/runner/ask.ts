/**
 * The side of the service: `OpAnswers` (service/jobs.ts), filled by the runner over its socket. The service imports this file and
 * nothing else of the runner. It gives its files by content and gets text back, so neither process reads in the directory of the other.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Call } from "../contract/job/kind.ts";
import type { Outcome } from "../contract/ops/table.ts";
import type { FactsAsk } from "./facts.ts";
import type { FilmsAnswer, FilmsAsk, PrestudyResult, ResultsAnswer, ResultsAsk } from "./results.ts";
export type { FilmsAnswer, FilmsAsk, PrestudyResult, ResultsAnswer, ResultsAsk };

export interface Answers {
  ask(call: Call): Promise<Outcome | null>; others(job: string, input: unknown): Promise<Record<string, unknown>>;
  /** Reads a pupil's results into the store (contract R57). Null: there was nobody, or the connection broke off. */
  results(q: ResultsAsk): Promise<ResultsAnswer | null>;
  /** Reads a pupil's pre-study films (R97). Null: nobody answered, or the answer was not of this form. */
  films(q: FilmsAsk): Promise<FilmsAnswer | null>;
  /** A page of a file by its digest, or the card of an item. Null: there is none, or nobody. */
  picture(of: { digest: string; n: number } | { item: string }): Promise<Uint8Array | null>;
  /** Ends the runner's resting pause right away when a press asks for an effect. Best effort. */
  wake?(): Promise<void>;
}

/** Longer than any reading takes, with the ones that stand before it. */
const WAIT_MS = 8 * 60_000;
/** A pupil is several readings, and all others stand before each of them. */
const RESULTS_MS = 60 * 60_000;
/** A pupil's films wait behind other calls, with their own limit of ten minutes. */
const FILMS_MS = 10 * 60_000;

export function runnerAnswers(socket: string, waitMs = WAIT_MS): Answers {
  const get = async (q: FactsAsk, ms = waitMs): Promise<Response | null> => {
    if (!existsSync(socket)) return null;
    try { return await fetch("http://runner/", { unix: socket, method: "POST", body: JSON.stringify(q), signal: AbortSignal.timeout(ms) } as RequestInit); } catch { return null; }
  };
  const post = async (q: FactsAsk, ms?: number): Promise<unknown> => { try { return (await (await get(q, ms))?.json()) ?? null; } catch { return null; } };
  return {
    async ask(c) {
      const paths = Object.entries(c.input).filter(([, v]) => typeof v === "string" && v.startsWith("/")).map(([k]) => k);
      const dirs = new Set(paths.map((k) => dirname(String(c.input[k]))));
      if (dirs.size > 1) return { is: "refused", code: "input_invalid" };
      const [dir] = dirs, files: Record<string, string> = {};
      // Everything the service has written for this view so far; what a call of the runner made lies there already.
      if (dir) for (const n of readdirSync(dir)) if (statSync(join(dir, n)).isFile()) files[n] = readFileSync(join(dir, n), "utf8");
      const input = Object.fromEntries(Object.entries(c.input).map(([k, v]) => [k, paths.includes(k) ? basename(String(v)) : v]));
      return await post({ ask: "op", view: dir ? basename(dir) : "none", op: c.op, input, paths, files, ...(c.gives ? { gives: c.gives } : {}) }) as Outcome | null;
    },
    results: async (q) => { const a = await post({ ask: "results", student: q.student, books: [...q.books], ...(q.fresh ? { fresh: true } : {}) }, RESULTS_MS); return a !== null && typeof a === "object" && "differs" in a ? a as ResultsAnswer : null; },
    films: async (q) => {
      const a = await post({ ask: "films", student: q.student, ...(q.fresh ? { fresh: true } : {}) }, FILMS_MS);
      return a !== null && typeof a === "object" && !Array.isArray(a) && !("is" in a) && ("films" in a || "none" in a || "code" in a) ? a as FilmsAnswer : null;
    },
    picture: async (of) => {
      const r = await get("item" in of ? { ask: "card", item: of.item } : { ask: "page", digest: of.digest, n: of.n });
      try { return r === null || (r.headers.get("content-type") ?? "").startsWith("application/json") ? null : new Uint8Array(await r.arrayBuffer()); } catch { return null; }
    },
    others: async (job, input) => ((await post({ ask: "others", job, input })) ?? {}) as Record<string, unknown>,
    wake: async () => { await get({ ask: "wake" }, Math.min(waitMs, 2000)); },
  };
}
