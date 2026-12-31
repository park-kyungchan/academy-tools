/**
 * What the tool "on the way" knows and does (R72 to R74 of jobs.md): the blank slip under his thumb, the photo on the table, and the slips that
 * lie in the pupil's book until he has read them. The press that says what it is, is the press that keeps it. The face only draws this.
 */
import { BYTES, bytesIn } from "../../../contract/bounds.ts";
import type { Content, OtwBook, OtwStudent, OtwUnread } from "../../../contract/job/kinds/on-the-way.ts";
import { noteKey } from "../../../contract/keys.ts";
import type { Desk, Said } from "../../desk.ts";
import type { OpenJob } from "../../job.ts";
import type { Stand } from "../../stand.ts";
import { markedAs, runsOf, type Marks, type PadOf, type Run } from "../../views/pad.ts";
import { knows } from "../../words.ts";

export type OtwPhotoKind = "marked_sheet" | "contents_page" | "other";
/** new: only on this page; way: pressed, not in the store yet; no: the store said no; kept: read back. */
export type OtwState = "new" | "moment" | "way" | "kept" | "no";

export interface OtwKey {
  press: string; label: string;
  /** A second, small line on the key. */
  small?: string;
  active?: boolean; off?: string; why?: string;
  run: () => void;
}
export interface OtwSlip {
  id: string; key: string; what: "field_note" | "photo";
  /** Whose it is; "" for one without a pupil. */
  student: string; whose: string;
  kindLabel: string; bookLabel: string; unitText: string; ageText: string;
  /** Days it has lain there; null when nobody knows. */
  age: number | null;
  /** Empty for a photo, so that no file name and no digest is ever on the screen. */
  text: string; photoSrc: string;
  /** One press shows the photo at full width. */
  openKey: OtwKey | null;
  state: "lies" | "leaves" | Exclude<OtwState, "new">;
  /** What has become of his press on it, in words. */
  says: string;
  /** He wrote it while this page is open: nothing calls him to read it. */
  own: boolean;
  keys: readonly OtwKey[];
}
export interface OtwPhoto {
  url: string; big: boolean; state: OtwState; says: string; label: string;
  /** It is asked what it is: then the keys under his thumb are these. */
  asks: boolean;
  kinds: readonly OtwKey[]; bigKey: OtwKey; retakeKey: OtwKey; awayKey: OtwKey; /** Only while the press can still be taken back. */ backKey: OtwKey | null;
  /** The papers of this pupil that wait for marks, when it is not clear which one lies on the picture. */
  which: readonly OtwKey[];
  padOf: PadOf | null; noPaperText: string;
  /** What became of the numbers, apart from what became of the picture. */
  marks: { state: OtwState; list: string; /** Without the reason where the foot tells it at the same time. */ says: string; back: OtwKey | null } | null;
}
export interface OtwModel {
  pupil: string; pupilName: string;
  names: readonly (OtwKey & { student: string; /** For a row with little room. */ short: string; /** Words of his lie there that no press carries yet. */ begun: boolean })[];
  /** Moves the words begun for the pupil he has just left to this one: the only press that does. */
  bringKey: OtwKey | null;
  text: string; way: "spoken" | "typed";
  /** Changes when the paper is another one, so that no letter of the last slip stays on it. */
  paper: string;
  atUnit: string; hereText: string;
  talkKey: OtwKey; thoughtKey: OtwKey; photoKey: OtwKey; ocrKey: OtwKey;
  voice: { listening: boolean; prompt: boolean; notice: string; says: string; key: OtwKey; confirm: OtwKey; cancel: OtwKey };
  photoError: string;
  photo: OtwPhoto | null;
  /** What lies here for this pupil, the oldest first; and what lies elsewhere. */
  slips: readonly OtwSlip[]; /** Of other pupils, and still only in his hand: in sight without a press. */ near: readonly OtwSlip[]; others: readonly OtwSlip[]; othersOpen: boolean; othersKey: OtwKey;
  emptyText: string;
  /** The kept photo that he has opened. */
  open: { src: string; label: string; shut: OtwKey } | null;
  onTextInput: (next: string) => void;
}

type AllMarks = Record<string, Record<string, "wrong" | "blank">>;
interface Voice { stop: () => void; base: string; /** Before the last whole sentence: some browsers say it again, longer. */ before: string; last: string; dead: boolean; heardAt: number; watch: ReturnType<typeof setInterval> | undefined }
interface Held { digest: string; file: Blob; url: string; kind: OtwPhotoKind | ""; tap: string; kept: boolean; asks: boolean; big: boolean; marksTap: string; marksText: string; marksKept: boolean; marksWhy: string; /** Whom he kept it for, and in which tool. */ student: string; owner: OpenJob; /** What he pricked, for the case that it comes back. */ run: string; marks: Record<string, "wrong" | "blank"> }
/** What only this page knows of one open tool. */
interface Own { opened: number; paper: number; /** The pupil he has just left with words begun. */ left: string | null; voice: Voice | null; photo: Held | null }
/** What all these tools of one page share: a press belongs to its pupil and not to the tool it was made in. */
interface Shared { out: { tap: string; text: string; way: "spoken" | "typed"; student: string }[]; seen: Set<string>; photos: Set<Held> }

/** Nobody has spoken for so long: the ear is closed, for the browser may have closed it already without a word. */
export const SILENCE_MS = 8_000;
const OWN = new WeakMap<OpenJob, Own>();
const SHARED = new WeakMap<Desk, Shared>();
const sharedOf = (desk: Desk): Shared => { let s = SHARED.get(desk); if (!s) { s = { out: [], seen: new Set(), photos: new Set() }; SHARED.set(desk, s); } return s; };
/** On these pages he has read what the browser does with the sound. */
const TOLD = new WeakSet<object>();
const ownOf = (job: OpenJob): Own => { let o = OWN.get(job); if (!o) { o = { opened: 0, paper: 0, left: null, voice: null, photo: null }; OWN.set(job, o); } return o; };

const contentOf = (job: OpenJob): Partial<Content> | undefined => { const c = job.answer?.content as Partial<Content> | undefined; return c && Array.isArray(c.unread) ? c : undefined; };
const wordFor = (job: OpenJob, code: string, fill?: Readonly<Record<string, string | number>>): string => job.desk.word(knows(code) ? code : "not_known", fill);
/** Whom it is about: the pupil the tool was opened for, or the one he has pressed since. */
export const pupilOf = (job: OpenJob): string => (typeof job.edits["student"] === "string" ? job.edits["student"] : typeof job.input["student"] === "string" ? job.input["student"] : "");
const textOf = (job: OpenJob): string => job.desk.begun.get(pupilOf(job))?.text ?? "";
const wayOf = (job: OpenJob): "spoken" | "typed" => job.desk.begun.get(pupilOf(job))?.way ?? "typed";
/** Writes on the slip of this pupil. The words stay on this page until a press keeps them. */
function putText(job: OpenJob, student: string, text: string, way: "spoken" | "typed"): void {
  if (text === "") job.desk.begun.delete(student); else job.desk.begun.set(student, { text, way });
  job.stopped = ""; job.work.typed++; job.desk.touch();
}
/** The tool is about this pupil from now on. No word moves by it. */
function goTo(job: OpenJob, student: string): void {
  if (pupilOf(job) === student) return;
  hush(job, true);
  ownOf(job).paper++; job.typed.delete("otw.open");
  job.set({ student });
}
const joined = (a: string, b: string): string => (a && b ? `${a} ${b}` : a || b);

/** The books of this pupil: as the draft has them, else as the board does, so that a change of pupil or a lost line loses no unit. */
function booksOf(job: OpenJob, student: string): OtwBook[] {
  const c = contentOf(job);
  if (!student) return [];
  if (c && c.student === student && c.books) return c.books;
  return job.desk.rows().filter((r) => r.part === "book" && r.student === student).map((r) => ({ edition: r.about, label: r.label, state: r.state, role: r.kind, at_unit: r.text }));
}
/** Where the pupil stands, as the store has it; "" when it is not known, never the first unit of the book. */
function unitOf(job: OpenJob, student: string): { key: string; title: string | null } {
  const c = contentOf(job);
  if (c && student && c.student === student) return { key: c.at_unit ?? "", title: c.at_unit_title ?? null };
  const used = booksOf(job, student).filter((b) => b.state === "in_use"), key = (used.find((b) => b.role === "main") ?? used[0])?.at_unit ?? "";
  return { key, title: key ? job.desk.pupils().find((p) => p.key === student)?.units.find((u) => u.key === key)?.title ?? null : null };
}

// ---- What became of a press -------------------------------------------------------------------------------------

function becameOf(job: OpenJob, s: Said): { state: Exclude<OtwState, "new">; says: string } {
  const { desk } = job, w = (code: string): string => wordFor(job, code);
  if (s.how === "kept") return { state: "kept", says: w("kept") };
  if (s.how === "refused" || s.how === "question") { const code = s.answer && "code" in s.answer ? s.answer.code : ""; return { state: "no", says: [w("not_saved"), code && w(code)].filter(Boolean).join(" · ") }; }
  if (desk.outbox.inMoment(s.press.tap)) return { state: "moment", says: w("otw_in_a_moment") };
  if (!desk.outbox.line || !desk.device.online()) return { state: "way", says: w(desk.outbox.holds(s.press.tap) ? "otw_on_device" : "otw_only_open") };
  return { state: "way", says: w("otw_being_kept") };
}
/** Takes back a press that has not left this device; false when it has. */
function cancelled(job: OpenJob, tap: string, owner = job): boolean {
  const { desk } = job;
  if (!tap || !desk.outbox.canCancel(tap) || !desk.outbox.cancel(tap)) return false;
  desk.said.delete(tap);
  for (const j of new Set([owner, job])) { j.discardHold(tap); if (j.tap === tap) j.tap = ""; }
  return true;
}
/** What a press carried comes back to where it was (settle), and the tool goes to the pupil whose slip it is. */
function takeBack(job: OpenJob, tap: string, student?: string): void {
  job.work.presses++;
  if (cancelled(job, tap) && student !== undefined) { settle(job); goTo(job, student); }
  job.desk.touch();
}

/** Brings what this page holds into line with what has happened meanwhile. Sends nothing. */
function settle(job: OpenJob): void {
  const o = ownOf(job), { desk } = job, all = sharedOf(desk), c = contentOf(job);
  if (o.photo && o.photo.owner !== job) o.photo = null;
  if (o.opened !== job.work.opened) {
    const first = o.opened === 0;
    o.opened = job.work.opened; o.left = null; o.paper++;
    // Opened anew it is about the pupil whose tool he pressed; words begun for another lie on that one's slip. Only a photo that nobody has said anything of keeps the tool as it was.
    if (o.photo?.tap) dropPhoto(job);
    if (!o.photo && Object.hasOwn(job.edits, "student")) { delete job.edits["student"]; if (!first) void Promise.resolve().then(() => job.ask()); }
    for (const k of ["otw.prompt", "otw.voiceSays", "otw.photoError", "otw.others", "otw.open"]) job.typed.delete(k);
  }
  for (const u of c?.unread ?? []) all.seen.add(u.key);
  // A slip that was taken back, or whose "no" he has closed somewhere else: his words come back to the slip of their pupil and are never lost.
  for (const n of [...all.out]) {
    const s = desk.said.get(n.tap);
    if (s && s.how !== "kept") continue;
    all.out.splice(all.out.indexOf(n), 1);
    if (s || all.seen.has(noteKey(n.tap))) continue;
    const now = desk.begun.get(n.student)?.text ?? "";
    desk.begun.set(n.student, { text: now.trim() ? `${n.text}\n${now}` : n.text, way: n.way });
    o.paper++;
  }
  // A picture that lies on no table and is settled is the store's from now on.
  for (const h of all.photos) if (OWN.get(h.owner)?.photo !== h && !onItsWay(desk, h) && (all.seen.has(h.digest) || job.ready)) free(desk, h);
  const p = o.photo;
  if (!p) return;
  // After "Take mine" the tool stands for a new press on the same thing.
  const last = job.said?.press;
  if (p.tap && !desk.said.has(p.tap)) { if (last?.do === "keep_photo" && last.digest === p.digest) p.tap = job.tap; else if (!p.kept) { p.tap = ""; p.asks = true; } }
  if (p.tap && desk.said.get(p.tap)?.how === "kept") p.kept = true;
  if (p.marksTap && !desk.said.has(p.marksTap)) { if (last?.do === "mark_paper") p.marksTap = job.tap; else if (!p.marksKept) p.marksTap = ""; }
  if (p.marksTap && desk.said.get(p.marksTap)?.how === "kept") p.marksKept = true;
}

// ---- The blank slip ------------------------------------------------------------------------------------------------

/** Closes the ear. `dead`: what still comes from it is not written any more. */
function hush(job: OpenJob, dead: boolean, says = ""): void {
  const o = ownOf(job), v = o.voice;
  if (!v) return;
  v.dead ||= dead;
  clearInterval(v.watch); v.watch = undefined;
  o.voice = null;
  if (says) job.typed.set("otw.voiceSays", says);
  try { v.stop(); } catch { /* it had stopped by itself */ }
}
const voiceWord = (why: string): string => (why === "not_allowed" ? "otw_voice_not_allowed" : why === "no_such_thing" ? "otw_voice_not_here" : "otw_voice_failed");
function listen(job: OpenJob): void {
  const { desk } = job, o = ownOf(job), student = pupilOf(job);
  hush(job, true);
  TOLD.add(desk); job.typed.delete("otw.prompt"); job.typed.delete("otw.voiceSays");
  const v: Voice = { stop: () => {}, base: textOf(job).trim(), before: "", last: "", dead: false, heardAt: desk.clock(), watch: undefined };
  o.voice = v; o.paper++;
  const started = desk.device.voice(desk.settings.language === "ko" ? "ko-KR" : "en-US", (text, final) => {
    if (v.dead) return;
    v.heardAt = desk.clock();
    const said = text.trim(), again = v.last !== "" && said.startsWith(v.last), base = again ? v.before : v.base;
    if (final && said) { v.before = base; v.last = said; v.base = joined(base, said); }
    o.paper++;
    putText(job, student, joined(base, said) || v.base, "spoken");
  }, (why) => { if (o.voice === v) hush(job, false); job.typed.set("otw.voiceSays", voiceWord(why)); desk.touch(); });
  if (!started.here) { o.voice = null; job.typed.set("otw.voiceSays", voiceWord(started.why)); desk.touch(); return; }
  v.stop = started.stop;
  if (o.voice !== v) { try { v.stop(); } catch { /* it failed at once */ } desk.touch(); return; }
  // Nobody listens behind a closed tool, and no key says "listening" when the browser has long stopped.
  v.watch = setInterval(() => {
    if (!(desk.sheet?.is === "job" && desk.sheet.job === job)) hush(job, false);
    else if (desk.clock() - v.heardAt >= SILENCE_MS) { hush(job, false, "otw_voice_rested"); desk.touch(); }
  }, 500);
  desk.touch();
}
function noteOff(job: OpenJob, kind: "talk" | "thought", student: string, text: string): string {
  if (text.trim() === "") return "text_empty";
  if (bytesIn(text.trim()) > BYTES.field) return "otw_too_long";
  return kind === "talk" && !student ? "talk_needs_pupil" : "";
}
function keepNote(job: OpenJob, kind: "talk" | "thought"): void {
  const student = pupilOf(job), text = textOf(job).trim(), way = wayOf(job), unit = unitOf(job, student).key, o = ownOf(job);
  if (noteOff(job, kind, student, text)) return;
  hush(job, true);
  const tap = job.give({ do: "keep_note", ...(student ? { student } : {}), kind, way, text, ...(unit ? { unit } : {}), saw: {} }, undefined, undefined, [], ["slip"], { moment: true });
  if (!tap) return;
  // The slip has left his hand with these words: the paper under his thumb is a new one, and a second press keeps nothing twice.
  sharedOf(job.desk).out.push({ tap, text, way, student }); o.paper++; o.left = null;
  job.desk.begun.delete(student); job.typed.delete("otw.voiceSays");
  job.set({});
}

// ---- The photo ---------------------------------------------------------------------------------------------------------

/** A press for it is not settled: it has not gone yet, or the store said no. */
const onItsWay = (desk: Desk, h: Held): boolean => [h.tap, h.marksTap].some((t) => { const s = t ? desk.said.get(t) : undefined; return s !== undefined && s.how !== "kept"; });
function free(desk: Desk, h: Held): void {
  try { if (h.url) URL.revokeObjectURL(h.url); } catch { /* no page */ }
  sharedOf(desk).photos.delete(h);
}
/** The table is free again. What was pressed and is not settled lies in the book until it is. */
function dropPhoto(job: OpenJob): void {
  const o = ownOf(job), p = o.photo;
  o.photo = null;
  if (p && !sharedOf(job.desk).photos.has(p)) free(job.desk, p);
  const { digest: _d, mode: _m, marks: _k, ...rest } = job.edits;
  job.edits = rest; job.typed.delete("otw.run");
}
function takePhoto(job: OpenJob): void {
  const { desk } = job, o = ownOf(job);
  hush(job, false);
  job.typed.delete("otw.photoError"); desk.touch();
  const failed = (why: string): void => { if (why !== "given_up") job.typed.set("otw.photoError", why === "not_allowed" ? "otw_photo_not_allowed" : why === "no_such_thing" ? "otw_photo_not_here" : "otw_photo_failed"); desk.touch(); };
  void desk.device.photo().then((r) => {
    // He has closed the camera again: that is no fault, and nothing is said.
    if (!r.here) { failed(r.why); return; }
    // Taken again it is the same sheet: what he has pricked stays.
    if (o.photo?.asks) sharedOf(desk).photos.delete(o.photo);
    const again = o.photo?.asks ? { marks: job.edits["marks"], run: job.typed.get("otw.run") } : null;
    dropPhoto(job);
    if (again?.run) job.typed.set("otw.run", again.run);
    let url = "";
    try { url = URL.createObjectURL(r.file); } catch { /* no page */ }
    o.photo = { digest: r.digest, file: r.file, url, kind: "", tap: "", kept: false, asks: true, big: false, marksTap: "", marksText: "", marksKept: false, marksWhy: "", student: pupilOf(job), owner: job, run: "", marks: {} };
    job.set({ mode: "photo", digest: r.digest, ...(again?.marks ? { marks: again.marks } : {}) });
  }, () => failed("failed"));
}
function keepPhoto(job: OpenJob, kind: OtwPhotoKind, edition = ""): string {
  const p = ownOf(job).photo, student = pupilOf(job), { desk } = job;
  if (!p || (kind === "marked_sheet" && !student) || (kind === "contents_page" && !edition)) return "";
  const id = `photo:${p.digest}`, a = p.tap ? desk.said.get(p.tap)?.answer : undefined, now = a?.is === "question" ? a.now.find((n) => n.object === id)?.revision : undefined;
  const lies = now ?? contentOf(job)?.unread?.find((u) => u.what === "photo" && u.key === p.digest)?.revision, was = p.tap;
  const tap = job.give({ do: "keep_photo", ...(student ? { student } : {}), kind, ...(edition ? { edition } : {}), digest: p.digest, saw: lies ? { [id]: lies } : {} }, undefined, p.file, [], ["slip"], { moment: true });
  if (!tap) return "";
  // The newer word on the same picture answers what was asked about the older one.
  if (was && ["refused", "question"].includes(desk.said.get(was)?.how ?? "")) desk.nod(was);
  p.tap = tap; p.kind = kind; p.kept = false; p.asks = false; p.student = student; p.owner = job; sharedOf(desk).photos.add(p);
  const { digest: _d, mode: _m, ...rest } = job.edits;
  job.edits = rest;
  return tap;
}
const marksMap = (job: OpenJob, run: string): Marks => new Map(Object.entries((job.edits["marks"] as AllMarks | undefined)?.[run] ?? {}).map(([n, m]) => [Number(n), m]));
/** The numbers go as a press of their own, after the picture: each is told by itself what became of it, and each has its six seconds. */
function keepMarks(job: OpenJob, run: Run): void {
  const o = ownOf(job), p = o.photo;
  if (!p) return;
  job.work.presses++;
  const marks = marksMap(job, run.id), list = (m: "wrong" | "blank"): string => [...marks].filter(([, x]) => x === m).map(([n]) => n).sort((a, b) => a - b).join(", "), wrong = list("wrong"), blank = list("blank");
  p.marksText = wrong || blank ? [wrong && `${job.desk.word("wrong")} ${wrong}`, blank && `${job.desk.word("blank")} ${blank}`].filter(Boolean).join(" · ") : job.desk.word("all_right");
  p.marksTap = job.give(markedAs(run, marks, job.day), undefined, undefined, ["marks"], run.parts.map((x) => `paper:${x.key}`), { moment: true });
  p.run = run.id; p.marks = Object.fromEntries(marks) as Held["marks"];
  p.marksKept = false; p.marksWhy = p.marksTap ? "" : job.stopped || "being_kept";
  job.desk.touch();
}
function photoState(job: OpenJob, p: Held): { state: OtwState; says: string } {
  const s = p.tap ? job.desk.said.get(p.tap) : undefined;
  if (!p.tap) return { state: "new", says: wordFor(job, "not_kept_yet") };
  return s ? becameOf(job, s) : { state: "kept", says: wordFor(job, "kept") };
}

/** Back on the table with all that can still be taken back: the photo is asked about again, for the pupil it was kept for. */
function reTable(job: OpenJob, h: Held): void {
  const o = ownOf(job), from = OWN.get(h.owner);
  if (cancelled(job, h.marksTap, h.owner)) h.marksTap = "";
  if (cancelled(job, h.tap, h.owner)) { h.tap = ""; h.kind = ""; h.asks = true; }
  if (o.photo !== h) { if (o.photo) dropPhoto(job); if (from?.photo === h) from.photo = null; h.owner = job; o.photo = h; }
  if (!h.marksKept && Object.keys(h.marks).length > 0) { job.edits = { ...job.edits, marks: { [h.run]: h.marks } }; job.typed.set("otw.run", h.run); }
  goTo(job, h.student);
  job.set(h.tap ? {} : { mode: "photo", digest: h.digest });
}
/** Numbers that he has pricked and that no press carries yet. */
const pricked = (job: OpenJob, p: Held): boolean => !p.marksKept && (!p.marksTap || job.desk.said.get(p.marksTap)?.how === "refused") && Object.values((job.edits["marks"] as AllMarks | undefined) ?? {}).some((m) => Object.keys(m).length > 0);

function photoOf(job: OpenJob, student: string): OtwPhoto | null {
  const p = ownOf(job).photo, w = (code: string, fill?: Readonly<Record<string, string | number>>): string => wordFor(job, code, fill);
  if (!p) return null;
  const c = contentOf(job), at = photoState(job, p), asks = p.asks || at.state === "no", key = (press: string, label: string, run: () => void, more: Partial<OtwKey> = {}): OtwKey => ({ press, label, ...more, run: () => { if (more.off) return; job.work.presses++; run(); job.desk.touch(); } });
  const books = booksOf(job, student).filter((b) => b.state !== "taken_back").sort((a, b) => Number(b.state === "in_use") - Number(a.state === "in_use") || Number(b.role === "main") - Number(a.role === "main")).slice(0, 3);
  const off = (code: string): Partial<OtwKey> => ({ off: code, why: w(code) });
  const kinds = [
    key("photo:keep:marked_sheet", w("marked_sheet"), () => void keepPhoto(job, "marked_sheet"), student ? {} : off("sheet_needs_pupil")),
    ...(books.length ? books.map((b) => key(`photo:keep:contents_page:${b.edition}`, w("contents_page"), () => void keepPhoto(job, "contents_page", b.edition), { small: b.label || w("otw_book_unknown") })) : [key("photo:keep:contents_page", w("contents_page"), () => {}, off("contents_need_book"))]),
    // The store keeps no pupil on such a photo in the list of what is unread, so the key says so beforehand.
    key("photo:keep:other", w("otw_other_photo"), () => void keepPhoto(job, "other"), student ? { small: w("otw_without_pupil") } : {}),
  ];
  // Marks: only once he has said that it is a marked sheet, so that no stray press marks one; on a sheet of this pupil, on papers that the draft of this pupil names.
  const m = p.marksTap ? job.desk.said.get(p.marksTap) : undefined, became = m ? becameOf(job, m) : p.marksTap ? { state: "kept" as const, says: w("kept") } : p.marksWhy ? { state: "no" as const, says: `${w("not_saved")} · ${w(p.marksWhy)}` } : null;
  const sheet = student !== "" && p.student === student && p.tap !== "" && !asks && p.kind === "marked_sheet", done = became !== null && became.state !== "no";
  const runs = sheet && !done && c?.student === student ? runsOf(c.papers ?? []) : [], chosen = runs.length === 1 ? runs[0] : runs.find((r) => r.id === job.typed.get("otw.run"));
  const padOf: PadOf | null = chosen ? {
    runs: [chosen], marks: (r) => marksMap(job, r.id),
    mark: (r, n, x) => { job.work.presses++; p.marksWhy = ""; const all = (job.edits["marks"] as AllMarks | undefined) ?? {}, { [String(n)]: _old, ...rest } = all[r.id] ?? {}; job.set({ marks: { ...all, [r.id]: x ? { ...rest, [String(n)]: x } : rest } }); },
    keep: (r) => keepMarks(job, r),
    off: (r) => r.parts.map((x) => job.held(`paper:${x.key}`)).find(Boolean) ?? "",
  } : null;
  return {
    url: p.url, big: p.big, ...at, asks, label: p.kind ? w(p.kind === "other" ? "otw_other_photo" : p.kind) : w("photo"), kinds,
    bigKey: key("photo:big", w(p.big ? "otw_smaller" : "otw_larger"), () => { p.big = !p.big; }),
    retakeKey: key("photo:take", w("otw_retake_photo"), () => takePhoto(job)),
    // What is kept leaves the table; what is not kept is thrown away, and the key says which.
    awayKey: key("photo:away", w(p.tap && at.state !== "no" ? (pricked(job, p) ? "otw_throw_numbers" : "otw_put_away") : "otw_throw_away"), () => { if (at.state === "no") sharedOf(job.desk).photos.delete(p); else if (pricked(job, p)) p.marksTap = ""; dropPhoto(job); job.set({}); }),
    backKey: p.tap && job.desk.outbox.canCancel(p.tap) ? key(`back:${p.tap}`, w("otw_take_back"), () => reTable(job, p)) : null,
    which: runs.length > 1 && !chosen ? runs.map((r) => key(`photo:paper:${r.id}`, r.parts.map((x) => x.title).join(", ") || w("not_known"), () => job.typed.set("otw.run", r.id), r.days > 0 ? { small: ago(job, r.days) } : {})) : [],
    padOf, noPaperText: sheet && !done && c?.student === student && runs.length === 0 ? w("otw_no_open_paper") : "",
    marks: became && { state: became.state, list: became.state === "no" ? "" : p.marksText, says: became.state === "no" && job.tap === p.marksTap ? w("not_saved") : became.says,
      back: p.marksTap && job.desk.outbox.canCancel(p.marksTap) ? key(`back:${p.marksTap}`, w("otw_take_back"), () => { if (cancelled(job, p.marksTap)) p.marksTap = ""; }) : null },
  };
}

// ---- What lies in the book -----------------------------------------------------------------------------------------------

const ago = (job: OpenJob, days: number | null): string => (days === null ? wordFor(job, "not_known") : days === 0 ? wordFor(job, "today") : days === 1 ? wordFor(job, "otw_yesterday") : wordFor(job, "otw_days_ago", { n: days }));

function slipsOf(job: OpenJob): OtwSlip[] {
  const { desk } = job, o = ownOf(job), all = sharedOf(desk), c = contentOf(job), w = (code: string, fill?: Readonly<Record<string, string | number>>): string => wordFor(job, code, fill), said = [...desk.said.values()];
  const names = new Map((c?.students ?? []).map((s) => [s.key, s.name])), whose = (k: string): string => (k ? names.get(k) || desk.nameOf(k) || w("not_known") : w("otw_no_pupil"));
  const back = (press: string, tap: string, student?: string): OtwKey => ({ press, label: w("otw_take_back"), run: () => takeBack(job, tap, student) });
  const opens = (id: string): OtwKey => ({ press: `photo:open:${id}`, label: w("otw_larger"), run: () => { job.work.presses++; job.typed.set("otw.open", id); desk.touch(); } });
  const away = [...all.photos].filter((h) => h !== o.photo && h.tap !== "" && (onItsWay(desk, h) || !(all.seen.has(h.digest) || job.ready)));
  const lies = (c?.unread ?? []).flatMap((u: OtwUnread): OtwSlip[] => {
    const obj = `${u.what}:${u.key}`, isPhoto = u.what === "photo";
    if (isPhoto && (o.photo?.digest === u.key || away.some((h) => h.digest === u.key))) return [];
    const read = said.findLast((s) => s.press.do === "mark_read" && s.press.key === u.key && s.press.what === u.what), on = read && (read.how === "waiting" || read.how === "asking"), became = read ? becameOf(job, read) : null;
    // Read, and nobody has laid it here anew since.
    if (read?.how === "kept" && read.press.saw[obj] === u.revision) return [];
    const go: OtwKey = { press: `read:${u.what}:${u.key}`, label: w("otw_mark_read"), run: () => { job.work.presses++; if (read && !on) desk.nod(read.press.tap); job.give({ do: "mark_read", what: u.what, key: u.key, saw: { [obj]: u.revision } }, undefined, undefined, [], undefined, { moment: true }); desk.touch(); } };
    return [{
      id: obj, key: u.key, what: u.what, student: u.student, whose: u.student ? u.student_name || whose(u.student) : w("otw_no_pupil"), kindLabel: w(u.kind === "other" ? "otw_other_photo" : u.kind),
      bookLabel: isPhoto && u.kind === "contents_page" ? u.edition_label ?? w("otw_book_unknown") : "", unitText: isPhoto || !u.student ? "" : u.unit_key ? u.unit_title ?? w("not_known") : w("otw_inside_cover"),
      ageText: ago(job, u.age_days), age: u.age_days, text: isPhoto ? "" : u.text, photoSrc: isPhoto ? desk.transport.photo(u.key) : "", openKey: isPhoto ? opens(obj) : null,
      state: on ? "leaves" : "lies", says: on ? [w("otw_mark_read"), became!.state === "moment" ? "" : became!.says].filter(Boolean).join(" · ") : became?.state === "no" ? became.says : "",
      own: said.some((s) => (s.press.do === "keep_note" && noteKey(s.press.tap) === u.key) || (s.press.do === "keep_photo" && s.press.digest === u.key)),
      keys: on ? (desk.outbox.canCancel(read.press.tap) ? [back(`unread:${u.what}:${u.key}`, read.press.tap)] : []) : [go],
    }];
  });
  // What he has just written: it lies here at once, and says itself how far it is, until the store shows it.
  const fresh = said.flatMap((s): OtwSlip[] => {
    const p = s.press;
    if (p.do !== "keep_note" || (s.how === "kept" && (all.seen.has(noteKey(p.tap)) || job.ready))) return [];
    const b = becameOf(job, s), unit = p.unit ? unitOf(job, p.student ?? "") : null, { tap } = p;
    return [{
      id: `tap:${tap}`, key: noteKey(tap), what: "field_note", student: p.student ?? "", whose: whose(p.student ?? ""), kindLabel: w(p.kind), bookLabel: "",
      unitText: !p.student ? "" : p.unit ? (unit?.key === p.unit && unit.title) || w("otw_present_unit") : w("otw_inside_cover"), ageText: w("today"), age: 0, text: p.text, photoSrc: "", openKey: null, state: b.state, says: b.says, own: true,
      keys: b.state === "no" ? [{ press: `again:${tap}`, label: w("otw_write_again"), run: () => { job.work.presses++; if (!all.out.some((n) => n.tap === tap)) all.out.push({ tap, text: p.text, way: p.way, student: p.student ?? "" }); if (job.tap === tap) job.tap = ""; desk.nod(tap); settle(job); goTo(job, p.student ?? ""); } }] : desk.outbox.canCancel(tap) ? [back(`back:${tap}`, tap, p.student ?? "")] : [],
    }];
  });
  // A photo that he has put away before it was settled: it says how far it and its numbers are, and comes back whole.
  const pictures = away.map((h): OtwSlip => {
    const at = photoState(job, h), m = h.marksTap ? desk.said.get(h.marksTap) : undefined, marks = m ? becameOf(job, m) : null, states = [at.state, marks?.state], state = (["no", "moment", "way"] as const).find((x) => states.includes(x)) ?? "kept";
    const says = marks && at.state !== "no" ? (marks.state === "no" ? w("otw_only_marks_refused") : `${h.marksText} · ${marks.says}`) : at.says;
    const again = (press: string, label: string): OtwKey => ({ press, label, run: () => { job.work.presses++; reTable(job, h); } });
    return {
      id: `tap:${h.tap}`, key: h.digest, what: "photo", student: h.student, whose: whose(h.student), kindLabel: w(h.kind === "other" ? "otw_other_photo" : h.kind || "photo"), bookLabel: "", unitText: "", ageText: w("today"), age: 0,
      text: "", photoSrc: h.url || desk.transport.photo(h.digest), openKey: opens(`tap:${h.tap}`), state, says, own: true,
      keys: state === "no" ? [again(`again:${h.tap}`, w("otw_open_again"))] : desk.outbox.canCancel(h.tap) || (h.marksTap && desk.outbox.canCancel(h.marksTap)) ? [again(`back:${h.tap}`, w("otw_take_back"))] : [],
    };
  });
  return [...lies, ...pictures, ...fresh];
}

/** A Korean name of up to three letters whole, any other by its first two, as on the tabs of the board. */
const shortOf = (name: string): string => (/^\p{Script=Hangul}{2,3}$/u.test(name) ? name : [...name].slice(0, 2).join(""));

/** Everything the face draws. */
export function model(job: OpenJob): OtwModel {
  settle(job);
  const { desk } = job, o = ownOf(job), c = contentOf(job), w = (code: string, fill?: Readonly<Record<string, string | number>>): string => wordFor(job, code, fill);
  const student = pupilOf(job), text = textOf(job), unit = unitOf(job, student);
  const pupils = desk.pupils(), all: OtwStudent[] = c?.students?.length ? c.students : pupils.map((p) => ({ key: p.key, name: p.name })), here = (k: string): number => { const i = pupils.findIndex((p) => p.key === k); return i < 0 ? pupils.length : i; };
  const pupilName = student ? all.find((s) => s.key === student)?.name || desk.nameOf(student) : "";
  const { begun } = desk, words = (k: string): boolean => (begun.get(k)?.text ?? "").trim() !== "", nameOf = (k: string): string => (k ? all.find((s) => s.key === k)?.name || desk.nameOf(k) || w("not_known") : w("otw_no_pupil"));
  const choose = (k: string): void => {
    job.work.presses++;
    if (k === student) return;
    hush(job, true);
    if (o.photo?.tap && !o.photo.asks) dropPhoto(job);
    job.typed.delete("otw.run"); { const { marks: _m, ...rest } = job.edits; job.edits = rest; }
    // Words without a pupil get him by this press. All others stay where they were begun.
    const nameless = begun.get("");
    if (student === "" && nameless && words("") && !words(k)) { begun.set(k, nameless); begun.delete(""); }
    o.left = words(student) ? student : o.left !== null && words(o.left) ? o.left : null;
    goTo(job, k);
  };
  const { left } = o, bring = left !== null && left !== student && words(left) && !words(student);
  const names = [...[...all].sort((a, b) => here(a.key) - here(b.key)).map((s) => s.key), ""].map((k) => ({ student: k, press: `for:${k}`, label: nameOf(k), short: shortOf(nameOf(k)), begun: k !== student && words(k), active: k === student, run: () => choose(k) }));
  const keep = (kind: "talk" | "thought"): OtwKey => { const off = noteOff(job, kind, student, text); return { press: `keep:${kind}`, label: w(off === "text_empty" ? kind : `otw_keep_${kind}`), ...(off ? { off, why: w(off) } : {}), run: () => { if (off) return; job.work.presses++; keepNote(job, kind); } }; };
  const listening = o.voice !== null, prompt = job.typed.get("otw.prompt") === "yes", ocrKey: OtwKey = { press: "photo:ocr", label: w("otw_read_numbers"), off: "not_here", why: w("not_here"), run: () => {} };
  const slips = slipsOf(job), foreign = slips.filter((s) => s.student !== student), inHand = (s: OtwSlip): boolean => s.id.startsWith("tap:") && s.state !== "kept", near = foreign.filter(inHand), others = foreign.filter((s) => !inHand(s)), error = job.typed.get("otw.photoError") ?? "", says = job.typed.get("otw.voiceSays") ?? "";
  const opened = job.typed.get("otw.open"), big = opened ? slips.find((s) => s.id === opened && s.openKey) : undefined;
  return {
    pupil: student, pupilName, names, text,
    bringKey: bring ? { press: `bring:${left}`, label: left ? w("otw_bring", { name: nameOf(left) }) : w("otw_bring_nameless"), run: () => { job.work.presses++; begun.set(student, begun.get(left)!); begun.delete(left); o.left = null; o.paper++; desk.touch(); } } : null,
    open: big ? { src: big.photoSrc, label: [big.student !== student && big.whose, big.kindLabel, big.ageText].filter(Boolean).join(" · "), shut: { press: "photo:shut", label: w("otw_smaller"), run: () => { job.work.presses++; job.typed.delete("otw.open"); desk.touch(); } } } : null,
    near, way: wayOf(job),
    paper: `slip${o.paper}`, atUnit: unit.key, hereText: !student ? w("otw_goes_nowhere") : !unit.key ? w("otw_goes_in_front") : unit.title ? w("otw_goes_here", { unit: unit.title }) : w("otw_present_unit"),
    talkKey: keep("talk"), thoughtKey: keep("thought"), photoKey: { press: "photo:take", label: w("photo"), ...(o.photo && !o.photo.asks && pricked(job, o.photo) ? { off: "otw_numbers_first", why: w("otw_numbers_first") } : {}), run: () => { job.work.presses++; takePhoto(job); } }, ocrKey,
    voice: {
      listening, prompt, notice: w("otw_voice_notice"), says: says ? w(says) : "",
      key: listening ? { press: "voice:stop", label: w("otw_speak_stop"), active: true, run: () => { job.work.presses++; hush(job, false); desk.touch(); } }
        : { press: "voice:start", label: w("otw_speak"), run: () => { job.work.presses++; if (TOLD.has(desk)) listen(job); else { job.typed.set("otw.prompt", "yes"); job.typed.delete("otw.voiceSays"); desk.touch(); } } },
      confirm: { press: "voice:confirm", label: w("otw_voice_start"), run: () => { job.work.presses++; listen(job); } },
      cancel: { press: "voice:cancel", label: w("close"), run: () => { job.work.presses++; job.typed.delete("otw.prompt"); desk.touch(); } },
    },
    photoError: error ? w(error) : "", photo: photoOf(job, student),
    slips: slips.filter((s) => s.student === student), others, othersOpen: job.typed.get("otw.others") === "yes",
    othersKey: { press: "others", label: w("otw_others_n", { n: others.length }), active: job.typed.get("otw.others") === "yes", run: () => { job.work.presses++; job.typed.set("otw.others", job.typed.get("otw.others") === "yes" ? "" : "yes"); desk.touch(); } },
    emptyText: w("otw_empty_unread"),
    // He writes on by hand: from here on the paper is his, and nothing that is heard late writes over it.
    onTextInput: (next) => { hush(job, true); job.typed.delete("otw.voiceSays"); o.left = null; putText(job, student, next, wayOf(job) === "spoken" && next ? "spoken" : "typed"); },
  };
}

/** How many letters must go before it fits: he counts letters, the store counts bytes. */
function tooMany(text: string): number {
  let over = bytesIn(text) - BYTES.field, n = 0;
  for (const letters = [...text]; over > 0; n++) over -= bytesIn(letters.pop()!);
  return n;
}
/** The line in the foot. It speaks of what lies under his thumb; what became of a slip stands on the slip. */
export function says(job: OpenJob, is: Stand["is"]): string | undefined {
  // Two presses for one sheet: where only the numbers were refused, the line says that the picture is safe.
  const p = ownOf(job).photo, no = p?.marksTap ? job.desk.said.get(p.marksTap)?.how : undefined;
  if (is === "refused" && p && no === "refused" && job.tap === p.marksTap && photoState(job, p).state === "kept") return wordFor(job, "otw_only_marks_refused");
  if (["refused", "changed", "asking_store", "stopped", "store_restored"].includes(is)) return undefined;
  const o = ownOf(job), text = textOf(job), w = (code: string): string => wordFor(job, code);
  if (o.voice) return w("otw_voice_listening");
  if (o.photo && (o.photo.asks || photoState(job, o.photo).state === "no")) return w("otw_photo_asks");
  if (p && pricked(job, p)) return w("otw_numbers_not_kept");
  if (p?.kind === "marked_sheet" && !p.marksTap && !["pressed", "kept_here", "kept"].includes(is) && (contentOf(job)?.papers?.length ?? 0) > 0) return w("otw_prick");
  const n = tooMany(text.trim());
  if (n > 0) return wordFor(job, "otw_too_long_by", { n });
  if (text.trim()) return w("not_kept_yet");
  return ["pressed", "kept_here", "kept"].includes(is) ? undefined : w("otw_hint");
}
