/**
 * What the service keeps in `lesson_decision.seen` for every turn of the decision loop (specs/gang-a/loop.md Q6, Q8, Q9, Q13): what a rule
 * knew and proposed, what a stopped rule would have said, what an offer rested on, what he changed in a text. The form of version 7 stands.
 * Pure. A value has at most 600 characters, the rows of one kind together at most 3,600 bytes.
 */
import { bytesIn } from "../bounds.ts";
import { canonical } from "../canonical.ts";
import type { HomeworkBookSection } from "./propose.ts";
import { normalizeHomeworkUnits } from "./propose.ts";

export interface SeenRow {
  what: string;
  value: string;
  key: string;
  revision: string;
  read_at: string;
}

export const RULE_CHUNK_CHARS = 600;
export const RULE_MAX_BYTES = 3_600;

/** Q8: text approval kinds whose line diff against an unedited draft is kept in `seen`. */
const DIFFED_TEXTS: ReadonlySet<string> = new Set(["daily_record", "study_report", "alimtalk"]);
export const isDiffedText = (kind: string): boolean => DIFFED_TEXTS.has(kind);

/** Prefixes owned by the service alone (`seen_reserved` if sent by a page). */
export const hasReservedSeen = (seen: readonly { what: string }[]): boolean =>
  seen.some((r) => r.what.startsWith("rule.") || r.what.startsWith("text."));

/** Split a string into chunks of at most `maxChars` UTF-16 code units without splitting surrogate pairs. */
function chunkText(text: string, maxChars = RULE_CHUNK_CHARS): string[] {
  if (text.length === 0) return [""];
  const chunks: string[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(text.length, i + maxChars);
    // Do not split a surrogate pair across two chunks.
    if (end < text.length) {
      const code = text.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end--;
    }
    chunks.push(text.slice(i, end));
    i = end;
  }
  return chunks;
}

const makeRows = (what: string, key: string, chunks: readonly string[], at: string): SeenRow[] =>
  chunks.map((value, idx) => ({ what, key, revision: `${idx + 1}/${chunks.length}`, value, read_at: at }));

const rowsValueBytes = (rows: readonly SeenRow[]): number =>
  rows.reduce((sum, r) => sum + bytesIn(r.value), 0);

/**
 * The basis of the homework rule names up to 60 sections, and a real book needs about 100 bytes for each as plain JSON: 6,000 of 3,600.
 * So the book is kept as runs, `[chapter, [[small, [[unit, items, state, test]]]]]`, the empty tail of a section left out. Nothing is lost by it.
 */
type KeptSection = [unit: string, items: number | null, state?: string, test?: 1];
type KeptBook = [chapter: string, smalls: [small: string, sections: KeptSection[]][]][];
const packBook = (book: readonly HomeworkBookSection[]): KeptBook => {
  const out: KeptBook = [];
  for (const s of book) {
    let ch = out.at(-1);
    if (!ch || ch[0] !== s.chapter) out.push(ch = [s.chapter, []]);
    let sm = ch[1].at(-1);
    if (!sm || sm[0] !== s.small) ch[1].push(sm = [s.small, []]);
    sm[1].push(s.test ? [s.unit, s.items, s.state, 1] : s.state === "" ? [s.unit, s.items] : [s.unit, s.items, s.state]);
  }
  return out;
};
const unpackBook = (book: KeptBook): HomeworkBookSection[] => book.flatMap(([chapter, smalls]) => smalls.flatMap(([small, sections]) =>
  sections.map(([unit, items, state, test]) => ({ unit, small, chapter, test: test === 1, items, state: (state ?? "") as HomeworkBookSection["state"] }))));
const isHomework = (rule: string): boolean => rule.split("@", 1)[0] === "homework_amount";
/**
 * For `homework_amount`, `item_count_known` is added when the total item count is unknown (e.g. a section with no known count).
 * Drop it when matching the service's stored offered value if `item_count` is absent, so a value taken unchanged is found again.
 */
export function withoutUnknownCount(rule: string, value: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (!isHomework(rule) || !("item_count_known" in value) || "item_count" in value) return { ...value };
  const { item_count_known: _, ...rest } = value;
  return rest;
}
/** The basis as it is kept, from the canonical JSON of what the rule was given. */
function packed(rule: string, basis: string): string {
  if (!isHomework(rule)) return basis;
  const { book, ...rest } = JSON.parse(basis) as { book?: HomeworkBookSection[] };
  return Array.isArray(book) ? canonical({ ...rest, runs: packBook(book) }) : basis;
}
function unpacked(rule: string, basis: unknown): unknown {
  if (!isHomework(rule) || typeof basis !== "object" || basis === null || !("runs" in basis)) return basis;
  const { runs, ...rest } = basis as { runs: KeptBook };
  return { ...rest, book: unpackBook(runs) };
}

/**
 * Build the `rule.proposed` and `rule.basis` rows (or `rule.cut` when too long) for a decision that names a rule.
 * `basis`: the canonical JSON of what the rule was given, or null when the service did not propose this today (kept as `unknown`, no case).
 */
export function ruleRows(
  rule: string,
  value: unknown,
  basis: string | null,
  at: string,
): SeenRow[] {
  const proposedJson = canonical(value);
  const proposedChunks = chunkText(proposedJson);
  const proposedRows = makeRows("rule.proposed", rule, proposedChunks, at);
  const proposedBytes = rowsValueBytes(proposedRows);
  if (proposedBytes > RULE_MAX_BYTES) {
    return [{ what: "rule.cut", key: rule, revision: "1/1", value: String(bytesIn(proposedJson)), read_at: at }];
  }
  if (basis === null) {
    return [...proposedRows, { what: "rule.basis", key: rule, revision: "1/1", value: "unknown", read_at: at }];
  }
  const kept = packed(rule, basis);
  const basisChunks = chunkText(kept);
  const basisRows = makeRows("rule.basis", rule, basisChunks, at);
  if (proposedBytes + rowsValueBytes(basisRows) <= RULE_MAX_BYTES) {
    return [...proposedRows, ...basisRows];
  }
  return [...proposedRows, { what: "rule.cut", key: rule, revision: "1/1", value: String(bytesIn(kept)), read_at: at }];
}

function joinChunks(rows: readonly SeenRow[]): { key: string; text: string } | null {
  if (rows.length === 0) return null;
  const key = rows[0]!.key;
  const parts = new Map<number, string>();
  let total = -1;
  for (const r of rows) {
    if (r.key !== key) return null;
    const m = /^(\d+)\/(\d+)$/.exec(r.revision);
    if (!m) return null;
    const n = Number(m[1]);
    const of = Number(m[2]);
    if (of < 1 || n < 1 || n > of) return null;
    if (total === -1) total = of;
    else if (total !== of) return null;
    if (parts.has(n)) return null;
    parts.set(n, r.value);
  }
  if (total < 1 || parts.size !== total) return null;
  let text = "";
  for (let i = 1; i <= total; i++) text += parts.get(i)!;
  return { key, text };
}

/** Inverse of `ruleRows`: returns `{ rule, proposed, basis }`, or null when cut, unknown, missing, or malformed. */
export function ruleOfRows(rows: readonly SeenRow[]): { rule: string; proposed: unknown; basis: unknown } | null {
  const mine = rows.filter((r) => r.what === "rule.proposed" || r.what === "rule.basis" || r.what === "rule.cut");
  if (mine.length === 0) return null;
  if (mine.some((r) => r.what === "rule.cut")) return null;
  const proposed = joinChunks(mine.filter((r) => r.what === "rule.proposed"));
  const basis = joinChunks(mine.filter((r) => r.what === "rule.basis"));
  if (!proposed || !basis || proposed.key !== basis.key) return null;
  if (basis.text === "unknown") return null;
  try {
    return {
      rule: proposed.key,
      proposed: JSON.parse(proposed.text) as unknown,
      basis: unpacked(proposed.key, JSON.parse(basis.text) as unknown),
    };
  } catch {
    return null;
  }
}

/** Read `rule.proposed` from `seen` rows for a rule name prefix (even when `rule.basis` was cut or unknown). */
export function proposedOfRows(rows: readonly SeenRow[], rulePrefix: string): { rule: string; value: Record<string, unknown> } | null {
  const proposed = joinChunks(rows.filter((r) => r.what === "rule.proposed" && (r.key === rulePrefix || r.key.startsWith(`${rulePrefix}@`))));
  if (!proposed) return null;
  try {
    const parsed = JSON.parse(proposed.text) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return { rule: proposed.key, value: parsed as Record<string, unknown> };
  } catch {
    return null;
  }
}

export type SnapshotHow = "proposed" | "silent" | "unasked" | "nothing";
export interface RuleSnapshotRead {
  rule: string;
  how: SnapshotHow;
  value: unknown;
  basis: unknown;
  read_at: string | null;
  stale: boolean | null;
  cut: boolean;
}

const SNAPSHOT_HOW: readonly (readonly [SnapshotHow, string])[] = [
  ["proposed", "rule.proposed"],
  ["silent", "rule.silent"],
  ["unasked", "rule.unasked"],
  ["nothing", "rule.nothing"],
];

/**
 * Build snapshot rows for a press that did not name the rule (`rule.read` + `rule.silent`/`rule.unasked`/`rule.nothing` + `rule.basis` or `rule.cut`).
 * Uses the same packing and `RULE_MAX_BYTES` budget as `ruleRows`; `readRow` stands outside that budget (at most one extra row).
 */
export function snapshotRows(
  how: Exclude<SnapshotHow, "proposed">,
  rule: string,
  value: unknown,
  basis: string | null,
  readRow: SeenRow,
  at: string,
): SeenRow[] {
  const what = how === "silent" ? "rule.silent" : how === "unasked" ? "rule.unasked" : "rule.nothing";
  const mainText = how === "nothing" ? String(value) : canonical(value);
  const mainRows = makeRows(what, rule, chunkText(mainText), at);
  const mainBytes = rowsValueBytes(mainRows);
  if (mainBytes > RULE_MAX_BYTES) {
    return [readRow, { what: "rule.cut", key: rule, revision: "1/1", value: String(bytesIn(mainText)), read_at: at }];
  }
  if (basis === null) {
    if (how === "nothing") return [readRow, ...mainRows];
    const unk: SeenRow = { what: "rule.basis", key: rule, revision: "1/1", value: "unknown", read_at: at };
    return mainBytes + bytesIn(unk.value) <= RULE_MAX_BYTES ? [readRow, ...mainRows, unk] : [readRow, ...mainRows];
  }
  const kept = packed(rule, basis);
  const basisRows = makeRows("rule.basis", rule, chunkText(kept), at);
  if (mainBytes + rowsValueBytes(basisRows) <= RULE_MAX_BYTES) {
    return [readRow, ...mainRows, ...basisRows];
  }
  const cutRow: SeenRow = { what: "rule.cut", key: rule, revision: "1/1", value: String(bytesIn(kept)), read_at: at };
  return mainBytes + bytesIn(cutRow.value) <= RULE_MAX_BYTES ? [readRow, ...mainRows, cutRow] : [readRow, cutRow];
}

/**
 * Read a rule snapshot from `seen` rows for any of `proposed`, `silent`, `unasked`, or `nothing`,
 * together with `rule.read` time/staleness and whether `rule.cut` was recorded.
 */
export function snapshotOfRows(rows: readonly SeenRow[]): RuleSnapshotRead | null {
  const found = SNAPSHOT_HOW.find(([, what]) => rows.some((r) => r.what === what));
  if (!found) return null;
  const [how, what] = found;
  const main = joinChunks(rows.filter((r) => r.what === what));
  if (!main) return null;
  let value: unknown;
  if (how === "nothing") {
    value = main.text;
  } else {
    try {
      value = JSON.parse(main.text) as unknown;
    } catch {
      return null;
    }
  }
  const cut = rows.some((r) => r.what === "rule.cut" && r.key === main.key);
  const basisJoined = joinChunks(rows.filter((r) => r.what === "rule.basis" && r.key === main.key));
  let basis: unknown = null;
  if (basisJoined && basisJoined.text !== "unknown" && basisJoined.text !== "none") {
    try {
      basis = unpacked(main.key, JSON.parse(basisJoined.text) as unknown);
    } catch {
      basis = null;
    }
  }
  const readRow = rows.find((r) => r.what === "rule.read" && r.key === main.key) ?? rows.find((r) => r.what === "rule.read");
  let read_at: string | null = null;
  let stale: boolean | null = null;
  if (readRow && readRow.value !== "none" && readRow.value !== "") {
    if (readRow.value.endsWith("|fresh")) {
      read_at = readRow.value.slice(0, -6) || null;
      stale = false;
    } else if (readRow.value.endsWith("|stale")) {
      read_at = readRow.value.slice(0, -6) || null;
      stale = true;
    } else {
      read_at = readRow.value;
      stale = null;
    }
  }
  return { rule: main.key, how, value, basis, read_at, stale, cut };
}

const unitKeysIn = (json: string | undefined): string[] => {
  try {
    const raw = JSON.parse(json || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.map((u) => (typeof u === "string" ? u : typeof u === "object" && u !== null && "native_key" in u ? String((u as { native_key: unknown }).native_key) : "")).filter((k) => k !== "");
  } catch {
    return [];
  }
};

/**
 * Units that were in `rule.proposed` of the pupil's newest kept homework decision naming `homework_amount`,
 * NOT in what he gave then, and not given by him since (Q4 of loop.md). Normalizes whole small units against their sections.
 */
export function leftOutFromPast(
  past: readonly { units?: string; seen?: string; blind?: number | boolean }[],
  book: readonly Pick<HomeworkBookSection, "unit" | "small" | "test">[],
): string[] {
  const bySmall = new Map<string, string[]>();
  for (const s of book) {
    if (s.test || !s.small) continue;
    const list = bySmall.get(s.small) ?? [];
    list.push(s.unit);
    bySmall.set(s.small, list);
  }
  /** Given in a newer homework that named no rule (or was hidden): that is his word again, so it is left out no longer. */
  const since = new Set<string>();
  for (const h of past) {
    const given = normalizeHomeworkUnits(unitKeysIn(h.units), book);
    // A hidden proposal was never shown to him, so ungiven units in it were not left out by him.
    if (h.blind === 1 || h.blind === true) { given.forEach((s) => since.add(s)); continue; }
    let seenRows: SeenRow[];
    try {
      const raw = JSON.parse(h.seen || "[]") as unknown;
      if (!Array.isArray(raw)) { given.forEach((s) => since.add(s)); continue; }
      seenRows = raw as SeenRow[];
    } catch {
      given.forEach((s) => since.add(s));
      continue;
    }
    const found = proposedOfRows(seenRows, "homework_amount");
    if (!found || !Array.isArray(found.value["units"])) { given.forEach((s) => since.add(s)); continue; }
    const propUnits = (found.value["units"] as unknown[]).filter((u): u is string => typeof u === "string");
    const givenUnits = unitKeysIn(h.units);
    const givenRaw = new Set(givenUnits);
    const givenSections = new Set([...given, ...since]);
    const left: string[] = [];
    for (const u of propUnits) {
      if (givenRaw.has(u)) continue;
      const secs = bySmall.get(u);
      if (secs && secs.length > 0) {
        const missing = secs.filter((s) => !givenSections.has(s));
        if (missing.length === secs.length) left.push(u);
        else left.push(...missing);
      } else if (!givenSections.has(u)) {
        left.push(u);
      }
    }
    return [...new Set(left)];
  }
  return [];
}

/** Bound rows to at most `RULE_MAX_BYTES` of UTF-8 across values; when truncated, end with `cutWhat`. */
function boundRows(
  items: readonly { what: string; value: string }[],
  key: string,
  at: string,
  cutWhat: string,
): SeenRow[] {
  const cutMarker = { what: cutWhat, value: "cut" };
  const cutBytes = bytesIn(cutMarker.value);
  const fullBytes = items.reduce((n, x) => n + bytesIn(x.value), 0);
  if (fullBytes <= RULE_MAX_BYTES) {
    const total = items.length;
    return items.map((x, i) => ({
      what: x.what,
      value: x.value,
      key,
      revision: `${i + 1}/${total}`,
      read_at: at,
    }));
  }
  const kept: { what: string; value: string }[] = [];
  let used = 0;
  for (const x of items) {
    const b = bytesIn(x.value);
    if (used + b + cutBytes > RULE_MAX_BYTES) break;
    kept.push(x);
    used += b;
  }
  kept.push(cutMarker);
  const total = kept.length;
  return kept.map((x, i) => ({
    what: x.what,
    value: x.value,
    key,
    revision: `${i + 1}/${total}`,
    read_at: at,
  }));
}

/** Q9: rows of `seen` for a stopped rule that still ran in silence (`rule.silent`, same bounds, ended with `rule.cut` if cut). */
export function silentRows(rule: string, value: unknown, at: string): SeenRow[] {
  const text = canonical(value);
  const items = chunkText(text).map((v) => ({ what: "rule.silent", value: v }));
  return boundRows(items, rule, at, "rule.cut");
}

/** Rows of `seen` recording what an uncounted rule showed before him (`shown.uncounted`, not `rule.silent`, ended with `shown.cut` if cut). */
export function uncountedRows(rule: string, shown: unknown, at: string): SeenRow[] {
  const text = canonical(shown);
  const items = chunkText(text).map((v) => ({ what: "shown.uncounted", value: v }));
  return boundRows(items, rule, at, "shown.cut");
}

/** Q13: rows of `seen` recording the offer numbers behind an `adopt_standard` with `settles` (`rule.offer`). */
export function offerRows(rule: string, offer: unknown, at: string): SeenRow[] {
  const text = canonical(offer);
  const items = chunkText(text).map((v) => ({ what: "rule.offer", value: v }));
  return boundRows(items, rule, at, "rule.cut");
}

/**
 * Q8: compare draft vs approved text line by line, ignoring order and empty lines.
 * - Identical multiset of trimmed non-empty lines (including reordered lines) -> single `text.as_drafted` row.
 * - Struck lines -> `text.struck`; added lines -> `text.added`; a changed line appears as both struck and added.
 * - Total value bytes at most 3,600, then ended with `text.cut`.
 */
export function textDiffRows(draft: string, approved: string, key: string, at: string): SeenRow[] {
  const splitLines = (text: string): string[] =>
    text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  const draftLines = splitLines(draft);
  const approvedLines = splitLines(approved);
  const counts = new Map<string, number>();
  for (const line of draftLines) counts.set(line, (counts.get(line) ?? 0) + 1);
  const added: string[] = [];
  for (const line of approvedLines) {
    const c = counts.get(line) ?? 0;
    if (c > 0) counts.set(line, c - 1);
    else added.push(line);
  }
  const struck: string[] = [];
  const remaining = new Map(counts);
  for (const line of draftLines) {
    const c = remaining.get(line) ?? 0;
    if (c > 0) {
      struck.push(line);
      remaining.set(line, c - 1);
    }
  }
  if (struck.length === 0 && added.length === 0) {
    return [{ what: "text.as_drafted", value: "", key, revision: "1/1", read_at: at }];
  }
  const items: { what: string; value: string }[] = [
    ...struck.flatMap((line) => chunkText(line).map((v) => ({ what: "text.struck", value: v }))),
    ...added.flatMap((line) => chunkText(line).map((v) => ({ what: "text.added", value: v }))),
  ];
  return boundRows(items, key, at, "text.cut");
}

/** Extract comparable lines from an `approve_text` content payload for record, report, or message. */
export function textLinesOf(kind: string, content: unknown): string {
  if (content === null || typeof content !== "object") return "";
  const obj = content as Record<string, unknown>;
  if (kind === "daily_record") {
    return ["progress", "homework", "lessonMemo"]
      .map((f) => (typeof obj[f] === "string" ? obj[f] : ""))
      .filter((s) => s !== "")
      .join("\n");
  }
  if (kind === "study_report") {
    const lines: string[] = [];
    if (typeof obj["total"] === "string" && obj["total"] !== "") lines.push(`total: ${obj["total"]}`);
    const words = obj["words"];
    if (words !== null && typeof words === "object") {
      for (const [k, v] of Object.entries(words as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        if (typeof v === "string" && v !== "") lines.push(`${k}: ${v}`);
      }
    }
    return lines.join("\n");
  }
  if (kind === "alimtalk") {
    const shows = obj["shows"];
    if (shows !== null && typeof shows === "object") {
      return Object.entries(shows as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => (typeof v === "string" && v !== "" ? `${k}: ${v}` : ""))
        .filter((s) => s !== "")
        .join("\n");
    }
    return "";
  }
  return "";
}