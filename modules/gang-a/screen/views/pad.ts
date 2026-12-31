/**
 * One pad of numbers for every paper (R35, R85, R90 of jobs.md). The paper lies on a table that is lit from below: a wrong number is a hole
 * punched through it, a blank one a slit. Papers of one sheet are one run of numbers; a DailyTest begins at 1 and lies apart from it.
 * He taps the number itself, or types it; a long press or `B` makes it blank. The pad keeps nothing: whose marks these are says the caller.
 */
import type { Desk } from "../desk.ts";
import { h, type Child, type Node0 } from "../dom.ts";

export interface PaperOnDesk { key: string; title: string; /** A DailyTest is numbered on the LMS and is never part of a sheet. */ daily: boolean; /** Its first number on the sheet, once it was printed. */ first?: number | undefined; /** 0: nobody has read its items. */ count: number; /** The print it came out with; "" for one that lies alone. */ sheet: string; days?: number }
export interface Part { key: string; title: string; first: number; count: number }
/** What he marks in one go: one sheet, or one DailyTest. */
export interface Run { id: string; daily: boolean; parts: readonly Part[]; days: number }
export type Marks = ReadonlyMap<number, "wrong" | "blank">;

/** The oldest first. Papers of one print run on; without a first number they run on from 1, as the service would split them. */
export function runsOf(papers: readonly PaperOnDesk[]): Run[] {
  const runs = new Map<string, PaperOnDesk[]>();
  for (const p of papers) { const id = p.daily || p.count === 0 || p.sheet === "" ? p.key : `sheet:${p.sheet}`; runs.set(id, [...(runs.get(id) ?? []), p]); }
  return [...runs].map(([id, l]): Run => {
    const parts: Part[] = [];
    for (const p of [...l].sort((a, b) => (a.first ?? 0) - (b.first ?? 0))) { const was = parts.at(-1); parts.push({ key: p.key, title: p.title, count: p.count, first: p.daily ? 1 : p.first ?? (was ? was.first + was.count : 1) }); }
    return { id, daily: l[0]!.daily, parts, days: Math.max(0, ...l.map((p) => p.days ?? 0)) };
  }).sort((a, b) => b.days - a.days);
}
/** With the number of items he counted himself, where nobody has read them. */
export const counted = (r: Run, n: number): Run => ({ ...r, parts: r.parts.map((p) => (p.count ? p : { ...p, count: n })) });
export const numbersOf = (r: Run): number[] => r.parts.flatMap((p) => Array.from({ length: p.count }, (_, i) => p.first + i));
/** The press for one run: always the whole list, over the whole sheet (contract R60). The service splits it between the papers. */
export function markedAs(r: Run, marks: Marks, on: string, itemOf?: (n: number) => string | undefined): Record<string, unknown> {
  const wrong = numbersOf(r).flatMap((number) => { const m = marks.get(number), item = itemOf?.(number); return m ? [{ number, blank: m === "blank", ...(item ? { item } : {}) }] : []; });
  return { do: "mark_paper", papers: r.parts.map((p) => p.key), on, items_total: r.parts.reduce((n, p) => n + p.count, 0), wrong };
}

export interface PadOf {
  runs: readonly Run[]; marks: (r: Run) => Marks;
  mark: (r: Run, n: number, m: "wrong" | "blank" | null) => void;
  keep: (r: Run) => void;
  /** Why it cannot be kept, as a word; "" when it can. */
  off?: (r: Run) => string;
  /** The answers shine through from below while this is given; one that is missing is said. They are nowhere else. */
  answers?: ((r: Run) => ReadonlyMap<number, string>) | undefined;
}
/** A second figure within this time belongs to the same number. */
export const ONE_NUMBER_MS = 900;
const TIMERS = new WeakMap<Map<string, string>, ReturnType<typeof setTimeout>>();

/** What stands typed, and what may be meant by it. A drawing of its own (`jobs/marks.ts`) types by the same rules as the pad below. */
export interface Typing { all: readonly number[]; has: (n: number) => boolean; turn: (n: number) => void; empty: (n: number) => void; clear: (n: number) => void; touch: () => void }
export function typing(typed: Map<string, string>, o: Typing | null): { digits: string; stop: () => void; meant: () => boolean; keys: (key: string, focused: string, at?: Typing | null) => boolean } {
  const stop = (): void => { clearTimeout(TIMERS.get(typed)); typed.delete("pad.digits"); }, stands = (): string => typed.get("pad.digits") ?? "";
  /** The number that stands typed is meant: by the space bar, by Enter, and by every press that keeps or goes on. It never gets lost: false, and nothing is kept, where there is no such number. */
  const meant = (): boolean => { const d = stands(); if (!o || !d) return true; stop(); if (o.all.includes(Number(d))) { o.turn(Number(d)); return true; } typed.set("pad.says", d); o.touch(); return false; };
  const keys = (key: string, focused: string, at: Typing | null = o): boolean => {
    if (!o) return false;
    const digits = stands(), n0 = Number(focused.slice(focused.lastIndexOf("|") + 1));
    if (/^[0-9]$/.test(key)) {
      const next = `${digits}${key}`.replace(/^0+/, ""), n = Number(next);
      clearTimeout(TIMERS.get(typed)); typed.set("pad.typing", "yes");
      if (!next) return true;
      // 1 may still become 14: it waits a moment, or for the space bar. A number that can grow no more is meant at once.
      const may = o.all.some((x) => x !== n && String(x).startsWith(next));
      if (!o.all.includes(n) && !may) { stop(); typed.set("pad.says", next); o.touch(); return true; }
      typed.set("pad.digits", next); typed.delete("pad.says");
      if (may) { TIMERS.set(typed, setTimeout(() => { if (o.all.includes(n)) { stop(); o.turn(n); } else { stop(); o.touch(); } }, ONE_NUMBER_MS)); o.touch(); } else { stop(); o.turn(n); }
      return true;
    }
    // Whoever types parts his numbers by a space or Enter: that is never a press on what happens to have the keyboard. Tab leads back to that.
    if (key === " " || key === "Enter") { if (digits) { meant(); return true; } return typed.get("pad.typing") === "yes"; }
    if (key === "Tab") { typed.delete("pad.typing"); return false; }
    const last = Number(typed.get("pad.last"));
    if (key === "B") { if (digits) { stop(); if (o.all.includes(Number(digits))) o.empty(Number(digits)); else o.touch(); } else if (focused && at && typed.get("pad.typing") !== "yes") at.empty(n0); else if (o.has(last)) o.empty(last); return true; }
    if (key === "Backspace") { if (digits) { stop(); o.touch(); } else if (o.has(last)) o.clear(last); return true; }
    return false;
  };
  return { digits: stands(), stop, meant, keys };
}

/** `typed`: where the tool keeps what he has begun (`OpenJob.typed`), so that it outlives the drawing. */
export function pad(desk: Desk, typed: Map<string, string>, p: PadOf): Node0 {
  const w = (x: string, fill?: Record<string, string | number>): string => desk.word(x, fill), runs = p.runs.map((r) => counted(r, Number(typed.get(`pad.count:${r.id}`) ?? 0)));
  const here = runs.find((r) => r.id === typed.get("pad.run")) ?? runs[0], digits = typed.get("pad.digits") ?? "";
  const put = (r: Run, n: number, m: "wrong" | "blank" | null): void => { hand.stop(); typed.set("pad.run", r.id); typed.set("pad.last", String(n)); typed.delete("pad.says"); p.mark(r, n, m); desk.touch(); };
  const turn = (r: Run, n: number): void => put(r, n, p.marks(r).has(n) ? null : "wrong"), empty = (r: Run, n: number): void => put(r, n, p.marks(r).get(n) === "blank" ? "wrong" : "blank");
  const of = (r: Run | undefined): Typing | null => (r ? { all: numbersOf(r), has: (n) => p.marks(r).has(n), turn: (n) => turn(r, n), empty: (n) => empty(r, n), clear: (n) => put(r, n, null), touch: () => desk.touch() } : null);
  const hand = typing(typed, of(here)), keys = (key: string, focused: string): boolean => hand.keys(key, focused, of(runs.find((r) => r.id === focused.slice(0, focused.lastIndexOf("|")))));
  return h("div", { key: "pad", class: "light-table", keys, "data-keys": "pad" }, runs.map((r) => {
    const marks = p.marks(r), all = numbersOf(r), wrong = all.filter((n) => marks.get(n) === "wrong").length, blank = all.filter((n) => marks.get(n) === "blank").length, off = all.length ? p.off?.(r) ?? "" : "how_many_items", shine = p.answers?.(r), active = r === here && runs.length > 1;
    const cell = (n: number): Node0 => {
      const m = marks.get(n), a = shine ? shine.get(n) ?? "" : null, pending = r === here && digits !== "" && Number(digits) === n;
      return h("button", { key: String(n), type: "button", class: ["number", m, pending && "typed"].filter(Boolean).join(" "), "data-press": `n:${r.id}|${n}`, "data-number": `${r.id}|${n}`, "aria-pressed": String(m !== undefined),
        "aria-label": [w("item_n", { n }), m ? w(m) : "", a === "" ? w("no_answer_there") : a].filter(Boolean).join(", "), press: () => { typed.delete("pad.typing"); turn(r, n); }, hold: () => empty(r, n) }, h("b", null, n), a !== null && h("small", null, a || "\u2013"));
    };
    return h("section", { key: r.id, class: ["paper", r.daily && "daily", active && "here"].filter(Boolean).join(" "), "aria-label": r.parts.map((x) => x.title).join(", ") },
      r.days > 0 && h("p", { class: "age" }, `${w("to_be_marked")}, ${desk.age(r.days)}`),
      r.parts.map((x) => h("div", { key: x.key, class: "of-paper" }, h("h3", null, x.title, x.count > 0 && h("small", null, ` ${x.first}\u2013${x.first + x.count - 1}`)),
        x.count > 0 && h("div", { class: "numbers", role: "group", "aria-label": x.title }, Array.from({ length: x.count }, (_, i) => cell(x.first + i))))),
      p.runs.find((x) => x.id === r.id)!.parts.some((x) => x.count === 0) && h("label", { key: "count", class: "how-many" }, h("span", null, w("how_many_items")), h("input", { type: "text", inputmode: "numeric", maxlength: 3, "data-field": `count:${r.id}`, value: typed.get(`pad.count:${r.id}`) ?? "", input: (v) => { typed.set(`pad.count:${r.id}`, String(Math.min(200, Number(v.replace(/\D/g, ""))))); desk.touch(); } })),
      h("div", { key: "keep", class: "of-run" }, h("p", { role: "status" }, r === here && typed.has("pad.says") ? h("b", null, w("no_such_number", { n: typed.get("pad.says")! })) : wrong + blank === 0 ? w("none_wrong") : [h("b", null, `${w("wrong")} ${wrong}`), blank > 0 && h("b", null, `${w("blank")} ${blank}`), h("span", null, `/ ${all.length}`)]),
        h("button", { type: "button", class: "yellow key", "data-press": `keep:${r.id}`, "aria-disabled": off ? "true" : undefined, press: () => { if (off) return; if (hand.meant()) p.keep(r); } }, h("span", { class: "face" }, h("span", null, w(wrong + blank ? "keep" : "all_right")), off && h("small", null, w(off))))));
  }), runs.length > 0 && h("p", { key: "how", class: "how" }, w("pad_how")));
}
