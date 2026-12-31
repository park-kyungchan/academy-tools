/**
 * What others did in the store since this command made it, told from the log of the store. A row that the log gave and that is gone, or
 * that holds something the log does not say, was changed behind its back: that is a difference, whoever wrote it.
 */
import { canonical } from "../contract/effect/approval.ts";
import { compareOld, type Difference } from "./compare.ts";
import type { Memory } from "./sources.ts";
import { differing, idOf, type Edit, type Ledger, type Reader } from "./store.ts";

export interface Since {
  /** Rows that are gone, changed or there without an action. */ unexplained: Difference[];
  /** Rows by type that the copy did not make. */ added: Record<string, number>;
  /** Rows by type that the copy made and a later action changed. */ changed: Record<string, number>;
  isNew: (o: { type: string; key: string }) => boolean;
  touched: (o: { type: string; key: string }) => boolean;
}
const count = (rows: readonly { type: string }[]): Record<string, number> => Object.fromEntries([...Map.groupBy(rows, (r) => r.type)].map(([t, xs]) => [t, xs.length] as const).sort(([a], [b]) => a.localeCompare(b)));

export function since(l: Ledger): Since {
  const first = new Map<string, Edit>(), last = new Map<string, Edit>(), unexplained: Difference[] = [];
  for (const e of l.edits) { const id = idOf(e); if (!first.has(id)) first.set(id, e); last.set(id, e); }
  for (const [id, e] of last) {
    const h = l.heads.get(id), told = l.told.get(id) ?? {};
    if (!h) { unexplained.push({ what: "missing", type: e.type, key: e.key, fields: [] }); continue; }
    if (h.retracted) continue; // by an action, or its revision would not be the last one
    const fields = differing(told, h.fields);
    if (h.revision !== e.revision || fields.length) unexplained.push({ what: "changed", type: e.type, key: e.key, fields });
  }
  for (const id of l.heads.keys()) if (!last.has(id)) { const [type, key] = id.split("\n") as [string, string]; unexplained.push({ what: "extra", type, key, fields: [] }); }
  const isNew = (o: { type: string; key: string }): boolean => first.get(idOf(o))?.copied !== true, touched = (o: { type: string; key: string }): boolean => last.get(idOf(o))?.copied === false;
  return { unexplained, added: count([...first.values()].filter((e) => !e.copied)), changed: count([...last.values()].filter((e) => !e.copied && !isNew(e))), isNew, touched };
}

/** The first store against what stands now: each of its rows is there, or an action of somebody else changed it. */
export function againstFirst(m: Memory, t: Reader, pupils: Readonly<Record<string, string>>, s: Since | null): Difference[] {
  return compareOld(m, t, pupils).differences.filter((d) => !s || !(d.what === "extra" ? s.isNew(d) : d.what === "changed" && s.touched(d)));
}
/** Each once, with the fields that every look found. */
export function together(...lists: readonly Difference[][]): Difference[] {
  const out = new Map<string, Difference>();
  for (const d of lists.flat()) { const id = canonical([d.what, d.type, d.key]), was = out.get(id); out.set(id, was ? { ...was, fields: [...new Set([...was.fields, ...d.fields])].sort() } : d); }
  return [...out.values()];
}
/** The old word of each pupil gives the key it has here, for the comparison with a store under the old words. */
export const keysOfWords = (words: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(words).map(([key, word]) => [word, key]));
