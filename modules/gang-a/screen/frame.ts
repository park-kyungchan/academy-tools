/**
 * The place where the parts of the lesson day hang. The frame knows no job by name: it takes the faces it is given, asks each what waits,
 * and pulls out the drawer of the one he presses: the sheets that the service drew for him, and below them the foot (views/foot.ts).
 * A part brings one file `jobs/<job>.ts` with its face, and nothing here changes (tests/frame.test.ts hangs up a job that does not exist).
 */
import { bytesIn } from "../contract/bounds.ts";
import { BOUNDS, UNFINISHED_EFFECT, type EffectLine, type ViewBlock } from "../contract/messages/api.ts";
import type { BoardRow } from "../contract/schema/functions.ts";
import { textWidth } from "../contract/rules.ts";
import type { EffectKind, LeftKind } from "../contract/vocabulary.ts";
import type { Desk } from "./desk.ts";
import { h, type Child, type Node0 } from "./dom.ts";
import type { Input, OpenJob } from "./job.ts";
import { nameless } from "./kept-day.ts";
import type { Pupil } from "./model.ts";
import type { Both, Stand } from "./stand.ts";
import { knows, type Line } from "./words.ts";
import { bar, going } from "./views/foot.ts";

/** What a part gives. Only `kind`, `waits` and `input` are asked for; everything else has a plain form here. */
export interface Face {
  kind: string;
  /** The outline of its tool, drawn in 24 by 24; a job without one shows its name alone. */
  sign?: string;
  /** Whose bench it hangs on: each pupil's, that of the class (exam, weekly report), or both, and then `input` gets no pupil there. */
  of?: "pupil" | "class" | "both";
  /** Rows that wait for this job; their number is on its tool. For the class all rows of the part are asked. */
  waits: (r: BoardRow, day: string) => boolean;
  /** Words for what he pressed, for the correction slip after "Take mine". */
  pressWord?: (press: Record<string, unknown>) => string | undefined;
  /** The name of the pupil whose it is, for a tool of the class that is open for one pupil alone; "" when it is the class's. */
  whose?: (job: OpenJob) => string;
  /** What the job needs to know, made from the row that waits; null while nothing does, and then it does not open. `p` is null for the class. */
  input: (p: Pupil | null, row: BoardRow | undefined, day: string) => unknown;
  /** The kinds of effect it asks for. None: the run in the foot ends at "Kept". */
  effects?: readonly EffectKind[];
  /** Of several effects with the same kind, pupil and day: is this one of this tool? */
  mine?: (l: EffectLine, input: Input) => boolean;
  /** Its text is saved, not sent: "Not saved" instead of "Not sent". */
  saves?: boolean;
  /** Presses this part carries out itself, by `does` of the view. The main button needs none: the frame sends what the service made. */
  presses?: Readonly<Record<string, (job: OpenJob) => void>>;
  /** Of these, the ones that end in the main button's press, such as "keep a note and send": they are off for the same reasons. */
  approves?: readonly string[];
  /** Why the press that approves must rest just now though the draft allows it, as a code, with what its words are filled with; "" or null when it need not. It can only hold back. */
  off?: (job: OpenJob) => string | { code: string; fill?: Readonly<Record<string, string | number>> } | null;
  /** What it makes is there already, and the same press would make it twice: the main button is not there until he asks for another in the tool itself. */
  out?: (job: OpenJob) => boolean;
  /** Its own keys in the foot, where the main button lies in every tool: for a part whose service makes no press beforehand. One of them bears the class `main`. */
  hand?: (job: OpenJob) => Child;
  /** What the foot says in place of the frame's word for this state; undefined leaves that word. It never says more than is true. */
  says?: (job: OpenJob, is: Stand["is"]) => string | undefined;
  /** The words of the gates on the rail, when this press goes another way than the usual one: two for what stays in the house. */
  gates?: (job: OpenJob) => readonly string[] | undefined;
  /** Whose judgement this press is about: name and colour stand on the slip that asks why, whatever lies on the bench meanwhile. */
  whom?: (job: OpenJob, press: Record<string, unknown>) => { name: string; css: Record<string, string> } | undefined;
  /** The press that keeps typed fields in the store (`OpenJob.keep`); with it, "Save" waits for the typing on its way. */
  keeps?: (job: OpenJob, fields: Readonly<Record<string, string>>) => Record<string, unknown>;
  /** What "Save" keeps before it approves, beside the typing on its way: what stands on the page and not yet in the store. */
  whole?: (job: OpenJob) => Readonly<Record<string, string>>;
  /** A draft of these edits has arrived: what the face keeps by itself, it keeps now, never while drawing. */
  arrived?: (job: OpenJob) => void;
  /** Something beside the board has changed while the tool is open, such as the time of the last reading: here it asks for its view anew where it shows that. */
  heard?: (job: OpenJob) => void;
  /** Blocks of the view that are for the page alone: he need not have seen them, and they are no part of what he saw. */
  unseen?: readonly string[];
  /** When set, exactly these block words must be seen before approving (never evidence or last record). */
  mustSee?: readonly string[];
  /** Optional non-blocking note shown beside the main save button (e.g. empty homework). */
  saveNote?: (job: OpenJob) => string;
  /** A field of a text in question, as he reads it: its word and its value, never a key or a code. */
  field?: (name: string, value: string, desk: Desk) => [word: string, value: string];
  /** What of this job was left unsaved: it stands on top of the first screen (R28 of jobs.md). */
  overdue?: (pupils: readonly Pupil[], day: string) => { subject: string; input: Readonly<Record<string, unknown>>; name: string }[];
  /** A drawing of its own in place of the plain sheets. It must show all that the plain ones would. */
  draw?: (job: OpenJob) => Child;
  /** Words that the contract does not have, English and Korean. */
  words?: Readonly<Record<string, Line>>;
  /** Where the day goes on once it is done: one key in the foot. */
  next?: (job: OpenJob) => { word: string; fill?: Readonly<Record<string, string>>; go: () => void } | null;
  /** That key lies there too while its effect waits its turn, counts or is on its way: nobody has to sit and watch it. */
  meanwhile?: true;
  /** It goes on by itself in a moment: then no key lies there that something else would take the place of. */
  comes?: (job: OpenJob) => boolean;
  /** Nothing in the drawer takes a press yet, because it came by itself where another one lay. `early`: he pressed all the same, and it rests anew. */
  rests?: (job: OpenJob, early?: boolean) => boolean;
  /** After a short print (`sheets_missing`), what "Print the rest" does in the foot. */
  rest?: (job: OpenJob) => { word: string; go: () => void } | null;
  /** What takes the place of the main button once its press is on its way or read back: the next pupil under the same thumb. */
  onward?: (job: OpenJob, s: Stand) => { id: string; text: string; note?: string; go: () => void } | null;
  /** What stands here is no longer what he sent, or what was read back: the word for it, else "". The foot then no longer says "Done". */
  moved?: (job: OpenJob) => string;
  /** One line between the name on the drawer and the sheets: what he left behind him and may still have to touch. It never scrolls away. */
  above?: (job: OpenJob) => Child;
  /** "Did it happen?": the number that stands there is asked for, and must be typed or may be missing. */
  number?: "needed" | "or_none";
  /** For "Keep what is there" (`keep_there`), where there is a text on the other side. */
  there?: (job: OpenJob) => { what: "lesson_record" | "cism_week"; object: string } | null;
  /** What "Not this time" (`leave_out`) leaves out. */
  leave?: (input: Input) => { what: LeftKind; object: string } | null;
  /** Word key for the `leave_out` button (e.g. `no_homework`); defaults to `leave_out`. */
  leaveWord?: string;
  /** Too much goes with one press: the first one only asks, in this word (a key), and the second leaves it out. */
  leaveAsks?: string;
  /** The face bears that key itself, on the thing it leaves out, and there it is taken back too. The drawer stays open. */
  leaveHere?: true;
  /** The tag on the board opens it with one press, without the pupil's bench between. */
  atOnce?: true;
  /** It is reached by the round key at the edge of every page (R72). The rows it names lie in it unread: their edge sticks out of the key. */
  round?: (r: BoardRow) => boolean;
  /** It can be used before the service has answered at all: what it takes down needs no draft, so a lost line does not shut it. */
  bare?: true;
  /** Whom it is about just now, where he can change that inside the tool: name and colour of the drawer are this pupil's. "" for nobody. */
  about?: (job: OpenJob) => string;
  /** A word for the tag on the board when he closed it half done; null when nothing is left open in it. */
  unfinished?: (job: OpenJob) => string | null;
  /** Edit keys that hold screen-only values (R81); removed when the drawer closes. */
  screenOnly?: readonly string[];
  /** Called by Ctrl+Z while this tool is open. True when it took something back; else the strip says nothing to take back here. */
  takeBack?: (o: OpenJob) => boolean;
}

export const rowOfEffect = (l: EffectLine): BoardRow => ({
  part: "effect", student: l.subject, key: l.effect, revision: "", about: l.thing, label: l.code, state: l.state, kind: l.kind, day: l.day, n: l.sheets_total, text: "", early: 0, copied: 0, was: "",
});
/** What waits for one tool: rows (including `board.unfinished` and, for the class, open `board.effects`) that he has not left out and for which `input` gives something, once each. */
export function waitingFor(desk: Desk, f: Face, p: Pupil | null): BoardRow[] {
  // Of the board that this device kept only the numbers are here.
  if (desk.keptAt) return nameless(desk.keptWaits(f.kind, p?.key ?? ""), p?.key ?? "");
  const baseRows = p ? p.rest : desk.pupils().flatMap((x) => x.rest), day = desk.board?.day ?? "";
  const seen = new Set<string>();
  const rows: BoardRow[] = [];
  const addRow = (r: BoardRow): void => {
    const rk = `k:${r.part}:${r.key}`;
    if (seen.has(rk)) return;
    seen.add(rk);
    if (r.part === "effect" && f.waits(r, day)) {
      if (r.kind === UNFINISHED_EFFECT.report || r.kind === UNFINISHED_EFFECT.message) seen.add(`e:${r.kind}|${r.student}|${r.day}`);
      if (r.about !== "") seen.add(`a:${r.kind}|${r.about}`);
    }
    rows.push(r);
  };
  for (const r of baseRows) addRow(r);
  if (p === null) {
    for (const l of desk.board?.effects ?? []) addRow(rowOfEffect(l));
  }
  for (const l of desk.effects?.values() ?? []) {
    if (p ? l.subject === p.key : /^(class|teacher):/.test(l.subject)) addRow(rowOfEffect(l));
  }
  for (const u of desk.board?.unfinished ?? []) {
    if (p !== null && u.student !== p.key) continue;
    const kind = UNFINISHED_EFFECT[u.what];
    const dk = u.what === "report" || u.what === "message" ? `e:${kind}|${u.student}|${u.day}` : `a:${kind}|${u.object}`;
    if (seen.has(dk)) continue;
    addRow({
      part: "effect", student: u.student, key: `unfinished:${u.what}:${u.object}`, revision: "", about: u.object, label: "", state: "queued", kind, day: u.day, n: 0, text: "", early: 0, copied: 0, was: "",
    });
  }
  for (const r of desk.rows?.() ?? []) {
    if (r.part !== "book" || r.state !== "finished") continue;
    if (p !== null && r.student !== p.key) continue;
    if (desk.isLeft("hand_in", r.key)) continue;
    const kind = UNFINISHED_EFFECT.hand_in;
    if (seen.has(`a:${kind}|${r.key}`)) continue;
    addRow({
      part: "effect", student: r.student, key: `unfinished:hand_in:${r.key}`, revision: "", about: r.key, label: "", state: "queued", kind, day: r.day, n: 0, text: "", early: 0, copied: 0, was: "",
    });
  }
  return rows.filter((r) => {
    if (!f.waits(r, day)) return false;
    const input = f.input(p, r, day);
    if (input === null || input === undefined) return false;
    const x = f.leave?.(input as Input);
    return !x || !desk.isLeft(x.what, x.object);
  });
}
/** The states that a closed tool must tell; a finished one is quiet. */
const LOUD = ["uncertain", "refused", "sending", "queued", "waiting"];
/** In one line, what a closed tool has to say, and whether it asks him. */
export function toolSays(desk: Desk, f: Face, subject: string): { text: string; asks: boolean } | null {
  const l = desk.linesOf(f, subject, {}).at(-1);
  if (!l || !LOUD.includes(l.state)) return null;
  const asks = l.ask !== "nothing" || l.state === "refused" || l.state === "uncertain";
  return { text: desk.word(l.ask === "sheets" ? "how_many_sheets" : l.ask === "happened" ? "did_it_happen" : l.ask === "still_yes" ? "older_than_ten" : l.state === "refused" ? (f.saves ? "not_saved" : "not_sent") : l.state), asks };
}

/** The tools on the wall: each in its own place, always the same. One that something waits for hangs out, the others lie in. */
export function shelf(desk: Desk, p: Pupil | null, faces: readonly Face[]): Node0 {
  const day = desk.board?.day ?? "", bench = p ? "pupil" : "class", mine = faces.filter((f) => f.of === "both" || (f.of ?? "pupil") === bench);
  return h("section", { class: "shelf", "aria-label": desk.word("jobs") }, h("h2", null, desk.word("jobs")),
    h("div", { class: "machines" }, mine.map((f) => {
      const rows = waitingFor(desk, f, p), name = desk.word(f.kind), subject = p?.key ?? desk.classSubject, says = toolSays(desk, f, subject);
      return h("button", { key: f.kind, type: "button", class: ["machine", rows.length > 0 && "waits", says && "says", says?.asks && "asks"].filter(Boolean).join(" "), "data-press": p ? `job:${f.kind}:${p.key}` : `job:${f.kind}`, "aria-label": [name, rows.length ? desk.word("open_n", { n: rows.length }) : "", says?.text].filter(Boolean).join(", "), press: () => void desk.openJob(f.kind, subject, f.input(p, rows[0], day)) },
        f.sign && h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: f.sign })), h("span", null, name, says && h("small", null, says.asks && h("i", { "aria-hidden": "true" }, "?"), says.text)), rows.length > 0 && h("b", { "aria-hidden": "true" }, rows.length));
    })));
}

// ---- The sheets ------------------------------------------------------------------------------------------------

/** Lines that the other text does not have, marked by a word and a sign, not by colour alone. */
export function compared(b: Both, desk: Desk): Node0 {
  const his = b.his.split("\n"), there = b.there.split("\n"), side = (own: readonly string[], other: readonly string[], word: string, cls: string): Node0 =>
    h("div", { class: cls }, h("small", null, desk.word(word)), own.join("") === "" ? h("p", null, "\u2013") : own.map((l) => (other.includes(l) ? h("p", null, l) : h("p", { class: "differs" }, h("mark", null, l)))));
  return h("div", { class: "both" }, side(his, there, "mine_was", "his"), side(there, his, "stands_there", "there"));
}
/** How full a text is, counted as the block says: in bytes as the store does, or in width as the LMS does. */
export const roomOf = (text: string, limit: number, counts?: "width"): { n: number; of: number } => ({ n: counts === "width" ? textWidth(text) : bytesIn(text), of: limit });

/** A line of a list as he reads it. A decision comes as two keys; one without a word says so, and is never dropped. */
export function lineText(desk: Desk, x: { text: string; kind?: string | undefined; choice?: string | undefined }): string {
  const w = (code: string): string => desk.word(knows(code) ? code : "not_known");
  return x.kind === undefined ? x.text : `${w(x.kind)}: ${w(x.choice ?? "")}`;
}
function block(job: OpenJob, b: ViewBlock, n: number): Node0 {
  const { desk } = job, w = (code: string): string => (knows(code) ? desk.word(code) : code), lines = (l: readonly { text: string; kind?: string | undefined; choice?: string | undefined; mark?: string | undefined }[]): Node0 => h("ul", null, l.map((x) => h("li", { class: x.mark ?? "" }, lineText(desk, x))));
  const inside = (): Child => {
    if (b.is === "text") return h("p", null, b.text || "\u2013");
    if (b.is === "list") return b.lines.length ? lines(b.lines) : h("p", null, "\u2013");
    if (b.is === "compare") return [compared({ word: b.word, his: b.his, there: b.there }, desk), b.lines && b.lines.length > 0 && lines(b.lines)];
    if (b.is === "meter") return h("p", { class: "meter" }, bar(b.n, b.of), `${b.n} / ${b.of}`);
    const text = job.textOf(b), room = b.limit === undefined ? null : roomOf(text, b.limit, b.counts);
    return [h("textarea", { rows: Math.max(2, text.split("\n").length + 1), "data-field": b.field, "aria-label": w(b.word), spellcheck: "false", value: text, input: (v) => job.set({ [b.field]: v }, true) }),
      room && h("p", { class: room.n > room.of ? "room over" : "room" }, bar(room.n, room.of), `${desk.word("room_left")} ${room.n} / ${room.of}`, room.n > room.of && h("b", null, desk.word("text_too_long")))];
  };
  return h("section", { key: `b${n}`, class: `block b-${b.is}`, "data-n": n }, h("h3", null, w(b.word)), inside());
}
/** All pages of the view, one below the other, as sheets of one roll: they are reached by scrolling, never by a press (contract R49). */
export function sheets(job: OpenJob): Child {
  const v = job.shown?.view;
  // Nothing to read yet: the paper is seen to come.
  if (!v?.pages.some((p) => p.blocks.length)) return job.reading ? h("article", { key: "feed", class: "sheet feed", "aria-hidden": "true" }, [1, 2, 3, 4, 5, 6].map(() => h("i", null))) : null;
  let n = 0;
  return v.pages.map((page, i) => h("article", { key: `page${i}`, class: "sheet" }, v.pages.length > 1 && h("p", { class: "folio" }, job.desk.word("page_of", { n: i + 1, of: v.pages.length })), page.blocks.map((b) => block(job, b, n++))));
}

/** The strip above the sheets: always there and always as high, so that nothing below jumps when a reading comes in (R1 of jobs.md). */
function strip(job: OpenJob): Node0 {
  const { desk } = job, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), x = job.answer?.bytes, /* The bounds are those of an approval; a tool that sends nothing meets none. */ full = x && (job.face.effects?.length ?? 0) > 0 ? Math.max(x.content / BOUNDS.content, (x.week ?? 0) / BOUNDS.week, x.request / BOUNDS.request) : 0;
  const far = going(job, `${job.face.kind}:${job.subject}`) || going(job, job.face.kind), held = job.heldWord();
  return h("p", { key: "strip", class: "strip", role: "status" }, job.shown?.example ? w("example") : held ? w(held) : job.stopped === "nothing_changed_back" || job.stopped === "put_aside_why" || job.stopped === "not_kept_no_reason" || job.stopped === "reason_open_first" || job.stopped === "nothing_to_take_back" ? w(job.stopped) : job.why ? [h("b", null, w("not_read")), ` ${w(job.why)}`] : job.reading ? [h("i", { class: "reads", "aria-hidden": "true" }), w("reading_lms"), far] : full > 0.6 ? [bar(full, 1), w(full > 1 ? "content_too_long" : "full_of_n", { n: Math.round(full * 100) })] : h("span", { class: "calm" }, job.answer && !job.answer.code ? w("read_whole") : ""));
}
/** Whoever sits beside him reads no other name while the names are hidden: the class of a line that names a pupil. */
export const aboutOf = (desk: Desk, pupil: string): string => (desk.hidden && (desk.settings.hide === "all" || !pupil || desk.present !== pupil) ? "about hides" : "about");
/** What a restore lost stands above every tool that sends (contract R53). */
export function lostList(desk: Desk): Child {
  return desk.restores.map((r) => h("section", { key: r.key, class: "sheet lost" }, h("h3", null, desk.word("lost_presses")), h("p", null, r.lost > 0 ? desk.word("lost_n", { n: r.lost }) : desk.word("lost_none")),
    r.presses.length > 0 && h("ul", null, r.presses.map((p) => h("li", { class: aboutOf(desk, p.student) }, [desk.clockAt(p.at), desk.nameOf(p.student), knows(p.do) ? desk.word(p.do) : p.do].filter(Boolean).join(", ")))), r.lost > r.presses.length && r.presses.length > 0 && h("p", null, desk.word("lost_more", { n: r.lost - r.presses.length })), h("p", null, desk.word("not_pressed_again"))));
}
/** The inside of the drawer: strip, what comes before all else, the sheets. */
export function roll(job: OpenJob, s: Stand): Child {
  return [strip(job), (job.face.effects?.length ?? 0) > 0 && lostList(job.desk),
    s.both && s.both.length > 0 && h("article", { key: "both", class: "sheet question" }, s.both.map((b, i) => h("section", { key: `q${i}`, class: "block b-compare" }, b.word && h("h3", null, knows(b.word) ? job.desk.word(b.word) : b.word), compared(b, job.desk)))),
    job.face.draw && (job.shown || job.face.bare) ? job.face.draw(job) : sheets(job)];
}
