/**
 * The face of 'marks' (R35, R81, R82, R83, R90 of jobs.md): the stack. A printed paper, the written answers of a test and an exam are the same
 * act: the top sheet lies on the light table, he pricks what is wrong with the pen in his hand, lays the sheet down, and the next one lies there.
 * The sheet that he laid down last stays in the foot with its edge; one press pulls it back (takeBack). What lies in his hand is light, what
 * the store has is red ink. The rules of typing and the press of a paper are those of the one pad (views/pad.ts).
 */
import { canonical } from "../../contract/canonical.ts";
import { parseNumberList, type AnswerTable, type Content, type ExamInfo, type MarkedTodayEntry, type RunInfo } from "../../contract/job/kinds/marks.ts";
import type { Desk, Why } from "../desk.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { sittingOf } from "../model.ts";
import { counted, markedAs, runsOf, typing, type Marks, type PaperOnDesk, type Run } from "../views/pad.ts";

const POINTS_RE = /^[0-9]+([.][0-9]+)?$/;
type AllPaperMarks = Record<string, Record<string, "wrong" | "blank">>;
type ExamRowDraft = { wrong?: string; blank?: string; unsolved?: string };
type ExamRowsEdit = Record<string, ExamRowDraft>;
type Mark = "right" | "wrong" | "blank";
type Written = Record<string, Mark>;
type WrittenOf = NonNullable<Content["written"]>;
/** The pens. The star marks a number that stayed unsolved after the pupils had explained it to each other. */
type Pen = Mark | "star";

/** One number of a sheet. mark: as he has it now, null while nobody has said anything. ink: as it is stored, null for one that is not. */
interface Cell { id: string; no: number; label: string; mark: Mark | null; star: boolean; ink: Mark | null; inkStar: boolean; points: string }
interface Leaf { key: string; title: string; cells: Cell[] }
/** What he marks in one go: one print, one test, or the exam of one pupil. */
interface Sheet {
  id: string; is: "paper" | "written" | "exam"; pupil: string; name: string; leaves: Leaf[]; daily: boolean; days: number;
  /** Nobody has read its items: he says how many there are. */
  blind: boolean;
  /** It has marks in the store. */
  stored: boolean;
  /** He has changed something here that no press has carried yet. */
  changed: boolean;
  absent: boolean; left: boolean;
  /** It has left the list since he laid it down: it is shown as it was, and is corrected in a tool of its own. */
  gone: boolean;
  /** Of one DailyTest on paper: the points that he typed, as stored and as they stand now; empty while the share right counts. null: nobody types any here. */
  score: { ink: string; now: string } | null;
  /** What a press of it writes over. */
  objects: string[];
  /** The exam it belongs to; "" for the others. */
  exam: string;
}
interface Laid { id: string; name: string; what: "marks" | "absent" | "left"; sum: string; n: number; /** Its marks as they went, so that a later change of his is seen. */ as: string; tap: string; kept: boolean }
/** A press of his that cannot go yet: the draft is on its way, or an earlier press on the same thing is. It is never dropped without a word. go gives the tap, "" for not yet, null for never. */
interface Wish { id: string; /** What the press does, and to whom: only another judgement of the same kind on the same pupil holds it up. */ does: string; student: string; objects: string[]; draft: boolean; go: () => string | null }
interface Stack { opened: number; order: Map<string, string[]>; top: Map<string, string>; last: Map<string, Sheet>; laid: Laid[]; wishes: Wish[]; /** The sheet that has just come to lie there: neither its key nor its numbers take a press yet. */ rests: string; still: ReturnType<typeof setTimeout> | undefined; timer: ReturnType<typeof setTimeout> | undefined }
const STACKS = new WeakMap<OpenJob, Stack>(), WAIT_MS = 40;
/** So long a sheet takes to lie still, and 0.6 s more: a press meant for the one before never lands on the next pupil. */
export const RESTS_MS = 800;
function stackOf(job: OpenJob): Stack {
  let s = STACKS.get(job);
  // Opened again he finds the pile as it stands now, not the one that he had laid down.
  if (!s || (s.opened !== job.work.opened && s.wishes.length === 0)) {
    s = { opened: job.work.opened, order: new Map(), top: new Map(), last: new Map(), laid: [], wishes: [], rests: "", still: undefined, timer: undefined };
    STACKS.set(job, s);
    for (const k of ["marks.late", "marks.pen"]) job.typed.delete(k);
  }
  return s;
}

interface PendingClear {
  tap: string;
  field: "marks" | "exam_rows" | "paper_points";
  key: string;
  snapshot: string;
  objects: string[];
  padCountKey?: string;
  padCountSnapshot?: string;
}
/** Per-run and per-pupil clears deferred until that press is `kept` and re-read, so other runs/pupils stay untouched. */
const PENDING_CLEARS = new WeakMap<OpenJob, PendingClear[]>();
/** Paper key waiting for the one-step "Leave out: <title>?" confirmation inside this drawer. */
const CONFIRM_LEAVE = new WeakMap<OpenJob, string>();
/** Titles of papers left out during this session, so "Marked today" keeps naming them after the store waives them. */
const LEFT_PAPER_TITLES = new WeakMap<Desk, Map<string, string>>();
function rememberPaperTitle(desk: Desk, key: string, title: string): void {
  if (!title) return;
  const map = LEFT_PAPER_TITLES.get(desk) ?? new Map<string, string>();
  map.set(key, title);
  LEFT_PAPER_TITLES.set(desk, map);
}

function queueClear(job: OpenJob, entry: PendingClear): void {
  const list = PENDING_CLEARS.get(job) ?? [];
  list.push(entry);
  PENDING_CLEARS.set(job, list);
}

function pruneSettledClears(job: OpenJob): void {
  const list = PENDING_CLEARS.get(job);
  if (!list || list.length === 0) return;
  const remaining: PendingClear[] = [];
  for (const entry of list) {
    const said = job.desk.said.get(entry.tap);
    if (!said) continue; // Cancelled or put aside: keep his edits.
    if (said.how === "refused" || said.how === "question") continue;
    if (said.how !== "kept" || entry.objects.some((o) => job.held(o) !== "")) {
      remaining.push(entry);
      continue;
    }
    const bag = job.edits[entry.field];
    if (entry.snapshot !== "" && bag && typeof bag === "object" && !Array.isArray(bag) && Object.hasOwn(bag, entry.key)) {
      const rec = bag as Record<string, unknown>;
      if (canonical(rec[entry.key]) === entry.snapshot) {
        delete rec[entry.key];
        if (Object.keys(rec).length === 0) delete job.edits[entry.field];
      }
    }
    if (entry.padCountKey && entry.padCountSnapshot !== undefined && job.typed.get(entry.padCountKey) === entry.padCountSnapshot) {
      job.typed.delete(entry.padCountKey);
    }
  }
  if (remaining.length > 0) PENDING_CLEARS.set(job, remaining);
  else PENDING_CLEARS.delete(job);
}

function itemOfSheetNumber(run: RunInfo, sheetNo: number): string | undefined {
  for (const part of run.parts) {
    const start = part.first ?? 1;
    if (sheetNo >= start && sheetNo < start + part.count) {
      return part.items[sheetNo - start];
    }
  }
  return undefined;
}

function toPadRun(info: RunInfo): Run {
  const papers: PaperOnDesk[] = info.parts.map((p) => ({
    key: p.key,
    title: p.title,
    daily: p.daily,
    ...(p.first !== null ? { first: p.first } : {}),
    count: p.count,
    sheet: p.sheet,
    days: p.days,
  }));
  // Reuse the shared `runsOf` so every paper goes through the one pad logic.
  return runsOf(papers)[0]!;
}


function sawForRun(job: OpenJob, run: RunInfo): Record<string, string> {
  const saw: Record<string, string> = {};
  for (const p of run.parts) {
    const id = `paper:${p.key}`;
    saw[id] = job.answer?.saw?.[id] !== undefined ? job.answer.saw[id]! : (p.revision || job.desk.revisionOf(id));
  }
  if (run.standing) {
    const id = `sitting:${run.standing.sitting}`;
    saw[id] = job.answer?.saw?.[id] !== undefined ? job.answer.saw[id]! : (run.standing.revision || job.desk.revisionOf(id));
  }
  return saw;
}


const words = (job: OpenJob) => (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill);
const contentOf = (job: OpenJob): Content | null => (job.answer !== undefined && job.answer.code !== "reading" && job.answer.content ? (job.answer.content as unknown as Content) : null);

// ---- The sheets ------------------------------------------------------------------------------------------------

const inkOfRun = (run: RunInfo): Marks => new Map((run.standing?.wrong ?? []).map((x) => [x.number, x.blank ? "blank" : "wrong"] as const));
function marksForRun(job: OpenJob, run: RunInfo): Marks {
  const edited = (job.edits["marks"] as AllPaperMarks | undefined)?.[run.id];
  return edited === undefined ? inkOfRun(run) : new Map(Object.entries(edited).map(([n, m]) => [Number(n), m]));
}
const same = (a: Marks, b: Marks): boolean => a.size === b.size && [...a].every(([n, m]) => b.get(n) === m);
const countKey = (id: string): string => "pad.count:" + id;
const runNow = (job: OpenJob, info: RunInfo): Run => counted(toPadRun(info), Number(job.typed.get(countKey(info.id)) ?? 0));

const moved = (s: Sheet["score"]): boolean => s !== null && s.now !== s.ink && (s.now === "" || s.ink === "" || Number(s.now) !== Number(s.ink));
function paperSheet(job: OpenJob, c: Content, info: RunInfo): Sheet {
  const marks = marksForRun(job, info), ink = inkOfRun(info), stored = info.standing !== null, run = runNow(job, info), typed = info.standing?.points ?? "";
  const score = info.daily && run.parts.length === 1 && run.parts[0]!.count > 0 ? { ink: typed, now: (job.edits["paper_points"] as Record<string, string> | undefined)?.[info.id] ?? typed } : null;
  return {
    id: info.id, is: "paper", pupil: job.pupil, name: info.parts.map((p) => p.title).join(" · "), daily: info.daily, days: info.days, blind: info.parts.some((p) => p.count === 0), stored,
    score,
    changed: moved(score) || (stored ? !same(marks, ink) : marks.size > 0), absent: false, left: info.parts.every((p) => p.state === "waived" || c.left_out_today.some((x) => x.what === "paper" && x.object === p.key)), gone: false,
    objects: Object.keys(sawForRun(job, info)), exam: "",
    leaves: run.parts.map((p) => ({ key: p.key, title: p.title, cells: Array.from({ length: p.count }, (_, i): Cell => { const no = p.first + i; return { id: "n:" + info.id + "|" + no, no, label: String(no), mark: marks.get(no) ?? null, star: false, ink: ink.get(no) ?? null, inkStar: false, points: "" }; }) })),
  };
}
function writtenSheet(job: OpenJob, wi: WrittenOf): Sheet {
  const edits = (job.edits["written"] as Written | undefined) ?? {}, points = job.edits["final_points"], name = wi.label || job.desk.word("marks_written_answers");
  const cells = wi.answers.map((a): Cell => {
    const ink = a.grading === "graded" && (a.stored_result === "right" || a.stored_result === "wrong" || a.stored_result === "blank") ? a.stored_result : null;
    // What he has just taken away stands in the draft until that is read anew; the picture does not wait for it.
    return { id: "wa:" + a.key, no: a.number, label: a.label, mark: edits[a.key] ?? (a.prefilled ? a.choice : ink), star: false, ink, inkStar: false, points: a.points ?? "" };
  });
  return {
    id: wi.sitting, is: "written", pupil: job.pupil, name, daily: false, days: 0, score: null, blind: false, stored: !wi.has_ungraded && cells.length > 0,
    changed: cells.some((x) => x.mark !== x.ink) || (typeof points === "string" && points.trim() !== (wi.stored_final_points ?? "")), absent: false, left: false, gone: false,
    objects: ["sitting:" + wi.sitting, ...wi.answers.map((a) => "attempt_item:" + a.key)], exam: "", leaves: [{ key: wi.sitting, title: name, cells }],
  };
}
const examRowKey = (exam: string, student: string): string => exam + "|" + student;
const examCount = (job: OpenJob, ex: ExamInfo): number => (ex.items_known ? ex.items_total : ((job.edits["counts"] as Record<string, number> | undefined)?.[ex.key] ?? ex.items_total));
type Row = Record<"wrong" | "blank" | "unsolved", Set<number>>;
function examRow(job: OpenJob, ex: ExamInfo, student: string): Row {
  const ep = ex.pupils.find((p) => p.student === student), edit = (job.edits["exam_rows"] as ExamRowsEdit | undefined)?.[examRowKey(ex.key, student)];
  const of = (col: keyof Row): Set<number> => new Set(edit?.[col] !== undefined ? parseNumberList(edit[col]).valid : ep?.[col] ?? []);
  return { wrong: of("wrong"), blank: of("blank"), unsolved: of("unsolved") };
}
function examSheet(job: OpenJob, ex: ExamInfo, ep: ExamInfo["pupils"][number]): Sheet {
  const row = examRow(job, ex, ep.student);
  const cells = Array.from({ length: examCount(job, ex) }, (_, i): Cell => {
    const no = i + 1;
    return { id: "n:" + examRowKey(ex.key, ep.student) + "|" + no, no, label: String(no), mark: row.blank.has(no) ? "blank" : row.wrong.has(no) || row.unsolved.has(no) ? "wrong" : null, star: row.unsolved.has(no), ink: ep.blank.includes(no) ? "blank" : ep.wrong.includes(no) ? "wrong" : null, inkStar: ep.unsolved.includes(no), points: "" };
  });
  return {
    id: examRowKey(ex.key, ep.student), is: "exam", pupil: ep.student, name: ep.name, daily: false, days: 0, score: null, blind: !ex.items_known, stored: ep.marked,
    changed: cells.some((x) => x.mark !== x.ink || x.star !== x.inkStar), absent: ep.absent && !ep.marked, left: false, gone: false,
    objects: ["paper:" + ex.key, ...(ep.sitting ? ["sitting:" + ep.sitting] : [])], exam: ex.key, leaves: [{ key: ex.key, title: ex.title, cells }],
  };
}
const pileOf = (c: Content): string => (c.mode === "exam" ? "exam:" + (c.exam?.key ?? "") : c.mode);
/**
 * The pile as he sees it: what the service tells now, in the order in which he first saw it. A sheet that has left the list since then keeps its
 * place, so that nothing moves under his thumb because a press of his was kept.
 */
function sheetsOf(job: OpenJob): Sheet[] {
  const c = contentOf(job), s = stackOf(job);
  if (!c) return [];
  const pile = pileOf(c), ex = c.exam, now = c.mode === "exam" ? (ex ? ex.pupils.map((p) => examSheet(job, ex, p)) : []) : c.mode === "written" ? (c.written ? [writtenSheet(job, c.written)] : []) : c.runs.map((r) => paperSheet(job, c, r));
  const order = s.order.get(pile) ?? [];
  for (const x of now) if (!order.includes(x.id)) order.push(x.id);
  s.order.set(pile, order);
  return order.flatMap((id): Sheet[] => {
    const x = now.find((y) => y.id === id), was = s.last.get(id), laid = s.laid.findLast((l) => l.id === id);
    if (x) { s.last.set(id, x); return [laid?.what === "left" && howOf(job, laid) !== "fell" ? { ...x, left: true } : x]; }
    if (!was || !laid) return [];
    // Kept by nobody yet, or not taken: his marks stay light, for what the store has of this sheet is not this.
    const how = howOf(job, laid);
    if (how !== "kept") return [{ ...was, gone: true, left: laid.what === "left" && how !== "fell" }];
    // Its marks are in the store: they are drawn as such, and nothing of it is in his hand any more.
    return [{ ...was, gone: true, changed: false, stored: laid.what === "marks", left: laid.what === "left", score: was.score && { ink: was.score.now, now: was.score.now }, leaves: was.leaves.map((l) => ({ ...l, cells: l.cells.map((y) => ({ ...y, ink: y.mark, inkStar: y.star })) })) }];
  });
}
type How = "waits" | "goes" | "kept" | "fell";
/** How a laid sheet stands; "" for one whose press was dropped, so that it lies on the table again. */
function howOf(job: OpenJob, l: Laid): How | "" {
  if (stackOf(job).wishes.some((x) => x.id === l.id)) return "waits";
  const said = job.desk.said.get(l.tap);
  return l.kept ? "kept" : !said ? "" : said.how === "kept" ? "kept" : said.how === "refused" || said.how === "question" ? "fell" : "goes";
}
/** What is on its way, in his words: without the line it lies on this device. */
const goesWord = (job: OpenJob): string => job.desk.word(job.desk.outbox.line && job.desk.device.online() ? "marks_goes" : "not_sent_yet");
const howLies = (job: OpenJob, id: string): How | "" => { const l = stackOf(job).laid.findLast((x) => x.id === id); return l ? howOf(job, l) : ""; };
/** What the frame has taken back whole (his 되돌리기, Ctrl+Z, a reason that he did not give) lies on the table again, in his hand. */
function settle(job: OpenJob): void {
  const s = stackOf(job);
  for (const l of [...s.laid]) {
    const said = l.tap === "" ? undefined : job.desk.said.get(l.tap);
    if (said?.how === "kept") l.kept = true;
    if (l.tap === "" || said || l.kept) continue;
    s.laid = s.laid.filter((x) => x !== l);
    lift(job, l.id, true);
  }
}
/** It rests on this device for its six seconds, and nothing of it is in the store. */
const inMoment = (job: OpenJob, l: Laid | undefined): boolean => l !== undefined && l.tap !== "" && !l.kept && job.desk.outbox.inMoment(l.tap);
/** He has changed a sheet that he laid down before the last one, and that still rests here: it goes once, as it is now, with no reason asked. */
const again = (job: OpenJob, x: Sheet): boolean => { const l = stackOf(job).laid.findLast((y) => y.id === x.id); return inMoment(job, l) && l!.as !== asNow(x) && x.objects.every((o) => { const [does, who] = x.is === "written" ? ["mark_answers", ""] : ["mark_paper", x.pupil]; return job.held(o, does, who) === "" || job.canReplace(o, does, who); }); };
/** Between his press and the answer: it is neither in his hand nor in the store. */
function under(job: OpenJob, x: Sheet): boolean {
  const how = howLies(job, x.id);
  return how === "waits" || how === "goes" || (how === "kept" && !x.stored && !x.gone && !x.absent && !x.left && x.objects.some((o) => job.held(o) !== ""));
}
/** Nobody has said anything about it to the store. */
const open = (job: OpenJob, x: Sheet): boolean => !x.stored && !x.absent && !x.left && !x.gone && !["waits", "goes", "kept"].includes(howLies(job, x.id));
function topOf(job: OpenJob, all = sheetsOf(job)): Sheet | undefined {
  const c = contentOf(job), s = stackOf(job), named = job.input["paper"];
  if (!c) return undefined;
  const x = all.find((y) => y.id === s.top.get(pileOf(c))) ?? (typeof named === "string" ? all.find((y) => y.is === "paper" && y.leaves.some((l) => l.key === named)) : undefined) ?? all.find((y) => open(job, y)) ?? all[0];
  // From now on only he, or a sheet that he lays down, changes what lies on top.
  if (x) s.top.set(pileOf(c), x.id);
  return x;
}
function lift(job: OpenJob, id: string, came = false): void {
  const c = contentOf(job), s = stackOf(job);
  if (!c) return;
  for (const k of ["marks.late", "pad.says"]) job.typed.delete(k);
  if (s.top.get(pileOf(c)) !== id) {
    for (const k of ["marks.pen", "pad.last"]) job.typed.delete(k);
    // Another sheet begins at its first number, however far down he was on the one before.
    (globalThis as { document?: Document }).document?.querySelector(".tool-drawer .inside")?.scrollTo(0, 0);
  }
  if (came && s.top.get(pileOf(c)) === id) return;
  s.top.set(pileOf(c), id);
  clearTimeout(s.still); s.rests = came ? id : "";
  if (came) s.still = setTimeout(() => { s.rests = ""; job.desk.touch(); }, RESTS_MS);
}
const cellsOf = (x: Sheet): Cell[] => x.leaves.flatMap((l) => l.cells);
const asNow = (x: Sheet): string => cellsOf(x).map((c) => (c.mark ?? "-") + (c.star ? "*" : "")).join(" ") + (x.score ? "|" + x.score.now : "");
const count = (x: Sheet, m: Mark, of: "mark" | "ink" = "mark"): number => cellsOf(x).filter((c) => c[of] === m).length;
const off = (x: Sheet, of: "mark" | "ink" = "mark"): number => count(x, "wrong", of) + count(x, "blank", of);
/** The share right of a sheet, as the record counts it. */
const share = (x: Sheet, of: "mark" | "ink" = "mark"): number => Math.round((100 * (cellsOf(x).length - off(x, of))) / Math.max(1, cellsOf(x).length));
/** Points are named where he typed them, and where they go back to the share right. In the common case nobody speaks of them. */
function pointsSaid(job: OpenJob, x: Sheet, of: "mark" | "ink"): string {
  if (!x.score) return "";
  const mine = of === "ink" ? x.score.ink : x.score.now;
  return mine !== "" ? job.desk.word("marks_marked_today_points", { n: mine }) : x.stored && moved(x.score) ? job.desk.word("marks_points_share", { n: share(x, of) }) : "";
}
const scoreOff = (x: Sheet): string => (!x.score || x.score.now === "" ? "" : !POINTS_RE.test(x.score.now) ? "marks_points_invalid" : Number(x.score.now) > 100 ? "points_over_100" : "");
/** Few numbers are named, many are counted. */
function sumOf(job: OpenJob, x: Sheet, of: "mark" | "ink" = "mark"): string {
  const w = words(job), one = (m: "wrong" | "blank"): string => { const l = cellsOf(x).filter((c) => c[of] === m).map((c) => c.label); return l.length === 0 ? "" : l.length > 4 ? w(m === "wrong" ? "marks_exam_wrong_n" : "marks_marked_today_blank_n", { n: l.length }) : w(m) + " " + l.join(", "); };
  return [[one("wrong"), one("blank")].filter(Boolean).join(" · ") || w("marks_exam_all_right"), pointsSaid(job, x, of)].filter(Boolean).join(" · ");
}

// ---- What the hand does ------------------------------------------------------------------------------------------

const penOf = (job: OpenJob): Pen => (job.typed.get("marks.pen") as Pen | undefined) ?? "wrong";
const numbers = (s: Set<number>): string => [...s].sort((a, b) => a - b).join(" ");
/** He writes on a sheet that he has laid down and that has not left the device yet: it is in his hand again. */
function inHand(job: OpenJob, sheet: string): void { if (stackOf(job).laid.at(-1)?.id === sheet) takeBack(job); else if (howLies(job, sheet) === "waits") unlay(job, sheet); }
/** The points of a DailyTest that he types instead of the share right; empty gives them back to it. */
function scoreIs(job: OpenJob, sheet: string, typed: string): void {
  const x = sheetsOf(job).find((y) => y.id === sheet);
  if (!x?.score || x.gone || x.left || resting(job, x)) { job.desk.touch(); return; }
  inHand(job, sheet); job.typed.delete("marks.late");
  const to = typed.replace(",", ".").replace(/[^0-9.]/g, "").slice(0, 12), { [sheet]: _was, ...rest } = (job.edits["paper_points"] as Record<string, string> | undefined) ?? {};
  job.set({ paper_points: to === x.score.ink ? rest : { ...rest, [sheet]: to } }, true);
}
/** The pen meets a number. The same pen once more takes its mark away again. */
function prick(job: OpenJob, sheet: string, cell: string, pen: Pen): void {
  const c = contentOf(job), find = (): Sheet | undefined => sheetsOf(job).find((y) => y.id === sheet), first = find();
  if (!c || !first || first.left || first.absent) { job.desk.touch(); return; }
  if (resting(job, first)) return;
  if (first.gone) { correct(job, first, cell); return; }
  inHand(job, sheet);
  const x = find() ?? first, at = cellsOf(x).find((y) => y.id === cell);
  if (!at) return;
  for (const k of ["marks.late", "pad.says"]) job.typed.delete(k);
  job.typed.set("pad.last", String(at.no));
  if (x.is === "paper") {
    const info = c.runs.find((r) => r.id === sheet)!, now = new Map(marksForRun(job, info)), mark = pen === "blank" ? "blank" : "wrong";
    if (now.get(at.no) === mark) now.delete(at.no); else now.set(at.no, mark);
    job.set({ marks: { ...((job.edits["marks"] as AllPaperMarks | undefined) ?? {}), [sheet]: Object.fromEntries([...now].map(([n, m]) => [String(n), m])) } });
  } else if (x.is === "written") {
    const key = cell.slice(3), { [key]: _was, ...rest } = (job.edits["written"] as Written | undefined) ?? {}, a = c.written?.answers.find((y) => y.key === key);
    // What was never marked goes back to that; what the store or his paper calls wrong becomes right.
    const next = pen === "star" ? null : at.mark !== pen ? pen : pen !== "right" && (at.ink !== null || a?.prefilled === true) ? "right" : null;
    job.set({ written: next ? { ...rest, [key]: next } : rest });
  } else {
    const row = examRow(job, c.exam!, x.pupil), n = at.no, to = pen === "blank" ? "blank" : "wrong";
    if (pen === "star") { if (!row.unsolved.delete(n)) { row.unsolved.add(n); if (!row.blank.has(n)) row.wrong.add(n); } }
    else if (at.mark === to) for (const col of ["wrong", "blank", "unsolved"] as const) row[col].delete(n);
    else { row[to].add(n); row[to === "blank" ? "wrong" : "blank"].delete(n); }
    job.set({ exam_rows: { ...((job.edits["exam_rows"] as ExamRowsEdit | undefined) ?? {}), [sheet]: { wrong: numbers(row.wrong), blank: numbers(row.blank), unsolved: numbers(row.unsolved) } } });
  }
}
/** A sheet that has left the list is corrected where its paper lies alone. */
function correct(job: OpenJob, x: Sheet, cell = ""): void {
  const paper = (x.leaves.find((l) => l.cells.some((c) => c.id === cell)) ?? x.leaves[0])?.key ?? "";
  void job.desk.openJob("marks", x.pupil || job.subject, { ...(x.pupil ? { student: x.pupil } : {}), day: job.day, paper });
}
/** The figures that he types, on the sheet that lies on top. */
function typist(job: OpenJob, x: Sheet | undefined): ReturnType<typeof typing> {
  const cell = (n: number): Cell | undefined => { const now = x && sheetsOf(job).find((y) => y.id === x.id); return now && cellsOf(now).find((c) => c.no === n); }, put = (n: number, pen: Pen): void => { const c = cell(n); if (x && c) prick(job, x.id, c.id, pen); }, wrong = (n: number): Mark | null => { const m = cell(n)?.mark ?? null; return m === "right" ? null : m; };
  return typing(job.typed, x ? { all: cellsOf(x).map((c) => c.no), has: (n) => wrong(n) !== null, turn: (n) => put(n, penOf(job)), empty: (n) => put(n, "blank"), clear: (n) => put(n, wrong(n) ?? "wrong"), touch: () => job.desk.touch() } : null);
}

// ---- Laying a sheet down, and taking it back ---------------------------------------------------------------------

/** What waits in this tool for its turn has not been given to the frame yet: the last of it is let go. The frame asks this after its own (desk.takeBack). */
function letGo(o: OpenJob): boolean {
  const s = stackOf(o), last = s.laid.at(-1);
  if (!last || !s.wishes.some((x) => x.id === last.id)) return false;
  unlay(o, last.id); lift(o, last.id); o.desk.touch();
  return true;
}
/** It waits for his reason, and nothing of it has gone out. */
const asked = (job: OpenJob, l: Laid): boolean => l.tap !== "" && job.desk.why?.required === true && job.desk.why.tap === l.tap;
/** May one press still take it back whole? Only then the key says so. */
const loose = (job: OpenJob, l: Laid): boolean => howOf(job, l) === "waits" || asked(job, l) || (inMoment(job, l) && job.momentObjects().at(-1)?.tap === l.tap);
/**
 * The one way back, the same as Ctrl+Z: a judgement rests on the device for six seconds, and so long it comes back whole. False: it is out
 * of the house, and only a correction with its reason changes it. It speaks of the sheet that he laid down last, and never of another one.
 */
export function takeBack(o: OpenJob): boolean {
  settle(o);
  const last = stackOf(o).laid.at(-1);
  if (!last || !loose(o, last)) return false;
  if (asked(o, last)) o.desk.cancelWhy(); else o.desk.takeBack();
  settle(o);
  return !stackOf(o).laid.includes(last);
}
/** He pulls the edge of the sheet that he laid down last. */
function pull(job: OpenJob): void {
  typist(job, topOf(job)).meant();
  settle(job);
  const l = stackOf(job).laid.at(-1), how = l ? howOf(job, l) : "";
  if (!l || takeBack(job)) { job.desk.touch(); return; }
  const x = sheetsOf(job).find((y) => y.id === l.id);
  lift(job, l.id);
  if (how === "kept" && x?.absent) { absent(job, x); return; }
  if (how !== "fell") { if (x?.gone && l.what === "marks") { correct(job, x); return; } job.typed.set("marks.late", "marks_late"); }
  job.desk.touch();
}

function unlay(job: OpenJob, id: string): void { const s = stackOf(job); s.wishes = s.wishes.filter((x) => x.id !== id); s.laid = s.laid.filter((l) => l.id !== id); }
/** What can go goes, in his order. Nothing overtakes, and nothing is lost without a word. */
function pump(job: OpenJob): void {
  const s = stackOf(job), later = (): void => { s.timer = setTimeout(() => pump(job), WAIT_MS); }, back = (id: string): void => { unlay(job, id); lift(job, id); job.desk.touch(); };
  clearTimeout(s.timer); s.timer = undefined;
  for (let x = s.wishes[0]; x; x = s.wishes[0]) {
    // The points of a test are counted by the service: without its draft it cannot go, and he sees it lie on the table again.
    if (x.draft && !job.ready && job.why !== "") { back(x.id); continue; }
    // A paper is made of what stands on this page alone: only the points of a test wait for the draft. The sheet of the next pupil of an exam
    // follows at once: the frame sends that of the one before off with it, and never puts one in the place of the other.
    if (x.objects.some((o) => job.held(o, x.does, x.student) !== "" && !job.canReplace(o, x.does, x.student)) || job.desk.why?.required === true || (x.draft && !job.ready)) {
      for (const m of job.momentObjects()) job.desk.outbox.releaseMoment(m.tap);
      later(); return;
    }
    const { id } = x, tap = x.go();
    if (tap === "") { later(); return; }
    s.wishes.shift();
    const l = s.laid.findLast((y) => y.id === id);
    if (tap === null) back(id); else if (l) l.tap = tap;
  }
}
function lay(job: OpenJob, x: Sheet, what: Laid["what"], wish: Omit<Wish, "id">, stays = false): void {
  const s = stackOf(job);
  s.laid = [...s.laid.filter((l) => l.id !== x.id), { id: x.id, name: x.name, what, sum: what === "marks" ? sumOf(job, x) : "", n: off(x), as: asNow(x), tap: "", kept: false }];
  s.wishes.push({ id: x.id, ...wish });
  pump(job);
  const all = sheetsOf(job), at = all.findIndex((y) => y.id === x.id), next = stays ? undefined : [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))].find((y) => open(job, y));
  if (next) lift(job, next.id, true);
  job.desk.touch();
}
/** Every press of this tool leaves here, and rests on the device for its moment, in which it comes back whole. */
const send = (job: OpenJob, press: Record<string, unknown>, ask?: Why, carried: readonly string[] = [], moment = true): string => job.give(press, ask, undefined, carried, undefined, { moment });

const revision = (job: OpenJob, object: string, told: string): string => job.answer?.saw?.[object] ?? (told || job.desk.revisionOf(object));
/** Whose marks a press corrects: it stands on the slip that asks why, in his colour. */
function whom(job: OpenJob, press: Record<string, unknown>): { name: string; css: Record<string, string> } | undefined {
  const pupil = typeof press["student"] === "string" ? press["student"] : job.pupil;
  if (!pupil) return undefined;
  return { name: contentOf(job)?.exam?.pupils.find((p) => p.student === pupil)?.name || job.desk.nameOf(pupil), css: whose(pupil) };
}
const why = (job: OpenJob, x: Sheet): Why => ({ is: "correction", was: sumOf(job, x, "ink"), now: sumOf(job, x) });
/** The main key: what stands on the sheet at the moment when it goes is what goes. */
function keep(job: OpenJob, id: string): void {
  const x = sheetsOf(job).find((y) => y.id === id), c = contentOf(job);
  if (!c || !x || mainOf(job, x).off) { job.desk.touch(); return; }
  if (x.is === "paper") lay(job, x, "marks", { does: "mark_paper", student: x.pupil, objects: x.objects, draft: false, go: () => {
    const now = contentOf(job) ?? c, info = now.runs.find((r) => r.id === id), sheet = info && paperSheet(job, now, info);
    if (!info || !sheet || (sheet.stored && !sheet.changed) || scoreOff(sheet) !== "") return null;
    const saw = sawForRun(job, info), edit = (job.edits["marks"] as AllPaperMarks | undefined)?.[id], n = job.typed.get(countKey(id)), typed = (job.edits["paper_points"] as Record<string, string> | undefined)?.[id];
    // Points that he typed go along with every press of this sheet, so that new marks never drop them; empty ones give them back.
    const points = sheet.score && (sheet.score.now !== "" || sheet.score.ink !== "") ? { final_points: sheet.score.now } : {};
    const tap = send(job, { ...markedAs(runNow(job, info), marksForRun(job, info), job.day, (no) => itemOfSheetNumber(info, no)), ...points, saw }, sheet.stored ? why(job, sheet) : undefined);
    if (tap !== "" && (edit !== undefined || n !== undefined)) queueClear(job, { tap, field: "marks", key: id, snapshot: edit !== undefined ? canonical(edit) : "", objects: Object.keys(saw), ...(n !== undefined ? { padCountKey: countKey(id), padCountSnapshot: n } : {}) });
    if (tap !== "" && typed !== undefined) queueClear(job, { tap, field: "paper_points", key: id, snapshot: canonical(typed), objects: Object.keys(saw) });
    return tap;
  } }, x.stored);
  else if (x.is === "exam") lay(job, x, "marks", { does: "mark_paper", student: x.pupil, objects: x.objects, draft: false, go: () => {
    // He may look at another exam meanwhile: this press speaks of the one on which it was made.
    const now = contentOf(job)?.exam, ex = now?.key === x.exam ? now : c.exam!, ep = ex.pupils.find((p) => p.student === x.pupil)!, sheet = examSheet(job, ex, ep), edit = (job.edits["exam_rows"] as ExamRowsEdit | undefined)?.[id];
    if (sheet.stored && !sheet.changed) return null;
    const row = examRow(job, ex, ep.student), n = examCount(job, ex), made = buildExamPressWrong(ex, n, numbers(row.wrong), numbers(row.blank), numbers(row.unsolved), new Set(ep.unsolved));
    if (!made.ok) return null;
    const saw = { ["paper:" + ex.key]: revision(job, "paper:" + ex.key, now === ex ? ex.revision : ""), ...(ep.sitting ? { ["sitting:" + ep.sitting]: revision(job, "sitting:" + ep.sitting, ep.sitting_revision) } : {}) };
    const tap = send(job, { do: "mark_paper", papers: [ex.key], student: ep.student, on: job.day, items_total: n, wrong: made.wrong, saw }, sheet.stored ? why(job, sheet) : undefined);
    if (tap !== "" && edit !== undefined) queueClear(job, { tap, field: "exam_rows", key: id, snapshot: canonical(edit), objects: Object.keys(saw) });
    return tap;
  } }, x.stored);
  else {
    // The key has said it in words: what he did not touch is right.
    const rest = cellsOf(x).filter((y) => y.mark === null), fixes = cellsOf(x).filter((y) => y.ink !== null && y.mark !== y.ink), { word } = job.desk;
    if (rest.length > 0) job.set({ written: { ...((job.edits["written"] as Written | undefined) ?? {}), ...Object.fromEntries(rest.map((y) => [y.id.slice(3), "right"])) } });
    const said = (of: "ink" | "mark"): string => fixes.slice(0, 4).map((y) => word.call(job.desk, "item_n", { n: y.label }) + " " + word.call(job.desk, y[of] === "right" ? "marks_right" : y[of]!)).join(", ");
    lay(job, x, "marks", { does: "mark_answers", student: "", objects: x.objects, draft: true, go: () => {
      const wi = contentOf(job)?.written;
      // Another test may lie there by now: this press speaks of the one on which it was made.
      if (!wi || wi.sitting !== x.id || pointsOff(wi) !== "" || wi.answers.some((a) => a.choice === null)) return null;
      const points = wi.final_points.trim(), saw = Object.fromEntries([["sitting:" + wi.sitting, wi.revision], ...wi.answers.map((a) => ["attempt_item:" + a.key, a.revision])].map(([o, r]) => [o, revision(job, o!, r!)]));
      // One answer that was marked before is changed: the store asks why, whether or not others get their first mark with it.
      return send(job, { do: "mark_answers", sitting: wi.sitting, answers: wi.answers.map((a) => ({ attempt_item: a.key, result: a.choice! })), ...(points !== "" && POINTS_RE.test(points) ? { final_points: points } : {}), saw },
        fixes.length > 0 ? { is: "correction", was: said("ink"), now: said("mark") } : undefined, ["written", "final_points"]);
    } }, true);
  }
}
/** Did not sit it, and the way back from it. */
function absent(job: OpenJob, x: Sheet): void {
  const leaves = !x.absent, left = "left_out:exam_marks|" + x.id, was = contentOf(job)?.exam;
  if (x.stored || (leaves && (x.gone || under(job, x)))) { job.desk.touch(); return; }
  // The way back does not rest: he wants to mark the sheet now.
  const go = (): string => send(job, { do: "leave_out", what: "exam_marks", object: x.id, student: x.pupil, on: job.day, in_force: leaves, saw: { [left]: [contentOf(job)?.exam, was].find((ex) => ex?.key === x.exam)?.pupils.find((p) => p.student === x.pupil)?.left_out_revision || job.desk.revisionOf(left) } }, undefined, [], leaves);
  if (leaves) { lay(job, x, "absent", { does: "leave_out", student: x.pupil, objects: [left], draft: false, go }); return; }
  unlay(job, x.id); go(); job.desk.touch();
}

const pointsOff = (wi: WrittenOf): string => (wi.points_required ? "points_missing" : wi.points_invalid ? "marks_points_invalid" : "");
interface Main { id: string; text: string; small: string; off: string; go: () => void }
/** The one key: it says whose sheet it is and what it will store. It rests while a sheet comes to lie there, and while he is asked for a reason. */
function mainOf(job: OpenJob, x: Sheet): Main { const m = mainNow(job, x); return m.off ? m : { ...m, off: job.desk.why?.required ? "say_why_first" : resting(job, x) ? "marks_rests" : "" }; }
const resting = (job: OpenJob, x: Sheet): boolean => stackOf(job).rests === x.id;
function mainNow(job: OpenJob, x: Sheet): Main {
  const w = words(job), wrong = count(x, "wrong"), blank = count(x, "blank"), rest = x.is === "written" ? cellsOf(x).filter((c) => c.mark === null).length : 0;
  const id = x.is === "paper" ? "keep:" + x.id : x.is === "exam" ? "exam-next:" + x.pupil : rest > 0 ? "written:rest" : "written:keep", key = (text: string, no = ""): Main => ({ id, text, small: x.name, off: no, go: () => keep(job, x.id) });
  // Nothing to store here: the way leads on to the next sheet, where there is one.
  const on = (no: string, text: string): Main => { const next = sheetsOf(job).find((y) => y.id !== x.id && open(job, y)); return next ? { id: "next:" + next.id, text: w("marks_next"), small: next.name, off: "", go: () => { lift(job, next.id, true); job.desk.touch(); } } : key(text, no); };
  if (under(job, x) && !again(job, x)) return on("pressed_now", goesWord(job));
  if (x.absent) return on("did_not_sit", w("did_not_sit"));
  if (x.left) return on("left_out", w("marks_not_done"));
  // Not taken, and marked by somebody else meanwhile: what stands there is looked at and corrected in a tool of its own.
  if (x.gone && howLies(job, x.id) === "fell") return { id: "correct:" + x.id, text: w("marks_marked_today_open"), small: x.name, off: "", go: () => correct(job, x) };
  if (x.gone || (x.stored && !x.changed)) return on("nothing_changed", w("kept"));
  if (cellsOf(x).length === 0) return key(w("keep"), x.is === "written" ? "marks_written_none" : "how_many_items");
  const wi = x.is === "written" ? contentOf(job)?.written : null, no = wi && rest === 0 && job.ready ? pointsOff(wi) : scoreOff(x);
  // What he typed stands on the key that stores it, also when only a mark is changed.
  if (x.score && x.score.now !== "") return key(w("marks_keep_points", { n: x.score.now }), no);
  if (rest > 0) return key(wrong + blank === 0 ? w("all_right") : w("marks_rest_right", { n: rest }));
  if (x.stored) return key(w("marks_keep_changed"), no);
  return key(wrong + blank === 0 ? w("all_right") : blank === 0 ? w("marks_keep_wrong", { n: wrong }) : wrong === 0 ? w("marks_keep_blank", { n: blank }) : w("marks_keep_both", { n: wrong + blank }), no);
}

// ---- The foot ----------------------------------------------------------------------------------------------------

/** His red pen: a ring for right, one stroke for wrong, a line for nothing written, a star for what stayed unsolved. */
const DRAWN: Readonly<Record<Pen, string>> = {
  right: "M34 9C22 3 7 10 6 24c-1 12 9 19 20 18 12-1 18-10 17-20C42 13 33 7 21 8", wrong: "M39 7L9 41", blank: "M7 25c10-3 23 2 34-1", star: "M24 7l5 12 13 1-10 8 3 13-11-7-11 7 3-13-10-8 13-1z",
};
const drawn = (cls: string, p: Pen): Node0 => h("svg", { class: cls, viewBox: "0 0 48 48", "aria-hidden": "true" }, h("path", { d: DRAWN[p] }));
const PENS: Readonly<Record<Sheet["is"], readonly Pen[]>> = { paper: ["wrong", "blank"], written: ["right", "wrong", "blank"], exam: ["wrong", "blank", "star"] };
const penWord = (p: Pen): string => (p === "right" ? "marks_right" : p === "star" ? "marks_pen_star" : p);
/** Whose colour: that of the pupil on every board, and that of the bench for one who is on none today. */
const whose = (pupil: string): Record<string, string> => ({ "--who": "var(--c-" + pupil + ", var(--machine))", "--on-who": "var(--on-c-" + pupil + ", var(--on-machine))" });
/** Two papers often begin alike and end in (1) and (2): where a title has no room its middle goes, never its end. */
function cut(title: string): Child {
  const c = [...title];
  if (c.length < 10) return title;
  const space = c.indexOf(" ", c.length - 8), at = space >= 0 && c.length - space > 3 ? space + 1 : c.length - 8;
  return h("span", { class: "marks-cut" }, h("span", null, c.slice(0, at).join("")), h("span", null, c.slice(at).join("")));
}
/** In the corner of a marked paper: the ring of his pen, or how many are off. */
const score = (n: number): Node0 => h("i", { class: "marks-score ink", "aria-hidden": "true" }, n === 0 ? drawn("ring", "right") : "−" + n);

function pens(job: OpenJob, x: Sheet): Node0 {
  const w = words(job), now = penOf(job);
  return h("div", { key: "pens", class: "marks-pens", role: "group", "aria-label": w("marks_pens") }, PENS[x.is].map((p) => h("button", { key: p, type: "button", class: "marks-pen " + p, "data-press": "pen:" + p, "aria-pressed": String(p === now), press: () => { typist(job, x).meant(); job.typed.set("marks.pen", p); job.desk.touch(); } }, drawn("sign", p), h("span", null, w(penWord(p))))));
}
/** The edge of the sheet that he laid down last. Its place is there from the beginning, so that nothing moves when one comes to lie in it. */
function tray(job: OpenJob): Node0 {
  const w = words(job), l = stackOf(job).laid.at(-1), how = l ? howOf(job, l) : "";
  if (!l || how === "") return h("span", { key: "tray", class: "marks-tray empty", "aria-hidden": "true" });
  const exam = contentOf(job)?.exam, pupil = exam && l.id.startsWith(exam.key + "|") ? l.id.slice(exam.key.length + 1) : job.pupil, stuck = l.what === "left" && how === "kept";
  const does = how === "fell" ? "marks_fell" : loose(job, l) || (l.what === "absent" && how === "kept") ? "marks_take_back" : stuck ? "marks_cannot_back" : how === "kept" ? "marks_marked_today_open" : "", what = l.what === "marks" ? l.sum : w(l.what === "absent" ? "marks_absent" : "marks_not_done");
  return h("button", { key: "tray:" + l.id, type: "button", class: "marks-tray is-" + how, "data-press": "marks:back", css: whose(pupil), "aria-label": l.name + ", " + what + ". " + (does ? w(does) : goesWord(job)), "aria-disabled": stuck ? "true" : undefined, press: () => { if (!stuck) pull(job); else job.desk.touch(); } },
    h("strong", null, cut(l.name)), h("span", null, h("b", null, stuck ? what : does ? w(does) : goesWord(job)), l.what === "marks" ? (how === "kept" ? score(l.n) : how !== "fell" && h("i", { class: "marks-score lit" }, l.n === 0 ? drawn("ring", "right") : l.n)) : !stuck && h("small", null, what)));
}
/** What he must do first stands on the key itself; the other reasons are seen on the sheet. */
const SAID_ON_KEY: ReadonlySet<string> = new Set(["how_many_items", "points_missing", "marks_points_invalid", "points_over_100", "marks_written_none"]);
function hand(job: OpenJob): Child {
  settle(job);
  const x = topOf(job);
  if (!x) return null;
  const m = mainOf(job, x), w = words(job);
  return h("div", { key: "hand", class: "marks-hand", css: whose(x.pupil) }, pens(job, x), tray(job),
    h("button", { key: "main:" + x.id, type: "button", class: resting(job, x) ? "yellow key main marks-main comes" : "yellow key main marks-main", "data-press": m.id, "aria-disabled": m.off ? "true" : undefined, "aria-label": [m.text, m.small, m.off && w(m.off)].filter(Boolean).join(". "),
      press: () => { if (m.off) { job.desk.touch(); return; } if (typist(job, x).meant()) m.go(); } },
      h("span", { class: "face" }, h("small", { class: "whose" }, cut(m.small)), h("span", null, SAID_ON_KEY.has(m.off) ? w(m.off) : m.text))));
}
/** What the foot says while nothing else is to be said: what is in his hand, and whether it is stored. */
function says(job: OpenJob, is: string): string | undefined {
  const w = words(job), x = topOf(job);
  // A number that is not there, and a way back that is none, are said at once, also while a press is on its way.
  if (["refused", "changed", "no_line"].includes(is) || !x || cellsOf(x).length === 0) return undefined;
  if (job.typed.has("pad.says")) return w("no_such_number", { n: job.typed.get("pad.says")! });
  if (job.typed.has("marks.late")) return w(job.typed.get("marks.late")!);
  // The last one rests on this device: what lies in his hand now comes first, and the sheet in the foot says of itself that it can come back.
  const l = stackOf(job).laid.at(-1), moment = is === "pressed" && !job.desk.why?.required, rests = moment && (x.changed || x.stored);
  if (moment && !rests && x.is === "exam" && inMoment(job, l)) return l!.name + ": " + w("marked_moment");
  if (!rests && !["idle", "making", "off", "kept"].includes(is)) return undefined;
  if (under(job, x) && !again(job, x)) return undefined;
  if (x.absent || x.left) return w(x.absent ? "did_not_sit" : "left_out");
  if (x.changed) return w("marks_unsaved", { what: (off(x) > 0 || (x.score !== null && x.score.now !== "")) && !x.stored ? sumOf(job, x) : w("marks_changed") });
  if (x.stored) return w("marks_stored_why", { what: sumOf(job, x, "ink") });
  return w("marks_press_wrong_only");
}

// ---- The table -----------------------------------------------------------------------------------------------------

function cellView(job: OpenJob, x: Sheet, c: Cell, digits: string, first: boolean): Node0 {
  const w = words(job), shown: Mark | null = c.mark ?? (c.ink !== null ? "right" : null), asks = x.is === "written" && c.mark === null, typed = digits !== "" && Number(digits) === c.no;
  // Light is in his hand, ink is in the store. A number that he takes off a stored sheet is light too, until it is kept.
  const how = c.mark === c.ink ? (c.mark === null ? "" : "ink") : "light";
  return h("button", {
    key: c.id, type: "button", class: ["marks-no", shown, how, asks && "asks", c.star && "starry", c.star && c.inkStar && "star-ink", typed && "typed"].filter(Boolean).join(" "), css: first && x.is !== "written" ? { "--c5": ((c.no - 1) % 5) + 1, "--c10": ((c.no - 1) % 10) + 1 } : {},
    "data-press": c.id, "data-number": x.id + "|" + c.no, "aria-pressed": String(c.mark === "wrong" || c.mark === "blank"), "aria-disabled": x.absent || x.left || resting(job, x) ? "true" : undefined,
    "aria-label": [w("item_n", { n: c.label }), c.mark ? w(penWord(c.mark)) : asks ? w("ungraded") : "", c.star ? w("marks_pen_star") : ""].filter(Boolean).join(", "),
    press: () => { const t = typist(job, x); job.typed.delete("pad.typing"); if (typed) t.stop(); else t.meant(); prick(job, x.id, c.id, penOf(job)); }, hold: () => { typist(job, x).stop(); prick(job, x.id, c.id, "blank"); },
  }, h("b", null, c.label, shown && drawn("stroke", shown)), c.star && drawn("star", "star"), c.points !== "" ? h("small", { class: "marks-pts" }, w("marks_marked_today_points", { n: c.points })) : shown === "blank" && h("small", null, w("blank")));
}
/** The edges of the pile: every sheet that he has to mark, where it always lies, with what stands on it. */
function edges(job: OpenJob, all: readonly Sheet[], top: Sheet): Child {
  if (all.length < 2) return null;
  const w = words(job);
  return h("div", { key: "edges", class: "marks-edges of-" + top.is }, all.map((x) => {
    const fell = howLies(job, x.id) === "fell", goes = under(job, x), done = x.stored && !x.changed, n = off(x), quiet = x.absent ? w("marks_absent") : x.left ? w("marks_not_done") : "";
    const state = fell ? w("marks_fell") : goes ? goesWord(job) : quiet || (done ? w("marks_is_stored", { what: sumOf(job, x, "ink") }) : x.changed ? w("marks_unsaved", { what: n > 0 ? sumOf(job, x) : w("marks_changed") }) : "");
    return h("button", { key: x.id, type: "button", class: ["marks-edge", x.id === top.id && "is-top", done && "is-done", quiet && "is-off", fell && "is-fell"].filter(Boolean).join(" "), css: whose(x.pupil), "data-press": "top:" + x.id, "aria-pressed": String(x.id === top.id), "aria-label": [x.name, state].filter(Boolean).join(", "), press: () => { typist(job, top).meant(); lift(job, x.id); job.desk.touch(); } },
      h("strong", null, cut(x.name)), fell ? h("i", { class: "marks-score bad" }, "!") : goes ? h("i", { class: "marks-score" }, "…") : quiet ? h("small", null, quiet) : done ? score(n) : x.changed ? h("i", { class: "marks-score lit" }, n) : null);
  }));
}
function countField(job: OpenJob, c: Content, x: Sheet): Child {
  if (!x.blind || x.gone || x.stored) return null;
  const ex = x.is === "exam" ? c.exam : null, id = ex ? ex.key : x.id, value = ex ? examCount(job, ex) : Number(job.typed.get(countKey(id)) ?? 0);
  return h("label", { key: "count", class: "how-many" }, h("span", null, job.desk.word("how_many_items")), h("input", { type: "text", inputmode: "numeric", autocomplete: "off", maxlength: 3, "data-field": "count:" + id, value: value > 0 ? String(value) : "", input: (v) => {
    const n = Math.min(200, Number(v.replace(/\D/g, "")));
    if (ex) { const { [ex.key]: _was, ...rest } = (job.edits["counts"] as Record<string, number> | undefined) ?? {}; job.set({ counts: n > 0 ? { ...rest, [ex.key]: n } : rest }, true); } else { job.typed.set(countKey(id), String(n)); job.desk.touch(); }
  } }));
}
function pointsField(job: OpenJob, wi: WrittenOf): Node0 {
  const w = words(job), own = job.edits["final_points"], hint = pointsOff(wi) ? (wi.points_required ? "marks_points_required" : "marks_points_invalid") : wi.auto_points !== null && own === undefined ? "marks_points_auto" : "marks_points_manual";
  return h("label", { key: "points", class: "marks-points" }, h("span", null, w("marks_final_points")), h("input", { type: "text", inputmode: "decimal", autocomplete: "off", "data-field": "final_points", value: typeof own === "string" ? own : wi.final_points, input: (v) => job.set({ final_points: v }, true) }), h("small", { class: pointsOff(wi) ? "marks-warn" : "" }, w(hint)));
}
/** One small field that shows the share right: a touch opens the pad of the device for another number (R23). It takes no line of its own. */
function scoreField(job: OpenJob, x: Sheet): Child {
  if (!x.score || x.gone || x.left) return null;
  const w = words(job), his = x.score.now !== "";
  return h("label", { key: "score", class: his ? "marks-own is-his" : "marks-own" }, h("input", { type: "text", inputmode: "decimal", autocomplete: "off", maxlength: 5, "data-field": "paper_points:" + x.id, readonly: resting(job, x) ? "true" : undefined, placeholder: String(share(x)), value: x.score.now, "aria-label": w(his ? "marks_points_typed" : "marks_points_type", { n: share(x) }), input: (v) => scoreIs(job, x.id, v) }),
    h("span", { "aria-hidden": "true" }, w("marks_points_unit")), h("svg", { class: "sign", viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: "M4 20l1-5L16 4l4 4L9 19z" })));
}
/** Only where he typed one: that it is his, what the marks alone would give, and the one press back to that. */
function hisScore(job: OpenJob, x: Sheet): Child {
  if (!x.score || x.score.now === "" || x.gone || x.left) return null;
  const w = words(job), off = scoreOff(x), kept = x.stored && !moved(x.score) && x.changed;
  return h("div", { key: "his-score", class: "marks-his" }, h("span", { class: off ? "marks-warn" : "" }, off ? w(off) : w(kept ? "marks_points_stay" : "marks_points_his", { n: x.score.now })),
    h("button", { key: "back", type: "button", class: "marks-quiet", "data-press": "points:share", press: () => scoreIs(job, x.id, "") }, w("marks_points_share", { n: share(x) })));
}
const range = (l: Leaf): Child => l.cells.length > 0 && h("small", null, " " + l.cells[0]!.label + "–" + l.cells.at(-1)!.label);
const partsOf = (c: Content, x: Sheet): RunInfo["parts"] => (x.is === "paper" ? c.runs.find((r) => r.id === x.id)?.parts ?? [] : []);
const leavable = (job: OpenJob, c: Content, x: Sheet): RunInfo["parts"] => (x.stored || x.left || x.gone || under(job, x) ? [] : partsOf(c, x).filter((p) => p.state !== "marked" && p.state !== "waived"));
const answersFor = (x: Sheet): string => (x.is === "exam" ? x.exam : x.id);
function answersTableOf(job: OpenJob, c: Content, x: Sheet): AnswerTable | null {
  const t = c.answers_table;
  return t && job.edits["answers_for"] === answersFor(x) && (job.answer?.screen_only === true || t.refused || t.entries.every((e) => e.status === "not_read")) ? t : null;
}
function examStatus(job: OpenJob, ex: ExamInfo): Node0 {
  const w = words(job), away = ex.pupils.filter((p) => p.absent && !p.marked).length;
  return h("p", { key: "status", class: "marks-status", role: "status" }, h("b", null, ex.title), h("span", null, [ex.all_done ? w("marks_exam_done") : w("marks_exam_progress", { n: ex.pupils.filter((p) => p.marked).length, of: ex.pupils.length }), away > 0 ? w("marks_exam_absent_n", { n: away }) : ""].filter(Boolean).join(" · ")));
}
function table(job: OpenJob, c: Content, all: readonly Sheet[], x: Sheet): Node0 {
  const w = words(job), t = typist(job, x), ex = x.is === "exam" ? c.exam : null, wi = x.is === "written" ? c.written : null, waiting = wi ? cellsOf(x).filter((y) => y.mark === null).length : 0, out = leavable(job, c, x), shows = job.edits["answers_for"] === answersFor(x);
  const can = !x.gone && (wi ? wi.answers.some((a) => a.item !== "") : ex ? ex.items.length > 0 : true), done = x.stored && !x.changed;
  return h("div", { key: "pad", class: "light-table marks-table", keys: (key: string, focused: string) => (resting(job, x) && /^([0-9 B]|Enter|Backspace)$/.test(key) ? true : t.keys(key, focused)), "data-keys": "pad", css: whose(x.pupil) },
    ex && examStatus(job, ex), edges(job, all, x),
    h("section", { key: "sheet:" + x.id, class: ["marks-sheet", "is-" + x.is, x.daily && "is-daily", x.stored && "is-stored", (x.absent || x.left) && "is-off", under(job, x) && "is-under", resting(job, x) && "rests"].filter(Boolean).join(" "), "aria-label": x.name },
      h("div", { key: "head", class: "marks-head" }, h("h3", { class: x.is === "exam" ? "whose" : "" }, x.is === "exam" ? x.name : cut(x.leaves[0]!.title), x.is === "paper" && range(x.leaves[0]!)),
        done ? h("span", { class: "marks-corner" }, x.is !== "exam" && !c.marked_today.some((m) => m.paper === x.leaves[0]!.key || m.sitting === x.id) && h("small", null, w("marks_paper_standing")), score(off(x, "ink")))
          : x.is === "exam" && !x.stored && !x.gone ? h("button", { key: "absent", type: "button", class: "marks-quiet", "data-press": "exam-absent:" + x.pupil, "aria-pressed": String(x.absent), press: () => { t.meant(); absent(job, sheetsOf(job).find((y) => y.id === x.id) ?? x); } }, w(x.absent ? "marks_did_sit" : "did_not_sit"))
            : waiting > 0 ? h("small", null, w("marks_unmarked_left", { n: waiting })) : x.days > 0 && !x.stored && h("small", null, w("to_be_marked") + ", " + job.desk.age(x.days))),
      countField(job, c, x),
      x.leaves.map((l, i) => h("div", { key: l.key, class: "marks-leaf" }, i > 0 && h("h3", { class: "marks-band" }, l.title, range(l)), l.cells.length > 0 && h("div", { class: "marks-numbers", role: "group", "aria-label": l.title }, l.cells.map((y, at) => cellView(job, x, y, t.digits, at === 0))))),
      wi && pointsField(job, wi), wi?.has_ungraded && h("p", { key: "lms", class: "marks-note" }, w("marks_lms_counts_right")), wi?.prefilled_from_paper && h("p", { key: "pre", class: "marks-note" }, w("marks_prefilled_from_paper")),
      partsOf(c, x).some((p) => p.items.length === 0) && h("p", { key: "blind", class: "marks-note" }, w("marks_paper_no_items_hint")),
      (can || out.length > 0) && h("div", { key: "under", class: out.length > 1 ? "marks-under of-parts" : "marks-under" },
        can && h("button", { key: "answers", type: "button", class: "marks-quiet", "data-press": "answers:" + answersFor(x), "aria-expanded": String(shows), press: () => job.set({ answers_for: shows ? "" : answersFor(x) }) }, w(shows ? "marks_hide_answers" : "marks_see_answers")), scoreField(job, x),
        out.length > 1 && h("span", { key: "which", class: "marks-which" }, w("leave_out") + ":"), out.map((p) => h("button", { key: "leave:" + p.key, type: "button", class: "marks-quiet", "data-press": "leave-paper:" + p.key, "aria-label": w("leave_out") + " (" + p.title + ")", "aria-expanded": String(CONFIRM_LEAVE.get(job) === p.key), press: () => { t.meant(); if (CONFIRM_LEAVE.get(job) === p.key) CONFIRM_LEAVE.delete(job); else CONFIRM_LEAVE.set(job, p.key); job.desk.touch(); } }, out.length > 1 ? p.title : w("leave_out")))), hisScore(job, x),
      out.filter((p) => CONFIRM_LEAVE.get(job) === p.key).map((p) => leaveAsk(job, x, p))));
}
/** Below the key that asked, so that nothing comes to lie where he has just pressed. */
function leaveAsk(job: OpenJob, x: Sheet, p: RunInfo["parts"][number]): Node0 {
  const w = words(job), left = "left_out:paper|" + p.key, paper = "paper:" + p.key;
  const go = (): string => send(job, { do: "leave_out", what: "paper", object: p.key, ...(job.pupil ? { student: job.pupil } : {}), on: job.day, in_force: true, saw: { [left]: job.desk.revisionOf(left), [paper]: revision(job, paper, p.revision) } });
  return h("div", { key: "ask:" + p.key, class: "marks-ask", role: "group" }, h("p", null, w("marks_leave_confirm", { title: p.title })), h("div", null,
    h("button", { type: "button", class: "yellow key", "data-press": "leave-paper-yes:" + p.key, press: () => {
      CONFIRM_LEAVE.delete(job); rememberPaperTitle(job.desk, p.key, p.title);
      // One paper of a print goes; the others of it stay on the table.
      if (x.leaves.length > 1) { go(); job.desk.touch(); } else lay(job, x, "left", { does: "leave_out", student: job.pupil, objects: x.objects, draft: false, go });
    } }, h("span", { class: "face" }, w("marks_leave_yes"))),
    h("button", { type: "button", class: "marks-quiet", "data-press": "leave-paper-no:" + p.key, press: () => { CONFIRM_LEAVE.delete(job); job.desk.touch(); } }, w("never_mind"))));
}
/** Beneath the sheet, never between him and the numbers. */
function answersBlock(job: OpenJob, c: Content, x: Sheet): Child {
  const w = words(job), t = answersTableOf(job, c, x);
  return t && h("section", { key: "answers", class: "sheet marks-answers" }, h("h3", null, w("answers")),
    t.refused ? h("p", { class: "marks-warn" }, w("marks_answers_refused")) : h("dl", null, t.entries.map((e) => h("div", { key: "ans:" + e.number }, h("dt", null, String(e.number)), e.status === "found" && e.answer !== null ? h("dd", null, e.answer) : h("dd", { class: "marks-missing" }, w(e.status === "not_read" ? "marks_answer_not_read" : "no_answer_there"))))),
    t.truncated && h("p", { class: "marks-note" }, w("marks_answers_limit")), h("p", { class: "marks-note" }, w("marks_answers_note")));
}
/** The sheets of the pupils lie over each other: where several are pierced at one number, the light comes through. */
function common(job: OpenJob, ex: ExamInfo): Node0 {
  const w = words(job);
  return h("section", { key: "ex-common", class: "sheet marks-common" }, h("h3", null, w("marks_exam_common")), ex.common_unsolved.length === 0 ? h("p", { class: "marks-note" }, w("marks_exam_common_none")) : ex.common_unsolved.map((g, i) => h("div", { key: "cg:" + i }, h("h4", null, g.type_label ?? w("marks_type_unknown")),
    h("ul", null, g.items.map((it) => h("li", { key: "cn:" + it.number }, h("strong", null, w("item_n", { n: it.number })), h("span", null, it.pupils.join(", "))))))));
}
/** What else there is to mark: another kind of paper of this pupil, another exam. */
function piles(job: OpenJob, c: Content): Child {
  const w = words(job), kinds = ([["papers", "marks_printed_papers", c.runs.length > 0], ["written", "marks_written_answers", c.written !== null], ["exam", "marks_exam", c.exam !== null || c.exams_open.length > 0]] as const).filter((k) => k[2]);
  const line = (key: string, l: readonly { id: string; text: string; on: boolean; go: () => void }[]): Node0 => h("nav", { key, class: "marks-piles" }, l.map((m) => h("button", { key: m.id, type: "button", "data-press": m.id, "aria-pressed": String(m.on), press: () => { typist(job, topOf(job)).meant(); m.go(); } }, m.text)));
  return [kinds.length > 1 && line("modes", kinds.map(([mode, word]) => ({ id: "mode:" + mode, text: w(word), on: c.mode === mode, go: () => job.set({ mode }) }))),
    c.mode === "exam" && c.exams_open.length > (c.exam ? 1 : 0) && line("exams", c.exams_open.map((e) => ({ id: "exam-pick:" + e.key, text: e.title + " (" + e.marked + "/" + e.pupils + ")", on: c.exam?.key === e.key, go: () => job.set({ exam: e.key, mode: "exam" }) })))];
}

function drawMarks(job: OpenJob): Child {
  pruneSettledClears(job);
  settle(job);
  const w = words(job), c = contentOf(job);
  if (!c) return h("section", { key: "loading", class: "sheet" }, h("p", null, w(job.reading ? "reading_lms" : "not_known_yet")));
  const all = sheetsOf(job), x = topOf(job, all);
  return [piles(job, c), x ? table(job, c, all, x) : h("section", { key: "none", class: "sheet" }, h("p", null, w(c.mode === "exam" ? (c.exam ? "marks_no_pupils" : "marks_no_exams") : "marks_no_papers"))),
    x && answersBlock(job, c, x), c.mode === "exam" && c.exam && common(job, c.exam), drawMarkedToday(job, c)];
}

function markedTodaySummary(job: OpenJob, entry: MarkedTodayEntry): string {
  const w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill);
  const parts: string[] = [];
  if (entry.wrong === 0 && entry.blank === 0) parts.push(w("marks_exam_all_right"));
  else {
    if (entry.wrong > 0) parts.push(w("marks_exam_wrong_n", { n: entry.wrong }));
    if (entry.blank > 0) parts.push(w("marks_marked_today_blank_n", { n: entry.blank }));
  }
  if (entry.unsolved > 0) parts.push(w("marks_marked_today_unsolved_n", { n: entry.unsolved }));
  if (entry.final_points !== "") parts.push(w("marks_marked_today_points", { n: entry.final_points }));
  return parts.join(" · ");
}

function drawMarkedToday(job: OpenJob, c: Content): Node0 | null {
  const leftOutToday = c.left_out_today ?? [];
  if (c.marked_today.length === 0 && leftOutToday.length === 0) return null;
  const w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill);
  const student = typeof job.input["student"] === "string" ? job.input["student"] : "";
  const nameOf = (s: string): string => c.exam?.pupils.find((p) => p.student === s)?.name || job.desk.nameOf(s);
  const knownTitles = LEFT_PAPER_TITLES.get(job.desk);
  return h("section", { key: "marked-today", class: "sheet marks-marked-today" },
    h("h3", null, w("marks_marked_today")),
    h("ul", { class: "marks-today-rows" },
      c.marked_today.map((entry) => {
        const pupilName = !student && entry.student ? nameOf(entry.student) : "";
        const when = entry.marked_at ? job.desk.clockAt(entry.marked_at) : "";
        const label = [entry.title || w(entry.kind === "exam" ? "marks_exam" : "marks_printed_papers"), pupilName].filter(Boolean).join(" · ");
        const open = (): void => {
          if (entry.kind === "exam" && entry.paper !== "") {
            // The sheet of this very pupil lies on top, never that of another one.
            const id = examRowKey(entry.paper, entry.student || student);
            if (contentOf(job)?.exam?.key === entry.paper) { typist(job, topOf(job)).meant(); lift(job, id); job.desk.touch(); }
            else void job.desk.openJob("marks", "class", { day: job.day, exam: entry.paper }).then((j) => { if (j && sheetsOf(j).some((x) => x.id === id)) { lift(j, id); j.desk.touch(); } });
          } else if (entry.source === "paper" && entry.paper !== "") {
            const targetStudent = entry.student || student;
            void job.desk.openJob("marks", targetStudent || job.subject, { ...(targetStudent ? { student: targetStudent } : {}), day: job.day, paper: entry.paper });
          } else {
            const targetStudent = entry.student || student;
            void job.desk.openJob("marks", targetStudent || job.subject, { ...(targetStudent ? { student: targetStudent } : {}), day: job.day, sitting: entry.sitting });
          }
        };
        return h("li", { key: `mt:${entry.sitting}`, class: "marks-today-row" },
          h("div", { class: "marks-today-info" },
            h("strong", null, label),
            h("span", { class: "marks-note" }, [markedTodaySummary(job, entry), when].filter(Boolean).join(" · "))),
          h("button", {
            type: "button",
            class: "marks-quiet",
            "data-press": `marked-today:${entry.sitting}`,
            press: open,
          }, w("marks_marked_today_open")));
      }),
      leftOutToday.map((entry) => {
        const title = entry.title || (entry.what === "paper" ? knownTitles?.get(entry.object) : undefined) || w(entry.what === "exam_marks" ? "marks_exam" : "marks_left_out_paper");
        const pupilName = !student && entry.student ? nameOf(entry.student) : "";
        const label = [title, pupilName].filter(Boolean).join(" · ");
        const leftId = `left_out:${entry.key}`;
        const held = job.held(leftId);
        return h("li", { key: `lo:${entry.key}`, class: "marks-today-row" },
          h("div", { class: "marks-today-info" },
            h("strong", null, label),
            h("span", { class: "marks-note" }, w("left_out"))),
          entry.can_take_back && h("button", {
            type: "button",
            class: "marks-quiet",
            "data-press": `take-back:${entry.key}`,
            "aria-disabled": held !== "" ? "true" : undefined,
            "aria-label": held ? `${w("marks_take_back")}. ${w(held)}` : undefined,
            press: () => {
              if (held !== "") return;
              job.give({
                do: "leave_out",
                what: "exam_marks",
                object: entry.object,
                ...(entry.student ? { student: entry.student } : {}),
                on: entry.on_day || job.day,
                in_force: false,
                saw: { [leftId]: entry.revision || job.desk.revisionOf(leftId) },
              }, undefined, undefined, []);
            },
          }, w("marks_take_back")));
      })));
}

function buildExamPressWrong(
  ex: ExamInfo,
  itemsTotal: number,
  wrongRaw: string,
  blankRaw: string,
  unsolvedRaw: string,
  wasUnsolved: ReadonlySet<number>,
): { ok: true; wrong: { number: number; blank: boolean; unsolved?: boolean; item?: string }[] } | { ok: false; bad: number } {
  const wParsed = parseNumberList(wrongRaw);
  const bParsed = parseNumberList(blankRaw);
  const uParsed = parseNumberList(unsolvedRaw);
  for (const n of [...wParsed.invalid, ...bParsed.invalid, ...uParsed.invalid]) return { ok: false, bad: Number.isNaN(n) ? 0 : n };
  const all = new Set([...wParsed.valid, ...bParsed.valid, ...uParsed.valid]);
  for (const n of all) if (n < 1 || n > itemsTotal) return { ok: false, bad: n };
  const blankSet = new Set(bParsed.valid);
  const unsolvedSet = new Set(uParsed.valid);
  const wrong = [...all].sort((a, b) => a - b).map((number) => {
    const item = ex.items[number - 1];
    // Explicitly send unsolved: false when a previously unsolved mark is taken back (R83).
    const unsolved = unsolvedSet.has(number) ? true : wasUnsolved.has(number) ? false : undefined;
    return {
      number,
      blank: blankSet.has(number),
      ...(unsolved !== undefined ? { unsolved } : {}),
      ...(item ? { item } : {}),
    };
  });
  return { ok: true, wrong };
}

const face: Face = {
  kind: "marks",
  of: "both",
  screenOnly: ["answers_for"],
  waits: (r) => (r.part === "paper" && (r.state === "printed" || r.was === "on_drive")) || (r.part === "item" && r.state === "ungraded"),
  input: (p, row, day) => {
    if (row && row.day && row.day > day) return null;
    if (!p) {
      return row?.part === "paper" && row.kind === "exam" ? { day, exam: row.key } : { day };
    }
    if (row?.part === "paper") return { student: p.key, day, paper: row.key };
    if (row?.part === "item") return { student: p.key, day, sitting: sittingOf(row.key) };
    return { student: p.key, day };
  },
  draw: drawMarks, hand, says, whom, takeBack: letGo,
};

export default face;
