/** The small parts: settings, calls, files, the lock, the log. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { alone } from "../alone.ts";
import { orphans, outlive, programs } from "../calls.ts";
import { digestOf, Files } from "../files.ts";
import { line, placeOf } from "../log.ts";
import { readSettings } from "../settings.ts";

// The disk is written for each line of a journal, and a checking host may be slow.
setDefaultTimeout(120_000);
afterAll(sweep);
const settings = (x: object): string => { const f = join(scratch("settings"), "s.json"); writeFileSync(f, JSON.stringify({ store: "/x", state: "/y", plans: "/tmp/p", presses: "/z/presses", ...x })); return f; };

test("W1 nothing goes out until a line says so, and a wrong line stops the start by its name", () => {
  expect([readSettings(settings({})).effects, readSettings(settings({ effects: "on" })).effects]).toEqual(["off", "on"]);
  for (const [bad, name] of [[{ effects: "yes" }, "effects"], [{ presses: undefined }, "presses"], [{ unlocked: { print: "all" } }, "file"], [{ plans: "/root/x" }, "plans"], [{ plans: "/tmp/a b" }, "plans"], [{ plans: "/tmp/../root/x" }, "plans"], [{ unlock: {} }, "file"]] as const)
    expect(() => readSettings(settings(bad))).toThrow(`: ${name}: `);
});

test("W2 a call that takes too long is killed with all that it started, and gets nothing of our surroundings", async () => {
  const dir = scratch("calls"), edu = join(dir, "edu-ops"), mark = `test-${process.pid}`;
  writeFileSync(edu, `#!/bin/sh\nif [ "$1" = env ]; then env; exit 3; fi\n(sleep 30; echo late > ${dir}/late) &\nsleep 30\n`); chmodSync(edu, 0o700);
  const run = programs({ edu_ops: edu, drive_upload: edu }, mark);
  process.env["SOME_SECRET"] = "x";
  const env = await run("edu-ops", ["env"], 5);
  delete process.env["SOME_SECRET"];
  expect([env.exit, env.stdout.split("\n").map((l) => l.split("=")[0]).filter((k) => k && !["PATH", "HOME", "LANG", "PWD", "SHLVL", "OLDPWD", "_", "GANG_A_RUNNER"].includes(k))]).toEqual([3, []]);
  const from = Date.now(), going = run("edu-ops", ["plan"], 0.5);
  await Bun.sleep(150);
  expect(orphans(mark).length).toBeGreaterThan(0);
  expect((await going).exit).toBeNull();
  expect(Date.now() - from).toBeLessThan(5000);
  expect([orphans(mark), await outlive(mark, 1)]).toEqual([[], 0]);
});

test("W3 a call that outlived its runner is waited for, and killed only after the longest time a call may take", async () => {
  const mark = `test-old-${process.pid}`, start = (s: string) => Bun.spawn(["sleep", s], { detached: true, env: { PATH: process.env["PATH"]!, GANG_A_RUNNER: mark } });
  const short = start("0.8");
  await Bun.sleep(100); // until it carries its mark, as a call of an earlier runner does
  expect(await outlive(mark, 10, () => Bun.sleep(50))).toBe(1);
  expect([await short.exited, short.signalCode]).toEqual([0, null]);
  const long = start("60");
  await Bun.sleep(100);
  await outlive(mark, 0.2, () => Bun.sleep(50));
  await long.exited;
  expect(long.signalCode).toBe("SIGKILL");
});

test("W4 a file is given only as he approved it; directories of what is over and old files go, those of the open stay", () => {
  const root = scratch("files"), f = new Files(join(root, "plans"), join(root, "kept")), src = join(root, "a.pdf");
  writeFileSync(src, "one");
  const sha = f.keep(src), d = f.dir("e-1");
  expect([f.place(sha, join(d, "x.pdf")), readFileSync(join(d, "x.pdf"), "utf8"), f.place("0".repeat(64), join(d, "y")), f.place("../a.pdf", join(d, "y"))]).toEqual([true, "one", false, false]);
  appendFileSync(f.path(sha), "x");
  expect(f.place(sha, join(d, "z.pdf"))).toBe(false);
  f.dir("e-2");
  utimesSync(f.path(sha), 0, 0);
  f.sweep((of) => of === "e-1", Date.now());
  expect([readdirSync(join(root, "plans")).map((x) => x.split(".")[0]), existsSync(f.path(sha))]).toEqual([["e-1"], false]);
  // Only what lies directly in the directory of the plans can be removed at all.
  f.remove(root);
  expect(existsSync(src)).toBe(true);
});

test("Files refuses symlinks and FIFOs and never follows a link to overwrite or reveal an outside file", () => {
  const root = scratch("files-sym"), f = new Files(join(root, "plans"), join(root, "kept"));
  const outside = join(root, "secret.txt");
  writeFileSync(outside, "root-secret", { mode: 0o600 });
  const d = f.dir("e-sym"), link = join(d, "plan.json");
  symlinkSync(outside, link);

  // read, keep, digestOf refuse a symlink.
  expect(() => f.read(link)).toThrow();
  expect(() => f.keep(link)).toThrow();
  expect(() => digestOf(link)).toThrow();
  expect(readdirSync(join(root, "kept"))).toEqual([]);

  // write replaces the symlink itself without modifying the outside target.
  f.write(link, "new-data");
  expect([lstatSync(link).isSymbolicLink(), lstatSync(link).isFile(), lstatSync(link).mode & 0o777, readFileSync(link, "utf8"), readFileSync(outside, "utf8")]).toEqual([false, true, 0o600, "new-data", "root-secret"]);

  // place refuses a symlink inside kept, and replaces a symlink at destination without touching outside.
  const src = join(root, "real.pdf");
  writeFileSync(src, "approved-bytes");
  const sha = f.keep(src), fakeSha = "1".repeat(64);
  symlinkSync(outside, join(root, "kept", fakeSha));
  expect(f.has(fakeSha)).toBe(false);
  expect(f.place(fakeSha, join(d, "leak.pdf"))).toBe(false);
  expect(existsSync(join(d, "leak.pdf"))).toBe(false);
  const destLink = join(d, "dest.pdf");
  symlinkSync(outside, destLink);
  expect(f.place(sha, destLink)).toBe(true);
  expect([lstatSync(destLink).isSymbolicLink(), readFileSync(destLink, "utf8"), readFileSync(outside, "utf8")]).toEqual([false, "approved-bytes", "root-secret"]);

  // write and place refuse to rename over a directory, leaving it untouched.
  const dirTarget = join(d, "sub");
  mkdirSync(dirTarget);
  expect(() => f.write(dirTarget, "x")).toThrow();
  expect(() => f.place(sha, dirTarget)).toThrow();
  expect([lstatSync(dirTarget).isDirectory(), readdirSync(dirTarget)]).toEqual([true, []]);

  // read refuses a FIFO without blocking.
  const fifo = join(d, "pipe");
  if (Bun.which("mkfifo")) {
    Bun.spawnSync(["mkfifo", fifo]);
    expect(() => f.read(fifo)).toThrow();
    rmSync(fifo, { force: true });
  }
});

test("W5 one runner and no second; the lock goes with its holder", () => {
  const path = join(scratch("lock"), "lock"), a = alone(path);
  expect(a).not.toBeNull();
  expect(alone(path)).toBeNull();
  a!.free();
  const b = alone(path);
  expect(b).not.toBeNull();
  b!.free();
});

test("W6 the log takes codes and no sentences, and of an error only where it arose", () => {
  expect(line("t", "refused", { effect: "e-1", code: "plan_differs", ms: 1.6, op: "" })).toBe("t refused effect=e-1 code=plan_differs ms=2");
  expect(line("t", "refused", { code: "a text about a pupil" })).toBe("t refused code=unreadable");
  const place = placeOf(new Error("a text about a pupil"));
  expect(place).toMatch(/^Error:parts\.test\.ts:\d+$/);
});
