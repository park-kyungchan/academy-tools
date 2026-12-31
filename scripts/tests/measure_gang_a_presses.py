#!/usr/bin/env python3
"""W8 measurement driver (run by hand; NOT part of the test suite).

Runs the full evening of `modules/gang-a/rehearsal/effects.ts` (all press kinds, unchanged order)
across four arms on the throw-away `evening_host.py` host:
  1: sqlite as now
  2: sqlite with ONT_FN_READ_ONLY=1 (service `fn` calls only, via `scripts/tests/ont_trace.ts`)
  3: postgresql as now
  4: postgresql with ONT_FN_READ_ONLY=1 (service `fn` calls only, via `scripts/tests/ont_trace.ts`)

Executes 8 untraced runs in order [1, 2, 3, 4, 4, 3, 2, 1], each with a fresh store, then
2 traced runs (arm 1 and arm 3) with `GANG_A_ONT_TRACE` on.

Usage on the PC (inside network namespace with only `lo`, `evening.pack` at repo root or `GANG_A_PACK`,
`ont` and `bun` on PATH):

    python3 -B scripts/tests/measure_gang_a_presses.py

Never modifies `modules/` in the repository; applies a small printed patch only to the scratch copy
under `<host>/repo/modules/gang-a/rehearsal/` so:
  - `effects.ts` snapshots the PG schema with `pg_dump -Fc` at `tap-print-4` and prints one
    `w8_summary` JSON line (p50/p95 alone, p95 all, top 5 kinds, mismatches, wrong ends) from
    the arrays `effects.ts` already keeps in memory;
  - `house.ts` restores the PG schema with `DROP SCHEMA ... CASCADE` + `pg_restore` in
    `restoreStoreFrom` (and removes `pg.dump` from `storeDir` afterward).
"""
import argparse
import datetime as dt
import json
import os
import pathlib
import shutil
import subprocess
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from evening_host import LACKS, Host  # noqa: E402
from measure_ceiling import (  # noqa: E402
    BENCH_CALLS,
    CEILING_ORDER,
    DEFAULT_REFERENCE_MS,
    EXIT_NO_CEILING,
    HOST_PG_PCT,
    HOST_RUNNER_PCT,
    PERIOD_USEC,
    SERVICE_LEVELS,
    CeilingUnavailable,
    CgroupManager,
    cpu_stat_summary,
    diff_cpu_stat,
    kill_process_group,
    measure_ont_get_cpu_ms,
    pg_pids,
    pick_two_cpus,
    scale_quota,
    summarize_ceiling_runs,
)

PRELOAD = str(pathlib.Path(__file__).resolve().parent / "ont_trace.ts")
RUN_ORDER = (1, 2, 3, 4, 4, 3, 2, 1)
TRACED_ARMS = (1, 3)
ARMS = {
    1: {"store": "sqlite", "fn_read_only": False},
    2: {"store": "sqlite", "fn_read_only": True},
    3: {"store": "postgresql", "fn_read_only": False},
    4: {"store": "postgresql", "fn_read_only": True},
}
PG_TABLES = ("history", "heads", "action_log", "action_edits", "fn_calls")
RUN_TIMEOUT_S = 900
CEILING_TIMEOUT_S = 1500
# Made by `ap-pg private-create`, as the installer does it: the engine takes a domain of the Academy in this database only.
PG_DATABASE, PG_ROLE = "academy", "academy_engine"

EFFECTS_KIND_MAP_OLD = """  const pressMsAloneByKind = new Map<string, number[]>();"""
EFFECTS_KIND_MAP_NEW = """  const pressMsAloneByKind = new Map<string, number[]>();
  const pressMsAllByKind = new Map<string, number[]>();"""

EFFECTS_RECORD_OLD = """    const recordPressTime = (tap: string, kind: string, ms: number, duringDraft: boolean): void => {
      pressMs.push(ms);"""
EFFECTS_RECORD_NEW = """    const recordPressTime = (tap: string, kind: string, ms: number, duringDraft: boolean): void => {
      pressMs.push(ms);
      const allXs = pressMsAllByKind.get(kind) ?? [];
      allXs.push(ms);
      pressMsAllByKind.set(kind, allXs);"""

EFFECTS_BACKUP_OLD = """        cpSync(h.storeDir, storeBackupDir, { recursive: true });
        chmodSync(storeBackupDir, 0o700);"""
EFFECTS_BACKUP_NEW = """        cpSync(h.storeDir, storeBackupDir, { recursive: true });
        if (existsSync(join(h.storeDir, "backend.json"))) {
          const marker = JSON.parse(readFileSync(join(h.storeDir, "backend.json"), "utf8")) as { user: string; database: string; domains: { pg_schema: string }[] };
          const pgSchema = marker.domains[0]!.pg_schema;
          const dump = Bun.spawnSync(["docker", "exec", "--user", "postgres", "ap-pg", "pg_dump", "-U", "postgres", "-d", marker.database, "-n", pgSchema, "-Fc"], { stdout: "pipe", stderr: "pipe" });
          if (dump.exitCode !== 0) throw new Error(`pg_backup_failed:${dump.exitCode}`);
          writeFileSync(join(storeBackupDir, "pg.dump"), dump.stdout, { mode: 0o600 });
        }
        chmodSync(storeBackupDir, 0o700);"""

EFFECTS_SUMMARY_OLD = """    note("press_time_p95_ms", pressSummary.p95, null, null);"""
EFFECTS_SUMMARY_NEW = """    const w8Percentile = (values: readonly number[], pct: number): number => {
      if (values.length === 0) return 0;
      const sorted = [...values].sort((a, b) => a - b);
      const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * pct) - 1);
      return Math.round(sorted[idx]! * 100) / 100;
    };
    const w8Top5 = [...pressMsAloneByKind.entries()]
      .map(([kind, xs]) => ({ kind, n: xs.length, p95: w8Percentile(xs, 0.95) }))
      .sort((a, b) => b.p95 - a.p95)
      .slice(0, 5);
    const w8Top5All = [...pressMsAllByKind.entries()]
      .map(([kind, xs]) => ({ kind, n: xs.length, p95: w8Percentile(xs, 0.95) }))
      .sort((a, b) => b.p95 - a.p95)
      .slice(0, 5);
    const w8Approve = pressMsAllByKind.get("approve_text") ?? [];
    const w8WrongEnds = wrong.filter((x) => x.startsWith("wrong_end:"));
    note("w8_summary", {
      n_presses: pressesTotal,
      n_alone: pressMsAlone.length,
      p50_alone_ms: w8Percentile(pressMsAlone, 0.50),
      p95_alone_ms: p95,
      p50_all_ms: w8Percentile(pressMs, 0.50),
      p95_all_ms: p95All,
      approve_text_n: w8Approve.length,
      approve_text_p50_ms: w8Percentile(w8Approve, 0.50),
      approve_text_p95_ms: w8Percentile(w8Approve, 0.95),
      top5_kinds: w8Top5,
      top5_all_kinds: w8Top5All,
      evening_seconds: eveningSeconds,
      mismatches: wrong.length,
      wrong_ends: w8WrongEnds.length,
      wrong_end_items: w8WrongEnds,
    }, null, null);
    note("press_time_p95_ms", pressSummary.p95, null, null);"""

HOUSE_RESTORE_OLD = """      rmSync(storeDir, { recursive: true, force: true });
      cpSync(backupDir, storeDir, { recursive: true });
      chmodSync(storeDir, 0o700);"""
HOUSE_RESTORE_NEW = """      rmSync(storeDir, { recursive: true, force: true });
      cpSync(backupDir, storeDir, { recursive: true });
      const dumpPath = join(storeDir, "pg.dump");
      if (existsSync(join(storeDir, "backend.json")) && existsSync(dumpPath)) {
        const marker = JSON.parse(readFileSync(join(storeDir, "backend.json"), "utf8")) as { user: string; database: string; domains: { pg_schema: string }[] };
        const pgSchema = marker.domains[0]!.pg_schema;
        if (!/^[a-z0-9_]+$/.test(pgSchema)) throw new Error("pg_schema_invalid");
        const drop = Bun.spawnSync(["docker", "exec", "--user", "postgres", "ap-pg", "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", marker.database, "-c", `DROP SCHEMA IF EXISTS "${pgSchema}" CASCADE`], { stdout: "pipe", stderr: "pipe" });
        if (drop.exitCode !== 0) throw new Error(`pg_drop_failed:${drop.exitCode}`);
        const restore = Bun.spawnSync(["docker", "exec", "-i", "--user", "postgres", "ap-pg", "pg_restore", "--exit-on-error", "-U", "postgres", "-d", marker.database], { stdin: readFileSync(dumpPath), stdout: "pipe", stderr: "pipe" });
        if (restore.exitCode !== 0) throw new Error(`pg_restore_failed:${restore.exitCode}`);
        rmSync(dumpPath, { force: true });
      }
      chmodSync(storeDir, 0o700);"""


HOUSE_SPAWN_SERVICE_OLD = """  const spawnService = (): void => {
    const p = Bun.spawn([process.execPath, "--no-env-file", ...preloadArgs, SERVICE_MAIN, serviceSettingsPath], {"""
HOUSE_SPAWN_SERVICE_NEW = """  const serviceWrap = process.env["W12_SERVICE_WRAP"]?.trim() || "";
  const runnerWrap = process.env["W12_RUNNER_WRAP"]?.trim() || "";
  const spawnService = (): void => {
    const argv = [process.execPath, "--no-env-file", ...preloadArgs, SERVICE_MAIN, serviceSettingsPath];
    const p = Bun.spawn(serviceWrap ? [serviceWrap, ...argv] : argv, {"""

HOUSE_SPAWN_RUNNER_OLD = """  const spawnRunner = (): void => {
    const p = Bun.spawn([process.execPath, "--no-env-file", ...preloadArgs, RUNNER_MAIN, runnerSettingsPath], {"""
HOUSE_SPAWN_RUNNER_NEW = """  const spawnRunner = (): void => {
    const argv = [process.execPath, "--no-env-file", ...preloadArgs, RUNNER_MAIN, runnerSettingsPath];
    const p = Bun.spawn(runnerWrap ? [runnerWrap, ...argv] : argv, {"""

HOUSE_RUNNER_FIRST_OLD = """      const first = Bun.spawnSync([process.execPath, "--no-env-file", ...preloadArgs, RUNNER_MAIN, runnerSettingsPath, "--first"], {"""
HOUSE_RUNNER_FIRST_NEW = """      const firstArgv = [process.execPath, "--no-env-file", ...preloadArgs, RUNNER_MAIN, runnerSettingsPath, "--first"];
      const first = Bun.spawnSync(runnerWrap ? [runnerWrap, ...firstArgv] : firstArgv, {"""


def _replace_once(path, old, new):
    text = pathlib.Path(path).read_text(encoding="utf-8")
    count = text.count(old)
    if count != 1:
        raise RuntimeError(f"scratch patch anchor count={count} in {path}")
    pathlib.Path(path).write_text(text.replace(old, new, 1), encoding="utf-8")


def patch_scratch_rehearsal(h, with_ceiling_wrappers=False):
    """Patch only the scratch copy under `<host>/repo/modules/gang-a/rehearsal/`."""
    effects_path = h.p("/repo/modules/gang-a/rehearsal/effects.ts")
    house_path = h.p("/repo/modules/gang-a/rehearsal/house.ts")
    _replace_once(effects_path, EFFECTS_BACKUP_OLD, EFFECTS_BACKUP_NEW)
    _replace_once(effects_path, EFFECTS_KIND_MAP_OLD, EFFECTS_KIND_MAP_NEW)
    _replace_once(effects_path, EFFECTS_RECORD_OLD, EFFECTS_RECORD_NEW)
    _replace_once(effects_path, EFFECTS_SUMMARY_OLD, EFFECTS_SUMMARY_NEW)
    _replace_once(house_path, HOUSE_RESTORE_OLD, HOUSE_RESTORE_NEW)
    if with_ceiling_wrappers:
        _replace_once(house_path, HOUSE_SPAWN_SERVICE_OLD, HOUSE_SPAWN_SERVICE_NEW)
        _replace_once(house_path, HOUSE_SPAWN_RUNNER_OLD, HOUSE_SPAWN_RUNNER_NEW)
        _replace_once(house_path, HOUSE_RUNNER_FIRST_OLD, HOUSE_RUNNER_FIRST_NEW)


def seoul_today():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).strftime("%Y-%m-%d")


def pg_row_counts(h, schema):
    if not schema.replace("_", "").isalnum():
        raise ValueError(f"bad schema name: {schema}")
    sql = "SELECT json_build_object(" + ", ".join(
        f"'{t}', (SELECT count(*) FROM \"{schema}\".\"{t}\")" for t in PG_TABLES
    ) + ");"
    out = h.tool(
        "docker", "exec", "-i", "--user", "postgres", "ap-pg",
        "psql", "-X", "-q", "-At", "-U", "postgres", "-d", PG_DATABASE, "-c", sql,
    ).decode("utf-8").strip()
    return json.loads(out)


def pg_drop_schema(h, schema):
    if not schema.replace("_", "").isalnum():
        raise ValueError(f"bad schema name: {schema}")
    h.tool(
        "docker", "exec", "-i", "--user", "postgres", "ap-pg",
        "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", PG_DATABASE,
        "-c", f'DROP SCHEMA IF EXISTS "{schema}" CASCADE;',
    )


def sqlite_file_state(store_dir):
    out = {}
    for suffix in ("", "-wal", "-shm", "-journal"):
        path = os.path.join(store_dir, f"academy_memory.sqlite{suffix}")
        if os.path.exists(path):
            out[f"academy_memory.sqlite{suffix}"] = os.path.getsize(path)
    return out


def prepare_pg_store(h, store_dir, schema, target_day):
    """Prepare `<out>/store` pointing to the throw-away PG server using the real `seedShiftedStore`."""
    os.makedirs(store_dir, mode=0o700, exist_ok=True)
    os.chmod(store_dir, 0o700)
    marker = {
        "backend": "postgresql",
        "socket_dir": h.p("/run/ap-pg/socket"),
        "port": 5432,
        "database": PG_DATABASE,
        "user": PG_ROLE,
        "scratch": True,
        "domains": [{"name": "academy_memory", "pg_schema": schema}],
    }
    marker_path = os.path.join(store_dir, "backend.json")
    with open(marker_path, "w", encoding="utf-8") as fh:
        json.dump(marker, fh)
    os.chmod(marker_path, 0o600)

    house_ts = h.p("/repo/modules/gang-a/rehearsal/house.ts")
    shift_ts = h.p("/repo/modules/gang-a/rehearsal/house-shift.ts")
    seed_code = (
        f'import {{ seedShiftedStore }} from {json.dumps(house_ts)};'
        f'import {{ dayDelta }} from {json.dumps(shift_ts)};'
        'seedShiftedStore(process.argv[1], process.argv[2], dayDelta(process.argv[3]));'
    )
    env = {
        **h.env,
        "HOME": h.p("/root"),
        "BUN_TMPDIR": h.p("/tmp"),
        "TMPDIR": h.p("/tmp"),
        "GANG_A_ROOT": h.root,
    }
    p = subprocess.run(
        [h.p("/usr/local/bin/bun"), "--no-env-file", "-e", seed_code, h.p("/usr/local/bin/ont"), store_dir, target_day],
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    if p.returncode != 0:
        raise RuntimeError(f"prepare_pg_store failed exit={p.returncode}: {(p.stderr or p.stdout).strip()[-400:]}")

    # Create an empty placeholder so `house.ts:951` skips `seedShiftedStore`; `ont` follows `backend.json`.
    dummy_sqlite = os.path.join(store_dir, "academy_memory.sqlite")
    if os.path.exists(dummy_sqlite):
        raise RuntimeError(f"unexpected sqlite file created during PG seed: {dummy_sqlite}")
    with open(dummy_sqlite, "wb"):
        pass
    os.chmod(dummy_sqlite, 0o600)


def read_fn_stats(stats_path):
    total_with_ro = 0
    total_refused = 0
    processes = 0
    if not os.path.isfile(stats_path):
        return {"fn_with_ro": 0, "fn_ro_refused": 0, "service_processes": 0}
    with open(stats_path, encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except ValueError:
                continue
            processes += 1
            total_with_ro += int(obj.get("fn_with_ro") or 0)
            total_refused += int(obj.get("fn_ro_refused") or 0)
    return {"fn_with_ro": total_with_ro, "fn_ro_refused": total_refused, "service_processes": processes}


def parse_effects_stdout(stdout_text):
    summary = {}
    evening_seconds = None
    mismatches = 0
    p95_alone_fallback = None
    p95_all_fallback = None
    for raw in stdout_text.splitlines():
        if not raw.startswith("{"):
            continue
        try:
            obj = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(obj, dict):
            continue
        name = obj.get("name")
        if name == "w8_summary" and isinstance(obj.get("value"), dict):
            summary = obj["value"]
        elif name == "evening_seconds":
            evening_seconds = obj.get("value")
        elif name == "mismatches":
            mismatches = int(obj.get("value") or 0)
        elif name == "press_time_p95_ms":
            p95_alone_fallback = obj.get("value")
        elif name == "press_time_all_p95_ms":
            p95_all_fallback = obj.get("value")
    return {
        "n_presses": summary.get("n_presses"),
        "n_alone": summary.get("n_alone"),
        "p50_alone_ms": summary.get("p50_alone_ms"),
        "p95_alone_ms": summary.get("p95_alone_ms", p95_alone_fallback),
        "p50_all_ms": summary.get("p50_all_ms"),
        "p95_all_ms": summary.get("p95_all_ms", p95_all_fallback),
        "approve_text_n": summary.get("approve_text_n"),
        "approve_text_p50_ms": summary.get("approve_text_p50_ms"),
        "approve_text_p95_ms": summary.get("approve_text_p95_ms"),
        "top5_kinds": summary.get("top5_kinds", []),
        "top5_all_kinds": summary.get("top5_all_kinds", []),
        "evening_seconds": summary.get("evening_seconds", evening_seconds),
        "mismatches": summary.get("mismatches", mismatches),
        "wrong_ends": summary.get("wrong_ends", 0),
        "wrong_end_items": summary.get("wrong_end_items", []),
    }


def analyze_trace(trace_path, arm, store):
    presses = []
    onts = []
    if not os.path.isfile(trace_path):
        return {"kind": "trace_slow_presses", "arm": arm, "store": store, "error": "trace_missing", "slow_presses": []}
    with open(trace_path, encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except ValueError:
                continue
            if obj.get("kind") == "press":
                presses.append(obj)
            elif obj.get("kind") == "ont":
                onts.append(obj)

    slow = []
    for p in presses:
        ms = float(p.get("ms") or 0)
        if ms <= 150.0:
            continue
        p_start = float(p.get("start") or 0)
        p_end = float(p.get("end") or 0)
        p_tap = p.get("tap")
        own_calls = []
        board_overlaps = []
        for o in onts:
            o_start = float(o.get("start") or 0)
            o_end = float(o.get("end") or 0)
            overlaps = o_start < p_end and o_end > p_start
            taps = o.get("overlap_press_taps") or []
            if p_tap in taps or overlaps:
                entry = {
                    "seq": o.get("seq"),
                    "verb": o.get("verb"),
                    "target": o.get("target"),
                    "ms": o.get("ms"),
                    "stands_back": bool(o.get("stands_back")),
                    "fn_read_only": bool(o.get("fn_read_only")),
                    "exit": o.get("exit"),
                    "stdout_first_ms": o.get("stdout_first_ms"),
                    "stdout_eof_ms": o.get("stdout_eof_ms"),
                    "eof_to_exit_ms": o.get("eof_to_exit_ms"),
                    "ont_elapsed_ms": o.get("ont_elapsed_ms"),
                }
                if o.get("stands_back"):
                    if overlaps:
                        ov_ms = round(max(0.0, min(o_end, p_end) - max(o_start, p_start)), 2)
                        s_rel = "before_press" if o_start < p_start else "during_press"
                        e_rel = "after_press" if o_end > p_end else "during_press"
                        ont_elapsed = o.get("ont_elapsed_ms")
                        fn_ms = o.get("ms")
                        if isinstance(ont_elapsed, (int, float)) and isinstance(fn_ms, (int, float)):
                            part_note = f"sql_ms={ont_elapsed}, outside_sql_ms={round(fn_ms - ont_elapsed, 2)}, eof_to_exit_ms={o.get('eof_to_exit_ms')}"
                        else:
                            part_note = "unknown_from_trace"
                        board_overlaps.append({
                            **entry,
                            "overlap_ms": ov_ms,
                            "when_vs_press": f"started_{s_rel}_ended_{e_rel}",
                            "call_part": part_note,
                        })
                else:
                    own_calls.append(entry)
        slow.append({
            "tap": p_tap,
            "do": p.get("do"),
            "ms": p.get("ms"),
            "status": p.get("status"),
            "is": p.get("is"),
            "code": p.get("code"),
            "own_calls": own_calls,
            "board_readings_overlapping": board_overlaps,
        })
    return {
        "kind": "trace_slow_presses",
        "arm": arm,
        "store": store,
        "total_presses": len(presses),
        "total_ont_calls": len(onts),
        "slow_presses_gt_150ms": len(slow),
        "slow_presses": slow,
    }


def run_one(h, run_idx, arm, traced=False):
    cfg = ARMS[arm]
    store = cfg["store"]
    fn_ro = cfg["fn_read_only"]
    label = f"t{run_idx}" if traced else f"r{run_idx}"
    out_dir = h.p(f"/w8/{label}")
    store_dir = os.path.join(out_dir, "store")
    shutil.rmtree(out_dir, ignore_errors=True)
    os.makedirs(out_dir, mode=0o700, exist_ok=True)
    os.chmod(out_dir, 0o700)

    schema = f"academy_memory_w8_{label}"
    target_day = seoul_today()
    pg_before = None
    sqlite_before = None
    if store == "postgresql":
        prepare_pg_store(h, store_dir, schema, target_day)
        pg_before = pg_row_counts(h, schema)
        sqlite_before = sqlite_file_state(store_dir)

    stats_path = os.path.join(out_dir, "fn-stats.jsonl")
    trace_path = os.path.join(out_dir, "ont-trace.jsonl")
    env = {
        **h.env,
        "HOME": h.p("/root"),
        "BUN_TMPDIR": h.p("/tmp"),
        "TMPDIR": h.p("/tmp"),
        "GANG_A_ROOT": h.root,
    }
    main_ts = h.p("/repo/modules/gang-a/rehearsal/main.ts")
    cmd = [h.p("/usr/local/bin/bun"), "--no-env-file"]
    if fn_ro or traced:
        cmd += ["--preload", PRELOAD]
    if fn_ro:
        env["GANG_A_ONT_FN_READ_ONLY"] = "1"
        env["GANG_A_ONT_FN_STATS"] = stats_path
    if traced:
        env["GANG_A_ONT_TRACE"] = trace_path
    cmd += [main_ts, "--part=2", "--effects=on", f"--out={out_dir}"]

    load_before = [round(x, 2) for x in os.getloadavg()]
    started = time.monotonic()
    p = subprocess.run(
        cmd,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=RUN_TIMEOUT_S,
        check=False,
    )
    wall_s = round(time.monotonic() - started, 2)
    parsed = parse_effects_stdout(p.stdout)
    fn_stats = read_fn_stats(stats_path) if fn_ro else {"fn_with_ro": 0, "fn_ro_refused": 0, "service_processes": 0}

    pg_proof = None
    if store == "postgresql":
        pg_after = pg_row_counts(h, schema)
        sqlite_after = sqlite_file_state(store_dir)
        pg_grew = any(pg_after[t] > pg_before[t] for t in PG_TABLES)
        sqlite_grew = sqlite_after != sqlite_before
        pg_proof = {
            "schema": schema,
            "before": pg_before,
            "after": pg_after,
            "pg_grew": pg_grew,
            "sqlite_before": sqlite_before,
            "sqlite_after": sqlite_after,
            "sqlite_grew": sqlite_grew,
        }
        pg_drop_schema(h, schema)

    failed = (
        p.returncode != 0
        or (parsed["mismatches"] or 0) > 0
        or (parsed["wrong_ends"] or 0) > 0
        or (pg_proof is not None and (not pg_proof["pg_grew"] or pg_proof["sqlite_grew"]))
        or fn_stats["fn_ro_refused"] > 0
    )
    record = {
        "run": label,
        "traced": traced,
        "arm": arm,
        "store": store,
        "fn_read_only": fn_ro,
        "exit": p.returncode,
        "failed": failed,
        "n_presses": parsed["n_presses"],
        "n_alone": parsed["n_alone"],
        "p50_alone_ms": parsed["p50_alone_ms"],
        "p95_alone_ms": parsed["p95_alone_ms"],
        "p95_all_ms": parsed["p95_all_ms"],
        "top5_kinds": parsed["top5_kinds"],
        "evening_seconds": parsed["evening_seconds"],
        "wall_seconds": wall_s,
        "mismatches": parsed["mismatches"],
        "wrong_ends": parsed["wrong_ends"],
        "load_before": load_before,
        "fn_calls_with_ro": fn_stats["fn_with_ro"],
        "fn_ro_refused": fn_stats["fn_ro_refused"],
        **({"pg_proof": pg_proof} if pg_proof is not None else {}),
    }
    if parsed["wrong_end_items"]:
        record["wrong_end_items"] = parsed["wrong_end_items"]
    if failed and p.stderr.strip():
        record["stderr_tail"] = p.stderr.strip().splitlines()[-3:]
    print(json.dumps(record), flush=True)

    if traced:
        analysis = analyze_trace(trace_path, arm, store)
        print(json.dumps(analysis), flush=True)
    return record


def durable_server(h):
    """The test host starts its server with fsync=off; a time is worth nothing so. Starts it again as the real one runs, and reads back what holds."""
    with open(h.p("/evening.json"), encoding="utf-8") as fh:
        settings = json.load(fh)
    h.stop_server()
    h.write("/evening.json", {**settings, "server": []})
    h.start_server()
    said = {}
    for name in ("fsync", "synchronous_commit", "full_page_writes", "shared_buffers"):
        said[name] = h.tool("docker", "exec", "-i", "--user", "postgres", "ap-pg", "psql", "-X", "-q", "-At", "-U", "postgres", "-d", "postgres", "-c", f"SHOW {name};").decode("utf-8").strip()
    if said["fsync"] != "on" or said["synchronous_commit"] != "on":
        raise RuntimeError(f"the server is not durable: {said}")
    h.ap_pg("private-create")
    # One store made and taken away again, so that a fault shows now and not after two evenings.
    probe, schema = h.p("/w8/probe/store"), "academy_memory_w8_probe"
    prepare_pg_store(h, probe, schema, seoul_today())
    said["probe_rows"] = pg_row_counts(h, schema)
    pg_drop_schema(h, schema)
    shutil.rmtree(os.path.dirname(probe))
    disk = subprocess.run(["findmnt", "-no", "FSTYPE,SOURCE", "-T", h.root], capture_output=True, text=True, check=False).stdout.strip()
    return {"kind": "host", "server": said, "root_on": disk or "unknown", "cpus": os.cpu_count()}


def read_pg_postmaster_pid(h):
    info = json.loads(pathlib.Path(h.p("/var/lib/docker/ap-pg.json")).read_text(encoding="utf-8"))
    return int(info["pid"])


def run_ceiling_one(h, mgr, run_idx, host_service_pct, local_ms, reference_ms, service_wrap, runner_wrap):
    label = f"c{run_idx}_{int(host_service_pct)}"
    out_dir = h.p(f"/w12/{label}")
    store_dir = os.path.join(out_dir, "store")
    shutil.rmtree(out_dir, ignore_errors=True)
    os.makedirs(out_dir, mode=0o700, exist_ok=True)
    os.chmod(out_dir, 0o700)

    schema = f"academy_memory_w12_{label}"
    target_day = seoul_today()
    # Prepare the fresh store and baseline counts unthrottled (ap-pg stays outside pg cgroup).
    prepare_pg_store(h, store_dir, schema, target_day)
    pg_before = pg_row_counts(h, schema)
    sqlite_before = sqlite_file_state(store_dir)

    svc_q = scale_quota(host_service_pct, local_ms, reference_ms, period_usec=mgr.period_usec)
    run_q = scale_quota(HOST_RUNNER_PCT, local_ms, reference_ms, period_usec=mgr.period_usec)
    pg_q = scale_quota(HOST_PG_PCT, local_ms, reference_ms, period_usec=mgr.period_usec)
    cpu_max_readback = mgr.set_quotas(svc_q["cpu_max"], run_q["cpu_max"], pg_q["cpu_max"])
    ancestors = mgr.check_ancestors()

    postmaster_pid = read_pg_postmaster_pid(h)
    orig_pg_affinity = set(os.sched_getaffinity(postmaster_pid))
    target_pg_pids = pg_pids(postmaster_pid)
    moved_pg_pids = mgr.move_pids("pg", target_pg_pids, cpus=mgr.cpus)
    if postmaster_pid not in moved_pg_pids:
        raise RuntimeError(f"failed to move postmaster pid {postmaster_pid} into pg cgroup")
    pg_aff_readback = sorted(os.sched_getaffinity(postmaster_pid))

    stat_before = mgr.read_cpu_stat()
    env = {
        **h.env,
        "HOME": h.p("/root"),
        "BUN_TMPDIR": h.p("/tmp"),
        "TMPDIR": h.p("/tmp"),
        "GANG_A_ROOT": h.root,
        "W12_SERVICE_WRAP": service_wrap,
        "W12_RUNNER_WRAP": runner_wrap,
    }
    main_ts = h.p("/repo/modules/gang-a/rehearsal/main.ts")
    cmd = [h.p("/usr/local/bin/bun"), "--no-env-file", main_ts, "--part=2", "--effects=on", f"--out={out_dir}"]
    load_before = [round(x, 2) for x in os.getloadavg()]
    started = time.monotonic()
    timed_out = False
    stdout_text = ""
    stderr_text = ""
    exit_code = None
    proc = subprocess.Popen(
        cmd,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )
    try:
        stdout_text, stderr_text = proc.communicate(timeout=CEILING_TIMEOUT_S)
        exit_code = proc.returncode
    except subprocess.TimeoutExpired:
        timed_out = True
        kill_process_group(proc.pid)
        stdout_text, stderr_text = proc.communicate()
        exit_code = proc.returncode if proc.returncode is not None else -15
    finally:
        wall_s = round(time.monotonic() - started, 2)
        stat_after = mgr.read_cpu_stat()
        live_pg_pids = pg_pids(postmaster_pid)
        mgr.move_pids("idle", live_pg_pids)
        mgr.restore_affinity(live_pg_pids, orig_pg_affinity)
        mgr.clear_quotas()

    parsed = parse_effects_stdout(stdout_text)
    deltas = {name: diff_cpu_stat(stat_before[name], stat_after[name]) for name in ("service", "runner", "pg")}
    summaries = {name: cpu_stat_summary(deltas[name]) for name in ("service", "runner", "pg")}

    pg_after = pg_row_counts(h, schema)
    sqlite_after = sqlite_file_state(store_dir)
    pg_grew = any(pg_after[t] > pg_before[t] for t in PG_TABLES)
    sqlite_grew = sqlite_after != sqlite_before
    pg_proof = {
        "schema": schema,
        "before": pg_before,
        "after": pg_after,
        "pg_grew": pg_grew,
        "sqlite_before": sqlite_before,
        "sqlite_after": sqlite_after,
        "sqlite_grew": sqlite_grew,
    }
    pg_drop_schema(h, schema)

    failed = (
        timed_out
        or exit_code != 0
        or (parsed["mismatches"] or 0) > 0
        or (parsed["wrong_ends"] or 0) > 0
        or not pg_grew
        or sqlite_grew
    )
    record = {
        "run": label,
        "arm": 3,
        "store": "postgresql",
        "fn_read_only": False,
        "exit": exit_code,
        "timed_out": timed_out,
        "failed": failed,
        "n_presses": parsed["n_presses"],
        "n_alone": parsed["n_alone"],
        "p50_alone_ms": parsed["p50_alone_ms"],
        "p95_alone_ms": parsed["p95_alone_ms"],
        "p50_all_ms": parsed["p50_all_ms"],
        "p95_all_ms": parsed["p95_all_ms"],
        "approve_text_n": parsed["approve_text_n"],
        "approve_text_p50_ms": parsed["approve_text_p50_ms"],
        "approve_text_p95_ms": parsed["approve_text_p95_ms"],
        "top5_kinds": parsed["top5_all_kinds"] or parsed["top5_kinds"],
        "evening_seconds": parsed["evening_seconds"],
        "wall_seconds": wall_s,
        "mismatches": parsed["mismatches"],
        "wrong_ends": parsed["wrong_ends"],
        "load_before": load_before,
        "host_quota_pct": {"service": svc_q["host_pct"], "runner": run_q["host_pct"], "pg": pg_q["host_pct"]},
        "local_quota_pct": {"service": svc_q["local_pct"], "runner": run_q["local_pct"], "pg": pg_q["local_pct"]},
        "applied_quota_pct": {"service": svc_q["applied_pct"], "runner": run_q["applied_pct"], "pg": pg_q["applied_pct"]},
        "cpu_max": cpu_max_readback,
        "pinned_cpus": list(mgr.cpus),
        "pin_method": mgr.pin_method,
        "cgroup_method": mgr.method,
        "ancestors": ancestors,
        "ont_get_local_ms": round(local_ms, 2),
        "ont_get_reference_ms": reference_ms,
        "scale_ratio": round(local_ms / reference_ms, 4),
        "cpu_seconds": {k: summaries[k]["cpu_seconds"] for k in ("service", "runner", "pg")},
        "nr_throttled": {k: summaries[k]["nr_throttled"] for k in ("service", "runner", "pg")},
        "throttled_ms": {k: summaries[k]["throttled_ms"] for k in ("service", "runner", "pg")},
        "cpu_stat": deltas,
        "proof": {
            "pg_pids_in_cgroup": moved_pg_pids,
            "pg_affinity": pg_aff_readback,
            "service_cpu_used": deltas["service"]["usage_usec"] > 0,
            "runner_cpu_used": deltas["runner"]["usage_usec"] > 0,
            "pg_cpu_used": deltas["pg"]["usage_usec"] > 0,
        },
        "pg_proof": pg_proof,
    }
    if parsed["wrong_end_items"]:
        record["wrong_end_items"] = parsed["wrong_end_items"]
    if failed and stderr_text.strip():
        record["stderr_tail"] = stderr_text.strip().splitlines()[-3:]
    print(json.dumps(record), flush=True)
    return record


def main_ceiling(args):
    if LACKS:
        print(json.dumps({"error": "missing_prerequisites", "lacks": LACKS}), flush=True)
        return 2
    real_ont = shutil.which("ont")
    if not real_ont:
        print(json.dumps({"error": "missing_prerequisites", "lacks": ["ont"]}), flush=True)
        return 2
    real_ont = os.path.realpath(real_ont)

    if args.reference_ms <= 0 or args.period_ms < 1 or args.bench_calls < 1:
        print(json.dumps({"error": "invalid_args", "reference_ms": args.reference_ms, "period_ms": args.period_ms, "bench_calls": args.bench_calls}), flush=True)
        return 2
    if args.only is not None:
        if args.only <= 0:
            print(json.dumps({"error": "invalid_only", "only": args.only}), flush=True)
            return 2
        order = (args.only,)
    else:
        order = CEILING_ORDER

    period_usec = args.period_ms * 1000
    try:
        cpus = pick_two_cpus()
        mgr = CgroupManager.acquire(cpus=cpus, period_usec=period_usec)
    except CeilingUnavailable as exc:
        print(json.dumps({"error": exc.code, "reasons": exc.reasons, "exit": EXIT_NO_CEILING}), flush=True)
        return EXIT_NO_CEILING

    h = None
    try:
        h = Host.new(real_rehearsal=True)
        patch_scratch_rehearsal(h, with_ceiling_wrappers=True)
        print(json.dumps(durable_server(h)), flush=True)

        # Measure real `ont get` CPU cost unthrottled on a fresh PG store, pinned to the same 2 CPUs.
        scale_dir = h.p("/w12/scale/store")
        scale_schema = "academy_memory_w12_scale"
        prepare_pg_store(h, scale_dir, scale_schema, seoul_today())
        try:
            bench_env = {
                "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
                "HOME": h.p("/root"),
                "ONT_ROLE": "academy",
                "LC_ALL": "C.UTF-8",
            }
            bench = measure_ont_get_cpu_ms(real_ont, scale_dir, bench_env, calls=args.bench_calls, cpus=cpus)
        finally:
            pg_drop_schema(h, scale_schema)
            shutil.rmtree(os.path.dirname(scale_dir), ignore_errors=True)

        local_ms = bench["median_ms"]
        print(json.dumps({
            "kind": "w12_scale",
            "local_median_ms": local_ms,
            "local_min_ms": bench["min_ms"],
            "local_max_ms": bench["max_ms"],
            "calls": bench["calls"],
            "reference_ms": args.reference_ms,
            "ratio": round(local_ms / args.reference_ms, 4),
            "ont_bin": bench["ont_bin"],
            "cpus": list(cpus),
            "period_usec": period_usec,
            "cgroup_method": mgr.method,
            "pin_method": mgr.pin_method,
            "ancestors": mgr.check_ancestors(),
        }), flush=True)

        wrap_dir = h.p("/w12/wrap")
        os.makedirs(wrap_dir, mode=0o700, exist_ok=True)
        service_wrap = mgr.write_wrapper(os.path.join(wrap_dir, "service"), "service")
        runner_wrap = mgr.write_wrapper(os.path.join(wrap_dir, "runner"), "runner")

        results = []
        for idx, host_svc_pct in enumerate(order, start=1):
            results.append(
                run_ceiling_one(h, mgr, idx, host_svc_pct, local_ms, args.reference_ms, service_wrap, runner_wrap)
            )
        levels = (args.only,) if args.only is not None else SERVICE_LEVELS
        print(json.dumps(summarize_ceiling_runs(results, levels=levels)), flush=True)
        return 1 if any(r["failed"] for r in results) else 0
    finally:
        if h is not None:
            h.gone()
        mgr.close()


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="W8 / W12 gang-a evening press-latency measurement driver.")
    parser.add_argument("--ceiling", action="store_true", help="Run W12 PostgreSQL evenings under cgroup v2 CPU ceilings.")
    parser.add_argument("--reference-ms", type=float, default=DEFAULT_REFERENCE_MS, help="Real-host median `ont get` CPU ms (default: 67).")
    parser.add_argument("--only", type=int, default=None, help="Run a single real-host service CPU quota percentage (e.g. --only 60).")
    parser.add_argument("--period-ms", type=int, default=PERIOD_USEC // 1000, help="cgroup v2 cpu.max period in ms (default: 100).")
    parser.add_argument("--bench-calls", type=int, default=BENCH_CALLS, help="Number of real `ont get` calls for scale benchmark (default: 30).")
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    if args.ceiling:
        return main_ceiling(args)
    if LACKS:
        print(json.dumps({"error": "missing_prerequisites", "lacks": LACKS}), flush=True)
        return 2
    h = Host.new(real_rehearsal=True)
    try:
        patch_scratch_rehearsal(h)
        print(json.dumps(durable_server(h)), flush=True)
        results = []
        for idx, arm in enumerate(RUN_ORDER, start=1):
            results.append(run_one(h, idx, arm, traced=False))
        for arm in (1, 2, 3, 4):
            pair = [r for r in results if r["arm"] == arm]
            print(json.dumps({
                "arm": arm,
                "store": ARMS[arm]["store"],
                "fn_read_only": ARMS[arm]["fn_read_only"],
                "p95_alone_ms": [r["p95_alone_ms"] for r in pair],
                "p95_all_ms": [r["p95_all_ms"] for r in pair],
                "failed": [r["failed"] for r in pair],
            }), flush=True)
        for idx, arm in enumerate(TRACED_ARMS, start=1):
            run_one(h, idx, arm, traced=True)
        any_failed = any(r["failed"] for r in results)
        return 1 if any_failed else 0
    finally:
        h.gone()


if __name__ == "__main__":
    sys.exit(main())
