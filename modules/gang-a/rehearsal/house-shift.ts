/**
 * Pure date, timestamp, and weekday shifting for the invented class and fake edu-ops.
 * One function (`shiftData`) moves the store seed, day steps, and fake edu-ops world/answers
 * by the same whole number of days so `TODAY` becomes the requested `day`.
 * No clock setting is added to service or runner.
 */
import { CLOSED_DAY, NEXT_LESSON, PUPIL_LIST, SEED, SEED_TIME, TODAY, OPENED } from "../contract/invented/class.ts";
import { DAY } from "../contract/invented/day.ts";

export const OLD_TODAY = TODAY;
const DAY_MS = 86_400_000;
const DAY_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TS_RE = /(?<!\d)(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)(?!\w)/g;
const ISO_DAY_RE = /(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)/g;
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const WEEKDAY_INDEX = new Map<string, number>(WEEKDAYS.map((w, i) => [w, i]));

/** Flags of `edu-ops` whose values are (or embed) ISO dates (`YYYY-MM-DD`). File paths are never shifted. */
const DATE_FLAGS = new Set(["--date", "--from", "--to", "--since", "--until", "--get"]);

function isValidIsoDay(s: string): boolean {
  if (!DAY_ONLY_RE.test(s)) return false;
  const [, m, d] = s.split("-").map(Number);
  if (m === undefined || d === undefined || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  if (!Number.isFinite(t)) return false;
  return new Date(t).toISOString().slice(0, 10) === s;
}

/** Exact whole number of UTC days from `baseDay` (default `TODAY`) to `targetDay`. */
export function dayDelta(targetDay: string, baseDay = OLD_TODAY): number {
  if (!isValidIsoDay(targetDay)) throw new Error(`invalid_day: ${targetDay}`);
  if (!isValidIsoDay(baseDay)) throw new Error(`invalid_day: ${baseDay}`);
  return Math.round((Date.parse(`${targetDay}T00:00:00Z`) - Date.parse(`${baseDay}T00:00:00Z`)) / DAY_MS);
}

/** Shifts a `YYYY-MM-DD` day by `deltaDays` whole calendar days. */
export function shiftDay(day: string, deltaDays: number): string {
  if (deltaDays === 0 || !isValidIsoDay(day)) return day;
  return new Date(Date.parse(`${day}T00:00:00Z`) + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/** Shifts an ISO UTC timestamp by `deltaDays`, keeping its fractional-second format. */
export function shiftTimestamp(ts: string, deltaDays: number): string {
  if (deltaDays === 0) return ts;
  return ts.replace(ISO_TS_RE, (whole, datePart: string, timePart: string) => {
    if (!isValidIsoDay(datePart)) return whole;
    return `${shiftDay(datePart, deltaDays)}T${timePart}`;
  });
}

/** Shifts a weekday short name (`mon`..`sun`) by `deltaDays` modulo 7. */
export function shiftWeekday(w: string, deltaDays: number): string {
  if (deltaDays === 0) return w;
  const idx = WEEKDAY_INDEX.get(w);
  if (idx === undefined) return w;
  return WEEKDAYS[(((idx + deltaDays) % 7) + 7) % 7]!;
}

/** Shifts every ISO timestamp and embedded ISO date inside `s` by `deltaDays`. */
export function shiftString(s: string, deltaDays: number): string {
  if (deltaDays === 0) return s;
  // Timestamps first so their date part is shifted once (avoid double shifting).
  const marked: string[] = [];
  const withMarks = s.replace(ISO_TS_RE, (whole, datePart: string, timePart: string) => {
    if (!isValidIsoDay(datePart)) return whole;
    const token = `\u0000TS${marked.length}\u0000`;
    marked.push(`${shiftDay(datePart, deltaDays)}T${timePart}`);
    return token;
  });
  const shiftedDays = withMarks.replace(ISO_DAY_RE, (whole) => (isValidIsoDay(whole) ? shiftDay(whole, deltaDays) : whole));
  return marked.length === 0 ? shiftedDays : shiftedDays.replace(/\u0000TS(\d+)\u0000/g, (_, i: string) => marked[Number(i)]!);
}

/**
 * Recursively shifts every ISO date, ISO timestamp, object key containing a date,
 * and `weekdays` array in any JSON-like structure by `deltaDays`.
 * Used for both store seed/press data and fake `edu-ops` world/output.
 */
export function shiftData<T>(value: T, deltaDays: number, keyName = ""): T {
  if (deltaDays === 0 || value === null || value === undefined) return value;
  if (typeof value === "string") return shiftString(value, deltaDays) as T;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    if (keyName === "weekdays" && value.every((x) => typeof x === "string" && WEEKDAY_INDEX.has(x))) {
      return value.map((w) => shiftWeekday(w as string, deltaDays)) as T;
    }
    return value.map((item) => shiftData(item, deltaDays)) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[shiftString(k, deltaDays)] = shiftData(v, deltaDays, k);
  }
  return out as T;
}

/** Shifts date flag values (`--date`, `--from`, `--to`, `--since`, `--until`) in an `edu-ops` argv list. */
export function shiftArgv(argv: readonly string[], deltaDays: number): string[] {
  if (deltaDays === 0) return [...argv];
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const eq = a.indexOf("=");
    if (eq > 0 && DATE_FLAGS.has(a.slice(0, eq))) {
      out.push(`${a.slice(0, eq + 1)}${shiftString(a.slice(eq + 1), deltaDays)}`);
      continue;
    }
    out.push(a);
    if (DATE_FLAGS.has(a) && i + 1 < argv.length) {
      out.push(shiftString(argv[++i]!, deltaDays));
    }
  }
  return out;
}

/** Collects every `YYYY-MM-DD` date string appearing in the unshifted invented term data. */
export function oldTermDates(): Set<string> {
  const found = new Set<string>();
  const scan = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(ISO_DAY_RE)) {
        if (isValidIsoDay(m[1]!)) found.add(m[1]!);
      }
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) scan(item);
      return;
    }
    if (v !== null && typeof v === "object") {
      for (const [k, val] of Object.entries(v)) {
        scan(k);
        scan(val);
      }
    }
  };
  scan([TODAY, NEXT_LESSON, CLOSED_DAY, SEED_TIME, PUPIL_LIST, SEED, OPENED, DAY]);
  return found;
}

/**
 * Returns any old-term `YYYY-MM-DD` dates still present in `value` (as string or object key).
 * When `deltaDays === 0`, nothing was shifted so returns `[]`.
 */
export function findLeftoverDates(value: unknown, oldDates: ReadonlySet<string>, deltaDays: number): string[] {
  if (deltaDays === 0) return [];
  // Compute target dates too in case a date shifted by deltaDays collides with another old-term date.
  const shiftedSet = new Set<string>();
  for (const d of oldDates) shiftedSet.add(shiftDay(d, deltaDays));
  const leftovers = new Set<string>();
  const scan = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(ISO_DAY_RE)) {
        const d = m[1]!;
        if (oldDates.has(d) && !shiftedSet.has(d)) leftovers.add(d);
      }
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) scan(item);
      return;
    }
    if (v !== null && typeof v === "object") {
      for (const [k, val] of Object.entries(v)) {
        scan(k);
        scan(val);
      }
    }
  };
  scan(value);
  return [...leftovers].sort();
}
