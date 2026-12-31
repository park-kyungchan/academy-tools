/**
 * Service and runner as two real processes over the real engine with the invented class, as the units start them. The false edu-ops, and
 * two scripts that hold a call: for the test that kills them and for the proof in a browser (`screen/proof/life.mjs`).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { effectFromStore } from "../../contract/effect/store.ts";
import { OPENED, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { seed } from "../../contract/invented/play.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { effectKey } from "../../contract/keys.ts";
import { jobAnswer, type JobAnswer, type PressAnswer } from "../../contract/messages/api.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { ScratchEngine } from "../../contract/schema/try/engine.ts";
import { Journal } from "../journal.ts";

export const LOGIN = "teacher@tailnet.invalid";
const engines: string[] = [], started: Bun.Subprocess[] = [], FAKE = join(import.meta.dir, "../../contract/fake/edu-ops.ts");
/** Ends every process and takes every directory away. */
export const ends = (): void => { for (const p of started) p.kill("SIGKILL"); for (const d of engines) rmSync(d, { recursive: true, force: true }); sweep(); };
export const utc = (): string => `${new Date().toISOString().slice(0, 19)}Z`;

export class Host {
  readonly engine = new ScratchEngine(V7_PATH); readonly root = scratch("host"); readonly world = scratch("world");
  readonly at = (n: string): string => join(this.root, n);
  readonly origin: string;
  service!: Bun.Subprocess; runner!: Bun.Subprocess;
  constructor(origin: string, /** More settings of the service, such as its page. */ more: object = {}) {
    this.origin = origin;
    engines.push(this.engine.dir);
    seed(this.engine);
    const opened = this.engine.batch({ request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
    if (!opened.ok) throw new Error(`the kinds were not opened: ${opened.code}`);
    const script = (n: string, text: string): string => { writeFileSync(this.at(n), `#!/bin/sh\n${text}\n`); chmodSync(this.at(n), 0o700); return this.at(n); };
    // `slow-<word>` holds the call for so many seconds: the engine after its work, edu-ops before it.
    const ont = script("ont", `case "$*" in *batch*) if [ -e ${this.at("slow-batch")} ]; then t=$(cat ${this.at("slow-batch")}); a=$(${Bun.which("ont")} "$@"); r=$?; touch ${this.at("in-batch")}; sleep $t; echo "$a"; exit $r; fi;; esac\nexec ${Bun.which("ont")} "$@"`);
    const edu = script("edu-ops", `echo "$1 $2" >> ${this.world}/calls\nif [ -e ${this.at("slow-")}"$2" ]; then touch ${this.at("in-")}"$2"; sleep $(cat ${this.at("slow-")}"$2"); fi\nexec ${process.execPath} ${FAKE} "$@"`);
    mkdirSync(this.at("runner"), { mode: 0o700 });
    const both = { store: this.engine.dir, effects: "on", presses: this.at("presses"), runner_says: this.at("says") };
    writeFileSync(this.at("service.json"), JSON.stringify({ ...both, ont, socket: this.at("s"), state: this.at("state"), origin, logins: { [LOGIN]: TEACHER }, journal: this.at("runner/journal"), runner: this.at("r"), ...more }));
    writeFileSync(this.at("runner.json"), JSON.stringify({ ...both, ont: Bun.which("ont"), socket: this.at("r"), state: this.at("runner"), plans: this.at("plans"), edu_ops: edu }));
  }
  async serve(store = "here"): Promise<void> {
    this.service = Bun.spawn([process.execPath, join(import.meta.dir, "../../service/main.ts"), this.at("service.json")], { stdin: "ignore", stdout: "ignore", stderr: "ignore" }); started.push(this.service);
    await this.serving(store);
  }
  serving(store = "here"): Promise<void> { return this.until(`the service says ${store}`, async () => ((await (await this.ask("/api/health")).json()) as { store: string }).store === store); }
  run(): void { this.runner = Bun.spawn([process.execPath, join(import.meta.dir, "process.ts"), this.at("runner.json"), this.world], { stdin: "ignore", stdout: "ignore", stderr: "ignore" }); started.push(this.runner); }
  /** The installation: the service begins its file of presses, then the runner says that nothing went out yet. */
  async install(): Promise<void> { await this.serve("restored"); Journal.first(this.at("runner/journal"), Date.now); this.run(); await this.serving(); }
  async kill(p: Bun.Subprocess): Promise<void> { p.kill("SIGKILL"); await p.exited; }
  slow(what: string, seconds: number): void { rmSync(this.at(`in-${what}`), { force: true }); writeFileSync(this.at(`slow-${what}`), String(seconds)); }
  fast(what: string): void { rmSync(this.at(`slow-${what}`), { force: true }); }
  reached(what: string): Promise<void> { return this.until(`it is in ${what}`, () => existsSync(this.at(`in-${what}`))); }
  ask(path: string, body?: unknown): Promise<Response> { return fetch(`http://gang-a${path}`, { unix: this.at("s"), method: body === undefined ? "GET" : "POST", headers: { "tailscale-user-login": LOGIN, origin: this.origin }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } as RequestInit); }
  async press(p: object): Promise<PressAnswer> { return (await (await this.ask("/api/press", { at: utc(), device: "pc", saw: {}, ...p })).json()) as PressAnswer; }
  async view(): Promise<JobAnswer> {
    let v!: JobAnswer;
    await this.until("the draft", async () => (v = jobAnswer.parse(await (await this.ask("/api/job/daily_record", { input: { student: PUPILS.vega.key, day: TODAY }, edits: {}, size: "pc" })).json())).code === undefined);
    return v;
  }
  async until(what: string, is: () => boolean | Promise<boolean>, s = 25): Promise<void> { for (const end = Date.now() + s * 1000; ;) { if (await Promise.resolve().then(is).catch(() => false)) return; if (Date.now() > end) throw new Error(`it did not come: ${what}`); await Bun.sleep(40); } }
  state(tap: string): string { const o = this.engine.get("effect", effectKey(tap)); return o ? effectFromStore(effectKey(tap), o.props).state : ""; }
  calls(c: string): number { const f = join(this.world, "calls"); return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter((l) => l === c).length : 0; }
  done(): number { return (JSON.parse(readFileSync(join(this.world, "world.json"), "utf8")) as { done: unknown[] }).done.length; }
  kept(tap: string): number { return readFileSync(this.at("presses"), "utf8").split("\n").filter((l) => l.includes(`"${tap}"`)).length; }
}
