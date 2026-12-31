/**
 * What the tests of the record's third version stand on: the service whole (its real `Jobs`, store functions and presses), the false
 * edu-ops behind the same judge as the runner's, and the page's desk and drawer over the service's socket. No row is written by hand.
 */
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import type { StoreAction } from "../../../contract/effect/store.ts";
import { emptyWorld, type DraftFromLms, type World } from "../../../contract/fake/edu-ops.ts";
import { itemKey, NEXT_LESSON, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { call } from "../../../contract/job/carry-out.ts";
import { fakeTools } from "../../../contract/job/conform.ts";
import type { Call } from "../../../contract/job/kind.ts";
import { answerKey, storeRef as ref } from "../../../contract/keys.ts";
import { asideAnswer, book, event, jobAnswer, outboxAnswer, readAnswer, settings, type AsideTap, type Board, type BookUnit, type PressAnswer, type ServerEvent, type Settings } from "../../../contract/messages/api.ts";
import type { Press } from "../../../contract/messages/press.ts";
import type { OpAnswers } from "../../../service/jobs.ts";
import { House, LOGIN } from "../../../service/tests/house.ts";
import { Desk } from "../../desk.ts";
import type { Node0 } from "../../dom.ts";
import { FACES } from "../../faces.ts";
import face from "../../jobs/daily-record.ts";
import type { OpenJob } from "../../job.ts";
import { layoutOf } from "../../layout.ts";
import type { JobAsk, JobShown, Transport } from "../../transport/port.ts";
import { drawer } from "../../views/rest.ts";
import { bringWords } from "../../words.ts";
import { all, text, until, wait } from "./open.ts";

export const VEGA = PUPILS.vega.key, LMS = PUPILS.vega.lms;
const AT = `${TODAY}T09:30:00Z`;
const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: AT };
const ST = ref("student", VEGA);
export const act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters });
export const core = (key: string): Record<string, unknown> => ({ this: ref("lesson_decision", key), ...WHO, proposal_by: "nobody", seen: [], options: ["done", "open"], choice: "done", blind: false, on_paper_first: false });
export const check = { expected: "right later", check_on: "2027-02-22" };

const sitting = (key: string, label: string, unit: string | null, more: Record<string, unknown>): Record<string, unknown> => ({
  this: ref("sitting", key), student: ST, label, kind: "daily_test", ...(unit ? { section: ref("book_unit", unit) } : {}), date_state: "known", taken_on: TODAY, read_at: AT, try_state: "first", items_total: 10, items_wrong: 0, grading: "graded", ...more,
});
export const onPaper = (key: string, label: string, unit: string | null, more: Record<string, unknown>): StoreAction => act("record_sitting", { ...sitting(key, label, unit, more), source: "paper", ...WHO });
export const fromLms = (no: string, unit: string, points: string, paper: string, more: Record<string, unknown> = {}): StoreAction => act("read_sitting", sitting(`lms:${no}`, "DailyTest", unit, { lms_points: points, lms_paper_no: paper, ...more }));
export const PAPERS = act("note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011", daily_advanced: "940000000012" });
export const clinicOf = (tag: string, kind: string, ns: number[], section: string): StoreAction => act("choose_clinic", {
  ...core(`d-t-${tag}`), ...check, paper: ref("paper", `c-t-${tag}`), student: ST, kind, occasion: "weak_concept", title: "Clinic", sources: [], items: ns.map((n) => ref("item", itemKey(n))), types: [], dropped: [], made_on: TODAY, section: ref("book_unit", section),
});
export const step = (tag: string, unit: string, kind: string, done: boolean): StoreAction => act("keep_step", { this: ref("lesson_step", `s-t-${tag}`), student: ST, unit: ref("book_unit", unit), step: kind, done, on_day: TODAY, ...WHO });
/** A section that he judged done today. */
export const judged = (tag: string, section: string): StoreAction[] => [
  act("open_section", { this: ref("section_state", `s-${tag}`), student: ST, section: ref("book_unit", section), since_on: TODAY }),
  act("judge_section", { ...core(`d-t-${tag}`), ...check, section_state: ref("section_state", `s-${tag}`), verdict: "done", since_on: TODAY }),
];
export const homework = (key: string, textOf: string): StoreAction => act("set_homework", { ...core(`d-t-${key}`), ...check, homework: ref("homework", key), student: ST, given_on: TODAY, due_on: NEXT_LESSON, text: textOf, units: [ref("book_unit", "ZZ01|12|2")], item_count: 8, free_days: 5 });
export const remind = (key: string, textOf: string, pupil = true): StoreAction => act("open_reminder", { reminder: ref("reminder", key), ...(pupil ? { student: ST } : {}), text: textOf, due: TODAY, kind: "parent_notice", lesson_date: TODAY });
export const markedWrong = (no: string, n: number): StoreAction => act("mark_new_answer", { this: ref("attempt_item", answerKey(`lms:${no}`, n)), student: ST, sitting: ref("sitting", `lms:${no}`), number: n, label: String(n), result: "wrong", was: "right", try_state: "first", help: "alone", opened_on: TODAY, mark: ref("answer_mark", `m-${no}-${n}`), correction: "typo", ...WHO });

class Wire implements Transport {
  /** The `job` events that came over the stream, each once, though both lesson parts bring it; also those that the page is deaf to. */
  readonly heard = new Set<number>();
  constructor(readonly h: House, readonly deaf: () => boolean = () => false) {}
  async #json(path: string, o: { body?: unknown; method?: string } = {}): Promise<unknown> { return (await this.h.ask(path, o)).json(); }
  board(part: 1 | 2): Promise<Board> { return this.h.board(part); }
  async book(edition: string): Promise<BookUnit[]> { return book.parse(await this.#json(`/api/book/${encodeURIComponent(edition)}`)).units; }
  press(p: Press): Promise<PressAnswer> { return this.h.press(p); }
  async outbox(taps: readonly Press[]): Promise<PressAnswer[]> { return outboxAnswer.parse(await this.#json("/api/outbox", { body: { taps } })).answers; }
  async aside(tap: string, then: "again" | "let_go"): Promise<AsideTap[]> { return asideAnswer.parse(await this.#json("/api/aside", { body: { tap, then } })).aside; }
  putPhoto(): Promise<void> { return Promise.resolve(); }
  photo(d: string): string { return d; }
  card(d: string): string { return d; }
  page(d: string): string { return d; }
  async here(): Promise<void> { await this.h.ask("/api/health"); }
  async read(): Promise<void> { readAnswer.parse({ results: [] }); }
  async settings(): Promise<Settings> { return settings.parse(await this.#json("/api/settings")); }
  async keepSettings(s: Settings): Promise<void> { await this.h.ask("/api/settings", { method: "PUT", body: s }); }
  async job(kind: string, a: JobAsk): Promise<JobShown> { const answer = jobAnswer.parse(await this.#json(`/api/job/${kind}`, { body: a })); return { view: answer.view, example: false, answer }; }
  events(part: 1 | 2, after: number, on: (e: ServerEvent) => void): () => void {
    const stop = new AbortController();
    void (async () => {
      const r = await fetch(`http://gang-a/api/events?part=${part}&day=${TODAY}&after=${after}`, { unix: this.h.settings.socket, signal: stop.signal, headers: { "tailscale-user-login": LOGIN } } as RequestInit);
      const decode = new TextDecoder(); let held = "";
      for await (const piece of r.body as unknown as AsyncIterable<Uint8Array>) {
        held += decode.decode(piece, { stream: true });
        for (let end = held.indexOf("\n\n"); end >= 0; end = held.indexOf("\n\n")) {
          const data = held.slice(0, end).split("\n").find((l) => l.startsWith("data: "));
          held = held.slice(end + 2);
          if (!data) continue;
          const e = event.parse(JSON.parse(data.slice(6)));
          if (!this.deaf()) on(e);
          if (e.is === "job") this.heard.add(e.seq);
        }
      }
    })().catch(() => {});
    return () => stop.abort();
  }
}

export interface Tool { job: OpenJob; drawn: () => Node0[]; says: () => string; press: (id: string) => string; node: (id: string) => Node0 | undefined; type: (field: string, value: string) => void; value: (field: string) => string; settled: () => Promise<void> }
export class Room {
  h = new House();
  world: World = emptyWorld();
  calls: Call[] = [];
  sent: Press[] = [];
  /** The draft of edu-ops takes until this is let go. */
  hold: Promise<void> = Promise.resolve();
  desk!: Desk;
  readonly device = madeUpDevice();
  /** The page hears nothing of what happens elsewhere. */
  deaf = false;
  /** Milliseconds added to the clock of the page. */
  later = 0;
  readonly ops: OpAnswers = {
    others: () => Promise.resolve({}),
    ask: async (c) => { this.calls.push(c); const answer = () => call(c, fakeTools(this.world, "ok", [])); if (c.op === "dailyrecord.draft") await this.hold; return answer(); },
  };
  /** How often the service told this page that a reading is there. */
  #told = 0;
  #wire: Wire | null = null;
  drafted(): number { return this.calls.filter((c) => c.op === "dailyrecord.draft").length; }
  async open(...facts: StoreAction[]): Promise<this> {
    this.world.drafts = {};
    await this.h.open({ ops: this.ops, draft: undefined });
    const parts = this.h.service.jobs.o, ready = parts.ready;
    parts.ready = (kind, input) => { this.#told++; ready?.(kind, input); };
    if (facts.length) this.keep(...facts);
    return this;
  }
  #n = 0;
  keep(...actions: StoreAction[]): void {
    const a = this.h.behind.play.batch({ request_id: `day-${++this.#n}`, actions: actions.map((x, i) => ({ ...x, request_id: String(i + 1) })) }, AT);
    if (!a.ok) throw new Error(`${actions[a.item]?.action_type}: ${a.failed[0] ?? a.code}`);
  }
  lms(d: DraftFromLms): void { this.world.drafts![`${LMS}|${TODAY}`] = d; }
  record(): Record<string, unknown> | null { return this.h.behind.play.get("lesson_record", `${VEGA}|${TODAY}`)?.props ?? null; }
  async page(language: "en" | "ko" = "en"): Promise<Desk> {
    const wire = new Wire(this.h, () => this.deaf), press = wire.press.bind(wire), outbox = wire.outbox.bind(wire);
    this.#wire = wire; this.#told = 0;
    wire.press = (p) => { this.sent.push(p); return press(p); };
    wire.outbox = (ps) => { this.sent.push(...ps); return outbox(ps); };
    bringWords([...FACES, face]);
    this.desk = new Desk(wire, this.device, () => {}, () => Date.parse(timeAt(0)) + this.later);
    this.desk.faces = [...FACES.filter((f) => f.kind !== face.kind), face];
    await this.desk.open();
    this.desk.settings = { ...this.desk.settings, language };
    return this.desk;
  }
  /** The tool opened; `ready` waits for the whole draft and for what the page keeps of it by itself. */
  async tool(ready = true): Promise<Tool> {
    if (!this.desk) await this.page();
    const job = (await this.desk.openJob("daily_record", VEGA, { student: VEGA, day: TODAY }))!;
    const drawn = (): Node0[] => { this.desk.sheet = { is: "job", job }; return all(drawer(this.desk, layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 }))); };
    const node = (id: string): Node0 | undefined => drawn().find((n) => n.props["data-press"] === id);
    const area = (field: string): Node0 => drawn().find((n) => n.props["data-field"] === field)!;
    // The word that a reading is there comes after the draft itself, and the page then asks once more: a draft before that word is not the last.
    const settled = async (): Promise<void> => { await until(() => this.#wire!.heard.size >= this.#told && job.ready && !job.unkept && job.answer?.code !== "reading", "the draft, and what is kept of it", 8000); await wait(20); };
    const t: Tool = {
      job, drawn, node, settled,
      says: () => text(drawn()[0]).replace(/\s+/g, " "),
      press: (id) => { const n = node(id); if (!n) return "not there"; if (n.props["aria-disabled"]) return String(n.props["aria-label"] ?? "off"); n.props.press!(); return ""; },
      type: (field, value) => area(field).props.input!(value),
      value: (field) => String(area(field).props["value"] ?? ""),
    };
    if (ready) await settled();
    return t;
  }
  /** Looks at all of it and presses "Save". */
  save(t: Tool): string { t.job.saw(t.job.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i)); const p = t.job.shown!.view.presses[0]!, why = t.job.off(p); if (!why) t.job.press(p); return why; }
  async close(): Promise<void> { this.desk?.close(); await this.h.close(); }
}
