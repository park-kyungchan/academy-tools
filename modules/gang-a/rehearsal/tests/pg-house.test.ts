/**
 * Unit tests for throwaway PostgreSQL tool commands, container/socket guards,
 * dump/restore framing, and `backend.json` role selection (no PostgreSQL or `ont` needed).
 */
import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pgDumpSchema, pgRestoreSchema, pgToolCommand, pgToolReady, seedShiftedStore, type PgBackend } from "../house.ts";

const createdDirs: string[] = [];
const makeDir = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `ga-pg-${prefix}-`));
  createdDirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of createdDirs) rmSync(d, { recursive: true, force: true });
});

const SAMPLE_PG: PgBackend = {
  backend: "postgresql",
  socket_dir: "/var/tmp/pg-sock",
  port: 5432,
  database: "academy",
  user: "academy_engine",
  scratch: true,
  domains: [{ name: "academy_memory", pg_schema: "academy_memory" }],
};

function guardCode(fn: () => unknown): string {
  try {
    fn();
    return "";
  } catch (e) {
    const err = e as { code?: string; detail?: string };
    return `${err.code ?? ""}:${err.detail ?? ""}`;
  }
}

function withEnv(patch: Record<string, string | undefined>, fn: () => void): void {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function makeFakeBin(dir: string, name: string, body: string): string {
  const p = join(dir, name);
  writeFileSync(p, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  chmodSync(p, 0o700);
  return p;
}

test("pgToolCommand returns docker exec argv without -h for GANG_A_PG_CONTAINER", () => {
  const container = "gang-a-rehearse-20261227T000000Z";
  for (const tool of ["pg_dump", "psql"] as const) {
    const argv = pgToolCommand(SAMPLE_PG, tool, { pgContainer: container, pgBin: "/unused" });
    expect(argv).toEqual(["docker", "exec", "-i", "--user", "postgres", container, tool, "-U", "postgres", "-d", "academy"]);
    expect(argv).not.toContain("-h");
  }
});

test("pgToolCommand returns pgBin argv with -h -p -U -d when container is unset", () => {
  const binDir = makeDir("bin");
  makeFakeBin(binDir, "pg_dump", "exit 0");
  makeFakeBin(binDir, "psql", "exit 0");
  for (const tool of ["pg_dump", "psql"] as const) {
    const argv = pgToolCommand(SAMPLE_PG, tool, { pgContainer: "", pgBin: binDir });
    expect(argv).toEqual([join(binDir, tool), "-h", "/var/tmp/pg-sock", "-p", "5432", "-U", "academy_engine", "-d", "academy"]);
  }
  expect(pgToolReady({ pgContainer: "", pgBin: binDir })).toBe(true);
  expect(pgToolReady({ pgContainer: "gang-a-rehearse-ok1", pgBin: "" })).toBe(true);
  expect(pgToolReady({ pgContainer: "", pgBin: "" })).toBe(false);
});

test("pgToolCommand and pgToolReady refuse ap-pg and other non-rehearsal container names", () => {
  for (const bad of ["ap-pg", "gang-a-rehearse-", "gang-a-rehearse-a/b", "gang-a-rehearse-a b", "other"]) {
    expect(guardCode(() => pgToolCommand(SAMPLE_PG, "psql", { pgContainer: bad }))).toBe("not_throwaway_pg:pg_container");
    expect(guardCode(() => pgToolReady({ pgContainer: bad }))).toBe("not_throwaway_pg:pg_container");
  }
});

test("pgDumpSchema writes stdout without -f and pgRestoreSchema begins with SET ROLE for both ways", () => {
  const binDir = makeDir("exec-bin");
  const work = makeDir("exec-work");
  const dumpFile = join(work, "academy_memory.pg.sql");
  const argvLog = join(work, "argv.log");
  const stdinLog = join(work, "stdin.sql");

  const dumpScript = [
    `printf '%s\\n' "$@" > '${argvLog}'`,
    `printf 'CREATE SCHEMA academy_memory;\\n'`,
  ].join("\n");
  const psqlScript = [
    `printf '%s\\n' "$@" > '${argvLog}'`,
    `cat > '${stdinLog}'`,
  ].join("\n");

  makeFakeBin(binDir, "docker", `for a in "$@"; do if [ "$a" = "pg_dump" ]; then ${dumpScript}; exit 0; fi; done; ${psqlScript}`);
  makeFakeBin(binDir, "pg_dump", dumpScript);
  makeFakeBin(binDir, "psql", psqlScript);

  const origPath = process.env["PATH"] ?? "/usr/bin:/bin";
  withEnv({ PATH: `${binDir}:${origPath}` }, () => {
    const container = "gang-a-rehearse-test1";
    pgDumpSchema(SAMPLE_PG, dumpFile, undefined, container);
    expect(readFileSync(dumpFile, "utf8")).toBe("CREATE SCHEMA academy_memory;\n");
    expect(readFileSync(argvLog, "utf8").trim().split("\n")).not.toContain("-f");
    expect(readFileSync(argvLog, "utf8").trim().split("\n")).not.toContain("-h");

    pgRestoreSchema(SAMPLE_PG, dumpFile, undefined, container);
    expect(readFileSync(stdinLog, "utf8").startsWith('SET ROLE "academy_engine";\n')).toBe(true);

    pgDumpSchema(SAMPLE_PG, dumpFile, binDir, "");
    expect(readFileSync(argvLog, "utf8").trim().split("\n")).toContain("-h");
    expect(readFileSync(argvLog, "utf8").trim().split("\n")).not.toContain("-f");

    pgRestoreSchema(SAMPLE_PG, dumpFile, binDir, "");
    expect(readFileSync(stdinLog, "utf8").startsWith('SET ROLE "academy_engine";\n')).toBe(true);
  });
});

test("seedShiftedStore refuses a socket below /run (direct and symlink) and writes GANG_A_PG_USER or postgres", () => {
  const linkParent = makeDir("sym");
  const runLink = join(linkParent, "live-sock");
  symlinkSync("/run", runLink);
  expect(guardCode(() => seedShiftedStore("/bin/false", makeDir("bad-run"), 0, "/run"))).toBe("not_throwaway_pg:pg_socket");
  expect(guardCode(() => seedShiftedStore("/bin/false", makeDir("bad-sym"), 0, runLink))).toBe("not_throwaway_pg:pg_socket");

  const fakeBin = makeDir("ont-bin");
  const fakeOnt = makeFakeBin(fakeBin, "ont", `printf '{"status":"ok"}\\n'`);
  const sockDir = makeDir("ok-sock");
  const storeWithRole = makeDir("store-role");
  const storeDefault = makeDir("store-default");
  withEnv({ GANG_A_PG_USER: "academy_engine", GANG_A_PG_CONTAINER: "" }, () => {
    seedShiftedStore(fakeOnt, storeWithRole, 0, sockDir);
  });
  withEnv({ GANG_A_PG_USER: undefined, GANG_A_PG_CONTAINER: "" }, () => {
    seedShiftedStore(fakeOnt, storeDefault, 0, sockDir);
  });
  expect((JSON.parse(readFileSync(join(storeWithRole, "backend.json"), "utf8")) as PgBackend).user).toBe("academy_engine");
  expect((JSON.parse(readFileSync(join(storeDefault, "backend.json"), "utf8")) as PgBackend).user).toBe("postgres");
});
