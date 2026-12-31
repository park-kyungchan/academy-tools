/**
 * Logic and plain typed view model for the weekly report (`cism`, R60 to R64 of jobs.md).
 * All decisions, edits, evidence handling, and press actions live here; `screen/jobs/cism.ts` only draws.
 */
import type { Board } from "../../../contract/messages/api.ts";
import { addDays } from "../../../contract/rules.ts";
import { ASKS_FOR_PUPILS, NARRATIVES, withName } from "../../../contract/job/kinds/cism.ts";
import type { OpenJob } from "../../job.ts";
import type { Line } from "../../words.ts";

/** The eight headings of the academy's form as it names them (read on 2026-12-25), for a week whose own names could not be read. */
const FORM: Readonly<Record<string, Line>> = {
  i_1: ["Pupils to praise", "칭찬 대상 학생"],
  i_2: ["Finished the term / certification score", "학기진도 완료 학생 / 인증평가 점수"],
  s_1: ["How new pupils settle in", "신입생 적응정도"],
  s_2: ["Help for pupils who fall behind", "학습부진아 지도"],
  s_3: ["Pupils to note", "특이사항 학생"],
  s_4: ["From talks with parents", "학부모상담 특이사항"],
  m_1: ["Events of the month", "월별행사, 이벤트"],
  m_2: ["School exams and holiday classes", "내신대비·방학특강 준비사항"],
};

export const CISM_WORDS: Readonly<Record<string, Line>> = {
  "cism.title_week": ["Week of {day}", "{day} 주간보고"],
  "cism.open_text": ["Open text", "열린 글"],
  "cism.stands_there": ["On the LMS now", "지금 LMS에 있는 내용"],
  "cism.last_week": ["Last week", "지난주"],
  "cism.take_last_week": ["Use {v}", "{v} 사용"],
  "cism.last_week_pale": ["Last week: {v}", "지난주: {v}"],
  "cism.empty_numbers_n": ["Left empty: {n}", "비워 둔 숫자: {n}칸"],
  "cism.number_locked": ["Red: Already filled on the LMS. It cannot be changed here.", "빨간 숫자는 이미 LMS에 있어 여기서 바꿀 수 없습니다."],
  "cism.number_empty": ["Empty", "비어 있음"],
  "cism.number_input": ["Other value (0–100)", "다른 값 (0~100)"],
  "cism.number_apply": ["Set", "적용"],
  "cism.number_bad": ["Enter a number from 0 to 100.", "0에서 100 사이 숫자를 넣어 주세요."],
  "cism.mode_1": ["Low", "하"],
  "cism.mode_2": ["Mid", "중"],
  "cism.mode_3": ["High", "상"],
  "cism.place_in": ["Put in {name}", "{name}에 넣기"],
  "cism.unplace": ["Take out of the text", "글에서 빼기"],
  "cism.no_lines": ["No saved lesson lines yet this week.", "이번 주 저장된 수업 문장이 아직 없습니다."],
  "cism.no_missing": ["Every scheduled record is here.", "예정된 수업일지가 모두 있습니다."],
  "cism.read_record": ["Read from LMS", "LMS에서 읽기"],
  "cism.reading_record": ["Reading from LMS...", "LMS에서 읽는 중..."],
  "cism.read_record_failed": ["Could not read this record from the LMS.", "LMS에서 이 일지를 읽지 못했습니다."],
  "cism.read_record_empty": ["No saved text was found on the LMS for this day.", "이 날짜에 LMS에 저장된 일지가 없습니다."],
  "cism.layer_on": ["Included", "포함됨"],
  "cism.layer_off": ["Taken out", "뺌"],
  "cism.layer_toggle_out": ["Take out {day}", "{day} 빼기"],
  "cism.layer_toggle_in": ["Bring back {day}", "{day} 다시 넣기"],
  "cism.source_his_word": ["Your word", "선생님 직접 입력"],
  "cism.source_n": ["From {n} records", "일지 {n}건에서"],
  "cism.clear_number": ["As before", "고치기 전으로"],
  "cism.number_fix": ["Correct this number: {name}", "숫자를 고쳐 주세요: {name}"],
  "cism.mine_not_kept": ["Mine: {v}", "내 숫자 {v}"],
  "cism.drop_mine": ["Let mine go", "내 것 지우기"],
  "cism.leave_sure": ["Press again to put it aside", "한 번 더 누르면 안 냄"],
  "cism.move_in": ["Move here: {name}", "여기로 옮기기: {name}"],
  "cism.live_unreadable": ["This week could not be read from the LMS.", "이번 주 보고를 LMS에서 읽지 못했습니다."],
  "cism.prev_unreadable": ["Last week could not be read from the LMS. Its numbers are not shown.", "지난주 보고를 LMS에서 읽지 못해 지난주 숫자가 보이지 않습니다."],
  "cism.no_changes_to_save": ["Nothing changed to save yet.", "아직 저장할 바뀐 내용이 없습니다."],
  "cism.evidence_needed": ["Every sentence or number needs a source before saving.", "모든 문장과 숫자에는 출처가 있어야 저장됩니다."],
  "cism.save_preview": ["Ready to save", "저장할 내용"],
  "cism.open_marker": ["Open", "열림"],
  ...Object.fromEntries(Object.entries(FORM).map(([k, line]) => [`cism.narrative_${k}`, line])),
  "cism.week_of": ["Week of {day}", "{day} 주"],
  "cism.weeks_wait": ["{n} more weeks wait", "안 낸 주 {n}개 더"],
  "cism.next_week": ["Week of {day}", "{day} 주"],
  "cism.sum_save": ["To save: {n}", "저장할 칸 {n}"],
  "cism.sum_empty": ["Numbers left empty: {n}", "비워 둔 숫자 {n}"],
  "cism.sum_free": ["Sentences left over: {n}", "안 쓴 문장 {n}"],
  "cism.there_counts": ["{t} texts, {n} numbers", "글 {t}칸, 숫자 {n}칸"],
  "cism.put_here": ["Sentences go here", "여기에 넣는 중"],
  "cism.goes_to": ["Press a sentence: it goes to", "문장을 누르면 들어가는 칸"],
  "cism.pick_field": ["Press a heading, then its sentences", "넣을 칸을 먼저 누르세요"],
  "cism.write_self": ["Write", "직접 쓰기"],
  "cism.rewrite": ["Change the words", "글 고치기"],
  "cism.written": ["Done writing", "다 썼음"],
  "cism.all_out": ["Take all out", "모두 빼기"],
  "cism.no_names": ["The names in the margin are not saved.", "옆의 이름은 저장되지 않습니다."],
  "cism.with_names": ["Write the names too", "학생 이름도 적기"],
  "cism.names_on": ["Names are written", "이름 적었음"],
  "cism.as_last_week": ["Laid here first, for a word of this heading: {n}", "제목의 말이 들어 있어 먼저 놓은 문장 {n}"],
  "cism.write_here": ["Write, or press a sentence", "직접 쓰거나 문장을 누르세요"],
  "cism.own_line": ["written by you", "직접 씀"],
  "cism.gone": ["Taken off the LMS text", "LMS 글에서 지워짐"],
  "cism.on_lms": ["on the LMS", "LMS에 있음"],
  "cism.sources": ["Rests on: {who}", "근거: {who}"],
  "cism.all_pupils": ["All", "모두"],
  "cism.pupil_before": ["Back to {name}", "앞으로: {name}"],
  "cism.none_free": ["Every sentence has its place.", "남은 문장이 없습니다."],
  "cism.none_free_here": ["No sentence left of {name}.", "{name} 문장은 다 썼습니다."],
  "cism.read_all": ["Read all {n}", "{n}건 모두 읽기"],
  "cism.read_again": ["Look again", "다시 읽기"],
  "cism.still_reading": ["Still reading", "아직 읽는 중"],
  "cism.nothing_there": ["Nothing on the LMS", "LMS에도 없음"],
  "cism.not_read_short": ["Could not read", "못 읽었음"],
  "cism.no_record_day": ["no record here", "일지 없음"],
  "cism.days_out": ["Records: a press takes a day out", "일지: 누르면 그날 문장이 빠집니다"],
  "cism.day_is_out": ["out", "뺐음"],
  "cism.ring_how": ["Faint ring: last week. Press a number to ring it, again to undo.", "흐린 동그라미는 지난주. 누르면 적히고, 다시 누르면 지워집니다."],
  "cism.final": ["A number that is saved cannot be changed here any more.", "저장한 숫자는 여기서 다시 바꿀 수 없습니다."],
  "cism.other_value": ["Other", "다른 값"],
  "cism.drift_mine": ["Mine", "내가 쓴 것"],
  "cism.drift_there": ["On the LMS now", "지금 LMS에 있는 것"],
  "cism.drift_say": ["Somebody changed the LMS meanwhile. Nothing was saved.", "그사이 LMS가 바뀌어 저장하지 않았습니다."],
  "cism.drift_only_there": ["Only on the LMS, stays as it is: {what}", "LMS에만 있고 그대로 두는 칸: {what}"],
  // The question of the frame names a field by its own code.
  ...FORM,
};

export const SCORE_PRESETS = ["100", "90", "80", "70", "60"] as const;
export const MODE_PRESETS = ["1", "2", "3"] as const;

export interface CismMeta {
  week: string;
  weekState: string;
  hasLive: boolean;
  hasPrevious: boolean;
  liveRefused: string | null;
  previousRefused: string | null;
  liveHasContent: boolean;
}
export interface CismNarrative {
  field: string;
  label: string;
  before: string;
  previous: string;
  text: string;
  evidence: string[];
  hisWord: boolean;
}
export interface CismNumber {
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
  /** What he had entered before the LMS got another number there; it is not sent. */
  mine?: string;
}
export interface CismLine {
  id: string;
  student: string;
  studentName: string;
  day: string;
  evidence: string;
  text: string;
  part: "progress" | "lesson_memo";
  target: string;
}
export interface CismLayer {
  day: string;
  lineCount: number;
  pupils: string[];
  excluded: boolean;
}
export interface CismMissing {
  student: string;
  studentName: string;
  lms: string;
  day: string;
  object: string;
  reading: boolean;
  readState: "idle" | "reading" | "empty" | "failed";
  error: string | null;
}
export interface CismChangeView {
  field: string;
  label: string;
  before: string;
  after: string;
  evidenceLabels: string[];
}

export interface CismModel {
  loaded: boolean;
  week: string;
  teacher: string;
  weekObject: string;
  held: string;
  meta: CismMeta;
  openNarrative: string;
  openNarrativeLabel: string;
  narratives: CismNarrative[];
  numbers: CismNumber[];
  lines: CismLine[];
  unplaced: CismLine[];
  layers: CismLayer[];
  missing: CismMissing[];
  readErrors: Record<string, string>;
  emptyNumbers: number;
  liveUnreadable: boolean;
  prevUnreadable: boolean;
  alreadyThere: boolean;
  saysMissing: string;
  saysEmptyNumbers: string;
  changes: CismChangeView[];
  totalBlocks: number;
  blockIndexes: {
    meta: number;
    narratives: number;
    numbers: number;
    layers: number;
    lines: number;
    missing: number;
    changesStart: number;
  };
  invalidNumberError: Record<string, string>;
}

const isHex64 = (s: string): boolean => /^[0-9a-f]{64}$/.test(s);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function parseJsonLines<T>(job: OpenJob, word: string): T[] {
  const blocks = job.shown?.view.pages.flatMap((p) => p.blocks) ?? [];
  const block = blocks.find((b) => b.is === "list" && b.word === word);
  if (!block || block.is !== "list") return [];
  const out: T[] = [];
  for (const ln of block.lines) {
    if (!ln.key) continue;
    try {
      out.push(JSON.parse(ln.key) as T);
    } catch {
      // skip malformed metadata line
    }
  }
  return out;
}

/** Picks the Monday (`YYYY-MM-DD`) of the week containing `day`. */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return day;
  const offset = (d.getUTCDay() + 6) % 7;
  return addDays(day, -offset);
}

/** Oldest unfinished week that is not left out (R60). */
export function oldestOpenWeek(
  unfinished: Board["unfinished"],
  isLeft: (object: string) => boolean,
): { teacher: string; week: string } | null {
  const weeks = unfinished
    .filter((u) => u.what === "week" && !isLeft(u.object))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const first = weeks[0];
  if (!first) return null;
  const cut = first.object.indexOf("|");
  return {
    teacher: cut > 0 ? first.object.slice(0, cut) : "",
    week: first.day,
  };
}

/** Human label for a narrative code when the LMS did not supply one. Never returns a 64-hex ref. */
export function narrativeFallbackLabel(job: OpenJob, field: string): string {
  const key = `cism.narrative_${field}`;
  return key in CISM_WORDS ? job.desk.word(key) : job.desk.word("cism");
}

/** Human label for a number/mode value. */
export function formatNumberValue(job: OpenJob, kind: string, value: string): string {
  if (value === "" || (kind === "class_mode" && value === "0")) return job.desk.word("cism.number_empty");
  if (kind === "class_mode" && /^[123]$/.test(value)) return job.desk.word(`cism.mode_${value}`);
  return value;
}

/** Formats an evidence key (`<student>|<day>` or `his_word:<week>`) for a teacher to read. */
export function evidenceLabel(ev: string, pupilNames: ReadonlyMap<string, string>, job: OpenJob): string {
  if (ev.startsWith("his_word:")) return job.desk.word("cism.source_his_word");
  const cut = ev.indexOf("|");
  if (cut > 0) {
    const stu = ev.slice(0, cut);
    const day = ev.slice(cut + 1);
    const name = pupilNames.get(stu) ?? job.desk.nameOf(stu);
    return name ? `${name} · ${day}` : day;
  }
  return job.desk.word("cism.source_his_word");
}

const isValidScore = (v: string): boolean => /^\d{1,3}(?:\.\d{1,2})?$/.test(v) && Number(v) <= 100;

export function cismModel(job: OpenJob): CismModel {
  const w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill);
  const teacher = str(job.input["teacher"]);
  const week = str(job.input["week"]) || mondayOf(job.desk.board?.day ?? "");
  // The service knows the teacher by the login; the page names the object that the service named.
  const named = Object.keys(job.answer?.saw ?? {}).find((o) => o.startsWith("cism_week:") && o.endsWith(`|${week}`));
  const weekObject = named ?? (teacher && week ? `cism_week:${teacher}|${week}` : "");
  const held = weekObject ? job.held(weekObject) : "";
  const today = job.desk.board?.day ?? "";
  const loaded = job.answer !== undefined && job.answer.code !== "reading";

  const blocks = job.shown?.view.pages.flatMap((p) => p.blocks) ?? [];
  const metaList = parseJsonLines<CismMeta>(job, "cism.meta");
  const meta: CismMeta = metaList[0] ?? {
    week,
    weekState: "",
    hasLive: false,
    hasPrevious: false,
    liveRefused: null,
    previousRefused: null,
    liveHasContent: false,
  };

  const rawNarratives = parseJsonLines<CismNarrative>(job, "cism.narratives");
  const narratives: CismNarrative[] = rawNarratives.length > 0
    ? rawNarratives.map((n) => ({ ...n, label: n.label && n.label !== n.field && !isHex64(n.label) ? n.label : narrativeFallbackLabel(job, n.field) }))
    : NARRATIVES.map((fn) => ({ field: fn, label: narrativeFallbackLabel(job, fn), before: "", previous: "", text: "", evidence: [], hisWord: false }));

  // What he pressed stands there at once, before the draft comes back.
  const pressed = (job.edits["numbers"] as Record<string, string> | undefined) ?? {};
  const numbers = parseJsonLines<CismNumber>(job, "cism.numbers").map((n) => ({
    ...n,
    value: !n.locked && Object.hasOwn(pressed, n.field) ? pressed[n.field]! : n.value,
    ...(n.locked && (pressed[n.field] ?? "") !== "" && pressed[n.field] !== n.before ? { mine: pressed[n.field]! } : {}),
    label: isHex64(n.label) || n.label === "" ? w(n.kind === "class_mode" ? "cism.mode_2" : "cism.numbers") : n.label,
  }));

  const excludedDays = new Set(Array.isArray(job.edits["excluded_days"]) ? (job.edits["excluded_days"] as string[]) : []);
  const placedEdits = (job.edits["placed"] as Record<string, string> | undefined) ?? {};
  const lines = parseJsonLines<CismLine>(job, "cism.lines").map((ln) => ({
    ...ln,
    target: Object.hasOwn(placedEdits, ln.id) ? placedEdits[ln.id]! : ln.target,
  }));
  const unplaced = lines.filter((ln) => ln.target === "" && !excludedDays.has(ln.day));

  const layers = parseJsonLines<Omit<CismLayer, "excluded">>(job, "cism.layers").map((l) => ({
    ...l,
    excluded: excludedDays.has(l.day),
  }));

  const readErrors: Record<string, string> = {};
  const rawMissing = parseJsonLines<Omit<CismMissing, "reading" | "readState" | "error">>(job, "cism.missing")
    .filter((m) => today === "" || m.day <= today);
  const missing: CismMissing[] = rawMissing.map((m) => {
    const err = job.typed.get(`readerr:${m.object}`) ?? null;
    const rawState = job.typed.get(`readstate:${m.object}`);
    const inFlight = job.typed.get(`read:${m.object}`) === "in_flight";
    const readState: CismMissing["readState"] = inFlight || rawState === "reading"
      ? "reading"
      : rawState === "empty"
        ? "empty"
        : rawState === "failed"
          ? "failed"
          : err
            ? "failed"
            : "idle";
    if (err) readErrors[m.object] = err;
    return { ...m, reading: readState === "reading", readState, error: err };
  });

  const pupilNames = new Map<string, string>();
  for (const ln of lines) pupilNames.set(ln.student, ln.studentName);
  for (const m of missing) pupilNames.set(m.student, m.studentName);

  const openPicked = job.typed.get("open_narrative") ?? "";
  const openNarrative = narratives.some((n) => n.field === openPicked) ? openPicked : narratives[0]!.field;
  const openNarrativeLabel = narratives.find((n) => n.field === openNarrative)?.label ?? narrativeFallbackLabel(job, openNarrative);

  const rawChanges = ((job.answer?.content?.["changes"] as { field: string; before: string; after: string; evidence: string[] }[] | undefined) ?? []);
  const labelForField = (fieldId: string): string => {
    const n = narratives.find((x) => x.field === fieldId);
    if (n) return n.label;
    const num = numbers.find((x) => x.field === fieldId);
    if (num) return num.label;
    return isHex64(fieldId) ? w("cism.numbers") : narrativeFallbackLabel(job, fieldId);
  };
  const changes: CismChangeView[] = rawChanges.map((c) => ({
    field: c.field,
    label: labelForField(c.field),
    before: c.before,
    after: c.after,
    evidenceLabels: [...new Set(c.evidence.map((ev) => evidenceLabel(ev, pupilNames, job)))],
  }));

  const emptyNumbers = numbers.filter((n) => !n.locked && n.value === "").length;
  const invalidNumberError: Record<string, string> = {};
  for (const num of numbers) {
    const err = job.typed.get(`numerr:${num.field}`);
    if (err) invalidNumberError[num.field] = err;
  }

  const indexOfWord = (word: string): number => blocks.findIndex((b) => b.word === word);
  const firstCompare = blocks.findIndex((b) => b.is === "compare");
  const liveUnreadable = meta.liveRefused !== null;
  const prevUnreadable = meta.previousRefused !== null;
  const alreadyThere = meta.liveHasContent && rawChanges.length === 0;

  return {
    loaded,
    week,
    teacher,
    weekObject,
    held,
    meta,
    openNarrative,
    openNarrativeLabel,
    narratives,
    numbers,
    lines,
    unplaced,
    layers,
    missing,
    readErrors,
    emptyNumbers,
    liveUnreadable,
    prevUnreadable,
    alreadyThere,
    saysMissing: w("no_record_here", { n: missing.length }),
    saysEmptyNumbers: w("cism.empty_numbers_n", { n: emptyNumbers }),
    changes,
    totalBlocks: blocks.length,
    blockIndexes: {
      meta: Math.max(0, indexOfWord("cism.meta")),
      narratives: Math.max(0, indexOfWord("cism.narratives")),
      numbers: Math.max(0, indexOfWord("cism.numbers")),
      layers: Math.max(0, indexOfWord("cism.layers")),
      lines: Math.max(0, indexOfWord("cism.lines")),
      missing: Math.max(0, indexOfWord("cism.missing")),
      changesStart: firstCompare >= 0 ? firstCompare : Math.max(0, blocks.length - 1),
    },
    invalidNumberError,
  };
}

/** The five numbers printed for a field, high to low, on the scale that last week's numbers of this kind had; last week's own is always one. */
export function scaleOf(m: CismModel, num: CismNumber): string[] {
  const all = m.numbers.filter((n) => n.kind === num.kind).flatMap((n) => [n.previous, n.before]).filter((v) => v !== "").map(Number).filter(Number.isFinite), top = Math.max(0, ...all);
  const scale = top > 0 && top <= 5 ? ["5", "4", "3", "2", "1"] : top > 0 && top <= 10 ? ["10", "9", "8", "7", "6"] : [...SCORE_PRESETS];
  // What he typed or took stands among them too; the number farthest from it makes room.
  for (const v of new Set([num.previous, num.value])) {
    if (v === "" || !Number.isFinite(Number(v)) || scale.includes(v)) continue;
    const keep = new Set([num.previous, num.value]), far = scale.filter((x) => !keep.has(x)).sort((a, b) => Math.abs(Number(b) - Number(v)) - Math.abs(Number(a) - Number(v)))[0];
    if (far !== undefined) scale.splice(scale.indexOf(far), 1);
    scale.push(v);
  }
  return scale.sort((a, b) => Number(b) - Number(a));
}

// ---- Actions (called by Face and draw) ----------------------------------------------------------------------

export function selectOpenNarrative(job: OpenJob, field: string): void {
  if (!NARRATIVES.includes(field)) return;
  job.typed.set("open_narrative", field);
  job.desk.touch();
}

export function editNarrativeText(job: OpenJob, field: string, text: string): void {
  const m = cismModel(job);
  const current = m.narratives.find((n) => n.field === field);
  const prevTexts = (job.edits["texts"] as Record<string, string> | undefined) ?? {};
  const prevEvidence = (job.edits["evidence"] as Record<string, string[]> | undefined) ?? {};
  const prevHisWords = { ...((job.edits["his_words"] as Record<string, boolean> | undefined) ?? {}) };
  const baseEv = [...new Set(prevEvidence[field] ?? current?.evidence ?? [])];
  if (text.trim() === "") delete prevHisWords[field];
  else prevHisWords[field] = true;
  // Never fabricate `his_word` into `edits.evidence`; mark only this field in `his_words`.
  job.set({
    texts: { ...prevTexts, [field]: text },
    ...(baseEv.length > 0 ? { evidence: { ...prevEvidence, [field]: baseEv } } : {}),
    his_words: prevHisWords,
  }, true);
}

// ---- What lies where -------------------------------------------------------------------------------------------

/** One line of a text as it will stand there: a sentence of a record, what the LMS has already, or words of his own. */
export interface CismPart { is: "line" | "there" | "own"; text: string; line?: CismLine; /** The name of the pupil is part of the text. */ named?: boolean; /** Placed by the names of last week, not by him. */ guessed?: boolean }
export interface CismLaid { /** What will stand there: an emptied text is not sent, so what the LMS has stays. */ texts: Record<string, string>; parts: Record<string, CismPart[]>; gone: Record<string, string[]>; free: CismLine[]; out: CismLine[] }

const textsOf = (job: OpenJob): Record<string, string> => (job.edits["texts"] as Record<string, string> | undefined) ?? {};
const evidenceOf = (job: OpenJob): Record<string, string[]> => (job.edits["evidence"] as Record<string, string[]> | undefined) ?? {};
const linesOf = (text: string): string[] => text.split("\n").filter((t) => t.trim() !== "");

/**
 * Reads the texts themselves, never the list of placements: a sentence lies in a text only when that text holds it, so nothing is shown as
 * written that would not be saved, and none that is there is offered a second time.
 */
export function laidOut(job: OpenJob, m: CismModel): CismLaid {
  const own = textsOf(job), ownEv = evidenceOf(job), by = (job.edits["placed"] as Record<string, string> | undefined) ?? {}, used = new Set<string>();
  const parts: Record<string, CismPart[]> = {}, gone: Record<string, string[]> = {}, texts: Record<string, string> = {};
  const out = new Set(m.layers.filter((l) => l.excluded).map((l) => l.day));
  for (const n of m.narratives) {
    const text = (Object.hasOwn(own, n.field) ? own[n.field]! : n.text) || n.before, ev = new Set([...(ownEv[n.field] ?? n.evidence)]), there = linesOf(n.before);
    texts[n.field] = text;
    const find = (t: string): { line: CismLine; named: boolean } | null => {
      const fits = (ln: CismLine): boolean => !used.has(ln.id) && (ln.text === t || withName(ln) === t), line = m.lines.find((ln) => fits(ln) && !out.has(ln.day) && ln.target === n.field) ?? m.lines.find((ln) => fits(ln) && !out.has(ln.day) && ev.has(ln.evidence)) ?? m.lines.find((ln) => fits(ln) && ev.has(ln.evidence));
      return line ? { line, named: line.text !== t } : null;
    };
    parts[n.field] = linesOf(text).map((t): CismPart => {
      const at = there.indexOf(t), found = find(t);
      if (found) used.add(found.line.id);
      if (at >= 0) { there.splice(at, 1); return { is: "there", text: t }; }
      return found ? { is: "line", text: t, line: found.line, named: found.named, guessed: !Object.hasOwn(by, found.line.id) } : { is: "own", text: t };
    });
    gone[n.field] = there;
  }
  const rest = m.lines.filter((ln) => !used.has(ln.id));
  return { parts, gone, texts, free: rest.filter((ln) => !out.has(ln.day)), out: rest.filter((ln) => out.has(ln.day)) };
}

/** The texts and their evidence as edits: what is written down is exactly what he sees, also when the week was kept before. */
class Hand {
  readonly m: CismModel; readonly laid: CismLaid; readonly texts: Record<string, string>; readonly evidence: Record<string, string[]>; readonly placed: Record<string, string>;
  constructor(readonly job: OpenJob) {
    this.m = cismModel(job); this.laid = laidOut(job, this.m);
    this.texts = { ...textsOf(job) }; this.evidence = { ...evidenceOf(job) }; this.placed = { ...((job.edits["placed"] as Record<string, string> | undefined) ?? {}) };
  }
  #evidence(field: string): string[] { return this.evidence[field] ?? this.m.narratives.find((n) => n.field === field)?.evidence ?? []; }
  where(id: string): string { return Object.keys(this.laid.parts).find((f) => this.laid.parts[f]!.some((p) => p.line?.id === id)) ?? ""; }
  /** His key decides; without it the sentences that lie there, and for the first one the heading: where it asks for pupils the name is written. */
  #named(field: string): boolean { const said = this.job.typed.get(`names:${field}`), lie = (this.laid.parts[field] ?? []).filter((p) => p.line); return said ? said === "on" : lie.length > 0 ? lie.some((p) => p.named) : ASKS_FOR_PUPILS.includes(field); }
  add(line: CismLine, field: string, named = this.#named(field)): void {
    const was = this.texts[field] || this.laid.texts[field] || "", evidence = [...new Set([...this.#evidence(field), line.evidence])];
    this.texts[field] = was === "" ? (named ? withName(line) : line.text) : `${was}\n${named ? withName(line) : line.text}`; this.evidence[field] = evidence;
  }
  /** Takes sentences out of a text, and with the last one of a record its evidence, unless words of his own may rest on it. */
  drop(field: string, ids: ReadonlySet<string>): void {
    const parts = this.laid.parts[field] ?? [], gone = parts.filter((p) => p.line && ids.has(p.line.id)), rest = parts.filter((p) => !gone.includes(p));
    if (gone.length === 0) return;
    const still = new Set(rest.flatMap((p) => (p.line ? [p.line.evidence] : []))), lost = new Set(gone.map((p) => p.line!.evidence).filter((e) => !still.has(e))), left = this.#evidence(field).filter((e) => !lost.has(e));
    this.texts[field] = rest.map((p) => p.text).join("\n");
    this.evidence[field] = left.length === 0 && rest.some((p) => p.is === "own") ? this.#evidence(field) : left;
  }
  give(more: Record<string, unknown> = {}): void { this.job.set({ placed: this.placed, texts: this.texts, evidence: this.evidence, ...more }); }
}

/** Puts a sentence into a text, or with "" takes it out again, from whichever text it lies in. Words of his own stay. */
export function placeLine(job: OpenJob, lineId: string, targetField: string): void {
  const d = new Hand(job), line = d.m.lines.find((l) => l.id === lineId);
  if (!line || (targetField !== "" && !NARRATIVES.includes(targetField))) return;
  const from = d.where(lineId);
  if (from !== "" && from === targetField) return;
  if (from !== "") d.drop(from, new Set([lineId]));
  if (targetField !== "") d.add(line, targetField);
  d.placed[lineId] = targetField;
  d.give();
}

/** Takes every sentence of the records out of one text; what the LMS has and what he wrote himself stay. */
export function clearLines(job: OpenJob, field: string): void {
  const d = new Hand(job), ids = (d.laid.parts[field] ?? []).flatMap((p) => (p.line ? [p.line.id] : []));
  if (ids.length === 0) return;
  d.drop(field, new Set(ids));
  for (const id of ids) d.placed[id] = "";
  d.give();
}

/** Writes the pupil's name before each sentence of one text, or takes the names away again. */
export function nameLines(job: OpenJob, field: string, on: boolean): void {
  const d = new Hand(job), parts = d.laid.parts[field] ?? [];
  if (!parts.some((p) => p.line)) return;
  job.typed.set(`names:${field}`, on ? "on" : "off");
  d.texts[field] = parts.map((p) => (p.line ? (on ? withName(p.line) : p.line.text) : p.text)).join("\n");
  d.evidence[field] = [...(d.evidence[field] ?? d.m.narratives.find((n) => n.field === field)?.evidence ?? [])];
  for (const p of parts) if (p.line) d.placed[p.line.id] = field;
  d.give();
}

/** Toggles any day layer out or back in (R64): its sentences and their evidence leave the texts, and come back to where they lay. */
export function toggleDayLayer(job: OpenJob, day: string): void {
  const d = new Hand(job), prev = Array.isArray(job.edits["excluded_days"]) ? (job.edits["excluded_days"] as string[]) : [];
  if (prev.includes(day)) {
    for (const ln of d.laid.out) if (ln.day === day && ln.target !== "") d.add(ln, ln.target);
    d.give({ excluded_days: prev.filter((x) => x !== day) });
    return;
  }
  for (const [field, parts] of Object.entries(d.laid.parts)) d.drop(field, new Set(parts.flatMap((p) => (p.line?.day === day ? [p.line.id] : []))));
  d.give({ excluded_days: [...prev, day] });
}

const okNumber = (kind: string, v: string): boolean => (kind === "class_mode" ? /^[123]$/.test(v) : isValidScore(v));
/** The first open box whose number cannot be saved. While there is one Save rests, for the box would show what is not sent. */
export function badNumber(job: OpenJob, m: CismModel): CismNumber | undefined {
  return m.numbers.find((n) => { const v = (job.typed.get(`num:${n.field}`) ?? "").trim(); return !n.locked && v !== "" && !okNumber(n.kind, v); });
}
function keepNumber(job: OpenJob, m: CismModel, field: string, v: string, typing = false): void {
  const numbers = { ...((job.edits["numbers"] as Record<string, string> | undefined) ?? {}), [field]: v }, evidence = { ...evidenceOf(job) };
  // Said as empty, not forgotten: else the value of a week that was kept before would come back.
  if (v === "") delete evidence[field]; else evidence[field] = [`his_word:${m.week}`];
  job.set({ numbers, evidence }, typing);
}
/** Opens the box with what is entered: from now on it shows what will be saved. */
export function openNumber(job: OpenJob, field: string): void {
  const n = cismModel(job).numbers.find((x) => x.field === field);
  if (!n || n.locked || job.typed.has(`num:${field}`)) return;
  job.typed.set(`num:${field}`, n.value); job.typed.set(`numwas:${field}`, n.value);
  job.desk.touch();
}
/** Each letter counts at once: a number that can be saved is entered, of any other nothing goes out, neither it nor the one before it. */
export function typeNumber(job: OpenJob, field: string, typed: string): void {
  const m = cismModel(job), n = m.numbers.find((x) => x.field === field), v = typed.trim();
  if (!n || n.locked) return;
  const ok = v === "" || okNumber(n.kind, v);
  job.typed.set(`num:${field}`, typed);
  if (ok) job.typed.delete(`numerr:${field}`); else job.typed.set(`numerr:${field}`, job.desk.word("cism.number_bad"));
  keepNumber(job, m, field, ok ? v : "", true);
}
/** Enters what the box holds now, not what was drawn last: Enter comes faster than the next drawing. A box already closed enters nothing. */
export function enterNumber(job: OpenJob, field: string): void { const typed = job.typed.get(`num:${field}`); if (typed !== undefined) setNumberValue(job, field, typed); }
/** Closes the box and gives back what was entered before it was opened. */
export function backNumber(job: OpenJob, field: string): void {
  if (!job.typed.has(`num:${field}`)) return;
  const m = cismModel(job), was = job.typed.get(`numwas:${field}`) ?? "";
  for (const k of ["num", "numwas", "numerr"]) job.typed.delete(`${k}:${field}`);
  keepNumber(job, m, field, was);
}
/** The LMS has a number there by now: his own is let go, for a filled one is never written over (R62). */
export function dropNumber(job: OpenJob, field: string): void { keepNumber(job, cismModel(job), field, ""); }

/** Sets a number or class_mode field with `his_word:<week>` evidence (R62, R64). Never touches locked fields. */
export function setNumberValue(job: OpenJob, field: string, value: string): void {
  const m = cismModel(job);
  const num = m.numbers.find((n) => n.field === field);
  if (!num || num.locked) return;
  const trimmed = value.trim();
  if (trimmed !== "" && !okNumber(num.kind, trimmed)) { job.typed.set(`numerr:${field}`, job.desk.word("cism.number_bad")); job.desk.touch(); return; }
  for (const k of ["num", "numwas", "numerr"]) job.typed.delete(`${k}:${field}`);
  keepNumber(job, m, field, trimmed);
}

/** Reads a missing pupil's saved record from the LMS via `daily_record` and keeps it with `keep_there` (R60). */
export async function readMissingRecord(job: OpenJob, student: string, day: string): Promise<void> {
  const object = `${student}|${day}`;
  if (job.typed.get(`read:${object}`) === "in_flight" || job.held(`lesson_record:${object}`) !== "") return;
  job.typed.set(`read:${object}`, "in_flight");
  job.typed.set(`readstate:${object}`, "reading");
  job.typed.delete(`readerr:${object}`);
  job.desk.touch();
  try {
    const shown = await job.desk.transport.job("daily_record", {
      input: { student, day, first_day: false },
      edits: {},
      size: job.desk.kind,
    });
    const base = shown.answer?.base ?? "";
    const code = shown.answer?.code ?? "";
    if (code === "reading") {
      // Still reading in the background: never report "not there" or "could not read".
      job.typed.set(`readstate:${object}`, "reading");
      job.typed.delete(`readerr:${object}`);
    } else if (code === "no_record_on_date" || (code === "" && base === "")) {
      job.typed.set(`readstate:${object}`, "empty");
      job.typed.set(`readerr:${object}`, job.desk.word("cism.read_record_empty"));
    } else if (code !== "" || !/^[0-9a-f]{64}$/.test(base)) {
      job.typed.set(`readstate:${object}`, "failed");
      job.typed.set(`readerr:${object}`, job.desk.word("cism.read_record_failed"));
    } else {
      job.typed.delete(`readstate:${object}`);
      job.typed.delete(`readerr:${object}`);
      job.give(
        { do: "keep_there", what: "lesson_record", object, digest: base, saw: { [`lesson_record:${object}`]: "" } },
        undefined,
        undefined,
        [],
      );
    }
  } catch {
    job.typed.set(`readstate:${object}`, "failed");
    job.typed.set(`readerr:${object}`, job.desk.word("cism.read_record_failed"));
  } finally {
    job.typed.delete(`read:${object}`);
    job.desk.touch();
  }
}

/** Reads until the LMS has answered: a reading there takes longer than one question, and he has pressed only once (R60). */
export async function readUntilKnown(job: OpenJob, student: string, day: string, pause = 1500, most = 20): Promise<void> {
  const object = `${student}|${day}`, asks = `asks:${object}`;
  if (job.typed.get(asks)) return;
  job.typed.set(asks, "yes");
  try {
    for (let n = 0; n < most; n++) {
      await readMissingRecord(job, student, day);
      if (job.typed.get(`readstate:${object}`) !== "reading" || job.desk.sheet?.is !== "job" || job.desk.sheet.job !== job) return;
      await new Promise((r) => setTimeout(r, pause));
    }
  } finally { job.typed.delete(asks); job.desk.touch(); }
}
/** All that are missing, one after the other: the LMS takes one question at a time. */
export async function readAllMissing(job: OpenJob): Promise<void> {
  for (const m of cismModel(job).missing) if (m.readState !== "empty") await readUntilKnown(job, m.student, m.day);
}

/** Saves the week draft (`write_cism`) first, then approves (`approve_text`) only if the draft is still what he saw (R63). */
export function saveCismWeek(job: OpenJob): void {
  const m = cismModel(job);
  if (!m.loaded || m.held !== "") return;
  const rawChanges = ((job.answer?.content?.["changes"] as { field: string; before: string; after: string; evidence: string[] }[] | undefined) ?? []);
  if (rawChanges.length === 0) return;
  // The last look before a number goes out for good: each one is what the sheet shows, or nothing goes.
  if (badNumber(job, m) || m.numbers.some((n) => !n.locked && (rawChanges.find((c) => c.field === n.field)?.after ?? "") !== n.value.trim())) { void job.ask(); return; }
  const fields = rawChanges.map((c) => {
    const narr = m.narratives.find((n) => n.field === c.field);
    const num = m.numbers.find((n) => n.field === c.field);
    return {
      field: c.field,
      before: c.before,
      proposal: narr?.previous ?? num?.previous ?? "",
      text: c.after,
      evidence: c.evidence,
    };
  });
  const weekKey = m.weekObject || `cism_week:${m.teacher}|${m.week}`;
  const sawRev = job.answer?.saw?.[weekKey] ?? "";
  job.firstThenApprove({
    do: "write_cism",
    week: m.week,
    fields,
    saw: { [weekKey]: sawRev },
  });
}
