/** What the parts of `fromPress` share: where the actions of one press gather, who pressed, and how a part says no. */
import type { StoreAction } from "../effect/store.ts";
import { storeRef as ref, type StoreRef } from "../keys.ts";
import type { PressContext } from "../messages/context.ts";
import type { Press } from "../messages/press.ts";
import type { StoredObject } from "./memory.ts";

type Props = Readonly<Record<string, unknown>>;
/** A refusal of the service. It ends the making at once, so nothing of a refused press can reach the store. */
export class Refused extends Error {
  constructor(readonly code: string, readonly field?: string) { super(code); }
}
export function no(code: string, field?: string): never { throw new Refused(code, field); }

export interface Making<P extends Press = Press> {
  p: P; c: PressContext;
  /** Teacher, device and time of the tap: every object that keeps a word of his names them (R56). */
  who: Record<string, unknown>;
  made: StoreAction[];
  add: (action_type: string, parameters: Record<string, unknown>) => void;
}
export function making<P extends Press>(p: P, c: PressContext): Making<P> {
  const made: StoreAction[] = [];
  return { p, c, made, who: { teacher: ref("teacher", c.teacher), device: p.device, tapped_at: p.at }, add: (action_type, parameters) => { made.push({ action_type, parameters }); } };
}

export const refs = (type: string, keys: readonly string[]): StoreRef[] => keys.map((k) => ref(type, k));
export const keyOf = (v: unknown): string | undefined => (typeof v === "object" && v !== null && "native_key" in v ? String(v.native_key) : undefined);
export const keysOf = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap((x) => keyOf(x) ?? []) : []);
export const the = (c: PressContext, type: string, key: string): StoredObject => c.find(type, key) ?? no(`${type}_missing`);
export const rows = <T>(c: PressContext, fn: string, args: Props): T[] => { const a = c.ask(fn, args); return Array.isArray(a) ? (a as T[]) : []; };
export const count = (c: PressContext, fn: string, args: Props): number => { const a = c.ask(fn, args); return typeof a === "number" ? a : 0; };
/** Did he see this object as it was when the page was drawn? A correction must; a revision that is older comes back as a question. */
export const saw = (p: Press, id: string): boolean => (p.saw[id] ?? "") !== "";
export const splitId = (id: string): [type: string, key: string] => [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];

/** The day in Seoul: between midnight and nine in the morning UTC still has yesterday. */
export const dayIn = (utc: string): string => new Date(Date.parse(utc) + 9 * 3_600_000).toISOString().slice(0, 10);
/** A blank one is as wrong as a wrong one; an unread one is neither yet. */
export const isWrong = (result: string): boolean => result === "wrong" || result === "blank";
