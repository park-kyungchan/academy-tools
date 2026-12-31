/** One line for each thing that happened, for the journal of the unit: keys, kinds and codes. No text and no key of a pupil. */
export interface Said { effect?: string; kind?: string; op?: string; code?: string; ms?: number; n?: number }
export type Log = (what: string, said?: Said) => void;

/** A code of another program is written only when it looks like one. */
const word = (s: string): string => (/^[A-Za-z0-9._:-]{1,100}$/.test(s) ? s : "unreadable");
export const line = (at: string, what: string, s: Said = {}): string =>
  [at, what, ...Object.entries(s).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${typeof v === "number" ? Math.round(v) : word(String(v))}`)].join(" ");
export const stdout = (now: () => number): Log => (what, said) => { console.log(line(new Date(now()).toISOString(), what, said)); };

/** Where an error of our own arose. Its message may quote what it could not read, so it is never written. */
export function placeOf(e: unknown): string {
  const at = e instanceof Error ? /([A-Za-z0-9_.-]+\.ts):(\d+)/.exec((e.stack ?? "").split("\n").slice(1).join("\n")) : null;
  return `${e instanceof Error ? e.name : "error"}:${at ? `${at[1]}:${at[2]}` : "unknown"}`;
}
