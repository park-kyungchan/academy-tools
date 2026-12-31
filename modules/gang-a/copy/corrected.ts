/**
 * What he judged anew on the screen after a copy had closed it by his answer. One list for a host, beside the list of the pupils: `back`
 * writes it, and every later copy reads it, or his older answer would close the same thing once more in his name (B28). It only grows in time,
 * keeping for each key the latest deciding press and its time.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isCopied } from "../contract/keys.ts";
import { CopyRefusal, writeWhole } from "./places.ts";
import type { Memory } from "./sources.ts";
import type { Reader } from "./store.ts";

const keyOf = (v: unknown): string => (v as { native_key?: string } | undefined)?.native_key ?? "";
/** `about`: the key of the answer or section, or of the decision itself where it closed neither. */
export interface Corrected { kind: string; about: string; decision: string; by: string; pressed: string }
/** The latest correction known for one key; empty `by` and `pressed` mean an old key-only entry whose time is unknown. */
export interface LatestCorrection { by: string; pressed: string }
export type Corrections = ReadonlyMap<string, LatestCorrection>;

const isLater = (prev: LatestCorrection | undefined, next: LatestCorrection, prevDepth = -1, nextDepth = -1): boolean => {
  if (!prev) return true;
  if (!prev.pressed) return Boolean(next.pressed);
  if (!next.pressed) return false;
  const a = Date.parse(prev.pressed), b = Date.parse(next.pressed);
  if (!Number.isNaN(a) && !Number.isNaN(b) && a !== b) return b > a;
  if (prev.pressed !== next.pressed) return next.pressed > prev.pressed;
  if (prevDepth !== nextDepth) return nextDepth > prevDepth;
  return next.by > prev.by;
};

/** Every decision of the copy that a later one of his corrects (including chains and marks that reopen it), keeping the latest per copied decision. */
export function correctedCopies(t: Reader): Corrected[] {
  const about = new Map<string, string>();
  for (const { props: p } of t.all("item_verdict")) about.set(keyOf(p["decision"]), keyOf(p["attempt_item"]));
  for (const { props: p } of t.all("section_verdict")) about.set(keyOf(p["decision"]), `${keyOf(p["student"])}|${keyOf(p["section"])}`);
  const decisions = new Map(t.all("lesson_decision").map((o) => [o.key, o.props]));
  const items = new Map(t.all("attempt_item").map((o) => [o.key, o.props]));
  const marks = new Map(t.all("answer_mark").map((o) => [o.key, o.props]));
  const trace = (map: Map<string, Record<string, unknown>>, start: string, field: string): { root: string; depth: number } | null => {
    const seen = new Set<string>();
    let cur = start, depth = 0;
    while (cur && !seen.has(cur)) {
      if (isCopied(cur)) return { root: cur, depth };
      seen.add(cur);
      cur = keyOf(map.get(cur)?.[field]);
      depth++;
    }
    return null;
  };
  const depthOf = (map: Map<string, Record<string, unknown>>, start: string, field: string): number => {
    const seen = new Set<string>();
    let cur = start, depth = 0;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const next = keyOf(map.get(cur)?.[field]);
      if (!next) break;
      cur = next;
      depth++;
    }
    return depth;
  };
  const best = new Map<string, { row: Corrected; depth: number }>();
  const keep = (row: Corrected, depth: number): void => {
    const was = best.get(row.decision);
    if (!was || isLater(was.row, row, was.depth, depth)) best.set(row.decision, { row, depth });
  };
  for (const { key: by, props: p } of t.all("lesson_decision")) {
    const was = keyOf(p["supersedes"]);
    if (!was) continue;
    const hit = trace(decisions, was, "supersedes");
    if (!hit) continue;
    keep({ kind: String(p["kind"]), about: about.get(hit.root) ?? about.get(was) ?? hit.root, decision: hit.root, by, pressed: String(p["tapped_at"]) }, hit.depth + 1);
  }
  // An answer closed by the copy that he then marks wrong or blank (e.g. right, then wrong again) is open without any `supersedes`.
  for (const { key: by, props: p } of t.all("answer_mark")) {
    const result = p["result"];
    if (result !== "wrong" && result !== "blank") continue;
    const itemKey = keyOf(p["attempt_item"]), item = items.get(itemKey);
    if (!item || item["state"] !== "open" || p["unsolved"] !== undefined) continue;
    const hit = trace(decisions, keyOf(item["decision"]), "supersedes");
    if (!hit) continue;
    keep({ kind: "mark_answer", about: itemKey, decision: hit.root, by, pressed: String(p["tapped_at"]) }, hit.depth + 1 + depthOf(marks, by, "corrects"));
  }
  return [...best.values()].map((x) => x.row).sort((a, b) => a.about.localeCompare(b.about));
}

export const correctedAt = (pupils: string): string => join(dirname(pupils), "corrected.json");
/** Objects `{ about, by, pressed }` (or full rows of `back/corrected.json`), or old keys alone (counted as unknown time). */
function readList(file: string): Map<string, LatestCorrection> {
  let x: unknown;
  try { x = JSON.parse(readFileSync(file, "utf8")); } catch { /* said below */ }
  if (!Array.isArray(x)) throw new CopyRefusal("corrections_broken", file);
  const out = new Map<string, LatestCorrection>();
  for (const k of x as unknown[]) {
    let about: string, next: LatestCorrection;
    if (typeof k === "string" && k.length > 0) {
      about = k; next = { by: "", pressed: "" };
    } else if (k !== null && typeof k === "object" && !Array.isArray(k)) {
      const o = k as { about?: unknown; by?: unknown; pressed?: unknown };
      if (typeof o.about !== "string" || !o.about || typeof o.by !== "string" || typeof o.pressed !== "string" || (o.by === "") !== (o.pressed === "")) throw new CopyRefusal("corrections_broken", file);
      about = o.about; next = { by: o.by, pressed: o.pressed };
    } else throw new CopyRefusal("corrections_broken", file);
    if (isLater(out.get(about), next)) out.set(about, next);
  }
  return out;
}
/** Written also when it is empty: that it is there says that `back` has looked. Only grows in time: an older correction never replaces a later one. */
export function growCorrected(pupils: string, more: readonly Corrected[]): void {
  const file = correctedAt(pupils), kept = existsSync(file) ? readList(file) : null, next = new Map(kept ?? []);
  let changed = kept === null;
  for (const x of more) {
    const c: LatestCorrection = { by: x.by, pressed: x.pressed };
    if (isLater(next.get(x.about), c)) { next.set(x.about, c); changed = true; }
  }
  if (!changed) return;
  const rows = [...next].sort(([a], [b]) => a.localeCompare(b)).map(([about, c]) => (c.by && c.pressed ? { about, by: c.by, pressed: c.pressed } : about));
  writeWhole(file, JSON.stringify(rows, null, 1));
}
/** For a store that stands on version 7 itself: what the list has and what the store knows, the later one of each. */
export function correctedWith(pupils: string, more: readonly Corrected[]): Corrections {
  const file = correctedAt(pupils), out = new Map(existsSync(file) ? readList(file) : []);
  for (const x of more) if (isLater(out.get(x.about), { by: x.by, pressed: x.pressed })) out.set(x.about, { by: x.by, pressed: x.pressed });
  return out;
}
/** For a copy. A store that `back` wrote, without the list that `back` wrote with it: nobody could say what he corrected in between. */
export function correctedFor(m: Memory, pupils: string): Corrections {
  const file = correctedAt(pupils);
  if (existsSync(file)) return readList(file);
  if (m.returned) throw new CopyRefusal("corrections_missing", `this store came from \`back\`; lay its corrected.json beside ${pupils}, or name that list with --pupils`);
  return new Map();
}
