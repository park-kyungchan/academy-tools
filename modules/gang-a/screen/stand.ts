/**
 * How an open tool stands (R8 of jobs.md): one of these at any moment, said in words, and what he can press because of it. Pure, so that
 * each is tried without a page. It names no job; where two jobs differ, the face says so.
 */
import { canonical } from "../contract/canonical.ts";
import type { PressAnswer } from "../contract/messages/api.ts";
import type { Press } from "../contract/messages/press.ts";
import { OFFLINE, onlyOnPc, type PressName } from "../contract/messages/press.ts";
import { HELD_WORDS, type OpenJob } from "./job.ts";
import { knows } from "./words.ts";

export const STANDS = [
  "idle", "reading", "making", "off", "no_line", "store_restored", "restore_unseen", "stray_unseen", "locked", "first", "first_done", "pc",
  "pressed", "kept_here", "asking_store", "changed", "slot_taken", "refused", "first_waits", "kept", "stopped",
  "queued", "counting", "still_yes", "row", "sending", "confirmed", "drift", "restored", "uncertain", "happened", "stop_printer", "sheets",
] as const;
export type StandName = (typeof STANDS)[number];
/** Where the ball lies: not pressed, pressed, kept, its turn, on its way, read back. */
export type Station = 0 | 1 | 2 | 3 | 4 | 5;
export interface StandKey { id: string; /** The word as it is shown. */ text: string; go: () => void; /** Why it is off, as a code. */ off?: string; plain?: boolean }
export interface Both { word: string; his: string; there: string }
export interface Stand {
  is: StandName; at: Station;
  /** rolls: by itself; asks: he must say something; fell: it did not happen; gap: nothing goes over; done: the latch is closed. */
  ball: "rests" | "rolls" | "asks" | "fell" | "gap" | "done";
  /** The state in one line, and what belongs to it. */
  says: string; also: string[];
  /** The code of a refusal, behind "Details". */
  code?: string;
  keys: StandKey[];
  /** Two texts for the same place: they lie on the sheet itself, his on the left. */
  both?: Both[];
  /** The number that stands on the other side is typed here. */
  number?: "needed" | "or_none";
}

/** The fields of a text of ours, or the text itself: the content of an effect comes as JSON, what stands there as it was read. */
export function fieldsOf(text: string): [word: string, text: string][] {
  try {
    const o: unknown = JSON.parse(text);
    if (typeof o === "object" && o !== null && !Array.isArray(o)) {
      const changes = (o as Record<string, unknown>)["changes"];
      if (Array.isArray(changes) && changes.length > 0 && changes.every((c) => typeof c === "object" && c !== null && typeof (c as { field?: unknown }).field === "string" && typeof (c as { after?: unknown }).after === "string")) {
        return changes.map((c) => [(c as { field: string }).field, (c as { after: string }).after]);
      }
      return Object.entries(o).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]);
    }
  } catch { /* a text */ }
  return [["", text]];
}
/** Refusals that say the thing is there already: the day goes on from it as after a success (R48). */
const THERE_ALREADY: ReadonlySet<string> = new Set(["study_report_already_created"]);
/** Why nothing came of a press that asks nothing more of him. */
const SMALL_WORDS: ReadonlySet<string> = new Set(["nothing_changed_back", "put_aside_why", "not_kept_no_reason", "reason_open_first", "nothing_to_take_back"]);
const pairs = (his: readonly [string, string][], there: readonly [string, string][]): Both[] => {
  const t = new Map(there), h = new Map(his);
  return [...new Set([...h.keys(), ...t.keys()])].map((word) => ({ word, his: h.get(word) ?? "", there: t.get(word) ?? "" })).filter((b) => b.his !== b.there);
};
/** His press beside what stands there, field by field; a field that he did not write is not in question. */
/** Each pair of a field and its value through the face that knows them. */
const asRead = (job: OpenJob, both: readonly Both[]): Both[] => (job.face.field ? both.map((b) => { const [word, his] = job.face.field!(b.word, b.his, job.desk), [, there] = job.face.field!(b.word, b.there, job.desk); return { word, his, there }; }) : [...both]);
function bothOf(job: OpenJob, p: Press, a: Extract<PressAnswer, { is: "question" }>): Both[] {
  const his = p as unknown as Record<string, unknown>, own = ([his["text"], his["content"]].find((x) => typeof x === "object" && x !== null) ?? his) as Record<string, unknown>, show = (v: unknown): string => (typeof v === "string" ? v : v === undefined || v === null ? "" : JSON.stringify(v));
  const content = (job.answer?.content ?? {}) as Record<string, unknown>;
  const seen = (k: string): string => {
    if (own[k] !== undefined) return show(own[k]);
    const mapped = job.face.field ? job.face.field(k, "", job.desk)[0] : k;
    return show(content[k] ?? content[mapped]);
  };
  return a.now.flatMap((n) => Object.entries(n.fields ?? {}).map(([word, v]) => ({ word, his: seen(word), there: show(v) }))).filter((b) => b.his !== b.there);
}

export function standOf(job: OpenJob): Stand {
  const d = job.desk, w = (code: string, fill?: Readonly<Record<string, string | number>>): string => d.word(code, fill), sends = (job.face.effects?.length ?? 0) > 0;
  const s = job.said, l = job.keptSays ? undefined : job.line, a = s?.answer, not = w(job.face.saves ? "not_saved" : sends ? "not_sent" : "not_saved");
  const key = (id: string, go: () => void, more: Partial<StandKey> = {}): StandKey => ({ id, text: w(id), go, ...more }), stand = (is: StandName, at: Station, ball: Stand["ball"], says: string, more: Partial<Stand> = {}): Stand => ({ is, at, ball, says, also: [], keys: [], ...more });
  const sheetsText = (n: number): string => (n === 1 ? w("sheet_1") : w("sheets_n", { n }));
  const onward = (codes: readonly (string | undefined)[]): StandKey[] => { const n = codes.some((c) => THERE_ALREADY.has(c ?? "")) ? job.face.next?.(job) : null; return n ? [{ id: "next", text: w("go_on", { what: w(n.word, n.fill) }), go: n.go }] : []; };
  const further = (): StandKey[] => { const n = job.face.next?.(job); return n ? [{ id: "next", text: w("go_on", { what: w(n.word, n.fill) }), go: n.go }] : []; }, along = job.face.meanwhile ? further() : [];
  const read = key("close", () => job.read(), { plain: true }), online = d.outbox.line && d.device.online(), offLine = online ? {} : { off: "line_away" };
  const onIt = (id: string, p: Record<string, unknown>, more: Partial<StandKey> = {}): StandKey => key(id, () => job.onEffect(p), { ...offLine, ...more });

  // A restore comes before everything: nothing goes out until he has looked, whatever else this tool wants to say.
  const restored = d.restores[0];
  if (restored && sends) return stand("restore_unseen", 0, "gap", w("restore_unseen"), { code: "restore_unseen", keys: [key("see_restore", () => d.seeRestore(restored), offLine)] });

  // After any other change of his the question is asked anew. The two have their own names, so a double tap is one press.
  const now = job.face.leaveAsks ? canonical(job.edits) : "", sure = !job.face.leaveAsks || job.typed.get("leave_asks") === now;
  const leaveKey = (x: NonNullable<OpenJob["leave"]>): StandKey => sure
    ? { ...key(job.face.leaveAsks ? "leave_sure" : "leave_out", () => { d.leave(x.what, x.object, job.pupil, true); d.show(null); }, { plain: true }), text: w(job.face.leaveAsks ?? job.face.leaveWord ?? "leave_out") }
    : { ...key("leave_out", () => { job.typed.set("leave_asks", now); d.touch(); }, { plain: true }), text: w(job.face.leaveWord ?? "leave_out") };
  // Left out where he pressed it: nothing is to be sent, and the way on lies here.
  const own = job.face.leaveHere ? job.face.leave?.(job.input) : null, gone = own ? d.isLeft(own.what, own.object) : false, aside = stand("idle", 0, "rests", w("left_out"), { keys: gone ? [...further(), read] : [] });
  const leave = own === null ? job.leave : null, idle = [...onward([job.answer?.code, ...(job.shown?.view.presses.map((p) => p.off) ?? [])]), ...(leave ? [leaveKey(leave)] : [])];

  // His "Save" ended before the text went out. It comes before what became of an earlier one, which would say "Done" of a text that he has changed since.
  // An earlier one that has not ended is told with it, and what waits can still be taken back here: "not saved" alone would say that nothing is on its way.
  const cut = job.face.keeps && !job.keptSays && (!l || l.ask === "nothing") ? job.cut : "";
  if (cut) {
    const p = job.shown?.view.presses[0], off = p ? job.off(p) : "", again = w("again_key", { what: p ? w(p.word, p.fill) : "" }), mustRead = online && off !== "" && (off === job.why || off === job.answer?.code);
    const before = l && ["queued", "waiting", "sending", "uncertain"].includes(l.state) ? l : undefined, left = before ? d.cancelLeft(before) : 0;
    return stand("stopped", job.typing === "store" ? 2 : 1, "fell", not, {
      also: [w(cut === "line_broke" && !online ? "line_away" : cut), w(job.typing === "store" ? "text_in_store" : job.typing === "device" ? "text_on_device" : "only_while_open"),
        ...(before ? [w("earlier_save", { state: w(before.state) }), ...(before.state === "uncertain" ? [before.code ? w(before.code) : "", w("looks_on")].filter(Boolean) : [])] : []),
        w(!online ? "press_again_line" : before && off === before.state ? "press_again_after" : mustRead ? "press_again_read" : cut === "not_as_seen" ? "press_again_seen" : "press_again", { key: again, first: w("read_again") })],
      keys: [...(mustRead ? [key("read_again", () => void job.ask())] : []),
        ...(before && (before.state === "queued" || before.state === "waiting") ? [onIt("cancel", { do: "cancel", effect: before.effect }, { plain: true, ...(left > 0 ? { text: w("taken_back_n", { n: left }) } : {}) })] : [])],
    });
  }

  if (l) {
    const e = { effect: l.effect }, back = onIt("cancel", { do: "cancel", ...e }, { plain: true }), left = d.cancelLeft(l);
    // He took it back before it went: nothing waits, and nothing will come.
    if (l.state === "cancelled") return gone ? aside : stand("idle", 0, "rests", w("stopped_nothing_sent"), { keys: idle });
    // Only what is proven not to have gone out offers a new press.
    if (l.state === "refused" && /restored|checked_absent/.test(l.code)) return stand("restored", 0, "fell", w("restored_press_again"), { code: l.code });
    if (l.ask === "still_yes") return stand("still_yes", 3, "asks", w("older_than_ten"), { also: l.day ? [w("since_day", { day: l.day })] : [], keys: [onIt("still_yes", { do: "still_yes", ...e }), back] });
    if (l.ask === "sheets") {
      const stopped = job.typed.get("printer_stopped") === l.effect, count = (n: number): StandKey => ({ ...onIt(`sheets:${n}`, { do: "count_sheets", ...e, sheets: n, printer_stopped: stopped }), text: n === 0 ? w("none_came_out") : sheetsText(n) });
      if (l.stop_printer_first && !stopped) return stand("stop_printer", 4, "asks", w("stop_printer"), { also: l.printer ? [`${w("printer")}: ${l.printer}`] : [], code: l.code, keys: [key("i_did_that", () => { job.typed.set("printer_stopped", l.effect); d.touch(); })] });
      return stand("sheets", 4, "asks", w("how_many_sheets"), { also: l.printer ? [`${w("printer")}: ${l.printer}`] : [], code: l.code, keys: Array.from({ length: l.sheets_total + 1 }, (_, n) => count(n)) });
    }
    if (l.ask === "happened") {
      const forEffect = job.typed.get("number_for"), sameEffect = !forEffect || forEffect === l.effect;
      const n = sameEffect ? (job.typed.get("number") ?? "").trim() : "", none = sameEffect && job.typed.get("no_number") === "yes", wants = job.face.number, off = wants && !(wants === "or_none" && none) && !/^[0-9]{1,32}$/.test(n) ? { off: "number_missing" } : {};
      return stand("happened", 4, "asks", w("did_it_happen"), { also: l.code ? [w(l.code)] : [], ...(l.code ? { code: l.code } : {}), ...(wants ? { number: wants } : {}), keys: [onIt("yes", { do: "his_word", ...e, happened: true, ...(wants && n && !none ? { number: n } : {}), ...(none ? { no_number: true } : {}) }, off), onIt("no", { do: "his_word", ...e, happened: false }, { plain: true })] });
    }
    const moved = job.face.moved?.(job) ?? "", also = moved ? [w(moved)] : [];
    if (l.state === "queued") return left > 0 ? stand("counting", 4, "rolls", w("sending"), { also, keys: [{ ...back, text: w("taken_back_n", { n: left }) }, ...along] }) : stand("queued", 3, "rolls", w("queued"), { also: [...(l.ahead > 0 ? [w("ahead_n", { n: l.ahead })] : []), ...also], keys: [back, ...along] });
    if (l.state === "waiting") return stand("row", 3, "rolls", w("waiting"), { also: [...(l.day ? [w("since_day", { day: l.day })] : []), ...also], keys: [back] });
    if (l.state === "sending") return stand("sending", 4, "rolls", w("sending"), { also, keys: along });
    if (l.state === "uncertain") return stand("uncertain", 4, "asks", w("uncertain"), { also: [l.code ? w(l.code) : "", w("looks_on")].filter(Boolean), ...(l.code ? { code: l.code } : {}), keys: along });
    if (l.state === "refused" && l.code === "input_invalid" && l.there) {
      return stand("refused", 0, "fell", not, { also: [w("input_invalid"), l.there], code: l.code, keys: [...onward([l.code]), read] });
    }
    if (l.state === "refused" && l.there !== undefined) {
      const at = job.face.there?.(job), base = job.answer?.base ?? "";
      return stand("drift", 0, "fell", not, { also: [w(l.code || "plan_differs")], code: l.code, both: asRead(job, pairs(fieldsOf(l.his ?? ""), fieldsOf(l.there))), keys: [
        key("take_mine", () => { d.readLine(l.effect); job.tap = ""; void job.ask(); }, offLine),
        ...(at ? [key("keep_there", () => { d.readLine(l.effect); job.give({ do: "keep_there", ...at, digest: base }); }, !online ? { off: "line_away" } : /^[0-9a-f]{64}$/.test(base) && job.ready ? {} : { off: "being_made_ready" })] : []),
      ] });
    }
    if (l.state === "refused" && l.code === "sheets_missing") {
      const short = l.sheets_out === undefined || l.sheets_out < l.sheets_total;
      const missing = l.sheets_out !== undefined && l.sheets_out < l.sheets_total ? l.sheets_total - l.sheets_out : undefined;
      const rest = short ? job.face.rest?.(job) : null;
      return stand("refused", 0, "fell", not, {
        also: [w("sheets_missing"), ...(missing !== undefined ? [missing === 1 ? w("sheets_missing_1") : w("sheets_missing_n", { n: missing })] : [])],
        code: l.code,
        keys: [...(rest ? [{ id: "rest", text: w(rest.word), go: rest.go }] : []), ...onward([l.code]), read],
      });
    }
    if (l.state === "refused" && l.code === "print_earlier_unclear" && l.earlier?.length) {
      const counted = Array.isArray(job.edits?.["came_out"])
        ? (job.edits["came_out"] as readonly unknown[]).filter((x): x is { print: string; sheets: number } => {
          if (typeof x !== "object" || x === null) return false;
          const { print: id, sheets } = x as { print?: unknown; sheets?: unknown };
          return typeof id === "string" && typeof sheets === "number";
        })
        : [];
      const seen = new Set(counted.map((x) => x.print));
      const uncounted = l.earlier.find((ep) => !seen.has(ep.print));
      if (uncounted) {
        // Only what is told of the earlier print itself: the paper, day and printer of the new one would be a wrong answer here.
        const { what, when, printer } = uncounted;
        const also = [what ?? "", /T.*Z$/.test(when ?? "") ? `${new Date(when!).toLocaleDateString("sv-SE")} ${d.clockAt(when!)}` : when ?? "", printer ? `${w("printer")}: ${printer}` : ""].filter(Boolean);
        const counts = Array.from({ length: uncounted.sheets + 1 }, (_, n): StandKey => ({
          ...key(`earlier:${uncounted.print}:${n}`, () => job.set({ came_out: [...counted, { print: uncounted.print, sheets: n }] })),
          text: n === 0 ? w("none_came_out") : sheetsText(n),
        }));
        return stand("sheets", 4, "asks", w("print_earlier_unclear"), { also, code: l.code, keys: counts });
      }
    }
    if (l.state === "refused" && l.code === "alimtalk_already_sent") return stand("confirmed", 5, "done", w("sent_already"), { code: l.code, keys: [...onward([l.code]), read] });
    if (l.state === "refused") return stand("refused", 0, "fell", not, { also: [w(l.code || "any_other")], ...(l.code ? { code: l.code } : {}), keys: [...onward([l.code]), read] });
    // What was read back is no longer what stands here: nothing of the new text is on its way, and "Done" would say it is.
    if (l.state === "confirmed" && moved) return stand("idle", 0, "rests", w(moved), { keys: idle });
    if (l.state === "confirmed") {
      const g = d.gateOf(l.kind), time = d.toldAt(l.effect);
      return stand("confirmed", 5, "done", w("confirmed"), { also: time ? [time] : [], keys: job.face.comes?.(job) ? [] : [
        ...(g.state === "first" ? [key("open_kind", () => d.say({ do: "open_kind", kind: l.kind }), offLine)] : []),
        ...further(), read] });
    }
  }

  if (s && s.how === "asking") return stand("asking_store", 1, "rolls", w("asking_store"));
  if (d.why?.required && job.ownsTap(d.why.tap)) return stand("pressed", 1, "asks", w("say_why_first"), job.stopped === "reason_open_first" ? { also: [w("reason_open_first")] } : {});
  if (s && s.how === "waiting") {
    if (!d.outbox.line && OFFLINE.has(s.press.do)) return stand("kept_here", 1, "gap", w(d.outbox.holds(s.press.tap) ? "not_sent_yet" : "not_kept_yet"), { also: [d.outbox.holds(s.press.tap) ? w("kept_here_n", { n: d.outbox.held }) : w("only_while_open")] });
    if (d.outbox.inMoment(s.press.tap)) return stand("pressed", 1, "rolls", w("marked_moment"));
    return stand("pressed", 1, "rolls", w("pressed_now"));
  }
  if (s && a?.is === "question") {
    const go = (c: "keep_theirs" | "take_mine" | "look"): StandKey => key(c, () => job.settle(c), c === "take_mine" ? offLine : { plain: true, ...(c === "keep_theirs" ? offLine : {}) });
    return stand(a.code === "slot_taken" ? "slot_taken" : "changed", 1, "asks", w(a.code), { code: a.code, both: asRead(job, bothOf(job, s.press, a)), keys: a.choices.map(go) });
  }
  if (s && a?.is === "refused") {
    if (a.first) {
      const f = a.first, state = f.state ? w(f.state) : "", fill = { pupil: d.nameOf(f.subject) || f.subject, day: f.day, state };
      return stand("first_waits", 0, "fell", not, { also: [w(f.state === "confirmed" ? "first_done" : "first_waits", fill)], code: a.code, keys: [...(f.state === "confirmed" ? [key("open_kind", () => { d.say({ do: "open_kind", kind: job.kind }); job.read(); }, offLine)] : []), read] });
    }
    // Already sent: calm and done, not a fault.
    if (a.code === "alimtalk_already_sent") return stand("confirmed", 5, "done", w("sent_already"), { code: a.code, keys: [...onward([a.code]), read] });
    // The line broke before the answer: nobody knows, so "Not sent" would be a guess. The send key stays shut until the board says how it ended.
    if (a.code === "answer_lost") return stand("refused", 1, "asks", w(a.code), { code: a.code, keys: [key("read_again", () => { void d.reload(); void job.ask(); }, offLine)] });
    const field = a.field && job.face.field ? job.face.field(a.field.split(".").at(-1)!, "", d)[0] : a.field;
    return stand("refused", 0, "fell", not, { also: [w(a.code) + (field ? ` (${knows(field) ? w(field) : field})` : "")], code: a.code, keys: [...onward([a.code]), read] });
  }
  if (job.heldWord?.() === "not_read_again_yet") return stand("off", 2, "asks", w("not_read_again_yet"), { keys: [key("read_again", () => void job.ask())] });
  // Taken back it is no longer kept to go out: the drawer is as before his press.
  if (s && s.how === "kept" && l?.state !== "cancelled") {
    if (sends && ["approve_text", "request_effect"].includes(s.press.do)) return stand("queued", 3, "rolls", w("queued"));
    if (job.stopped) return stand("stopped", 2, "asks", w(job.stopped), { code: job.stopped });
    if (!job.chained) return stand("kept", 2, "done", w("kept"), { also: s.answer?.is === "kept" && s.answer.note ? [w(s.answer.note)] : [], keys: further() });
  }

  // His "Save" ended without a press of its own: it is said why. What only waits says so on its key; a small word is said below, where nothing is pressed.
  if (job.stopped && !s && !SMALL_WORDS.has(job.stopped) && !HELD_WORDS.has(job.stopped)) return stand("stopped", 2, "asks", w(job.stopped), { code: job.stopped });

  // His one press is read anew, kept and then approved: until the last of the three has gone out it is under way, whatever the draft says meanwhile.
  if (job.chained) return stand("pressed", 1, "rolls", w("pressed_now"));

  // ---- Nothing is pressed yet: why the button is off, if it is ----
  if (gone) return aside;
  const main = job.answer?.press as unknown as Press | undefined;
  const send = main && (main.do === "approve_text" || main.do === "request_effect") && !job.face.out?.(job);
  if (send && !job.shown?.example) {
    const g = d.gateOf(job.kind), who = d.nameOf(job.about) || job.about;
    if (d.strays.some((x) => x.kind === job.kind)) return stand("stray_unseen", 0, "gap", w("stray_unseen"), { code: "stray_unseen", keys: [key("look", () => d.show({ is: "aside" })), ...idle] });
    if (g.state === "locked") return stand("locked", 0, "gap", w("kind_locked"), { code: "kind_locked", keys: [{ ...key("name_first", () => d.say({ do: "name_first", kind: job.kind, subject: job.about }), offLine), text: w("gate.first", { pupil: who }), plain: true }, ...idle] });
    if (d.kind === "phone" && onlyOnPc(main)) return stand("pc", 0, "rests", w("ready_for_pc"), { keys: idle });
    if (g.state === "first" && g.confirmed > 0) return stand("first_done", 0, "rests", w("first_done", { pupil: d.nameOf(g.subject) || g.subject }), { keys: [key("open_kind", () => d.say({ do: "open_kind", kind: job.kind }), offLine), ...idle] });
    if (g.state === "first") return stand("first", 0, "rests", w("gate.first", { pupil: d.nameOf(g.subject) || g.subject }), { keys: idle });
  }
  const waits = main && OFFLINE.has(main.do as PressName);
  if (d.board?.store === "restored") return stand("store_restored", 0, "gap", d.away(), { code: "store_restored", keys: idle });
  if (!online && !waits) return stand("no_line", 0, "gap", w("line_away"), { keys: idle });
  if (job.reading) return stand("reading", 0, "rests", w("reading_lms"), { keys: idle });
  // Found on opening it is a stop of the draft, not a code of the answer.
  if ([job.answer?.code, ...(job.shown?.view.presses ?? []).map((p) => p.off)].includes("alimtalk_already_sent")) return stand("confirmed", 5, "done", w("sent_already"), { code: "alimtalk_already_sent", keys: idle });
  if (job.answer?.code) return stand("off", 0, "gap", w(job.answer.code), { code: job.answer.code, keys: idle });
  if (!job.ready) return stand("making", 0, "rests", w("being_made_ready"), { keys: idle });
  if (send && !job.shown?.example && main.do === "approve_text" && job.confirmedSame) return stand("confirmed", 5, "done", w("confirmed"), { keys: idle });
  if (SMALL_WORDS.has(job.stopped)) return stand("idle", 0, "rests", w(job.stopped), { keys: idle });
  return stand("idle", 0, "rests", w("nothing_pressed"), { keys: idle });
}
