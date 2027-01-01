#!/usr/bin/env bun
/**
 * A false edu-ops for the invented class. Nothing it says is made up here: every answer is a recording of the real program
 * (recordings/), with the pupil, the day and the texts of the invented class put in place of the recorded ones. A field that the
 * recording does not have cannot be put in, and a case that nobody recorded stops the program instead of answering. For the few answers
 * that nobody could record it takes those of recordings/made-up.json, which were written after the source.
 * It keeps a small world of its own, so that a look after a dead call finds what really happened. No network, no lock, no LMS.
 *
 *   GANG_A_FAKE      how it answers: `ok` (default), or one mode for effects, or `clinic save=drift,print apply=die`
 *   GANG_A_FAKE_DIR  where its world lies; needed, because a world shared by accident would hide a second send
 *
 * Modes: ok · refused · drift · busy: nothing happened and it says so. · unverified: it happened, the answer does not know.
 * · unverified_absent: it did not, the answer does not know. · half: a part of it happened, the answer does not know which.
 * · die: it happened, the process is killed without a word. · die_before: killed before anything happened. · garbage: it happened,
 * the answer is no JSON. Where the real program was never seen to refuse the effect itself, `refused` refuses its plan.
 * One mode for all touches effects only; name a reading (`dailyrecord draft=busy`) to fail that.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOOKS, ITEM_TYPES, ITEMS, PUPIL_LIST, TODAY } from "../invented/class.ts";
import { REPORT_NO, REPORT_WARNINGS, reportForm, reportPage, type Total } from "../invented/report.ts";
import type { OpId } from "../ops/table.ts";
import { madeUp, realRecordings, recorded, recordings, type Meaning } from "../recordings/read.ts";
import { TEXT_LIMIT, textWidth } from "../rules.ts";

export const FAKE_MODES = ["ok", "refused", "drift", "unverified", "unverified_absent", "half", "busy", "die", "die_before", "garbage"] as const;
export type FakeMode = (typeof FAKE_MODES)[number];
type Obj = Record<string, unknown>;

/** A call that began, as the ledger of edu-ops knows it. */
interface Attempt {
  command: string; plan: string; subject: string; day: string;
  /** How much of it took effect: all, a part, nothing. */
  took: "all" | "part" | "none";
  /** The call itself saw the end of it. */
  settled: boolean;
  /** Names of its fields, for a record and a week. */
  fields: string[];
  /** A minute after the send the ledger dares to say `not found`; here the second look is a minute later. */
  looks: number;
  /** What he said about it, by field; "" for the whole. */
  told: Record<string, boolean>;
  /** A look has settled it: the ledger lists it no longer as open, and a new send is free again. */
  closed?: boolean;
  /** For a test to set: the LMS answered this send, and does not show it. Only then the ledger asks for his word; a send that got no answer it settles itself. */
  acknowledged?: boolean;
  /** For a test to set, of a message: the list cannot be read back to the day of the send, so the ledger says nothing and gives no digest. */
  listCut?: boolean;
  /** For a test to set: a clinic of an unsettled save can be found there, and edu-ops says whether it is the one asked for, or is too old to say it. */
  known?: "said" | "not_said";
  /** What was asked for: of a clinic its order, of a print its papers by content, their sheets and the printer. */
  change?: string; papers?: { name: string; sha256: string }[]; sheets?: number; printer?: string;
  /** The printer never answered the job: this host has no number of it. */
  unanswered?: boolean;
}
/** What has happened outside, as the LMS, the printer and the message service would know it. */
export interface World {
  /** Effects that took place, in order: the rehearsal counts them, and more than one of a plan is the bug it looks for. */
  done: { command: string; plan: string; subject: string; day: string }[];
  attempts: Attempt[];
  /** Rows of the record by `<student>|<day>`. A row nobody wrote into has a space and -1 in it, as on the real server. */
  rows: Record<string, Obj>;
  /** For a test to set, by `<student>|<day>`: what the draft writes from the LMS, as `composeFromFacts` does (S/dailyrecord-g3.ts:365-537). */
  drafts?: Record<string, DraftFromLms>;
  /** `<student>|<day>` the LMS does not have: the pupil is not yet in the class there. */
  no_row: string[];
  /** The form of each StudyReport by `<student>|<day>`, and the messages that went out. */
  reports: Record<string, Record<string, string>>; messages: { student: string; day: string }[];
  /** The texts of the week by the name of their field. */
  week: Record<string, string>;
  /** Types of items of which the cache of edu-ops has no page, and pupils whose whole history it has read. */
  not_cached?: string[]; histories?: string[];
  /** How the printer answers when it is asked itself: how many more times it lists the job; another one at that address; away. */
  printer?: { still?: number; another?: boolean; away?: boolean };
}
export interface DraftFromLms {
  /** `composed.progress`: each line with what it rests on, `attempt:<testing number>`. */
  progress: readonly { text: string; kind: "book_section" | "dailytest" | "grand_unit" | "prestudy"; sources: readonly string[] }[];
  /** The suggestion for the daily test; its sources are `attempt:<number>=<score>` (S/dailyrecord-g3.ts:570-597). */
  dailyTest?: { value: string | null; sources: readonly string[] } | undefined;
}
export const emptyWorld = (): World => ({ done: [], attempts: [], rows: {}, no_row: PUPIL_LIST.filter((p) => p.from > TODAY).map((p) => `${p.lms}|${TODAY}`), reports: {}, messages: [], week: {} });

const sha = (x: unknown): string => createHash("sha256").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex");
export interface Answer { exit: number | null; stdout: string }

// ---- Recordings as templates --------------------------------------------------------------------------------
let kept: ReturnType<typeof recordings> | null = null;
const all = (): ReturnType<typeof recordings> => (kept ??= [...recordings(), ...realRecordings(), ...madeUp()]);
interface Said { exit: number | null; body: Obj }
/** One recorded answer, to be changed and given. */
function say(op: OpId, meaning: Meaning, about = ""): Said {
  const r = recorded(all(), op, meaning, about);
  if (r.answer === null) throw new Error(`${op} ${meaning} ${about}: killed, there is no answer`);
  return { exit: r.exit, body: structuredClone(r.answer) };
}
const give = (s: Said): Answer => ({ exit: s.exit, stdout: `${JSON.stringify(s.body)}\n` });
/** Puts a value in every place of this name. A name that the real answer does not have is an error of this file. */
function put(s: Said, values: Obj, within: unknown = s.body): Said {
  for (const [name, value] of Object.entries(values)) {
    let n = 0;
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (typeof v === "object" && v !== null) for (const k of Object.keys(v)) { if (k === name) { (v as Obj)[k] = value; n++; } else walk((v as Obj)[k]); }
    };
    walk(within);
    if (!n) throw new Error(`no recording has the field ${name} here`);
  }
  return s;
}
const data = (s: Said): Obj => s.body["data"] as Obj;
/** A list as long as `values`, each made of a recorded line. */
function lines(owner: Obj, name: string, values: readonly Obj[], like: (v: Obj, i: number) => Obj = () => (owner[name] as Obj[])[0]!): void {
  const made = values.map((v, i) => { const line = structuredClone(like(v, i)); for (const k of Object.keys(v)) if (!Object.hasOwn(line, k)) throw new Error(`no recorded line of ${name} has ${k}`); return { ...line, ...v }; });
  if (!Array.isArray(owner[name])) throw new Error(`no recording has the list ${name} here`);
  owner[name] = made;
}

// ---- Which recording answers for which mode -----------------------------------------------------------------
interface Ways { op: OpId; plan: OpId | null; ok: string; refused?: [OpId, string]; drift?: string; busy?: string; unverified: string; absent: string; half?: string; open?: Open; again?: [Meaning, string] }
/** How it answers a new call while an old one is open. */
type Open = [Meaning, string];
const exam = (op: OpId, plan: OpId, refused?: [OpId, string]): Ways =>
  ({ op, plan, ok: "done", ...(refused ? { refused } : {}), drift: "twenty minutes ago", busy: "holds the account", unverified: "after it was done", absent: "after it was done", open: ["uncertain", "killed before"], again: ["uncertain", `${op}: done`] });
const WAYS: Readonly<Record<string, Ways>> = {
  "dailyrecord apply": { op: "dailyrecord.apply", plan: "dailyrecord.draft", ok: "saved whole", refused: ["dailyrecord.apply", "over the limit"], drift: "the row changed", busy: "holds the account", unverified: "after the last field", absent: "before the first field", half: "two fields written", again: ["uncertain", "saved whole"] },
  "clinic save": { op: "clinic.save", plan: "clinic.plan", ok: "saved", refused: ["clinic.plan", "no wrong item"], drift: "the page of the LMS changed", busy: "holds the account", unverified: "after the paper", absent: "before the paper" },
  "print apply": { op: "print.apply", plan: "print.plan", ok: "printed", refused: ["print.plan", "a file that is not there"], drift: "a file changed", busy: "another print", unverified: "after the first job", absent: "the printer is off" },
  "studyreport save": { op: "studyreport.save", plan: "studyreport.plan", ok: "saved", refused: ["studyreport.plan", "name of the branch"], drift: "twenty minutes ago", busy: "holds the account", unverified: "after the report was made", absent: "after the report was made", again: ["uncertain", "saved"] },
  "alimtalk send": { op: "alimtalk.send", plan: "alimtalk.plan", ok: "sent", refused: ["alimtalk.plan", "no report to tell"], drift: "twenty minutes ago", busy: "holds the account", unverified: "after it was sent", absent: "before it was sent", open: ["uncertain", "ledger: killed before"], again: ["uncertain", "sent"] },
  "exam pool-save": exam("exam.pool_save", "exam.pool_plan", ["exam.draft", "without candidates"]),
  "exam save": exam("exam.save", "exam.save_plan", ["exam.draft", "without candidates"]),
  "exam assign": exam("exam.assign", "exam.assign_plan"),
  "cism save": { op: "cism.save", plan: "cism.plan", ok: "both fields saved", refused: ["cism.plan", "only be completed"], drift: "the week changed", busy: "holds the account", unverified: "after the first of two", absent: "before the first of two" },
  drive: { op: "drive.upload", plan: null, ok: "the file is there", refused: ["drive.upload", "the source is missing"], unverified: "after the copy", absent: "before the copy", again: ["refused", "the file is there"] },
  "drive class": { op: "drive.upload_class", plan: null, ok: "the file is there", refused: ["drive.upload_class", "the source is missing"], unverified: "after the copy", absent: "before the copy", again: ["refused", "the file is there"] },
};
/** The modes that somebody has recorded for this effect. */
export const modesOf = (op: OpId): FakeMode[] => {
  const w = Object.values(WAYS).find((x) => x.op === op);
  if (!w) return [];
  return FAKE_MODES.filter((m) => (m === "refused" ? w.refused : m === "drift" ? w.drift ?? (w.op.startsWith("drive.") ? "" : undefined) : m === "busy" ? w.busy : m === "half" ? w.half : "") !== undefined);
};

interface Args { words: string[]; flags: Record<string, string>; many: Record<string, string[]> }
/** As the real parser takes them. */
function read(argv: readonly string[]): Args {
  const words: string[] = [], flags: Record<string, string> = {}, many: Record<string, string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) { words.push(a); continue; }
    const at = a.indexOf("="), name = at < 0 ? a : a.slice(0, at);
    const value = at >= 0 ? a.slice(at + 1) : SWITCHES.has(name) ? "" : argv[++i] ?? "";
    flags[name] = value;
    (many[name] ??= []).push(value);
  }
  return { words, flags, many };
}
/** `--printer` stands alone only in `print status`; in `print plan` it has a value, and that comes after "=". */
const SWITCHES = new Set(["--for-write", "--fresh", "--json", "--items", "--units", "--dry-run", "--preserve-order", "--printer", "--fill", "--plan-lost"]);
const DEAD: Answer = { exit: null, stdout: "" };
const RECORD_FIELDS = ["progress", "homework", "lessonMemo", "attendance", "dailyTestAssessment", "previousHomeworkAssessment"];
const NOTHING_YET: Obj = { progress: "", homework: "", lessonMemo: "", attendance: " ", dailyTestAssessment: "-1", previousHomeworkAssessment: "-1" };
/** The operation behind a reading, for a mode that makes it fail. */
const READING: Readonly<Record<string, OpId>> = {
  "dailyrecord get": "dailyrecord.get", "dailyrecord draft": "dailyrecord.draft", "dailyrecord reconcile": "dailyrecord.reconcile", "clinic plan": "clinic.plan", "studyreport plan": "studyreport.plan", "alimtalk plan": "alimtalk.plan", "cism plan": "cism.plan", "print plan": "print.plan", "exam draft": "exam.draft",
  "alimtalk reconcile": "alimtalk.reconcile", "item-bank lectures": "item.rows", items: "item.answers", "paper set": "paper.set", "item-bank find": "item_bank.find",
};
/** A send that the ledger of edu-ops still holds open. */
const isOpen = (a: Attempt): boolean => !a.settled && !a.closed && a.told[""] === undefined;
const clinicId = (a: { plan: string }): string => `attempt-invented-${a.plan.slice(0, 8)}`;
/** The name of an unclear print, as `print plan` gives it: batch, job, state. */
const printOf = (a: Attempt): string => `${a.plan.slice(0, 12)}-1-${sha("unclear").slice(0, 4)}`;

interface Plan { command: string; planSha256: string; subject: string; day: string; does: Obj }

/** One call. Pure but for the files it reads and writes, and the world it changes. */
export function answer(argv: readonly string[], world: World, modeOf: (command: string, effect: boolean) => FakeMode): Answer {
  const { words, flags, many } = read(argv);
  if (argv[0] === "--kind") return drive(flags, world, modeOf("drive", true));
  const [first = "", second = ""] = words;
  const command = first === "paper" && ["pools", "search", "set"].includes(second) ? `paper ${second}` : ["item-bank", "dailyrecord", "clinic", "studyreport", "alimtalk", "exam", "cism", "pdf", "print", "report"].includes(first) ? `${first} ${second}` : first;
  const target = words[command.includes(" ") ? 2 : 1] ?? flags["--student"] ?? "";
  const day = flags["--date"] ?? TODAY, out = flags["--out"] ?? flags["--plan-out"] ?? flags["--output"] ?? "", key = `${target}|${day}`;
  const dry = Object.hasOwn(flags, "--dry-run"), effect = Object.hasOwn(WAYS, command) && !dry;

  if (!effect && !dry) {
    const m = modeOf(command, false), op = READING[command];
    if (m === "die" || m === "die_before") return DEAD;
    if (m === "garbage") return { exit: 0, stdout: "not json" };
    if (m === "busy" || m === "refused") { if (!op) throw new Error(`${command} ${m}: nobody has recorded that`); return give(say(op, m)); }
  }
  // An effect that never refused by itself refuses with its plan, or with the draft that the plan is made of.
  for (const [name, w] of Object.entries(WAYS)) if (w.refused && w.refused[0] !== w.op && w.refused[0] === READING[command] && modeOf(name, true) === "refused") return give(say(w.refused[0], "refused", w.refused[1]));

  /** Writes a plan as the real one does: a new file, a digest over what it will do, fifteen minutes. */
  const plan = (s: Said, does: Obj): Answer => {
    if (!out) throw new Error(`${command}: no place for the plan`);
    const body = { command, subject: target, day, does }, planSha256 = sha(body);
    writeFileSync(out, JSON.stringify({ ...body, planSha256 }), { mode: 0o600 });
    return give(put(s, { planSha256 }));
  };
  const given = (): Plan => {
    try { return JSON.parse(readFileSync(flags["--plan"] ?? "", "utf8")) as Plan; } catch { throw new Error(`${command}: no plan lies at ${flags["--plan"]}`); }
  };
  const soon = new Date(Date.now() + 900_000).toISOString();

  /** What every effect has in common; `ok` fills the good answer, `happens` changes the world. */
  const act = (e: { fields?: string[]; keeps?: Partial<Attempt>; happens?: (part: boolean) => void; ok: (s: Said) => Said }): Answer => {
    const w = WAYS[command]!, p = given(), mode = modeOf(command, true);
    if (flags["--approve"] !== p.planSha256) throw new Error(`${command}: the approval is not that of the plan`);
    if (mode === "busy" || mode === "drift") { const about = w[mode]; if (about === undefined) throw new Error(`${command} ${mode}: nobody has recorded that`); return give(say(w.op, mode, about)); }
    if (mode === "refused") { if (w.refused?.[0] !== w.op) throw new Error(`${command} refused: nobody has recorded that; its plan refuses`); return give(say(w.op, "refused", w.refused[1])); }
    const same = world.attempts.filter((a) => a.command === command && a.subject === p.subject && a.day === p.day && (a.plan === p.planSha256 || ["studyreport save", "alimtalk send"].includes(command)));
    const open = same.find(isOpen);
    // Before a message goes out the page of the report is read, and one that went out stands there: that answer comes first.
    if (open && w.open && !(command === "alimtalk send" && open.took !== "none")) return give(say(w.op, ...w.open));
    if (same.some((a) => a.took !== "none") || (open && !w.open)) { if (!w.again) throw new Error(`${command} a second time: nobody has recorded that`); return give(say(w.op, ...w.again)); }

    const took = mode === "die_before" || mode === "unverified_absent" ? "none" as const : mode === "half" || (mode === "unverified" && command === "cism save" && (e.fields?.length ?? 0) > 1) ? "part" as const : "all" as const;
    world.attempts.push({ command, plan: p.planSha256, subject: p.subject, day: p.day, took, settled: mode === "ok", fields: e.fields ?? [], looks: 0, told: {}, ...e.keeps, ...(command === "print apply" && mode === "unverified" ? { unanswered: true } : {}) });
    if (took !== "none") { world.done.push({ command, plan: p.planSha256, subject: p.subject, day: p.day }); e.happens?.(took === "part"); }
    if (mode === "die" || mode === "die_before") return DEAD;
    if (mode === "garbage") return { exit: 0, stdout: "{\"ok\":tr" };
    if (mode === "ok") return give(e.ok(put(say(w.op, "ok", w.ok), { planSha256: p.planSha256 })));
    const about = mode === "half" ? w.half : mode === "unverified" ? w.unverified : w.absent;
    if (about === undefined) throw new Error(`${command} ${mode}: nobody has recorded that`);
    return give(say(w.op, "uncertain", about));
  };

  /** The ledger of the sends, for `studyreport reconcile` and `exam reconcile`. */
  const sends = (op: "studyreport.reconcile" | "exam.reconcile", mine: Attempt[], serverKey: string, more: Obj): Answer => {
    const a = mine.at(-1), by = op === "exam.reconcile" ? `${WAYS[a?.command ?? "exam save"]!.op}: ` : "";
    if (!a) return give(put(say(op, "not_found", op === "exam.reconcile" ? "exam.save: done" : "nothing was ever sent"), more));
    if (flags["--abandon"]) a.told[""] = false;
    const s = a.told[""] === false ? say(op === "exam.reconcile" ? "exam.abandon" : "studyreport.abandon", "ok") : a.took !== "none" ? say(op, "found", a.settled ? (by ? `${by}done` : "saved") : `${by}the line broke after`) : a.looks++ > 0 && a.acknowledged ? say(op, "cannot_tell", `${by}the server took it`) : say(op, a.looks === 1 ? "cannot_tell" : "not_found", `${by}killed before the send`);
    if (a.took !== "none" || (a.looks > 1 && !a.acknowledged)) a.closed = true;
    put(s, { ...more, planSha256: a.plan, ...(op === "studyreport.reconcile" ? { studentKeys: [a.subject] } : {}), ...(a.took !== "none" ? { serverKey } : {}) });
    return give(s);
  };
  const pdf = (path: string, pages: number): Obj => {
    const body = `%PDF-1.4 invented ${path} pages=${pages}`;
    writeFileSync(path, body, { mode: 0o600 });
    return { outputPath: path, sha256: sha(body), bytes: body.length, pages };
  };
  /** A clinic that an unsettled save had made after all. Found is settled. */
  const clinicFound = (op: "clinic.plan" | "clinic.reconcile", a: Attempt, change: string): Answer => {
    a.closed = true;
    const same = a.change === change, s = a.known === "not_said" ? say(op, "cannot_tell", "the installed release") : same ? say(op, "found", op === "clinic.plan" ? "this very clinic" : "the approved clinic") : say(op, "cannot_tell", "another clinic");
    return give(put(s, { studentKey: a.subject, attemptId: clinicId(a), ...(op === "clinic.reconcile" ? { planSha256: given().planSha256 } : {}) }));
  };
  /** `print status --printer`: what the printer itself has. */
  const atPrinter = (): Answer => {
    const op = "print.at_printer", batch = flags["--batch"], mine = world.attempts.filter((a) => a.command === "print apply" && (!batch || a.plan === batch)), p = world.printer ?? {};
    if (batch && !mine.length) return give(say(op, "ok", "does not know"));
    if (p.away) return give(say(op, "refused", "is away"));
    const still = (p.still ?? 0) > 0;
    // Without a job number the queue of this host cannot say which job at the printer is ours.
    const about = (a: Attempt): string => (a.unanswered ? `sent without an answer: ${still ? "a job" : "nothing"} is open` : still ? "still has the job" : a.settled ? "a whole print" : "has ended");
    const s = batch && p.another ? say(op, "ok", "another printer is at") : say(op, "ok", batch ? about(mine[0]!) : "every open job"), of = (a: Attempt): Obj => (data(batch && p.another ? s : say(op, "ok", about(a)))["batches"] as Obj[])[0]!;
    lines(data(s), "batches", mine.map((a) => ({ batch_sha: a.plan })), (_, i) => of(mine[i]!));
    if (batch && p.another) return give(s);
    if (still) p.still!--; else (data(s)["printerJobs"] as Obj)["notCompleted"] = [];
    return give(s);
  };
  const pagesIn = (path: string): number => Number(/pages=(\d+)/.exec(readFileSync(path, "utf8"))?.[1] ?? 2);

  switch (command) {
    // ---- Record ------------------------------------------------------------------------------------------------
    case "dailyrecord get": {
      const missing = world.no_row.includes(key), report = world.reports[key], s = say("dailyrecord.get", "ok", missing ? "no row on that day" : report ? "its report exists" : "no report yet");
      put(s, { studentKey: target, lessonDate: day, dates: [day] });
      if (!missing) lines((data(s)["records"] as Obj[])[0]!, "fields", RECORD_FIELDS.map((field) => { const value = String({ ...NOTHING_YET, ...world.rows[key] }[field]); return { field, value, label: value }; }));
      if (report) put(s, { reportSeq: REPORT_NO });
      return give(s);
    }
    case "dailyrecord draft": {
      if (world.no_row.includes(key)) throw new Error("dailyrecord draft without a row: nobody has recorded that; ask for the row first");
      const said = parseNotes(readFileSync(flags["--teacher-notes"] ?? "", "utf8")), before = { ...NOTHING_YET, ...world.rows[key] };
      // A text that the notes do not fill stays as it is; a code is set to what they say, also to nothing (S/dailyrecord-g3.ts:787, 851).
      const told = (field: string): string | undefined => (["progress", "homework", "lessonMemo"].includes(field) ? said[field] || undefined : said[field]);
      const diff = RECORD_FIELDS.map((field) => ({ field, before: String(before[field]), after: told(field) ?? String(before[field]) })).map((d) => ({ ...d, changed: d.before !== d.after }));
      if (flags["--memory-due"] && !Array.isArray((JSON.parse(readFileSync(flags["--memory-due"], "utf8")) as Obj)["due_notices"])) return give(say("dailyrecord.draft", "refused", "without its list"));
      const s = flags["--memory-due"] ? say("dailyrecord.draft", "ok", "a notice of the store") : say("dailyrecord.draft", "ok", diff.some((d) => textWidth(d.after) > TEXT_LIMIT) ? "over the limit" : diff.some((d) => d.changed) ? "four of six" : "the same text again");
      const does = { row: Object.fromEntries(diff.filter((d) => d.changed).map((d) => [d.field, d.after])) };
      put(s, { date: day, studentKey: target, expiresAt: soon });
      lines(data(s), "diff", diff);
      if (out) { put(s, { out }); return plan(s, does); }
      // Without --out the whole draft is printed (S/cli.ts:2132-2161): what `--out` would have written, and nothing is written.
      const made = world.drafts?.[key], whole = data(s);
      delete whole["out"];
      whole["composed"] = { progress: made?.progress ?? [], given: [], givenPlacement: "omit" };
      const dt = made?.dailyTest;
      if (dt) Object.assign((whole["suggestions"] as Obj[]).find((x) => x["field"] === "dailyTestAssessment")!, { value: dt.value, sources: dt.sources });
      // Each due notice of the file is proposed by its own id (S/dailyrecord-g3.ts:806-822).
      if (flags["--memory-due"]) whole["proposedNotices"] = (JSON.parse(readFileSync(flags["--memory-due"], "utf8")) as { due_notices: Obj[] }).due_notices.map((n) => ({ id: n["id"], scope: n["scope"], kind: n["kind"], text: n["text"], source: `memory:due:${String(n["id"])}`, included: false }));
      return give(put(s, { planSha256: sha({ command, subject: target, day, does }) }));
    }
    case "dailyrecord check": {
      const long = Object.values(JSON.parse(readFileSync(flags["--file"] ?? "", "utf8")) as Obj).some((t) => textWidth(String(t)) > TEXT_LIMIT);
      return give(long ? say("dailyrecord.check", "refused", "breaks a rule") : say("dailyrecord.check", "ok"));
    }
    case "dailyrecord apply": {
      const p = given(), row = p.does["row"] as Obj, fields = Object.keys(row), k = `${p.subject}|${p.day}`;
      return act({
        fields, happens: (part) => { world.rows[k] = { ...world.rows[k], ...Object.fromEntries(Object.entries(row).slice(0, part ? Math.ceil(fields.length / 2) : undefined)) }; },
        ok: (s) => { put(s, { date: p.day, studentKey: p.subject }); lines(data(s), "fields", fields.map((field) => ({ field }))); return s; },
      });
    }
    case "dailyrecord reconcile": {
      const p = given(), a = world.attempts.findLast((x) => x.command === "dailyrecord apply" && x.plan === p.planSha256), field = flags["--resolve"];
      if (field) {
        if (a) a.told[field] = flags["--teacher-confirmed"] === "persisted";
        return give(put(say("dailyrecord.resolve", "ok"), { planSha256: p.planSha256, field, outcome: `teacher_confirmed_${flags["--teacher-confirmed"]}` }));
      }
      const names = a?.fields ?? Object.keys(p.does["row"] as Obj), told = say("dailyrecord.reconcile", "found", "somebody typed"), half = say("dailyrecord.reconcile", "cannot_tell", "two fields written");
      const s = a?.settled ? say("dailyrecord.reconcile", "found", "saved whole") : a?.took === "all" ? say("dailyrecord.reconcile", "found", "after the last field") : a?.took === "part" ? half : say("dailyrecord.reconcile", "cannot_tell", a ? "before the first field" : "killed before");
      const of = (x: Said): Obj[] => data(x)["fields"] as Obj[], mine = of(s);
      put(s, { planSha256: p.planSha256 });
      lines(data(s), "fields", names.map((f) => ({ field: f, ...(a?.told[f] === undefined ? {} : { reason: `teacher_confirmed_${a.told[f] ? "persisted" : "not_persisted"}` }) })),
        (v, i) => (a?.told[String(v["field"])] !== undefined ? of(told)[0]! : a?.took === "part" && i >= Math.ceil(names.length / 2) ? mine.at(-1)! : mine[0]!));
      return give(s);
    }
    // ---- Clinic ------------------------------------------------------------------------------------------------
    case "clinic plan": {
      const how = flags["--testing-nos"] ? "clinic.plan_wrong" as const : flags["--mode"] === "custom" ? "clinic.plan_patterns" as const : "clinic.plan" as const, scope = flags["--testing-no"] ?? flags["--testing-nos"] ?? "";
      const change = sha({ ...flags, "--out": "", ...(flags["--pat-list"] ? { "--pat-list": sha(readFileSync(flags["--pat-list"], "utf8")) } : {}) });
      const open = world.attempts.find((a) => a.command === "clinic save" && a.subject === target && isOpen(a) && a.fields[0] === scope);
      if (open?.known && open.took !== "none") return clinicFound("clinic.plan", open, change);
      if (open) return give(say("clinic.plan", "refused", "not settled"));
      return plan(put(say(how, "ok"), { studentKey: target, expiresAt: soon }), { scope, flags, change });
    }
    case "clinic save": { const p = given(); return act({ fields: [String(p.does["scope"])], keeps: { change: String(p.does["change"]) }, ok: (s) => put(s, { studentKey: p.subject, attemptId: clinicId({ plan: p.planSha256 }) }) }); }
    case "clinic reconcile": {
      const p = given(), there = world.attempts.find((x) => x.command === "clinic save" && x.subject === p.subject && isOpen(x) && x.fields[0] === p.does["scope"] && x.known && x.took !== "none");
      if (there) return clinicFound("clinic.reconcile", there, String(p.does["change"]));
      const a = world.attempts.findLast((x) => x.command === "clinic save" && x.plan === p.planSha256);
      return give(!a || a.settled ? put(say("clinic.reconcile", "cannot_tell", "saved"), { planSha256: p.planSha256, studentKey: p.subject }) : say("clinic.reconcile", "cannot_tell", "after the paper was made"));
    }
    // ---- Paper and print ---------------------------------------------------------------------------------------
    case "pdf merge": {
      if (existsSync(out)) throw new Error(`${command} into a file that is there: nobody has recorded that`);
      if (dry) return give(say("pdf.clinic_items", "ok"));
      if (flags["--input"]) {
        // Both forms that the real one takes: a print item, and the record of a paper with its header (paper-merge.ts:726,744).
        const { exam_list, examList, header } = JSON.parse(readFileSync(flags["--input"], "utf8")) as { exam_list?: unknown[]; examList?: unknown[]; header?: object }, rows = exam_list ?? (header ? examList : undefined);
        if (!rows?.length) return give(say("pdf.items", "refused", "without rows"));
        const s = say("pdf.items", "ok", flags["--exam-preset"] ? "as an exam" : "");
        const pages = Math.ceil(rows.length / 4);
        // The two files that `pdf merge --clinic` was recorded with: with `--variant=both` the same code writes them (S/pdf.ts:1079-1165).
        lines(data(s), "pdfs", flags["--variant"] === "both" ? [{ role: "student", ...pdf(out, pages) }, { role: "answer", ...pdf(out.replace(/\.pdf$/, "-answer.pdf"), 1) }] : [pdf(out, pages)]);
        return give(s);
      }
      if (!flags["--clinic"]) { const s = say("pdf.paper", "ok"); lines(data(s), "pdfs", [pdf(out, 2)]); return give(s); }
      const s = say("pdf.clinic", "ok");
      lines(data(s), "pdfs", [{ role: "student", ...pdf(out, 2) }, { role: "answer", ...pdf(out.replace(/\.pdf$/, "-answer.pdf"), 1) }]);
      return give(s);
    }
    case "pdf report": {
      if (existsSync(out)) throw new Error(`${command} into a file that is there: nobody has recorded that`);
      const made = pdf(out, 4);
      return give(put(say("pdf.report", "ok"), made));
    }
    case "print plan": {
      const files = many["--file"] ?? [], gone = files.find((f) => !existsSync(f)), two = flags["--sides"] !== "one-sided", copies = Number(flags["--copies"] ?? 1);
      if (gone !== undefined) return give(say("print.plan", "refused", "not there"));
      const each = files.map((f, i) => { const pages = pagesIn(f); return { index: i + 1, file: f, pages, sheets: two ? Math.ceil(pages / 2) : pages, sha256: sha(readFileSync(f, "utf8")) }; });
      const to = flags["--printer-host"] ?? flags["--printer"] ?? "", printers = data(say("print.printers", "ok", "made up"))["printers"] as Obj[];
      if (flags["--printer"] && !printers.some((x) => x["id"] === to)) return give(say("print.plan", "refused", "no printer of this id"));
      const unclear = world.attempts.filter((a) => a.command === "print apply" && isOpen(a) && a.printer !== to && a.papers?.some((x) => each.some((f) => f.sha256 === x.sha256)));
      const counted = (many["--came-out"] ?? []).map((c) => c.slice(0, c.indexOf("="))), missing = unclear.filter((a) => !counted.includes(printOf(a)));
      if (missing.length) return give(put(say("print.plan", "refused", "ended unclear on another printer"), { checked: missing.map((a) => `${printOf(a)}: ${a.papers!.map((x) => x.name).join(", ")} (${a.sheets} sheets)`) }));
      if (counted.some((n) => !unclear.some((a) => printOf(a) === n))) return give(say("print.plan", "refused", "a count of a print that is not unclear"));
      const s = put(say("print.plan", "ok"), { expiresAt: soon });
      lines(data(s), "files", each);
      Object.assign(data(s)["totals"] as Obj, { files: files.length, pages: copies * each.reduce((n, f) => n + f.pages, 0), sheets: copies * each.reduce((n, f) => n + f.sheets, 0) });
      return plan(s, { files: each.map((f) => f.file.slice(f.file.lastIndexOf("/") + 1)), hashes: each.map((f) => f.sha256), sheets: each.reduce((n, f) => n + f.sheets, 0), printer: to, flags });
    }
    case "print apply": {
      const { does } = given(), names = does["files"] as string[], hashes = does["hashes"] as string[];
      return act({ keeps: { papers: names.map((name, i) => ({ name, sha256: hashes[i]! })), sheets: Number(does["sheets"]), printer: String(does["printer"]) }, ok: (s) => { lines(data(s), "papers", names.map((file, i) => ({ fileIndex: i + 1, file }))); return s; } });
    }
    case "print printers": {
      if (world.printer?.away) return give(say("print.printers", "ok", "the printer of the setting is away"));
      const s = say("print.printers", "ok", "the printer of the setting answers"), one = (data(s)["printers"] as Obj[])[0]!, second_ = (data(say("print.printers", "ok", "made up"))["printers"] as Obj[]).find((x) => x["usable"])!;
      lines(data(s), "printers", [{}, {}], (_, i) => (i ? second_ : one));
      return give(s);
    }
    case "print status": {
      if (Object.hasOwn(flags, "--printer")) return atPrinter();
      const s = say("print.status", "ok", "whole print"), of = (a: Attempt): Obj => (data(a.settled ? s : say("print.status", "ok", a.took === "none" ? "before the first job" : "stopped half-way"))["batches"] as Obj[])[0]!;
      const mine = world.attempts.filter((a) => a.command === "print apply" && (!flags["--batch"] || a.plan === flags["--batch"]));
      lines(data(s), "batches", mine.map((a) => ({ batch_sha: a.plan })), (_, i) => of(mine[i]!));
      return give(s);
    }
    // ---- What the parent gets ----------------------------------------------------------------------------------
    case "studyreport plan": {
      if (world.no_row.includes(key)) return give(say("studyreport.plan", "refused", "no row on that day"));
      if (world.reports[key]) return give(say("studyreport.plan", "refused", "the report exists"));
      // A row without his codes gives the same no as a branch without a name: there is a field that he must fill.
      if (!world.rows[key]) return give(say("studyreport.plan", "refused", "name of the branch"));
      const words_ = flags["--report-input"] ? (JSON.parse(readFileSync(flags["--report-input"], "utf8")) as Record<string, string>) : {};
      const form = reportForm(target, world.rows[key], flags["--total-eval"] as Total, words_, day), s = put(say("studyreport.plan", "ok"), { expiresAt: soon });
      put(s, { form });
      if (!Array.isArray(data(s)["warnings"])) throw new Error("no recording has the warnings here");
      data(s)["warnings"] = REPORT_WARNINGS;
      return plan(s, { form });
    }
    case "studyreport save": { const p = given(); return act({ happens: () => { world.reports[`${p.subject}|${p.day}`] = p.does["form"] as Record<string, string>; }, ok: (s) => put(s, { reportSeq: REPORT_NO, studentKey: p.subject, reportDate: p.day }) }); }
    case "studyreport reconcile": return sends("studyreport.reconcile", world.attempts.filter((a) => a.command === "studyreport save" && a.subject === flags["--student"] && a.day === day), REPORT_NO, { studentKey: flags["--student"], reportDate: day });
    case "studyreport view": {
      const at = new URLSearchParams((flags["--get"] ?? "").split("?")[1]), form = world.reports[`${at.get("stu_pri_no")}|${at.get("the_date")}`];
      if (!form || at.get("report_seq") !== REPORT_NO) throw new Error("studyreport view of a report that is not there: nobody has recorded that");
      const page = reportPage(form);
      writeFileSync(out, page, { mode: 0o600 });
      return give(put(say("studyreport.view", "ok"), { reportSeq: REPORT_NO, out, bytes: page.length, sha256: sha(page) }));
    }
    case "alimtalk plan": {
      if (!world.reports[key]) return give(say("alimtalk.plan", "refused", "no report to tell"));
      if (world.messages.some((m) => m.student === target && m.day === day)) return give(say("alimtalk.plan", "found", "sent"));
      return plan(put(say("alimtalk.plan", "ok"), { studentKey: target, reportSeq: REPORT_NO, expiresAt: soon, savedToPath: out }), { report: key });
    }
    case "alimtalk send": { const p = given(); return act({ happens: () => { world.messages.push({ student: p.subject, day: p.day }); }, ok: (s) => s }); }
    case "alimtalk reconcile": {
      // The ledger is asked by the day alone. It lists every open message and the newest closed one, and closes what it finds.
      const mine = world.attempts.filter((a) => a.command === "alimtalk send" && a.day === day);
      if (!mine.length) return give(say("alimtalk.reconcile", "not_found", "nothing was sent"));
      const newest = mine.findLast((a) => !isOpen(a)), listed = mine.filter((a) => isOpen(a) || a === newest), idOf = (a: Attempt): string => `attempt-invented-${String(world.attempts.indexOf(a) + 1).padStart(2, "0")}`;
      let closing: Attempt | undefined;
      const rows = listed.map((a) => {
        const attemptId = idOf(a), abandonSha256 = sha(`${attemptId} is not there`);
        let from: Said;
        if (a.took !== "none") { a.closed = true; from = say("alimtalk.reconcile", "found", a.settled ? "it went out" : "the line broke"); }
        else if (a.told[""] === false) from = say("alimtalk.abandon", "ok");
        else if (a.closed) from = say("alimtalk.reconcile", "not_found", "killed before");
        else if (a.listCut) from = say("alimtalk.reconcile", "cannot_tell", "the list is cut");
        else if (a.looks++ === 0) from = say("alimtalk.reconcile", "cannot_tell", "killed before");
        else if (!a.acknowledged) { a.closed = true; from = say("alimtalk.reconcile", "not_found", "killed before"); }
        else if (flags["--abandon"] === attemptId) {
          if (flags["--approve"] !== abandonSha256) throw new Error("alimtalk reconcile: the digest is not that of the look");
          a.told[""] = false; closing = a; from = say("alimtalk.abandon", "ok");
        } else from = say("alimtalk.reconcile", "cannot_tell", "does not show it");
        const line = (data(from)["attempts"] as Obj[])[0]!;
        return { from, line, own: { attemptId, planSha256: a.plan, studentKeys: [a.subject], day: a.day, ...(Object.hasOwn(line, "abandonSha256") ? { abandonSha256 } : {}) } };
      });
      if (flags["--abandon"] && !closing) throw new Error("alimtalk reconcile: no look has offered to close this one; nobody has recorded that");
      const s = closing ? say("alimtalk.abandon", "ok") : (rows.find((x) => x.line["state"] === "uncertain") ?? rows[0]!).from, uncertainCount = rows.filter((x) => x.line["state"] === "uncertain").length;
      lines(data(s), "attempts", rows.map((x) => x.own), (_, i) => rows[i]!.line);
      return give(put(s, { uncertainCount, ...(closing ? { abandoned: idOf(closing) } : {}) }));
    }
    case "alimtalk list": {
      const s = say("alimtalk.list", "ok", "the message is listed"), mine = world.messages.filter((m) => m.student === target);
      lines(data(s), "rows", mine.map((m, i) => ({ alim_key: String(940_000_000_001 + i), student_id: m.student, report_date: m.day })));
      return give(put(s, { totalCount: mine.length }));
    }
    // ---- Exam --------------------------------------------------------------------------------------------------
    case "exam draft": {
      const file = JSON.parse(readFileSync(flags["--candidates"] ?? "", "utf8")) as { candidates?: unknown[] };
      if (!file.candidates?.length) return give(say("exam.draft", "refused", "without candidates"));
      writeFileSync(out, JSON.stringify({ name: flags["--test-name"], candidates: file.candidates }), { mode: 0o600 });
      return give(put(say("exam.draft", "ok"), { testName: flags["--test-name"] }));
    }
    case "exam pool-save": case "exam save": case "exam assign":
      if (command === "exam pool-save" && flags["--draft"]) {
        const raw = JSON.parse(readFileSync(flags["--draft"], "utf8")) as { candidates?: { type?: unknown }[]; items?: { type?: unknown }[] };
        const rows = raw.candidates ?? raw.items ?? [];
        if (rows.some((r) => r.type !== "sbj" && r.type !== "des")) return give(say("exam.pool_plan", "refused", "the real server"));
      }
      if (dry) return plan(put(say(WAYS[command]!.plan!, "ok"), { expiresAt: soon, savedPlanPath: out }), { draft: flags["--draft"] ? sha(readFileSync(flags["--draft"], "utf8")) : "", paper: flags["--paper-no"] ?? "", title: flags["--title2"] ?? flags["--test-name"] ?? "" });
      return act({ ok: (s) => (command === "exam save" ? put(s, { paperNo: PAPER_NO }) : command === "exam pool-save" ? put(s, { poolNo: POOL_NO }) : put(s, { paperNo: given().does["paper"] })) });
    case "exam reconcile": {
      if (Object.hasOwn(flags, "--plan-lost")) {
        const open = world.attempts.filter((a) => a.command.startsWith("exam ") && isOpen(a));
        const idOf = (a: Attempt): string => `attempt-invented-${String(world.attempts.indexOf(a) + 1).padStart(2, "0")}`, digestOf = (a: Attempt): string => sha(`${idOf(a)} is not there`);
        const own = (a: Attempt): Obj => ({ attemptId: idOf(a), planSha256: a.plan, kind: a.command === "exam pool-save" ? "exam_pool" : a.command.replace(" ", "_") });
        if (flags["--abandon"]) {
          const named = open.find((a) => idOf(a) === flags["--abandon"]);
          if (!named || flags["--approve"] !== digestOf(named)) return give(say("exam.abandon", "refused"));
          named.told[""] = false;
          const s = say("exam.abandon", "ok");
          lines(data(s), "attempts", [own(named)]);
          return give(put(s, { abandoned: idOf(named), uncertainCount: open.length - 1 }));
        }
        const s = say("exam.reconcile", open.length ? "cannot_tell" : "not_found", open.length ? "exam.save: without the plan" : "exam.save: done");
        // The same attempts as without the plan, and now each with its digest.
        // Only a pool was ever recorded with a digest, so its line stands for every way.
        if (open.length) lines(data(s), "attempts", open.map((a) => ({ ...own(a), reason: "plan_lost", abandonSha256: digestOf(a) })), () => (data(say("exam.reconcile", "cannot_tell", "exam.pool_save: the server took it"))["attempts"] as Obj[])[0]!);
        return give(open.length ? put(s, { uncertainCount: open.length }) : s);
      }
      if (flags["--plan"] === undefined) {
        const open = world.attempts.filter((a) => a.command.startsWith("exam ") && isOpen(a)), s = say("exam.reconcile", open.length ? "cannot_tell" : "not_found", open.length ? "exam.save: without the plan" : "exam.save: done");
        if (open.length) lines(data(s), "attempts", open.map((a) => ({ planSha256: a.plan })), (_, i) => (data(say("exam.reconcile", "cannot_tell", `${WAYS[open[i]!.command]!.op}: without the plan`))["attempts"] as Obj[])[0]!);
        return give(open.length ? put(s, { uncertainCount: open.length }) : s);
      }
      const p = given();
      return sends("exam.reconcile", world.attempts.filter((a) => a.plan === p.planSha256), p.command === "exam save" ? PAPER_NO : p.command === "exam assign" ? String(p.does["paper"]) : POOL_NO, {});
    }
    case "paper pools": {
      const made = world.done.some((d) => d.command === "exam pool-save"), s = say("exam.pools", "ok", made ? "the real server" : "no pool");
      if (made) lines(data(s), "pools", [{ poolNo: POOL_NO, title: flags["--query"] }]);
      return give(put(s, { query: flags["--query"] }));
    }
    case "paper search": return give(say("paper.search", "ok", "one paper of this unit"));
    case "paper set": { const s = say("paper.set", "ok"); (data(s)["set"] as Obj[])[0]!["paperNo"] = data(s)["paperNo"] = target; return give(s); }
    // ---- Items -------------------------------------------------------------------------------------------------
    case "item-bank lectures": {
      const keys = [...new Set(words.slice(2))].sort(), s = say("item.rows", "ok");
      lines(data(s), "items", keys.map((k) => { const i = ITEMS.find((x) => x.key === k); return { id: k, lecture_key: k, lectureKey: k, ...(i ? { pat_no: i.type, difficulty: i.difficulty, sel_type: i.written ? "des" : "obj" } : {}) }; }));
      return give(put(s, { lectureKeys: keys, totalCount: keys.length }));
    }
    case "items": {
      const keys = [...new Set(words.slice(1))].sort(), known = keys.filter((k) => ITEMS.some((i) => i.key === k)), s = say("item.answers", "ok");
      lines(data(s), "answers", known.map((k) => ({ label: k, lectureKey: k })));
      return give(put(s, { notFoundLabels: keys.filter((k) => !known.includes(k)), totalCount: known.length }));
    }
    case "item-bank find": {
      const list = (flag: string): string[] => (flags[flag] ?? "").split(",").filter(Boolean), fill = Object.hasOwn(flags, "--fill"), pupil = flags["--for"], like = ITEMS.filter((i) => list("--like").includes(i.key));
      // The units of the invented class have no number of the LMS, so a search by unit finds every type.
      const types = flags["--unit"] ? ITEM_TYPES.map((t) => t.key) : [...new Set([...list("--type"), ...like.map((i) => i.type)])];
      // One whose unit nobody knows is not fetched, and nothing says so but its place under `missing`.
      if (fill) world.not_cached = (world.not_cached ?? []).filter((t) => !types.includes(t));
      const lacks = types.filter((t) => world.not_cached?.includes(t) || !ITEM_TYPES.some((x) => x.key === t)), label = (t: string): string | null => ITEM_TYPES.find((x) => x.key === t)?.label ?? null;
      const items = ITEMS.filter((i) => types.includes(i.type) && !lacks.includes(i.type) && !like.includes(i) && (!flags["--difficulty"] || list("--difficulty").includes(String(i.difficulty))) && (!flags["--form"] || (flags["--form"] === "des") === i.written)).slice(0, Number(flags["--count"] ?? 12));
      const read = pupil !== undefined && (world.histories ?? []).includes(pupil), s = say(fill ? "item_bank.fill" : "item_bank.find", "ok", pupil ? "for a pupil" : fill ? "fifty items" : "items of two types"), missing = data(s)["missing"] as Obj;
      lines(data(s), "items", items.map((i) => ({ key: i.key, label: label(i.type), type: i.type, difficulty: String(i.difficulty), form: i.written ? "des" : "obj", ...(pupil ? { met: read ? "no" : "not known" } : {}) })));
      data(s)["totalCount"] = items.length;
      lines(missing, "types", lacks.map((t) => ({ type: t, name: label(t), items: label(t) ? 10 : "not known", cached: 0, unit: label(t) ? "101" : "not known" })));
      if (pupil) { data(s)["pupil"] = { ...(data(s)["pupil"] as Obj), key: pupil }; delete data(s)["leftOut"]; if (read) delete missing["attempts"]; }
      missing["nothing"] = lacks.length === 0 && (!pupil || read);
      return give(s);
    }
    case "paper": {
      const s = put(say("paper.show", "ok"), { paperNo: second });
      const sample = ITEMS.slice(10, 15);
      lines(data(s), "examList", sample.map((i) => ({
        lecture_key: Number(i.key),
        outer_lecture_key: Number(i.key),
        pat_no: Number(i.type),
        pat_name: ITEM_TYPES.find((t) => t.key === i.type)?.label ?? "",
        sel_type: i.written ? "des" : "obj",
        difficulty: i.difficulty,
      })));
      data(s)["totalCount"] = sample.length;
      return give(s);
    }
    // ---- Week --------------------------------------------------------------------------------------------------
    case "cism get": {
      const s = put(say("cism.get", "ok"), { date: day }), names = ["i_1", "i_2", "s_1", "s_2", "s_3", "s_4", "m_1", "m_2"];
      lines(data(s)["weekReport"] as Obj, "fields", names.map((n) => ({ fieldRef: sha(n), label: n, value: world.week[n] ?? "", source: { fieldName: n } })));
      return give(s);
    }
    case "cism plan": {
      const { changes } = JSON.parse(readFileSync(flags["--input"] ?? "", "utf8")) as { changes: { fieldName: string; before: string; after: string }[] }, s = put(say("cism.plan", "ok"), { expiresAt: soon });
      lines(data(s), "changes", changes.map((c) => ({ fieldName: c.fieldName, fieldRef: sha(c.fieldName), before: c.before, after: c.after })));
      return plan(s, { changes });
    }
    case "cism save": {
      const changes = given().does["changes"] as { fieldName: string; after: string }[], fields = changes.map((c) => c.fieldName);
      return act({ fields, happens: (part) => { for (const c of changes.slice(0, part ? 1 : undefined)) world.week[c.fieldName] = c.after; }, ok: (s) => { lines(data(s), "results", fields.map((f) => ({ fieldName: f, fieldRef: sha(f) }))); return s; } });
    }
    case "cism reconcile": {
      const byDay = flags["--plan"] === undefined, p = byDay ? null : given(), a = world.attempts.findLast((x) => x.command === "cism save" && (p ? x.plan === p.planSha256 : x.day === day));
      if (flags["--abandon"] && a) a.told[a.fields[0]!] = false;
      // Fields after the first lost one were never sent, and the ledger does not know them.
      const known = !a ? [] : a.took === "all" ? a.fields : a.fields.slice(0, 1), gone = a !== undefined && a.told[a.fields[0]!] === false;
      const s = !a ? say("cism.reconcile", "not_found", "both fields saved") : gone ? say("cism.abandon", "ok") : a.took === "all" ? say("cism.reconcile", "found", "both fields saved") : say("cism.reconcile", "cannot_tell", `the line broke ${a.took === "part" ? "after" : "before"} the first`);
      put(s, { date: p?.day ?? day, ...(p ? { planSha256: p.planSha256 } : {}) });
      if (known.length) lines(data(s), "dispatches", known.map((f) => ({ fieldName: f, fieldRef: sha(f), planSha256: a!.plan })));
      // By a day the answer names no plan of its own (S/cism.ts).
      if (!p) delete data(s)["planSha256"];
      return give(s);
    }
    // ---- Reports and reads, as the real server answers them ----------------------------------------------------------
    case "report book": case "report formative": writeFileSync(out, JSON.stringify({ reportType: second === "book" ? "course_book" : "formative" }), { mode: 0o600 }); return give(put(say(second === "book" ? "report.book" : "report.formative", "ok"), { savedToPath: out }));
    case "student": {
      const s = say(second === "show" ? "read.student" : "read.roster", "ok"), here = PUPIL_LIST.filter((x) => x.from <= TODAY);
      if (second === "show") { put(s, { studentKey: words[2], studentName: PUPIL_LIST.find((x) => x.lms === words[2])?.name ?? null }); lines(data(s), "courses", BOOKS.map((b) => ({ course_name: b.title, course_key: Number(b.course) }))); return give(s); }
      lines(data(s), "students", here.map((x) => ({ user_name: x.name, user_key: Number(x.lms) })));
      return give(put(s, { totalCount: here.length }));
    }
    case "brief": return give(put(say("read.brief", "ok"), { studentKey: target, date: day }));
    case "assessments": if (Object.hasOwn(flags, "--fill")) { const pupil = flags["--student-key"] ?? ""; (world.histories ??= []).push(pupil); return give(put(say("read.tests_fill", "ok"), { studentKey: pupil })); } return give(put(say("read.tests", "ok"), { studentKey: target, student_id: target }));
    case "textbook-results": return give(put(say("read.sections", "ok"), { studentKey: target }));
    case "catalog": return give(put(say("read.catalog", "ok"), { bookCode: flags["--book-code"] }));
    case "prestudy": return give(put(say("read.prestudy", "ok"), { studentKey: flags["--student-key"] ?? target }));
  }
  throw new Error(`${command}: the contract does not know this command`);
}
export const PAPER_NO = "950000000001", POOL_NO = "960000000001";

/** academy-gdrive-upload: one line, exit 1 for everything that is not done, no mark for "nobody knows". */
function drive(flags: Record<string, string>, world: World, mode: FakeMode): Answer {
  const ofClass = flags["--kind"] === "class_pdf", w = WAYS[ofClass ? "drive class" : "drive"]!, fileName = `${ofClass ? "" : `${flags["--student"]} `}${flags["--title"]} (${flags["--version"]}).pdf`, place = ofClass ? `${flags["--folder"]}/${fileName}` : fileName, named = (s: Said): Answer => give(put(s, { fileName }));
  if (mode === "refused") return named(say(w.op, ...(["refused", w.refused![1]] as const)));
  if (mode === "busy" || mode === "half") throw new Error(`drive ${mode}: nobody has recorded that`);
  // An equal name is refused; that is all the drift it knows.
  if (mode === "drift" || world.done.some((d) => d.command === "drive" && d.plan === place)) return named(say(w.op, ...w.again!));
  const took = mode === "die_before" || mode === "unverified_absent" ? "none" as const : "all" as const;
  world.attempts.push({ command: "drive", plan: place, subject: flags["--student"] ?? "", day: flags["--date"] ?? "", took, settled: mode === "ok", fields: [], looks: 0, told: {} });
  if (took === "all") world.done.push({ command: "drive", plan: place, subject: flags["--student"] ?? "", day: flags["--date"] ?? "" });
  if (mode === "die" || mode === "die_before") return DEAD;
  if (mode === "garbage") return { exit: 0, stdout: "{" };
  return named(mode === "ok" ? say(w.op, "ok") : say(w.op, "uncertain", mode === "unverified" ? w.unverified : w.absent));
}

/** The notes file: `[progress:only]` and its lines, `[codes]` with `name = value`, `#` a remark. */
export function parseNotes(text: string): Record<string, string> {
  const out: Record<string, string[]> = {};
  let at = "";
  for (const line of text.split("\n")) {
    const head = /^\[([A-Za-z]+)(?::[a-z]+)*\]$/.exec(line);
    if (head) { at = head[1]!; if (at !== "codes") out[at] ??= []; continue; }
    if (line.startsWith("#")) continue;
    const code = at === "codes" ? /^([A-Za-z]+) = (.*)$/.exec(line) : null;
    if (code) out[code[1]!] = [code[2]!]; else if (at && at !== "codes") out[at]!.push(line);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join("\n").replace(/\n+$/, "")]));
}

/** `ok`, one mode for every effect, or `<command>=<mode>` with commas. An unknown word stops the run: a typing error must not rehearse the good day. */
export function modes(spec: string): (command: string, effect: boolean) => FakeMode {
  const known = (m: string): FakeMode => { if (!(FAKE_MODES as readonly string[]).includes(m)) throw new Error(`GANG_A_FAKE: no mode ${m}`); return m as FakeMode; };
  if (!spec.includes("=")) { const every = known(spec || "ok"); return (_, effect) => (effect ? every : "ok"); }
  const by = new Map(spec.split(",").map((s) => { const i = s.lastIndexOf("="); return [s.slice(0, i).trim(), known(s.slice(i + 1).trim())]; }));
  return (command) => by.get(command) ?? "ok";
}

if (import.meta.main) {
  const dir = process.env["GANG_A_FAKE_DIR"];
  if (!dir) { console.error("GANG_A_FAKE_DIR is not set"); process.exit(64); }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "world.json");
  const world = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as World) : emptyWorld();
  const a = answer(Bun.argv.slice(2), world, modes(process.env["GANG_A_FAKE"] ?? "ok"));
  writeFileSync(`${file}.new`, JSON.stringify(world, null, 1), { mode: 0o600 });
  renameSync(`${file}.new`, file);
  // Killed, as the caller sees it: no answer and a signal instead of an exit code.
  if (a.exit === null) { process.kill(process.pid, "SIGKILL"); await Bun.sleep(5000); }
  await Bun.write(Bun.stdout, a.stdout);
  process.exit(a.exit ?? 1);
}
