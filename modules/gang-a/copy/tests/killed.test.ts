/**
 * C16: there and back on both engines, and killed at any moment. The command runs as a process of its own over the invented class. With
 * PGSOCK, the socket directory of a throw-away PostgreSQL 17, all of it runs there too; `ap check` with tools/throwaway-pg.sh gives one.
 * With `ont-pg-corpus` in the PATH, the exporter of the engine, C23 goes back from a file that came out of PostgreSQL.
 */
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { V7_PATH } from "../../contract/schema/build.ts";
import { goOn } from "../invented/after.ts";
import { OLD, writeAll } from "../invented/sources.ts";
import { Engine, StoreFile, throwAway } from "../store.ts";

const dir = mkdtempSync(join(tmpdir(), "gang-a-killed-")), RUN = join(import.meta.dir, "../invented/run.ts"), LONG = 180_000, sock = process.env["PGSOCK"], ont = Bun.which("ont") ?? "";
let at: { from: string; days: string };
beforeAll(() => { at = writeAll(dir); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface End { code: number | null; signal: NodeJS.Signals | number | null; out: string }
/** `path` stands before the engine's own; `after` ms the process gets SIGKILL. */
async function run(argv: string[], o: { path?: string; after?: number } = {}): Promise<End> {
  const p = Bun.spawn([process.execPath, "--no-env-file", RUN, ...argv], { stdout: "pipe", stderr: "pipe", env: { ...process.env, PATH: `${o.path ? `${o.path}:` : ""}${process.env["PATH"]}` } });
  const timer = o.after === undefined ? undefined : setTimeout(() => p.kill("SIGKILL"), o.after);
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  await p.exited; clearTimeout(timer);
  return { code: p.exitCode, signal: p.signalCode, out: out + err };
}
/** An `ont` that writes down each call, and at the n-th kills the process that made it, before the call or right after it. */
function cutting(name: string, n: number, when: "before" | "after"): string {
  const bin = join(dir, `bin-${name}`); mkdirSync(bin);
  writeFileSync(join(bin, "ont"), `#!/bin/bash
echo "$3 $4" >> ${bin}/calls; n=$(wc -l < ${bin}/calls)
[ "$n" = ${n} ] && [ ${when} = before ] && kill -KILL $PPID && exit 1
${ont} "$@"; r=$?
[ "$n" = ${n} ] && [ ${when} = after ] && kill -KILL $PPID
exit $r
`); chmodSync(join(bin, "ont"), 0o700);
  return bin;
}
const calls = (bin: string): string[] => readFileSync(join(bin, "calls"), "utf8").trim().split("\n");
/** Runs over many at a time, so that many moments cost little; few enough for the machine they run on. */
async function each<T>(xs: readonly T[], f: (x: T, i: number) => Promise<void>, width = 8): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => { while (next < xs.length) { const i = next++; await f(xs[i]!, i); } }));
}
const make = (out: string, more: string[] = []): string[] => ["make", `--from=${at.from}`, `--days=${at.days}`, `--out=${out}`, `--pupils=${join(dir, "pupils.json")}`, ...more];
const back = (out: string, more: string[] = []): string[] => ["back", "--version-6", `--from=${at.from}`, `--out=${out}`, `--pupils=${join(dir, "pupils.json")}`, ...more];
const TYPES = Object.keys((JSON.parse(readFileSync(V7_PATH, "utf8")) as { object_types: object }).object_types).sort();
/** All that a store holds, without the times that its own clock wrote. */
const content = (store: string): string => { const t = existsSync(join(store, "backend.json")) ? new Engine(store) : new StoreFile(store, mkdtempSync(join(dir, "read-"))); return JSON.stringify(TYPES.map((type) => [type, t.all(type).map(({ key, props: { decided_at: _, written_at: __, ...props } }) => [key, Object.entries(props).sort()])])); };
const untimed = (text: string): string => text.replace(/"(decided_at|written_at)": "[^"]*"/g, "");
const files = (d: string): string[] => (readdirSync(d, { recursive: true }) as string[]).filter((x) => !/^academy\/backup/.test(x)).sort();
const whole = (out: string): string => JSON.stringify(files(join(out, "back")).filter((x) => x.endsWith(".json") && x !== "academy/made.json").map((x) => [x, untimed(readFileSync(join(out, "back", x), "utf8"))]));

describe.skipIf(!Engine.here())("C16 there and back, and cut anywhere", () => {
  let good = "", goodBack = "", made: string[] = [], gone: string[] = [];
  beforeAll(async () => {
    const out = join(dir, "good"), first = cutting("make", 0, "before"), second = cutting("back", 0, "before");
    expect(await run(make(out), { path: first })).toMatchObject({ code: 0 }); expect(await run(back(out), { path: second })).toMatchObject({ code: 0 });
    good = content(join(out, "sqlite")); goodBack = whole(out); made = calls(first); gone = calls(second);
  }, LONG);
  /** Every call that writes, and the first and last of those that read. */
  const moments = (all: string[]): [number, "before" | "after"][] => all.flatMap((c, i) => (/^(schema|action)/.test(c) || i === 1 || i === all.length - 1 ? [[i + 1, "before"], [i + 1, "after"]] as [number, "before" | "after"][] : []));

  test("C16 on SQLite nothing is lost, nothing is there twice, and each run ends with 0 differences", async () => {
    const out = join(dir, "good"), again = await run(make(out));
    expect(again.code).toBe(0); expect(again.out).toContain("sqlite: 0 steps written in 0 batches"); expect(again.out).toContain("0 differences");
    const db = new Database(join(out, "back", "academy", "academy_memory.sqlite"), { readwrite: true });
    expect((db.query("SELECT count(*) AS n FROM heads").get() as { n: number }).n).toBe(OLD.length); db.close();
  }, LONG);
  test("C16 `make` killed at each write of the engine, before it and after it, and run again: the same store", async () => {
    const cuts = moments(made); expect(cuts.length).toBeGreaterThan(8);
    await each(cuts, async ([n, when]) => {
      const name = `make-${n}-${when}`, out = join(dir, name);
      expect([name, (await run(make(out), { path: cutting(name, n, when) })).signal]).toEqual([name, "SIGKILL"]);
      expect([name, (await run(make(out))).code]).toEqual([name, 0]); expect([name, content(join(out, "sqlite")) === good]).toEqual([name, true]);
    });
  }, LONG);
  test("C16 `back` killed at each write of the engine and run again: the same files, and never a half of them", async () => {
    await each(moments(gone), async ([n, when]) => {
      const name = `back-${n}-${when}`, bin = cutting(name, n, when), out = join(dir, name);
      expect([name, (await run([...back(out), `--store=${join(dir, "good", "sqlite")}`], { path: bin })).signal]).toEqual([name, "SIGKILL"]);
      expect([name, existsSync(join(out, "back"))]).toEqual([name, false]);
      expect([name, (await run([...back(out), `--store=${join(dir, "good", "sqlite")}`])).code]).toEqual([name, 0]); expect([name, whole(out) === goodBack, readdirSync(out)]).toEqual([name, true, ["back"]]);
    });
  }, LONG);
  test("C16 a call of the engine that outlived its killed run writes after the next run has looked: that run looks again and ends well", async () => {
    const bin = join(dir, "bin-outlived"), out = join(dir, "outlived"); mkdirSync(bin);
    // The first batch of this run is written once before it, as the call left behind would: the same actions under another request.
    writeFileSync(join(bin, "ont"), `#!/bin/bash
if [ "$3" = action ] && [ ! -e ${bin}/done ]; then
  touch ${bin}/done; cat > ${bin}/batch; sed 's/"request_id":"copy-/"request_id":"left-/' ${bin}/batch | ${ont} "$@" > ${bin}/first
  exec ${ont} "$@" < ${bin}/batch
fi
exec ${ont} "$@"
`); chmodSync(join(bin, "ont"), 0o700);
    const end = await run(make(out), { path: bin });
    expect(readFileSync(join(bin, "first"), "utf8")).toContain('"status":"ok"');
    expect([end.code, end.code === 0 ? "" : end.out]).toEqual([0, ""]); expect(content(join(out, "sqlite")) === good).toBe(true);
  }, LONG);
  test("C16 both killed again and again, each time a little later, until they end: the same end", async () => {
    await each([0, 1, 2, 3], async (k) => {
      const out = join(dir, `later-${k}`);
      for (const argv of [make(out), back(out)]) for (let after = 60 + 25 * k, i = 0; ; after = Math.ceil(after * 1.3), i++) { const r = await run(argv, { after }); if (r.signal === null) { expect([r.code, r.code === 0 ? "" : r.out]).toEqual([0, ""]); expect(i).toBeGreaterThan(1); break; } }
      expect([content(join(out, "sqlite")) === good, whole(out) === goodBack]).toEqual([true, true]);
    });
  }, LONG);
  test("C16 killed again and again: each store open uses a unique .new- directory, keeps non-matching dirs, and clears dead ones", async () => {
    const out = join(dir, "unique-new"), bin = join(dir, "bin-unique"), seen = join(bin, "dirs");
    const dead = join(out, "sqlite.new-99999999-deadbeef"), keep = join(out, "sqlite.new-notes");
    mkdirSync(bin); mkdirSync(dead, { recursive: true }); mkdirSync(keep, { recursive: true });
    writeFileSync(join(dead, "leftover"), "old"); writeFileSync(join(keep, "notes"), "keep");
    // First schema install kills parent after recording its store dir; second records its dir and succeeds.
    writeFileSync(join(bin, "ont"), `#!/bin/bash
if [ "$3" = schema ]; then
  echo "$2" >> ${seen}
  if [ "$(wc -l < ${seen})" = 1 ]; then
    kill -KILL $PPID
    sleep 0.2
    echo "late" > "$2/late"
    exit 0
  fi
fi
exec ${ont} "$@"
`); chmodSync(join(bin, "ont"), 0o700);
    expect((await run(make(out), { path: bin })).signal).toBe("SIGKILL");
    const second = await run(make(out), { path: bin });
    expect([second.code, second.code === 0 ? "" : second.out]).toEqual([0, ""]);
    const used = readFileSync(seen, "utf8").trim().split("\n");
    expect(used.length).toBe(2);
    expect(used[0]).not.toBe(used[1]);
    for (const u of used) expect(u).toMatch(/\/sqlite\.new-\d+-[0-9a-f]{8}$/);
    expect(existsSync(dead)).toBe(false);
    expect(existsSync(keep)).toBe(true);
    expect(content(join(out, "sqlite")) === good).toBe(true);
  }, LONG);
  test("C16 two live runs beside each other keep their own directories and leave sqlite.new-notes alone", async () => {
    const out = join(dir, "two-live"), keep = join(out, "sqlite.new-notes"), bin = join(dir, "bin-two-live"), seen = join(bin, "seen");
    mkdirSync(keep, { recursive: true }); mkdirSync(bin); writeFileSync(join(keep, "keep"), "yes");
    // Both runs pause inside schema install until both staging dirs exist, proving neither removes the other's live dir.
    writeFileSync(join(bin, "ont"), `#!/bin/bash
if [ "$3" = schema ]; then
  echo "$2" >> ${seen}
  for _ in $(seq 1 80); do [ "$(wc -l < ${seen})" -ge 2 ] && break; sleep 0.05; done
  [ -d "$2" ] || { echo "MISSING:$2" >&2; exit 9; }
fi
exec ${ont} "$@"
`); chmodSync(join(bin, "ont"), 0o700);
    const [a, b] = await Promise.all([run(make(out), { path: bin }), run(make(out), { path: bin })]);
    expect([a.code, b.code].includes(0)).toBe(true);
    expect(a.out + b.out).not.toContain("MISSING:");
    expect(existsSync(keep)).toBe(true);
    expect(content(join(out, "sqlite")) === good).toBe(true);
  }, LONG);
  test("C16 unreadable engine answer removes this run's own staging directory before throwing", async () => {
    const out = join(dir, "bad-ont"), bin = join(dir, "bin-bad-ont");
    mkdirSync(bin);
    writeFileSync(join(bin, "ont"), `#!/bin/bash\necho "not-json"\nexit 1\n`); chmodSync(join(bin, "ont"), 0o700);
    const end = await run(make(out), { path: bin });
    expect(end.code).toBe(2);
    expect(end.out).toContain("engine_unreadable");
    expect(readdirSync(out).filter((x) => x.startsWith("sqlite.new-"))).toEqual([]);
  }, LONG);
  test("C16 `back` throwing removes this run's own back.new-* directory before throwing", async () => {
    const out = join(dir, "bad-back"), keep = join(out, "back.new-notes"), badStore = join(dir, "not-a-store");
    mkdirSync(keep, { recursive: true }); mkdirSync(badStore, { recursive: true });
    writeFileSync(join(badStore, "academy_memory.sqlite"), "not sqlite");
    const end = await run([...back(out), `--store=${badStore}`]);
    expect(end.code).toBe(2);
    expect(end.out).toContain("store_unreadable");
    expect(readdirSync(out).filter((x) => /^back\.new-\d+-[0-9a-f]{8}$/.test(x))).toEqual([]);
    expect(existsSync(keep)).toBe(true);
  }, LONG);

  test.skipIf(!sock)("C16 on PostgreSQL the same store as on SQLite, killed at each write on the way, and the same files back", async () => {
    // One server holds one copy, so the cuts follow each other on it: each run goes on where the last one was cut.
    const out = join(dir, "pg"), pg = `--postgres=${sock}`;
    // Each run is cut at its first write: before it, then right after it, so the next one is one write further. After the schema was
    // written its directory has no name yet; the run after that writes the same schema again, and from then on only actions count.
    const cut = async (name: string, when: "before" | "after", writes: string): Promise<End> => {
      const bin = cutting(name, 1, when), file = join(bin, "ont");
      writeFileSync(file, readFileSync(file, "utf8").replace(/^echo .*$/m, `case "$3" in ${writes}) n=1; echo "$3 $4" >> ${bin}/calls;; *) n=0;; esac`));
      return run(make(out, [pg]), { path: bin });
    };
    expect([(await cut("pg-0", "before", "schema")).signal, (await cut("pg-1", "after", "schema")).signal, (await cut("pg-2", "before", "action")).signal]).toEqual(["SIGKILL", "SIGKILL", "SIGKILL"]);
    let cuts = 0, last: End;
    while ((last = await cut(`pg-after-${cuts}`, "after", "action")).signal !== null) expect(++cuts).toBeLessThan(40);
    expect(last.code).toBe(0);
    expect(cuts).toBe(made.filter((c) => c.startsWith("action")).length);
    expect(await run(make(out, [pg]))).toMatchObject({ code: 0 }); expect((await run(["compare", ...make(out, [pg]).slice(1)])).out).toContain("0 differences");
    expect(content(join(out, "postgres")) === good).toBe(true);
    expect(await run(back(out, [pg]))).toMatchObject({ code: 0 });
    const db = new Database(join(out, "back", "academy", "academy_memory.sqlite"), { readwrite: true });
    expect((db.query("SELECT count(*) AS n FROM heads").get() as { n: number }).n).toBe(OLD.length); db.close();
    for (const f of ["effects.json", "verdicts.json", "open-work.json"]) expect([f, readFileSync(join(out, "back", f), "utf8")]).toEqual([f, readFileSync(join(dir, "good", "back", f), "utf8")]);
  }, LONG);
  test.skipIf(!sock || !Bun.which("ont-pg-corpus"))("C23 back from a file that the engine's own exporter wrote out of PostgreSQL, after presses there: the same as from PostgreSQL, and nothing is taken for changed", async () => {
    const out = join(dir, "pg"), { database, schema, user } = throwAway(sock!), to = join(dir, "exported"), none = join(dir, "no-password.json"); mkdirSync(to);
    goOn(new Engine(join(out, "postgres")), (JSON.parse(readFileSync(join(dir, "pupils.json"), "utf8")) as Record<string, string>)["vega-star"]!);
    // This server asks for none; the exporter wants a file all the same.
    writeFileSync(none, JSON.stringify({ [user]: "none" }));
    const p = Bun.spawnSync(["ont-pg-corpus", "export", "--to", join(to, "academy_memory.sqlite"), "--host", sock!, "--user", user, "--database", database, "--domain", "academy_memory", "--schema", schema, "--secrets-json", none]);
    expect([p.exitCode, p.exitCode === 0 ? "" : p.stderr.toString()]).toEqual([0, ""]);
    const live = await run(back(out, [`--postgres=${sock}`])), file = await run([...back(join(dir, "from-export")), `--store=${to}`]);
    expect([file.code, file.code === 0 ? "" : file.out]).toEqual([0, ""]); expect(file.out).toContain("0 rows missing");
    // Ten presses, the answer of the runner and two notes, and nothing of the copy among them.
    expect(file.out).toContain("since the copy: 15 new rows"); expect(live.out).toContain('"records":2');
    const read = (d: string, f: string): string => untimed(readFileSync(join(d, "back", f), "utf8")).replace(/"since": (true|false|null|\d+)/g, "");
    for (const f of ["effects.json", "verdicts.json", "open-work.json", "left.json"]) expect([f, read(join(dir, "from-export"), f) === read(out, f)]).toEqual([f, true]);
    expect(JSON.parse(file.out.trim().split("\n").at(-1)!)).toMatchObject({ records: 2, texts: 1, effects: 1, verdicts: 2, differences: 0 });
  }, LONG);
});
