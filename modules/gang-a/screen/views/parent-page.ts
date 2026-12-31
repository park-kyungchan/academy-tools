/**
 * The page of the parent, for the report and for its message: the same page at the same place in both, first as paper with holes that only
 * he can fill, then as the lit glass of a phone once it was read back from the LMS. Beside it the door to the parent (IDEAS.md, "The report
 * and its message"). It knows no job; two faces draw with it.
 */
import type { ViewBlock } from "../../contract/messages/api.ts";
import { effectKey, recordKey } from "../../contract/keys.ts";
import type { Desk } from "../desk.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import { OpenJob } from "../job.ts";
import { knows } from "../words.ts";

type Blocks = readonly { b: ViewBlock; n: number }[];
export interface Readable { is: "first" | "late" | "read" | "failed"; code: string; blocks: Blocks; beside: Record<string, unknown> }
const LAST = new WeakMap<OpenJob, Pick<Readable, "blocks" | "beside">>();
/**
 * What of a draft may stand there. While the LMS is asked anew the last reading stays, marked as such: each grade asks for a new plan, and a
 * page that goes blank for that long cannot be read. An answer without a page is no empty page.
 */
export function readable(job: OpenJob): Readable {
  const none = { blocks: [], beside: {} }, code = job.answer?.code ?? "", blocks = (job.shown?.view.pages ?? []).flatMap((p) => p.blocks).map((b, n) => ({ b, n }));
  if (!job.shown) return { is: "first", code: "", ...none };
  if (code === "reading") { const was = LAST.get(job); return was ? { is: "late", code, ...was } : { is: "first", code, ...none }; }
  if (blocks.length === 0) return { is: "failed", code, ...none };
  const now = { blocks, beside: job.beside ?? {} };
  LAST.set(job, now);
  return { is: "read", code, ...now };
}
/** The last page that a tool has read, for the one that comes after it. */
export const lastOf = (job: OpenJob | undefined): Blocks => (job && LAST.get(job)?.blocks) ?? [];

/** Once for each effect that this page saw come to its end: the draft before it is no longer true, so it is read anew. */
const ENDED = new WeakMap<Desk, Set<string>>();
export function ended(job: OpenJob, then: () => void): void {
  const l = job.line, done = ENDED.get(job.desk) ?? new Set<string>();
  ENDED.set(job.desk, done);
  if (l?.state !== "confirmed" || !job.tap || effectKey(job.tap) !== l.effect || done.has(l.effect)) return;
  done.add(l.effect);
  setTimeout(then, 0);
}

/** So long the glass lies still before the message can go, when it came by itself after the report: the key lies where the one before it lay. */
const STILL_MS = 800;
const CAME = new WeakMap<OpenJob, { timer?: ReturnType<typeof setTimeout> }>();
/** `read`: what he is to read stands there, and the time begins. `early`: he pressed all the same, so the time begins anew: whoever hammers on it opens nothing. */
export function rests(job: OpenJob, how?: "read" | "early"): boolean {
  const s = CAME.get(job);
  if (!s) return false;
  if ((how === "read" && !s.timer) || (how === "early" && s.timer)) { clearTimeout(s.timer); s.timer = setTimeout(() => { CAME.delete(job); job.desk.touch(); }, STILL_MS); }
  return true;
}
/** What this tool makes is left out for this time: he pressed it on the door. */
export const leftOut = (job: OpenJob): boolean => { const x = job.face.leave?.(job.input); return x ? job.desk.isLeft(x.what, x.object) : false; };
/** Reports whose message has come by itself, or would have: from then on the way there is a key again. */
const WENT = new WeakMap<OpenJob, string>();
/** The report that he sent from this drawer is up, and its message comes in a moment by itself: not while the kind is only tried for one pupil, nor when he left the message out. */
export function comes(job: OpenJob): boolean {
  const l = job.line, { desk } = job;
  return l?.state === "confirmed" && job.tap !== "" && effectKey(job.tap) === l.effect && WENT.get(job) !== l.effect && desk.gateOf(l.kind).state === "open" && !desk.isLeft("message", recordKey(job.subject, job.day));
}
/** The name of the pupil, or "" while he hides every name. */
export const whoOf = (job: OpenJob): string => (job.desk.hidden && job.desk.settings.hide === "all" ? "" : job.desk.nameOf(job.subject));
/** The next pupil whose record has no report yet, today's first, of those the store knows to be half done. */
export function nextReport(job: OpenJob): ReturnType<NonNullable<Face["next"]>> {
  const { desk } = job, here = new Set(desk.pupils().map((p) => p.key)), begun = new Set([...desk.effects.values()].filter((l) => l.kind === "study_report" && !["refused", "cancelled", "replaced"].includes(l.state)).map((l) => recordKey(l.subject, l.day)));
  const open = (desk.board?.unfinished ?? []).filter((u) => u.what === "report" && u.student !== job.subject && here.has(u.student) && !desk.isLeft("report", u.object) && !begun.has(u.object)), x = open.find((u) => u.day === job.day) ?? open[0];
  // Whoever sits beside him reads no other name while the names are hidden.
  return x ? { ...(desk.hidden ? { word: "study_report.of_another" } : { word: "study_report.of_pupil", fill: { pupil: desk.nameOf(x.student) } }), go: () => void desk.openJob("study_report", x.student, { student: x.student, day: x.day }) } : null;
}
const THERE = ["alimtalk_already_sent", "study_report_already_created"];
/** The code by which the draft, or the answer to his press, says that it is there already; "" when neither does. */
export const thereAlready = (job: OpenJob): string => [job.line?.state === "refused" ? job.line.code : "", ...(job.shown?.view.presses ?? []).map((p) => p.off ?? "")].find((c) => THERE.includes(c)) ?? "";
/** On its way, at its end, or only to be read here: then no key lies there that looks as if it could send once more. */
export function keyOut(job: OpenJob): boolean {
  const state = job.line?.state ?? "";
  const over = thereAlready(job) !== "";
  return over || leftOut(job) || job.desk.kind === "phone" || ["sending", "uncertain", "confirmed"].includes(state) || (["queued", "waiting"].includes(state) && (job.shown?.view.presses ?? []).every((p) => job.off(p) === "nothing_changed"));
}
/** The tool of the message, in the drawer where the report lay. */
export function openMessage(job: OpenJob): void {
  WENT.set(job, job.line?.effect ?? "");
  const input = { student: job.subject, day: job.day };
  void job.desk.openJob("alimtalk", job.subject, input);
  const next = job.desk.jobs.get(OpenJob.idOf("alimtalk", job.subject, input));
  if (next) { CAME.set(next, {}); job.desk.touch(); }
}
/** He has gone elsewhere meanwhile: nothing opens over his work, and the key that leads to the message is there again. */
export function notNow(job: OpenJob): void { WENT.set(job, job.line?.effect ?? ""); job.desk.touch(); }

/** A day as he says it: "1월 11일 월요일". */
export function dayText(day: string, language: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return language === "en" ? `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]} ${Number(m[2])}/${Number(m[3])}` : `${Number(m[2])}월 ${Number(m[3])}일 ${"일월화수목금토"[d]}요일`;
}
export interface Warned { field: string; line: number; text: string }
const FIELD_WORD: Readonly<Record<string, string>> = { progress_class: "progress", today_homework: "homework", word_delivere: "lessonMemo" };
/** A warning of edu-ops ("progress_class: progress_line_end (T2, warning, line 1)") in his words, and the line of the page it speaks of. */
export function warnedOf(desk: Desk, raw: string): Warned {
  const m = /^(\w+): (\w+) \([^)]*?(?:line (\d+))?\)$/.exec(raw), field = m ? FIELD_WORD[m[1]!] ?? "" : "", rule = `study_report.rule.${m?.[2] ?? ""}`, line = Number(m?.[3] ?? 0);
  if (!m || !field) return { field: "", line: 0, text: raw };
  const fill = { field: desk.word(field), n: line, what: desk.word(knows(rule) ? rule : "study_report.rule.other") };
  return { field, line, text: desk.word(line ? "study_report.rule_at" : "study_report.rule_in", fill) };
}

/** The blocks of the draft that a thing on the drawer speaks of, by their numbers: the page tells the job which of them were in sight (contract R49). */
export type Ns = readonly number[];
export const nsOf = (blocks: Blocks, ...words: string[]): Ns => blocks.filter((x) => "word" in x.b && words.includes(x.b.word)).map((x) => x.n);
/** Those that no thing speaks of: they count as seen at the end of the page, never before. */
export const restOf = (blocks: Blocks, ...said: Ns[]): Ns => { const has = new Set(said.flat()); return blocks.map((x) => x.n).filter((n) => !has.has(n)); };
const marks = (ns: Ns | undefined): Child[] => (ns ?? []).map((n) => h("i", { key: `n${n}`, class: "rp-n", "data-n": n, "aria-hidden": "true" }));
export interface Text { key: string; label: string; value: string; marked: readonly number[]; ns: Ns; differs?: boolean }
export interface Page { is: "paper" | "glass"; /** Where this page stands: with him, on its way, on the LMS. */ title: string; day: string; academy: string; cells: Child[]; texts: readonly Text[]; dim: boolean; empty: string; /** Of the day and the academy, and of what stands nowhere else. */ head?: Ns; rest?: Ns }
export function parentPage(p: Page): Node0 {
  return h("article", { key: "page", class: ["sheet", "rp-page", p.is, p.dim && "dim"].filter(Boolean).join(" ") },
    h("header", { key: "head" }, h("h3", null, p.title), h("small", null, [p.academy, p.day].filter(Boolean).join(", ")), marks(p.head)),
    p.cells.length > 0 && h("div", { key: "cells", class: "rp-cells" }, p.cells),
    h("dl", { key: "texts" }, p.texts.map((t) => h("div", { key: t.key, class: t.differs ? "rp-text differs" : "rp-text" }, h("dt", null, t.label),
      h("dd", null, t.value === "" ? h("i", null, p.empty) : t.value.split("\n").map((l, i) => h("p", { class: t.marked.includes(i + 1) ? "marked" : undefined }, l || " "))), marks(t.ns)))),
    p.rest && p.rest.length > 0 && h("div", { key: "rest", class: "rp-rest" }, marks(p.rest)));
}
export const cell = (key: string, label: string, is: string, ns: Ns, ...inside: Child[]): Node0 => h("div", { key, class: `rp-cell ${is}` }, h("small", { class: "rp-label" }, label), ...inside, marks(ns));
/** A word as it stands in a cell: he sees all of it, however long he made it. */
export const said = (value: string): Node0 => h("b", { class: value.length > 8 ? "long" : undefined }, value || "–");

/** What only he reads: slips of paper that hang beside the page. */
export interface Slip { key: string; title: string; lines: readonly string[]; loud?: boolean; ns?: Ns }
export const slips = (s: readonly Slip[]): Node0[] => s.map((x) => h("section", { key: x.key, class: x.loud ? "rp-slip loud" : "rp-slip" }, h("h4", null, x.title), x.lines.map((l) => h("p", null, l)), marks(x.ns)));

/** The door between him and the parent. `shut` runs from 0 to 1: what is shut cannot be taken back, and it falls only while a message counts. */
export interface Door { shut: number; big?: string; says: string; lintel: string; mark?: "tick" | "ask"; /** Whom it leads to, as the draft says it. */ ns?: Ns }
export const door = (d: Door, bolt?: Child): Node0 => h("div", { key: "door", class: ["rp-door", d.shut >= 1 && "closed", d.big && "counts", d.mark && `rp-${d.mark}`].filter(Boolean).join(" "), css: { "--shut": Math.round(d.shut * 1000) / 1000 } },
  h("b", { class: "rp-lintel" }, d.lintel, marks(d.ns)),
  h("div", { class: "rp-way", "aria-hidden": "true" }, h("i", { class: "rp-leaf" })),
  h("p", { class: "rp-says" }, d.big && h("strong", null, d.big), d.mark && h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: d.mark === "tick" ? "M5 13l4 4L19 7" : "M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 18v.2" })), h("span", null, d.says)),
  bolt);
/**
 * The bolt of the door: what he leaves out this time. It lies on the door and never in the foot, where a finger waits for the next key; it says so
 * where it was pressed, and the same place takes it back.
 */
export function bolt(job: OpenJob, leave: string): Child {
  const x = job.face.leave?.(job.input), state = job.line?.state ?? "";
  if (!x || ["queued", "waiting", "sending", "uncertain", "confirmed"].includes(state)) return null;
  const { desk } = job, left = leftOut(job), still = rests(job);
  return h("button", { key: left ? "bolt-back" : "bolt", type: "button", class: left ? "rp-bolt shot" : "rp-bolt", "data-press": left ? "rp:leave-back" : "rp:leave", "aria-disabled": still ? "true" : undefined,
    press: () => { if (still) rests(job, "early"); else desk.leave(x.what, x.object, job.pupil, !left); } }, h("i", { "aria-hidden": "true" }), h("span", null, desk.word(left ? "study_report.leave_back" : leave)));
}

/** Instead of a page: why there is none, and the one press that may help. */
export const noPage = (title: string, line: string, keys?: Child): Node0 => h("section", { key: "none", class: "sheet rp-none" }, h("h3", null, title), line !== "" && line !== title && h("p", null, line), keys);
export const againKey = (job: OpenJob): Node0 => h("button", { key: "again", type: "button", class: "yellow key", "data-press": "report:again", press: () => { job.work.presses++; void job.ask(true); } }, h("span", { class: "face" }, h("span", null, job.desk.word("read_again"))));
