/**
 * Did the store come back from a dump? The service asks before it takes the first press, and whenever the store answers again after it was
 * away (contract R52). It only finds out: what was lost is worked out, held and written down by the runner, and until that is done no
 * press is taken.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readJournal, readPresses, wasRestored, type JournalLine } from "../contract/effect/restore.ts";
import type { Kept } from "./kept.ts";
import { known } from "./known.ts";
import type { Store } from "./store.ts";

/** A dump loses the newest first, so the newest calls show it: a start after months must not ask for every effect there ever was. */
const NEWEST = 20;
function newest(journal: readonly JournalLine[]): JournalLine[] {
  const last = new Set<string>();
  for (const l of [...journal].reverse()) if ("effect" in l && last.size < NEWEST) last.add(l.effect);
  const moved = journal.findLast((l) => l.is === "begun" || (l.is === "ended" && l.state !== "queued" && l.state !== "waiting"));
  if (moved && "effect" in moved) last.add(moved.effect);
  return journal.filter((l) => !("effect" in l) || last.has(l.effect));
}
const read = (path: string): string | null => (existsSync(path) ? readFileSync(path, "utf8") : null);

export class Restored {
  /** When it was found out; null while the store is the one that we know. */
  since: Date | null = null;
  constructor(private readonly o: { store: Store; kept: Kept; /** The runner's own file; whoever restores a dump lays the word `restored` beside it. */ journal: string; now: () => Date }) {}

  /** Whether an operator laid down the `restored` announcement file beside the runner's journal. */
  announced(): boolean { return existsSync(join(dirname(this.o.journal), "restored")); }

  /** True while no press may be taken. Asked again every few seconds, so that a line that was read a moment too early holds nobody for ever. */
  async look(): Promise<boolean> {
    const { store, kept, journal: path } = this.o, journal = readJournal(read(path)), presses = readPresses(read(kept.path));
    const effects = await store.any("effect"), announced = this.announced();
    const older = await known(store, ({ find, knows }) => wasRestored(announced, journal && newest(journal), presses, { find, knows: (tap) => knows(tap, kept.by(tap)), anyEffect: effects }));
    if (!older) this.since = null; else this.since ??= this.o.now();
    return older;
  }
}
