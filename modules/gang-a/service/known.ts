/**
 * The functions of the contract are pure and ask by name, at once; the store answers later. So they run with what is known, what they
 * miss is read, and they run again: what comes of a run that missed something is thrown away.
 */
import { canonical } from "../contract/canonical.ts";
import type { PressContext } from "../contract/messages/context.ts";
import type { StoredObject } from "../contract/store/memory.ts";
import type { Store } from "./store.ts";

export interface Lookup extends Pick<PressContext, "find" | "was" | "ask"> {
  /** Does the store hold what this press did? `agent`: whoever pressed, for the store counts him to the id of the batch. */
  knows: (tap: string, agent: string) => boolean;
}
/** Each is a process of the engine; more at once would take the processor from the next press. */
const AT_ONCE = 4;
/** `ont read` accepts at most 32 reads per process. */
const READ_MAX = 32;

async function runAtMost(tasks: readonly (() => Promise<void>)[], limit: number, aborted: () => boolean, fail: () => void): Promise<void> {
  if (tasks.length === 0 || limit <= 0) return;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (!aborted()) {
      const task = tasks[next++];
      if (!task) return;
      try { await task(); } catch (e) { fail(); throw e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

export async function known<T>(store: Store, what: (l: Lookup) => T): Promise<T> {
  const told = new Map<string, unknown>();
  for (;;) {
    const finds = new Map<string, { type: string; key: string }>();
    const missing = new Map<string, () => Promise<unknown>>();
    const look = <A>(id: string, ask: () => Promise<A>, until: A): A => { if (!told.has(id)) missing.set(id, ask); return told.has(id) ? told.get(id) as A : until; };
    const got = what({
      find: (type, key) => {
        const id = `get ${type.length}:${type}:${key}`;
        if (store.gets) {
          if (!told.has(id) && !finds.has(id)) finds.set(id, { type, key });
          return told.has(id) ? told.get(id) as StoredObject | null : null;
        }
        return look<StoredObject | null>(id, () => store.get(type, key), null);
      },
      was: (type, key, revision) => look<StoredObject | null>(`was ${type}:${key} ${revision}`, () => store.was(type, key, revision), null),
      // No rows, until the store has told them.
      ask: (fn, args) => look<unknown>(`fn ${fn} ${canonical(args)}`, () => store.fn(fn, args, true), []),
      // Known, until the store says otherwise: so a search for the first that is missing asks for all of them in one go.
      knows: (tap, agent) => look(`tap ${tap} ${agent}`, () => store.applied(tap, agent), true),
    });
    if (finds.size === 0 && missing.size === 0) return got;
    let failed = false;
    const aborted = (): boolean => failed;
    const fail = (): void => { failed = true; };
    const otherTasks = [...missing].map(([id, ask]) => async () => { told.set(id, await ask()); });
    if (finds.size > 0 && store.gets) {
      const entries = [...finds.entries()];
      const getsSlots = Math.min(AT_ONCE, Math.ceil(entries.length / READ_MAX));
      const otherSlots = AT_ONCE - getsSlots;
      const readAll = async (): Promise<void> => {
        try {
          const values = await store.gets!(entries.map(([, ref]) => ref));
          if (values.length !== entries.length) throw new Error("gets: wrong answer length");
          for (let i = 0; i < entries.length; i++) told.set(entries[i]![0], values[i]!);
        } catch (e) { fail(); throw e; }
      };
      // Reserve `getsSlots` for `store.gets` so `was`/`ask`/`knows` beside it never push total processes past AT_ONCE.
      if (otherSlots > 0 && otherTasks.length > 0) await Promise.all([readAll(), runAtMost(otherTasks, otherSlots, aborted, fail)]);
      else { await readAll(); await runAtMost(otherTasks, AT_ONCE, aborted, fail); }
      continue;
    }
    await runAtMost(otherTasks, AT_ONCE, aborted, fail);
  }
}
