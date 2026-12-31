/**
 * Tests for W23: advancing the invented practice house to the next lesson day
 * (`trial.ts --on`, `house.ts` `on` / `day.json`, `rehearsal/next-day.ts`, `house-fake-ops.ts`).
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { World } from "../../contract/fake/edu-ops.ts";
import { HOMEWORK, PUPIL_LIST, PUPILS, TEACHER } from "../../contract/invented/class.ts";
import { approvalDigest } from "../../contract/effect/approval.ts";
import { effectKey, NAMESPACE, recordKey } from "../../contract/keys.ts";
import { jobAnswer, type Board, type PressAnswer } from "../../contract/messages/api.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { filledIn, fillOf } from "../../contract/tests/fill.ts";
import { startHouse, type HouseHandle } from "../house.ts";
import { shiftDay } from "../house-shift.ts";
import { bareV7Store, engineIsHere } from "./stand-in.ts";

setDefaultTimeout(480_000);

const createdDirs: string[] = [];
const makeOut = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), `ga-nd-${prefix}-`));
  createdDirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of createdDirs) rmSync(d, { recursive: true, force: true });
});

const LOGIN = "teacher@trial.invalid";
const ORIGIN = "https://trial.invalid";
const DAY1 = "2026-12-27"; // Shifted from invented TODAY 2027-01-11 (Mon) -> Sun; closed day Tue 2026-12-29.
const DAY2 = "2027-01-03"; // Next lesson day: 7 days later (Sun).
const ONT_BIN = Bun.which("ont") ?? "/usr/local/bin/ont";
const TRIAL_SCRIPT = resolve(import.meta.dir, "../trial.ts");
const NEXT_DAY_SCRIPT = resolve(import.meta.dir, "../next-day.ts");
const FAKE_OPS_SCRIPT = resolve(import.meta.dir, "../house-fake-ops.ts");

const seoulDay = (value: string | number | Date): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(typeof value === "string" ? Date.parse(value) : value);

/** Each file below `dir` with its size and digest, so a difference names the file. */
function dirDigest(dir: string): string[] {
  const all: string[] = [];
  const walk = (sub: string): void => {
    for (const name of readdirSync(join(dir, sub)).sort()) {
      const rel = sub ? join(sub, name) : name, full = join(dir, rel), st = statSync(full);
      if (st.isDirectory()) walk(rel);
      else all.push(`${rel} ${st.size} ${createHash("sha256").update(readFileSync(full)).digest("hex")}`);
    }
  };
  walk("");
  return all;
}

function ontJson(ont: string, storeDir: string, argv: string[], stdin?: unknown): Record<string, unknown> {
  const p = Bun.spawnSync([ont, "--sql-store", storeDir, ...argv], {
    stdin: stdin === undefined ? null : Buffer.from(JSON.stringify(stdin)),
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy" },
  });
  return JSON.parse(p.stdout.toString() || p.stderr.toString()) as Record<string, unknown>;
}

function ontFn(ont: string, storeDir: string, name: string, parameters: Record<string, unknown>): unknown[] {
  const r = ontJson(ont, storeDir, ["fn", name], { parameters }) as { answer?: unknown[] };
  return r.answer ?? [];
}

function ontGetFull(ont: string, storeDir: string, type: string, key: string): { revision: string; props: Record<string, unknown> } | null {
  const r = ontJson(ont, storeDir, ["get"], {
    id: { object_type: type, namespace: NAMESPACE, native_key: key },
  }) as {
    result?: {
      objects?: {
        head: string;
        observations: { revision: string; fields: Record<string, { kind: string; value: unknown }> }[];
      }[];
    };
  };
  const o = r.result?.objects?.[0];
  if (!o) return null;
  const obs = o.observations.find((x) => x.revision === o.head);
  if (!obs) return null;
  return {
    revision: obs.revision,
    props: Object.fromEntries(Object.entries(obs.fields).filter(([, f]) => f.kind === "value").map(([k, f]) => [k, f.value])),
  };
}

function ontGet(ont: string, storeDir: string, type: string, key: string): Record<string, unknown> | null {
  return ontGetFull(ont, storeDir, type, key)?.props ?? null;
}

function ontGetRev(ont: string, storeDir: string, type: string, key: string): string {
  return ontGetFull(ont, storeDir, type, key)?.revision ?? "";
}

function ask(socket: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`http://gang-a${path}`, {
    unix: socket,
    method: body === undefined ? "GET" : "POST",
    headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  } as RequestInit);
}

async function sendPress(socket: string, body: Record<string, unknown>, maxTries = 4): Promise<PressAnswer> {
  let ans!: PressAnswer;
  for (let i = 0; i < maxTries; i++) {
    ans = (await (await ask(socket, "/api/press", body)).json()) as PressAnswer;
    if (ans.is !== "not_kept") return ans;
    await Bun.sleep(Math.max(1000, ((ans as { retry_after_s?: number }).retry_after_s ?? 3) * 1000));
  }
  return ans;
}

async function getBoard(socket: string, part: 1 | 2): Promise<Board> {
  const end = Date.now() + 60_000;
  let last = "";
  while (Date.now() < end) {
    const r = await ask(socket, `/api/board?part=${part}`);
    const text = await r.text();
    if (r.status === 200) {
      const b = JSON.parse(text) as Board;
      if (b.day) return b;
    }
    last = `${r.status}: ${text}`;
    await Bun.sleep(100);
  }
  throw new Error(`board_timeout part=${part} (${last})`);
}

function countPressRows(file: string): number {
  if (!existsSync(file)) return 0;
  return readFileSync(file, "utf8").split("\n").filter((l) => l.trim().length > 0).length;
}

function readPressRows(file: string): Record<string, unknown>[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

function shiftedNowIso(shiftMs: number): string {
  return `${new Date(Date.now() + shiftMs).toISOString().slice(0, 19)}Z`;
}

async function draftAndSaveRecord(
  h: HouseHandle,
  opts: { student: string; lms: string; day: string; tap: string; progress: string; homework: string; memo: string; attendance: string; recordRev?: string },
): Promise<void> {
  const at = shiftedNowIso(h.shiftMs);
  const recordRev = opts.recordRev ?? ontGetRev(h.ont, h.storeDir, "lesson_record", recordKey(opts.student, opts.day));
  const wRes = await sendPress(h.socket, {
    do: "write_record",
    tap: `${opts.tap}-write`,
    device: "pc",
    at,
    saw: { [`lesson_record:${recordKey(opts.student, opts.day)}`]: recordRev },
    student: opts.student,
    day: opts.day,
    text: { progress: opts.progress, homework: opts.homework, lesson_memo: opts.memo, attendance: opts.attendance },
  });
  if (wRes.is !== "kept") {
    throw new Error(`write_record_failed:${opts.tap}:rev=${recordRev}:res=${JSON.stringify(wRes)}`);
  }

  const view = async () => {
    const end = Date.now() + 60_000;
    while (Date.now() < end) {
      const r = await ask(h.socket, "/api/job/daily_record", {
        input: { student: opts.student, lms: opts.lms, day: opts.day, first_day: false },
        edits: {},
        size: "pc",
      });
      const raw = await r.json();
      if (!r.ok) throw new Error(`job_http_${r.status}:${opts.tap}:${JSON.stringify(raw)}`);
      const v = jobAnswer.parse(raw);
      if (v.code !== "reading") return v;
      await Bun.sleep(250);
    }
    throw new Error(`job_read_timeout:${opts.tap}`);
  };

  let v = await view();
  const fill = fillOf(filledIn(v), opts.tap, opts.student, opts.day);
  if (fill) {
    const fRev = ontGetRev(h.ont, h.storeDir, "lesson_record", recordKey(opts.student, opts.day));
    const fRes = await sendPress(h.socket, {
      ...(fill as unknown as Record<string, unknown>),
      at,
      saw: { [`lesson_record:${recordKey(opts.student, opts.day)}`]: fRev },
    });
    if (fRes.is !== "kept") {
      throw new Error(`fill_record_failed:${opts.tap}:rev=${fRev}:res=${JSON.stringify(fRes)}`);
    }
    v = await view();
  }
  if (!v.press) {
    throw new Error(`job_no_press:${opts.tap}:code=${String(v.code)}:pages=${JSON.stringify(v.view.pages)}`);
  }
  const basePress = v.press;
  if (basePress["do"] === "approve_text") {
    const hasDigest = typeof basePress["digest"] === "string" && basePress["digest"].length === 64;
    const appRes = await sendPress(h.socket, {
      ...basePress,
      ...(hasDigest ? {} : { digest: approvalDigest({ ...(basePress as unknown as Parameters<typeof approvalDigest>[0]), thing: "" }) }),
      tap: opts.tap,
      device: "pc",
      at,
      pages_shown: v.view.pages.length,
      saw: v.saw,
      decided: { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false },
    });
    if (appRes.is !== "kept") {
      throw new Error(`approve_record_failed:${opts.tap}:res=${JSON.stringify(appRes)}`);
    }
  } else {
    throw new Error(`unexpected_press:${String(basePress["do"])}`);
  }

  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    const eff = ontGet(h.ont, h.storeDir, "effect", effectKey(opts.tap));
    if (eff && eff["state"] === "confirmed") return;
    if (eff && ["refused", "failed", "abandoned", "stopped"].includes(String(eff["state"]))) {
      throw new Error(`effect_failed:${opts.tap}:${String(eff["state"])}:${String(eff["reason"] ?? "")}`);
    }
    await Bun.sleep(80);
  }
  const last = ontGet(h.ont, h.storeDir, "effect", effectKey(opts.tap));
  throw new Error(`effect_timeout:${opts.tap}:${JSON.stringify(last)}`);
}

test.skipIf(!engineIsHere())("invented house advances to next lesson day, keeps presses/grade/reminder/record, brings spica in on both sides, stays on plain restart", async () => {
  const out = makeOut("flow");
  let pressesDay1 = 0;
  let day1RecordText = "";
  let day1ReminderKey = "";
  const launcher = join(out, "bin", "edu-ops");

  // --- Day 1 ---
  const h1 = await startHouse({ out, day: DAY1, on: DAY1, origin: ORIGIN, logins: { [LOGIN]: TEACHER } });
  try {
    const b1 = await getBoard(h1.socket, 1);
    const b2 = await getBoard(h1.socket, 2);
    expect(b1.day).toBe(DAY1);
    expect(b2.day).toBe(DAY1);
    expect(seoulDay(b1.read_at)).toBe(DAY1);

    // On day 1, spica is to_come in store and absent from false LMS student list / dailyrecord get.
    const lp1 = ontFn(h1.ont, h1.storeDir, "sql_lesson_part", { today: DAY1, weekday: "sun" }) as { student: string; state: string }[];
    expect(lp1.find((r) => r.student === PUPILS.spica.key)?.state).toBe("to_come");

    const roster1 = JSON.parse(Bun.spawnSync([launcher, "student", "list"]).stdout.toString()) as { data: { students: { user_key: number }[]; totalCount: number } };
    expect(roster1.data.totalCount).toBe(PUPIL_LIST.length - 1);
    expect(roster1.data.students.some((s) => String(s.user_key) === PUPILS.spica.lms)).toBe(false);

    const spicaGet1 = JSON.parse(Bun.spawnSync([launcher, "dailyrecord", "get", PUPILS.spica.lms, `--date=${DAY1}`, "--for-write"]).stdout.toString()) as { data: { records: { recordStatus?: string; fields: unknown[] }[] } };
    expect(spicaGet1.data.records[0]?.recordStatus).toBe("no_record_on_date");
    expect(spicaGet1.data.records[0]?.fields.length).toBe(0);

    const at1 = shiftedNowIso(h1.shiftMs);

    // 1. Keep a homework grade for Altair.
    const hwRow = b2.rows.find((r) => r.part === "homework" && r.key === HOMEWORK.altair)!;
    const hwRes = await sendPress(h1.socket, {
      do: "check_homework",
      tap: "tap-nd-hw1",
      device: "pc",
      at: at1,
      saw: { [`homework:${HOMEWORK.altair}`]: hwRow.revision },
      homework: HOMEWORK.altair,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    });
    expect(hwRes.is).toBe("kept");

    // 2. Keep a reminder due on the next lesson day (DAY2) for Deneb.
    const remRes = await sendPress(h1.socket, {
      do: "remind",
      tap: "tap-nd-rem1",
      device: "pc",
      at: at1,
      saw: {},
      student: PUPILS.deneb.key,
      text: "Bring workbook 2 next lesson",
      kind: "follow_up",
      due: DAY2,
    });
    expect(remRes.is).toBe("kept");
    if (remRes.is === "kept") {
      day1ReminderKey = Object.keys(remRes.revisions).find((k) => k.startsWith("reminder:"))?.slice("reminder:".length) ?? "";
    }
    expect(day1ReminderKey.length).toBeGreaterThan(0);

    // 3. Open daily_record gate and save one lesson record for Rigel on DAY1.
    const gateRev0 = ontGetRev(h1.ont, h1.storeDir, "effect_gate", "daily_record");
    const openRes = await sendPress(h1.socket, {
      do: "name_first",
      tap: "tap-nd-open-rec",
      device: "pc",
      at: at1,
      saw: { "effect_gate:daily_record": gateRev0 },
      kind: "daily_record",
      subject: PUPILS.rigel.key,
    });
    expect(openRes.is).toBe("kept");

    day1RecordText = "- Common divisors, step 1";
    await draftAndSaveRecord(h1, {
      student: PUPILS.rigel.key,
      lms: PUPILS.rigel.lms,
      day: DAY1,
      tap: "tap-nd-save-rec1",
      progress: day1RecordText,
      homework: `- until ${DAY2}: step 2`,
      memo: "- Steady work",
      attendance: "Y",
    });

    const gateRev1 = ontGetRev(h1.ont, h1.storeDir, "effect_gate", "daily_record");
    const openAllRes = await sendPress(h1.socket, {
      do: "open_kind",
      tap: "tap-nd-open-kind",
      device: "pc",
      at: at1,
      saw: { "effect_gate:daily_record": gateRev1 },
      kind: "daily_record",
    });
    expect(openAllRes.is).toBe("kept");

    const world1 = JSON.parse(readFileSync(h1.worldFile, "utf8")) as World;
    expect(world1.rows[`${PUPILS.rigel.lms}|${DAY1}`]?.["progress"]).toBe(day1RecordText);

    pressesDay1 = countPressRows(h1.pressesFile);
    expect(pressesDay1).toBeGreaterThanOrEqual(4);

    // Run next-day.ts while the house is still running: prints { ok, from, to }, running house does NOT notice before restart.
    const nd = Bun.spawnSync([process.execPath, NEXT_DAY_SCRIPT, `--out=${out}`]);
    expect(nd.exitCode).toBe(0);
    const ndOut = JSON.parse(nd.stdout.toString().trim()) as { ok: boolean; from: string; to: string };
    expect(ndOut).toEqual({ ok: true, from: DAY1, to: DAY2 });

    const stillDay1 = await getBoard(h1.socket, 1);
    expect(stillDay1.day).toBe(DAY1);
  } finally {
    await h1.stop();
  }

  // --- Day 2 (plain restart with the SAME arguments: no --on) ---
  const h2 = await startHouse({ out, day: DAY1, origin: ORIGIN, logins: { [LOGIN]: TEACHER } });
  try {
    expect(h2.day).toBe(DAY1);
    expect(h2.on).toBe(DAY2);

    const b1 = await getBoard(h2.socket, 1);
    const b2 = await getBoard(h2.socket, 2);
    expect(b1.day).toBe(DAY2);
    expect(b2.day).toBe(DAY2);
    expect(seoulDay(b1.read_at)).toBe(DAY2);
    expect(b1.rows.length).toBeGreaterThan(0);
    expect(b2.rows.length).toBeGreaterThan(0);

    // Spica is now here on BOTH sides (store and false LMS).
    const lp2 = ontFn(h2.ont, h2.storeDir, "sql_lesson_part", { today: DAY2, weekday: "sun" }) as { student: string; state: string }[];
    expect(lp2.find((r) => r.student === PUPILS.spica.key)?.state).toBe("here");

    const roster2 = JSON.parse(Bun.spawnSync([launcher, "student", "list"]).stdout.toString()) as { data: { students: { user_key: number }[]; totalCount: number } };
    expect(roster2.data.totalCount).toBe(PUPIL_LIST.length);
    expect(roster2.data.students.some((s) => String(s.user_key) === PUPILS.spica.lms)).toBe(true);

    const spicaGet2 = JSON.parse(Bun.spawnSync([launcher, "dailyrecord", "get", PUPILS.spica.lms, `--date=${DAY2}`, "--for-write"]).stdout.toString()) as { data: { records: { recordStatus?: string; fields: unknown[] }[] } };
    expect(spicaGet2.data.records[0]?.recordStatus).not.toBe("no_record_on_date");
    expect(spicaGet2.data.records[0]?.fields.length).toBe(6);

    // Day 1 grade, reminder, and record are read back equal.
    const told1 = ontFn(h2.ont, h2.storeDir, "sql_day_told", { student: PUPILS.altair.key, day: DAY1 }) as { what: string; state: string; text: string }[];
    expect(told1.some((r) => r.what === "check" && r.state === "checked" && r.text === "4")).toBe(true);

    const dueRem = ontFn(h2.ont, h2.storeDir, "sql_reminders_due", { students: [PUPILS.deneb.key], day: DAY2 }) as { key: string; text: string; due: string }[];
    expect(dueRem.some((r) => r.key === day1ReminderKey && r.text === "Bring workbook 2 next lesson" && r.due === DAY2)).toBe(true);

    const rec1Obj = ontGet(h2.ont, h2.storeDir, "lesson_record", recordKey(PUPILS.rigel.key, DAY1));
    expect(rec1Obj?.["progress"]).toBe(day1RecordText);
    const world2Before = JSON.parse(readFileSync(h2.worldFile, "utf8")) as World;
    expect(world2Before.rows[`${PUPILS.rigel.lms}|${DAY1}`]?.["progress"]).toBe(day1RecordText);

    // presses row count is not smaller.
    const pressesBeforeNew = countPressRows(h2.pressesFile);
    expect(pressesBeforeNew).toBeGreaterThanOrEqual(pressesDay1);

    // A new press on DAY2 is kept with a time of DAY2.
    const at2 = shiftedNowIso(h2.shiftMs);
    const noteRes = await sendPress(h2.socket, {
      do: "keep_note",
      tap: "tap-nd-note-day2",
      device: "pc",
      at: at2,
      saw: {},
      student: PUPILS.mira.key,
      kind: "talk",
      way: "spoken",
      text: "Day 2 check-in",
    });
    expect(noteRes.is).toBe("kept");

    const day2Press = readPressRows(h2.pressesFile).find((r) => r["tap"] === "tap-nd-note-day2");
    expect(day2Press).toBeDefined();
    expect(seoulDay(String(day2Press?.["at"]))).toBe(DAY2);

    // Day 2 lesson record for Rigel and Spica can be drafted and saved with the false LMS.
    await draftAndSaveRecord(h2, {
      student: PUPILS.rigel.key,
      lms: PUPILS.rigel.lms,
      day: DAY2,
      tap: "tap-nd-save-rec2-rigel",
      progress: "- Common divisors, step 2",
      homework: `- until ${shiftDay(DAY2, 2)}: linear equations`,
      memo: "- Good progress on day 2",
      attendance: "Y",
    });
    await draftAndSaveRecord(h2, {
      student: PUPILS.spica.key,
      lms: PUPILS.spica.lms,
      day: DAY2,
      tap: "tap-nd-save-rec2-spica",
      progress: "- Prime factors, step 1",
      homework: `- until ${shiftDay(DAY2, 2)}: step 2`,
      memo: "- First LMS lesson day",
      attendance: "Y",
    });

    const world2After = JSON.parse(readFileSync(h2.worldFile, "utf8")) as World;
    expect(world2After.rows[`${PUPILS.rigel.lms}|${DAY1}`]?.["progress"]).toBe(day1RecordText);
    expect(world2After.rows[`${PUPILS.rigel.lms}|${DAY2}`]?.["progress"]).toBe("- Common divisors, step 2");
    expect(world2After.rows[`${PUPILS.spica.lms}|${DAY2}`]?.["progress"]).toBe("- Prime factors, step 1");
  } finally {
    await h2.stop();
  }

  // --- Plain restart again on DAY2 stays on DAY2 ---
  const h3 = await startHouse({ out, day: DAY1, origin: ORIGIN, logins: { [LOGIN]: TEACHER } });
  try {
    expect(h3.on).toBe(DAY2);
    const b3 = await getBoard(h3.socket, 1);
    expect(b3.day).toBe(DAY2);
    expect(seoulDay(b3.read_at)).toBe(DAY2);
  } finally {
    await h3.stop();
  }

  // --- Refusals leave the store byte for byte identical ---
  // The stop ends service and runner; a call of the engine that they had begun may still finish its write. Wait until the store is at rest.
  let storeDigestBefore = dirDigest(join(out, "store"));
  for (let n = 0, still = 0; n < 60 && still < 3; n++) {
    await Bun.sleep(500);
    const now = dirDigest(join(out, "store"));
    still = JSON.stringify(now) === JSON.stringify(storeDigestBefore) ? still + 1 : 0;
    storeDigestBefore = now;
  }

  // 1. Going back via startHouse --on=DAY1.
  let code = "";
  try {
    await startHouse({ out, day: DAY1, on: DAY1, origin: ORIGIN, logins: { [LOGIN]: TEACHER } });
  } catch (e) { code = (e as { code?: string }).code ?? ""; }
  expect(code).toBe("day_goes_back");
  expect(dirDigest(join(out, "store"))).toEqual(storeDigestBefore);

  // 2. Going back via next-day.ts --to=DAY1.
  const backNd = Bun.spawnSync([process.execPath, NEXT_DAY_SCRIPT, `--out=${out}`, `--to=${DAY1}`]);
  expect(backNd.exitCode).toBe(2);
  expect((JSON.parse(backNd.stdout.toString().trim()) as { error: string }).error).toBe("day_goes_back");
  expect(dirDigest(join(out, "store"))).toEqual(storeDigestBefore);

  // 3. Another first --day.
  code = "";
  try {
    await startHouse({ out, day: shiftDay(DAY1, 1), origin: ORIGIN, logins: { [LOGIN]: TEACHER } });
  } catch (e) { code = (e as { code?: string }).code ?? ""; }
  expect(code).toBe("day_mismatch");
  expect(dirDigest(join(out, "store"))).toEqual(storeDigestBefore);
});

test("on_only_invented refusal and dateless fake edu-ops commands on later day", async () => {
  // Prepare a minimal synthetic v7 store for --store refusal check.
  const srcStore = makeOut("src-copy");
  bareV7Store(srcStore);
  const srcBefore = dirDigest(srcStore);

  const loginsFile = join(makeOut("logins"), "logins.json");
  writeFileSync(loginsFile, JSON.stringify({ [LOGIN]: TEACHER }), { mode: 0o600 });

  let code = "";
  try {
    await startHouse({ out: makeOut("copy-on"), store: srcStore, day: DAY1, on: DAY2, origin: ORIGIN, logins: { [LOGIN]: TEACHER }, guards: { liveRoots: [], realEduOpsPaths: [] } });
  } catch (e) { code = (e as { code?: string }).code ?? ""; }
  expect(code).toBe("on_only_invented");

  const cliCopy = Bun.spawnSync([process.execPath, TRIAL_SCRIPT, `--out=${makeOut("cli-copy")}`, `--store=${srcStore}`, `--day=${DAY1}`, `--on=${DAY2}`, `--origin=${ORIGIN}`, `--logins=${loginsFile}`]);
  expect(cliCopy.exitCode).toBe(2);
  expect((JSON.parse(cliCopy.stdout.toString().trim()) as { value: string }).value).toBe("on_only_invented");
  expect(dirDigest(srcStore)).toEqual(srcBefore);

  // Dateless fake edu-ops commands (`brief`, `cism get`) use GANG_A_ON when set.
  const fakeDir = makeOut("fake-on");
  const briefRes = Bun.spawnSync([process.execPath, FAKE_OPS_SCRIPT, "brief", PUPILS.vega.lms], {
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", GANG_A_FAKE_DIR: fakeDir, GANG_A_DAY: DAY1, GANG_A_ON: DAY2, GANG_A_FAKE: "ok" },
  });
  expect(briefRes.exitCode).toBe(0);
  const briefJson = JSON.parse(briefRes.stdout.toString()) as { data: { date: string } };
  expect(briefJson.data.date).toBe(DAY2);

  const cismRes = Bun.spawnSync([process.execPath, FAKE_OPS_SCRIPT, "cism", "get"], {
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", GANG_A_FAKE_DIR: fakeDir, GANG_A_DAY: DAY1, GANG_A_ON: DAY2, GANG_A_FAKE: "ok" },
  });
  expect(cismRes.exitCode).toBe(0);
  const cismJson = JSON.parse(cismRes.stdout.toString()) as { data: { weekReport: { date: string } } };
  expect(cismJson.data.weekReport.date).toBe(DAY2);
});
