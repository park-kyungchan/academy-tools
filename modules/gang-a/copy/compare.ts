/**
 * The report that decides. The old objects are read again from the old file and compared here by themselves, so
 * a mistake of the writer or of the derivation cannot agree with itself.
 */
import { rekey, storeRef as ref } from "../contract/keys.ts";
import { CLOCKED, keyIn, OLD_ORDER, TOOL, type Step } from "./derive.ts";
import type { Memory } from "./sources.ts";
import { differing, type Reader } from "./store.ts";

export interface Difference { what: "missing" | "changed" | "extra" | "whose"; type: string; key: string; fields: string[] }
export interface Compared { counts: Record<string, { old: number; now: number }>; differences: Difference[] }
type Props = Record<string, unknown>;

/** The old content under the new keys. Only a reference changes; no text is touched, also where it holds a name. */
export function moved(props: Props, pupils: Readonly<Record<string, string>>): Props {
  return Object.fromEntries(Object.entries(props).map(([k, v]) => {
    const r = v as { object_type?: string; native_key?: string } | null;
    return [k, r && typeof r === "object" && typeof r.native_key === "string" ? ref(r.object_type!, rekey(r.native_key, pupils)) : v];
  }));
}

function against(expected: Map<string, Map<string, Props>>, t: Reader, mine: (type: string, props: Props) => boolean): Compared {
  const out: Compared = { counts: {}, differences: [] };
  for (const [type, want] of expected) {
    const have = new Map(t.all(type).filter((o) => mine(type, o.props)).map((o) => [keyIn(type, o), o.props]));
    out.counts[type] = { old: want.size, now: have.size };
    for (const [key, props] of want) {
      const h = have.get(key);
      if (!h) { out.differences.push({ what: "missing", type, key, fields: [] }); continue; }
      const fields = differing(props, h, CLOCKED[type]);
      if (fields.length) out.differences.push({ what: "changed", type, key, fields });
    }
    for (const key of have.keys()) if (!want.has(key)) out.differences.push({ what: "extra", type, key, fields: [] });
  }
  return out;
}
/** Every object of version 6: the same number, the same content, under the new keys; what the copy added is set apart. */
export function compareOld(m: Memory, t: Reader, pupils: Readonly<Record<string, string>>): Compared {
  const want = new Map<string, Map<string, Props>>(OLD_ORDER.map((type) => [type, new Map()]));
  for (const o of m.objects) (want.get(o.type) ?? want.set(o.type, new Map()).get(o.type)!).set(rekey(o.key, pupils), moved(o.props, pupils));
  return against(want, t, (type, props) => type !== "observation" || props["tool"] !== TOOL);
}
/**
 * Every object made from the cache and the day files, and nothing beside them. `types`: all that the store can hold, so that one of a
 * type this command never makes (a verdict, an effect, a gate) is found as well.
 */
export function compareNew(steps: readonly Step[], t: Reader, types: readonly string[] = []): Compared {
  const old: readonly string[] = OLD_ORDER, want = new Map<string, Map<string, Props>>(types.filter((x) => !old.includes(x)).map((x) => [x, new Map()]));
  for (const m of steps.filter((s) => s.of === "sources").flatMap((s) => s.makes)) (want.get(m.type) ?? want.set(m.type, new Map()).get(m.type)!).set(m.key, m.props);
  return against(want, t, (type, props) => type !== "observation" || props["tool"] === TOOL);
}
