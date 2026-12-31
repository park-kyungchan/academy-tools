/** Real processes over the real engine: SIGKILL, a second runner, a call that outlives its runner, SIGTERM. Skipped where `ont` is not installed. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { effectFromStore } from "../../contract/effect/store.ts";
import { OPENED, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import type { PlannedPress } from "../../contract/invented/day.ts";
import { seed } from "../../contract/invented/play.ts";
import { effectKey } from "../../contract/keys.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { engineIsHere, ScratchEngine } from "../../contract/schema/try/engine.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { Rig } from "../../contract/tests/rig.ts";
import { rmSync } from "node:fs";
import { runnerAnswers } from "../ask.ts";
import { Journal } from "../journal.ts";
import { OntStore } from "../store.ts";
import { of } from "./presses.ts";

const engines: string[] = [], started: Bun.Subprocess[] = [];
// The disk is written for each line of a journal, and a checking host may be slow.
setDefaultTimeout(120_000);
afterAll(() => { for (const p of started) p.kill("SIGKILL"); for (const d of engines) rmSync(d, { recursive: true, force: true }); sweep(); });
const it = test.skipIf(!engineIsHere()), TAP = "tap-real-1", FAKE = join(import.meta.dir, "../../contract/fake/edu-ops.ts");

/** The invented class on the real engine, one record approved a moment ago, and everything the unit would have. */
async function house() {
  const engine = new ScratchEngine(V7_PATH), root = scratch("host"), world = scratch("world"), state = join(root, "state");
  engines.push(engine.dir);
  seed(engine);
  // A store begins with every kind locked (contract R17).
  expect(engine.batch({ request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME)).toMatchObject({ ok: true });
  const r = new Rig();
  (r as unknown as { store: unknown }).store = engine;
  r.now = Math.floor(Date.now() / 1000) * 1000;
  r.send({ do: "write_record", tap: `${TAP}-w`, device: "pc", student: PUPILS.vega.key, day: TODAY, text: { progress: "Prime factors", homework: "", lesson_memo: "", attendance: "Y" } } as PlannedPress);
  expect(await r.press("daily_record", TAP, { ...of("vega"), first_day: false }, {})).toMatchObject({ is: "kept" });
  // It works for a while before it answers, and notes that it was called.
  const edu = join(root, "edu-ops");
  writeFileSync(edu, `#!/bin/sh\necho "$1 $2" >> ${world}/calls\nif [ "$2" = apply ]; then sleep "\${SLOW:-0}"; fi\nexec ${process.execPath} ${FAKE} "$@"\n`);
  chmodSync(edu, 0o700);
  mkdirSync(state, { mode: 0o700 });
  Journal.first(join(state, "journal"), () => Date.now() - 3_600_000);
  // As the service writes it: the new file, and a line with the teacher for every press that was kept.
  const presses = join(root, "presses");
  writeFileSync(presses, [{ at: "2026-01-01T00:00:00Z", is: "new" }, ...r.presses!.filter((l) => l.is === "kept").map((l) => ({ ...l, by: TEACHER }))].map((l) => `${JSON.stringify(l)}\n`).join(""));
  const file = join(root, "settings.json"), socket = join(root, "s"), says = join(root, "says");
  writeFileSync(file, JSON.stringify({ ont: Bun.which("ont"), store: engine.dir, state, plans: join(root, "plans"), edu_ops: edu, effects: "on", presses, socket, runner_says: says }));
  const start = (slow = ""): Bun.Subprocess<"ignore", "pipe", "ignore"> => { const p = Bun.spawn([process.execPath, join(import.meta.dir, "process.ts"), file, world, "ok", slow], { stdin: "ignore", stdout: "pipe", stderr: "ignore" }); started.push(p); return p; };
  const effect = () => effectFromStore(effectKey(TAP), engine.get("effect", effectKey(TAP))!.props), calls = (c: string): number => (existsSync(join(world, "calls")) ? readFileSync(join(world, "calls"), "utf8").split("\n").filter((l) => l === c).length : 0);
  const until = async (what: () => boolean, s = 20): Promise<void> => { for (const end = Date.now() + s * 1000; !what();) { if (Date.now() > end) throw new Error("it did not come"); await Bun.sleep(50); } };
  const done = (): number => (JSON.parse(readFileSync(join(world, "world.json"), "utf8")) as { done: unknown[] }).done.length;
  return { root, state, start, effect, calls, until, done, socket, says, plans: join(root, "plans") };
}

it("P1 the installed form of it: a record goes out once, facts are answered, a second runner ends, SIGTERM ends it cleanly", async () => {
  const h = await house(), p = h.start();
  await h.until(() => h.effect().state === "confirmed");
  expect([h.calls("dailyrecord apply"), h.done()]).toEqual([1, 1]);
  const second = h.start();
  expect(await second.exited).toBe(4);
  expect(await new Response(second.stdout).text()).toContain("another_runner");
  expect(await runnerAnswers(h.socket).ask({ op: "dailyrecord.get", input: { student: PUPILS.vega.lms, day: TODAY } })).toMatchObject({ is: "ok" });
  expect([statSync(h.socket).mode & 0o777, statSync(join(h.state, "journal")).mode & 0o777, JSON.parse(readFileSync(h.says, "utf8"))]).toEqual([0o600, 0o600, { lms: "here", progress: [] }]);
  p.kill("SIGTERM");
  expect(await p.exited).toBe(0);
  expect([existsSync(h.socket), readdirSync(h.plans), (JSON.parse(readFileSync(h.says, "utf8")) as { lms: string }).lms]).toEqual([false, [], "away"]);
});

it("P2 SIGKILL while the call is on its way: the next runner waits for that call to end, looks, and calls nothing again", async () => {
  const h = await house(), p = h.start("4");
  await h.until(() => h.calls("dailyrecord apply") === 1);
  p.kill("SIGKILL"); await p.exited;
  expect(h.effect().state).toBe("sending");
  const next = h.start();
  await h.until(() => h.effect().state === "confirmed");
  expect([h.calls("dailyrecord apply"), h.done()]).toEqual([1, 1]);
  next.kill("SIGTERM"); await next.exited;
  expect(await new Response(next.stdout).text()).toMatch(/outlived n=[1-9]/);
});

it("P3 SIGTERM while the call is on its way: it is brought to its end and written down", async () => {
  const h = await house(), p = h.start("3");
  await h.until(() => h.calls("dailyrecord apply") === 1);
  p.kill("SIGTERM");
  expect(await p.exited).toBe(0);
  expect([h.effect().state, h.calls("dailyrecord apply"), h.done()]).toEqual(["confirmed", 1, 1]);
});

it("P4 without the store's engine it waits, and goes on when it is back", async () => {
  const h = await house(), file = join(h.root, "settings.json"), s = JSON.parse(readFileSync(file, "utf8")) as { ont: string }, real = s.ont;
  s.ont = join(h.root, "ont"); writeFileSync(file, JSON.stringify(s));
  const p = h.start();
  await Bun.sleep(1500);
  expect([p.exitCode, h.calls("dailyrecord apply")]).toEqual([null, 0]);
  writeFileSync(s.ont, `#!/bin/sh\nexec ${real} "$@"\n`); chmodSync(s.ont, 0o700);
  await h.until(() => h.effect().state === "confirmed");
  expect(h.done()).toBe(1);
  p.kill("SIGTERM"); await p.exited;
});

it("R99 (f) academy_runner may use ont read for gets, functions, and absent objects", () => {
  const engine = new ScratchEngine(V7_PATH), calls = join(scratch("ont-read-calls"), "calls"), ont = join(scratch("ont-read-bin"), "ont");
  engines.push(engine.dir);
  seed(engine);
  writeFileSync(ont, `#!/bin/sh\nfor a in "$@"; do last="$a"; done\necho "$last" >> ${calls}\nexec ${Bun.which("ont")} "$@"\n`);
  chmodSync(ont, 0o700);
  const store = new OntStore({ ont, dir: engine.dir });
  const answers = store.read([
    { op: "get", type: "student", key: PUPILS.vega.key },
    { op: "fn", name: "sql_enrollments", parameters: { student: PUPILS.vega.key } },
    { op: "get", type: "sitting", key: "lms:absent" },
  ]);
  expect(answers).toHaveLength(3);
  expect(answers[0]).toMatchObject({ ok: true, value: { key: PUPILS.vega.key } });
  expect(answers[1]).toMatchObject({ ok: true, value: expect.any(Array) });
  expect(answers[2]).toEqual({ ok: true, value: null });
  expect(answers.map((a) => a.ok && a.value).slice(0, 2)).toEqual([new OntStore({ ont: Bun.which("ont")!, dir: engine.dir }).get("student", PUPILS.vega.key), new OntStore({ ont: Bun.which("ont")!, dir: engine.dir }).fn("sql_enrollments", { student: PUPILS.vega.key })]);
  expect(readFileSync(calls, "utf8").trim().split("\n")).toEqual(["read"]);
});
