/** The service's file `presses` (contract R52): which presses the store kept, and who pressed. Only read here, and read again only when it changed. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { readPresses, type PressLine } from "../contract/effect/restore.ts";

export interface KeptPresses {
  /** Null when the service has not begun its file: then nobody can say what the store has lost. */
  read(): readonly PressLine[] | null;
  /** The teacher of a press, without whom the store cannot be asked for it (the action id of the engine counts the agent). */
  by(tap: string): string;
}
export class PressesFile implements KeptPresses {
  #state = ""; #lines: readonly PressLine[] | null = null; #by = new Map<string, string>();
  constructor(readonly path: string) {}
  read(): readonly PressLine[] | null {
    if (!existsSync(this.path)) { this.#state = ""; this.#lines = null; return null; }
    const s = statSync(this.path), state = `${s.ino} ${s.size} ${s.mtimeMs}`;
    if (state === this.#state) return this.#lines;
    const text = readFileSync(this.path, "utf8");
    this.#lines = readPresses(text);
    this.#by = new Map(text.split("\n").flatMap((raw): [string, string][] => { try { const l = JSON.parse(raw) as { tap?: unknown; by?: unknown }; return typeof l.tap === "string" && typeof l.by === "string" ? [[l.tap, l.by]] : []; } catch { return []; } }));
    this.#state = state;
    return this.#lines;
  }
  by(tap: string): string { return this.#by.get(tap) ?? ""; }
}
