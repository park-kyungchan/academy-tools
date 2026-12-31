/**
 * What stands on every board and is no row of it: each list as a function of the store gives it, read again when something of its kind was
 * written. Nothing here decides anything.
 */
import { canonical } from "../contract/canonical.ts";
import { storeRef } from "../contract/keys.ts";
import type { Board, Doubt } from "../contract/messages/api.ts";
import { addDays, doneMayBeWrong, RATE_DAYS } from "../contract/rules.ts";
import { WEEKDAYS } from "../contract/vocabulary.ts";
import type { Rules } from "./rules.ts";
import type { Store } from "./store.ts";

/** Which list a written object can change. */
const CHANGES: Readonly<Record<string, readonly List[]>> = {
  stray_effect: ["strays"], effect_gate: ["gates"], effect: ["gates", "unfinished"], store_restore: ["restores"], proposing_rule: ["rules"], calendar_day: ["days", "reasons", "unfinished"], left_out: ["left_out", "unfinished"],
  reminder: ["class_notices"],
  lesson_record: ["unfinished", "records_open"], student_book: ["unfinished"], book_report: ["unfinished"], cism_week: ["unfinished"], enrollment: ["unfinished", "left_out", "doubts"],
  sitting: ["doubts"], attempt_item: ["doubts"], section_state: ["doubts"],
  lesson_decision: ["due", "doubts"], outcome: ["due", "doubts"],
};
const FAST_LISTS = ["strays", "gates", "restores", "rules", "days", "reasons", "left_out", "class_notices", "records_open", "unfinished", "due"] as const;
const LISTS = [...FAST_LISTS, "doubts"] as const;
type FastList = (typeof FAST_LISTS)[number];
type List = (typeof LISTS)[number];
export type Wish = "all" | ReadonlySet<string>;
/** The calendar as far as the five weeks that the page shows of it, from the Monday of this week. */
const AHEAD = 35;
/** As far back as open weeks are looked for: two years. */
const WEEKS = 104;

/** The weeks from that of `since` to that of `today`, by their Monday, and the days of the present one. */
export function weeksSince(since: string, today: string): { weeks: { week: string; until_on: string }[]; this_week: string; today: string; days: { day: string; weekday: string }[] } {
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7, this_week = addDays(today, -weekday), weeks: { week: string; until_on: string }[] = [];
  for (let week = this_week; weeks.length < WEEKS && addDays(week, 6) >= since; week = addDays(week, -7)) weeks.unshift({ week, until_on: addDays(week, 6) });
  return { weeks, this_week, today, days: WEEKDAYS.map((w, i) => ({ day: addDays(this_week, i), weekday: w })) };
}

export class Beside {
  strays: Board["strays"] = []; gates: Board["gates"] = []; restores: Board["restores"] = []; days: Board["days"] = []; left_out: Board["left_out"] = []; class_notices: Board["class_notices"] = []; records_open: NonNullable<Board["records_open"]> = []; day_reasons: NonNullable<Board["day_reasons"]> = [];
  /** By teacher: each is told only his own. */
  readonly #unfinished = new Map<string, Board["unfinished"]>(); readonly #due = new Map<string, number>(); readonly #doubts = new Map<string, Doubt[]>();
  #told = "";
  /** Of whom and from which day on: whoever is on a board that is held. */
  constructor(private readonly o: { store: Store; rules: Rules; students: () => string[]; from: () => string; until: () => string; changed: () => void;
    today: () => string; /** The first day he works with the app; without it nothing older than today hangs out (R12). */ first_day: () => string | undefined; teachers: readonly string[] }) {}

  /** `types`: what was written, or all when somebody else wrote. */
  refresh(types: Wish): Promise<void> {
    const wanted = types === "all" ? LISTS : [...new Set([...types].flatMap((t) => CHANGES[t] ?? []))];
    const fast: FastList[] = [];
    for (const l of wanted) if (l !== "doubts") fast.push(l);
    if (wanted.includes("doubts")) {
      // Kept off the main chain so the board and the other lists never wait for it; serialized so an older read never replaces a newer one.
      const d = this.#lastDoubts.then(async () => { await this.#readDoubts(); this.tell(); });
      this.#lastDoubts = d.catch(() => {});
    }
    // One reading after the other, so that an older answer never takes the place of a newer one.
    const next = this.#last.then(async () => { await Promise.all(fast.map((l) => this.#read[l]())); this.tell(); });
    this.#last = next.catch(() => {});
    return next;
  }
  #last: Promise<void> = Promise.resolve();
  #lastDoubts: Promise<void> = Promise.resolve();
  of(teacher: string): Pick<Board, "unfinished" | "decisions_due" | "doubts"> { return { unfinished: this.#unfinished.get(teacher) ?? [], decisions_due: this.#due.get(teacher) ?? 0, doubts: this.#doubts.get(teacher) ?? [] }; }
  tell(): void {
    const now = canonical([this.strays, this.gates, this.restores, this.days, this.left_out, this.class_notices, this.records_open, this.day_reasons, this.o.teachers.map((t) => this.of(t)), this.o.rules.rows]);
    if (now === this.#told) return;
    this.#told = now;
    this.o.changed();
  }
  readonly #read: Readonly<Record<FastList, () => Promise<void>>> = {
    strays: async () => { this.strays = (await this.o.store.fn("sql_strays", {})) as Board["strays"]; },
    gates: async () => { this.gates = (await this.o.store.fn("sql_gates", {})) as Board["gates"]; },
    restores: async () => {
      const all = (await this.o.store.fn("sql_restores", {})) as (Omit<Board["restores"][number], "presses"> & { presses: string })[];
      this.restores = all.map((r) => ({ ...r, presses: JSON.parse(r.presses) as Board["restores"][number]["presses"] }));
    },
    rules: () => this.o.rules.read(),
    days: async () => { this.days = (await this.o.store.fn("sql_calendar_days", { students: this.o.students(), from_on: this.o.from(), until_on: addDays(this.o.until(), AHEAD) })) as Board["days"]; },
    reasons: async () => { const all = (await this.o.store.fn("sql_day_reasons", {})) as NonNullable<Board["day_reasons"]>; this.day_reasons = Array.isArray(all) ? all.map(({ kind, label }) => ({ kind, label })) : []; },
    // Not only of the pupils of the opened days: what was left out of a Monday pupil is taken back on a Tuesday too.
    left_out: async () => {
      const all = (await Promise.all(this.o.teachers.map((t) => this.#pupils(t)))).flat();
      this.left_out = (await this.o.store.fn("sql_left_out", { students: [...new Set([...this.o.students(), ...all])].sort() })) as Board["left_out"];
    },
    records_open: async () => { const today = this.o.today(); this.records_open = (await this.o.store.fn("sql_records_open", { since: this.o.first_day() ?? today, today })) as NonNullable<Board["records_open"]>; },
    class_notices: async () => { this.class_notices = (await this.o.store.fn("sql_class_reminders", {})) as Board["class_notices"]; },
    unfinished: async () => {
      const today = this.o.today(), since = this.o.first_day() ?? today, weeks = weeksSince(since, today);
      await Promise.all(this.o.teachers.map(async (teacher) => {
        const all = (await Promise.all([this.o.store.fn("sql_unfinished", { students: await this.#pupils(teacher), since }), this.o.store.fn("sql_weeks_open", { teacher, ...weeks })])) as Board["unfinished"][];
        this.#unfinished.set(teacher, all.flat().sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)));
      }));
    },
    due: async () => { await Promise.all(this.o.teachers.map(async (teacher) => { this.#due.set(teacher, (await this.o.store.fn("sql_due_count", { teacher, today: this.o.today() })) as number); })); },
  };
  async #readDoubts(): Promise<void> {
    let hasOutcome: boolean | undefined;
    await Promise.all(this.o.teachers.map(async (teacher) => {
      const students = await this.#pupils(teacher);
      const tries = students.length === 0 ? [] : (await this.o.store.fn("sql_tries_of_due", { students, since: addDays(this.o.today(), -RATE_DAYS) })) as (Doubt & { own_items: number; own_wrong: number })[];
      // The same rule as in his weekly list (D1), so that the board never doubts what the list says holds.
      const over = tries.filter((r) => doneMayBeWrong(r, { items: r.own_items, wrong: r.own_wrong }) === "may_be_wrong").map(({ own_items: _i, own_wrong: _w, ...r }) => r);
      const kept: Doubt[] = [];
      for (const r of over) {
        if (r.decision !== "") {
          hasOutcome ??= await this.o.store.any("outcome");
          // sql_tries_of_due carries no day of each test, so an answered decision stays out.
          if (hasOutcome && (await this.o.store.naming("outcome", "decision", storeRef("lesson_decision", r.decision))).length > 0) continue;
        }
        kept.push(r);
      }
      kept.sort((a, b) => (b.wrong / b.items - a.wrong / a.items) || (a.done_on < b.done_on ? -1 : a.done_on > b.done_on ? 1 : 0) || (a.student < b.student ? -1 : a.student > b.student ? 1 : 0) || (a.section < b.section ? -1 : a.section > b.section ? 1 : 0));
      this.#doubts.set(teacher, kept);
    }));
  }
  async #pupils(teacher: string): Promise<string[]> { return ((await this.o.store.fn("sql_pupils_of", { teacher })) as { student: string }[]).map((r) => r.student); }
}
