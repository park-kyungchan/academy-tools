/**
 * The process: `bun runner/main.ts <settings.json>`. It ends with 0 after SIGTERM, with 4 when another runner works, with 1 on an error;
 * then the unit starts it again. `--first`, once at the installation, says that nothing went out from here yet.
 */
import { join } from "node:path";
import { describeOp, OP_IDS } from "../contract/ops/table.ts";
import { alone } from "./alone.ts";
import { outlive, programs } from "./calls.ts";
import { Facts, listen } from "./facts.ts";
import { digestOfText, Files } from "./files.ts";
import { Journal } from "./journal.ts";
import { placeOf, stdout } from "./log.ts";
import { PressesFile } from "./presses.ts";
import { Turns } from "./resources.ts";
import { Runner } from "./runner.ts";
import { Says } from "./says.ts";
import { readSettings, type RunnerSettings } from "./settings.ts";
import { OntStore, StoreAway } from "./store.ts";

const AWAY_MS = 3000;
export const LONGEST_S = Math.max(...OP_IDS.map((id) => describeOp(id).timeoutS));

/** Waits, and stops waiting when it is told to end. A wake that arrives while nothing sleeps ends the next sleep at once. */
export function sleeper(): { sleep: (ms: number) => Promise<void>; wake: () => void } {
  let woke = false;
  const ends = new Set<() => void>();
  return {
    sleep: (ms) => {
      if (woke) { woke = false; return Promise.resolve(); }
      return new Promise((done) => {
        let t: ReturnType<typeof setTimeout>;
        const end = (): void => { clearTimeout(t); ends.delete(end); done(); };
        t = setTimeout(() => { ends.delete(end); done(); }, ms);
        ends.add(end);
      });
    },
    wake: () => {
      if (ends.size > 0) for (const end of [...ends]) end();
      else woke = true;
    },
  };
}

export async function main(s: RunnerSettings, stopped: AbortSignal, more: Record<string, string> = {}): Promise<number> {
  process.umask(0o077);
  const now = Date.now, log = stdout(now), files = new Files(s.plans, join(s.state, "files"), s.worker), only = alone(join(s.state, "lock"));
  if (!only) { log("another_runner"); return 4; }
  // By the place of its files, so that it finds the calls of the runner before it and of no other.
  const mark = digestOfText(s.state).slice(0, 24), says = new Says(s.runner_says), turns = new Turns(), run = programs(s, mark, more);
  try {
    const left = await outlive(mark, LONGEST_S);
    if (left) log("outlived", { n: left });
    const journal = new Journal(join(s.state, "journal"), now), store = new OntStore({ ont: s.ont, dir: s.store }), { sleep, wake } = sleeper();
    const runner = new Runner({ store, journal, presses: new PressesFile(s.presses), files, run, turns, says, log, now, pause: sleep, settings: s, announced: join(s.state, "restored"), soon: wake });
    const door = s.socket ? listen(new Facts({ store, files, run, turns, says, log, now, addresses: s.addresses, cardHosts: s.card_hosts, prints: () => runner.prints, results: join(s.state, "results.json"), quiet: () => runner.quiet(), wake }), s.socket, log) : null;
    const stop = (): void => { runner.stop(); wake(); };
    if (stopped.aborted) stop(); else stopped.addEventListener("abort", stop);
    log("started", { code: `effects_${s.effects}` });
    try {
      for (let away = false; !runner.stopping;) {
        let wait;
        try { wait = await runner.round(); if (away) log("store_here"); away = false; } catch (e) {
          if (!(e instanceof StoreAway)) throw e;
          if (!away) log("store_away", { code: e.code });
          away = true; wait = AWAY_MS;
        }
        if (wait > 0 && !runner.stopping) await sleep(wait);
      }
    } finally {
      runner.stop(); // a lane that is still planning begins nothing
      wake();
      try { await runner.landed(); } finally { await door?.stop(); journal.close(); }
    }
    log("stopped");
    return 0;
  } catch (e) { log("failed", { code: placeOf(e) }); return 1; } finally { says.leaves(); only.free(); }
}

if (import.meta.main) {
  const [file, first] = process.argv.slice(2);
  if (!file) { console.error("bun runner/main.ts <settings.json> [--first]"); process.exit(2); }
  const s = readSettings(file);
  if (first === "--first") { Journal.first(join(s.state, "journal"), Date.now); process.exit(0); }
  const end = new AbortController();
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { end.abort(); });
  process.exit(await main(s, end.signal));
}
