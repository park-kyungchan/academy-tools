import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PUPILS, TEACHER } from "../../contract/invented/class.ts";
import { complete, seed } from "../../contract/invented/play.ts";
import { storeRef } from "../../contract/keys.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { ScratchEngine } from "../../contract/schema/try/engine.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import { actionId, OntStore, StoreAway } from "../store.ts";
import { engineIsHere, House, LOGIN, ORIGIN, stepOf, until } from "./house.ts";

const script = (path: string, text: string): string => { writeFileSync(path, `#!/bin/sh\n${text}\n`); chmodSync(path, 0o700); return path; };

test("G26 whatever the engine does, a tap is never taken for refused when the store or our set-up is at fault", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-ont-")), batch = { request_id: "tap-any-one", actions: [] };
  const says = async (text: string, timeoutMs = 5000): Promise<unknown> => new OntStore({ ont: script(join(dir, "ont"), text), dir, timeoutMs }).batch(batch).catch((e: unknown) => (e instanceof StoreAway ? [e.code, e.nothingHappened] : e));
  const answer = (code: string): string => `cat >/dev/null; echo '{"status":"refused","code":"${code}"}'; exit 2`;
  expect(await says(answer("store_busy"))).toEqual(["store_busy", true]);
  expect(await says(answer("store_failure"))).toEqual(["store_failure", false]);
  for (const ours of ["role_not_admitted", "not_granted", "unknown_domain", "unknown_action"]) expect(await says(answer(ours))).toEqual([ours, true]);
  expect(await says("cat >/dev/null; echo oops >&2; exit 1")).toEqual(["store_failure", false]);
  expect(await says("cat >/dev/null; echo '{\"status\":'; exit 0")).toEqual(["store_failure", false]);
  expect(await says("exec sleep 5", 100)).toEqual(["killed_or_timed_out", false]);
  expect(await new OntStore({ ont: join(dir, "not there"), dir }).batch(batch).catch((e: unknown) => (e as StoreAway).nothingHappened)).toBe(true);
  // A rule of the store is an answer.
  expect(await says(`cat >/dev/null; echo '{"status":"refused","code":"submission_criteria","failed":["items_open"],"item":0}'; exit 2`)).toEqual({ ok: false, item: 0, code: "submission_criteria", failed: ["items_open"] });
  rmSync(dir, { recursive: true });
});

/** Whatever a test finds, no process and no store of it outlives the test. */
const running: Installed[] = [];
afterEach(() => { for (const s of running.splice(0)) s.end(); });

/** The service as it is installed: a process with a settings file, no clock of ours, and the real engine behind a slow door. */
class Installed {
  readonly dir = mkdtempSync(join(tmpdir(), "gang-a-process-"));
  readonly engine = new ScratchEngine(V7_PATH);
  readonly socket = join(this.dir, "s"); readonly slow = join(this.dir, "slow");
  #p: Bun.Subprocess<"ignore", "pipe", "inherit"> | undefined;
  constructor() {
    running.push(this);
    seed(this.engine);
    // Slow only for a batch, before and after it, so that a signal can fall on either side of the store's work.
    const ont = script(join(this.dir, "ont"), `case "$*" in *batch*) if [ -e ${this.slow} ]; then t=$(cat ${this.slow}); touch ${this.dir}/begun; sleep $t; ${Bun.which("ont")} "$@" > ${this.dir}/answer.$$; r=$?; touch ${this.dir}/done; sleep $t; cat ${this.dir}/answer.$$; exit $r; fi;; esac\nexec ${Bun.which("ont")} "$@"`);
    // As the installation leaves them: the file of the presses begins first, then the runner says that nothing went out yet.
    mkdirSync(join(this.dir, "state"));
    writeFileSync(join(this.dir, "state", "presses"), `${JSON.stringify({ at: "2026-01-01T00:00:00Z", is: "new" })}\n`);
    writeFileSync(join(this.dir, "journal"), `${JSON.stringify({ at: "2026-01-02T00:00:00Z", is: "restored", since: "", restore: "" })}\n`);
    writeFileSync(join(this.dir, "settings.json"), JSON.stringify({ socket: this.socket, ont, store: this.engine.dir, state: join(this.dir, "state"), origin: ORIGIN, logins: { [LOGIN]: TEACHER }, journal: join(this.dir, "journal") }));
  }
  async start(): Promise<void> {
    this.#p = Bun.spawn([process.execPath, join(import.meta.dir, "../main.ts"), join(this.dir, "settings.json")], { stdin: "ignore", stdout: "pipe", stderr: "inherit" });
    const { value } = await this.#p.stdout.getReader().read();
    expect(Buffer.from(value!).toString()).toBe("gang-a: ready\n");
    // It is ready after one second at the latest, also when the store has not answered yet; a tap of that moment is rightly "not_kept".
    const store = async (): Promise<string> => ((await (await fetch("http://gang-a/api/health", { unix: this.socket, headers: { "tailscale-user-login": LOGIN, origin: ORIGIN } } as RequestInit)).json()) as { store: string }).store;
    const end = Date.now() + 15_000;
    while ((await store()) !== "here") { if (Date.now() > end) throw new Error("the store never answered"); await Bun.sleep(20); }
  }
  async kill(signal: NodeJS.Signals): Promise<number | null> { const p = this.#p!; p.kill(signal); await p.exited; return p.exitCode; }
  press(p: unknown): Promise<PressAnswer> { return fetch("http://gang-a/api/press", { unix: this.socket, method: "POST", body: JSON.stringify(p), headers: { "tailscale-user-login": LOGIN, origin: ORIGIN } } as RequestInit).then((r) => r.json()) as Promise<PressAnswer>; }
  wrong(): unknown { return this.engine.get("sitting", "lms:910000000003")!.props["items_wrong"]; }
  rows(): number { return (this.engine.call(["log"], { domain: "academy_memory", action_id: actionId("tap-rigel-5", "2", TEACHER) }) as { result: { rows: unknown[] } }).result.rows.length; }
  end(): void { this.#p?.kill("SIGKILL"); rmSync(this.dir, { recursive: true, force: true }); rmSync(this.engine.dir, { recursive: true, force: true }); }
}

/** Two actions in one batch, the second with a count that would grow if it were made anew. */
const wrongOnes = (s: Installed) => ({ ...complete(stepOf("tap-rigel-5"), (id) => s.engine.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""), answers: [{ attempt_item: "lms:910000000003|7", result: "wrong" }] });

for (const [when, sign] of [["before the store has it", "begun"], ["after the store has it, before the answer", "done"]] as const) test.skipIf(!engineIsHere())(`G5 the process is killed in the middle of a batch, ${when}: it changes once`, async () => {
  const s = new Installed();
  await s.start();
  writeFileSync(s.slow, "0.6");
  const his = wrongOnes(s), lost = s.press(his).then(() => "answered", () => "lost");
  await until("it is on its way", () => existsSync(join(s.dir, sign)));
  await s.kill("SIGKILL");
  expect(await lost).toBe("lost");
  // The socket of the dead process is still there, and what it had started may still be at work.
  expect(existsSync(s.socket)).toBe(true);
  rmSync(s.slow);
  await s.start();
  expect(await s.press(his)).toMatchObject({ is: "kept", again: true });
  await Bun.sleep(700);
  expect([s.wrong(), s.rows()]).toEqual([2, 1]);
  // Killed between the store and its line in `presses`: the line is made up for before the answer (contract R52).
  expect(readFileSync(join(s.dir, "state", "presses"), "utf8").split("\n").filter((l) => l.includes(`"tap":"${his.tap}"`)).length).toBe(1);
  expect(await s.kill("SIGTERM")).toBe(0);
}, 30_000);

test.skipIf(!engineIsHere())("G6 asked to stop in the middle of a batch, it answers first, ends with 0 and leaves nothing open", async () => {
  const s = new Installed();
  await s.start();
  writeFileSync(s.slow, "0.3");
  const answer = s.press(wrongOnes(s));
  await until("it is on its way", () => existsSync(join(s.dir, "begun")));
  const end = s.kill("SIGTERM");
  expect(await answer).toMatchObject({ is: "kept", again: false });
  expect(await end).toBe(0);
  expect(existsSync(s.socket)).toBe(false);
  expect(readFileSync(join(s.dir, "state", "taps.jsonl"), "utf8").trim().split("\n").at(-1)).toContain('"answer":{"is":"kept"');
  expect(s.wrong()).toBe(2);
}, 30_000);

test.skipIf(!engineIsHere())("R56 the log row of a reminder, which keeps nobody itself, names teacher and device", async () => {
  const s = new Installed();
  await s.start();
  expect(await s.press({ do: "remind", tap: "tap-log-remind", at: new Date().toISOString().replace(/\.\d+Z$/, "Z"), device: "phone", saw: {}, text: "Look again", kind: "follow_up", due: "2027-01-18" })).toMatchObject({ is: "kept" });
  const { rows } = (s.engine.call(["log"], { domain: "academy_memory", action_id: actionId("tap-log-remind", "1", TEACHER) }) as { result: { rows: { actor: { agent?: string; session?: string } }[] } }).result;
  expect(rows).toMatchObject([{ actor: { agent: TEACHER, session: "phone" } }]);
  await s.kill("SIGTERM");
}, 30_000);

test.skipIf(!engineIsHere())("U the objects that name another one are read from the answer of a search, each as `get` gives it", async () => {
  const s = new Installed(), store = new OntStore({ ont: Bun.which("ont")!, dir: s.engine.dir }), his = await store.naming("homework", "student", storeRef("student", PUPILS.vega.key));
  expect(his.length).toBeGreaterThan(0);
  for (const o of his) expect(await store.get("homework", o.key)).toEqual(o);
  expect(await store.naming("homework", "student", storeRef("student", "p-nobody"))).toEqual([]);
}, 30_000);

test("U the version that the installer reads of a page is the one that the service says of it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-version-")), page = join(dir, "page"), version = () => { const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "../page-version.ts"), page]); return [p.exitCode, p.stdout.toString().trim()]; };
  mkdirSync(join(page, "parts"), { recursive: true });
  expect(version()[0]).toBe(1);
  writeFileSync(join(page, "index.html"), "<!doctype html>"); writeFileSync(join(page, "parts", "a.js"), "1");
  const h = new House(); h.settings.page = page;
  await h.open();
  const said = (await (await h.ask("/api/health")).json()) as { version: string; store: string };
  expect(version()).toEqual([0, said.version]);
  // Another content, and another place of the same content, is another page.
  writeFileSync(join(page, "parts", "a.js"), "2");
  expect(version()[1]).not.toBe(said.version);
  await h.close(); rmSync(dir, { recursive: true });
});
