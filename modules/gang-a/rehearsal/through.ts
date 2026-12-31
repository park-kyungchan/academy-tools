/**
 * Replays decisions through the service's own job views (`POST /api/job/<kind>`), the same call the page makes (F1e point 2).
 * Sends the `press` returned by the view with its `saw` and `decided`. A view without a press (or with a stop) is a miss with
 * that stop or code.
 *
 * Known view gaps handled transparently and reported:
 * - `contract/job/kinds/marks.ts:1148`: `mark_paper` always emits `wrong: []` (pad clicks live in `screen/views/pad.ts:31`),
 *   so explicit `wrong` (and `items_total` only when view returned fallback 1) are overlaid onto the view's press.
 * - `contract/job/kinds/lesson-steps.ts:573-574`: `keep_step` ignores `edits.step` and `edits.done` (hardcoding `"preview"`/`true`),
 *   so `step`, `done` (and optional `takes_back`) are overlaid onto the view's press.
 * - `contract/job/kinds/clinic.ts:1265`: `choose_clinic` omits `decided` (built by `screen/jobs/model/clinic.ts:690-715`),
 *   so `decided` is added when the view leaves it out.
 * - `contract/job/kinds/daily-record.ts:690`: `press()` returns `approve_text` (an effect), whereas unsaved edits go through
 *   `write_record` (`screen/jobs/model/daily-record.ts:705`), so this opens `POST /api/job/daily_record` and sends `write_record`.
 */
import { jobAnswer, type Board, type JobAnswer } from "../contract/messages/api.ts";
import { press as pressSchema, type Press, type PressName } from "../contract/messages/press.ts";
import { checkOn, dashed, inOrder, isUnit, nextHow } from "../contract/rules.ts";
import { HOMEWORK_GRADES } from "../contract/rules/propose.ts";
import { CORRECTIONS, HOMEWORK_HOWS, STEP_KINDS, type HomeworkHow, type JobKindId } from "../contract/vocabulary.ts";
import type { OpenJob } from "../screen/job.ts";
import { model as dailyRecordModel, type DailyRecordModel, type TextField } from "../screen/jobs/model/daily-record.ts";
import { addSentence as nextTimeAddSentence, seen as nextTimeSeen } from "../screen/jobs/model/next-time.ts";
import type { DayContext, PressInput } from "./presses.ts";

export type ViewPressResult =
  | { kind: "press"; press: Press; pressName: PressName; jobId: JobKindId; saw: Record<string, string>; view: JobAnswer; pressedText?: string }
  | { kind: "missing"; code: string; jobId: JobKindId }
  | { kind: "direct" };

const asRec = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const asStr = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const asStrArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const HW_HOW_SET = new Set<string>(HOMEWORK_HOWS);
const HW_GRADE_BY_LABEL: ReadonlyMap<string, string> = new Map(HOMEWORK_GRADES.map(([code, label]) => [label, code]));
const normGrade = (raw: string): string | undefined => (/^[0-5]$/.test(raw.trim()) ? raw.trim() : HW_GRADE_BY_LABEL.get(raw.trim()));

/** Returns every `how` combination reachable on the `next_time` page for a line (`screen/jobs/model/next-time.ts:218`). */
export function allowedHowsForLine(line: {
  unit: string;
  came: readonly HomeworkHow[];
  beside?: boolean | undefined;
  source?: string | undefined;
}): HomeworkHow[][] {
  const onlyPreview = line.beside === true && isUnit(line.unit) && line.source !== "open";
  const out: HomeworkHow[][] = [];
  const seen = new Set<string>();
  let cur = inOrder(line.came);
  for (let i = 0; i < 16; i++) {
    const sig = cur.join(",");
    if (seen.has(sig)) break;
    seen.add(sig);
    out.push(cur);
    cur = nextHow(line.unit, cur, onlyPreview);
  }
  return out;
}

/** Matches `asDoneLine` in `screen/jobs/model/daily-record.ts:978-982`. */
export function asDoneCarryoverLine(raw: string): string {
  if (/진행\s*중\.?$/.test(raw)) return raw.replace(/진행\s*중\.?$/, "완료");
  if (/까지\s*진행\.?$/.test(raw)) return raw.replace(/진행\.?$/, "완료");
  if (/이월(?:\s*예정)?/.test(raw)) return raw.replace(/이월(?:\s*예정)?/, "완료");
  return raw;
}

/** Matches `wholePaleLine` in `screen/jobs/model/daily-record.ts:386-391`. */
export function wholePaleClinicLine(raw: string): string {
  if (/DailyTest|데일리테스트/i.test(raw) && !/미채점|not marked/i.test(raw)) {
    return /\s*풀이$/.test(raw) ? raw.replace(/\s*풀이$/, " 미채점") : `${raw} 미채점`;
  }
  return raw;
}

/** Matches calendar notice keys (`cal:<kind>:<first>` or `cal:<kind>:<first>..<last>`) covering `day`. */
export function matchCalendarNotice(
  notices: readonly { key: string; text: string }[],
  day: string,
): { key: string; text: string }[] {
  return notices.filter((n) => {
    const m = /^cal:[^:]+:(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/.exec(n.key);
    if (!m) return false;
    const first = m[1]!;
    const last = m[2] ?? first;
    return first <= day && day <= last;
  });
}

export interface DailyRecordOfferedView {
  ok: true;
  view: JobAnswer;
  notices: { key: string; text: string }[];
  carryover: { key: string; text: string }[];
  clinics: { key: string; text: string }[];
  maybe: { key: string; text: string }[];
  attendance: string;
  progress: string;
  homework: string;
  lessonMemo: string;
}

function listLinesOf(v: JobAnswer, word: string): { key: string; text: string }[] {
  for (const page of v.view.pages) {
    for (const block of page.blocks) {
      if (block.is === "list" && block.word === word) {
        return block.lines.map((l) => ({ key: l.key ?? "", text: l.text }));
      }
    }
  }
  return [];
}

/** Matches a line by exact text or beginning (after dashing/trimming), tolerating an omitted leading `"- "`. */
export function matchesRecordLine(candidateRaw: string, queryRaw: string): boolean {
  const q = dashed(queryRaw).trim();
  if (!q || q === "-") return false;
  const c = dashed(candidateRaw).trim();
  if (!c) return false;
  const cBare = c.replace(/^-\s*/, "");
  return q.startsWith("-") ? c.startsWith(q) : c.startsWith(q) || cBare.startsWith(q);
}

export interface RecordPageSession {
  readonly edits: () => Record<string, unknown>;
  readonly typed: () => Map<string, string>;
  readonly model: () => DailyRecordModel;
  readonly press: (name: string) => boolean;
  readonly textOf: (field: TextField) => string;
  readonly codeOf: (field: "attendance" | "dailyTestAssessment" | "previousHomeworkAssessment") => string;
  readonly clone: () => RecordPageSession;
  readonly restore: (edits: Record<string, unknown>, typed: Map<string, string>) => void;
}

/** Wraps an opened `daily_record` `JobAnswer` in a minimal headless `OpenJob` so rehearsal drives `screen/jobs/model/daily-record.ts` directly. */
export function createRecordPageSession(
  view: JobAnswer,
  o: { pupilKey: string; day: string; lang?: "en" | "ko"; initialEdits?: Record<string, unknown>; initialTyped?: Map<string, string> },
): RecordPageSession {
  let edits: Record<string, unknown> = { ...(o.initialEdits ?? {}) };
  let typed = new Map<string, string>(o.initialTyped ?? [["ends.open", "yes"]]);
  const lang = o.lang ?? "ko";
  const desk = {
    settings: { language: lang },
    word: (code: string) => code,
    gateOf: () => ({ state: "open", confirmed: 0, subject: "" }),
    strays: [],
    kind: "pc",
    board: { store: "here" },
    away: () => "",
    restores: [],
    cancelLeft: () => 0,
    isLeft: () => false,
    leave: () => {},
    seeRestore: () => {},
    pupils: () => [],
    rows: () => [],
    linesOf: () => [],
    said: new Map(),
    outbox: { line: true },
    device: { online: () => true },
    effects: new Map(),
    faces: [],
    nameOf: () => "",
    touch: () => {},
    goPupil: () => {},
    openJob: () => {},
    goSection: () => {},
    take: () => {},
    show: () => {},
    say: () => {},
  };
  const job = {
    face: {
      saves: true,
      effects: [],
      leaveHere: false,
      leaveAsks: undefined,
      leaveWord: undefined,
      number: undefined,
      meanwhile: false,
      moved: () => "",
    },
    said: null,
    keptSays: false,
    leave: null,
    pupil: o.pupilKey,
    kind: "daily_record",
    about: o.pupilKey,
    confirmedSame: false,
    stopped: "",
    input: {},
    read: () => {},
    onEffect: () => {},
    subject: o.pupilKey,
    day: o.day,
    shown: { view: view.view },
    answer: view,
    get edits() { return edits; },
    set edits(next: Record<string, unknown>) { edits = next; },
    get typed() { return typed; },
    line: null,
    unkept: false,
    reading: false,
    ready: true,
    went: false,
    tap: "",
    off: () => "",
    press: () => {},
    beganOn: () => "",
    set: (patch: Record<string, unknown>) => { edits = { ...edits, ...patch }; },
    keep: () => {},
    desk,
  } as unknown as OpenJob;
  const textOf = (field: TextField): string => {
    const own = edits[field];
    if (typeof own === "string") return own;
    const c = view.content[field];
    return typeof c === "string" ? c : "";
  };
  const codeOf = (field: "attendance" | "dailyTestAssessment" | "previousHomeworkAssessment"): string => {
    const touched = (edits["touched"] as string[] | undefined) ?? [];
    const own = field === "dailyTestAssessment" && !touched.includes(field) ? undefined : edits[field];
    if (typeof own === "string") return own === "-1" ? "" : own;
    const c = view.content[field];
    return typeof c === "string" && c !== "-1" ? c : "";
  };
  return {
    edits: () => edits,
    typed: () => typed,
    model: () => dailyRecordModel(job),
    press: (name: string) => {
      const fn = dailyRecordModel(job).presses[name];
      if (!fn) return false;
      fn();
      return true;
    },
    textOf,
    codeOf,
    clone: () => createRecordPageSession(view, {
      pupilKey: o.pupilKey,
      day: o.day,
      lang,
      initialEdits: structuredClone(edits),
      initialTyped: new Map(typed),
    }),
    restore: (prevEdits: Record<string, unknown>, prevTyped: Map<string, string>) => {
      edits = structuredClone(prevEdits);
      typed = new Map(prevTyped);
    },
  };
}

function diffRemovedLines(before: RecordPageSession, after: RecordPageSession): string[] {
  const out: string[] = [];
  for (const f of ["progress", "homework", "lessonMemo"] as const) {
    const prev = before.textOf(f).split("\n").map((l) => dashed(l).trim()).filter(Boolean);
    const next = new Set(after.textOf(f).split("\n").map((l) => dashed(l).trim()).filter(Boolean));
    for (const line of prev) {
      if (!next.has(line)) out.push(line);
    }
  }
  return out;
}

/** Applies `end:havruta` (and `end:count`) using the page's own `model()` rules without copying words or `HAVRUTA_MOST`. */
export function applyHavrutaEnding(
  session: RecordPageSession,
  targetCount: number,
): { ok: true; line: string } | { ok: false; code: "ending_not_offered" } {
  const snapEdits = structuredClone(session.edits());
  const snapTyped = new Map(session.typed());
  const m = session.model();
  const hav = m.endings?.items.find((x) => x.press === "end:havruta");
  if (!m.endings || !hav || !hav.count) return { ok: false, code: "ending_not_offered" };

  if (!hav.added) {
    const seen = new Set<number>();
    let cur = Number(session.typed().get("ends.n") ?? "0");
    while (cur !== targetCount) {
      if (seen.has(cur)) {
        session.restore(snapEdits, snapTyped);
        return { ok: false, code: "ending_not_offered" };
      }
      seen.add(cur);
      session.press(hav.count.press);
      cur = Number(session.typed().get("ends.n") ?? "0");
    }
    const beforeLines = new Set(session.textOf("progress").split("\n").filter(Boolean));
    session.press("end:havruta");
    const added = session.textOf("progress").split("\n").filter((l) => l && !beforeLines.has(l)).at(-1)
      ?? `- ${session.model().endings?.items.find((x) => x.press === "end:havruta")?.text ?? hav.text}`;
    return { ok: true, line: added };
  }

  // Already added: cycle `end:count` through the page's ring to hit `targetCount` (or confirm it doesn't exist).
  const seen = new Set<number>();
  let matched = false;
  while (true) {
    session.press(hav.count.press);
    const cur = Number(session.typed().get("ends.n") ?? "0");
    if (cur === targetCount) {
      matched = true;
      break;
    }
    if (seen.has(cur)) break;
    seen.add(cur);
  }
  if (!matched) {
    session.restore(snapEdits, snapTyped);
    return { ok: false, code: "ending_not_offered" };
  }
  const afterItem = session.model().endings?.items.find((x) => x.press === "end:havruta");
  return { ok: true, line: `- ${afterItem?.text ?? hav.text}` };
}

/** Applies `end:wrong:<i>` or `end:ongoing:<i>` on the single line in `progress` matching `query`. */
export function applyRowEnding(
  session: RecordPageSession,
  ending: "wrong" | "ongoing",
  query: string,
): { ok: true; line: string } | { ok: false; code: "ending_not_offered" } {
  const m = session.model();
  if (!m.endings) return { ok: false, code: "ending_not_offered" };
  const lines = session.textOf("progress").split("\n");
  const candidates = m.endings.items.filter((x) => x.press.startsWith(`end:${ending}:`));
  const matches = candidates.filter((x) => {
    const idx = Number(x.press.split(":")[2] ?? "-1");
    const full = idx >= 0 && idx < lines.length ? lines[idx]! : "";
    return matchesRecordLine(x.on, query) || (full !== "" && matchesRecordLine(full, query));
  });
  if (matches.length !== 1) return { ok: false, code: "ending_not_offered" };
  const hit = matches[0]!;
  if (hit.added) return { ok: false, code: "ending_not_offered" };
  const idx = Number(hit.press.split(":")[2] ?? "-1");
  session.press(hit.press);
  const nextLines = session.textOf("progress").split("\n");
  return { ok: true, line: (idx >= 0 && idx < nextLines.length ? nextLines[idx]! : nextLines.at(-1)) ?? "" };
}

/** Inspects a `daily_record` `JobAnswer` using `screen/jobs/model/daily-record.ts` to report endings and fixes offered before any press. */
export function recordOffersFromView(
  view: JobAnswer,
  o: { pupilKey: string; day: string },
): {
  endings: {
    havruta: { max_count: number; text: string };
    wrong: { line: string; text: string; press: string }[];
    ongoing: { line: string; text: string; press: string }[];
  } | null;
  fixes: {
    leave_out: { about: string; lines: string[]; press: string }[];
    take_line: { id: string; line: string; press: string }[];
    clear_hw_grade: boolean;
  };
} {
  const session = createRecordPageSession(view, o);
  const m = session.model();
  let endings: {
    havruta: { max_count: number; text: string };
    wrong: { line: string; text: string; press: string }[];
    ongoing: { line: string; text: string; press: string }[];
  } | null = null;

  if (m.endings) {
    const hav = m.endings.items.find((x) => x.press === "end:havruta");
    let maxCount = 0;
    if (hav?.count) {
      const probe = session.clone();
      const seen = new Set<number>();
      while (true) {
        probe.press(hav.count.press);
        const cur = Number(probe.typed().get("ends.n") ?? "0");
        if (seen.has(cur)) break;
        seen.add(cur);
        if (cur > maxCount) maxCount = cur;
      }
    }
    endings = {
      havruta: { max_count: maxCount, text: hav?.text ?? "" },
      wrong: m.endings.items.filter((x) => x.press.startsWith("end:wrong:")).map((x) => ({ line: x.on, text: x.text, press: x.press })),
      ongoing: m.endings.items.filter((x) => x.press.startsWith("end:ongoing:")).map((x) => ({ line: x.on, text: x.text, press: x.press })),
    };
  }

  const unmarkedById = new Map(listLinesOf(view, "daily_record.unmarked_lines").map((l) => [l.key, l.text]));
  const leaveOut: { about: string; lines: string[]; press: string }[] = [];
  const takeLine: { id: string; line: string; press: string }[] = [];
  let clearHwGrade = false;

  for (const need of m.needs) {
    for (const p of need.presses) {
      if (p.press === "fix:clear_hw_grade") {
        clearHwGrade = true;
      } else if (p.press.startsWith("fix:leave_out:")) {
        const probe = session.clone();
        probe.press(p.press);
        leaveOut.push({ about: need.about, lines: diffRemovedLines(session, probe), press: p.press });
      } else if (p.press.startsWith("fix:take_line:")) {
        const id = p.press.slice("fix:take_line:".length);
        const probe = session.clone();
        probe.press(p.press);
        const removed = diffRemovedLines(session, probe);
        const line = removed[0] ?? unmarkedById.get(id) ?? id;
        takeLine.push({ id, line, press: p.press });
      }
    }
  }
  return { endings, fixes: { leave_out: leaveOut, take_line: takeLine, clear_hw_grade: clearHwGrade } };
}

/** Applies a `line_fix` button (`clear_hw_grade`, `take_line`, `leave_out`) from the page's `needs` list. */
export function applyLineFix(
  session: RecordPageSession,
  view: JobAnswer,
  fix: "clear_hw_grade" | "take_line" | "leave_out",
  query?: string,
): { ok: true; matched: string } | { ok: false; code: "fix_not_offered" } {
  const m = session.model();
  if (fix === "clear_hw_grade") {
    const hit = m.needs.flatMap((n) => n.presses).find((p) => p.press === "fix:clear_hw_grade");
    if (!hit) return { ok: false, code: "fix_not_offered" };
    session.press(hit.press);
    return { ok: true, matched: hit.press };
  }
  if (!query) return { ok: false, code: "fix_not_offered" };
  const unmarkedById = new Map(listLinesOf(view, "daily_record.unmarked_lines").map((l) => [l.key, l.text]));
  const matches: { press: string; label: string }[] = [];

  for (const need of m.needs) {
    for (const p of need.presses) {
      if (fix === "leave_out" && p.press.startsWith("fix:leave_out:")) {
        const probe = session.clone();
        probe.press(p.press);
        const candidates = [need.about, ...diffRemovedLines(session, probe)];
        if (candidates.some((c) => matchesRecordLine(c, query))) {
          matches.push({ press: p.press, label: need.about });
        }
      } else if (fix === "take_line" && p.press.startsWith("fix:take_line:")) {
        const id = p.press.slice("fix:take_line:".length);
        const probe = session.clone();
        probe.press(p.press);
        const removed = diffRemovedLines(session, probe);
        const raw = unmarkedById.get(id) ?? "";
        const candidates = [...removed, ...(raw ? [raw] : []), ...(id === "code:dailyTestAssessment" ? [id, "dailyTestAssessment"] : [])];
        if (candidates.some((c) => matchesRecordLine(c, query))) {
          matches.push({ press: p.press, label: removed[0] ?? raw ?? id });
        }
      }
    }
  }
  if (matches.length !== 1) return { ok: false, code: "fix_not_offered" };
  const chosen = matches[0]!;
  session.press(chosen.press);
  return { ok: true, matched: chosen.label };
}

/** Opens `POST /api/job/daily_record` with no edits to inspect offered notices and lines before pressing `write_record`. */
export async function inspectDailyRecordView(
  ctx: DayContext,
  o: { pupilKey: string; lms: string; day: string; firstDay?: boolean; timeoutMs?: number },
): Promise<DailyRecordOfferedView | { ok: false; code: string }> {
  const input: Record<string, unknown> = {
    student: o.pupilKey,
    lms: /^\d+$/.test(o.lms) ? o.lms : "",
    day: o.day,
    first_day: Boolean(o.firstDay),
  };
  const v = await viewJob(ctx, "daily_record", input, {}, o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {});
  if (v.code && v.code !== "reading") return { ok: false, code: v.code };
  const c = v.content as Record<string, unknown>;
  return {
    ok: true,
    view: v,
    notices: listLinesOf(v, "daily_record.pale_notices"),
    carryover: listLinesOf(v, "daily_record.pale_carryover"),
    clinics: listLinesOf(v, "daily_record.pale_clinics"),
    maybe: listLinesOf(v, "daily_record.maybe_told"),
    attendance: typeof c["attendance"] === "string" ? c["attendance"] : "",
    progress: typeof c["progress"] === "string" ? c["progress"] : "",
    homework: typeof c["homework"] === "string" ? c["homework"] : "",
    lessonMemo: typeof c["lessonMemo"] === "string" ? c["lessonMemo"] : "",
  };
}

const headersFor = (ctx: DayContext): Record<string, string> => ({
  "tailscale-user-login": ctx.login,
  origin: ctx.origin,
  "content-type": "application/json",
});

const fetchInit = (ctx: DayContext, init: RequestInit): RequestInit =>
  (ctx.socket ? { ...init, unix: ctx.socket } : init) as RequestInit;

/**
 * Default wait for `viewJob` while a view answers `"reading"`.
 * LMS drafts take 10–35 s for one pupil and longer when several are asked (`dailyrecord.draft` timeout is 180 s),
 * and the page keeps showing "Reading the LMS" while he waits; 25 s caused 16 of 72 misses in the three-day replay.
 */
export const VIEW_READ_TIMEOUT_MS = 180_000;
const VIEW_POLL_FAST_MS = 40;
const VIEW_POLL_SLOW_MS = 250;
const VIEW_POLL_SLOW_AFTER_MS = 2_000;

/** Calls `POST /api/job/<kind>` exactly as the page does, waiting out `"reading"` until the view settles. */
export async function viewJob(
  ctx: DayContext,
  kind: JobKindId,
  input: Record<string, unknown>,
  edits: Record<string, unknown> = {},
  o: { timeoutMs?: number; again?: boolean } = {},
): Promise<JobAnswer> {
  const startedAt = Date.now();
  const deadline = startedAt + (o.timeoutMs ?? VIEW_READ_TIMEOUT_MS);
  let first = true;
  while (true) {
    const resp = await fetch(
      `${ctx.url}/api/job/${kind}`,
      fetchInit(ctx, {
        method: "POST",
        headers: headersFor(ctx),
        body: JSON.stringify({ input, edits, size: "pc", ...(first && o.again ? { again: true } : {}) }),
      }),
    );
    first = false;
    if (!resp.ok) {
      let code = `job_http_${resp.status}`;
      try {
        const err = (await resp.json()) as { code?: unknown };
        if (typeof err?.code === "string" && err.code) code = err.code;
      } catch {
        // keep HTTP status code
      }
      ctx.onViewWait?.(Date.now() - startedAt);
      return {
        job: kind,
        view: { title: kind, pages: [{ blocks: [] }], presses: [] },
        digest: "",
        base: "",
        content: {},
        recipient: "",
        code,
      };
    }
    const ans = jobAnswer.parse(await resp.json());
    if (ans.code !== "reading") {
      ctx.onViewWait?.(Date.now() - startedAt);
      return ans;
    }
    const now = Date.now();
    if (now >= deadline) {
      ctx.onViewWait?.(now - startedAt);
      return { ...ans, code: "job_read_timeout" };
    }
    const pollMs = now - startedAt >= VIEW_POLL_SLOW_AFTER_MS ? VIEW_POLL_SLOW_MS : VIEW_POLL_FAST_MS;
    await Bun.sleep(Math.min(pollMs, deadline - now));
  }
}

function findHwKey(board: Board, pupilKey: string, day: string, explicit?: string): string | undefined {
  if (explicit) return board.rows.find((r) => r.part === "homework" && r.key === explicit)?.key ?? explicit;
  return (
    board.rows.find((r) => r.part === "homework" && r.student === pupilKey && r.day === day)?.key ??
    board.rows.find((r) => r.part === "homework" && r.student === pupilKey)?.key
  );
}

/** Extracts the first stop code from a view's presses (or `v.code`). */
function stopCodeOf(v: JobAnswer, targetDo?: string): string | null {
  if (v.code && v.code !== "reading") return v.code;
  const presses = v.view.presses ?? [];
  const hit = targetDo ? presses.find((p) => p.does === targetDo) : presses[0];
  if (hit?.off) return hit.off;
  if (!v.press) return v.code ?? "no_press";
  return null;
}

/** Normalizes raw `homework_text` strings into individual sentence bodies without leading `"- "`. */
export function normalizeHomeworkSentences(raws: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of raws) {
    for (const line of raw.split(/\r?\n/)) {
      const stripped = line.trim().replace(/^-\s*/, "").trim();
      if (stripped !== "") out.push(stripped);
    }
  }
  return out;
}

/** Wraps an opened `next_time` `JobAnswer` in a minimal headless `OpenJob` so rehearsal calls `addSentence`/`seen` directly. */
export function createNextTimePageSession(
  view: JobAnswer,
  o: { pupilKey: string; day: string; initialEdits?: Record<string, unknown> },
): {
  readonly job: OpenJob;
  readonly edits: () => Record<string, unknown>;
  readonly setAnswer: (next: JobAnswer) => void;
  readonly setEdits: (next: Record<string, unknown>) => void;
} {
  let currentAnswer = view;
  let edits: Record<string, unknown> = { ...(o.initialEdits ?? {}) };
  const typed = new Map<string, string>();
  const desk = {
    stopped: [],
    offerFor: () => null,
    paperFirst: "",
    isLeft: () => false,
    why: null,
    board: null,
    now: () => `${o.day}T12:00:00Z`,
    word: (code: string) => code,
    touch: () => {},
  };
  const job = {
    pupil: o.pupilKey,
    day: o.day,
    get answer() { return currentAnswer; },
    get shown() { return { view: currentAnswer.view }; },
    get edits() { return edits; },
    set edits(next: Record<string, unknown>) { edits = next; },
    typed,
    said: null,
    reading: false,
    ready: true,
    why: "",
    tap: "",
    held: () => "",
    set: (patch: Record<string, unknown>) => { edits = { ...edits, ...patch }; },
    desk,
  } as unknown as OpenJob;
  return {
    job,
    edits: () => edits,
    setAnswer: (next: JobAnswer) => { currentAnswer = next; },
    setEdits: (next: Record<string, unknown>) => { edits = next; },
  };
}

function finalizePress(raw: Record<string, unknown>, jobId: JobKindId, v: JobAnswer, pressedText?: string): ViewPressResult {
  const parsed = pressSchema.safeParse(raw);
  if (!parsed.success) return { kind: "missing", code: "input_invalid", jobId };
  return {
    kind: "press",
    press: parsed.data,
    pressName: parsed.data.do,
    jobId,
    saw: (raw["saw"] as Record<string, string>) ?? {},
    view: v,
    ...(pressedText !== undefined ? { pressedText } : {}),
  };
}

/**
 * Translates a decision that belongs to a job kind by calling `POST /api/job/<kind>`.
 * Returns `{ kind: "direct" }` only for kinds that have no view press in the screen.
 */
export async function pressThroughView(
  ctx: DayContext,
  d: PressInput,
  o: {
    pupilKey: string;
    board: Board;
    tap: string;
    at: string;
    firstDay?: boolean;
    timeoutMs?: number;
    homeworkSentences?: readonly string[];
  },
): Promise<ViewPressResult> {
  const base = { tap: o.tap, at: o.at, device: "pc" as const };
  const obj = asRec(d.value);
  const timeoutOpts = o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {};

  switch (d.kind) {
    case "homework_given": {
      const dueOn = asStr(obj["due_on"]);
      const hasExplicitUnits = Array.isArray(obj["units"]);
      const units = asStrArr(obj["units"]);
      // Only pass own `text` when he explicitly said the text; otherwise `next_time` writes the due line and lines itself.
      const text = typeof obj["text"] === "string" && obj["text"].length > 0 ? obj["text"] : undefined;
      const hwKey = asStr(obj["homework"]);
      const nextUnit = asStr(obj["next_unit"]);
      const corrRaw = asStr(obj["correction"]);
      const correction = corrRaw && (CORRECTIONS as readonly string[]).includes(corrRaw) ? corrRaw : undefined;
      let how: Record<string, HomeworkHow[]> | undefined;
      if (obj["how"] !== undefined) {
        if (typeof obj["how"] !== "object" || obj["how"] === null || Array.isArray(obj["how"])) {
          return { kind: "missing", code: "how_not_offered", jobId: "next_time" };
        }
        how = {};
        for (const [k, rawVal] of Object.entries(obj["how"] as Record<string, unknown>)) {
          if (!Array.isArray(rawVal) || rawVal.length === 0 || !rawVal.every((x): x is HomeworkHow => typeof x === "string" && HW_HOW_SET.has(x))) {
            return { kind: "missing", code: "how_not_offered", jobId: "next_time" };
          }
          how[k] = rawVal;
        }
      }
      const input: Record<string, unknown> = { student: o.pupilKey, day: d.day, ...(hwKey ? { homework: hwKey } : {}) };
      const baseEdits: Record<string, unknown> = {
        ...(dueOn ? { due_on: dueOn } : {}),
        ...(hasExplicitUnits ? { units } : {}),
        ...(how && Object.keys(how).length > 0 ? { how } : {}),
        ...(text !== undefined ? { text } : {}),
        ...(nextUnit ? { next_unit: nextUnit } : {}),
        ...(correction ? { correction } : {}),
      };
      const v0 = await viewJob(ctx, "next_time", input, baseEdits, timeoutOpts);
      if (v0.code && v0.code !== "reading") return { kind: "missing", code: v0.code, jobId: "next_time" };
      if (text === undefined) {
        const content = v0.content as {
          units?: unknown;
          extra?: unknown;
          lines?: { unit: string; came: HomeworkHow[]; beside?: boolean; source?: string }[];
          book_error?: unknown;
        };
        const selected = new Set([...asStrArr(content.units), ...asStrArr(content.extra)]);
        const bookError = asStr(content.book_error);
        if (units.length > 0 && units.some((u) => !selected.has(u))) {
          return { kind: "missing", code: bookError ?? "next_time.nothing_chosen", jobId: "next_time" };
        }
        if (how) {
          const lineMap = new Map((Array.isArray(content.lines) ? content.lines : []).map((l) => [l.unit, l]));
          for (const [k, req] of Object.entries(how)) {
            const line = lineMap.get(k);
            if (!line) return { kind: "missing", code: bookError ?? "next_time.nothing_chosen", jobId: "next_time" };
            const allowed = allowedHowsForLine(line).map((h) => h.join(","));
            if (!allowed.includes(inOrder(req).join(","))) {
              return { kind: "missing", code: "how_not_offered", jobId: "next_time" };
            }
          }
        }
      }
      const extraSentences = normalizeHomeworkSentences(o.homeworkSentences ?? []);
      if (extraSentences.length === 0) {
        const stop = stopCodeOf(v0, "set_homework");
        if (stop) return { kind: "missing", code: stop, jobId: "next_time" };
        const vp = v0.press as Record<string, unknown>;
        const pressedText = typeof (v0.content as { text?: unknown }).text === "string"
          ? String((v0.content as { text?: unknown }).text)
          : undefined;
        return finalizePress({ ...vp, ...base, saw: v0.saw ?? vp["saw"] ?? {} }, "next_time", v0, pressedText);
      }
      const page = createNextTimePageSession(v0, { pupilKey: o.pupilKey, day: d.day, initialEdits: baseEdits });
      // `addSentence` holds one trailing sentence slot; join multiple sentences with `\n- ` so each line stays verbatim.
      nextTimeAddSentence(page.job, extraSentences.join("\n- "));
      const nextText = typeof page.edits()["text"] === "string"
        ? String(page.edits()["text"])
        : String((v0.content as { text?: unknown }).text ?? "");
      const v1 = await viewJob(ctx, "next_time", input, { ...baseEdits, text: nextText }, timeoutOpts);
      const stop1 = stopCodeOf(v1, "set_homework");
      if (stop1) return { kind: "missing", code: stop1, jobId: "next_time" };
      const resolvedText = String((v1.content as { text?: unknown }).text ?? nextText);
      page.setAnswer(v1);
      page.setEdits({ ...baseEdits, text: resolvedText });
      const s1 = nextTimeSeen(page.job);
      const fullText = s1 ? s1.text : resolvedText;
      const fullLines = fullText === "" ? [] : fullText.split("\n");
      const pressedText = fullLines.slice(0, Math.max(0, fullLines.length - extraSentences.length)).join("\n");
      const vp = v1.press as Record<string, unknown>;
      const { item_count: _ic, item_count_known: _ick, ...restVp } = vp;
      const finalUnits = s1 ? [...s1.units].filter(isUnit) : asStrArr(vp["units"]);
      const countPatch = s1 ? (s1.unknown ? { item_count_known: s1.count } : { item_count: s1.count }) : {};
      return finalizePress(
        { ...restVp, ...countPatch, units: finalUnits, text: fullText, ...base, saw: v1.saw ?? vp["saw"] ?? {} },
        "next_time",
        v1,
        pressedText,
      );
    }

    case "homework_check": {
      const explicitHw = asStr(obj["homework"]);
      const hwKey = findHwKey(o.board, o.pupilKey, d.day, explicitHw);
      if (!hwKey) return { kind: "missing", code: "homework_missing", jobId: "homework_check" };
      const rawGrade = typeof obj["grade"] === "string" ? obj["grade"] : typeof d.value === "string" ? d.value : undefined;
      const grade = rawGrade !== undefined ? normGrade(rawGrade) : undefined;
      if (rawGrade !== undefined && grade === undefined) return { kind: "missing", code: "grade_invalid", jobId: "homework_check" };
      const corrRaw = asStr(obj["correction"]);
      const correction = corrRaw && (CORRECTIONS as readonly string[]).includes(corrRaw) ? corrRaw : undefined;
      const edits: Record<string, unknown> = {
        ...(grade !== undefined ? { grade } : {}),
        ...(Array.isArray(obj["torn"]) ? { torn: obj["torn"] } : {}),
        ...(Array.isArray(obj["not_done"]) ? { not_done: obj["not_done"] } : {}),
        ...(asStr(obj["absent_reason"]) ? { absent_reason: asStr(obj["absent_reason"]) } : {}),
        ...(correction ? { correction } : {}),
        ...(typeof obj["blind"] === "boolean" ? { blind: obj["blind"] } : {}),
      };
      const v = await viewJob(ctx, "homework_check", { student: o.pupilKey, homework: hwKey, day: d.day }, edits, timeoutOpts);
      if (v.code && v.code !== "reading") return { kind: "missing", code: v.code, jobId: "homework_check" };
      const content = v.content as Record<string, unknown>;
      if (content["state"] === "") return { kind: "missing", code: "homework_missing", jobId: "homework_check" };
      if (!v.press) return { kind: "missing", code: "no_press", jobId: "homework_check" };
      const vp = v.press as Record<string, unknown>;
      // Preserve `all_done`/`done_percent` from the view; default `blind` matches the view.
      return finalizePress({ ...vp, ...base, saw: v.saw ?? vp["saw"] ?? {} }, "homework_check", v);
    }

    case "mark_paper":
    case "mark_answers":
    case "daily_test_points": {
      const paper = asStr(obj["paper"]);
      const papers = asStrArr(obj["papers"]);
      const exam = asStr(obj["exam"]);
      const wantsPaper = d.kind === "mark_paper" || Boolean(exam) || (d.kind === "daily_test_points" && (Boolean(paper) || papers.length > 0));
      const corrRaw = asStr(obj["correction"]);
      const correction = corrRaw && (CORRECTIONS as readonly string[]).includes(corrRaw) ? corrRaw : undefined;
      if (wantsPaper) {
        const list = papers.length > 0 ? papers : paper ? [paper] : exam ? [exam] : [];
        if (list.length === 0) return { kind: "missing", code: "paper_missing", jobId: "marks" };
        const input: Record<string, unknown> = {
          student: o.pupilKey,
          day: d.day,
          ...(exam ? { exam } : { paper: list[0]! }),
        };
        const edits: Record<string, unknown> = {
          mode: exam ? "exam" : "papers",
          ...(correction ? { correction } : {}),
        };
        const v = await viewJob(ctx, "marks", input, edits, timeoutOpts);
        const stop = stopCodeOf(v, "mark_paper");
        if (stop) return { kind: "missing", code: stop, jobId: "marks" };
        const vp = v.press as Record<string, unknown>;
        const vpPapers = Array.isArray(vp["papers"]) ? (vp["papers"] as string[]).filter(Boolean) : [];
        const resolvedPapers = vpPapers.length > 0 ? vpPapers : list;
        const viewTotal = typeof vp["items_total"] === "number" ? vp["items_total"] : 1;
        const askedTotal = typeof obj["items_total"] === "number" && Number.isInteger(obj["items_total"]) && obj["items_total"] > 0
          ? obj["items_total"]
          : viewTotal;
        // Overlay pad clicks (`wrong`) because `contract/job/kinds/marks.ts:1148` emits `wrong: []`.
        const wrong = Array.isArray(obj["wrong"]) ? obj["wrong"] : [];
        return finalizePress(
          {
            ...vp,
            ...base,
            papers: resolvedPapers,
            items_total: Math.max(viewTotal, askedTotal),
            wrong,
            ...(correction ? { correction } : {}),
            saw: v.saw ?? vp["saw"] ?? {},
          },
          "marks",
          v,
        );
      }

      const sitting = asStr(obj["sitting"]);
      if (!sitting) return { kind: "missing", code: "sitting_missing", jobId: "marks" };
      const answers = Array.isArray(obj["answers"]) ? obj["answers"] : [];
      if (answers.length === 0) return { kind: "missing", code: "answers_unmarked", jobId: "marks" };
      const written: Record<string, "right" | "wrong" | "blank"> = {};
      for (const a of answers) {
        const rec = asRec(a);
        const k = asStr(rec["attempt_item"]);
        const res = asStr(rec["result"]);
        if (k && (res === "right" || res === "wrong" || res === "blank")) written[k] = res;
      }
      const finalPoints = obj["final_points"] !== undefined ? String(obj["final_points"]) : undefined;
      const edits: Record<string, unknown> = {
        mode: "written",
        written,
        ...(finalPoints !== undefined ? { final_points: finalPoints } : {}),
        ...(correction ? { correction } : {}),
      };
      const v = await viewJob(ctx, "marks", { student: o.pupilKey, day: d.day, sitting }, edits, timeoutOpts);
      const stop = stopCodeOf(v, "mark_answers");
      if (stop) return { kind: "missing", code: stop, jobId: "marks" };
      const vp = v.press as Record<string, unknown>;
      return finalizePress({ ...vp, ...base, saw: v.saw ?? vp["saw"] ?? {} }, "marks", v);
    }

    case "keep_step":
    case "blank_test_done":
    case "preview_done": {
      const unit = asStr(obj["unit"]);
      if (!unit) return { kind: "missing", code: "unit_missing", jobId: "lesson_steps" };
      const stepRaw = d.kind === "blank_test_done" ? "blank_test" : d.kind === "preview_done" ? "preview" : asStr(obj["step"]);
      if (!stepRaw || !(STEP_KINDS as readonly string[]).includes(stepRaw)) {
        return { kind: "missing", code: "input_invalid", jobId: "lesson_steps" };
      }
      const done = obj["done"] !== false;
      const takesBack = asStr(obj["takes_back"]);
      const edition = asStr(obj["edition"]);
      const input: Record<string, unknown> = {
        student: o.pupilKey,
        day: d.day,
        unit,
        ...(edition ? { edition } : {}),
      };
      const edits: Record<string, unknown> = { unit, step: stepRaw, done };
      const v = await viewJob(ctx, "lesson_steps", input, edits, timeoutOpts);
      const stop = stopCodeOf(v, "keep_step");
      if (stop) return { kind: "missing", code: stop, jobId: "lesson_steps" };
      const vp = v.press as Record<string, unknown>;
      // Overlay `step` and `done` because `contract/job/kinds/lesson-steps.ts:573-574` ignores `edits.step`/`edits.done`.
      return finalizePress(
        {
          ...vp,
          ...base,
          unit,
          step: stepRaw,
          done,
          ...(takesBack ? { takes_back: takesBack } : {}),
          saw: v.saw ?? vp["saw"] ?? {},
        },
        "lesson_steps",
        v,
      );
    }

    case "choose_clinic":
    case "clinic_chosen": {
      const title = asStr(obj["title"]);
      const clinicKind = asStr(obj["clinic_kind"]) ?? asStr(obj["kind"]) ?? "similar_items";
      const occasion = asStr(obj["occasion"]) ?? "book_or_lesson";
      if (!title) return { kind: "missing", code: "input_invalid", jobId: "clinic" };
      const input: Record<string, unknown> = {
        student: o.pupilKey,
        lms: /^\d+$/.test(d.pupil) ? d.pupil : "",
        day: d.day,
        ...(asStr(obj["paper"]) ? { paper: asStr(obj["paper"]) } : {}),
      };
      // Never pass `edits.make` — rehearsal stops at choosing and marking (no effect).
      const edits: Record<string, unknown> = {
        tray: clinicKind,
        occasion,
        title,
        ...(Array.isArray(obj["sources"]) ? { sources: obj["sources"] } : {}),
        ...(Array.isArray(obj["items"]) ? { extra: obj["items"] } : {}),
        ...(Array.isArray(obj["dropped"]) ? { dropped: obj["dropped"] } : {}),
        ...(asStr(obj["unit"]) ? { unit: asStr(obj["unit"]) } : {}),
        ...(typeof obj["per_type"] === "number" ? { per_type: obj["per_type"] } : {}),
      };
      const v = await viewJob(ctx, "clinic", input, edits, timeoutOpts);
      if (v.code && v.code !== "reading") return { kind: "missing", code: v.code, jobId: "clinic" };
      if (!v.press || v.press.do !== "choose_clinic") {
        return { kind: "missing", code: v.code ?? "clinic_not_choosable", jobId: "clinic" };
      }
      const vp = v.press as Record<string, unknown>;
      const vpItems = Array.isArray(vp["items"]) ? vp["items"] : [];
      // `contract/job/kinds/clinic.ts:1265` omits `decided`; attach the exact shape from `screen/jobs/model/clinic.ts:690-715`.
      const decided = vp["decided"] ?? {
        proposal_by: "nobody",
        seen: [],
        options: [vpItems.length > 0 ? "take_these_n" : "clinic.choose_for_lms"],
        blind: false,
        on_paper_first: false,
        expected: "solved right later",
        check_on: checkOn("choose_clinic", d.day, d.day),
      };
      return finalizePress({ ...vp, ...base, decided, saw: v.saw ?? vp["saw"] ?? {} }, "clinic", v);
    }

    default:
      return { kind: "direct" };
  }
}

/**
 * Opens `POST /api/job/daily_record` with the teacher's edits (`progress`, `homework`, `lessonMemo`, `taken_notices`, `notice_lines`,
 * `taken_clinics`, `given_back`, `touched`) and returns the `write_record` press the page sends (`screen/jobs/model/daily-record.ts:705`).
 * Never returns `approve_text`.
 */
export async function recordWriteThroughView(
  ctx: DayContext,
  o: {
    pupilKey: string;
    lms: string;
    day: string;
    firstDay?: boolean;
    progressText?: string;
    homeworkText?: string;
    memoText?: string;
    dailyTestCode?: string;
    previousHomeworkCode?: string;
    takenNotices?: readonly string[];
    noticeLines?: Readonly<Record<string, readonly string[]>>;
    takenClinics?: readonly string[];
    givenBack?: readonly string[];
    touched?: readonly string[];
    tap: string;
    at: string;
    timeoutMs?: number;
  },
): Promise<ViewPressResult> {
  const input: Record<string, unknown> = {
    student: o.pupilKey,
    lms: /^\d+$/.test(o.lms) ? o.lms : "",
    day: o.day,
    first_day: Boolean(o.firstDay),
  };
  const edits: Record<string, unknown> = {
    ...(o.progressText !== undefined ? { progress: o.progressText } : {}),
    ...(o.homeworkText !== undefined ? { homework: o.homeworkText } : {}),
    ...(o.memoText !== undefined ? { lessonMemo: o.memoText } : {}),
    ...(o.dailyTestCode !== undefined ? { dailyTestAssessment: o.dailyTestCode } : {}),
    ...(o.previousHomeworkCode !== undefined ? { previousHomeworkAssessment: o.previousHomeworkCode } : {}),
    ...(o.takenNotices && o.takenNotices.length > 0 ? { taken_notices: [...o.takenNotices] } : {}),
    ...(o.noticeLines && Object.keys(o.noticeLines).length > 0 ? { notice_lines: o.noticeLines } : {}),
    ...(o.takenClinics && o.takenClinics.length > 0 ? { taken_clinics: [...o.takenClinics] } : {}),
    ...(o.givenBack && o.givenBack.length > 0 ? { given_back: [...o.givenBack] } : {}),
    ...(o.touched && o.touched.length > 0 ? { touched: [...o.touched] } : {}),
  };
  const v = await viewJob(ctx, "daily_record", input, edits, o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {});
  if (v.code && v.code !== "reading") return { kind: "missing", code: v.code, jobId: "daily_record" };
  const text: Record<string, string> = {};
  if (o.progressText !== undefined) text["progress"] = dashed(o.progressText);
  if (o.homeworkText !== undefined) text["homework"] = dashed(o.homeworkText);
  if (o.memoText !== undefined) text["lesson_memo"] = dashed(o.memoText);
  if (o.dailyTestCode !== undefined) text["daily_test"] = o.dailyTestCode;
  if (o.previousHomeworkCode !== undefined) text["previous_homework"] = o.previousHomeworkCode;
  const touched = o.touched ?? [
    ...(o.progressText !== undefined ? ["progress"] : []),
    ...(o.homeworkText !== undefined ? ["homework"] : []),
    ...(o.memoText !== undefined ? ["lessonMemo"] : []),
    ...(o.dailyTestCode !== undefined ? ["dailyTestAssessment"] : []),
    ...(o.previousHomeworkCode !== undefined ? ["previousHomeworkAssessment"] : []),
  ];
  const ownFields: string[] = [];
  if (o.progressText !== undefined && touched.includes("progress")) ownFields.push("progress");
  if (o.homeworkText !== undefined && touched.includes("homework")) ownFields.push("homework");
  if (o.memoText !== undefined && touched.includes("lessonMemo")) ownFields.push("lesson_memo");
  if (o.dailyTestCode !== undefined && touched.includes("dailyTestAssessment")) ownFields.push("daily_test");
  if (o.previousHomeworkCode !== undefined && touched.includes("previousHomeworkAssessment")) ownFields.push("previous_homework");
  const givenBack = (o.givenBack ?? []).map((f) => (f === "lessonMemo" ? "lesson_memo" : f === "dailyTestAssessment" ? "daily_test" : f === "previousHomeworkAssessment" ? "previous_homework" : f));
  const saw = v.saw ?? {};
  const recSaw: Record<string, string> = {};
  for (const [k, rev] of Object.entries(saw)) if (k.startsWith("lesson_record:")) recSaw[k] = rev;
  const noticesPayload = o.noticeLines && Object.keys(o.noticeLines).length > 0 ? o.noticeLines : undefined;
  return finalizePress(
    {
      tap: o.tap,
      at: o.at,
      device: "pc",
      do: "write_record",
      student: o.pupilKey,
      day: o.day,
      text,
      ...(ownFields.length > 0 ? { own_fields: ownFields } : {}),
      ...(givenBack.length > 0 ? { given_back: givenBack } : {}),
      ...(noticesPayload ? { notices: noticesPayload } : {}),
      saw: recSaw,
    },
    "daily_record",
    v,
  );
}
