/** His weekly report to the vice-principal: each field with what stood there, his text, and what it rests on. */
import { z } from "zod";
import { weekField } from "../../bounds.ts";
import { canonical } from "../../canonical.ts";
import { baseDigest } from "../../effect/approval.ts";
import { weekContent } from "../../store/content.ts";
import { EFFECT_RULES } from "../../effect/rules.ts";
import { TEACHER, TODAY } from "../../invented/class.ts";
import { recordKey } from "../../keys.ts";
import { addDays } from "../../rules.ts";
import { job, type Fixture } from "../kind.ts";
import { compare, failed, main, objectOf, planned, refusedOf, show, toWhom, dataOf } from "../parts.ts";

const change = z.strictObject({ field: z.string().min(1), before: weekField(0), after: weekField(1), evidence: z.array(z.string()).min(1).max(30) });
const content = z.strictObject({ changes: z.array(change).min(1).max(80) });
type Content = z.infer<typeof content>;
const input = z.object({ teacher: z.string().min(1), week: z.string() });
const field = z.object({ field: z.string(), before: z.string(), proposal: z.string(), text: z.string(), evidence: z.array(z.string()) });
const recordRow = z.object({
  student: z.string(),
  name: z.string(),
  lms: z.string(),
  weekdays: z.string(),
  lesson_on: z.string(),
  state: z.string(),
  attendance: z.string(),
  progress: z.string(),
  homework: z.string(),
  lesson_memo: z.string(),
});
const liveField = z.looseObject({
  fieldRef: z.string(),
  kind: z.string().optional(),
  label: z.string().optional(),
  value: z.string().nullish().transform((v) => v ?? ""),
  studentName: z.string().nullish().transform((v) => v ?? null),
  groupName: z.string().nullish().transform((v) => v ?? null),
  source: z.looseObject({
    fieldName: z.string(),
    studentKey: z.string().nullish().transform((v) => v ?? null),
    membershipKey: z.string().nullish().transform((v) => v ?? null),
    groupKey: z.string().nullish().transform((v) => v ?? null),
  }),
});
const live = z.looseObject({ weekReport: z.looseObject({ fields: z.array(liveField) }) });
const savedRecordRow = z.object({ record: z.string(), key: z.string(), revision: z.string() });
const facts = z.object({
  week: objectOf({ state: z.string(), fields: z.array(field) }),
  records: z.array(recordRow).optional(),
  saved: z.array(savedRecordRow).optional(),
  live: z.union([live, failed]).optional(),
  previous: z.union([live, failed]).optional(),
});
const edits = z.object({
  texts: z.record(z.string(), z.string()).default({}),
  numbers: z.record(z.string(), z.string()).optional(),
  evidence: z.record(z.string(), z.array(z.string())).optional(),
  his_words: z.record(z.string(), z.boolean()).optional(),
  excluded_days: z.array(z.string()).optional(),
  placed: z.record(z.string(), z.string()).optional(),
});
type Input = z.infer<typeof input>;
export type CismFacts = z.infer<typeof facts>;
export type CismEdits = z.infer<typeof edits>;
export type CismRecordRow = z.infer<typeof recordRow>;
export type CismLiveField = z.infer<typeof liveField>;

/** The eight texts of the week. Every other field has no name of its own there: its reference, 64 hex digits of `cism.get`, names it (S/cism.ts:499-503). */
export const NARRATIVES: readonly string[] = ["i_1", "i_2", "s_1", "s_2", "s_3", "s_4", "m_1", "m_2"];
const isRef = (f: string): boolean => /^[0-9a-f]{64}$/.test(f);
/** `planSha256` stands only in the answer to `--plan`. */
const ledger = z.looseObject({ planSha256: z.string().optional(), dispatches: z.array(z.looseObject({ fieldRef: z.string(), fieldName: z.string(), planSha256: z.string().nullable(), status: z.string(), dispatchFile: z.string(), abandonSha256: z.string().optional() })) });

const WEEKDAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const weekdayOf = (day: string): string => {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(d.getTime()) ? WEEKDAY_NAMES[d.getUTCDay()] ?? "" : "";
};
const parseWeekdays = (raw: string): string[] => {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const sourceTuple = (f: CismLiveField): string =>
  JSON.stringify([f.source.fieldName, f.source.studentKey ?? "", f.source.membershipKey ?? "", f.source.groupKey ?? ""]);
const kindOfField = (f: CismLiveField): string => f.kind ?? (NARRATIVES.includes(f.source.fieldName) ? "narrative" : f.source.fieldName);
const isNumberFilled = (f: CismLiveField): boolean => {
  const v = f.value.trim();
  if (v === "") return false;
  return !(kindOfField(f) === "class_mode" && v === "0");
};
const keyOfWeekField = (f: CismLiveField): string => (NARRATIVES.includes(f.source.fieldName) ? f.source.fieldName : f.fieldRef);
const isWeekFieldFilled = (f: CismLiveField): boolean => (NARRATIVES.includes(f.source.fieldName) ? f.value.trim() !== "" : isNumberFilled(f));
/** Canonical snapshot of non-empty live week fields ("" when empty), matching `daily_record`'s `rowOf().base`. */
export function weekBase(fields: readonly CismLiveField[]): string {
  const values = Object.fromEntries(fields.filter(isWeekFieldFilled).map((f) => [keyOfWeekField(f), f.value.trim()]));
  return Object.keys(values).length ? canonical(values) : "";
}
/** What `cism.get` showed, shaped for `keep_there` (`ThereNow`), or null when unreadable or empty. */
export function cismThereOf(data: unknown, day: string): { digest: string; fields: { fields: { field: string; before: string; proposal: string; text: string; evidence: string[] }[] } } | null {
  const parsed = live.safeParse(data);
  if (!parsed.success) return null;
  const filled = parsed.data.weekReport.fields.filter(isWeekFieldFilled);
  const base = weekBase(filled);
  if (base === "") return null;
  return {
    digest: baseDigest(base),
    fields: { fields: filled.map((f) => ({ field: keyOfWeekField(f), before: f.value.trim(), proposal: "", text: f.value.trim(), evidence: [`lms:${day}`] })) },
  };
}
const allMatchAfter = (fields: readonly CismLiveField[], changes: readonly z.infer<typeof change>[]): boolean =>
  changes.every((c) => fields.find((f) => f.fieldRef === c.field || (f.source.fieldName === c.field && NARRATIVES.includes(c.field)))?.value.trim() === c.after.trim());
const isValidNumber = (kind: string, v: string): boolean => {
  if (kind === "class_mode") return /^[123]$/.test(v);
  return /^\d{1,3}(?:\.\d{1,2})?$/.test(v) && Number(v) <= 100;
};
const dedupe = (list: readonly string[]): string[] => [...new Set(list.filter((s) => s !== ""))];
const splitLines = (raw: string): string[] =>
  raw.split(/\r?\n/).map((l) => l.trim().replace(/^-\s+/, "").trim()).filter((l) => l !== "" && l !== "-");

export interface WeekLine {
  id: string;
  student: string;
  studentName: string;
  day: string;
  evidence: string;
  text: string;
  part: "progress" | "lesson_memo";
  target: string;
}

/** The words by which a sentence says itself under which heading of the academy's form it belongs: those of the heading. */
const KIND: Readonly<Record<string, RegExp>> = { i_1: /칭찬/, i_2: /학기\s?진도|인증\s?평가/, s_1: /신입생/, s_2: /학습\s?부진/, s_3: /특이\s?사항/, s_4: /학부모|상담/, m_1: /월별\s?행사|이벤트/, m_2: /내신\s?대비|방학\s?특강/ };
/** Its heading when it names exactly one; else "": he places it. Whom last week named says nothing about this week. */
const kindOfLine = (text: string): string => { const at = NARRATIVES.filter((f) => KIND[f]!.test(text)); return at.length === 1 ? at[0]! : ""; };

/** The headings that ask for pupils: there a sentence bears its pupil's name from the start. */
export const ASKS_FOR_PUPILS: readonly string[] = ["i_1", "i_2", "s_1", "s_2", "s_3", "s_4"];
export const withName = (ln: { studentName: string; text: string }): string => `${ln.studentName}: ${ln.text}`;

/** The week of the LMS in which a day lies, Sunday to Saturday (`apps/academy/dc-gang-a/src/lms/cismWeeklyProtocol.ts:35`). */
export function lmsWeek(day: string): { from_on: string; until_on: string } {
  const from_on = addDays(day, -Math.max(0, WEEKDAY_NAMES.indexOf(weekdayOf(day) as "sun")));
  return { from_on, until_on: addDays(from_on, 6) };
}

/**
 * Pure placement rule `week_lines` (R61): cuts lines from saved week records without rewording, and lays a line under the heading
 * whose own kind it names, else "" ("Not placed").
 */
export function weekLines(records: readonly CismRecordRow[]): WeekLine[] {
  const out: WeekLine[] = [];
  for (const r of records) {
    if (r.lesson_on === "" || r.state !== "on_lms") continue;
    const ev = recordKey(r.student, r.lesson_on);
    for (const part of ["progress", "lesson_memo"] as const) {
      splitLines(r[part]).forEach((text, idx) => {
        out.push({ id: `${r.student}|${r.lesson_on}|${part}|${idx}`, student: r.student, studentName: r.name, day: r.lesson_on, evidence: ev, text, part, target: kindOfLine(text) });
      });
    }
  }
  return out;
}

interface BuiltMeta {
  week: string;
  weekState: string;
  hasLive: boolean;
  hasPrevious: boolean;
  liveRefused: string | null;
  previousRefused: string | null;
  liveHasContent: boolean;
}
interface BuiltNarrative {
  field: string;
  label: string;
  before: string;
  previous: string;
  text: string;
  evidence: string[];
  hisWord: boolean;
}
interface BuiltNumber {
  field: string;
  kind: string;
  label: string;
  studentName: string | null;
  groupName: string | null;
  before: string;
  previous: string;
  value: string;
  locked: boolean;
  evidence: string[];
}
interface BuiltLayer {
  day: string;
  lineCount: number;
  pupils: string[];
}
interface BuiltMissing {
  student: string;
  studentName: string;
  lms: string;
  day: string;
  object: string;
}
interface CismBeside {
  meta: BuiltMeta;
  narratives: BuiltNarrative[];
  numbers: BuiltNumber[];
  lines: WeekLine[];
  layers: BuiltLayer[];
  missing: BuiltMissing[];
  hasExtras: boolean;
}

function buildState(i: Input, f: CismFacts, e: CismEdits) {
  const liveOk = f.live !== undefined && refusedOf(f.live) === null ? live.safeParse(f.live).data ?? null : null;
  const prevOk = f.previous !== undefined && refusedOf(f.previous) === null ? live.safeParse(f.previous).data ?? null : null;
  const liveRefused = refusedOf(f.live);
  const previousRefused = refusedOf(f.previous);
  const liveFields = liveOk?.weekReport.fields ?? [];
  const prevFields = prevOk?.weekReport.fields ?? [];

  const liveByNarr = new Map<string, CismLiveField>();
  const prevNarrMap: Record<string, string> = {};
  const liveNumbers: CismLiveField[] = [];
  const prevByTuple = new Map<string, CismLiveField>();

  for (const lf of liveFields) {
    if (NARRATIVES.includes(lf.source.fieldName)) liveByNarr.set(lf.source.fieldName, lf);
    else liveNumbers.push(lf);
  }
  for (const pf of prevFields) {
    if (NARRATIVES.includes(pf.source.fieldName)) prevNarrMap[pf.source.fieldName] = pf.value.trim();
    else prevByTuple.set(sourceTuple(pf), pf);
  }

  const storedByField = new Map((f.week?.props.fields ?? []).map((x) => [x.field, x]));
  const records = f.records ?? [];
  const excludedDays = new Set(e.excluded_days ?? []);
  const cutLines = weekLines(records).map((ln) => ({
    ...ln,
    target: e.placed && Object.hasOwn(e.placed, ln.id) ? e.placed[ln.id]! : ln.target,
  }));

  const narrativeItems: BuiltNarrative[] = NARRATIVES.map((fn) => {
    const lf = liveByNarr.get(fn);
    const stored = storedByField.get(fn);
    const before = lf ? lf.value.trim() : (stored?.before ?? "");
    const previous = prevNarrMap[fn] ?? "";
    const label = lf?.label?.trim() || fn;
    const assigned = cutLines.filter((ln) => ln.target === fn && !excludedDays.has(ln.day));
    const placedText = assigned.map((ln) => (ASKS_FOR_PUPILS.includes(fn) ? withName(ln) : ln.text)).join("\n");
    const placedEv = dedupe(assigned.map((ln) => ln.evidence));
    const hasEditText = Object.hasOwn(e.texts, fn);
    const hisWord = Boolean(e.his_words?.[fn]);
    let text = stored?.text ?? "";
    let evidence = stored ? [...stored.evidence] : [];

    if (hasEditText) {
      text = e.texts[fn]!;
      const hadUnbackedDraft = stored !== undefined && stored.text !== "" && stored.evidence.length === 0 && text === stored.text;
      evidence = e.evidence && Object.hasOwn(e.evidence, fn) ? dedupe(e.evidence[fn]!) : (stored ? [...stored.evidence] : []);
      if (hisWord && !hadUnbackedDraft) evidence = dedupe([...evidence, `his_word:${i.week}`]);
    } else if (assigned.length > 0 && text === "") {
      text = before !== "" ? (before.includes(placedText) ? before : `${before}\n${placedText}`) : placedText;
      evidence = placedEv;
    } else if (assigned.length > 0 && e.excluded_days && e.excluded_days.length > 0 && stored === undefined) {
      text = before !== "" ? `${before}\n${placedText}` : placedText;
      evidence = placedEv;
    }

    return { field: fn, label, before, previous, text, evidence, hisWord };
  });

  let triedOverwriteFilled = false;
  const numberItems: BuiltNumber[] = liveNumbers.map((lf) => {
    const kind = kindOfField(lf);
    const locked = isNumberFilled(lf);
    const before = lf.value.trim();
    const prevMatch = prevByTuple.get(sourceTuple(lf));
    const prevRaw = prevMatch?.value.trim() ?? "";
    const previous = prevRaw !== "" && !(kind === "class_mode" && prevRaw === "0") ? prevRaw : "";
    const stored = storedByField.get(lf.fieldRef);
    const edited = e.numbers && Object.hasOwn(e.numbers, lf.fieldRef) ? e.numbers[lf.fieldRef]! : undefined;
    const rawValue = edited !== undefined ? edited : (stored?.text ?? "");
    if (locked && rawValue !== "" && rawValue !== before) triedOverwriteFilled = true;
    const value = locked ? "" : rawValue;
    const evidence = e.evidence && Object.hasOwn(e.evidence, lf.fieldRef)
      ? dedupe(e.evidence[lf.fieldRef]!)
      : edited !== undefined && edited !== ""
        ? [`his_word:${i.week}`]
        : (stored ? [...stored.evidence] : []);
    const label = [lf.groupName, lf.studentName, lf.label?.trim() || ""].filter(Boolean).join(" · ") || (kind === "class_mode" ? "Class mood" : kind === "think_note" ? "Notebook" : "Weekly test");
    return {
      field: lf.fieldRef,
      kind,
      label,
      studentName: lf.studentName,
      groupName: lf.groupName,
      before,
      previous,
      value,
      locked,
      evidence,
    };
  });

  // Also include any stored field not present in `live` (e.g. J8, J9, or offline draft).
  const coveredFields = new Set([...narrativeItems.map((n) => n.field), ...numberItems.map((n) => n.field)]);
  const extraStored = (f.week?.props.fields ?? [])
    .filter((x) => !coveredFields.has(x.field))
    .map((x) => ({
      field: x.field,
      before: x.before,
      proposal: x.proposal,
      text: Object.hasOwn(e.texts, x.field) ? e.texts[x.field]! : x.text,
      evidence: e.evidence && Object.hasOwn(e.evidence, x.field) ? dedupe(e.evidence[x.field]!) : x.evidence,
    }));

  const isKnownEditField = (k: string): boolean => {
    if (NARRATIVES.includes(k)) return true;
    if (!isRef(k)) return false;
    return liveOk === null || coveredFields.has(k) || storedByField.has(k);
  };
  const unknownEditField =
    Object.keys(e.texts).some((k) => !isKnownEditField(k))
    || Object.keys(e.numbers ?? {}).some((k) => !isRef(k) || (liveOk !== null && !coveredFields.has(k) && !storedByField.has(k)))
    || Object.keys(e.evidence ?? {}).some((k) => !isKnownEditField(k))
    || Object.keys(e.his_words ?? {}).some((k) => !isKnownEditField(k));

  const weekFields = [
    ...narrativeItems.filter((n) => n.text !== "" && n.text !== n.before).map((n) => ({ field: n.field, before: n.before, proposal: n.previous, text: n.text, evidence: n.evidence })),
    ...numberItems.filter((n) => !n.locked && n.value !== "" && n.value !== n.before).map((n) => ({ field: n.field, before: n.before, proposal: n.previous, text: n.value, evidence: n.evidence })),
    ...extraStored,
  ];
  const invalidNumber = numberItems.some((n) => !n.locked && n.value !== "" && !isValidNumber(n.kind, n.value));

  // Build day layers from records that exist.
  const layerMap = new Map<string, { lineCount: number; pupils: Set<string> }>();
  for (const r of records) {
    if (r.lesson_on === "") continue;
    const entry = layerMap.get(r.lesson_on) ?? { lineCount: 0, pupils: new Set<string>() };
    entry.pupils.add(r.name);
    entry.lineCount += cutLines.filter((ln) => ln.student === r.student && ln.day === r.lesson_on).length;
    layerMap.set(r.lesson_on, entry);
  }
  const layers: BuiltLayer[] = [...layerMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([day, info]) => ({ day, lineCount: info.lineCount, pupils: [...info.pupils] }));

  // Missing scheduled records in this week (caller filters future days against `today`).
  const pupils = new Map<string, { name: string; lms: string; weekdays: string[] }>();
  const savedKeys = new Set<string>();
  for (const r of records) {
    if (!pupils.has(r.student)) pupils.set(r.student, { name: r.name, lms: r.lms, weekdays: parseWeekdays(r.weekdays) });
    if (r.lesson_on !== "") savedKeys.add(`${r.student}|${r.lesson_on}`);
  }
  const missing: BuiltMissing[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const day = addDays(lmsWeek(i.week).from_on, offset);
    const wd = weekdayOf(day);
    for (const [student, p] of pupils) {
      if (p.weekdays.includes(wd) && !savedKeys.has(`${student}|${day}`)) {
        missing.push({ student, studentName: p.name, lms: p.lms, day, object: recordKey(student, day) });
      }
    }
  }

  const liveHasContent = liveFields.some((lf) => (NARRATIVES.includes(lf.source.fieldName) ? lf.value.trim() !== "" : isNumberFilled(lf)));
  const hasExtras = f.records !== undefined || f.live !== undefined || f.previous !== undefined;

  const beside: CismBeside = {
    meta: {
      week: i.week,
      weekState: f.week?.props.state ?? "",
      hasLive: liveOk !== null,
      hasPrevious: prevOk !== null,
      liveRefused,
      previousRefused,
      liveHasContent,
    },
    narratives: narrativeItems,
    numbers: numberItems,
    lines: cutLines,
    layers,
    missing,
    hasExtras,
  };

  return { weekFields, beside, triedOverwriteFilled, invalidNumber, unknownEditField, base: weekBase(liveFields) };
}

const pace = { field: "i_1", before: "", proposal: "On plan", text: "On plan, one pupil behind", evidence: ["p-invented-3|2027-01-11"] };
const week = { key: `${TEACHER}|${TODAY}`, revision: "r1", props: { state: "draft", fields: [pace] } };
const base: Fixture<Input, CismFacts, CismEdits> = { input: { teacher: TEACHER, week: TODAY }, facts: { week }, edits: { texts: {} }, stops: [], effect: "cism", ends: "confirmed" };

export default job<Input, CismFacts, CismEdits, Content>({
  id: "cism", input, facts, edits,
  reads: (i) => [
    { name: "week", from: "object", type: "cism_week", key: `${i.teacher}|${i.week}` },
    { name: "records", from: "store", fn: "sql_week_records", args: { teacher: i.teacher, ...lmsWeek(i.week) } },
    {
      name: "saved", from: "store", fn: "sql_records_saved",
      args: (f) => ({
        records: [...new Set([
          ...((f["records"] as { student: string; lesson_on: string }[] | undefined) ?? []).filter((r) => r.lesson_on !== "").map((r) => recordKey(r.student, r.lesson_on)),
          ...(((f["week"] as { props?: { fields?: { evidence?: string[] }[] } } | null)?.props?.fields ?? []).flatMap((x) => x.evidence ?? [])),
        ])],
      }),
    },
    { name: "live", from: "op", call: { op: "cism.get", input: { day: i.week } } },
    { name: "previous", from: "op", call: { op: "cism.get", input: { day: addDays(i.week, -7) } } },
  ],
  derive: (i, f, e) => {
    const { weekFields, beside, triedOverwriteFilled, invalidNumber, unknownEditField, base: liveBase } = buildState(i, f, e);
    const { changes } = weekContent({ fields: weekFields });
    return {
      subject: `teacher:${i.teacher}`, thing: "", day: i.week, recipient: "lms:weekly", content: { changes }, base: liveBase, decisions: [], sittings: [], beside,
      stops: [
        ...(unknownEditField || !changes.every((x) => NARRATIVES.includes(x.field) || isRef(x.field)) ? ["field_unknown"] : []),
        ...(triedOverwriteFilled ? ["cism_existing_value_preserved"] : []),
        ...(invalidNumber ? ["invalid_arguments"] : []),
        ...(changes.length ? [] : ["nothing_changed"]),
        ...(changes.some((x) => x.evidence.length === 0) ? ["evidence_missing"] : []),
      ],
    };
  },
  effects: [{
    kind: "cism", rule: EFFECT_RULES.cism, content,
    // edu-ops may complete a text that stands there, never change a filled number (S/cism.ts:480-525).
    // `edu-ops cism plan` also checks `before` in input.json (`cism_stale_before`) and `cism save` checks `reportSha256` (`cism_report_drift`).
    files: (e) => ({ "input.json": JSON.stringify({ instruction: "approved in gang-a", changes: e.content.changes.map((c) => ({ ...(isRef(c.field) ? { fieldRef: c.field } : { fieldName: c.field }), before: c.before, after: c.after, edit: c.before === "" ? "fill_empty" : "complete_existing_narrative", evidenceRefs: c.evidence })) }) }),
    prepare: (e) => [
      { op: "cism.get", input: { day: e.day } },
      (a) => {
        const w = live.safeParse(a[0]).data;
        if (!w || allMatchAfter(w.weekReport.fields, e.content.changes)) return null;
        return baseDigest(weekBase(w.weekReport.fields)) === e.base
          ? { op: "cism.plan", input: { day: e.day, input: `${e.dir}/input.json`, out: `${e.dir}/plan.json` } }
          : null;
      },
    ],
    found: (answers, e) => {
      const w = live.safeParse(answers[0]).data;
      if (!w) return { is: "stop", code: "read_failed" };
      if (allMatchAfter(w.weekReport.fields, e.content.changes)) return { is: "there", trace: { fields: e.content.changes.length } };
      const nowBase = weekBase(w.weekReport.fields);
      if (baseDigest(nowBase) !== e.base) return { is: "stop", code: "cism_report_drift", there: nowBase };
      return planned(answers, nowBase);
    },
    act: (e, approve) => ({ op: "cism.save", input: { plan: `${e.dir}/plan.json`, approve } }),
    gave: (a) => ({ fields: z.looseObject({ results: z.array(z.unknown()) }).safeParse(a).data?.results.length ?? 0 }),
    // Without the plan the week itself is read, and the ledger by its day for what `tell` must hear.
    look: (e) => (e.plan ? [{ op: "cism.reconcile", input: { plan: `${e.plan}/plan.json` } }] : [{ op: "cism.get", input: { day: e.day } }, { op: "cism.reconcile", input: { day: e.day } }]),
    looked: (seen, e) => {
      const all = e.content.changes, a = dataOf(seen, 0, ledger), week = dataOf(seen, 0, live);
      if (a) {
        // The ledger lists only fields whose call was begun, and those of other plans of the week beside them.
        const ours = a.dispatches.filter((d) => d.planSha256 !== null && d.planSha256 === a.planSha256 && d.status !== "abandoned"), at = all.map((c) => ours.find((d) => d.fieldRef === c.field || d.fieldName === c.field)?.status);
        if (at.every((s) => s === "persisted")) return { is: "there", trace: { fields: all.length } };
        return at.every((s) => s === undefined) ? { is: "not_there" } : { is: "cannot_tell", why: at.includes("persisted") ? "partly_done" : "not_known_there" };
      }
      if (!week) return { is: "cannot_tell", why: "not_known_there" };
      const now = all.map((c) => week.weekReport.fields.find((f) => f.fieldRef === c.field || (f.source.fieldName === c.field && NARRATIVES.includes(c.field)))?.value.trim());
      if (all.every((c, i) => now[i] === c.after.trim())) return { is: "there", trace: { fields: all.length } };
      return all.every((c, i) => now[i] === c.before.trim()) ? { is: "not_there" } : { is: "cannot_tell", why: "partly_done" };
    },
    tell: (seen, happened, e) => {
      const a = dataOf(seen, e.plan ? 0 : 1, ledger);
      // An answer that cannot be read has told the ledger nothing: again later (R38).
      if (!a) return null;
      // With the plan edu-ops lists the fields of it alone; by the day, every field of the week.
      const open = a.dispatches.filter((d) => d.status === "uncertain" && (e.plan !== "" || e.content.changes.some((c) => d.fieldRef === c.field || d.fieldName === c.field)));
      if (open.length === 0) return [];
      const plan = a.planSha256 ?? e.approve, ours = open.filter((d) => plan !== "" && d.planSha256 === plan);
      if (happened || ours.length === 0 || open.some((d) => !d.abandonSha256)) return null;
      const by = e.plan ? { plan: `${e.plan}/plan.json` } : { day: e.day };
      return ours.map((d) => ({ op: "cism.abandon", input: { ...by, attempt: d.dispatchFile, approve: d.abandonSha256 } }));
    },
  }],
  // To whom it goes stands in the title: a week has up to eighty blocks of its own.
  view: (d, size) => {
    const b = d.beside as CismBeside | undefined;
    const changes = d.content.changes;
    const pressBtn = changes.length > 0
      ? { word: "save_n_fields", does: "approve_text", fill: { n: changes.length }, ...(d.stops[0] ? { off: d.stops[0] } : {}) }
      : main("save", "approve_text", d.stops);
    const compareBlocks = changes.map((c) => compare(c.field, c.after, c.before, c.evidence));
    if (!b?.hasExtras) return show(size, toWhom(d.recipient).word, compareBlocks, [pressBtn]);

    const extraBlocks = [
      { is: "list" as const, word: "cism.meta", lines: [{ text: b.meta.week, key: JSON.stringify(b.meta) }] },
      { is: "list" as const, word: "cism.narratives", lines: b.narratives.map((n) => ({ text: `${n.label}: ${n.text || n.before || "-"}`, key: JSON.stringify(n) })) },
      { is: "list" as const, word: "cism.numbers", lines: b.numbers.map((n) => ({ text: `${n.label}: ${n.locked ? n.before : (n.value || "-")}`, key: JSON.stringify(n), ...(n.locked ? {} : n.value ? { mark: "good" as const } : { mark: "open" as const }) })) },
      { is: "list" as const, word: "cism.layers", lines: b.layers.map((l) => ({ text: `${l.day} (${l.lineCount})`, key: JSON.stringify(l) })) },
      { is: "list" as const, word: "cism.lines", lines: b.lines.map((ln) => ({ text: `${ln.studentName}: ${ln.text}`, key: JSON.stringify(ln) })) },
      { is: "list" as const, word: "cism.missing", lines: b.missing.map((m) => ({ text: `${m.studentName} · ${m.day}`, key: JSON.stringify(m), mark: "warn" as const })) },
    ];
    return show(size, toWhom(d.recipient).word, [...extraBlocks, ...compareBlocks], [pressBtn]);
  },
  press: (_i, d, f) => {
    const ev = new Set(d.content.changes.flatMap((c) => c.evidence));
    return { do: "approve_text", kind: "cism", subject: d.subject, day: d.day, recipient: d.recipient, content: d.content, base: d.base, decisions: [], sittings: [], sees: [...(f.week ? [`cism_week:${f.week.key}`] : []), ...(f.saved ?? []).filter((x) => ev.has(x.record)).map((x) => `effect:${x.key}`)] };
  },
  fixtures: {
    ok: base,
    refused: { ...base, facts: { week: { ...week, props: { ...week.props, fields: [{ ...pace, evidence: [] }] } } }, stops: ["evidence_missing"], ends: "refused" },
    drift: { ...base, edits: { texts: { i_1: "On plan" } }, ends: "refused" },
    unverified: { ...base, ends: "uncertain" },
  },
});
