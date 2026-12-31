/**
 * Read back one named lesson day from saved records into a store of version 7, reusing `copy/derive.ts`,
 * `copy/books.ts`, `copy/places.ts`, and `copy/store.ts`.
 *
 * Without `--rest`, only `set_homework` runs for homeworks not yet explained by any decision of that pupil and day.
 * It is NOT a copied decision: `copied_day` stays empty and the key starts with `d-fr-`, never `d-copy-`.
 * With `--rest`, the day's `lesson_record` and `paper` rows are also brought over using the exact same keys
 * `copy/derive.ts` gives them, so running `copy` before or after writes nothing twice.
 */
import { readFileSync } from "node:fs";
import { decisionKey, homeworkKey, recordKey, storeRef as ref } from "../contract/keys.ts";
import { fromName, steadyKey, type Edition, type Unit } from "../contract/store/books.ts";
import type { StoredObject } from "../contract/store/memory.ts";
import { chapterIn, mentions, unitsIn } from "../copy/books.ts";
import { addDays, CLOCKED, countItems, derive, dueDay, keyIn, TEACHER, type Derived, type Step } from "../copy/derive.ts";
import { CopyRefusal, notLive } from "../copy/places.ts";
import { differing, write, type Drift, type Reader, type Target, type Written } from "../copy/store.ts";

type Props = Record<string, unknown>;
const refKey = (v: unknown): string => (typeof v === "object" && v !== null && "native_key" in v ? String((v as { native_key: unknown }).native_key) : "");
const clean = (p: Props): Props => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== ""));
const cut = (s: string, bytes: number): string => {
  let t = s;
  while (Buffer.byteLength(t) > bytes) t = t.slice(0, -8);
  return t === s ? s : `${t}…`;
};
const seoulDay = (at: string): string => {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? "" : new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** One saved record, normalized from either the store's `lesson_record` or a JSON file. */
export interface SavedRecord {
  student: string;
  lesson_on: string;
  homework: string;
  progress: string;
  lesson_memo: string;
  attendance: string;
  daily_test: string;
  previous_homework: string;
  read_at: string;
  /** Of a row of the store: `draft` and `approved` are only what he is writing, not yet a record of the LMS. */
  state?: string;
}
/** Whether the record stands on the LMS; one that was read there names no state. */
const onLms = (r: SavedRecord): boolean => r.state === undefined || r.state === "on_lms";

export type HomeworkWay = "read_back" | "terminal";
export type SkipReason = "there" | "explained" | "empty_homework" | "no_due_day" | "due_on_a_closed_day" | "unknown_student" | "not_on_lms";
export interface Skipped { student: string; day: string; reason: SkipReason; detail?: string }

export interface HomeworkResult {
  steps: Step[];
  skipped: Skipped[];
  drift: Drift[];
}

export interface RestResult {
  steps: Step[];
  drift: Drift[];
  skipped: { type: string; key: string; reason: string }[];
}

/** Deterministic tap id for a `from-record` homework decision: pupil, day and kind. Never begins with `copy-`. */
export const fromRecordTap = (pupil: string, day: string, kind = "set_homework"): string =>
  `fr-${steadyKey("x", `${kind}|${pupil}|${day}`).slice(2)}`;

/** Resolve a pupil key, slug, or LMS student_id against the store's `student` objects. */
export function resolvePupil(store: Reader, alias: string): string | null {
  for (const s of store.all("student")) {
    if (s.key === alias || s.props["slug"] === alias || s.props["student_id"] === alias) return s.key;
  }
  return null;
}

/** Map `{ [slug]: key }` from the store's `student` objects, for running `--rest` with `copy/derive.ts` when no `pupils.json` is passed. */
export function pupilsFromStore(store: Reader): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of store.all("student")) {
    const slug = typeof s.props["slug"] === "string" && s.props["slug"] !== "" ? s.props["slug"] : s.key;
    out[slug] = s.key;
  }
  return out;
}

/** Read saved records from a JSON file (an array or `{ records: [...] }`). Refuses live paths. */
export function readRecordsFile(path: string): SavedRecord[] {
  const file = notLive(path);
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { throw new CopyRefusal("records_unreadable", file); }
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === "object" && Array.isArray((raw as { records?: unknown }).records) ? (raw as { records: unknown[] }).records : null);
  if (!list) throw new CopyRefusal("records_unreadable", `${file}: expected array or { records: [...] }`);
  const str = (o: Props, ...keys: string[]): string => {
    for (const k of keys) if (typeof o[k] === "string") return o[k];
    return "";
  };
  return list.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new CopyRefusal("records_unreadable", `${file}: entry ${idx} is not an object`);
    const o = item as Props;
    const student = str(o, "student", "pupil");
    const lesson_on = str(o, "lesson_on", "day");
    if (!student || !DAY.test(lesson_on)) throw new CopyRefusal("records_unreadable", `${file}: entry ${idx} needs student and lesson_on (YYYY-MM-DD)`);
    const read_at = str(o, "read_at", "readAt", "written_at") || `${lesson_on}T00:00:00Z`;
    return {
      student,
      lesson_on,
      homework: str(o, "homework"),
      progress: str(o, "progress"),
      lesson_memo: str(o, "lesson_memo", "memo"),
      attendance: str(o, "attendance"),
      daily_test: str(o, "daily_test", "dailyTest"),
      previous_homework: str(o, "previous_homework", "previousHomework"),
      read_at,
    };
  });
}

/** Read saved `lesson_record` rows for one day (and optional pupil) directly from the store. */
export function recordsFromStore(store: Reader, day: string, student?: string): SavedRecord[] {
  const only = student ? resolvePupil(store, student) ?? student : undefined;
  return store.all("lesson_record")
    .filter((o) => o.props["lesson_on"] === day && (!only || refKey(o.props["student"]) === only))
    .map((o) => ({
      student: refKey(o.props["student"]),
      lesson_on: String(o.props["lesson_on"] ?? ""),
      homework: String(o.props["homework"] ?? ""),
      progress: String(o.props["progress"] ?? ""),
      lesson_memo: String(o.props["lesson_memo"] ?? ""),
      attendance: String(o.props["attendance"] ?? ""),
      daily_test: String(o.props["daily_test"] ?? ""),
      previous_homework: String(o.props["previous_homework"] ?? ""),
      read_at: String(o.props["written_at"] ?? `${day}T00:00:00Z`),
      state: String(o.props["state"] ?? ""),
    }));
}

/** Reconstruct `Edition` objects from the store's `book`, `book_edition`, and `book_unit` tables. */
export function editionsFromStore(store: Reader): Map<string, Edition> {
  const books = new Map(store.all("book").map((b) => [b.key, b.props]));
  const unitsByEdition = Map.groupBy(store.all("book_unit"), (u) => refKey(u.props["edition"]));
  const out = new Map<string, Edition>();
  for (const ed of store.all("book_edition")) {
    const book = books.get(refKey(ed.props["book"]));
    const label = String(ed.props["label"] ?? "");
    const name = String(book?.["title"] ?? label.replace(/ v\d+$/, ""));
    const rawUnits = (unitsByEdition.get(ed.key) ?? []).sort((a, b) => Number(a.props["position"] ?? 0) - Number(b.props["position"] ?? 0));
    const byKey = new Map(rawUnits.map((u) => [u.key, u]));
    const chapterNo = (u: StoredObject): string => {
      let cur: StoredObject | undefined = u;
      const seen = new Set<string>();
      while (cur && !seen.has(cur.key)) {
        seen.add(cur.key);
        if (cur.props["level"] === "large") return String(cur.props["printed_no"] ?? "");
        const pk = refKey(cur.props["parent"]);
        cur = pk ? byKey.get(pk) : undefined;
      }
      return String(u.props["printed_no"] ?? "");
    };
    const codeOf = (u: StoredObject): string => {
      const level = String(u.props["level"] ?? "");
      const no = String(u.props["printed_no"] ?? "");
      if (level === "large") return no;
      const pk = refKey(u.props["parent"]);
      const parent = pk ? byKey.get(pk) : undefined;
      if (level === "small" || level === "middle") return parent && parent.props["printed_no"] ? `${String(parent.props["printed_no"])}-${no}` : no;
      return parent ? codeOf(parent) : no;
    };
    const units: Unit[] = rawUnits.map((u) => ({
      key: u.key,
      parent: refKey(u.props["parent"]),
      level: u.props["level"] as Unit["level"],
      title: String(u.props["title"] ?? ""),
      no: String(u.props["printed_no"] ?? ""),
      position: Number(u.props["position"] ?? 0),
      chapter: chapterNo(u),
      code: codeOf(u),
      ...(typeof u.props["page"] === "number" ? { page: u.props["page"] } : {}),
      ...(typeof u.props["paper_no"] === "string" && u.props["paper_no"] !== "" ? { paper: u.props["paper_no"] } : {}),
    }));
    out.set(ed.key, {
      code: ed.key,
      courseKey: String(ed.props["course_key"] ?? ""),
      label,
      name,
      id: fromName(name) ?? fromName(label),
      units,
      workbook: false,
      revision: String(ed.props["revision"] ?? ""),
      curriculum: String(book?.["curriculum"] ?? ""),
      skipped: 0,
    });
  }
  return out;
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const weekdayOf = (day: string): string => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]!;

/** True if `day` is closed for `pupil` (same precedence as `sql_closed_on`). */
function closedOnFor(store: Reader, pupil: string, day: string): boolean {
  const days = store.all("calendar_day").filter((c) => c.props["day"] === day);
  const mine = days.find((c) => refKey(c.props["student"]) === pupil);
  if (mine) return mine.props["kind"] === "closed";
  const all = days.find((c) => !c.props["student"]);
  return all?.props["kind"] === "closed";
}

/** Whether `pupil` has a class on `day` (for `as_usual` override check). */
function enrolledOn(store: Reader, pupil: string, day: string): boolean {
  const wd = weekdayOf(day);
  return store.all("enrollment").some((e) => {
    if (refKey(e.props["student"]) !== pupil) return false;
    const from = String(e.props["from_on"] ?? "");
    const until = e.props["stayed"] === true ? "" : String(e.props["until_on"] ?? "");
    const wds = Array.isArray(e.props["weekdays"]) ? (e.props["weekdays"] as string[]) : [];
    return from <= day && (until === "" || until >= day) && wds.includes(wd);
  });
}

function isClosedFor(store: Reader, pupil: string, day: string): boolean {
  const days = store.all("calendar_day").filter((c) => c.props["day"] === day);
  const mine = days.find((c) => refKey(c.props["student"]) === pupil);
  const all = days.find((c) => !c.props["student"]);
  if (mine?.props["kind"] === "closed") return true;
  if (all?.props["kind"] !== "closed") return false;
  if (mine && (mine.props["kind"] === "extra_lesson" || mine.props["kind"] === "moved_lesson")) return false;
  if (mine?.props["kind"] === "as_usual" && enrolledOn(store, pupil, day)) return false;
  return true;
}

/** Which editions `pupil` holds in use (or finished within 30 days of `day`). */
function pupilEditions(store: Reader, pupil: string, day: string, editions: ReadonlyMap<string, Edition>): Edition[] {
  const cutoff = addDays(day, -30);
  const out: Edition[] = [];
  for (const sb of store.all("student_book")) {
    if (refKey(sb.props["student"]) !== pupil) continue;
    const state = sb.props["state"];
    const until = typeof sb.props["until_on"] === "string" ? sb.props["until_on"] : "";
    if (state !== "in_use" && !(state === "finished" && until !== "" && until >= cutoff)) continue;
    const ed = editions.get(refKey(sb.props["edition"]));
    if (ed) out.push(ed);
  }
  return out;
}

/** Place units ONLY where `mentions` names exactly one book of the pupil unambiguously. */
export function placeHomeworkUnits(hwText: string, own: readonly Edition[]): string[] {
  if (!own.length) return [];
  const entries = hwText.split("\n").flatMap((line) => {
    const found = mentions(line, own);
    return found.flatMap((m, i) => {
      if (m.editions.length !== 1) return [];
      const slice = line.slice(m.end, found[i + 1]?.at);
      return [
        ...unitsIn(slice, m.editions[0]!),
        ...(/대단원\s?총괄/.test(slice) ? chapterIn(slice, m.editions[0]!) : []),
      ];
    });
  });
  return [...new Map(entries.map((u) => [u.key, u])).keys()];
}

/** Superseded decision keys in the store. */
function supersededKeys(store: Reader): Set<string> {
  const out = new Set<string>();
  for (const d of store.all("lesson_decision")) {
    const s = refKey(d.props["supersedes"]);
    if (s) out.add(s);
  }
  return out;
}

/** Build `set_homework` steps for one named day (Part 1). Does NOT set `copied_day`. */
export function homeworkStepsFromRecords(
  store: Reader,
  records: readonly SavedRecord[],
  o: {
    day: string;
    student?: string | undefined;
    way?: HomeworkWay | undefined;
    said?: string | undefined;
    teacher?: string | undefined;
    editions?: ReadonlyMap<string, Edition> | undefined;
  },
): HomeworkResult {
  const day = o.day;
  const teacher = o.teacher ?? TEACHER;
  const device = o.way === "terminal" ? "terminal" : "read_back";
  const only = o.student ? resolvePupil(store, o.student) : undefined;
  if (o.student && !only) {
    return { steps: [], skipped: [{ student: o.student, day, reason: "unknown_student" }], drift: [] };
  }

  const editions = o.editions ?? editionsFromStore(store);
  const replaced = supersededKeys(store);
  const allHomeworks = store.all("homework");
  const allDecisions = store.all("lesson_decision");
  const hwDayByDecision = new Map<string, string>();
  for (const h of allHomeworks) {
    const dec = refKey(h.props["decision"]);
    if (dec && typeof h.props["given_on"] === "string" && h.props["given_on"] !== "") {
      hwDayByDecision.set(dec, h.props["given_on"]);
    }
  }
  const steps: Step[] = [];
  const skipped: Skipped[] = [];
  const drift: Drift[] = [];

  for (const r of records) {
    if (r.lesson_on !== day) continue;
    const pupil = resolvePupil(store, r.student);
    if (!pupil) { skipped.push({ student: r.student, day, reason: "unknown_student" }); continue; }
    if (only && pupil !== only) continue;
    if (!onLms(r)) { skipped.push({ student: pupil, day, reason: "not_on_lms" }); continue; }
    if (r.homework.trim() === "") { skipped.push({ student: pupil, day, reason: "empty_homework" }); continue; }

    const tap = fromRecordTap(pupil, day, "set_homework");
    const myDecision = decisionKey(tap);
    const myHomework = homeworkKey(tap);

    // Check if this exact deterministic read-back already stands.
    const existingHw = allHomeworks.find((h) => h.key === myHomework);
    const alreadyMine = allDecisions.some((d) => d.key === myDecision) || existingHw !== undefined;
    if (alreadyMine) {
      const decKey = existingHw ? refKey(existingHw.props["decision"]) : myDecision;
      if (existingHw && !replaced.has(decKey) && String(existingHw.props["text"] ?? "") !== r.homework) {
        drift.push({ type: "homework", key: myHomework, fields: ["text"] });
      }
      skipped.push({ student: pupil, day, reason: "there" });
      continue;
    }

    // A press of his (or any other kept homework/set_homework decision of that pupil and day) always stands.
    const hasHomework = allHomeworks.some((h) => {
      if (refKey(h.props["student"]) !== pupil || h.props["given_on"] !== day) return false;
      const dec = refKey(h.props["decision"]);
      return !dec || !replaced.has(dec);
    });
    const hasDecision = allDecisions.some((d) => {
      if (refKey(d.props["student"]) !== pupil || d.props["kind"] !== "set_homework") return false;
      if (replaced.has(d.key)) return false;
      const namedDay = hwDayByDecision.get(d.key);
      const dDay = namedDay !== undefined
        ? namedDay
        : typeof d.props["copied_day"] === "string" && d.props["copied_day"] !== ""
          ? d.props["copied_day"]
          : seoulDay(String(d.props["tapped_at"] ?? d.props["decided_at"] ?? ""));
      return dDay === day;
    });
    if (hasHomework || hasDecision) { skipped.push({ student: pupil, day, reason: "explained" }); continue; }

    const due = dueDay(r.homework);
    if (!due || due <= day) { skipped.push({ student: pupil, day, reason: "no_due_day" }); continue; }
    if (isClosedFor(store, pupil, due)) { skipped.push({ student: pupil, day, reason: "due_on_a_closed_day", detail: due }); continue; }

    const own = pupilEditions(store, pupil, day, editions);
    const units = placeHomeworkUnits(r.homework, own);
    const itemCount = countItems(r.homework);
    let freeDays = 0;
    for (let d = addDays(day, 1); d < due; d = addDays(d, 1)) if (!closedOnFor(store, pupil, d)) freeDays++;

    const who = ref("student", pupil);
    const core = clean({
      teacher: ref("teacher", teacher),
      proposal_by: "nobody",
      seen: [{ key: recordKey(pupil, day), revision: "", read_at: r.read_at, what: "DailyRecord on the LMS", value: cut(r.homework, 560) }],
      options: [],
      choice: cut(r.homework, 560),
      reason: o.said,
      expected: "Not recorded.",
      check_on: due,
      blind: false,
      on_paper_first: false,
      device,
      tapped_at: `${day}T00:00:00Z`,
      // `copied_day` intentionally left empty: this was decided on that day, not copied from v6.
    });
    const shared = clean({
      student: who,
      given_on: day,
      due_on: due,
      text: r.homework, // word for word
      units: units.map((u) => ref("book_unit", u)),
      item_count: itemCount ?? undefined,
      free_days: freeDays,
    });
    steps.push({
      of: "sources",
      makes: [
        { type: "lesson_decision", key: myDecision, props: { kind: "set_homework", student: who, ...core } },
        { type: "homework", key: myHomework, props: { ...shared, state: "given", decision: ref("lesson_decision", myDecision) } },
      ],
      actions: [{
        action_type: "set_homework",
        parameters: {
          this: ref("lesson_decision", myDecision),
          homework: ref("homework", myHomework),
          ...core,
          ...shared,
        },
      }],
    });
  }
  return { steps, skipped, drift };
}

/** Build `lesson_record` steps directly from `SavedRecord[]` using copy's exact key and props. */
export function recordStepsFromSaved(
  store: Reader,
  records: readonly SavedRecord[],
  day: string,
  student?: string,
): Step[] {
  const only = student ? resolvePupil(store, student) : undefined;
  const code = (c: string): string | undefined => (c && c !== "-1" ? c : undefined);
  const steps: Step[] = [];
  for (const r of records) {
    if (r.lesson_on !== day) continue;
    const pupil = resolvePupil(store, r.student);
    if (!pupil || (only && pupil !== only) || !onLms(r)) continue;
    const key = recordKey(pupil, day);
    const props = clean({
      student: ref("student", pupil),
      lesson_on: day,
      progress: r.progress,
      homework: r.homework,
      lesson_memo: r.lesson_memo,
      attendance: r.attendance,
      daily_test: code(r.daily_test),
      previous_homework: code(r.previous_homework),
      version: 1,
      written_at: r.read_at,
    });
    steps.push({
      of: "sources",
      makes: [{ type: "lesson_record", key, props: { ...props, state: "on_lms" } }],
      actions: [
        { action_type: "write_record", parameters: { this: ref("lesson_record", key), ...props } },
        { action_type: "settle_record", parameters: { this: ref("lesson_record", key), state: "on_lms" } },
      ],
    });
  }
  return steps;
}

/**
 * Extract the rest of one named day (`lesson_record` + `paper` + any missing `item_type`/`item`/`sitting` dependencies)
 * from `copy/derive.ts` output, keeping the exact same keys as `copy`.
 * Rows that already stand and differ are reported in `drift` and never overwritten.
 */
export function restStepsForDay(
  store: Reader,
  day: string,
  o: {
    student?: string | undefined;
    derived?: Derived | undefined;
    records?: readonly SavedRecord[] | undefined;
  },
): RestResult {
  const only = o.student ? resolvePupil(store, o.student) : undefined;
  const skipped: RestResult["skipped"] = [];
  const drift: Drift[] = [];

  if (!o.derived) {
    const recSteps = o.records ? recordStepsFromSaved(store, o.records, day, only ?? undefined) : [];
    return { steps: filterExistingNeverOverwrite(store, recSteps, drift), drift, skipped };
  }

  const allSteps = o.derived.steps;
  const byTypeKey = new Map<string, Step>();
  for (const s of allSteps) {
    for (const m of s.makes) byTypeKey.set(`${m.type}|${m.key}`, s);
  }

  const matchesPupil = (props: Props): boolean => !only || refKey(props["student"]) === only;
  const wanted = new Set<Step>();
  const recordKeys = new Set<string>();

  for (const s of allSteps) {
    const rec = s.makes.find((m) => m.type === "lesson_record");
    if (rec && rec.props["lesson_on"] === day && matchesPupil(rec.props)) {
      wanted.add(s);
      recordKeys.add(rec.key);
    }
    const paper = s.makes.find((m) => m.type === "paper");
    if (paper && paper.props["made_on"] === day && matchesPupil(paper.props)) {
      wanted.add(s);
    }
  }

  // Also include `lesson_record` steps passed via `--records` if `derived` didn't have them.
  const extraRecs: Step[] = [];
  if (o.records) {
    for (const s of recordStepsFromSaved(store, o.records, day, only ?? undefined)) {
      const rec = s.makes[0]!;
      if (!recordKeys.has(rec.key)) extraRecs.push(s);
    }
  }

  // Collect dependencies referenced by the day's papers (`sitting`, `item`, `item_type`).
  const depSteps: Step[] = [];
  const addDep = (type: string, key: string): void => {
    const dep = byTypeKey.get(`${type}|${key}`);
    if (!dep || wanted.has(dep) || depSteps.includes(dep)) return;
    const made = dep.makes.find((m) => m.type === type && m.key === key);
    if (type === "item" && made) {
      const itKey = refKey(made.props["item_type"]);
      if (itKey) addDep("item_type", itKey);
    }
    depSteps.push(dep);
  };
  for (const s of wanted) {
    for (const m of s.makes) {
      if (m.type !== "paper") continue;
      for (const refList of [m.props["items"], m.props["dropped"]]) {
        if (!Array.isArray(refList)) continue;
        for (const r of refList) {
          const k = refKey(r);
          if (k) addDep("item", k);
        }
      }
      if (Array.isArray(m.props["sources"])) {
        for (const r of m.props["sources"]) {
          const k = refKey(r);
          if (k) addDep("sitting", k);
        }
      }
    }
  }

  // Dependencies first (item_type -> item -> sitting), then lesson_record and paper steps.
  const ordered = [
    ...depSteps.filter((s) => s.makes.some((m) => m.type === "item_type")),
    ...depSteps.filter((s) => s.makes.some((m) => m.type === "item")),
    ...depSteps.filter((s) => s.makes.some((m) => m.type === "sitting")),
    ...[...wanted, ...extraRecs].filter((s) => s.makes.some((m) => m.type === "lesson_record")),
    ...[...wanted].filter((s) => s.makes.some((m) => m.type === "paper")),
  ];
  const unique = [...new Set(ordered)];
  const toWrite = filterExistingNeverOverwrite(store, unique, drift);
  return { steps: toWrite, drift, skipped };
}

/**
 * Remove any step whose object already exists in the store. If any existing object differs (ignoring `CLOCKED`),
 * record it in `drift` and NEVER overwrite (not even `item`/`item_type`, which `copy/store.ts` treats as replaceable).
 */
function filterExistingNeverOverwrite(store: Reader, steps: readonly Step[], drift: Drift[]): Step[] {
  const have = new Map<string, Map<string, StoredObject>>();
  for (const type of new Set(steps.flatMap((s) => s.makes.map((m) => m.type)))) {
    have.set(type, new Map(store.all(type).map((o) => [keyIn(type, o), o])));
  }
  const out: Step[] = [];
  for (const s of steps) {
    const found = s.makes.map((m) => have.get(m.type)!.get(m.key));
    if (found.some(Boolean)) {
      for (let i = 0; i < s.makes.length; i++) {
        const m = s.makes[i]!, h = found[i];
        if (!h) continue;
        const fields = differing(m.props, h.props, CLOCKED[m.type]);
        if (fields.length) drift.push({ type: m.type, key: m.key, fields });
      }
      continue;
    }
    out.push(s);
  }
  return out;
}

/** Run `from-record` against a `Target` store (used by both CLI and tests). */
export function runFromRecord(
  t: Target,
  o: {
    day: string;
    student?: string | undefined;
    way?: HomeworkWay | undefined;
    said?: string | undefined;
    records?: readonly SavedRecord[] | undefined;
    derived?: Derived | undefined;
    rest?: boolean | undefined;
    editions?: ReadonlyMap<string, Edition> | undefined;
    now: string;
  },
): {
  homework: HomeworkResult;
  rest: RestResult | null;
  written: Written;
} {
  const recs = o.records ?? recordsFromStore(t, o.day, o.student);
  const hw = homeworkStepsFromRecords(t, recs, {
    day: o.day,
    student: o.student,
    way: o.way,
    said: o.said,
    editions: o.editions,
  });
  const rest = o.rest ? restStepsForDay(t, o.day, { student: o.student, derived: o.derived, records: recs }) : null;
  const allSteps = [...(rest?.steps ?? []), ...hw.steps];
  const written = write(t, allSteps, CLOCKED, o.now);
  if (rest?.drift.length) written.drift.push(...rest.drift);
  if (hw.drift.length) written.drift.push(...hw.drift);
  return { homework: hw, rest, written };
}

export { derive };
