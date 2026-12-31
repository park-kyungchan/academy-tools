/**
 * Tests for `rehearsal/house.ts`, `rehearsal/house-shift.ts`, `rehearsal/house-fake-ops.ts`, and `rehearsal/trial.ts`.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import type { NetworkInterfaceInfo } from "node:os";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { emptyWorld } from "../../contract/fake/edu-ops.ts";
import { HOMEWORK, OPENED, PUPIL_LIST, PUPILS, SEED, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { DAY } from "../../contract/invented/day.ts";
import { sectionStateKey } from "../../contract/keys.ts";
import type { Board, PressAnswer } from "../../contract/messages/api.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { readingDigest, startHouse, stopProc, waitForRunnerSocket } from "../house.ts";
import { dayDelta, findLeftoverDates, oldTermDates, shiftData, shiftDay, shiftWeekday } from "../house-shift.ts";
import { bareV7Store, codeOf, copyOpsOnly, engineIsHere, SOME_ONT } from "./stand-in.ts";

setDefaultTimeout(150_000);

const createdDirs: string[] = [];
const makeOut = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `ga-${prefix}-`));
  createdDirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of createdDirs) rmSync(d, { recursive: true, force: true });
});

const LOGIN = "teacher@trial.invalid";
const ORIGIN = "https://trial.invalid";
const TRIAL_DAY = "2026-12-27"; // Sunday (invented TODAY 2027-01-11 is Monday; delta = -15).
const LIVE_DAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());

function ontFn(ont: string, storeDir: string, name: string, parameters: Record<string, unknown>): unknown[] {
  const p = Bun.spawnSync([ont, "--sql-store", storeDir, "fn", name], {
    stdin: Buffer.from(JSON.stringify({ parameters })),
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy" },
  });
  const r = JSON.parse(p.stdout.toString()) as { answer?: unknown[] };
  return r.answer ?? [];
}

function ask(socket: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`http://gang-a${path}`, {
    unix: socket,
    method: body === undefined ? "GET" : "POST",
    headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  } as RequestInit);
}

test("H1 shiftData moves all dates, timestamps, keys, and weekdays with zero old-term dates left", () => {
  const delta = dayDelta(TRIAL_DAY, TODAY);
  expect(delta).toBe(-15);
  expect(shiftWeekday("mon", delta)).toBe("sun");
  expect(shiftWeekday("wed", delta)).toBe("tue");

  const oldDates = oldTermDates();
  expect(oldDates.has(TODAY)).toBe(true);

  const shiftedSeed = shiftData(SEED, delta);
  const shiftedOpened = shiftData(OPENED, delta);
  const shiftedDay = shiftData(DAY, delta);
  const shiftedWorld = shiftData(emptyWorld(), delta);

  expect(findLeftoverDates(shiftedSeed, oldDates, delta)).toEqual([]);
  expect(findLeftoverDates(shiftedOpened, oldDates, delta)).toEqual([]);
  expect(findLeftoverDates(shiftedDay, oldDates, delta)).toEqual([]);
  expect(findLeftoverDates(shiftedWorld, oldDates, delta)).toEqual([]);

  // Check fake edu-ops CLI shifts answers to TRIAL_DAY too.
  const fakeDir = makeOut("fake");
  const fakeScript = resolve(import.meta.dir, "../house-fake-ops.ts");
  const res = Bun.spawnSync([process.execPath, fakeScript, "dailyrecord", "get", PUPILS.vega.lms, "--date", TRIAL_DAY], {
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", GANG_A_FAKE_DIR: fakeDir, GANG_A_DAY: TRIAL_DAY, GANG_A_FAKE: "ok" },
  });
  expect(res.exitCode).toBe(0);
  const body = JSON.parse(res.stdout.toString()) as unknown;
  expect(JSON.stringify(body)).toContain(TRIAL_DAY);
  expect(findLeftoverDates(body, oldDates, delta)).toEqual([]);
  const world = JSON.parse(readFileSync(join(fakeDir, "world.json"), "utf8")) as unknown;
  expect(findLeftoverDates(world, oldDates, delta)).toEqual([]);
});

test.skipIf(!engineIsHere())("H2 startHouse shifts to Sunday 2026-12-27, persists two presses in sql_day_told across restart", async () => {
  // First verify the Sunday 2026-12-27 trial board shows all 6 pupils (weekdays shifted mon/wed -> sun/tue).
  const sunOut = makeOut("house-sun");
  const hSun = await startHouse({ out: sunOut, day: TRIAL_DAY, origin: ORIGIN, logins: { [LOGIN]: TEACHER } });
  try {
    const sb1 = (await (await ask(hSun.socket, `/api/board?day=${TRIAL_DAY}&part=1`)).json()) as Board;
    const sb2 = (await (await ask(hSun.socket, `/api/board?day=${TRIAL_DAY}&part=2`)).json()) as Board;
    expect(sb1.store).toBe("here");
    expect([...sb1.rows, ...sb2.rows].filter((r) => r.part === "pupil").length).toBe(6);
  } finally {
    await hSun.stop();
  }

  // On LIVE_DAY (today in Seoul), check_homework's real-clock tapped_at and judge_section's `on` land on the same day in sql_day_told.
  const out = makeOut("house");
  const h = await startHouse({ out, day: LIVE_DAY, origin: ORIGIN, logins: { [LOGIN]: TEACHER } });
  try {
    const b1 = (await (await ask(h.socket, `/api/board?day=${LIVE_DAY}&part=1`)).json()) as Board;
    const b2 = (await (await ask(h.socket, `/api/board?day=${LIVE_DAY}&part=2`)).json()) as Board;
    expect(b1.store).toBe("here");
    const pupils = [...b1.rows, ...b2.rows].filter((r) => r.part === "pupil");
    expect(pupils.length).toBe(6);

    const hwRow = b2.rows.find((r) => r.part === "homework" && r.key === HOMEWORK.altair);
    const secKey = sectionStateKey(PUPILS.deneb.key, "ZZ01|12|2");
    const secRow = b2.rows.find((r) => r.part === "section" && r.key === secKey);
    expect(hwRow).toBeDefined();
    expect(secRow).toBeDefined();

    // 1. Check homework for Altair over HTTP.
    const nowUtc = `${new Date().toISOString().slice(0, 19)}Z`;
    const hwAns = (await (
      await ask(h.socket, "/api/press", {
        do: "check_homework",
        tap: "tap-trial-hw",
        device: "pc",
        at: nowUtc,
        saw: { [`homework:${HOMEWORK.altair}`]: hwRow!.revision },
        homework: HOMEWORK.altair,
        all_done: true,
        not_done: [],
        done_percent: 100,
        grade: "4",
        blind: false,
      })
    ).json()) as PressAnswer;
    expect(hwAns.is).toBe("kept");

    // 2. Finish Altair's item 6 -> section ZZ01|21|1 so ONE pupil has BOTH in sql_day_told!
    const altairItem = b2.rows.find((r) => r.part === "item" && r.student === PUPILS.altair.key)!;
    const altairSecKey = sectionStateKey(PUPILS.altair.key, "ZZ01|21|1");
    const altairSec = b2.rows.find((r) => r.part === "section" && r.key === altairSecKey)!;
    const itemAns = (await (
      await ask(h.socket, "/api/press", {
        do: "judge_item",
        tap: "tap-trial-item",
        device: "pc",
        at: nowUtc,
        saw: { [`attempt_item:${altairItem.key}`]: altairItem.revision },
        attempt_item: altairItem.key,
        verdict: "done",
        solved_again: true,
        decided: { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "holds", check_on: "2027-01-10" },
      })
    ).json()) as PressAnswer;
    expect(itemAns.is).toBe("kept");

    const secAns = (await (
      await ask(h.socket, "/api/press", {
        do: "judge_section",
        tap: "tap-trial-sec",
        device: "pc",
        at: nowUtc,
        saw: { [`section_state:${altairSecKey}`]: altairSec.revision },
        section_state: altairSecKey,
        verdict: "done",
        on: LIVE_DAY,
        with_items: [],
        decided: { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "holds", check_on: "2027-01-10" },
      })
    ).json()) as PressAnswer;
    expect(secAns.is).toBe("kept");

    const told = ontFn(h.ont, h.storeDir, "sql_day_told", { student: PUPILS.altair.key, day: LIVE_DAY }) as { what: string; state: string; text: string }[];
    expect(told.some((r) => r.what === "check" && r.state === "checked" && r.text === "4")).toBe(true);
    expect(told.some((r) => r.what === "verdict" && r.state === "done")).toBe(true);
  } finally {
    await h.stop();
  }

  // Restart on the same `out` and verify both presses persisted!
  const h2 = await startHouse({ out, day: LIVE_DAY, origin: ORIGIN, logins: { [LOGIN]: TEACHER } });
  try {
    const toldAfter = ontFn(h2.ont, h2.storeDir, "sql_day_told", { student: PUPILS.altair.key, day: LIVE_DAY }) as { what: string; state: string; text: string }[];
    expect(toldAfter.some((r) => r.what === "check" && r.state === "checked" && r.text === "4")).toBe(true);
    expect(toldAfter.some((r) => r.what === "verdict" && r.state === "done")).toBe(true);
  } finally {
    await h2.stop();
  }
});

const INVENTED_BAR = "연습 화면 · 지어낸 학생들입니다";
const COPY_BAR = "연습 화면 · 실제 기록의 사본입니다. 여기서 누른 것은 LMS에 저장되지 않고, 인쇄되거나 발송되지 않습니다";
const TRIAL_SCRIPT = resolve(import.meta.dir, "../trial.ts");
const ONT_BIN = Bun.which("ont") ?? "/usr/local/bin/ont";

const RENAME_PUPILS = PUPIL_LIST.map((p, i) => ({
  oldKey: p.key,
  newKey: `p-991000000${i + 1}`,
  oldLms: p.lms,
  newLms: `991000000${i + 1}01`,
  oldName: p.name,
  newName: `SynthCopy${i + 1} 카피${i + 1}`,
}));
const OTHER_ALTAIR = RENAME_PUPILS.find((r) => r.oldKey === PUPILS.altair.key)!;
const OTHER_MIRA = RENAME_PUPILS.find((r) => r.oldKey === PUPILS.mira.key)!;

function renameSeedData<T>(value: T): T {
  let text = JSON.stringify(value);
  for (const r of RENAME_PUPILS) {
    text = text.replaceAll(r.oldKey, r.newKey).replaceAll(r.oldLms, r.newLms).replaceAll(r.oldName, r.newName);
  }
  return JSON.parse(text) as T;
}

function ontExec(storeDir: string, argv: string[], stdin: unknown, now?: string): Record<string, unknown> {
  const nowArgs = now ? ["--now", String(Math.floor(Date.parse(now) / 1000))] : [];
  const p = Bun.spawnSync([ONT_BIN, "--sql-store", storeDir, ...nowArgs, ...argv], {
    stdin: stdin === undefined ? null : Buffer.from(JSON.stringify(stdin)),
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy" },
  });
  const text = p.stdout.toString() || p.stderr.toString();
  return JSON.parse(text) as Record<string, unknown>;
}

/** Creates a version 7 store of the invented class under other names and numbers, dates at `day`, optional open gates. */
function makeOtherV7Store(storeDir: string, day: string, openGates = false): void {
  const delta = dayDelta(day, TODAY);
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  const uid = `uid:${process.getuid?.() ?? 0}`;
  writeFileSync(
    join(storeDir, "roles.json"),
    JSON.stringify({ principals: { [uid]: ["academy", "academy_runner", "academy_card"] } }),
    { mode: 0o600 },
  );
  const inst = ontExec(storeDir, ["schema", "install", V7_PATH], undefined);
  expect(inst["status"]).toBe("ok");
  const batches = openGates ? [...SEED, OPENED] : SEED;
  const seedTime = shiftData(SEED_TIME, delta);
  for (const batch of batches) {
    const actions = renameSeedData(shiftData(batch.actions, delta));
    const res = ontExec(
      storeDir,
      ["action", "batch"],
      {
        domain: "academy_memory",
        request_id: batch.name,
        actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })),
      },
      seedTime,
    );
    expect(res["status"]).toBe("ok");
  }
}

/** Deterministic SHA-256 digest over every file path and content under `dir`. */
function dirDigest(dir: string): string {
  const h = createHash("sha256");
  const walk = (sub: string): void => {
    const entries = readdirSync(join(dir, sub)).sort();
    for (const name of entries) {
      const rel = sub ? join(sub, name) : name;
      const full = join(dir, rel);
      const st = statSync(full);
      if (st.isDirectory()) {
        h.update(`D:${rel}\n`);
        walk(rel);
      } else {
        h.update(`F:${rel}:${st.size}\n`);
        h.update(readFileSync(full));
        h.update("\n");
      }
    }
  };
  walk("");
  return h.digest("hex");
}

function readCalls(callLog: string): { command: string; is_effect: boolean; exit: number | null; from_reading?: boolean }[] {
  if (!existsSync(callLog)) return [];
  return readFileSync(callLog, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as { command: string; is_effect: boolean; exit: number | null; from_reading?: boolean });
}

interface TrialProc {
  proc: Bun.Subprocess;
  ready: { ok: boolean; event: string; socket: string; kind: string; out: string; day: string };
  readStdout: () => Promise<string>;
  readStderr: () => Promise<string>;
  stdoutSoFar: () => string;
}

async function spawnTrial(args: string[]): Promise<TrialProc> {
  const proc = Bun.spawn([process.execPath, TRIAL_SCRIPT, ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let stdoutAll = "";
  const reader = proc.stdout.getReader();
  const dec = new TextDecoder();
  let ready: TrialProc["ready"] | null = null;
  const end = Date.now() + 30_000;
  while (Date.now() < end && !ready) {
    const { value, done } = await reader.read();
    if (done) break;
    stdoutAll += dec.decode(value, { stream: true });
    for (const line of stdoutAll.split("\n")) {
      if (line.trim().startsWith("{")) {
        const parsed = JSON.parse(line) as TrialProc["ready"];
        if (parsed.event === "ready") ready = parsed;
      }
    }
  }
  expect(ready).not.toBeNull();
  return {
    proc,
    ready: ready!,
    stdoutSoFar: () => stdoutAll,
    readStdout: async () => {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        stdoutAll += dec.decode(value, { stream: true });
      }
      return stdoutAll;
    },
    readStderr: () => new Response(proc.stderr).text(),
  };
}

function collectFilesOutsideState(outDir: string): { path: string; content: string }[] {
  const skipTop = new Set(["store", "state", "runner", "presses", "plans"]);
  const found: { path: string; content: string }[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const r = rel ? join(rel, name) : name;
      if (!rel && skipTop.has(name)) continue;
      const st = statSync(full);
      if (st.isDirectory()) walk(full, r);
      else if (st.isFile() && st.size < 2_000_000) found.push({ path: r, content: readFileSync(full, "utf8") });
    }
  };
  walk(outDir, "");
  return found;
}

test.skipIf(!engineIsHere())("H3 trial.ts puts front.ts before invented house, builds page, never prints login, stops all on SIGTERM, exits on runner death", async () => {
  const out = makeOut("trial");
  const loginsFile = join(makeOut("logins"), "logins.json");
  const secretLogin = "secret-teacher-login@tailnet.invalid";
  writeFileSync(loginsFile, JSON.stringify({ [secretLogin]: TEACHER }), { mode: 0o600 });

  // 1. Start with --fresh, check front bar + no-store + SIGTERM stops both programs and front.
  const t1 = await spawnTrial([`--out=${out}`, `--day=${TRIAL_DAY}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`, "--hours=1", "--fresh"]);
  createdDirs.push(t1.ready.out);
  expect(t1.ready.out).not.toBe(out);
  expect(t1.ready.kind).toBe("invented");
  expect(t1.stdoutSoFar()).not.toContain(secretLogin);
  expect(existsSync(join(t1.ready.out, "page", "index.html"))).toBe(true);
  expect(existsSync(join(t1.ready.out, "page", "page.js"))).toBe(true);

  const pageResp = await fetch("http://gang-a/", {
    unix: t1.ready.socket,
    headers: { "tailscale-user-login": secretLogin, origin: ORIGIN },
  } as RequestInit);
  expect(pageResp.status).toBe(200);
  expect(pageResp.headers.get("cache-control")).toBe("no-store");
  const html = await pageResp.text();
  expect(html).toContain("page.js");
  expect(html).toContain(INVENTED_BAR);
  expect(html).not.toContain(COPY_BAR);

  t1.proc.kill("SIGTERM");
  const out1 = await t1.readStdout();
  expect(await t1.proc.exited).toBe(0);
  expect(out1).toContain("signal_SIGTERM");
  expect(out1).not.toContain(secretLogin);
  expect(existsSync(t1.ready.socket)).toBe(false);
  expect(Bun.spawnSync(["pgrep", "-f", join(t1.ready.out, "service.json")]).exitCode).not.toBe(0);
  expect(Bun.spawnSync(["pgrep", "-f", join(t1.ready.out, "runner.json")]).exitCode).not.toBe(0);

  // 2. Restart and kill runner child to verify trial.ts notices and exits with runner_died.
  const t2 = await spawnTrial([`--out=${t1.ready.out}`, `--day=${TRIAL_DAY}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`, "--hours=1"]);
  expect(t2.ready.socket).toBe(t1.ready.socket);
  const runnerSettings = JSON.parse(readFileSync(join(t2.ready.out, "runner.json"), "utf8")) as { socket: string };
  expect(existsSync(runnerSettings.socket)).toBe(true);
  expect(Bun.spawnSync(["pkill", "-KILL", "-f", join(t2.ready.out, "runner.json")]).exitCode).toBe(0);

  const out2 = await t2.readStdout();
  expect(await t2.proc.exited).toBe(1);
  expect(out2).toContain("runner_died");
  expect(out2).not.toContain(secretLogin);
});

test.skipIf(!engineIsHere())("H4 trial.ts restarts over the same out without losing a press and respects --page=", async () => {
  const out = makeOut("trial-restart");
  const loginsFile = join(makeOut("logins-r"), "logins.json");
  writeFileSync(loginsFile, JSON.stringify({ [LOGIN]: TEACHER }), { mode: 0o600 });
  const customPage = makeOut("custom-page");
  writeFileSync(join(customPage, "index.html"), "<!doctype html><html><head><title>T</title></head><body><main>custom-page-marker</main></body></html>");

  const t1 = await spawnTrial([`--out=${out}`, `--day=${LIVE_DAY}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`, `--page=${customPage}`, "--hours=1"]);
  try {
    expect(existsSync(join(out, "page"))).toBe(false); // did not build when --page= was given
    const p = await fetch("http://gang-a/", { unix: t1.ready.socket, headers: { "tailscale-user-login": LOGIN, origin: ORIGIN } } as RequestInit);
    expect(p.status).toBe(200);
    const body = await p.text();
    expect(body).toContain("custom-page-marker");
    expect(body).toContain(INVENTED_BAR);

    const b2 = (await (await ask(t1.ready.socket, `/api/board?day=${LIVE_DAY}&part=2`)).json()) as Board;
    const hwRow = b2.rows.find((r) => r.part === "homework" && r.key === HOMEWORK.altair)!;
    const nowUtc = `${new Date().toISOString().slice(0, 19)}Z`;
    const ans = (await (await ask(t1.ready.socket, "/api/press", {
      do: "check_homework",
      tap: "tap-trial-persist-hw",
      device: "pc",
      at: nowUtc,
      saw: { [`homework:${HOMEWORK.altair}`]: hwRow.revision },
      homework: HOMEWORK.altair,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    })).json()) as PressAnswer;
    expect(ans.is).toBe("kept");
  } finally {
    t1.proc.kill("SIGTERM");
    await t1.readStdout();
    expect(await t1.proc.exited).toBe(0);
  }

  const t2 = await spawnTrial([`--out=${out}`, `--day=${LIVE_DAY}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`, `--page=${customPage}`, "--hours=1"]);
  try {
    const told = ontFn(ONT_BIN, join(out, "store"), "sql_day_told", { student: PUPILS.altair.key, day: LIVE_DAY }) as { what: string; state: string; text: string }[];
    expect(told.some((r) => r.what === "check" && r.state === "checked" && r.text === "4")).toBe(true);
  } finally {
    t2.proc.kill("SIGTERM");
    await t2.readStdout();
    expect(await t2.proc.exited).toBe(0);
  }
});

test.skipIf(!engineIsHere())("H5 startHouse with store copies v7 store unchanged (no shift, no invented pupil, gates intact), persists two presses, leaves source digest unchanged", async () => {
  const srcStore = makeOut("src-store-h5");
  makeOtherV7Store(srcStore, LIVE_DAY, false); // gates locked as in store
  const beforeDigest = dirDigest(srcStore);

  const out = makeOut("copy-h5");
  const h = await startHouse({
    out,
    store: srcStore,
    day: LIVE_DAY,
    origin: ORIGIN,
    logins: { [LOGIN]: TEACHER },
    guards: { liveRoots: [], realEduOpsPaths: [] },
  });
  try {
    expect(h.kind).toBe("copy");
    expect(h.deltaDays).toBe(0);
    expect(dirDigest(srcStore)).toBe(beforeDigest); // during

    const b1 = (await (await ask(h.socket, `/api/board?day=${LIVE_DAY}&part=1`)).json()) as Board;
    const b2 = (await (await ask(h.socket, `/api/board?day=${LIVE_DAY}&part=2`)).json()) as Board;
    const pupils = [...b1.rows, ...b2.rows].filter((r) => r.part === "pupil");
    expect(pupils.length).toBe(6);
    expect(pupils.some((p) => p.key === OTHER_ALTAIR.newKey)).toBe(true);
    expect(pupils.some((p) => p.key === PUPILS.altair.key)).toBe(false); // no invented pupil added

    // Gates remain locked as in the source store.
    const gates = ontFn(h.ont, h.storeDir, "sql_gates", {}) as { kind: string; state: string }[];
    expect(gates.every((g) => g.state !== "open")).toBe(true);

    // Two presses for one renamed pupil land in sql_day_told.
    const hwRow = b2.rows.find((r) => r.part === "homework" && r.key === HOMEWORK.altair)!;
    const altairItem = b2.rows.find((r) => r.part === "item" && r.student === OTHER_ALTAIR.newKey)!;
    const altairSecKey = sectionStateKey(OTHER_ALTAIR.newKey, "ZZ01|21|1");
    const altairSec = b2.rows.find((r) => r.part === "section" && r.key === altairSecKey)!;
    const nowUtc = `${new Date().toISOString().slice(0, 19)}Z`;

    expect(((await (await ask(h.socket, "/api/press", {
      do: "check_homework",
      tap: "tap-copy-hw",
      device: "pc",
      at: nowUtc,
      saw: { [`homework:${HOMEWORK.altair}`]: hwRow.revision },
      homework: HOMEWORK.altair,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    })).json()) as PressAnswer).is).toBe("kept");

    expect(((await (await ask(h.socket, "/api/press", {
      do: "judge_item",
      tap: "tap-copy-item",
      device: "pc",
      at: nowUtc,
      saw: { [`attempt_item:${altairItem.key}`]: altairItem.revision },
      attempt_item: altairItem.key,
      verdict: "done",
      solved_again: true,
      decided: { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "holds", check_on: LIVE_DAY },
    })).json()) as PressAnswer).is).toBe("kept");

    expect(((await (await ask(h.socket, "/api/press", {
      do: "judge_section",
      tap: "tap-copy-sec",
      device: "pc",
      at: nowUtc,
      saw: { [`section_state:${altairSecKey}`]: altairSec.revision },
      section_state: altairSecKey,
      verdict: "done",
      on: LIVE_DAY,
      with_items: [],
      decided: { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "holds", check_on: LIVE_DAY },
    })).json()) as PressAnswer).is).toBe("kept");

    const told = ontFn(h.ont, h.storeDir, "sql_day_told", { student: OTHER_ALTAIR.newKey, day: LIVE_DAY }) as { what: string; state: string; text: string }[];
    expect(told.some((r) => r.what === "check" && r.state === "checked" && r.text === "4")).toBe(true);
    expect(told.some((r) => r.what === "verdict" && r.state === "done")).toBe(true);
  } finally {
    await h.stop();
  }
  expect(dirDigest(srcStore)).toBe(beforeDigest); // after
});

for (const running of [false, true]) test.skipIf(running && !engineIsHere())(`H6 copy false edu-ops answers LMS away, honors readings only for reads, and catches save/print/message${running ? ", also what a running house asks of it" : ""}`, async () => {
  const srcStore = makeOut("src-store-h6");
  if (running) makeOtherV7Store(srcStore, LIVE_DAY, true); // gates open as they stand in this copy store
  else bareV7Store(srcStore);
  const beforeDigest = dirDigest(srcStore);

  const readingsDir = makeOut("readings-h6");
  const readArgv = ["dailyrecord", "get", OTHER_ALTAIR.newLms, `--date=${LIVE_DAY}`, "--for-write"];
  const readAnswer = JSON.stringify({ ok: true, status: "ok", command: "dailyrecord get", data: { marker: "from_reading_file" } });
  writeFileSync(join(readingsDir, readingDigest(readArgv)), readAnswer, { mode: 0o600 });

  // Plant reading files for write calls too — false edu-ops must NEVER serve them!
  const writeArgvs = [
    ["dailyrecord", "apply", "--plan=/tmp/p.json", `--approve=${"a".repeat(64)}`],
    ["print", "apply", "--plan=/tmp/p.json", `--approve=${"b".repeat(64)}`],
    ["alimtalk", "send", "--plan=/tmp/p.json", `--approve=${"c".repeat(64)}`],
    ["dailyrecord", "reconcile", "--plan=/tmp/p.json", "--resolve=progress", "--teacher-confirmed=persisted", `--approve=${"d".repeat(64)}`],
    ["alimtalk", "reconcile", `--date=${LIVE_DAY}`, "--abandon=attempt-12345678", `--approve=${"e".repeat(64)}`],
    ["item-bank", "find", "--type=1", "--fill", "--fill-limit=50"],
  ];
  for (const argv of writeArgvs) {
    writeFileSync(join(readingsDir, readingDigest(argv)), JSON.stringify({ ok: true, status: "ok", leaked: true }), { mode: 0o600 });
  }

  const out = makeOut("copy-h6");
  const options = {
    out,
    store: srcStore,
    readings: readingsDir,
    day: LIVE_DAY,
    origin: ORIGIN,
    logins: { [LOGIN]: TEACHER },
    guards: { liveRoots: [], realEduOpsPaths: [] },
  };
  const h = running ? await startHouse(options) : null;
  try {
    const fakeBin = h ? (JSON.parse(readFileSync(h.runnerSettingsPath, "utf8")) as { edu_ops: string }) : await copyOpsOnly(options);

    // 1. Unknown pupil read without reading file -> contract "LMS is away" (exit 3, unavailable, academy_transport_failed).
    const miss = Bun.spawnSync([fakeBin.edu_ops, "dailyrecord", "get", "999999999999", `--date=${LIVE_DAY}`, "--for-write"]);
    expect(miss.exitCode).toBe(3);
    const missJson = JSON.parse(miss.stdout.toString()) as { ok: boolean; status: string; reasonCode: string };
    expect(missJson).toMatchObject({ ok: false, status: "unavailable", reasonCode: "academy_transport_failed" });

    // 2. Read matching readingDigest -> given out unchanged, exit 0.
    const hit = Bun.spawnSync([fakeBin.edu_ops, ...readArgv]);
    expect(hit.exitCode).toBe(0);
    expect(hit.stdout.toString()).toBe(readAnswer);

    // 3. Every write call ignores readingsDir and answers LMS away (exit 3).
    for (const argv of writeArgvs) {
      const w = Bun.spawnSync([fakeBin.edu_ops, ...argv]);
      expect(w.exitCode).toBe(3);
      const wj = JSON.parse(w.stdout.toString()) as { ok: boolean; status: string; reasonCode: string };
      expect(wj).toMatchObject({ ok: false, status: "unavailable", reasonCode: "academy_transport_failed" });
    }

    if (!h) return;

    // 4. Ask for a save (daily_record), a print (print), and a message (alimtalk) through HTTP -> all reach false edu-ops and nowhere else, and wait for LMS.
    const viewJob = async (kind: string, input: object, edits: object = {}): Promise<{ code?: string; press?: unknown; view?: { pages: unknown[]; presses?: { off?: string }[] } }> => {
      const end = Date.now() + 25_000;
      while (Date.now() < end) {
        const resp = await ask(h.socket, `/api/job/${kind}`, { input, edits, size: "pc" });
        const body = (await resp.json()) as { code?: string; press?: unknown; view?: { pages: unknown[]; presses?: { off?: string }[] } };
        if (body.code !== "reading") return body;
        await Bun.sleep(60);
      }
      throw new Error(`job_${kind}_stayed_reading`);
    };

    const callsBefore = readCalls(h.callLog).length;
    const recView = await viewJob("daily_record", { student: OTHER_MIRA.newKey, lms: OTHER_MIRA.newLms, day: LIVE_DAY, first_day: false });
    const printView = await viewJob("print", { subject: OTHER_MIRA.newKey, student: OTHER_MIRA.newKey, day: LIVE_DAY, thing: "p-copy-paper-1", paper: "p-copy-paper-1", papers: ["p-copy-paper-1"] }, { printer: "p-0a1b2c3d" });
    const msgView = await viewJob("alimtalk", { student: OTHER_MIRA.newKey, lms: OTHER_MIRA.newLms, day: LIVE_DAY, sittings: [] });

    // Without readings for these calls, daily_record / alimtalk report academy_transport_failed; print disables its button (printer_missing/file_missing).
    expect(recView.code).toBe("academy_transport_failed");
    expect(msgView.code).toBe("academy_transport_failed");
    expect(printView.view?.presses?.[0]?.off).toBeTruthy();

    const newCalls = readCalls(h.callLog).slice(callsBefore);
    expect(newCalls.some((c) => c.command === "dailyrecord get" && c.exit === 3 && c.from_reading === false)).toBe(true);
    expect(newCalls.some((c) => c.command === "print printers" && c.exit === 3 && c.from_reading === false)).toBe(true);
    // Nothing in world.json holds invented pupils or recorded effects.
    const worldText = readFileSync(h.worldFile, "utf8");
    expect(worldText).not.toContain(PUPILS.vega.name);
    expect(worldText).not.toContain(OTHER_ALTAIR.newName);
    // The copy-mode false edu-ops itself never writes any world entries.
    expect((JSON.parse(worldText) as { done: unknown[]; attempts: unknown[] }).done).toEqual([]);
    expect((JSON.parse(worldText) as { done: unknown[]; attempts: unknown[] }).attempts).toEqual([]);
  } finally {
    await h?.stop();
  }
  expect(dirDigest(srcStore)).toBe(beforeDigest);
});

test("house refuses readings with asIf unless unwritten.json exists and names the same day (readings_not_unwritten)", async () => {
  const srcStore = makeOut("src-unwritten-guard");
  if (engineIsHere()) makeOtherV7Store(srcStore, LIVE_DAY, false); else bareV7Store(srcStore);
  const asIf = shiftDay(LIVE_DAY, -2);
  const otherDay = shiftDay(LIVE_DAY, -3);
  const readingsDir = makeOut("readings-unwritten-guard");

  const expectCode = async (want: string): Promise<void> => {
    let got = "";
    try {
      const started = await startHouse({
        out: makeOut("out-unwritten-guard"),
        store: srcStore,
        readings: readingsDir,
        day: asIf,
        asIf,
        origin: ORIGIN,
        logins: { [LOGIN]: TEACHER },
        guards: { liveRoots: [], realEduOpsPaths: [] },
      });
      await started.stop();
    } catch (e) {
      got = (e as { code?: string }).code ?? "";
    }
    expect(got).toBe(want);
  };

  // 1. Missing unwritten.json -> refused.
  await expectCode("readings_not_unwritten");

  // 2. Wrong as_if day in unwritten.json -> refused.
  writeFileSync(join(readingsDir, "unwritten.json"), JSON.stringify({ as_if: otherDay, changed: 1 }), { mode: 0o600 });
  await expectCode("readings_not_unwritten");

  // 3. Matching as_if day in unwritten.json -> starts cleanly.
  writeFileSync(join(readingsDir, "unwritten.json"), JSON.stringify({ as_if: asIf, changed: 1 }), { mode: 0o600 });
  const options = {
    out: makeOut("out-unwritten-ok"),
    store: srcStore,
    readings: readingsDir,
    day: asIf,
    asIf,
    origin: ORIGIN,
    logins: { [LOGIN]: TEACHER },
    guards: { liveRoots: [], realEduOpsPaths: [] },
  };
  if (!engineIsHere()) { await copyOpsOnly(options); return; } // past this gate, and refused only at the last one
  const h = await startHouse(options);
  try {
    expect(h.asIf).toBe(asIf);
  } finally {
    await h.stop();
  }
});

test("H7 preflight refuses live paths (incl. symlinks), readable live dirs, reachable real edu-ops, and non-lo network with ok:false exit 2", async () => {
  const scratchRoot = makeOut("root");
  const prevRoot = process.env["GANG_A_ROOT"];
  process.env["GANG_A_ROOT"] = scratchRoot;
  try {
    const liveDirs = [
      join(scratchRoot, "var/lib/ontology-platform"),
      join(scratchRoot, "var/lib/gang-a"),
      join(scratchRoot, "var/lib/academy-read"),
      join(scratchRoot, "etc"),
      join(scratchRoot, "opt"),
    ];
    for (const d of liveDirs) mkdirSync(d, { recursive: true, mode: 0o700 });

    const validStore = makeOut("valid-store-h7");
    bareV7Store(validStore);
    const loginsFile = join(makeOut("logins-h7"), "logins.json");
    writeFileSync(loginsFile, JSON.stringify({ [LOGIN]: TEACHER }), { mode: 0o600 });

    // 1. out and store below each forbidden directory, also through a symlink.
    const linkDir = makeOut("links");
    for (let i = 0; i < liveDirs.length; i++) {
      const target = liveDirs[i]!;
      const sym = join(linkDir, `sym-${i}`);
      symlinkSync(target, sym);

      for (const badOut of [join(target, "sub-out"), join(sym, "sub-out")]) {
        const res = Bun.spawnSync([process.execPath, TRIAL_SCRIPT, `--out=${badOut}`, `--day=${LIVE_DAY}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`], {
          env: { ...process.env, GANG_A_ROOT: scratchRoot },
        });
        expect(res.exitCode).toBe(2);
        const line = JSON.parse(res.stdout.toString().trim()) as { ok: boolean; value: string };
        expect(line.ok).toBe(false);
        expect(line.value).toBe("live_path_refused");
      }

      for (const badStore of [join(target, "sub-store"), join(sym, "sub-store")]) {
        const res = Bun.spawnSync([process.execPath, TRIAL_SCRIPT, `--out=${makeOut("ok-out")}`, `--store=${badStore}`, `--day=${LIVE_DAY}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`], {
          env: { ...process.env, GANG_A_ROOT: scratchRoot },
        });
        expect(res.exitCode).toBe(2);
        const line = JSON.parse(res.stdout.toString().trim()) as { ok: boolean; value: string };
        expect(line.ok).toBe(false);
        expect(line.value).toBe("live_path_refused");
      }
    }

    // 2. One of those directories readable at all.
    let errCode = "";
    try {
      await startHouse({
        out: makeOut("refuse-read"),
        store: validStore,
        day: LIVE_DAY,
        origin: ORIGIN,
        logins: { [LOGIN]: TEACHER },
        guards: { liveRoots: [liveDirs[0]!], realEduOpsPaths: [] },
      });
    } catch (e) {
      errCode = (e as { code?: string }).code ?? "";
    }
    expect(errCode).toBe("live_dir_readable");

    // 3. Real edu-ops within reach.
    const realOps = join(makeOut("real-ops"), "edu-ops");
    writeFileSync(realOps, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    errCode = "";
    try {
      await startHouse({
        out: makeOut("refuse-ops"),
        store: validStore,
        day: LIVE_DAY,
        origin: ORIGIN,
        logins: { [LOGIN]: TEACHER },
        guards: { liveRoots: [], realEduOpsPaths: [realOps] },
      });
    } catch (e) {
      errCode = (e as { code?: string }).code ?? "";
    }
    expect(errCode).toBe("real_edu_ops_reachable");

    // 4. Network interface other than lo.
    errCode = await codeOf(() => startHouse({
      out: makeOut("refuse-net"),
      store: validStore,
      day: LIVE_DAY,
      origin: ORIGIN,
      logins: { [LOGIN]: TEACHER },
      guards: { ...SOME_ONT, liveRoots: [], realEduOpsPaths: [], interfaces: { lo: [], eth0: [] as NetworkInterfaceInfo[] } },
    }));
    expect(errCode).toBe("network_not_isolated");

    // 5. trial.ts refuses empty --store= with exit 2.
    const emptyStore = Bun.spawnSync([process.execPath, TRIAL_SCRIPT, `--out=${makeOut("empty-store")}`, "--store=", `--day=${LIVE_DAY}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`], {
      env: { ...process.env, GANG_A_ROOT: scratchRoot },
    });
    expect(emptyStore.exitCode).toBe(2);
    expect((JSON.parse(emptyStore.stdout.toString().trim()) as { ok: boolean }).ok).toBe(false);
  } finally {
    if (prevRoot === undefined) delete process.env["GANG_A_ROOT"];
    else process.env["GANG_A_ROOT"] = prevRoot;
  }
});

test.skipIf(!engineIsHere())("H8 front bar says copy for copy house, and planted throw inside a press leaks nothing from the store", async () => {
  // 1. Verify copy bar through front.ts against a copy house.
  const srcStore = makeOut("src-store-h8");
  makeOtherV7Store(srcStore, LIVE_DAY, false);
  const out = makeOut("copy-h8");
  const { startFront } = await import("../front.ts");
  const pageDir = makeOut("page-h8");
  writeFileSync(join(pageDir, "index.html"), "<!doctype html><html><head><title>G</title></head><body><main>ok</main></body></html>");

  // Fake ont wrapper that throws a secret pupil name/key/lms number on a specific press (`log` or `action batch`).
  const wrapDir = makeOut("ont-wrap");
  const ontWrap = join(wrapDir, "ont");
  writeFileSync(
    ontWrap,
    `#!/bin/sh
if [ "$1" = "--sql-store" ] && [ "$3" = "log" ]; then
  printf '{"status":"error","code":"leaked:${OTHER_ALTAIR.newName}:${OTHER_ALTAIR.newKey}:${OTHER_ALTAIR.newLms}"}\\n'
  exit 2
fi
exec ${JSON.stringify(ONT_BIN)} "$@"
`,
    { mode: 0o700 },
  );

  const h = await startHouse({
    out,
    store: srcStore,
    day: LIVE_DAY,
    origin: ORIGIN,
    logins: { [LOGIN]: TEACHER },
    page: pageDir,
    guards: { liveRoots: [], realEduOpsPaths: [] },
  });
  const frontSock = join(out, "f");
  const front = await startFront({ socket: frontSock, service: h.socket, kind: h.kind, other: "https://invented.trial.invalid/" });
  try {
    expect(h.kind).toBe("copy");
    const pageResp = await fetch("http://gang-a/", { unix: frontSock, headers: { "tailscale-user-login": LOGIN, origin: ORIGIN } } as RequestInit);
    expect(pageResp.status).toBe(200);
    const html = await pageResp.text();
    expect(html).toContain(COPY_BAR);
    expect(html).toContain("https://invented.trial.invalid/");
    expect(html).not.toContain(INVENTED_BAR);
  } finally {
    await front.stop();
    await h.stop();
  }

  // 2. Plant a throw inside a press on a fresh copy house using ontWrap so service.ts hits console.error with secret text.
  const outLeak = makeOut("copy-leak");
  const prevOnt = process.env["PATH"];
  process.env["PATH"] = `${wrapDir}:${prevOnt ?? "/usr/bin:/bin"}`;
  let hLeak: Awaited<ReturnType<typeof startHouse>> | undefined;
  try {
    hLeak = await startHouse({
      out: outLeak,
      store: srcStore,
      day: LIVE_DAY,
      origin: ORIGIN,
      logins: { [LOGIN]: TEACHER },
      page: pageDir,
      guards: { liveRoots: [], realEduOpsPaths: [] },
    });
    const r = await ask(hLeak.socket, "/api/press", {
      do: "check_homework",
      tap: "tap-leak-throw",
      device: "pc",
      at: `${new Date().toISOString().slice(0, 19)}Z`,
      saw: {},
      homework: HOMEWORK.altair,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    });
    // Either 500 (throw caught by service.ts) or error status — what matters is zero leak!
    expect(await r.text()).not.toContain(OTHER_ALTAIR.newName);
  } finally {
    process.env["PATH"] = prevOnt;
    if (hLeak) await hLeak.stop();
  }

  const secrets = [OTHER_ALTAIR.newName, OTHER_ALTAIR.newKey, OTHER_ALTAIR.newLms];
  for (const f of collectFilesOutsideState(outLeak)) {
    for (const s of secrets) {
      expect({ file: f.path, leaked: f.content.includes(s) }).toEqual({ file: f.path, leaked: false });
    }
  }
});

test("F6 house --ask validates copy-only, permissions, forbidden roots, writes q/<id>.json, serves fresh a/<id>.json, prefers readings, ignores --out/--fill, skips missed.jsonl", async () => {
  const srcStore = makeOut("src-store-f6");
  bareV7Store(srcStore);
  const loginsFile = join(makeOut("logins-f6"), "logins.json");
  writeFileSync(loginsFile, JSON.stringify({ [LOGIN]: TEACHER }), { mode: 0o600 });

  const askDir = makeOut("ask-f6");
  // mkdtempSync creates 0700; make sure explicitly.
  const { chmodSync } = await import("node:fs");
  chmodSync(askDir, 0o700);

  // 1. Invented house refuses ask (ask_only_copy).
  let errCode = "";
  try {
    const bad = await startHouse({
      out: makeOut("inv-ask"),
      day: LIVE_DAY,
      origin: ORIGIN,
      logins: { [LOGIN]: TEACHER },
      ask: askDir,
    });
    await bad.stop();
  } catch (e) {
    errCode = (e as { code?: string }).code ?? "";
  }
  expect(errCode).toBe("ask_only_copy");

  // 1b. trial.ts refuses --ask without --store (ask_only_copy, exit 2).
  const trialRefused = Bun.spawnSync([
    process.execPath,
    TRIAL_SCRIPT,
    `--out=${makeOut("trial-inv-ask")}`,
    `--day=${LIVE_DAY}`,
    `--origin=${ORIGIN}`,
    `--logins=${loginsFile}`,
    `--ask=${askDir}`,
  ]);
  expect(trialRefused.exitCode).toBe(2);
  expect((JSON.parse(trialRefused.stdout.toString().trim()) as { value: string }).value).toBe("ask_only_copy");

  // 2. Non-0700 ask dir is refused.
  const looseAsk = makeOut("ask-loose");
  chmodSync(looseAsk, 0o755);
  errCode = "";
  try {
    const bad = await startHouse({
      out: makeOut("copy-loose-ask"),
      store: srcStore,
      day: LIVE_DAY,
      origin: ORIGIN,
      logins: { [LOGIN]: TEACHER },
      ask: looseAsk,
      guards: { liveRoots: [], realEduOpsPaths: [] },
    });
    await bad.stop();
  } catch (e) {
    errCode = (e as { code?: string }).code ?? "";
  }
  expect(errCode).toBe("ask_dir_not_private");

  // 3. Ask dir below forbidden root (also via symlink) is refused.
  const scratchRoot = makeOut("ask-root");
  const prevRoot = process.env["GANG_A_ROOT"];
  process.env["GANG_A_ROOT"] = scratchRoot;
  try {
    const badRoot = join(scratchRoot, "var/lib/gang-a");
    mkdirSync(badRoot, { recursive: true, mode: 0o700 });
    const badAsk = join(badRoot, "ask");
    mkdirSync(badAsk, { recursive: true, mode: 0o700 });
    const symAsk = join(makeOut("ask-sym"), "link");
    symlinkSync(badAsk, symAsk);

    for (const p of [badAsk, symAsk]) {
      errCode = "";
      try {
        const bad = await startHouse({
          out: makeOut("copy-bad-ask"),
          store: srcStore,
          day: LIVE_DAY,
          origin: ORIGIN,
          logins: { [LOGIN]: TEACHER },
          ask: p,
          guards: { liveRoots: [], realEduOpsPaths: [] },
        });
        await bad.stop();
      } catch (e) {
        errCode = (e as { code?: string }).code ?? "";
      }
      expect(errCode).toBe("live_path_refused");
    }
  } finally {
    if (prevRoot === undefined) delete process.env["GANG_A_ROOT"];
    else process.env["GANG_A_ROOT"] = prevRoot;
  }

  // 4. Functional tests with a copy house and readings dir.
  const readingsDir = makeOut("readings-f6");
  const notesDir = makeOut("notes-f6");
  const notes1 = join(notesDir, "notes1.txt");
  const notes2 = join(notesDir, "notes2.txt");
  const mem1 = join(notesDir, "mem1.json");
  const notesText1 = "[progress]\n- test line 1\n";
  const notesText2 = "[progress]\n- test line 2\n";
  const memText1 = JSON.stringify({ lesson_date: LIVE_DAY, due_notices: [] });
  writeFileSync(notes1, notesText1, { mode: 0o600 });
  writeFileSync(notes2, notesText2, { mode: 0o600 });
  writeFileSync(mem1, memText1, { mode: 0o600 });

  // Stored reading for notes1 wins over ask.
  const readingArgv = ["dailyrecord", "draft", OTHER_ALTAIR.newLms, `--date=${LIVE_DAY}`, `--teacher-notes=${notes1}`];
  const readingAnswer = JSON.stringify({ ok: true, status: "ok", command: "dailyrecord draft", data: { marker: "from_reading_f6" } });
  writeFileSync(join(readingsDir, readingDigest(readingArgv)), readingAnswer, { mode: 0o600 });

  const out = makeOut("copy-f6");
  const fakeBin = await copyOpsOnly({
    out,
    store: srcStore,
    readings: readingsDir,
    ask: askDir,
    day: LIVE_DAY,
    origin: ORIGIN,
    logins: { [LOGIN]: TEACHER },
    guards: { liveRoots: [], realEduOpsPaths: [] },
  });
  {
    // 4a. Stored reading wins and writes nothing to ask/q.
    const rHit = Bun.spawnSync([fakeBin.edu_ops, ...readingArgv]);
    expect(rHit.exitCode).toBe(0);
    expect(rHit.stdout.toString()).toBe(readingAnswer);
    expect(readdirSync(join(askDir, "q")).length).toBe(0);

    // 4b. Draft with --out, --fill, or extra flag NEVER touches ask/q or missed.jsonl.
    const disallowedArgvs = [
      ["dailyrecord", "draft", OTHER_ALTAIR.newLms, `--date=${LIVE_DAY}`, `--teacher-notes=${notes2}`, `--out=${join(notesDir, "plan.json")}`],
      ["dailyrecord", "draft", OTHER_ALTAIR.newLms, `--date=${LIVE_DAY}`, `--teacher-notes=${notes2}`, "--fill"],
      ["dailyrecord", "draft", OTHER_ALTAIR.newLms, `--date=${LIVE_DAY}`, `--teacher-notes=${notes2}`, "--extra=1"],
    ];
    for (const argv of disallowedArgvs) {
      const res = Bun.spawnSync([fakeBin.edu_ops, ...argv]);
      expect(res.exitCode).toBe(3);
    }
    expect(readdirSync(join(askDir, "q")).length).toBe(0);
    expect(existsSync(fakeBin.missedFile)).toBe(false);

    // 4c. Pre-existing fresh answer (< 10 min) is served at once without waiting.
    const expectedId = createHash("sha256")
      .update(JSON.stringify({ pupil: OTHER_ALTAIR.newLms, date: LIVE_DAY, notes: notesText2, memory_due: memText1 }))
      .digest("hex");
    const cachedStdout = JSON.stringify({ ok: true, status: "ok", command: "dailyrecord draft", data: { marker: "cached_answer" } }) + "\n";
    writeFileSync(join(askDir, "a", `${expectedId}.json`), JSON.stringify({ id: expectedId, exit: 0, stdout: cachedStdout }), { mode: 0o600 });
    const t0 = Date.now();
    const cachedRes = Bun.spawnSync([
      fakeBin.edu_ops,
      "dailyrecord",
      "draft",
      OTHER_ALTAIR.newLms,
      `--date=${LIVE_DAY}`,
      `--teacher-notes=${notes2}`,
      `--memory-due=${mem1}`,
    ]);
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(cachedRes.exitCode).toBe(0);
    expect(cachedRes.stdout.toString()).toBe(cachedStdout);

    // 4d. Stale answer (>= 10 min) is NOT served at once; house removes it, writes q/<id>.json, waits for a fresh a/<id>.json, serves it.
    const notes3 = join(notesDir, "notes3.txt");
    const notesText3 = "[progress]\n- test line 3\n";
    writeFileSync(notes3, notesText3, { mode: 0o600 });
    const liveId = createHash("sha256")
      .update(JSON.stringify({ pupil: OTHER_ALTAIR.newLms, date: LIVE_DAY, notes: notesText3, memory_due: null }))
      .digest("hex");
    const aPath = join(askDir, "a", `${liveId}.json`);
    const staleStdout = JSON.stringify({ ok: true, status: "ok", command: "dailyrecord draft", data: { marker: "stale_answer" } }) + "\n";
    writeFileSync(aPath, JSON.stringify({ id: liveId, exit: 0, stdout: staleStdout }), { mode: 0o600 });
    const elevenMinAgo = new Date(Date.now() - 11 * 60_000);
    Bun.spawnSync(["touch", "-d", elevenMinAgo.toISOString(), aPath]);
    const liveStdout = JSON.stringify({ ok: true, status: "ok", command: "dailyrecord draft", data: { marker: "live_answer" } }) + "\n";

    const proc = Bun.spawn([
      fakeBin.edu_ops,
      "dailyrecord",
      "draft",
      OTHER_ALTAIR.newLms,
      `--date=${LIVE_DAY}`,
      `--teacher-notes=${notes3}`,
    ], { stdout: "pipe", stderr: "pipe" });

    const qPath = join(askDir, "q", `${liveId}.json`);
    const qEnd = Date.now() + 10_000;
    while (!existsSync(qPath) && Date.now() < qEnd) await Bun.sleep(50);
    expect(existsSync(qPath)).toBe(true);
    expect(statSync(qPath).mode & 0o777).toBe(0o600);
    const qBody = JSON.parse(readFileSync(qPath, "utf8")) as Record<string, unknown>;
    expect(qBody).toEqual({
      id: liveId,
      pupil: OTHER_ALTAIR.newLms,
      date: LIVE_DAY,
      notes: notesText3,
      memory_due: null,
    });

    // Write fresh answer and confirm child returns it (not the stale one).
    writeFileSync(aPath, JSON.stringify({ id: liveId, exit: 0, stdout: liveStdout }), { mode: 0o600 });
    const outText = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(outText).toBe(liveStdout);
    expect(existsSync(fakeBin.missedFile)).toBe(false);
  }
});

test("house-fake-ops draft-for-save=busy refuses only dailyrecord draft with --out=", () => {
  const fakeDir = makeOut("fake-draft-for-save");
  const fakeScript = resolve(import.meta.dir, "../house-fake-ops.ts");
  const notesPath = join(fakeDir, "notes.txt");
  const planPath = join(fakeDir, "plan.json");
  writeFileSync(notesPath, "[progress]\n- test line\n", { mode: 0o600 });
  const run = (mode: string, args: string[]) =>
    Bun.spawnSync([process.execPath, fakeScript, ...args], {
      env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", GANG_A_FAKE_DIR: fakeDir, GANG_A_DAY: TRIAL_DAY, GANG_A_FAKE: mode },
    });

  const viewDraft = run("draft-for-save=busy", ["dailyrecord", "draft", PUPILS.vega.lms, `--date=${TRIAL_DAY}`, `--teacher-notes=${notesPath}`]);
  expect(viewDraft.exitCode).toBe(0);
  expect((JSON.parse(viewDraft.stdout.toString()) as { ok?: boolean }).ok).toBe(true);

  const saveDraft = run("draft-for-save=busy", ["dailyrecord", "draft", PUPILS.vega.lms, `--date=${TRIAL_DAY}`, `--teacher-notes=${notesPath}`, `--out=${planPath}`]);
  expect(saveDraft.exitCode).toBe(3);
  expect((JSON.parse(saveDraft.stdout.toString()) as { reasonCode?: string }).reasonCode).toBe("owner_account_busy");
  expect(existsSync(planPath)).toBe(false);

  const getRes = run("draft-for-save=busy", ["dailyrecord", "get", PUPILS.vega.lms, `--date=${TRIAL_DAY}`]);
  expect(getRes.exitCode).toBe(0);
  expect((JSON.parse(getRes.stdout.toString()) as { ok?: boolean }).ok).toBe(true);

  const okDraft = run("ok", ["dailyrecord", "draft", PUPILS.vega.lms, `--date=${TRIAL_DAY}`, `--teacher-notes=${notesPath}`, `--out=${planPath}`]);
  expect(okDraft.exitCode).toBe(0);
  const planSha = (JSON.parse(okDraft.stdout.toString()) as { data?: { planSha256?: string } }).data?.planSha256 ?? "";
  expect(planSha).toMatch(/^[0-9a-f]{64}$/);

  const applyBusy = run("draft-for-save=busy,dailyrecord apply=busy", ["dailyrecord", "apply", `--plan=${planPath}`, `--approve=${planSha}`]);
  expect(applyBusy.exitCode).toBe(3);
  expect((JSON.parse(applyBusy.stdout.toString()) as { reasonCode?: string }).reasonCode).toBe("owner_account_busy");
});

test("waitForRunnerSocket ignores a stale Unix socket file until a live server listens", async () => {
  const dir = makeOut("stale-sock");
  const sock = join(dir, "r");
  const staleServer = Bun.spawn(
    [process.execPath, "-e", `Bun.serve({ unix: ${JSON.stringify(sock)}, fetch: () => new Response("ok") }); process.stdout.write("r"); setInterval(() => {}, 1000);`],
    { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
  );
  const reader = staleServer.stdout.getReader();
  await reader.read();
  reader.releaseLock();
  staleServer.kill("SIGKILL");
  await staleServer.exited;
  expect(existsSync(sock)).toBe(true);

  let err = "";
  try { await waitForRunnerSocket(sock, 250); } catch (e) { err = e instanceof Error ? e.message : String(e); }
  expect(err).toBe("runner_socket_timeout");

  let live: { stop(force?: boolean): Promise<void> } | undefined;
  const t0 = Date.now();
  const starter = setTimeout(() => {
    rmSync(sock, { force: true });
    live = Bun.serve({ unix: sock, fetch: () => new Response("ok") });
  }, 120);
  try {
    await waitForRunnerSocket(sock, 2_000);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(80);
  } finally {
    clearTimeout(starter);
    await live?.stop(true);
    rmSync(sock, { force: true });
  }
});

test("stopProc writes one stderr line only when wait escalates to SIGKILL", async () => {
  const spawnReady = async (script: string): Promise<Bun.Subprocess> => {
    const p = Bun.spawn([process.execPath, "-e", script], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const reader = p.stdout.getReader();
    await reader.read();
    reader.releaseLock();
    return p;
  };
  const lines: string[] = [];
  const origWrite = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }) as typeof process.stderr.write;
  try {
    const ignored = await spawnReady('process.on("SIGTERM", () => {}); process.stdout.write("r"); setInterval(() => {}, 1000);');
    await stopProc(ignored, "SIGTERM", 150, "runner");
    expect(ignored.signalCode).toBe("SIGKILL");
    expect(lines.length).toBe(1);
    expect(lines[0]).toContain("runner");
    expect(lines[0]).toMatch(/\d+ms/);

    lines.length = 0;
    const polite = await spawnReady('process.on("SIGTERM", () => process.exit(0)); process.stdout.write("r"); setInterval(() => {}, 1000);');
    await stopProc(polite, "SIGTERM", 5_000, "service");
    expect(polite.exitCode).toBe(0);
    expect(lines).toEqual([]);

    lines.length = 0;
    const directKill = await spawnReady('process.on("SIGTERM", () => {}); process.stdout.write("r"); setInterval(() => {}, 1000);');
    await stopProc(directKill, "SIGKILL", 5_000, "runner");
    expect(directKill.signalCode).toBe("SIGKILL");
    expect(lines).toEqual([]);
  } finally {
    process.stderr.write = origWrite;
  }
});
