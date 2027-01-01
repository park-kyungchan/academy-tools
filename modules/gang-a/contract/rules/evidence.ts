/** R95: evidence beside a homework check — what the pupil worked since the homework was given. Pure; never ticks or grades. */
import { z } from "zod";
import { BYTES, bytesIn, cutBytes, within } from "../bounds.ts";
import { canonical } from "../canonical.ts";
import { BOUNDS } from "../messages/api.ts";
import type { PrestudyFilm } from "../ops/table.ts";
import { addDays } from "../rules.ts";
import { dayIn, isWrong } from "../store/making.ts";
import type { StoredObject } from "../store/memory.ts";

/** R97: keep only pre-study films of the last 60 days, at most 40 per pupil. */
export const PRESTUDY_DAYS = 60;
export const PRESTUDY_MOST = 40;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Room for the `{ evidence: ... }` wrapper inside `BOUNDS.beside`, matching `besideOf`. */
const EVIDENCE_BYTES = BOUNDS.beside - 64;
const isDay = (v: unknown): v is string => typeof v === "string" && DAY_RE.test(v);
const refKey = (v: unknown): string => (typeof v === "string" ? v : v !== null && typeof v === "object" && "native_key" in v && typeof (v as { native_key: unknown }).native_key === "string" ? (v as { native_key: string }).native_key : "");
const asInt = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0);

export const evidenceUnitSchema = z.object({
  key: within(BYTES.thing, 1),
  title: within(BYTES.title, 0),
  sittings: z.array(within(BYTES.thing, 1)),
  before: z.string().regex(DAY_RE).optional(),
  on_the_day: z.array(within(BYTES.thing, 1)),
});
export const evidenceSittingSchema = z.object({
  key: within(BYTES.thing, 1),
  label: within(BYTES.title, 0),
  kind: within(BYTES.code, 0),
  source: within(BYTES.code, 0),
  section: z.object({ key: within(BYTES.thing, 1), title: within(BYTES.title, 0) }).optional(),
  day: z.string().regex(DAY_RE).optional(),
  read_on: z.string().regex(DAY_RE).optional(),
  total: z.number().int().min(0),
  right: z.number().int().min(0),
  wrong: z.array(z.number().int()),
  wrong_unlisted: z.number().int().min(1).optional(),
  unmarked: z.array(z.number().int()),
  first: z.boolean().nullable(),
});
export const evidenceFilmSchema = z.object({
  key: within(BYTES.thing, 1),
  on: z.string().regex(DAY_RE),
  name: within(BYTES.title, 0),
  looked_at: z.boolean(),
  on_the_day: z.literal(true).optional(),
});
export const evidenceFilmsSchema = z.object({
  as_of: z.string().nullable(),
  copy: z.literal(true).optional(),
  failed: within(BYTES.code, 1).optional(),
  list: z.array(evidenceFilmSchema),
  more: z.literal(true).optional(),
  /** So many entries of the LMS had no day or key that can be read: whether one is since the homework is not known. */
  unreadable: z.number().int().min(1).optional(),
});
export const evidenceSchema = z.object({
  as_of: z.string().nullable(),
  failed: within(BYTES.code, 1).optional(),
  copy: z.literal(true).optional(),
  whole: z.boolean(),
  given_on: z.string(),
  units: z.array(evidenceUnitSchema),
  sittings: z.array(evidenceSittingSchema),
  named: z.array(within(BYTES.thing, 1)).optional(),
  films: evidenceFilmsSchema.optional(),
});
export type Evidence = z.infer<typeof evidenceSchema>;
export type EvidenceUnit = z.infer<typeof evidenceUnitSchema>;
export type EvidenceSitting = z.infer<typeof evidenceSittingSchema>;
export type EvidenceFilm = z.infer<typeof evidenceFilmSchema>;
export type EvidenceFilms = z.infer<typeof evidenceFilmsSchema>;

export interface BookRow {
  key: string;
  parent?: unknown;
  title?: string | null;
  printed_no?: string | null;
  props?: Readonly<Record<string, unknown>>;
}
export interface EvidenceReading {
  student?: string;
  at: string;
  code?: string | undefined;
  copy?: boolean | undefined;
  part?: boolean | undefined;
}
export interface PrestudyReading {
  at: string;
  copy?: boolean | undefined;
  failed?: string | undefined;
  unreadable?: number | undefined;
  cut_on?: string | undefined;
  films: readonly PrestudyFilm[];
}
export interface EvidenceInput {
  homework: { key: string; revision?: string; props: Readonly<Record<string, unknown>> };
  sittings: readonly StoredObject[];
  answers: readonly StoredObject[];
  book: readonly BookRow[];
  reading: EvidenceReading | null;
  prestudy?: PrestudyReading | null;
  today: string;
  whole: boolean;
}

/** True when `sectionKey` is `unitKey` or its parent chain reaches `unitKey`; stops at a cycle. */
export function below(sectionKey: string, unitKey: string, book: ReadonlyMap<string, { parent: string }>): boolean {
  if (!sectionKey || !unitKey) return false;
  // `sql_book` gives one book, he may have two: the key of a section is that of its unit and "|<number>", as in the store.
  if (sectionKey.startsWith(`${unitKey}|`)) return true;
  const seen = new Set<string>();
  let cur = sectionKey;
  while (cur && !seen.has(cur)) {
    if (cur === unitKey) return true;
    seen.add(cur);
    cur = book.get(cur)?.parent ?? "";
  }
  return false;
}

function readingMeta(reading: EvidenceReading | null): Pick<Evidence, "as_of" | "failed" | "copy"> {
  const as_of = reading !== null && reading.at !== "" ? reading.at : null;
  const failed = reading?.code !== undefined && reading.code !== "" ? cutBytes(reading.code, BYTES.code) : undefined;
  const copy = reading?.copy === true ? (true as const) : undefined;
  return { as_of, ...(failed !== undefined ? { failed } : {}), ...(copy !== undefined ? { copy } : {}) };
}

function seoulReadOn(utc: unknown): string {
  if (typeof utc !== "string" || Number.isNaN(Date.parse(utc))) return "";
  return dayIn(utc);
}

/** Keep only films from the last 60 days (`on >= today - 60 days`), newest first, at most 40. `cut_on`: newest day of a dropped film. */
export function trimPrestudy(films: readonly PrestudyFilm[], today: string): { films: PrestudyFilm[]; cut_on?: string } {
  if (!isDay(today)) return { films: [] };
  const cutoff = addDays(today, -PRESTUDY_DAYS);
  const kept: PrestudyFilm[] = [];
  let cut_on: string | undefined;
  const drop = (f: PrestudyFilm): void => { if (isDay(f.on) && (cut_on === undefined || f.on > cut_on)) cut_on = f.on; };
  const sorted = [...films]
    .filter((f) => {
      if (isDay(f.on) && f.on >= cutoff) return true;
      drop(f);
      return false;
    })
    .sort((a, b) => (b.on < a.on ? -1 : b.on > a.on ? 1 : b.key < a.key ? -1 : b.key > a.key ? 1 : 0));
  for (let i = 0; i < sorted.length; i++) {
    if (i < PRESTUDY_MOST) kept.push(sorted[i]!);
    else drop(sorted[i]!);
  }
  return { films: kept, ...(cut_on !== undefined ? { cut_on } : {}) };
}

/** True when a homework's `parts` asks for a pre-study film (`how: "preview_video"`). */
export function hasPreviewVideo(parts: unknown): boolean {
  let list: unknown = parts;
  if (typeof list === "string") {
    try { list = JSON.parse(list); } catch { return false; }
  }
  return Array.isArray(list) && list.some((p) => p !== null && typeof p === "object" && (p as Record<string, unknown>)["how"] === "preview_video");
}

function filmsMeta(prestudy: PrestudyReading | null | undefined): Pick<EvidenceFilms, "as_of" | "copy" | "failed" | "unreadable"> {
  const as_of = prestudy !== null && prestudy !== undefined && prestudy.at !== "" ? prestudy.at : null;
  const failed = prestudy?.failed !== undefined && prestudy.failed !== "" ? cutBytes(prestudy.failed, BYTES.code) : undefined;
  const copy = prestudy?.copy === true ? (true as const) : undefined;
  const unreadable = prestudy?.unreadable ?? 0;
  return { as_of, ...(copy !== undefined ? { copy } : {}), ...(failed !== undefined ? { failed } : {}), ...(unreadable > 0 ? { unreadable } : {}) };
}

function filmsList(prestudy: PrestudyReading | null | undefined, given_on: string): EvidenceFilm[] {
  if (!given_on || !prestudy) return [];
  return prestudy.films
    .filter((f) => isDay(f.on) && f.on >= given_on)
    .sort((a, b) => (b.on < a.on ? -1 : b.on > a.on ? 1 : b.key < a.key ? -1 : b.key > a.key ? 1 : 0))
    .map((f) => ({
      key: f.key,
      on: f.on,
      name: cutBytes(f.name, BYTES.title),
      looked_at: f.looked_at,
      ...(f.on === given_on ? { on_the_day: true as const } : {}),
    }));
}

const buildFilms = (meta: Pick<EvidenceFilms, "as_of" | "copy" | "failed" | "unreadable">, list: readonly EvidenceFilm[], more: boolean): EvidenceFilms => ({
  ...meta,
  list: [...list],
  ...(more ? { more: true as const } : {}),
});

const fits = (ev: Evidence): boolean => bytesIn(canonical({ evidence: ev })) <= EVIDENCE_BYTES;
const wasCut = (prestudy: PrestudyReading | null | undefined, given_on: string): boolean =>
  given_on !== "" && isDay(prestudy?.cut_on) && prestudy!.cut_on >= given_on;

function fitFilms(base: Omit<Evidence, "films">, fMeta: Pick<EvidenceFilms, "as_of" | "copy" | "failed" | "unreadable">, allFilms: readonly EvidenceFilm[], cut = false): Evidence {
  const full: Evidence = { ...base, films: buildFilms(fMeta, allFilms, cut) };
  if (fits(full) || allFilms.length === 0) return full;
  const candidate = (count: number): Evidence => ({ ...base, films: buildFilms(fMeta, allFilms.slice(0, count), true) });
  let lo = 0, hi = allFilms.length - 1, best = candidate(0);
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const next = candidate(mid);
    if (fits(next)) { best = next; lo = mid + 1; }
    else hi = mid - 1;
  }
  return best;
}

export function evidenceFailed(o: { homework: EvidenceInput["homework"]; reading: EvidenceReading | null; prestudy?: PrestudyReading | null; code: string }): Evidence {
  const given_on = isDay(o.homework.props["given_on"]) ? o.homework.props["given_on"] : "";
  const failed = cutBytes(o.code.trim(), BYTES.code) || "read_failed";
  const base = { ...readingMeta(o.reading), failed, whole: false, given_on, units: [], sittings: [] };
  if (!hasPreviewVideo(o.homework.props["parts"])) return base;
  return fitFilms(base, filmsMeta(o.prestudy), filmsList(o.prestudy, given_on), wasCut(o.prestudy, given_on));
}

export function evidenceOf(o: EvidenceInput): Evidence {
  const hwProps = o.homework.props;
  const given_on = isDay(hwProps["given_on"]) ? hwProps["given_on"] : "";
  const meta = readingMeta(o.reading);
  const isWhole = o.whole && o.reading?.part !== true;
  const wantsFilms = hasPreviewVideo(hwProps["parts"]);
  const fMeta = filmsMeta(o.prestudy);
  const cut = wantsFilms && wasCut(o.prestudy, given_on);
  if (!given_on) return { ...meta, whole: isWhole, given_on: "", units: [], sittings: [], ...(wantsFilms ? { films: buildFilms(fMeta, [], false) } : {}) };
  const allFilms = wantsFilms ? filmsList(o.prestudy, given_on) : [];

  const bookMap = new Map<string, { title: string; number: string; parent: string }>();
  for (const row of o.book) {
    if (!row.key) continue;
    const src = (row.props ?? row) as Readonly<Record<string, unknown>>;
    const title = cutBytes(typeof src["title"] === "string" ? src["title"] : typeof row.title === "string" ? row.title : "", BYTES.title);
    const number = typeof src["printed_no"] === "string" ? src["printed_no"] : typeof row.printed_no === "string" ? row.printed_no : "";
    const parent = refKey(src["parent"] ?? row.parent);
    bookMap.set(row.key, { title, number, parent });
  }

  const unitKeys = [...new Set((Array.isArray(hwProps["units"]) ? hwProps["units"] : []).map(refKey).filter(Boolean))];
  const partSittings = new Set<string>(), partPapers = new Set<string>();
  for (const raw of Array.isArray(hwProps["parts"]) ? hwProps["parts"] : []) {
    if (raw === null || typeof raw !== "object") continue;
    const p = raw as Readonly<Record<string, unknown>>;
    if (typeof p["key"] !== "string" || !p["key"]) continue;
    // A line that he took from the book keeps the key of its unit (`set_homework`): the tie is his, and no guess.
    if (p["on"] === "book_unit") { if (!unitKeys.includes(p["key"])) unitKeys.push(p["key"]); }
    else if (p["on"] === "sitting") partSittings.add(p["key"]);
    else if (p["on"] === "paper") partPapers.add(p["key"]);
  }

  const wrongBySit = new Map<string, Set<number>>();
  const unmarkedBySit = new Map<string, Set<number>>(), unreadBySit = new Map<string, Set<number>>();
  for (const a of o.answers) {
    const sitKey = refKey(a.props["sitting"]);
    const num = asInt(a.props["number"]);
    if (!sitKey || num <= 0) continue;
    const result = typeof a.props["result"] === "string" ? a.props["result"] : "";
    const grading = typeof a.props["grading"] === "string" ? a.props["grading"] : "";
    if (isWrong(result)) {
      let set = wrongBySit.get(sitKey);
      if (!set) { set = new Set(); wrongBySit.set(sitKey, set); }
      set.add(num);
    }
    // An answer that nobody read is never counted as right; one he looked at on paper is no open work of his any more.
    if (result === "unread" || grading === "ungraded") {
      let not = unreadBySit.get(sitKey);
      if (!not) { not = new Set(); unreadBySit.set(sitKey, not); }
      not.add(num);
    }
    if (grading === "ungraded") {
      let set = unmarkedBySit.get(sitKey);
      if (!set) { set = new Set(); unmarkedBySit.set(sitKey, set); }
      set.add(num);
    }
  }

  const unitMap = new Map<string, { key: string; title: string; sittings: string[]; before?: string; on_the_day: string[] }>();
  for (const key of unitKeys) unitMap.set(key, { key, title: bookMap.get(key)?.title ?? "", sittings: [], on_the_day: [] });

  const entries: { sitting: EvidenceSitting; matched: string[]; onDay: boolean; byPart: boolean }[] = [];
  for (const s of o.sittings) {
    const sp = s.props;
    const sectionKey = refKey(sp["section"]);
    const paperKey = refKey(sp["paper"]);
    const byPart = partSittings.has(s.key) || (paperKey !== "" && partPapers.has(paperKey));
    const matched = unitKeys.filter((uKey) => below(sectionKey, uKey, bookMap));
    const day = sp["date_state"] === "known" && isDay(sp["taken_on"]) ? sp["taken_on"] : undefined;
    if (day !== undefined) {
      if (day < given_on) {
        for (const uKey of matched) { const u = unitMap.get(uKey)!; if (u.before === undefined || day > u.before) u.before = day; }
        continue;
      }
      if (day > o.today) continue;
    }
    const read_on = day === undefined ? seoulReadOn(sp["read_at"]) : "";
    if (day === undefined && (!read_on || read_on < given_on)) continue;

    const wrongSet = wrongBySit.get(s.key) ?? new Set<number>();
    const unmarkedSet = unmarkedBySit.get(s.key) ?? new Set<number>();
    const wrong = [...wrongSet].sort((a, b) => a - b);
    const unmarked = [...unmarkedSet].sort((a, b) => a - b);
    const total = Math.max(0, asInt(sp["items_total"]));
    const itemsWrong = Math.max(0, asInt(sp["items_wrong"]));
    const unlisted = Math.max(Math.max(0, asInt(sp["wrong_unlisted"])), Math.max(0, itemsWrong - wrong.length));
    let unmarkedOnly = 0;
    for (const n of unreadBySit.get(s.key) ?? []) if (!wrongSet.has(n)) unmarkedOnly++;
    const right = Math.max(0, total - wrong.length - unlisted - unmarkedOnly);

    const sitting: EvidenceSitting = {
      key: s.key,
      label: cutBytes(typeof sp["label"] === "string" ? sp["label"] : "", BYTES.title),
      kind: cutBytes(typeof sp["kind"] === "string" ? sp["kind"] : "", BYTES.code),
      source: cutBytes(typeof sp["source"] === "string" ? sp["source"] : "", BYTES.code),
      ...(sectionKey ? { section: { key: sectionKey, title: bookMap.get(sectionKey)?.title ?? "" } } : {}),
      ...(day !== undefined ? { day } : { read_on }),
      total,
      right,
      wrong,
      ...(unlisted > 0 ? { wrong_unlisted: unlisted } : {}),
      unmarked,
      first: sp["try_state"] === "first" ? true : sp["try_state"] === "later" ? false : null,
    };
    entries.push({ sitting, matched, onDay: day === given_on, byPart });
  }

  entries.sort((a, b) => {
    const ad = a.sitting.day, bd = b.sitting.day;
    if (ad !== undefined && bd !== undefined) return ad < bd ? -1 : ad > bd ? 1 : a.sitting.key < b.sitting.key ? -1 : a.sitting.key > b.sitting.key ? 1 : 0;
    if (ad !== undefined) return -1;
    if (bd !== undefined) return 1;
    return a.sitting.key < b.sitting.key ? -1 : a.sitting.key > b.sitting.key ? 1 : 0;
  });

  const build = (kept: readonly typeof entries[number][], whole: boolean, list: readonly EvidenceFilm[] = allFilms, more = cut): Evidence => {
    const units: EvidenceUnit[] = unitKeys.map((k) => {
      const before = unitMap.get(k)?.before;
      return { key: k, title: bookMap.get(k)?.title ?? "", sittings: [], ...(before !== undefined ? { before } : {}), on_the_day: [] };
    });
    const byKey = new Map(units.map((u) => [u.key, u]));
    const named: string[] = [];
    for (const e of kept) {
      if (e.byPart) named.push(e.sitting.key);
      for (const uKey of e.matched) {
        const u = byKey.get(uKey)!;
        if (e.onDay) u.on_the_day.push(e.sitting.key);
        else u.sittings.push(e.sitting.key);
      }
    }
    return {
      ...meta,
      whole,
      given_on,
      units,
      sittings: kept.map((e) => e.sitting),
      ...(named.length > 0 ? { named } : {}),
      ...(wantsFilms ? { films: buildFilms(fMeta, list, more) } : {}),
    };
  };

  const full = build(entries, isWhole);
  if (fits(full)) return full;

  // Keep newest dated sittings first; drop undated sittings before any dated one.
  const keepOrder = entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      const ad = a.e.sitting.day, bd = b.e.sitting.day;
      if (ad !== undefined && bd !== undefined) {
        return bd < ad ? -1 : bd > ad ? 1 : b.e.sitting.key < a.e.sitting.key ? -1 : b.e.sitting.key > a.e.sitting.key ? 1 : 0;
      }
      if (ad !== undefined) return -1;
      if (bd !== undefined) return 1;
      const ar = a.e.sitting.read_on ?? "", br = b.e.sitting.read_on ?? "";
      return br < ar ? -1 : br > ar ? 1 : b.e.sitting.key < a.e.sitting.key ? -1 : b.e.sitting.key > a.e.sitting.key ? 1 : 0;
    })
    .map((x) => x.i);

  const pick = (count: number): Evidence => {
    const keepSet = new Set(keepOrder.slice(0, count));
    return build(entries.filter((_, i) => keepSet.has(i)), false);
  };

  // Cut sittings first (whole: false only for sittings), then oldest films (films.more: true), then trailing units.
  let best: Evidence;
  if (entries.length > 0) {
    let lo = 0, hi = entries.length - 1;
    best = pick(0);
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const candidate = pick(mid);
      if (fits(candidate)) { best = candidate; lo = mid + 1; }
      else hi = mid - 1;
    }
  } else {
    best = full;
  }
  if (!fits(best) && allFilms.length > 0) {
    const { films: _drop, ...base } = best;
    best = fitFilms(base, fMeta, allFilms, cut);
  }
  while (best.units.length > 0 && !fits(best)) {
    best = { ...best, units: best.units.slice(0, -1) };
  }
  return best;
}
