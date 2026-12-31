/**
 * Tests for Order F5 Requirements 1, 2, and 5:
 *   - `HouseOptions.asIf` and `trial.ts --as-if=YYYY-MM-DD` guards (`as_if_only_copy`, `as_if_in_the_future`, `opened_with_another_clock`)
 *   - `<out>/bin/ont` launcher (0700, fixed text, digest verified before start) and `<out>/as-if.json` (0600)
 *   - Full 3-day shift end-to-end across service, runner, engine, and front (attendance, homework check, homework given,
 *     section done, take back, restart, second page) with every stored timestamp on the day of `as-if`.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { HOMEWORK, OPENED, PUPIL_LIST, PUPILS, SEED, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { sectionStateKey, storeRef } from "../../contract/keys.ts";
import type { Board, PressAnswer } from "../../contract/messages/api.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { startFront } from "../front.ts";
import { startHouse } from "../house.ts";
import { checkGuards, sha256File } from "../house-guards.ts";
import { dayDelta, shiftData, shiftDay } from "../house-shift.ts";
import { bareV7Store, engineIsHere } from "./stand-in.ts";

setDefaultTimeout(300_000);

const createdDirs: string[] = [];
const makeOut = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `ga-asif-${prefix}-`));
  createdDirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of createdDirs) rmSync(d, { recursive: true, force: true });
});

const LOGIN = "teacher@trial.invalid";
const ORIGIN = "https://trial.invalid";
const ONT_BIN = Bun.which("ont") ?? "/usr/local/bin/ont";
const TRIAL_SCRIPT = resolve(import.meta.dir, "../trial.ts");

const seoulDay = (value: string | number | Date): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(typeof value === "string" ? Date.parse(value) : value);

const TODAY_SEOUL = seoulDay(Date.now());
const AS_IF_DAY = shiftDay(TODAY_SEOUL, -3);
const FUTURE_DAY = shiftDay(TODAY_SEOUL, 1);

const RENAME_PUPILS = PUPIL_LIST.map((p, i) => ({
  oldKey: p.key,
  newKey: `p-993000000${i + 1}`,
  oldLms: p.lms,
  newLms: `993000000${i + 1}01`,
  oldName: p.name,
  newName: `SynthAsIf${i + 1} 애즈${i + 1}`,
}));
const OTHER_ALTAIR = RENAME_PUPILS.find((r) => r.oldKey === PUPILS.altair.key)!;
const OTHER_VEGA = RENAME_PUPILS.find((r) => r.oldKey === PUPILS.vega.key)!;

function renameSeedData<T>(value: T): T {
  let text = JSON.stringify(value);
  for (const r of RENAME_PUPILS) {
    text = text.replaceAll(r.oldKey, r.newKey).replaceAll(r.oldLms, r.newLms).replaceAll(r.oldName, r.newName);
  }
  return JSON.parse(text) as T;
}

function ontJson(storeDir: string, argv: string[], stdin: unknown, now?: string): Record<string, unknown> {
  const nowArgs = now ? ["--now", String(Math.floor(Date.parse(now) / 1000))] : [];
  const p = Bun.spawnSync([ONT_BIN, "--sql-store", storeDir, ...nowArgs, ...argv], {
    stdin: stdin === undefined ? null : Buffer.from(JSON.stringify(stdin)),
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy" },
  });
  return JSON.parse(p.stdout.toString() || p.stderr.toString()) as Record<string, unknown>;
}

function makeCopyStore(storeDir: string, day: string, openGates = false): void {
  const delta = dayDelta(day, TODAY);
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  const uid = `uid:${process.getuid?.() ?? 0}`;
  writeFileSync(
    join(storeDir, "roles.json"),
    JSON.stringify({ principals: { [uid]: ["academy", "academy_runner", "academy_card"] } }),
    { mode: 0o600 },
  );
  expect(ontJson(storeDir, ["schema", "install", V7_PATH], undefined)["status"]).toBe("ok");
  const batches = openGates ? [...SEED, OPENED] : SEED;
  const seedTime = shiftData(SEED_TIME, delta);
  for (const batch of batches) {
    const actions = renameSeedData(shiftData(batch.actions, delta));
    expect(
      ontJson(
        storeDir,
        ["action", "batch"],
        { domain: "academy_memory", request_id: batch.name, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) },
        seedTime,
      )["status"],
    ).toBe("ok");
  }
}

function dirDigest(dir: string): string {
  const h = createHash("sha256");
  const walk = (sub: string): void => {
    for (const name of readdirSync(join(dir, sub)).sort()) {
      const rel = sub ? join(sub, name) : name;
      const full = join(dir, rel);
      const st = statSync(full);
      if (st.isDirectory()) { h.update(`D:${rel}\n`); walk(rel); }
      else { h.update(`F:${rel}:${st.size}\n`); h.update(readFileSync(full)); h.update("\n"); }
    }
  };
  walk("");
  return h.digest("hex");
}

function ask(socket: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`http://gang-a${path}`, {
    unix: socket,
    method: body === undefined ? "GET" : "POST",
    headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  } as RequestInit);
}

async function getBoard(socket: string, path: string): Promise<Board> {
  const end = Date.now() + 20_000;
  let last = "";
  while (Date.now() < end) {
    const r = await ask(socket, path);
    const text = await r.text();
    if (r.status === 200) {
      const b = JSON.parse(text) as Board;
      if (b.day) return b;
    }
    last = `${r.status}: ${text}`;
    await Bun.sleep(100);
  }
  throw new Error(`board_timeout ${path} (${last})`);
}

test("asIf guards: only copy, not future, ont launcher digest check", async () => {
  const srcStore = makeOut("src-guards");
  bareV7Store(srcStore);
  const loginsFile = join(makeOut("logins"), "logins.json");
  writeFileSync(loginsFile, JSON.stringify({ [LOGIN]: TEACHER }), { mode: 0o600 });

  // 1. Invented house refuses asIf with as_if_only_copy.
  let code = "";
  try {
    await startHouse({ out: makeOut("inv"), day: AS_IF_DAY, asIf: AS_IF_DAY, origin: ORIGIN, logins: { [LOGIN]: TEACHER } });
  } catch (e) { code = (e as { code?: string }).code ?? ""; }
  expect(code).toBe("as_if_only_copy");

  const cliInv = Bun.spawnSync([process.execPath, TRIAL_SCRIPT, `--out=${makeOut("cli-inv")}`, `--day=${AS_IF_DAY}`, `--as-if=${AS_IF_DAY}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`]);
  expect(cliInv.exitCode).toBe(2);
  expect((JSON.parse(cliInv.stdout.toString().trim()) as { value: string }).value).toBe("as_if_only_copy");

  // 2. Copy house refuses future asIf with as_if_in_the_future.
  code = "";
  try {
    await startHouse({ out: makeOut("fut"), store: srcStore, day: FUTURE_DAY, asIf: FUTURE_DAY, origin: ORIGIN, logins: { [LOGIN]: TEACHER }, guards: { liveRoots: [], realEduOpsPaths: [] } });
  } catch (e) { code = (e as { code?: string }).code ?? ""; }
  expect(code).toBe("as_if_in_the_future");

  const cliFut = Bun.spawnSync([process.execPath, TRIAL_SCRIPT, `--out=${makeOut("cli-fut")}`, `--store=${srcStore}`, `--day=${FUTURE_DAY}`, `--as-if=${FUTURE_DAY}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`]);
  expect(cliFut.exitCode).toBe(2);
  expect((JSON.parse(cliFut.stdout.toString().trim()) as { value: string }).value).toBe("as_if_in_the_future");

  // 4. Tampered bin/ont launcher digest refused by checkGuards.
  const fakeDir = makeOut("tamper");
  const fakeOps = join(fakeDir, "edu-ops");
  const fakeOnt = join(fakeDir, "ont");
  writeFileSync(fakeOps, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  writeFileSync(fakeOnt, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  const badRes = checkGuards({
    service: { socket: join(fakeDir, "s"), ont: fakeOnt, origin: ORIGIN },
    runner: { socket: join(fakeDir, "r"), ont: fakeOnt, edu_ops: fakeOps, drive_upload: "/bin/false", addresses: {} },
    expectedLauncher: { path: fakeOps, sha256: sha256File(fakeOps) },
    expectedOnt: { path: fakeOnt, sha256: "0".repeat(64) },
    interfaces: { lo: [] },
  });
  expect(badRes.ok).toBe(false);
  if (!badRes.ok) expect(badRes.code).toBe("ont_launcher_digest_mismatch");
});

test.skipIf(!engineIsHere())("asIf guards: a house without asIf creates nothing of it, and is not opened with another clock afterwards", async () => {
  const srcStore = makeOut("src-plain");
  makeCopyStore(srcStore, AS_IF_DAY);

  // House without asIf creates NO as-if.json and NO bin/ont.
  const plainOut = makeOut("plain");
  const hPlain = await startHouse({ out: plainOut, store: srcStore, day: TODAY_SEOUL, origin: ORIGIN, logins: { [LOGIN]: TEACHER }, guards: { liveRoots: [], realEduOpsPaths: [] } });
  try {
    expect(existsSync(join(plainOut, "as-if.json"))).toBe(false);
    expect(existsSync(join(plainOut, "bin", "ont"))).toBe(false);
    const svcCfg = JSON.parse(readFileSync(hPlain.serviceSettingsPath, "utf8")) as { ont: string };
    expect(svcCfg.ont).toBe(ONT_BIN);
  } finally {
    await hPlain.stop();
  }

  // Opening plainOut with asIf -> refused with opened_with_another_clock.
  let code = "";
  try {
    await startHouse({ out: plainOut, store: srcStore, day: AS_IF_DAY, asIf: AS_IF_DAY, origin: ORIGIN, logins: { [LOGIN]: TEACHER }, guards: { liveRoots: [], realEduOpsPaths: [] } });
  } catch (e) { code = (e as { code?: string }).code ?? ""; }
  expect(code).toBe("opened_with_another_clock");
});

test.skipIf(!engineIsHere())("3-day shifted copy house aligns service, runner, engine, and front across attendance, homework check/given, section done, take back, restart, and second page", async () => {
  const srcStore = makeOut("src-full");
  makeCopyStore(srcStore, AS_IF_DAY, false);
  const beforeDigest = dirDigest(srcStore);

  const out = makeOut("full-out");
  const pageDir = makeOut("full-page");
  writeFileSync(join(pageDir, "index.html"), '<!doctype html><html><head><title>T</title></head><body><main>ok</main><script type="module" src="page.js"></script></body></html>');

  const h1 = await startHouse({
    out,
    store: srcStore,
    page: pageDir,
    day: AS_IF_DAY,
    asIf: AS_IF_DAY,
    origin: ORIGIN,
    logins: { [LOGIN]: TEACHER },
    guards: { liveRoots: [], realEduOpsPaths: [] },
  });
  const frontSock = join(out, "f");
  const front = await startFront({ socket: frontSock, service: h1.socket, kind: h1.kind, asIf: h1.asIf, shiftMs: h1.shiftMs });
  let actionIdsBefore = new Set<string>();

  try {
    // Check as-if.json and bin/ont permissions/wiring.
    const asIfFile = join(out, "as-if.json");
    expect(existsSync(asIfFile)).toBe(true);
    expect(statSync(asIfFile).mode & 0o777).toBe(0o600);
    const asIfMeta = JSON.parse(readFileSync(asIfFile, "utf8")) as { day: string; shift_ms: number };
    expect(asIfMeta.day).toBe(AS_IF_DAY);
    expect(asIfMeta.shift_ms).toBe(-3 * 86_400_000);

    const ontLauncher = join(out, "bin", "ont");
    expect(existsSync(ontLauncher)).toBe(true);
    expect(statSync(ontLauncher).mode & 0o777).toBe(0o700);
    expect((JSON.parse(readFileSync(h1.serviceSettingsPath, "utf8")) as { ont: string }).ont).toBe(ontLauncher);
    expect((JSON.parse(readFileSync(h1.runnerSettingsPath, "utf8")) as { ont: string }).ont).toBe(ontLauncher);

    // Record existing engine action_ids before our trial presses.
    const fetchAllLogRows = (storeDir: string): { action_id: string; submitted_at?: string; action_type?: string }[] => {
      const rows: { action_id: string; submitted_at?: string; action_type?: string }[] = [];
      let continuation: string | null = null;
      do {
        const res = ontJson(storeDir, ["log"], {
          domain: "academy_memory",
          limit: 1000,
          ...(continuation ? { continuation } : {}),
        }) as { result: { rows: { action_id: string; submitted_at?: string; action_type?: string }[]; continuation: string | null } };
        rows.push(...res.result.rows);
        continuation = res.result.continuation;
      } while (continuation);
      return rows;
    };
    actionIdsBefore = new Set(fetchAllLogRows(h1.storeDir).map((r) => r.action_id));

    // Default board (NO ?day=) opens on AS_IF_DAY because the service clock is shifted!
    const b1 = await getBoard(h1.socket, "/api/board?part=1");
    const b2 = await getBoard(h1.socket, "/api/board?part=2");
    expect(b1.day).toBe(AS_IF_DAY);
    expect(b2.day).toBe(AS_IF_DAY);
    expect(seoulDay(b1.read_at)).toBe(AS_IF_DAY);
    expect(b1.store).toBe("here");

    // Front bar shows the exact Korean as-if day sentence.
    const pageResp = await fetch("http://gang-a/", { unix: frontSock, headers: { "tailscale-user-login": LOGIN, origin: ORIGIN } } as RequestInit);
    expect(pageResp.status).toBe(200);
    const [, mo, da] = AS_IF_DAY.split("-").map(Number);
    expect(await pageResp.text()).toContain(`연습 화면 · ${mo}월 ${da}일 수업의 사본입니다. 여기서 누른 것은 LMS에 저장되지 않고, 인쇄되거나 발송되지 않습니다`);

    // Shifted timestamp as the page would send it (on AS_IF_DAY).
    const shiftedAt = `${new Date(Date.now() + h1.shiftMs).toISOString().slice(0, 19)}Z`;
    const allRows = [...b1.rows, ...b2.rows];
    const hwRow = allRows.find((r) => r.part === "homework" && r.key === HOMEWORK.altair)!;
    const vegaHwRow = allRows.find((r) => r.part === "homework" && r.key === HOMEWORK.vega)!;
    const vegaRecKey = `lesson_record:${OTHER_VEGA.newKey}|${AS_IF_DAY}`;
    const vegaRecRow = allRows.find((r) => r.part === "record" && r.key === `${OTHER_VEGA.newKey}|${AS_IF_DAY}`);
    const altairItem = allRows.find((r) => r.part === "item" && r.student === OTHER_ALTAIR.newKey)!;
    const altairSecKey = sectionStateKey(OTHER_ALTAIR.newKey, "ZZ01|21|1");
    const altairSec = allRows.find((r) => r.part === "section" && r.key === altairSecKey)!;

    // 1. Attendance (not_here) for Vega.
    const attAns = (await (await ask(h1.socket, "/api/press", {
      do: "not_here",
      tap: "tap-asif-att",
      device: "pc",
      at: shiftedAt,
      saw: { [vegaRecKey]: vegaRecRow?.revision ?? "", [`homework:${HOMEWORK.vega}`]: vegaHwRow.revision },
      student: OTHER_VEGA.newKey,
      day: AS_IF_DAY,
      here: false,
      reason: "ill",
      homework: HOMEWORK.vega,
    })).json()) as PressAnswer;
    expect(attAns).toMatchObject({ is: "kept" });

    // 2. Homework check for Altair.
    const hwAns = (await (await ask(h1.socket, "/api/press", {
      do: "check_homework",
      tap: "tap-asif-hw",
      device: "pc",
      at: shiftedAt,
      saw: { [`homework:${HOMEWORK.altair}`]: hwRow.revision },
      homework: HOMEWORK.altair,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    })).json()) as PressAnswer;
    expect(hwAns).toMatchObject({ is: "kept" });

    // 3. Homework given for Altair (pick first open day after AS_IF_DAY).
    let dueOn = shiftDay(AS_IF_DAY, 2);
    for (let offset = 1; offset <= 10; offset++) {
      const candidate = shiftDay(AS_IF_DAY, offset);
      const closed = (ontJson(h1.storeDir, ["fn", "sql_closed_on"], { parameters: { student: storeRef("student", OTHER_ALTAIR.newKey), day: candidate } }) as { answer?: unknown }).answer;
      if (closed === 0) { dueOn = candidate; break; }
    }
    const giveAns = (await (await ask(h1.socket, "/api/press", {
      do: "set_homework",
      tap: "tap-asif-give",
      device: "pc",
      at: shiftedAt,
      saw: {},
      student: OTHER_ALTAIR.newKey,
      given_on: AS_IF_DAY,
      due_on: dueOn,
      text: "p.10-12",
      units: ["ZZ01|12|2"],
      item_count: 8,
      free_days: 1,
      decided: { proposal_by: "nobody", seen: [], options: ["set"], blind: false, on_paper_first: false, expected: "holds", check_on: dueOn },
    })).json()) as PressAnswer;
    expect(giveAns).toMatchObject({ is: "kept" });

    // 4. Section done for Altair (item + section).
    const itemAns = (await (await ask(h1.socket, "/api/press", {
      do: "judge_item",
      tap: "tap-asif-item",
      device: "pc",
      at: shiftedAt,
      saw: { [`attempt_item:${altairItem.key}`]: altairItem.revision },
      attempt_item: altairItem.key,
      verdict: "done",
      solved_again: true,
      decided: { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "holds", check_on: AS_IF_DAY },
    })).json()) as PressAnswer;
    expect(itemAns).toMatchObject({ is: "kept" });

    const secAns = (await (await ask(h1.socket, "/api/press", {
      do: "judge_section",
      tap: "tap-asif-sec",
      device: "pc",
      at: shiftedAt,
      saw: { [`section_state:${altairSecKey}`]: altairSec.revision },
      section_state: altairSecKey,
      verdict: "done",
      on: AS_IF_DAY,
      with_items: [],
      decided: { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "holds", check_on: AS_IF_DAY },
    })).json()) as PressAnswer;
    expect(secAns).toMatchObject({ is: "kept" });

    // 5. Take back homework check (uncheck_homework) for Altair.
    const hwRevAfter = hwAns.is === "kept" ? hwAns.revisions[`homework:${HOMEWORK.altair}`]! : hwRow.revision;
    const uncheckAns = (await (await ask(h1.socket, "/api/press", {
      do: "uncheck_homework",
      tap: "tap-asif-uncheck",
      device: "pc",
      at: shiftedAt,
      saw: { [`homework:${HOMEWORK.altair}`]: hwRevAfter },
      homework: HOMEWORK.altair,
    })).json()) as PressAnswer;
    expect(uncheckAns).toMatchObject({ is: "kept" });

    // 6. Second page reads board through front.ts and sees the same shifted day & read_at.
    const secondPageBoard = await getBoard(frontSock, "/api/board?part=2");
    expect(secondPageBoard.day).toBe(AS_IF_DAY);
    expect(seoulDay(secondPageBoard.read_at)).toBe(AS_IF_DAY);

    // Check sql_day_told for Altair on AS_IF_DAY (and nothing on TODAY_SEOUL).
    const toldAsIf = (ontJson(h1.storeDir, ["fn", "sql_day_told"], { parameters: { student: OTHER_ALTAIR.newKey, day: AS_IF_DAY } }) as { answer?: unknown[] }).answer ?? [];
    const toldToday = (ontJson(h1.storeDir, ["fn", "sql_day_told"], { parameters: { student: OTHER_ALTAIR.newKey, day: TODAY_SEOUL } }) as { answer?: unknown[] }).answer ?? [];
    expect(toldAsIf.length).toBeGreaterThan(0);
    expect(toldToday.length).toBe(0);
  } finally {
    await front.stop();
    await h1.stop();
  }

  // Reopening with another asIf or without asIf MUST be refused with opened_with_another_clock.
  let wrongCode = "";
  try {
    await startHouse({ out, store: srcStore, day: shiftDay(TODAY_SEOUL, -2), asIf: shiftDay(TODAY_SEOUL, -2), origin: ORIGIN, logins: { [LOGIN]: TEACHER }, guards: { liveRoots: [], realEduOpsPaths: [] } });
  } catch (e) { wrongCode = (e as { code?: string }).code ?? ""; }
  expect(wrongCode).toBe("opened_with_another_clock");

  wrongCode = "";
  try {
    await startHouse({ out, store: srcStore, day: AS_IF_DAY, origin: ORIGIN, logins: { [LOGIN]: TEACHER }, guards: { liveRoots: [], realEduOpsPaths: [] } });
  } catch (e) { wrongCode = (e as { code?: string }).code ?? ""; }
  expect(wrongCode).toBe("opened_with_another_clock");

  // 7. Restart of the house with the same asIf succeeds and keeps every stored timestamp on AS_IF_DAY.
  const h2 = await startHouse({
    out,
    store: srcStore,
    page: pageDir,
    day: AS_IF_DAY,
    asIf: AS_IF_DAY,
    origin: ORIGIN,
    logins: { [LOGIN]: TEACHER },
    guards: { liveRoots: [], realEduOpsPaths: [] },
  });
  try {
    const bAfter = await getBoard(h2.socket, "/api/board?part=2");
    expect(bAfter.day).toBe(AS_IF_DAY);
    expect(seoulDay(bAfter.read_at)).toBe(AS_IF_DAY);

    // Every new engine action_log row lies on AS_IF_DAY (Seoul).
    const newRows: { action_id: string; submitted_at?: string; action_type?: string }[] = [];
    let continuation: string | null = null;
    do {
      const logRes = ontJson(h2.storeDir, ["log"], {
        domain: "academy_memory",
        limit: 1000,
        ...(continuation ? { continuation } : {}),
      }) as { result: { rows: { action_id: string; submitted_at?: string; action_type?: string }[]; continuation: string | null } };
      for (const row of logRes.result.rows) {
        if (!actionIdsBefore.has(row.action_id)) newRows.push(row);
      }
      continuation = logRes.result.continuation;
    } while (continuation);
    expect(newRows.length).toBeGreaterThanOrEqual(5);
    for (const row of newRows) {
      expect(row.submitted_at).toBeDefined();
      expect({ action_type: row.action_type, day: seoulDay(row.submitted_at!) }).toEqual({
        action_type: row.action_type,
        day: AS_IF_DAY,
      });
    }

    // Confirm the bin/ont launcher itself reports shifted `now` when called directly.
    const ontLauncher = join(out, "bin", "ont");
    const launcherNowRes = JSON.parse(
      Bun.spawnSync([ontLauncher, "--sql-store", h2.storeDir, "log"], {
        stdin: Buffer.from(JSON.stringify({ domain: "academy_memory", limit: 1 })),
        env: { PATH: "/usr/bin:/bin", ONT_ROLE: "academy" },
      }).stdout.toString(),
    ) as { now: number };
    expect(Math.abs(launcherNowRes.now - Math.floor((Date.now() + h2.shiftMs) / 1000))).toBeLessThan(15);

    // Every timestamp in service state/taps.jsonl, state/work.jsonl, presses, and runner journal lies on AS_IF_DAY.
    const checkJsonlTimes = (file: string, keys: readonly string[]): number => {
      if (!existsSync(file)) return 0;
      let checked = 0;
      for (const line of readFileSync(file, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const obj = JSON.parse(line) as Record<string, unknown>;
        for (const k of keys) {
          const v = obj[k];
          if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
            expect({ file, key: k, day: seoulDay(v) }).toEqual({ file, key: k, day: AS_IF_DAY });
            checked++;
          }
        }
      }
      return checked;
    };
    expect(checkJsonlTimes(join(h2.stateDir, "taps.jsonl"), ["at"])).toBeGreaterThanOrEqual(6);
    expect(checkJsonlTimes(join(h2.stateDir, "work.jsonl"), ["at"])).toBeGreaterThanOrEqual(6);
    expect(checkJsonlTimes(h2.pressesFile, ["at"])).toBeGreaterThanOrEqual(6);
    expect(checkJsonlTimes(h2.journalFile, ["at"])).toBeGreaterThanOrEqual(1);
  } finally {
    await h2.stop();
  }

  // Source store never holds anything pressed.
  expect(dirDigest(srcStore)).toBe(beforeDigest);
});
