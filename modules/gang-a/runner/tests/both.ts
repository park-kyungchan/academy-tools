/**
 * The real service and the real runner in one house: one store, their real files and sockets, the false `edu-ops`, and one clock that
 * goes on while the runner waits. What a page does goes over HTTP. Nothing here steps past one of the two.
 */
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { effectFromStore } from "../../contract/effect/store.ts";
import type { Effect } from "../../contract/effect/states.ts";
import { answer, emptyWorld, modes, type World } from "../../contract/fake/edu-ops.ts";
import { OPENED, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { SETTINGS } from "../../contract/job/conform.ts";
import type { Run } from "../../contract/job/carry-out.ts";
import { scratch } from "../../contract/job/scratch.ts";
import { effectKey, recordKey } from "../../contract/keys.ts";
import { jobAnswer, type Board, type JobAnswer, type PressAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import type { Books } from "../../contract/store/books.ts";
import type { TestRow } from "../../contract/store/from-results.ts";
import type { Batch } from "../../contract/store/memory.ts";
import { filledIn, fillOf } from "../../contract/tests/fill.ts";
import type { OpAnswers } from "../../service/jobs.ts";
import { startService, type Service } from "../../service/service.ts";
import { serviceSettings, type ServiceSettings } from "../../service/settings.ts";
import { LOGIN, MemoryOnt, ORIGIN } from "../../service/tests/house.ts";
import { runnerAnswers } from "../ask.ts";
import { Facts, listen } from "../facts.ts";
import { Files } from "../files.ts";
import { Journal } from "../journal.ts";
import { line } from "../log.ts";
import { PressesFile } from "../presses.ts";
import { Turns } from "../resources.ts";
import { BEAT_MS, Runner } from "../runner.ts";
import { Says } from "../says.ts";
import { StoreAway, type RunnerStore } from "../store.ts";

const S = 1000;
export const SAID = { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false } as const;
export const JUDGED = { ...SAID, options: ["done", "open"], expected: "first tries right later", check_on: "2027-02-22" } as const;

export class Both {
  /** 21:00 in Seoul on the lesson day. */
  now = Date.parse("2027-01-11T12:00:00Z");
  readonly root = scratch("both"); readonly plans = scratch("plans");
  readonly world: World = emptyWorld(); mode = "ok";
  /** The tests that the LMS has of whoever is asked about. Null: those of the recording. */
  tests: readonly TestRow[] | null = null;
  /** The books of the public structure files hold none of the invented class. */
  books: Pick<Books, "ofCourse" | "ofPaper"> = { ofCourse: () => null, ofPaper: () => null };
  /** What an address in the net answers. */
  web: (url: string) => Promise<Response> = () => Promise.resolve(new Response(null, { status: 404 }));
  /** Another answer than that of the false program, and what happens while a call is on its way. */
  instead: ((argv: readonly string[]) => { exit: number | null; stdout: string } | null) | null = null;
  before: ((argv: readonly string[]) => Promise<void> | void) | null = null;
  addresses: Record<string, string> = { ...SETTINGS };
  effects: "on" | "off" = "on";
  /** Whether the results of the class are read as well (R57); off, so that a test of an effect counts only its own calls. */
  results = false;
  readonly asked: string[][] = []; readonly log: string[] = [];
  readonly #kept: [Batch, string][] = [];
  readonly store: MemoryOnt;
  readonly path = (n: string): string => join(this.root, n);
  readonly settings: ServiceSettings;
  service!: Service; runner!: Runner; files!: Files;
  #says: Says | null = null;
  #door: { stop: () => Promise<void> } | null = null; #journal: Journal | null = null;

  constructor() {
    this.store = new MemoryOnt(this.#fresh(), () => new Date(this.now), () => Promise.resolve());
    const write = this.store.write.bind(this.store);
    this.store.write = (b, now) => { const a = write(b, now); if (a.ok && !a.again) this.#kept.push([structuredClone(b), now]); return a; };
    mkdirSync(this.path("runner"));
    this.settings = serviceSettings.parse({ socket: this.path("s"), store: this.path("none"), state: this.path("state"), origin: ORIGIN, logins: { [LOGIN]: TEACHER }, effects: "on", journal: this.path("runner/journal"), presses: this.path("presses"), runner: this.path("r"), runner_says: this.path("says") });
  }
  #fresh(): ReturnType<typeof memoryStore> { const m = memoryStore(); m.batch({ request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME); return m; }
  /** The installation: the service begins its file of presses, then `runner/main.ts --first` says that nothing went out yet. */
  async open(): Promise<this> {
    await this.serve();
    this.now += S;
    Journal.first(this.path("runner/journal"), () => this.now);
    await this.until("the service takes presses", async () => (await this.board()).store === "here");
    await this.run();
    // No press in the second in which the journal began: such a journal may have lost its call (contract R15).
    this.now += S;
    return this;
  }
  async serve(): Promise<void> { this.settings.effects = this.effects; this.service = await startService(this.settings, { store: this.store, now: () => new Date(this.now), beatMs: 30, ops: this.#ops() }); }
  #ops(): OpAnswers { const { results, ...others } = runnerAnswers(this.settings.runner!); return this.results ? { ...others, results } : others; }
  async run(): Promise<void> {
    const h = this, now = (): number => this.now, turns = new Turns(), says = new Says(this.path("says")), log = (what: string, said?: object): void => { this.log.push(line(new Date(this.now).toISOString(), what, said)); };
    this.files = new Files(this.plans, this.path("runner/files")); this.#says = says;
    this.#journal = new Journal(this.path("runner/journal"), now);
    this.runner = new Runner({ store: this.port, journal: this.#journal, presses: new PressesFile(this.path("presses")), files: this.files, run: this.program, turns, says, log, now, pause: async (ms) => { h.now += ms; await Bun.sleep(1); }, settings: { effects: this.effects, addresses: this.addresses, row_every_s: 900 }, announced: this.path("runner/restored") });
    this.#door = listen(new Facts({ store: this.port, files: this.files, run: this.program, turns, says, log, now, addresses: this.addresses, cardHosts: ["example.invalid"], prints: () => this.runner.prints, results: this.path("runner/results.json"), quiet: () => this.runner.quiet(), books: this.books, fetch: (u) => this.web(u) }), this.settings.runner!, log);
    await Bun.sleep(0);
  }
  /** The process of the runner ends; the files stay. */
  async halt(): Promise<void> { await this.#door?.stop(); this.#journal?.close(); this.#says?.leaves(); this.#door = null; this.#journal = null; }
  async close(): Promise<void> { await this.halt(); await this.service.stop(); }

  readonly port: RunnerStore = (() => {
    const m = (): ReturnType<typeof memoryStore> => { if (this.store.now === "gone") throw new StoreAway("store_not_found"); return this.store.m; };
    return {
      batch: (b) => { m(); return this.store.write(b, this.utc); }, get: (t, k) => m().get(t, k), fn: (n, a) => m().fn(n, a) as unknown, corrected: (d) => m().corrected(d),
      read: (reads) => reads.map((r) => {
        try { return { ok: true, value: r.op === "get" ? m().get(r.type, r.key) : m().fn(r.name, r.parameters) as unknown }; }
        catch (e) { return { ok: false, error: e instanceof Error ? e : new Error(String(e)) }; }
      }),
      knows: (tap) => { const a = m().batch({ request_id: tap, actions: [{ request_id: "1", action_type: "no such action", parameters: {} }] }, "2027-01-01T00:00:00Z"); return !a.ok && a.code === "request_id_reused"; },
      any: (t) => m().keys(t).length > 0,
    };
  })();
  readonly program: Run = async (_p, argv) => {
    this.asked.push([...argv]);
    await this.before?.(argv);
    let a = this.instead?.(argv) ?? answer(argv, this.world, modes(this.mode));
    if (this.tests !== null && argv[0] === "assessments") { const body = JSON.parse(a.stdout) as { data: object }; a = { ...a, stdout: JSON.stringify({ ...body, data: { ...body.data, results: this.tests } }) }; }
    return { ...a, stderr: "" };
  };

  // ---- The page --------------------------------------------------------------------------------------------------------
  ask(path: string, body?: unknown): Promise<Response> { return fetch(`http://gang-a${path}`, { unix: this.settings.socket, method: body === undefined ? "GET" : "POST", headers: { "tailscale-user-login": LOGIN, origin: ORIGIN }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } as RequestInit); }
  async board(part: 1 | 2 = 1): Promise<Board> { return (await (await this.ask(`/api/board?day=${TODAY}&part=${part}`)).json()) as Board; }
  async job(kind: string, input: object, edits: object = {}, size = "pc"): Promise<JobAnswer> { return jobAnswer.parse(await (await this.ask(`/api/job/${kind}`, { input, edits, size })).json()); }
  /** As the page does it: it asks again when the reading is there. */
  async view(kind: string, input: object, edits: object = {}, size = "pc"): Promise<JobAnswer> {
    for (let n = 0; ; n++) { const v = await this.job(kind, input, edits, size); if (v.code !== "reading") return v; if (n > 200) throw new Error(`${kind}: it reads for ever`); await Bun.sleep(10); }
  }
  /** The record as the page has it at [Save]: what the draft filled in is kept, then it is shown anew. */
  async record(input: { student: string; day: string }, tap: string, size = "pc"): Promise<JobAnswer> {
    const v = await this.view("daily_record", input, {}, size), p = fillOf(filledIn(v), tap, input.student, input.day);
    if (!p) return v;
    const a = await this.press(p as unknown as Record<string, unknown>, [`lesson_record:${recordKey(input.student, input.day)}`]);
    if (a.is !== "kept") throw new Error(JSON.stringify(a));
    return await this.view("daily_record", input, {}, size);
  }
  get utc(): string { return `${new Date(this.now).toISOString().slice(0, 19)}Z`; }
  /** The main press of a view, for exactly what it showed. */
  send(v: JobAnswer, tap: string, more: object = {}): Promise<PressAnswer> { return this.press({ ...v.press, pages_shown: v.view.pages.length, saw: v.saw, tap, ...(v.press?.["do"] === "approve_text" ? { decided: SAID } : {}), ...more }); }
  async press(p: Record<string, unknown>, sees: readonly string[] = []): Promise<PressAnswer> {
    this.now = Math.ceil(this.now / S) * S;
    return (await (await this.ask("/api/press", pressSchema.parse({ at: this.utc, device: "pc", saw: Object.fromEntries(sees.map((id) => [id, this.revision(id)])), ...p }))).json()) as PressAnswer;
  }
  revision(id: string): string { return this.store.m.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""; }
  effect(tap: string): Effect { return effectFromStore(effectKey(tap), this.store.m.get("effect", effectKey(tap))!.props); }
  end(tap: string): [string, string, string] { const e = this.effect(tap); return [e.state, e.reason, e.there]; }

  // ---- Time ------------------------------------------------------------------------------------------------------------
  /** The runner works until so many seconds have gone by, or until `until`; the service lives beside it all the time. */
  async live(seconds: number, until: () => boolean = () => false): Promise<void> {
    for (const end = this.now + seconds * S; this.now < end && !until();) {
      let wait;
      try { wait = await this.runner.round(); } catch (e) { if (!(e instanceof StoreAway)) throw e; wait = 3 * S; }
      this.now = Math.min(this.now + Math.min(wait, BEAT_MS), end);
      await Bun.sleep(0);
    }
  }
  async until(what: string, is: () => boolean | Promise<boolean>, ms = 3000): Promise<void> { for (const end = performance.now() + ms; !(await is());) { if (performance.now() > end) throw new Error(`it did not come: ${what}`); await Bun.sleep(5); } }
  /** How often it was called with an approval. */
  ran(command: string): number { return this.asked.filter((a) => a.join(" ").startsWith(command) && a.some((x) => x.startsWith("--approve="))).length; }
  get happened(): number { return this.world.done.length; }

  // ---- Dump and restore ------------------------------------------------------------------------------------------------
  dump(): number { return this.#kept.length; }
  /** Every batch that the store took. */
  stored(): readonly Batch[] { return this.#kept.map(([b]) => b); }
  /** The store as it was then; the world and all files stay as they are. */
  restore(to: number): void {
    const old = this.#kept.splice(0).slice(0, to);
    this.store.m = this.#fresh(); this.store.seq = 100;
    for (const [b, now] of old) { const a = this.store.write(b, now); if (!a.ok) throw new Error(`replay: ${a.code}`); }
  }
  read(n: string): string { return readFileSync(this.path(n), "utf8"); }
  /** A file he approves lies with the runner already. */
  lay(from: string, sha256: string): void { copyFileSync(from, this.files.path(sha256)); }
}
