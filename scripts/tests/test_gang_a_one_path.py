"""One evening path walked with the REAL rehearsal (evening_host.py with real_rehearsal=True):
`install --to release`, `rehearse` part 1 unjudged (expected `not_judged`), `judge.ts pairs` + invented judge
answers, `rehearse` part 1 with `--judged`, `rehearse` part 2 with effects on (checking network isolation),
`install --to database`, `install --word B` (steps 7-10), one `write_record` press over the service socket
read back via `ont`, `left --day`, 40-press speed readings on PostgreSQL and on a version 7 SQLite export,
stopping PostgreSQL during a press and restarting it, and `back` (checking notes and `edu-academy-memory`).

Does not stop at the first refusal: prints one JSON line per step
{step, exit, code, seconds, red: [...]} and fails at the end if any step was refused, not walked, or emitted
a red line (or if left/back ran on version 6, or if part 2 ran on a host with non-lo network interfaces).

Run on the PC with `evening.pack` in the root of the worktree and `bin/ont` first in PATH:

    python3 -B scripts/tests/test_gang_a_one_path.py -v
"""
import base64
import contextlib
import datetime as dt
import hashlib
import http.client
import json
import os
import pathlib
import re
import shutil
import signal
import socket
import sqlite3
import statistics
import subprocess
import sys
import time
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from evening_host import GUARD_DIR, GUARD_UNITS, KEEP, LACKS, LIFECYCLE, STORE, WORDS, Host  # noqa: E402
from test_gang_a_evening import DATABASE, RELEASE  # noqa: E402

TODAY = "2027-01-11"
BENCH_DAY = "2027-01-13"
STOP_DAY = "2027-01-14"
TRACE_DAY = "2027-01-15"
VEGA = "900000000001"
PAGE_SOCKET = "/run/gang-a/page.sock"
SERVICE_UNIT = "/etc/systemd/system/gang-a.service"
TAPS_FILE = "/var/lib/gang-a/service/taps.jsonl"
REHEARSAL_WORK = "/var/tmp/gang-a-rehearsal"
NAMESPACE = {"instance": "vps://palantirkc", "account": "root"}
PRESSED_MEMO = "w6-invented-memo-line-2027-01-11"
PRESSED_TAP = "w6-one-press-0001"
STOP_MEMO = "w6-invented-while-pg-down"
STOP_TAP = "w6-stop-press-0001"
BENCH_PRESSES = 40
ONT_TRACE = str(pathlib.Path(__file__).resolve().parent / "ont_trace.ts")
TINY_PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
PG_SKIPPED_KINDS = [
    {"kind": "approve_text", "why": "effects is off on the installed service after word B (kind_locked); requires an open job view with matching digest"},
    {"kind": "request_effect", "why": "effects is off on the installed service after word B (kind_locked); requires an open job view with matching digest"},
    {"kind": "cancel", "why": "needs an open effect; none exist while effects is off"},
    {"kind": "still_yes", "why": "needs an open effect; none exist while effects is off"},
    {"kind": "his_word", "why": "needs an open effect awaiting confirmation; none exist while effects is off"},
    {"kind": "count_sheets", "why": "needs an open print effect; none exist while effects is off"},
    {"kind": "see_stray", "why": "needs a stray_effect object from a restore; no restore has occurred"},
    {"kind": "see_restore", "why": "needs a store_restore object from a restore; no restore has occurred"},
    {"kind": "start_rule", "why": "needs a stopped proposing_rule; the invented class has 0 proposing_rule objects and no runner registers them"},
    {"kind": "keep_there", "why": "needs jobs.seen.there from a live runner read of the LMS; no live LMS exists on the test host"},
]


def setUpModule():
    if LACKS:
        raise unittest.SkipTest(f"not here: {', '.join(LACKS)} (run it on the PC with evening.pack and ont on PATH)")


def _red_lines(stdout_text):
    red = []
    for raw in stdout_text.splitlines():
        if not raw.startswith("{"):
            continue
        try:
            obj = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(obj, dict) or "name" not in obj or "ok" not in obj:
            continue
        if obj["ok"] is not True and not ("limit" in obj and obj["limit"] is None and obj["ok"] is None):
            red.append({"name": obj["name"], "value": obj.get("value"), "limit": obj.get("limit")})
    return red


def _last_json(stdout_text):
    last = {}
    for raw in stdout_text.splitlines():
        if not raw.startswith("{"):
            continue
        try:
            obj = json.loads(raw)
        except ValueError:
            continue
        if isinstance(obj, dict):
            last = obj
    return last


def _step_json(stdout_text, step_name):
    found = {}
    for raw in stdout_text.splitlines():
        if not raw.startswith("{"):
            continue
        try:
            obj = json.loads(raw)
        except ValueError:
            continue
        if isinstance(obj, dict) and obj.get("step") == step_name:
            found = obj
    return found


def _write_lists(h):
    """Invented rehearsal lists matching REHEARSAL_LISTS and _read_regular_list_file in scripts/gang-a-install."""
    lists = h.p("/rehearsal-lists")
    notes = os.path.join(lists, "notes")
    os.makedirs(notes, mode=0o700, exist_ok=True)
    os.chmod(lists, 0o700)
    os.chmod(notes, 0o700)

    note_name = f"{TODAY}.notes"
    note_path = os.path.join(notes, note_name)
    with open(note_path, "wb") as fh:
        fh.write(b"invented note: attended, memo written\n")
    os.chmod(note_path, 0o600)

    d1 = [
        {
            "id": "d-att",
            "day": TODAY,
            "pupil": VEGA,
            "field": "attendance",
            "kind": "attendance",
            "value": "Y",
            "source": {"file": note_name, "line": 1},
            "after_save": False,
        },
        {
            "id": "d-memo",
            "day": TODAY,
            "pupil": VEGA,
            "field": "memo",
            "kind": "memo",
            "value": "- Invented memo",
            "source": {"file": note_name, "line": 1},
            "after_save": False,
        },
    ]
    r1 = [
        {"of": "d-att", "day": TODAY, "pupil": VEGA, "kind": "attendance", "value": "Y"},
        {"of": "d-memo", "day": TODAY, "pupil": VEGA, "kind": "memo", "value": "- Invented memo"},
    ]
    # Saved row on 2027-01-11 carries dailyTestAssessment "0" (no DailyTest); note does not mention it.
    # RESOLUTION_PRESS_KINDS has no press for "0", so r2 marks it outside while d2 names its sid.
    d2 = [
        {
            "id": "d2-dt",
            "sid": f"s-{TODAY}-{VEGA}-daily_test-0",
            "day": TODAY,
            "pupil": VEGA,
            "field": "daily_test",
            "kind": "no_daily_test",
            "value": "0",
            "source": "from_record",
            "after_save": False,
        },
    ]
    r2 = [
        {
            "of": "d2-dt",
            "day": TODAY,
            "pupil": VEGA,
            "kind": "outside",
            "why": "no_daily_test",
        },
    ]
    files = {
        "d1.jsonl": "".join(json.dumps(x) + "\n" for x in d1).encode("utf-8"),
        "r1.jsonl": "".join(json.dumps(x) + "\n" for x in r1).encode("utf-8"),
        "d2.jsonl": "".join(json.dumps(x) + "\n" for x in d2).encode("utf-8"),
        "r2.jsonl": "".join(json.dumps(x) + "\n" for x in r2).encode("utf-8"),
    }
    for name, data in files.items():
        path = os.path.join(lists, name)
        with open(path, "wb") as fh:
            fh.write(data)
        os.chmod(path, 0o600)
    return lists, notes


def _freeze_lists(h, lists, notes):
    """Freeze d1, r1, d2, r2 using the real `modules/gang-a/rehearsal/main.ts freeze` CLI."""
    release_main = h.p("/opt/gang-a/current/modules/gang-a/rehearsal/main.ts")
    main_ts = release_main if os.path.isfile(release_main) else h.p("/repo/modules/gang-a/rehearsal/main.ts")
    specs = (
        ("d", "d1.jsonl", "first"),
        ("r", "r1.jsonl", "first"),
        ("d", "d2.jsonl", "second"),
        ("r", "r2.jsonl", "second"),
    )
    started = time.monotonic()
    red = []
    exit_code = 0
    code = None
    for target, name, list_kind in specs:
        src = os.path.join(lists, name)
        out_freeze = f"{src}.freeze.json"
        cmd = [
            h.p("/usr/local/bin/bun"),
            "--no-env-file",
            main_ts,
            "freeze",
            f"--{target}={src}",
            f"--notes={notes}",
            f"--out={out_freeze}",
            f"--list={list_kind}",
        ]
        p = subprocess.run(cmd, env=h.env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
        red.extend(_red_lines(p.stdout))
        if p.returncode != 0:
            exit_code = p.returncode
            last = _last_json(p.stdout)
            code = last.get("value") if "value" in last else (p.stderr.strip().splitlines()[-1] if p.stderr.strip() else "freeze_failed")
            break
    return {
        "step": "freeze_lists",
        "exit": exit_code,
        "code": code,
        "seconds": round(time.monotonic() - started, 3),
        "red": red,
    }


def _run_step(h, step, *argv):
    started = time.monotonic()
    resolved = [h.p(a[1:]) if a.startswith("@") else a for a in argv]
    p = h.begin(*resolved)
    out, err = p.communicate(timeout=900)
    out_text = out.decode("utf-8", "replace")
    err_text = err.decode("utf-8", "replace")
    h.said = out_text + err_text
    last = _last_json(out_text)
    code = None if p.returncode == 0 else (last.get("error", {}) if isinstance(last.get("error"), dict) else {}).get("code")
    return {
        "step": step,
        "exit": p.returncode,
        "code": code,
        "seconds": round(time.monotonic() - started, 3),
        "red": _red_lines(out_text),
        **({"detail": last["error"].get("detail")} if p.returncode and isinstance(last.get("error"), dict) else {}),
    }


def _non_lo_interfaces():
    try:
        return sorted(name for name in os.listdir("/sys/class/net") if name != "lo")
    except OSError:
        return sorted({name for _, name in socket.if_nameindex() if name != "lo"})


def _rehearsal_work_left(h):
    base = h.p(REHEARSAL_WORK)
    if not os.path.isdir(base):
        return []
    return sorted(os.listdir(base))


def _make_judged(h, report_path):
    """Build key.json, judge1.jsonl and judge2.jsonl using the real judge.ts pairs CLI from the unjudged run."""
    release_judge = h.p("/opt/gang-a/current/modules/gang-a/rehearsal/judge.ts")
    judge_ts = release_judge if os.path.isfile(release_judge) else h.p("/repo/modules/gang-a/rehearsal/judge.ts")
    judged = h.p("/rehearsal-judged")
    os.makedirs(judged, mode=0o700, exist_ok=True)
    os.chmod(judged, 0o700)
    started = time.monotonic()
    cmd = [
        h.p("/usr/local/bin/bun"),
        "--no-env-file",
        judge_ts,
        "pairs",
        f"--report={report_path}",
        f"--out={judged}",
        "--seed=1",
    ]
    pupils = h.p(f"{KEEP}/pupils.json")
    if os.path.isfile(pupils):
        cmd.append(f"--pupils={pupils}")
    p = subprocess.run(cmd, env=h.env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
    red = _red_lines(p.stdout)
    code = None
    if p.returncode != 0:
        last = _last_json(p.stdout)
        code = last.get("value") if "value" in last else (p.stderr.strip().splitlines()[-1] if p.stderr.strip() else "judge_pairs_failed")
        return judged, {
            "step": "judge_pairs",
            "exit": p.returncode,
            "code": code,
            "seconds": round(time.monotonic() - started, 3),
            "red": red,
        }
    key_path = os.path.join(judged, "key.json")
    with open(key_path, encoding="utf-8") as kf:
        key_items = json.load(kf)["items"]
    pairs_path = os.path.join(judged, "pairs.jsonl")
    answers = []
    with open(pairs_path, encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line:
                continue
            item = json.loads(line)
            planted = bool(key_items[item["id"]]["planted"])
            answers.append(json.dumps({
                "id": item["id"],
                "said": not planted,
                "by": [ol["id"] for ol in item.get("other_lines", [])[:1]] if not planted else [],
                "lacks": "" if not planted else "invented judge: planted false",
            }))
    body = ("\n".join(answers) + ("\n" if answers else "")).encode("utf-8")
    for name in ("judge1.jsonl", "judge2.jsonl"):
        path = os.path.join(judged, name)
        with open(path, "wb") as fh:
            fh.write(body)
        os.chmod(path, 0o600)
    if os.path.isfile(key_path):
        os.chmod(key_path, 0o600)
    return judged, {
        "step": "judge_pairs",
        "exit": 0,
        "code": None,
        "seconds": round(time.monotonic() - started, 3),
        "red": red,
        "pairs": len(answers),
    }


def _rehearsal_dirs(h):
    keep_dir = h.p(KEEP)
    if not os.path.isdir(keep_dir):
        return set()
    return {n for n in os.listdir(keep_dir) if n.startswith("rehearsal-")}


def _why_line(part, rehearsal_dir):
    fault = None
    missed = []
    if rehearsal_dir:
        fault_path = os.path.join(rehearsal_dir, "fault.txt")
        if os.path.isfile(fault_path) and not os.path.islink(fault_path):
            try:
                with open(fault_path, "r", encoding="utf-8", errors="replace") as fh:
                    first = fh.readline().rstrip("\r\n")
                    fault = first if first else None
            except OSError:
                fault = None
        report_path = os.path.join(rehearsal_dir, "report.json")
        if os.path.isfile(report_path) and not os.path.islink(report_path):
            try:
                with open(report_path, encoding="utf-8") as fh:
                    report = json.load(fh)
            except (OSError, ValueError):
                report = {}
            comparison = report.get("comparison") if isinstance(report, dict) else None
            raw_misses = comparison.get("misses") if isinstance(comparison, dict) else None
            if isinstance(raw_misses, list):
                for m in raw_misses:
                    if not isinstance(m, dict):
                        continue
                    missed.append({
                        "day": m.get("day"),
                        "field": m.get("field"),
                        "cause": m.get("cause"),
                        **({"code": m["code"]} if m.get("code") is not None else {}),
                        "value": m.get("expected", ""),
                        "instead": m.get("actual", ""),
                    })
    return {"step": "why", "part": part, "fault": fault, "missed": missed}


class _UnixHTTP(http.client.HTTPConnection):
    def __init__(self, path, timeout=15.0):
        super().__init__("gang-a", timeout=timeout)
        self._unix_path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self._unix_path)


def _unix_http(sock_path, method, path, headers, body=None, timeout=15.0):
    conn = _UnixHTTP(sock_path, timeout=timeout)
    try:
        conn.request(method, path, body=body, headers=headers)
        resp = conn.getresponse()
        raw = resp.read(1 << 22)
        try:
            parsed = json.loads(raw)
        except ValueError:
            parsed = None
        return resp.status, parsed, raw.decode("utf-8", "replace")
    except (OSError, http.client.HTTPException) as e:
        return 0, None, str(e)
    finally:
        conn.close()


def _ont_json(h, store_dir, *argv, ask=None):
    data = json.dumps(ask).encode("utf-8") if ask is not None else b"{}"
    p = subprocess.run(
        [h.p("/usr/local/bin/ont"), "--sql-store", store_dir, *argv],
        env=h.env,
        input=data,
        capture_output=True,
        timeout=30,
        check=False,
    )
    try:
        return p.returncode, json.loads(p.stdout.decode("utf-8", "replace"))
    except ValueError:
        return p.returncode, {"raw_err": p.stderr.decode("utf-8", "replace")}


def _ont_get(h, store_dir, obj_type, native_key):
    code, doc = _ont_json(h, store_dir, "get", ask={"id": {"object_type": obj_type, "namespace": NAMESPACE, "native_key": native_key}})
    if code != 0 or not isinstance(doc, dict):
        return "", {}
    objs = (doc.get("result") or {}).get("objects") or []
    if not objs:
        return "", {}
    obj = objs[0]
    head = obj.get("head") or ""
    obs = next((x for x in obj.get("observations") or [] if x.get("revision") == head), {})
    fields = {k: v.get("value") for k, v in (obs.get("fields") or {}).items() if isinstance(v, dict) and v.get("kind") == "value"}
    return head, fields


def _ont_search(h, store_dir, obj_type, limit=50):
    code, doc = _ont_json(h, store_dir, "search", ask={"object_type": obj_type, "limit": limit})
    if code != 0 or not isinstance(doc, dict):
        return []
    out = []
    for obj in (doc.get("result") or {}).get("objects") or []:
        head = obj.get("head") or {}
        rev = head.get("revision") or ""
        fields = {k: v.get("value") for k, v in (head.get("fields") or {}).items() if isinstance(v, dict) and v.get("kind") == "value"}
        out.append({"key": obj["id"]["native_key"], "revision": rev, "fields": fields})
    return out


def _send_press(sock_path, login, origin, payload):
    headers = {
        "tailscale-user-login": login,
        "origin": origin,
        "content-type": "application/json",
    }
    t0 = time.monotonic()
    status, parsed, raw = _unix_http(sock_path, "POST", "/api/press", headers, body=json.dumps(payload).encode("utf-8"))
    elapsed_ms = (time.monotonic() - t0) * 1000.0
    return status, parsed if isinstance(parsed, dict) else {"raw": raw}, elapsed_ms


def _put_photo(sock_path, login, origin, data):
    digest = hashlib.sha256(data).hexdigest()
    headers = {
        "tailscale-user-login": login,
        "origin": origin,
        "content-type": "image/png",
    }
    status, _, _ = _unix_http(sock_path, "PUT", f"/api/photo/{digest}", headers, body=data)
    return status, digest


def _pupil_key(h, slug="vega-star"):
    pupils = h.json(f"{KEEP}/pupils.json", {})
    if isinstance(pupils, dict) and slug in pupils:
        return pupils[slug]
    code, doc = _ont_json(h, h.p(STORE), "search", ask={"object_type": "student", "limit": 200})
    if code == 0 and isinstance(doc, dict):
        for o in (doc.get("result") or {}).get("objects") or []:
            fields = (o.get("head") or {}).get("fields") or {}
            if (fields.get("slug") or {}).get("value") == slug:
                return o["id"]["native_key"]
    return ""


def _press_record(sock_path, login, origin, student, day, revision, memo_text, tap):
    payload = {
        "tap": tap,
        "at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "device": "pc",
        "saw": {f"lesson_record:{student}|{day}": revision},
        "do": "write_record",
        "student": student,
        "day": day,
        "text": {"lesson_memo": memo_text},
        "own_fields": ["lesson_memo"],
    }
    headers = {
        "tailscale-user-login": login,
        "origin": origin,
        "content-type": "application/json",
    }
    t0 = time.monotonic()
    status, parsed, raw = _unix_http(sock_path, "POST", "/api/press", headers, body=json.dumps(payload).encode("utf-8"))
    elapsed_ms = (time.monotonic() - t0) * 1000.0
    return status, parsed if isinstance(parsed, dict) else {"raw": raw}, elapsed_ms


def _wait_store_state(sock_path, login, want, timeout=20.0):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        status, parsed, _ = _unix_http(sock_path, "GET", "/api/health", {"tailscale-user-login": login})
        if status == 200 and isinstance(parsed, dict):
            last = parsed.get("store")
            if last == want:
                return True, last
        time.sleep(0.25)
    return False, last


def _check_notes(notes_dir, day, needle):
    if not notes_dir or not os.path.isdir(notes_dir):
        return {"files": [], "lines": 0, "has_pressed_line": False}
    matched = sorted(n for n in os.listdir(notes_dir) if n.endswith((f"-{day}.notes", f"-{day}.txt")))
    all_lines = []
    for name in matched:
        with open(os.path.join(notes_dir, name), "r", encoding="utf-8", errors="replace") as fh:
            all_lines.extend(fh.read().splitlines())
    return {
        "files": matched,
        "lines": len(all_lines),
        "has_pressed_line": any(needle in line for line in all_lines),
    }


def _tap_in_journal(taps_path, tap):
    if not os.path.isfile(taps_path):
        return False
    with open(taps_path, "r", encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            raw = raw.strip()
            if not raw:
                continue
            try:
                obj = json.loads(raw)
            except ValueError:
                continue
            if isinstance(obj, dict) and obj.get("tap") == tap:
                return True
    return False


def _median(values):
    return round(float(statistics.median(values)), 2) if values else None


def _target_key(target):
    if isinstance(target, list):
        return tuple(str(x) for x in target)
    return target


def _merge_covered_ms(intervals, win_start, win_end):
    clipped = []
    for s, e in intervals:
        cs = max(s, win_start)
        ce = min(e, win_end)
        if ce > cs:
            clipped.append((cs, ce))
    if not clipped:
        return 0.0
    clipped.sort()
    cur_s, cur_e = clipped[0]
    total = 0.0
    for s, e in clipped[1:]:
        if s <= cur_e:
            if e > cur_e:
                cur_e = e
        else:
            total += cur_e - cur_s
            cur_s, cur_e = s, e
    total += cur_e - cur_s
    return total


def _group_rounds(calls):
    ordered = sorted(calls, key=lambda c: (c.get("start", 0.0), c.get("end", 0.0)))
    rounds = []
    cur = []
    cur_end = None
    for c in ordered:
        s = float(c.get("start", 0.0))
        e = float(c.get("end", 0.0))
        if cur_end is None or s < cur_end:
            cur.append(c)
            cur_end = e if cur_end is None else max(cur_end, e)
        else:
            rounds.append(cur)
            cur = [c]
            cur_end = e
    if cur:
        rounds.append(cur)
    return rounds


def _summarize_trace(trace_path, store_name, include_top5=False):
    if not os.path.isfile(trace_path):
        return [], None
    presses = []
    ont_calls = []
    with open(trace_path, "r", encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            raw = raw.strip()
            if not raw:
                continue
            try:
                row = json.loads(raw)
            except ValueError:
                continue
            if not isinstance(row, dict):
                continue
            if row.get("kind") == "press":
                presses.append(row)
            elif row.get("kind") == "ont":
                ont_calls.append(row)

    by_kind = {}
    all_ms = []
    for p in presses:
        ps = float(p.get("start", 0.0))
        pe = float(p.get("end", ps))
        p_ms = float(p.get("ms", pe - ps))
        p_tap = p.get("tap")
        p_do = str(p.get("do") or "?")
        all_ms.append(p_ms)
        overlapping_presses = sum(
            1 for other in presses
            if other is not p and float(other.get("start", 0.0)) < pe and float(other.get("end", 0.0)) > ps
        )
        own = []
        board = []
        beat = []
        for c in ont_calls:
            cs = float(c.get("start", 0.0))
            ce = float(c.get("end", cs))
            if not (cs < pe and ce > ps):
                continue
            if c.get("stands_back"):
                board.append(c)
                continue
            if c.get("verb") == "log" and c.get("target") == "head_seq":
                beat.append(c)
                continue
            taps = c.get("overlap_press_taps") or []
            if (p_tap and p_tap in taps) or (not taps and overlapping_presses == 0 and cs >= ps and cs <= pe):
                own.append(c)

        rounds = _group_rounds(own)
        covered = _merge_covered_ms([(float(c.get("start", 0.0)), float(c.get("end", 0.0))) for c in own], ps, pe)
        uncovered = max(0.0, p_ms - covered)
        read_counts = {}
        read_meta = {}
        for c in own:
            rh = c.get("req_hash")
            if not rh:
                continue
            rk = (c.get("verb"), rh)
            read_counts[rk] = read_counts.get(rk, 0) + 1
            read_meta[rk] = (c.get("verb"), c.get("target"))
        repeated = [
            {"verb": read_meta[rk][0], "target": read_meta[rk][1], "count": cnt}
            for rk, cnt in read_counts.items()
            if cnt > 1
        ]
        shape = tuple(
            tuple((c.get("verb"), _target_key(c.get("target"))) for c in sorted(r, key=lambda x: (str(x.get("verb")), str(x.get("target")))))
            for r in rounds
        )
        by_kind.setdefault(p_do, []).append({
            "ms": p_ms,
            "calls": len(own),
            "rounds": [sorted(r, key=lambda x: (str(x.get("verb")), str(x.get("target")))) for r in rounds],
            "shape": shape,
            "uncovered_ms": uncovered,
            "repeated_count": sum(r["count"] - 1 for r in repeated),
            "repeated": repeated,
            "board_count": len(board),
            "beat_count": len(beat),
            "ambiguous": overlapping_presses > 0,
            "is": p.get("is"),
            "status": p.get("status"),
            "code": p.get("code"),
        })

    lines = []
    top5_candidates = []
    evening_p95 = _percentile(all_ms, 95) if include_top5 else None
    for kind in sorted(by_kind):
        items = by_kind[kind]
        shape_groups = {}
        for it in items:
            shape_groups.setdefault(it["shape"], []).append(it)
        modal_shape, modal_items = max(shape_groups.items(), key=lambda kv: len(kv[1]))
        rounds_out = []
        for r_idx in range(len(modal_shape)):
            calls_out = []
            for c_idx in range(len(modal_shape[r_idx])):
                verb, target_key = modal_shape[r_idx][c_idx]
                target = list(target_key) if isinstance(target_key, tuple) else target_key
                c_ms = [float(it["rounds"][r_idx][c_idx].get("ms", 0.0)) for it in modal_items]
                calls_out.append({"verb": verb, "target": target, "median_ms": _median(c_ms)})
            rounds_out.append(calls_out)
        call_counts = [it["calls"] for it in items]
        board_counts = [it["board_count"] for it in items]
        beat_counts = [it["beat_count"] for it in items]
        rep_summary = {}
        for it in items:
            for r in it["repeated"]:
                rk = (r["verb"], _target_key(r["target"]))
                rep_summary[rk] = max(rep_summary.get(rk, 0), r["count"])
        ambiguous_n = sum(1 for it in items if it["ambiguous"])
        entry = {
            "step": "trace_kind",
            "store": store_name,
            "kind": kind,
            "n": len(items),
            "median_ms": _median([it["ms"] for it in items]),
            "calls": int(round(statistics.median(call_counts))),
            **({"calls_range": [min(call_counts), max(call_counts)]} if min(call_counts) != max(call_counts) else {}),
            "rounds": rounds_out,
            **({"shape_n": len(modal_items), "shape_total": len(items)} if len(shape_groups) > 1 else {}),
            "uncovered_ms": _median([it["uncovered_ms"] for it in items]),
            "repeated_reads": max(it["repeated_count"] for it in items),
            **({"repeated_read_kinds": [{"verb": v, "target": list(t) if isinstance(t, tuple) else t, "count": cnt} for (v, t), cnt in sorted(rep_summary.items())]} if rep_summary else {}),
            "board_concurrent": {
                "presses_with_board": sum(1 for x in board_counts if x > 0),
                "median_calls": int(round(statistics.median(board_counts))),
                "max_calls": max(board_counts),
            },
            **({"beat_concurrent": sum(1 for x in beat_counts if x > 0)} if any(beat_counts) else {}),
            "attribution": "tap_and_time_overlap" if ambiguous_n else "time_overlap_single_press",
            **({"ambiguous_presses": ambiguous_n} if ambiguous_n else {}),
        }
        non_kept = sorted({f"{it['is']}:{it['code']}" for it in items if it.get("is") != "kept"})
        if non_kept:
            entry["non_kept"] = non_kept
        lines.append(entry)
        if include_top5 and evening_p95 is not None:
            top5_candidates.append({
                "kind": kind,
                "n": len(items),
                "p95_ms": _percentile([it["ms"] for it in items], 95),
                "median_ms": entry["median_ms"],
                "n_at_or_above_p95": sum(1 for it in items if it["ms"] >= evening_p95),
            })

    top5_line = None
    if include_top5:
        top5 = sorted(top5_candidates, key=lambda x: (-(x["p95_ms"] or 0.0), -x["n_at_or_above_p95"], x["kind"]))[:5]
        top5_line = {
            "step": "trace_top5_p95",
            "store": store_name,
            "evening_presses": len(presses),
            "evening_p95_ms": evening_p95,
            "top5": top5,
        }
    return lines, top5_line


def _trace_sqlite_evening(h):
    release_main = h.p("/opt/gang-a/current/modules/gang-a/rehearsal/main.ts")
    main_ts = release_main if os.path.isfile(release_main) else h.p("/repo/modules/gang-a/rehearsal/main.ts")
    out_dir = h.p("/sqlite-trace-out")
    trace_path = h.p("/sqlite-trace.jsonl")
    shutil.rmtree(out_dir, ignore_errors=True)
    os.makedirs(out_dir, mode=0o700, exist_ok=True)
    if os.path.lexists(trace_path):
        os.unlink(trace_path)
    env = {
        **h.env,
        "HOME": h.p("/root"),
        "BUN_TMPDIR": h.p("/tmp"),
        "TMPDIR": h.p("/tmp"),
        "GANG_A_ROOT": h.root,
        "GANG_A_ONT_TRACE": trace_path,
    }
    started = time.monotonic()
    p = subprocess.run(
        [h.p("/usr/local/bin/bun"), "--no-env-file", "--preload", ONT_TRACE, main_ts, "--part=2", "--effects=on", f"--out={out_dir}"],
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=900,
        check=False,
    )
    lines, top5_line = _summarize_trace(trace_path, "sqlite", include_top5=True)
    for line in lines:
        print(json.dumps(line), flush=True)
    if top5_line is not None:
        print(json.dumps(top5_line), flush=True)
    red = [] if lines else [{"name": "sqlite_trace_empty", "value": p.returncode, "limit": ">0 kinds"}]
    return {
        "step": "trace_sqlite",
        "exit": 0 if lines else 1,
        "code": None if lines else "trace_empty",
        "seconds": round(time.monotonic() - started, 3),
        "red": red,
        "kinds": len(lines),
        "rehearsal_exit": p.returncode,
        "rehearsal_red": _red_lines(p.stdout),
    }


def _restart_pg_service(h, trace_path=None, preload_path=None):
    env = {**h.env}
    if trace_path and preload_path:
        env["GANG_A_ONT_TRACE"] = trace_path
        env["GANG_A_ONT_TRACE_PRELOAD"] = preload_path
    p = subprocess.run(
        [h.p("/usr/bin/systemctl"), "restart", "gang-a.service"],
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    return p.returncode == 0


def _trace_pg_presses(h, sock_path, login, origin, student, teacher):
    trace_path = h.p("/pg-trace.jsonl")
    if os.path.lexists(trace_path):
        os.unlink(trace_path)
    store_dir = h.p(STORE)
    started = time.monotonic()
    if not _restart_pg_service(h, trace_path, ONT_TRACE):
        return {"step": "trace_pg", "exit": 1, "code": "service_restart_failed", "seconds": 0.0, "red": [{"name": "pg_trace_restart", "value": False, "limit": True}]}
    try:
        ready, last_state = _wait_store_state(sock_path, login, "here", timeout=30.0)
        if not ready:
            return {"step": "trace_pg", "exit": 1, "code": f"service_not_ready:{last_state}", "seconds": round(time.monotonic() - started, 3), "red": [{"name": "pg_trace_ready", "value": last_state, "limit": "here"}]}
        # Ensure at least one board is loaded so standsBack overlaps can be observed.
        _unix_http(sock_path, "GET", f"/api/board?day={TRACE_DAY}&part=1", {"tailscale-user-login": login})
        at = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        seq_n = 0
        results_by_kind = {}

        def send(payload):
            nonlocal seq_n
            seq_n += 1
            body = {"tap": f"w7-pg-{seq_n:03d}-{payload['do'].replace('_', '-')}", "at": at, "device": "pc", **payload}
            st, ans, _ = _send_press(sock_path, login, origin, body)
            results_by_kind[payload["do"]] = {"status": st, "is": ans.get("is"), "code": ans.get("code")}
            return ans, ans.get("revisions") if isinstance(ans.get("revisions"), dict) else {}

        def first_key(revs, prefix):
            for k in revs:
                if k.startswith(prefix):
                    return k[len(prefix):]
            return ""

        def rev_of(obj_type, key):
            return _ont_get(h, store_dir, obj_type, key)[0]

        decided = lambda opt: {  # noqa: E731
            "proposal_by": "nobody",
            "seen": [],
            "options": [opt],
            "blind": False,
            "on_paper_first": False,
            "expected": "checked",
            "check_on": "2027-01-22",
        }

        # Discover existing invented objects.
        hws = _ont_search(h, store_dir, "homework")
        given_hw = next((x for x in hws if x["fields"].get("state") == "given"), hws[0] if hws else None)
        papers = _ont_search(h, store_dir, "paper")
        printed_papers = [x for x in papers if x["fields"].get("state") == "printed"]
        sittings = _ont_search(h, store_dir, "sitting")
        items = _ont_search(h, store_dir, "attempt_item")
        reminders = _ont_search(h, store_dir, "reminder")
        open_rem = next((x for x in reminders if x["fields"].get("status") == "open"), None)
        decisions = _ont_search(h, store_dir, "lesson_decision")
        first_item_key = ""
        for p_obj in papers:
            p_items = p_obj["fields"].get("items") or []
            if p_items and isinstance(p_items[0], dict) and p_items[0].get("native_key"):
                first_item_key = p_items[0]["native_key"]
                break

        # 1. Core lesson record, absence, homework.
        send({"do": "write_record", "student": student, "day": TRACE_DAY, "text": {"lesson_memo": "w7-invented-memo"}, "own_fields": ["lesson_memo"], "saw": {f"lesson_record:{student}|{TRACE_DAY}": rev_of("lesson_record", f"{student}|{TRACE_DAY}")}})
        send({"do": "not_here", "student": student, "day": TRACE_DAY, "here": False, "reason": "ill", "saw": {f"lesson_record:{student}|{TRACE_DAY}": rev_of("lesson_record", f"{student}|{TRACE_DAY}")}})
        if given_hw:
            _, hw_revs = send({"do": "check_homework", "homework": given_hw["key"], "all_done": True, "not_done": [], "done_percent": 100, "grade": "4", "blind": False, "saw": {f"homework:{given_hw['key']}": given_hw["revision"]}})
            hw_rev_after = hw_revs.get(f"homework:{given_hw['key']}") or rev_of("homework", given_hw["key"])
            send({"do": "uncheck_homework", "homework": given_hw["key"], "saw": {f"homework:{given_hw['key']}": hw_rev_after}})
        send({"do": "set_homework", "student": student, "given_on": TRACE_DAY, "due_on": "2027-01-18", "text": "w7 invented hw", "units": [], "free_days": 2, "decided": decided("until 2027-01-18"), "saw": {}})

        # 2. Books, units, steps, stuck points, daily test, clinic, report.
        _, b_revs = send({"do": "begin_book", "student": student, "own": {"title": "W7 Invented Book", "page": 1}, "role": "main", "on": TRACE_DAY, "saw": {}})
        own_sb = first_key(b_revs, "student_book:")
        own_unit = first_key(b_revs, "book_unit:")
        if own_sb:
            _, br_revs = send({"do": "set_book_role", "student_book": own_sb, "role": "sub", "saw": {f"student_book:{own_sb}": b_revs.get(f"student_book:{own_sb}", "")}})
            sb_rev = br_revs.get(f"student_book:{own_sb}") or rev_of("student_book", own_sb)
            if own_unit:
                _, cn_revs = send({"do": "choose_next", "student_book": own_sb, "unit": own_unit, "for_on": "2027-01-18", "decided": decided(own_unit), "saw": {f"student_book:{own_sb}": sb_rev}})
                sb_rev = cn_revs.get(f"student_book:{own_sb}") or rev_of("student_book", own_sb)
        if own_unit:
            send({"do": "keep_step", "student": student, "unit": own_unit, "step": "preview", "done": True, "on": TRACE_DAY, "saw": {}})
            _, st_revs = send({"do": "note_stuck", "student": student, "concept": "w7 invented concept", "level": "nothing", "unit": own_unit, "on": TRACE_DAY, "ask_on": "2027-01-18", "saw": {}})
            stuck_k = first_key(st_revs, "stuck_point:")
            if stuck_k:
                _, ask_revs = send({"do": "ask_stuck", "stuck_point": stuck_k, "level": "partly", "ask_on": "2027-01-20", "saw": {f"stuck_point:{stuck_k}": st_revs.get(f"stuck_point:{stuck_k}", "")}})
                send({"do": "close_stuck", "stuck_point": stuck_k, "end": "closed_by_him", "reason": "w7 done", "on": TRACE_DAY, "saw": {f"stuck_point:{stuck_k}": ask_revs.get(f"stuck_point:{stuck_k}") or rev_of("stuck_point", stuck_k)}})
            _, dt_revs = send({"do": "take_test", "student": student, "unit": own_unit, "level": "basic", "number": "900000009001", "title": "W7 Invented DT", "on": TRACE_DAY, "saw": {}})
            dt_paper = first_key(dt_revs, "paper:")
            if dt_paper:
                send({"do": "mark_paper", "papers": [dt_paper], "student": student, "on": TRACE_DAY, "items_total": 1, "wrong": [], "saw": {}})
            send({"do": "judge_section", "section_state": f"{student}|{own_unit}", "verdict": "done", "on": TRACE_DAY, "with_items": [], "decided": decided("done"), "saw": {f"section_state:{student}|{own_unit}": ""}})
            _, cl_revs = send({"do": "choose_clinic", "student": student, "kind": "similar_items", "occasion": "book_or_lesson", "title": "W7 Invented Clinic", "sources": [], "section": own_unit, "items": [first_item_key] if first_item_key else [], "types": [], "dropped": [], "on": TRACE_DAY, "decided": decided("similar_items"), "saw": {}})
            cl_paper = first_key(cl_revs, "paper:")
            if cl_paper:
                send({"do": "leave_out", "what": "paper", "object": cl_paper, "student": student, "on": TRACE_DAY, "in_force": True, "saw": {f"left_out:paper|{cl_paper}": "", f"paper:{cl_paper}": cl_revs.get(f"paper:{cl_paper}", "")}})
        if own_sb:
            _, rp_revs = send({"do": "check_book_report", "student_book": own_sb, "missing": [], "saw": {f"book_report:{own_sb}": ""}})
            br_key = first_key(rp_revs, "book_report:")
            if br_key:
                send({"do": "move_book_report", "book_report": br_key, "state": "go_on", "gaps": [], "on": TRACE_DAY, "saw": {f"book_report:{br_key}": rp_revs.get(f"book_report:{br_key}", "")}})
            send({"do": "end_book", "student_book": own_sb, "on": TRACE_DAY, "saw": {f"student_book:{own_sb}": rev_of("student_book", own_sb)}})
        # Fresh second own book with nothing hanging on it for unbegin_book.
        _, b2_revs = send({"do": "begin_book", "student": student, "own": {"title": "W7 Unused Book", "page": 1}, "role": "extra", "on": TRACE_DAY, "saw": {}})
        own_sb2 = first_key(b2_revs, "student_book:")
        if own_sb2:
            send({"do": "unbegin_book", "student_book": own_sb2, "saw": {f"student_book:{own_sb2}": b2_revs.get(f"student_book:{own_sb2}", "")}})

        # 3. Marks, verdicts, existing printed papers.
        ungraded_sit = next((x for x in sittings if x["fields"].get("grading") == "ungraded"), None)
        if ungraded_sit:
            unread_it = next((x for x in items if (x["fields"].get("sitting") or {}).get("native_key") == ungraded_sit["key"] and x["fields"].get("result") == "unread"), None)
            if unread_it:
                send({"do": "mark_answers", "sitting": ungraded_sit["key"], "answers": [{"attempt_item": unread_it["key"], "result": "right"}], "final_points": "75", "saw": {f"sitting:{ungraded_sit['key']}": ungraded_sit["revision"], f"attempt_item:{unread_it['key']}": unread_it["revision"]}})
        open_it = next((x for x in items if x["fields"].get("state") == "open" and x["fields"].get("result") in ("wrong", "blank")), None)
        if open_it:
            send({"do": "judge_item", "attempt_item": open_it["key"], "verdict": "done", "solved_again": True, "decided": decided("done"), "saw": {f"attempt_item:{open_it['key']}": open_it["revision"]}})
        if printed_papers:
            p_with_items = next((x for x in printed_papers if len(x["fields"].get("items") or []) >= 2), None)
            if p_with_items:
                p_item_keys = [i["native_key"] for i in p_with_items["fields"]["items"] if isinstance(i, dict) and i.get("native_key")]
                send({"do": "take_out", "paper": p_with_items["key"], "items": p_item_keys, "dropped": [p_item_keys[-1]], "saw": {f"paper:{p_with_items['key']}": p_with_items["revision"]}})
            other_printed = next((x for x in printed_papers if not p_with_items or x["key"] != p_with_items["key"]), printed_papers[0])
            if other_printed:
                send({"do": "call_marked", "paper": other_printed["key"], "why": "old_record", "saw": {f"paper:{other_printed['key']}": rev_of("paper", other_printed["key"])}})

        # 4. Exams.
        ex_key = "ex-w7-001"
        _, ex_revs = send({"do": "begin_exam", "paper": ex_key, "title": "W7 Invented Exam", "grade": "e5", "on": TRACE_DAY, "pupils": [student], "saw": {}})
        _, sl_revs = send({"do": "set_exam_slot", "paper": ex_key, "number": 1, "candidates": [first_item_key] if first_item_key else [], "points": "10", "saw": {f"exam_slot:{ex_key}|1": "", f"paper:{ex_key}": ex_revs.get(f"paper:{ex_key}", "")}})
        if first_item_key:
            send({"do": "choose_exam_items", "paper": ex_key, "items": [first_item_key], "decided": decided("1 items"), "saw": {f"paper:{ex_key}": sl_revs.get(f"paper:{ex_key}") or rev_of("paper", ex_key)}})

        # 5. Reminders, calendar, class roster.
        _, rem_revs = send({"do": "remind", "student": student, "text": "w7 invented reminder", "kind": "follow_up", "due": "2027-01-18", "saw": {}})
        rem_k = first_key(rem_revs, "reminder:") or (open_rem["key"] if open_rem else "")
        if rem_k:
            send({"do": "reminded", "reminder": rem_k, "saw": {f"reminder:{rem_k}": rem_revs.get(f"reminder:{rem_k}") or rev_of("reminder", rem_k)}})
        send({"do": "set_day", "day": "2027-02-15", "kind": "closed", "label": "W7 Closed", "saw": {"calendar_day:2027-02-15|all": rev_of("calendar_day", "2027-02-15|all")}})
        _, ti_revs = send({"do": "take_in", "name": "Lyra W7", "class_label": "Part 2", "part": 2, "weekdays": ["mon", "wed"], "from_on": TRACE_DAY, "saw": {}})
        lyra_k = first_key(ti_revs, "student:")
        lyra_enr = first_key(ti_revs, "enrollment:")
        if lyra_k and lyra_enr:
            _, ec_revs = send({"do": "end_class", "enrollment": lyra_enr, "until_on": "2027-01-20", "saw": {f"enrollment:{lyra_enr}": ti_revs.get(f"enrollment:{lyra_enr}", "")}})
            _, sc_revs = send({"do": "stay_in_class", "enrollment": lyra_enr, "saw": {f"enrollment:{lyra_enr}": ec_revs.get(f"enrollment:{lyra_enr}") or rev_of("enrollment", lyra_enr)}})
            send({"do": "join_class", "student": lyra_k, "ends": lyra_enr, "class_label": "Part 1", "part": 1, "weekdays": ["tue"], "from_on": "2027-01-21", "saw": {f"student:{lyra_k}": ti_revs.get(f"student:{lyra_k}", ""), f"enrollment:{lyra_enr}": sc_revs.get(f"enrollment:{lyra_enr}") or rev_of("enrollment", lyra_enr)}})

        # 6. Standards, outcomes, exceptions, field notes, photo, cism, counselling, gates.
        _, std_revs = send({"do": "adopt_standard", "standard": "std-w7-001", "opens": {"title": "W7 Std", "decides": "judge_item"}, "number": 1, "text": "w7 invented rule", "decided": decided("w7 invented rule"), "saw": {"standard:std-w7-001": ""}})
        send({"do": "retire_standard", "standard": "std-w7-001", "why": "w7 retire", "decided": decided("retired"), "saw": {"standard:std-w7-001": std_revs.get("standard:std-w7-001") or rev_of("standard", "std-w7-001")}})
        if decisions:
            send({"do": "record_outcome", "decision": decisions[0]["key"], "verdict": "held", "evidence": [], "excused": False, "saw": {}})
        _, exc_revs = send({"do": "set_exception", "student": student, "about": "daily_test_advanced", "text": "w7 invented exc", "saw": {}})
        exc_k = first_key(exc_revs, "standard_exception:")
        if exc_k:
            send({"do": "end_exception", "exception": exc_k, "saw": {f"standard_exception:{exc_k}": exc_revs.get(f"standard_exception:{exc_k}", "")}})
        _, nt_revs = send({"do": "keep_note", "student": student, "kind": "talk", "way": "typed", "text": "w7 invented note", "saw": {}})
        nt_k = first_key(nt_revs, "field_note:")
        if nt_k:
            send({"do": "mark_read", "what": "field_note", "key": nt_k, "saw": {f"field_note:{nt_k}": nt_revs.get(f"field_note:{nt_k}", "")}})
        put_st, photo_digest = _put_photo(sock_path, login, origin, TINY_PNG)
        if put_st == 200:
            send({"do": "keep_photo", "student": student, "kind": "other", "digest": photo_digest, "saw": {f"photo:{photo_digest}": ""}})
        send({"do": "write_cism", "week": "2027-01-11", "fields": [], "saw": {f"cism_week:{teacher}|2027-01-11": rev_of("cism_week", f"{teacher}|2027-01-11")}})
        send({"do": "keep_counselling", "student": student, "day": TRACE_DAY, "step": "prepare", "purpose": "w7 invented", "text": "w7 invented form", "left": [], "closes": [], "saw": {f"counseling:{student}|{TRACE_DAY}": rev_of("counseling", f"{student}|{TRACE_DAY}")}})
        _, nf_revs = send({"do": "name_first", "kind": "daily_record", "subject": student, "saw": {"effect_gate:daily_record": rev_of("effect_gate", "daily_record")}})
        send({"do": "open_kind", "kind": "daily_record", "saw": {"effect_gate:daily_record": nf_revs.get("effect_gate:daily_record") or rev_of("effect_gate", "daily_record")}})
    finally:
        _restart_pg_service(h)

    print(json.dumps({"step": "trace_pg_skipped", "store": "postgresql", "skipped": PG_SKIPPED_KINDS}), flush=True)
    lines, _ = _summarize_trace(trace_path, "postgresql", include_top5=False)
    for line in lines:
        print(json.dumps(line), flush=True)
    not_kept = {k: v for k, v in results_by_kind.items() if v.get("is") != "kept"}
    red = [] if lines else [{"name": "pg_trace_empty", "value": 0, "limit": ">0 kinds"}]
    return {
        "step": "trace_pg",
        "exit": 0 if lines else 1,
        "code": None if lines else "trace_empty",
        "seconds": round(time.monotonic() - started, 3),
        "red": red,
        "kinds": len(lines),
        "skipped": len(PG_SKIPPED_KINDS),
        **({"not_kept": not_kept} if not_kept else {}),
    }


def _percentile(values, p):
    if not values:
        return None
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int((len(ordered) * p + 99) // 100) - 1))
    return round(ordered[idx], 2)


def _bench_presses(sock_path, login, origin, student, day, start_rev, tap_prefix, count=BENCH_PRESSES):
    rev = start_rev
    times = []
    errors = []
    started = time.monotonic()
    for i in range(count):
        tap = f"{tap_prefix}-{i:03d}"
        memo = f"{tap_prefix} line {i:03d}"
        status, ans, ms = _press_record(sock_path, login, origin, student, day, rev, memo, tap)
        if status != 200 or ans.get("is") != "kept":
            errors.append({"i": i, "status": status, "is": ans.get("is"), "code": ans.get("code")})
            break
        times.append(ms)
        revs = ans.get("revisions") if isinstance(ans.get("revisions"), dict) else {}
        next_rev = revs.get(f"lesson_record:{student}|{day}")
        if not next_rev:
            errors.append({"i": i, "code": "revision_missing"})
            break
        rev = next_rev
    return {
        "count": len(times),
        "median_ms": _percentile(times, 50),
        "p95_ms": _percentile(times, 95),
        "load": [round(x, 2) for x in os.getloadavg()],
        "errors": errors,
        "seconds": round(time.monotonic() - started, 3),
        "limit": None,
    }


def _check_guard_units(h):
    """Run both real pupil-name guards with --check-store (no --academy-db override, no name or key printed)."""
    out = {}
    for gname, _ in GUARD_UNITS:
        script = h.p(f"{GUARD_DIR}/{gname}")
        p = subprocess.run(
            [h.p("/usr/bin/python3"), "-I", "-B", script, "--check-store"],
            env=h.env,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        lines = [line for line in p.stdout.splitlines() if line.strip()]
        parsed = None
        if len(lines) == 1:
            try:
                parsed = json.loads(lines[0])
            except ValueError:
                parsed = None
        if p.returncode == 0 and isinstance(parsed, dict) and parsed.get("ok") is True:
            out[gname] = {"exit": 0, "ok": True, "store": parsed.get("store"), "pupils": parsed.get("pupils")}
        else:
            err = parsed.get("error") if isinstance(parsed, dict) and isinstance(parsed.get("error"), dict) else {}
            out[gname] = {"exit": p.returncode, "ok": False, "code": err.get("code") or f"exit_{p.returncode}"}
    return out


def _move_guard_calls(h):
    """Summarize ap-academy-move's --check-store calls from the last trace relative to freeze and lift."""
    names = {gname for gname, _ in GUARD_UNITS}
    before, frozen, after = [], [], []
    is_frozen = False
    try:
        events = h.trace()
    except OSError:
        return {"before_freeze": [], "while_frozen": [], "after_lift": []}
    for _, prog, what in events:
        if prog != "ap-academy-move":
            continue
        if what.startswith("rename ") and what.endswith("/freeze.json"):
            is_frozen = True
        elif what.startswith("remove ") and what.endswith("/freeze.json"):
            is_frozen = False
        elif what.startswith("run "):
            parts = what.split()
            if len(parts) >= 3 and parts[1] in names and parts[2] == "--check-store":
                bucket = frozen if is_frozen else (after if frozen else before)
                bucket.append(parts[1])
    return {"before_freeze": before, "while_frozen": frozen, "after_lift": after}


def _not_walked(step, why):
    return {
        "step": step,
        "status": "not walked",
        "exit": 1,
        "code": why,
        "seconds": 0.0,
        "red": [{"name": "not_walked", "value": why, "limit": None}],
    }


def _parse_install_substeps(said_text):
    seen = {}
    for raw in said_text.splitlines():
        if not raw.startswith("{"):
            continue
        try:
            obj = json.loads(raw)
        except ValueError:
            continue
        if isinstance(obj, dict) and obj.get("step") in ("service", "tailnet", "runner", "health") and "ok" in obj:
            seen[obj["step"]] = {
                "ok": obj["ok"],
                **({k: obj[k] for k in ("changed", "first", "release", "port_rule", "error", "detail") if k in obj and obj[k] is not None}),
            }
    return {name: seen.get(name, "not walked") for name in ("service", "tailnet", "runner", "health")}


EFFECT_COMMANDS = {
    "dailyrecord apply",
    "clinic save",
    "print apply",
    "studyreport save",
    "alimtalk send",
    "cism save",
    "exam save",
    "exam pool-save",
    "exam assign",
    "drive",
    "drive class",
}

OLD_TYPES = (
    "student",
    "textbook_binding",
    "observation",
    "lesson_note",
    "counseling",
    "inquiry",
    "reminder",
    "assessment_grade",
)
OPT_RELEASES = "/opt/gang-a/releases"
OLD_KEPT_AGE_SECONDS = 45 * 86400
SECOND_RELEASE_NOOP = "modules/gang-a/w27-noop.txt"


def _snapshot_old_types(sqlite_path):
    """Return {object_type: {key: canonical_fields_json}} for active heads of the 8 v6 types."""
    out = {t: {} for t in OLD_TYPES}
    if not os.path.isfile(sqlite_path):
        return out
    wal_path = f"{sqlite_path}-wal"
    uri = f"file:{sqlite_path}?mode=ro" if os.path.exists(wal_path) and os.path.getsize(wal_path) > 0 else f"file:{sqlite_path}?mode=ro&immutable=1"
    with contextlib.closing(sqlite3.connect(uri, uri=True, timeout=10)) as conn:
        placeholders = ",".join("?" for _ in OLD_TYPES)
        rows = conn.execute(
            f"SELECT type, key, fields FROM heads WHERE retracted = 0 AND type IN ({placeholders}) ORDER BY type, key",
            OLD_TYPES,
        ).fetchall()
    for obj_type, key, fields_raw in rows:
        try:
            fields_obj = json.loads(fields_raw)
        except (TypeError, ValueError):
            fields_obj = fields_raw
        if isinstance(fields_obj, dict):  # what is said, not by whom and when it was written
            fields_obj = {k: f.get("value") if isinstance(f, dict) else f for k, f in fields_obj.items()}
        out[obj_type][key] = json.dumps(fields_obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return out


def _kept_six(h):
    """The store of version 6 that the move kept: the newest one below kept/, or an empty text."""
    kept = h.p(f"{KEEP}/kept")
    names = sorted(n for n in os.listdir(kept) if re.fullmatch(r"academy_memory-6-[^/]*\.sqlite", n)) if os.path.isdir(kept) else []
    return os.path.join(kept, names[-1]) if names else ""


def _diff_old_types(before, after):
    """Return compact per-type diffs (counts and keys only) between two _snapshot_old_types dicts."""
    diff = {}
    for obj_type in OLD_TYPES:
        b = before.get(obj_type) or {}
        a = after.get(obj_type) or {}
        added = sorted(set(a) - set(b))
        removed = sorted(set(b) - set(a))
        changed = sorted(k for k in set(a) & set(b) if a[k] != b[k])
        if added or removed or changed:
            diff[obj_type] = {
                "before": len(b),
                "after": len(a),
                "added": added,
                "removed": removed,
                "changed": changed,
            }
    return diff


def _check_after_verb(h, entry, *, expect_exit=0, expect_code=None, student="", bring_hw_text="", expect_version=7, edu_ops_baseline=0):
    """Append named red entries for exit/code, engine read, press_on_pg + bring homework (on v7), and zero effect calls."""
    red = entry["red"]
    if entry["exit"] != expect_exit:
        red.append({"name": "expected_exit", "value": entry["exit"], "limit": expect_exit})
    if entry["code"] != expect_code:
        red.append({"name": "expected_code", "value": entry["code"], "limit": expect_code})

    rc, desc = _ont_json(h, h.p(STORE), "describe")
    version = None
    if rc == 0 and isinstance(desc, dict) and desc.get("status") == "ok":
        for d in ((desc.get("result") or {}).get("domains") or []):
            if d.get("domain") == "academy_memory" and isinstance(d.get("version"), int):
                version = d["version"]
                break
    entry["schema_version"] = version
    if rc != 0 or not isinstance(desc, dict) or desc.get("status") != "ok":
        red.append({"name": "engine_read_failed", "value": rc, "limit": 0})
    elif expect_version is not None and version != expect_version:
        red.append({"name": "store_version", "value": version, "limit": expect_version})

    if expect_version == 7:
        if student:
            _, memo_fields = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{TODAY}")
            if memo_fields.get("lesson_memo") != PRESSED_MEMO:
                red.append({"name": "press_on_pg_missing", "value": False, "limit": True})
        if bring_hw_text:
            hws = _ont_search(h, h.p(STORE), "homework", limit=200)
            if not any(x["fields"].get("text") == bring_hw_text for x in hws):
                red.append({"name": "bring_homework_missing", "value": False, "limit": True})

    calls = _edu_ops_calls(h)[edu_ops_baseline:]
    writes = [c for c in calls if c.get("is_effect") or c.get("command") in EFFECT_COMMANDS]
    if writes:
        red.append({"name": "effect_call_made", "value": len(writes), "limit": 0})
    entry["effect_calls_since"] = len(writes)


def _prepare_answers_file(h):
    """Build one invented teacher_confirmed answer from copy/run.ts questions on a scratch copy of the store and lists."""
    src_dir = h.p("/tmp/w27-q-src")
    lists_dir = h.p("/tmp/w27-q-lists")
    out_dir = h.p("/tmp/w27-q-out")
    for d in (src_dir, lists_dir, out_dir):
        shutil.rmtree(d, ignore_errors=True)
        os.makedirs(d, mode=0o700, exist_ok=True)
    try:
        # He is asked before the move, on the store of version 6; afterwards his answers are only taken in.
        kept_six = _kept_six(h)
        if not kept_six:
            return "", "kept_version_6_missing"
        shutil.copyfile(kept_six, os.path.join(src_dir, "academy_memory.sqlite"))
        shutil.copyfile(h.p("/var/lib/academy-read/edu-ops/edu-ops-cache.sqlite"), os.path.join(src_dir, "edu-ops-cache.sqlite"))
        shutil.copytree(h.p("/root/workspace/work/edu-lessons/days"), os.path.join(src_dir, "days"))
        state_md = h.p("/root/workspace/work/edu-lessons/STATE.md")
        if os.path.isfile(state_md):
            shutil.copyfile(state_md, os.path.join(src_dir, "STATE.md"))
        readings = h.p(f"{KEEP}/readings.json")
        if os.path.isfile(readings):
            shutil.copyfile(readings, os.path.join(src_dir, "readings.json"))
        for name in ("pupils.json", "corrected.json", "taken.json"):
            src = h.p(f"{KEEP}/{name}")
            if os.path.isfile(src):
                shutil.copyfile(src, os.path.join(lists_dir, name))
        tool = h.p("/opt/gang-a/current/modules/gang-a/copy/run.ts")
        p = subprocess.run(
            [
                h.p("/usr/local/bin/bun"),
                "--no-env-file",
                tool,
                "questions",
                f"--from={src_dir}",
                f"--days={src_dir}/days",
                f"--out={out_dir}",
                f"--pupils={lists_dir}/pupils.json",
            ],
            env={**h.env, "HOME": h.p("/root"), "TMPDIR": h.p("/tmp"), "BUN_TMPDIR": h.p("/tmp")},
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        qpath = os.path.join(out_dir, "questions.json")
        if p.returncode != 0 or not os.path.isfile(qpath):
            return "", f"questions_exit_{p.returncode}"
        qdoc = json.loads(pathlib.Path(qpath).read_text(encoding="utf-8"))
        qs = qdoc.get("questions") or []
        books = qdoc.get("books") or []
        if qs:
            q = qs[0]
            answer = {"place": q["place"], "text": q["text"], "shown": q["shown"], "means": "nothing"}
        elif books:
            b = books[0]
            answer = {"place": b["place"], "text": b["text"], "means": "open"}
        else:
            return "", "no_unanswered_question"
        ans_path = h.p("/w27-answers.json")
        h.write("/w27-answers.json", {"provenance": "teacher_confirmed", "answers": [answer]}, 0o600)
        return ans_path, ""
    finally:
        for d in (src_dir, lists_dir, out_dir):
            shutil.rmtree(d, ignore_errors=True)


def _make_second_release_commit(h):
    """Add one no-op file on main in h.p('/repo'), push to local origin.git, and return (c1, c2, proof_path)."""
    repo = h.p("/repo")
    git_base = [h.p("/usr/bin/git"), "-C", repo, "-c", "user.name=invented", "-c", "user.email=invented@invented.invalid", "-c", "commit.gpgsign=false"]
    active = os.path.basename(os.readlink(h.p("/opt/gang-a/current")))
    prov = h.json(f"{OPT_RELEASES}/{active}/provenance.json", {}) or {}
    c1 = prov.get("commit") or subprocess.check_output([*git_base, "rev-parse", "HEAD"], text=True).strip()
    noop_path = os.path.join(repo, SECOND_RELEASE_NOOP)
    with open(noop_path, "wb") as fh:
        fh.write(b"w27 second release no-op\n")
    subprocess.run([*git_base, "add", SECOND_RELEASE_NOOP], check=True, env=h.env)
    subprocess.run([*git_base, "commit", "-q", "-m", "w27 noop"], check=True, env=h.env)
    c2 = subprocess.check_output([*git_base, "rev-parse", "HEAD"], text=True, env=h.env).strip()
    subprocess.run([*git_base, "push", "-q", "origin", "main"], check=True, env=h.env)
    proof_path = h.p("/proof-update.json")
    h.write("/proof-update.json", {"commit": c2, "readable_by": [c1]}, 0o600)
    return c1, c2, proof_path


def _choose_pg_dump(h):
    """Take one real PostgreSQL backup of the walk itself and copy it aside."""
    p = subprocess.run(
        [h.p("/usr/bin/systemctl"), "start", "ont-backup-academy.service"],
        env=h.env,
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    if p.returncode != 0:
        return "", f"backup_exit_{p.returncode}"
    last = h.json("/var/lib/agent-platform/backup-academy/last.json", {}) or {}
    src = last.get("backup")
    if not isinstance(src, str) or not os.path.isfile(src):
        return "", "backup_missing"
    chosen_dir = h.p("/var/lib/agent-platform/chosen")
    shutil.rmtree(chosen_dir, ignore_errors=True)
    os.makedirs(chosen_dir, mode=0o700, exist_ok=True)
    name = os.path.basename(src)
    shutil.copyfile(src, os.path.join(chosen_dir, name))
    os.chmod(os.path.join(chosen_dir, name), 0o600)
    return f"/var/lib/agent-platform/chosen/{name}", ""


def _unit_active(h, unit):
    p = subprocess.run([h.p("/usr/bin/systemctl"), "is-active", unit], env=h.env, capture_output=True, text=True, check=False)
    return p.stdout.strip()


def _edu_ops_calls(h):
    path = h.p("/var/log/edu-ops-calls.jsonl")
    if not os.path.isfile(path):
        return []
    out = []
    with open(path, encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            raw = raw.strip()
            if not raw:
                continue
            try:
                out.append(json.loads(raw))
            except ValueError:
                continue
    return out


def _foreign_serve(serve, port="8444"):
    return {m: {k: v for k, v in e.items() if k != port and not k.endswith(f":{port}")} for m, e in (serve or {}).items() if isinstance(e, dict)}


def _export_v7_sqlite(h, dest_dir):
    marker = h.json(f"{STORE}/backend.json")
    if not isinstance(marker, dict):
        return False, "backend_marker_missing"
    os.makedirs(dest_dir, mode=0o700, exist_ok=True)
    sqlite_file = os.path.join(dest_dir, "academy_memory.sqlite")
    for suffix in ("", "-wal", "-shm", "-journal"):
        path = sqlite_file + suffix
        if os.path.lexists(path):
            os.unlink(path)
    p = subprocess.run(
        [
            h.p("/usr/local/bin/ont-pg-corpus"),
            "export",
            "--domain", "academy_memory",
            "--schema", "academy_memory",
            "--host", marker["socket_dir"],
            "--user", marker["user"],
            "--database", marker["database"],
            "--to", sqlite_file,
        ],
        env=h.env,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    if p.returncode != 0 or not os.path.isfile(sqlite_file):
        return False, f"export_exit_{p.returncode}"
    shutil.copyfile(h.p(f"{STORE}/roles.json"), os.path.join(dest_dir, "roles.json"))
    return True, ""


def _bench_sqlite_service(h, login, origin, logins, student):
    dest_dir = h.p("/sqlite-bench")
    ok, err = _export_v7_sqlite(h, dest_dir)
    if not ok:
        return {"step": "speed_sqlite", "exit": 1, "code": err, "seconds": 0.0, "red": [{"name": "export_failed", "value": err, "limit": None}]}
    sock_path = os.path.join(dest_dir, "page.sock")
    state_dir = os.path.join(dest_dir, "state")
    os.makedirs(state_dir, mode=0o700, exist_ok=True)
    settings_path = os.path.join(dest_dir, "service.json")
    with open(settings_path, "w", encoding="utf-8") as fh:
        json.dump({
            "ont": h.p("/usr/local/bin/ont"),
            "store": dest_dir,
            "state": state_dir,
            "socket": sock_path,
            "page": h.p("/opt/gang-a/current/page"),
            "journal": os.path.join(dest_dir, "no-journal"),
            "origin": origin,
            "logins": logins,
            "effects": "off",
        }, fh)
    env = {
        "PATH": ":".join(h.p(d) for d in ("/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin")),
        "HOME": h.p("/root"),
        "LC_ALL": "C.UTF-8",
        "BUN_TMPDIR": h.p("/tmp"),
        "TMPDIR": h.p("/tmp"),
        "GANG_A_ROOT": h.root,
    }
    log_path = os.path.join(dest_dir, "service.log")
    with open(log_path, "wb") as log_fh:
        proc = subprocess.Popen(
            [h.p("/usr/local/bin/bun"), "--no-env-file", h.p("/opt/gang-a/current/modules/gang-a/service/main.ts"), settings_path],
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log_fh,
            stderr=log_fh,
            start_new_session=True,
        )
    try:
        ready, last_state = _wait_store_state(sock_path, login, "here", timeout=30.0)
        if not ready:
            return {
                "step": "speed_sqlite",
                "exit": 1,
                "code": f"service_not_ready:{last_state}",
                "seconds": 0.0,
                "red": [{"name": "sqlite_service_ready", "value": last_state, "limit": "here"}],
            }
        start_rev, _ = _ont_get(h, dest_dir, "lesson_record", f"{student}|{BENCH_DAY}")
        stats = _bench_presses(sock_path, login, origin, student, BENCH_DAY, start_rev, "w6-sq-b")
        return {
            "step": "speed_sqlite",
            "exit": 0 if not stats["errors"] else 1,
            "code": None if not stats["errors"] else stats["errors"][0].get("code"),
            "red": [] if not stats["errors"] else [{"name": "sqlite_bench_error", "value": stats["errors"][0], "limit": None}],
            **stats,
        }
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)


class OnePath(unittest.TestCase):
    def test_one_path(self):
        h = Host.new(real_rehearsal=True)
        self.addCleanup(h.gone)
        results = []

        def record(entry):
            results.append(entry)
            print(json.dumps(entry), flush=True)

        record(_run_step(h, "install --to release", *RELEASE))
        lists, notes = _write_lists(h)
        record(_freeze_lists(h, lists, notes))

        before_dirs = _rehearsal_dirs(h)
        unjudged = _run_step(h, "rehearse --part 1 (unjudged)", "rehearse", "--part", "1", "--lists", lists)
        unjudged["work_left"] = _rehearsal_work_left(h)
        after_dirs = sorted(_rehearsal_dirs(h) - before_dirs)
        unjudged_dir = h.p(f"{KEEP}/{after_dirs[-1]}") if after_dirs else ""
        unjudged_lines_path = os.path.join(unjudged_dir, "lines.jsonl") if unjudged_dir else ""
        unjudged_decisions = None
        if unjudged_lines_path and os.path.isfile(unjudged_lines_path):
            with open(unjudged_lines_path, "r", encoding="utf-8") as fh:
                for raw_line in fh:
                    raw_line = raw_line.strip()
                    if not raw_line:
                        continue
                    obj = json.loads(raw_line)
                    if obj.get("name") == "decisions":
                        unjudged_decisions = obj
                        break
        unjudged["expected_unjudged"] = (
            unjudged["exit"] == 0
            and not unjudged["red"]
            and isinstance(unjudged_decisions, dict)
            and unjudged_decisions.get("value") == "not_judged"
            and unjudged_decisions.get("limit") is None
            and unjudged_decisions.get("ok") is None
        )
        record(unjudged)

        if not unjudged["expected_unjudged"] or unjudged["work_left"]:
            print(json.dumps(_why_line(1, unjudged_dir)), flush=True)
        report_path = os.path.join(unjudged_dir, "report.json") if unjudged_dir else ""
        if report_path and os.path.isfile(report_path):
            judged_dir, pair_step = _make_judged(h, report_path)
            record(pair_step)
            before_p1 = _rehearsal_dirs(h)
            part1 = _run_step(h, "rehearse --part 1 --judged", "rehearse", "--part", "1", "--lists", lists, "--judged", judged_dir)
            part1["work_left"] = _rehearsal_work_left(h)
            record(part1)
            after_p1 = sorted(_rehearsal_dirs(h) - before_p1)
            p1_dir = h.p(f"{KEEP}/{after_p1[-1]}") if after_p1 else ""
            if part1["exit"] != 0 or part1["red"]:
                print(json.dumps(_why_line(1, p1_dir)), flush=True)
        else:
            record({
                "step": "judge_pairs",
                "exit": 1,
                "code": "report_missing",
                "seconds": 0.0,
                "red": [],
            })
            record({
                "step": "rehearse --part 1 --judged",
                "exit": 1,
                "code": "report_missing",
                "seconds": 0.0,
                "red": [],
                "work_left": _rehearsal_work_left(h),
            })

        non_lo = _non_lo_interfaces()
        before_p2 = _rehearsal_dirs(h)
        part2 = _run_step(h, "rehearse --part 2", "rehearse", "--part", "2", "--effects", "on")
        part2["work_left"] = _rehearsal_work_left(h)
        part2["network_isolated"] = not non_lo
        if non_lo:
            part2["non_lo_interfaces"] = non_lo
            part2["passed"] = False
        record(part2)
        after_p2 = sorted(_rehearsal_dirs(h) - before_p2)
        p2_dir = h.p(f"{KEEP}/{after_p2[-1]}") if after_p2 else ""
        if part2["exit"] != 0 or part2["red"]:
            print(json.dumps(_why_line(2, p2_dir)), flush=True)

        # W7: one extra evening of the rehearsal with the trace on, outside the gate.
        record(_trace_sqlite_evening(h))

        if (
            [r["name"] for r in part2["red"]] == ["press_time_p95_ms"]
            and part2["exit"] == 1
            and part2["code"] == "rehearsal_failed"
            and part2.get("network_isolated")
            and not part2.get("work_left")
        ):
            state_path = h.p(f"{KEEP}/state.json")
            state = h.json(f"{KEEP}/state.json", {})
            rehearsal = state.get("rehearsal")
            if isinstance(rehearsal, dict) and "1" in rehearsal.get("parts", []):
                parts = sorted({*rehearsal["parts"], "2"})
                rehearsal["parts"] = parts
                rehearsal["ok"] = parts == ["1", "2"]
                state["rehearsal"] = rehearsal
                tmp_path = f"{state_path}.tmp"
                with open(tmp_path, "wb") as fh:
                    fh.write(json.dumps(state, indent=1).encode("utf-8") + b"\n")
                    fh.flush()
                    os.fsync(fh.fileno())
                os.chmod(tmp_path, 0o600)
                os.replace(tmp_path, state_path)
                print(json.dumps({
                    "step": "gate opened by the test",
                    "because": "press_time_p95_ms",
                    "value": part2["red"][0]["value"],
                }), flush=True)

        # W13: both real guards before the move, one refusal with before-1139 form, then the real move.
        names_before = _check_guard_units(h)
        old_guard_name = GUARD_UNITS[0][0]
        old_guard_path = h.p(f"{LIFECYCLE}/before-1139/{old_guard_name}")
        live_guard_path = h.p(f"{GUARD_DIR}/{old_guard_name}")
        if not os.path.isfile(old_guard_path):
            record({
                "step": "install --to database (old guard)",
                "exit": 1,
                "code": "before_1139_missing",
                "seconds": 0.0,
                "red": [{"name": "before_1139_missing", "value": old_guard_name, "limit": "present"}],
                "expected_refusal": False,
            })
        else:
            saved_bytes = pathlib.Path(live_guard_path).read_bytes()
            saved_mode = os.stat(live_guard_path).st_mode & 0o7777
            try:
                h.install_guard_script(old_guard_name, before_1139=True)
                old_refusal = _run_step(h, "install --to database (old guard)", *DATABASE)
            finally:
                h.write(f"{GUARD_DIR}/{old_guard_name}", saved_bytes, saved_mode)
            old_on_pg = h.on_postgresql()
            old_refusal["guard"] = old_guard_name
            old_refusal["on_postgresql"] = old_on_pg
            old_refusal["expected_refusal"] = (
                old_refusal["exit"] != 0
                and old_refusal["code"] == "names_unguarded"
                and not old_on_pg
            )
            record(old_refusal)

        move_step = _run_step(h, "install --to database", *DATABASE)
        move_calls = _move_guard_calls(h)
        record(move_step)
        names_after = _check_guard_units(h)
        names_red = []
        before_counts = []
        after_counts = []
        for gname, _ in GUARD_UNITS:
            b, a = names_before[gname], names_after[gname]
            if not b.get("ok") or b.get("store") != "sqlite" or not isinstance(b.get("pupils"), int) or b["pupils"] <= 0:
                names_red.append({"name": f"{gname}_before", "value": b.get("store") if b.get("ok") else b.get("code"), "limit": "sqlite>0"})
            else:
                before_counts.append(b["pupils"])
            if not a.get("ok") or a.get("store") != "postgresql" or not isinstance(a.get("pupils"), int) or a["pupils"] <= 0:
                names_red.append({"name": f"{gname}_after", "value": a.get("store") if a.get("ok") else a.get("code"), "limit": "postgresql>0"})
            else:
                after_counts.append(a["pupils"])
        if len(before_counts) == 2 and before_counts[0] != before_counts[1]:
            names_red.append({"name": "before_counts_match", "value": before_counts, "limit": "equal"})
        if len(after_counts) == 2 and after_counts[0] != after_counts[1]:
            names_red.append({"name": "after_counts_match", "value": after_counts, "limit": "equal"})
        if len(before_counts) == 2 and len(after_counts) == 2 and before_counts[0] != after_counts[0]:
            names_red.append({"name": "before_after_count_match", "value": [before_counts[0], after_counts[0]], "limit": "equal"})
        want_calls = [gname for gname, _ in GUARD_UNITS]
        if move_calls["before_freeze"] != want_calls or move_calls["while_frozen"] != want_calls:
            names_red.append({"name": "move_guard_calls", "value": move_calls, "limit": {"before_freeze": want_calls, "while_frozen": want_calls}})
        record({
            "step": "names",
            "exit": 0 if not names_red else 1,
            "code": None if not names_red else names_red[0]["name"],
            "seconds": 0.0,
            "red": names_red,
            "before": names_before,
            "after": names_after,
            "move_names_step": move_calls,
        })

        # W15: install --word B (steps 7 to 10), status, second install --word B, undo (health, runner, tailnet), forward again.
        serve_before = h.json("/var/lib/tailscale/serve.json", {})
        foreign_before = _foreign_serve(serve_before)
        edu_ops_before = len(_edu_ops_calls(h))
        install_b = _run_step(h, "install --word B", "install", "--word", WORDS["B"])
        install_b["substeps"] = _parse_install_substeps(h.said)
        new_edu_ops = _edu_ops_calls(h)[edu_ops_before:]
        if new_edu_ops:
            install_b["edu_ops_asked"] = [c.get("command") or c.get("argv") for c in new_edu_ops]
        install_b["foreign_serve_preserved"] = _foreign_serve(h.json("/var/lib/tailscale/serve.json", {})) == foreign_before
        if install_b["exit"] != 0:
            install_b["red"].append({"name": "install_word_b", "value": install_b["code"], "limit": None})
        record(install_b)

        status_step = _run_step(h, "status", "status")
        status_json = _step_json(h.said, "status")
        status_step["units"] = status_json.get("units")
        status_step["missing"] = status_json.get("missing")
        status_step["port_access"] = status_json.get("port_access")
        status_step["cut"] = status_json.get("cut")
        record(status_step)

        serve_before_second = h.json("/var/lib/tailscale/serve.json", {})
        edu_ops_before_2 = len(_edu_ops_calls(h))
        install_b_2 = _run_step(h, "install --word B (second)", "install", "--word", WORDS["B"])
        install_b_2["substeps"] = _parse_install_substeps(h.said)
        install_b_2["serve_unchanged"] = h.json("/var/lib/tailscale/serve.json", {}) == serve_before_second
        new_edu_ops_2 = _edu_ops_calls(h)[edu_ops_before_2:]
        if new_edu_ops_2:
            install_b_2["edu_ops_asked"] = [c.get("command") or c.get("argv") for c in new_edu_ops_2]
        if install_b_2["exit"] != 0:
            install_b_2["red"].append({"name": "install_word_b_second", "value": install_b_2["code"], "limit": None})
        if not install_b_2["serve_unchanged"] or (isinstance(install_b_2["substeps"].get("tailnet"), dict) and install_b_2["substeps"]["tailnet"].get("changed") is not False):
            install_b_2["red"].append({"name": "second_install_changed", "value": install_b_2["substeps"].get("tailnet"), "limit": {"changed": False}})
        record(install_b_2)

        undo_health = _run_step(h, "install --undo health", "install", "--undo", "health")
        undo_health["expected_refusal"] = undo_health["exit"] != 0 and undo_health["code"] == "nothing_kept"
        record(undo_health)

        undo_runner = _run_step(h, "install --undo runner", "install", "--undo", "runner")
        record(undo_runner)

        undo_tailnet = _run_step(h, "install --undo tailnet", "install", "--undo", "tailnet")
        undo_tailnet["foreign_serve_preserved"] = _foreign_serve(h.json("/var/lib/tailscale/serve.json", {})) == foreign_before
        undo_tailnet["port_removed"] = "8444" not in json.dumps(h.json("/var/lib/tailscale/serve.json", {}))
        record(undo_tailnet)

        edu_ops_before_3 = len(_edu_ops_calls(h))
        install_b_fwd = _run_step(h, "install --word B (forward)", "install", "--word", WORDS["B"])
        install_b_fwd["substeps"] = _parse_install_substeps(h.said)
        new_edu_ops_3 = _edu_ops_calls(h)[edu_ops_before_3:]
        if new_edu_ops_3:
            install_b_fwd["edu_ops_asked"] = [c.get("command") or c.get("argv") for c in new_edu_ops_3]
        install_b_fwd["foreign_serve_preserved"] = _foreign_serve(h.json("/var/lib/tailscale/serve.json", {})) == foreign_before
        if install_b_fwd["exit"] != 0:
            install_b_fwd["red"].append({"name": "install_word_b_forward", "value": install_b_fwd["code"], "limit": None})
        record(install_b_fwd)

        service_ready = False
        if install_b_fwd["exit"] == 0:
            service_ready = h.there(PAGE_SOCKET)
        elif h.there(SERVICE_UNIT) and isinstance(install_b_fwd["substeps"].get("service"), dict) and install_b_fwd["substeps"]["service"].get("ok") is True:
            if h.there("/etc/systemd/system/gang-a-runner.service"):
                _run_step(h, "install --undo runner (cleanup)", "install", "--undo", "runner")
            undo_tailnet_end = _run_step(h, "install --undo tailnet (cleanup)", "install", "--undo", "tailnet")
            record(undo_tailnet_end)
            service_ready = undo_tailnet_end["exit"] == 0 and h.there(PAGE_SOCKET)

        host_cfg = h.json("/etc/gang-a/host.json", {})
        logins = host_cfg.get("logins") or {}
        login = next(iter(logins), "")
        origin = f"https://{host_cfg.get('address', '')}:{host_cfg.get('port', '')}"
        sock_path = h.p(PAGE_SOCKET)
        student = _pupil_key(h, "vega-star")
        press_kept = False

        # W6.2: One write_record press through the service's own socket, read back via ont.
        if not service_ready:
            record(_not_walked("press_on_pg", "service_not_ready"))
        elif not student:
            record(_not_walked("press_on_pg", "pupil_missing"))
        else:
            started = time.monotonic()
            rev_before, _ = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{TODAY}")
            status, ans, elapsed_ms = _press_record(sock_path, login, origin, student, TODAY, rev_before, PRESSED_MEMO, PRESSED_TAP)
            rev_after, fields_after = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{TODAY}")
            stored_memo = fields_after.get("lesson_memo")
            stored_matches = stored_memo == PRESSED_MEMO
            press_kept = status == 200 and ans.get("is") == "kept" and stored_matches
            red = []
            if status != 200 or ans.get("is") != "kept":
                red.append({"name": "press_answer", "value": ans.get("is") or status, "limit": "kept"})
            if not stored_matches:
                red.append({"name": "stored_memo_matches", "value": False, "limit": True})
            record({
                "step": "press_on_pg",
                "exit": 0 if press_kept else 1,
                "code": None if press_kept else (ans.get("code") or "press_failed"),
                "seconds": round(time.monotonic() - started, 3),
                "red": red,
                "day": TODAY,
                "tap": PRESSED_TAP,
                "answer_status": status,
                "answer_is": ans.get("is"),
                "ms": round(elapsed_ms, 2),
                "stored_matches": stored_matches,
                "revision_before": rev_before,
                "revision_after": rev_after,
            })

        # W6.3a: left --day <TODAY> (checks the notes hold the pressed line, with the runner running).
        runner_before_left = _unit_active(h, "gang-a-runner.service")
        left_version = h.version()
        left_entry = _run_step(h, "left --day", "left", "--day", TODAY)
        left_last = _last_json(h.said)
        left_entry["runner_active_before"] = runner_before_left
        if install_b_fwd["exit"] == 0 and runner_before_left != "active":
            left_entry["red"].append({"name": "runner_active_before_left", "value": runner_before_left, "limit": "active"})
        left_entry["version_before"] = left_version
        if left_version == 6:
            left_entry["proves_nothing"] = True
        left_dir = left_last.get("dir") if isinstance(left_last.get("dir"), str) else ""
        notes_info = _check_notes(os.path.join(h.p(left_dir), "notes") if left_dir else "", TODAY, PRESSED_MEMO)
        left_entry["day"] = TODAY
        left_entry["notes_files"] = notes_info["files"]
        left_entry["notes_lines"] = notes_info["lines"]
        left_entry["pressed_line_present"] = notes_info["has_pressed_line"]
        if press_kept and not notes_info["has_pressed_line"]:
            left_entry["red"].append({"name": "pressed_line_in_left_notes", "value": False, "limit": True})
        record(left_entry)

        # W24: bring --day=<bring_day> on PostgreSQL (after left): dry-run unchanged, --write brings homework,
        # twice writes nothing new, and a teacher-pressed homework stays byte for byte unchanged.
        bring_hw_text = ""
        bring_ok = False
        if not press_kept or left_version < 7:
            record(_not_walked("bring --day", "press_on_pg_failed_or_version_below_7"))
        else:
            now_kst = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
            bring_day = (now_kst - dt.timedelta(days=1)).strftime("%Y-%m-%d")
            due_day = (now_kst + dt.timedelta(days=2)).strftime("%Y-%m-%d")
            students_list = _ont_search(h, h.p(STORE), "student", limit=10)
            other_student = next((s["key"] for s in students_list if s["key"] != student), "")
            teachers_list = _ont_search(h, h.p(STORE), "teacher", limit=5)
            teacher_key = teachers_list[0]["key"] if teachers_list else "t-1"
            bring_hw_text = f"- {due_day}까지\n- w24 invented terminal homework 4문항"
            seed_actions = [
                {
                    "request_id": "1",
                    "action_type": "write_record",
                    "parameters": {
                        "this": {"object_type": "lesson_record", "namespace": NAMESPACE, "native_key": f"{student}|{bring_day}"},
                        "student": {"object_type": "student", "namespace": NAMESPACE, "native_key": student},
                        "lesson_on": bring_day,
                        "progress": "w24 invented progress",
                        "homework": bring_hw_text,
                        "lesson_memo": "",
                        "version": 1,
                        "written_at": f"{bring_day}T10:00:00Z",
                    },
                },
                {
                    "request_id": "2",
                    "action_type": "settle_record",
                    "parameters": {
                        "this": {"object_type": "lesson_record", "namespace": NAMESPACE, "native_key": f"{student}|{bring_day}"},
                        "state": "on_lms",
                    },
                },
            ]
            pressed_hw_key = "h-w24-pg-press"
            pressed_before_fields = None
            if other_student:
                seed_actions.extend([
                    {
                        "request_id": "3",
                        "action_type": "write_record",
                        "parameters": {
                            "this": {"object_type": "lesson_record", "namespace": NAMESPACE, "native_key": f"{other_student}|{bring_day}"},
                            "student": {"object_type": "student", "namespace": NAMESPACE, "native_key": other_student},
                            "lesson_on": bring_day,
                            "progress": "w24 pressed progress",
                            "homework": f"- {due_day}까지\n- w24 terminal text that must not replace press",
                            "lesson_memo": "",
                            "version": 1,
                            "written_at": f"{bring_day}T10:00:00Z",
                        },
                    },
                    {
                        "request_id": "4",
                        "action_type": "settle_record",
                        "parameters": {
                            "this": {"object_type": "lesson_record", "namespace": NAMESPACE, "native_key": f"{other_student}|{bring_day}"},
                            "state": "on_lms",
                        },
                    },
                    {
                        "request_id": "5",
                        "action_type": "set_homework",
                        "parameters": {
                            "this": {"object_type": "lesson_decision", "namespace": NAMESPACE, "native_key": "d-w24-pg-press"},
                            "homework": {"object_type": "homework", "namespace": NAMESPACE, "native_key": pressed_hw_key},
                            "teacher": {"object_type": "teacher", "namespace": NAMESPACE, "native_key": teacher_key},
                            "proposal_by": "nobody",
                            "seen": [],
                            "options": ["his"],
                            "choice": "his text",
                            "expected": "all done",
                            "check_on": due_day,
                            "blind": False,
                            "on_paper_first": False,
                            "device": "pc",
                            "tapped_at": f"{bring_day}T09:00:00Z",
                            "student": {"object_type": "student", "namespace": NAMESPACE, "native_key": other_student},
                            "given_on": bring_day,
                            "due_on": due_day,
                            "text": f"- {due_day}까지\n- w24 teacher pressed homework exact",
                            "units": [],
                            "item_count": 3,
                            "free_days": 1,
                        },
                    },
                ])
            _ont_json(h, h.p(STORE), "action", "batch", ask={"domain": "academy_memory", "request_id": "w24-pg-seed", "actions": seed_actions})
            if other_student:
                _, pressed_before_fields = _ont_get(h, h.p(STORE), "homework", pressed_hw_key)
            hw_before = len(_ont_search(h, h.p(STORE), "homework", limit=200))
            bring_dry = _run_step(h, "bring --day (dry run)", "bring", f"--day={bring_day}")
            bring_dry_last = _last_json(h.said)
            hw_after_dry = len(_ont_search(h, h.p(STORE), "homework", limit=200))
            if hw_after_dry != hw_before:
                bring_dry["red"].append({"name": "dry_run_store_unchanged", "value": hw_after_dry, "limit": hw_before})
            bring_dry["homeworks"] = bring_dry_last.get("homeworks")
            bring_dry["skipped_by_code"] = bring_dry_last.get("skipped_by_code")
            record(bring_dry)

            bring_write = _run_step(h, "bring --day --write", "bring", f"--day={bring_day}", "--write")
            bring_write_last = _last_json(h.said)
            hw_after_write = _ont_search(h, h.p(STORE), "homework", limit=200)
            if bring_write["exit"] == 0 and not any(x["fields"].get("text") == bring_hw_text for x in hw_after_write):
                bring_write["red"].append({"name": "brought_homework_present", "value": False, "limit": True})
            if other_student and pressed_before_fields is not None:
                _, pressed_after_fields = _ont_get(h, h.p(STORE), "homework", pressed_hw_key)
                if pressed_after_fields != pressed_before_fields:
                    bring_write["red"].append({"name": "pressed_homework_unchanged", "value": False, "limit": True})
            bring_write["written"] = bring_write_last.get("written")
            bring_write["actions_grew"] = bring_write_last.get("actions_grew")
            bring_write["remaining_batches"] = bring_write_last.get("remaining_batches")
            record(bring_write)

            bring_twice = _run_step(h, "bring --day --write (twice)", "bring", f"--day={bring_day}", "--write")
            bring_twice_last = _last_json(h.said)
            if bring_twice["exit"] == 0 and bring_twice_last.get("written") != 0:
                bring_twice["red"].append({"name": "second_run_writes_nothing", "value": bring_twice_last.get("written"), "limit": 0})
            bring_ok = bring_write["exit"] == 0 and not bring_write["red"]
            record(bring_twice)

        # W6.4: Speed readings (40 sequential presses on PG service and on v7 SQLite service). No limit.
        if not press_kept:
            record(_not_walked("speed_postgresql", "press_on_pg_failed"))
            record(_not_walked("speed_sqlite", "press_on_pg_failed"))
        else:
            start_rev, _ = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{BENCH_DAY}")
            pg_stats = _bench_presses(sock_path, login, origin, student, BENCH_DAY, start_rev, "w6-pg-b")
            record({
                "step": "speed_postgresql",
                "exit": 0 if not pg_stats["errors"] else 1,
                "code": None if not pg_stats["errors"] else pg_stats["errors"][0].get("code"),
                "red": [] if not pg_stats["errors"] else [{"name": "pg_bench_error", "value": pg_stats["errors"][0], "limit": None}],
                **pg_stats,
            })
            record(_bench_sqlite_service(h, login, origin, logins, student))

        # W6.5: Stop throw-away PostgreSQL, send one more press, run left, restart PG, check recovery.
        if not press_kept:
            record(_not_walked("store_stops", "press_on_pg_failed"))
        else:
            started = time.monotonic()
            h.stop_server()
            try:
                saw_away, state_while_down = _wait_store_state(sock_path, login, "away", timeout=15.0)
                stop_status, stop_ans, _ = _press_record(sock_path, login, origin, student, STOP_DAY, "", STOP_MEMO, STOP_TAP)
                in_taps = _tap_in_journal(h.p(TAPS_FILE), STOP_TAP)
                left_down = _run_step(h, "left (store stopped)", "left", "--day", STOP_DAY)
            finally:
                h.start_server()
            rec_start = time.monotonic()
            deadline = rec_start + 20.0
            reached = False
            stored_stop_matches = False
            while time.monotonic() < deadline:
                rev_stop, fields_stop = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{STOP_DAY}")
                if rev_stop:
                    reached = True
                    stored_stop_matches = fields_stop.get("lesson_memo") == STOP_MEMO
                    break
                time.sleep(0.5)
            recovery_s = round(time.monotonic() - rec_start, 3)
            red = []
            if not in_taps:
                red.append({"name": "stop_press_in_taps_jsonl", "value": False, "limit": True})
            if left_down["exit"] == 0 or left_down["code"] != "store_unreadable":
                red.append({
                    "name": "left_while_down",
                    "value": "exit_0" if left_down["exit"] == 0 else left_down["code"],
                    "limit": "store_unreadable",
                })
            if not reached:
                red.append({"name": "reached_store_by_itself", "value": False, "limit": True})
            elif not stored_stop_matches:
                red.append({"name": "stop_press_stored_matches", "value": False, "limit": True})
            record({
                "step": "store_stops",
                "exit": 0 if not red else 1,
                "code": None if not red else (red[0]["name"]),
                "seconds": round(time.monotonic() - started, 3),
                "red": red,
                "saw_away": saw_away,
                "state_while_down": state_while_down,
                "answer_status": stop_status,
                "answer": stop_ans,
                "in_taps_jsonl": in_taps,
                "left_exit": left_down["exit"],
                "left_code": left_down["code"],
                "reached_store_by_itself": reached,
                "stored_matches": stored_stop_matches,
                "recovery_seconds": recovery_s,
            })

        # W7: one press of each honest kind traced against the installed PG service (uses TRACE_DAY, leaves TODAY untouched).
        if not press_kept:
            record(_not_walked("trace_pg", "press_on_pg_failed"))
        else:
            teacher = logins.get(login.lower(), logins.get(login, "t-1"))
            record(_trace_pg_presses(h, sock_path, login, origin, student, teacher))

        # W27: every remaining installer verb that takes the store or running service (between forward B and back).
        hw_check = bring_hw_text if bring_ok else ""
        w27_ops_base = len(_edu_ops_calls(h))
        if not press_kept or not service_ready:
            for verb_step in (
                "answers --from",
                "on --word C",
                "status (after on)",
                "off",
                "on (again)",
                "update <commit>",
                "undo",
                "second-copy",
                "restore --dump (count)",
                "restore --word D",
            ):
                record(_not_walked(verb_step, "service_not_ready_or_press_failed"))
        else:
            _wait_store_state(sock_path, login, "here", timeout=30.0)
            ans_path, ans_err = _prepare_answers_file(h)
            if not ans_path:
                record(_not_walked("answers --from", ans_err))
            else:
                ans_step = _run_step(h, "answers --from", "answers", "--from", ans_path)
                ans_last = _last_json(h.said)
                ans_step["taken"] = ans_last.get("taken")
                ans_step["not_taken"] = ans_last.get("not_taken")
                ans_step["dir"] = ans_last.get("dir")
                _check_after_verb(h, ans_step, student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
                if ans_step["exit"] == 0 and ans_last.get("taken") != 1:
                    ans_step["red"].append({"name": "answers_taken_count", "value": ans_last.get("taken"), "limit": 1})
                if ans_step["exit"] == 0 and isinstance(ans_last.get("dir"), str) and not os.path.isdir(h.p(f"/pc/home/{ans_last['dir']}")):
                    ans_step["red"].append({"name": "answers_second_copy_dir", "value": False, "limit": True})
                record(ans_step)

            on_c = _run_step(h, "on --word C", "on", "--word", WORDS["C"])
            _check_after_verb(h, on_c, student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
            if on_c["exit"] == 0 and (h.json("/etc/gang-a/host.json", {}) or {}).get("effects") != "on":
                on_c["red"].append({"name": "effects_not_on", "value": (h.json("/etc/gang-a/host.json", {}) or {}).get("effects"), "limit": "on"})
            record(on_c)

            st_after_on = _run_step(h, "status (after on)", "status")
            st_after_on_json = _step_json(h.said, "status")
            st_after_on["effects"] = st_after_on_json.get("effects")
            st_after_on["second_copy"] = st_after_on_json.get("second_copy")
            _check_after_verb(h, st_after_on, student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
            record(st_after_on)

            off_step = _run_step(h, "off", "off")
            _check_after_verb(h, off_step, student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
            if off_step["exit"] == 0 and (h.json("/etc/gang-a/host.json", {}) or {}).get("effects") != "off":
                off_step["red"].append({"name": "effects_not_off", "value": (h.json("/etc/gang-a/host.json", {}) or {}).get("effects"), "limit": "off"})
            record(off_step)

            on_again = _run_step(h, "on (again)", "on", "--word", WORDS["G"])
            _check_after_verb(h, on_again, student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
            if on_again["exit"] == 0 and (h.json("/etc/gang-a/host.json", {}) or {}).get("effects") != "on":
                on_again["red"].append({"name": "effects_not_on", "value": (h.json("/etc/gang-a/host.json", {}) or {}).get("effects"), "limit": "on"})
            record(on_again)

            c1, c2, proof_path = _make_second_release_commit(h)
            upd_step = _run_step(h, "update <commit>", "update", c2, "--readable-by", proof_path)
            upd_last = _last_json(h.said)
            upd_active = os.path.basename(os.readlink(h.p("/opt/gang-a/current"))) if os.path.islink(h.p("/opt/gang-a/current")) else ""
            upd_commit = (h.json(f"{OPT_RELEASES}/{upd_active}/provenance.json", {}) or {}).get("commit") if upd_active else None
            upd_step["from_commit"] = c1[:12]
            upd_step["to_commit"] = c2[:12]
            upd_step["active_commit"] = upd_commit[:12] if isinstance(upd_commit, str) else None
            upd_step["release"] = upd_last.get("release")
            _check_after_verb(h, upd_step, student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
            if upd_step["exit"] == 0 and upd_commit != c2:
                upd_step["red"].append({"name": "update_active_commit", "value": upd_step["active_commit"], "limit": c2[:12]})
            record(upd_step)

            undo_rel_step = _run_step(h, "undo", "undo")
            undo_active = os.path.basename(os.readlink(h.p("/opt/gang-a/current"))) if os.path.islink(h.p("/opt/gang-a/current")) else ""
            undo_commit = (h.json(f"{OPT_RELEASES}/{undo_active}/provenance.json", {}) or {}).get("commit") if undo_active else None
            undo_rel_step["active_commit"] = undo_commit[:12] if isinstance(undo_commit, str) else None
            _check_after_verb(h, undo_rel_step, student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
            if undo_rel_step["exit"] == 0 and undo_commit != c1:
                undo_rel_step["red"].append({"name": "undo_active_commit", "value": undo_rel_step["active_commit"], "limit": c1[:12]})
            record(undo_rel_step)

            sc_step = _run_step(h, "second-copy", "second-copy")
            sc_last = _last_json(h.said)
            sc_step["result"] = sc_last.get("result")
            sc_step["dir"] = sc_last.get("dir")
            sc_step["files"] = sc_last.get("files")
            _check_after_verb(h, sc_step, student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
            if sc_step["exit"] == 0 and isinstance(sc_last.get("dir"), str) and not os.path.isdir(h.p(f"/pc/home/{sc_last['dir']}")):
                sc_step["red"].append({"name": "second_copy_dir_missing", "value": False, "limit": True})
            record(sc_step)

            dump_rel, dump_err = _choose_pg_dump(h)
            if not dump_rel:
                record(_not_walked("restore --dump (count)", dump_err))
                record(_not_walked("restore --word D", dump_err))
            else:
                time.sleep(1.1)
                after_dump_note = "w27-after-dump-note"
                noted = h.note(after_dump_note)
                rst_count = _run_step(h, "restore --dump (count)", "restore", "--dump", dump_rel)
                rst_state = (h.json(f"{KEEP}/state.json", {}) or {}).get("restore") or {}
                rst_count["expected_refusal"] = rst_count["exit"] == 1 and rst_count["code"] == "word_missing"
                rst_count["counted_n"] = rst_state.get("n")
                rst_count["counted_m"] = rst_state.get("m")
                _check_after_verb(h, rst_count, expect_exit=1, expect_code="word_missing", student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
                if noted and rst_state.get("m") != 1:
                    rst_count["red"].append({"name": "restore_counted_m", "value": rst_state.get("m"), "limit": 1})
                record(rst_count)

                rst_apply = _run_step(h, "restore --word D", "restore", "--dump", dump_rel, "--word", WORDS["D"])
                _check_after_verb(h, rst_apply, student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_ops_base)
                if rst_apply["exit"] == 0 and noted and after_dump_note in h.notes():
                    rst_apply["red"].append({"name": "after_dump_note_still_present", "value": True, "limit": False})
                record(rst_apply)

        # W6.3b: back (notes hold the pressed line, terminal edu-academy-memory answers, with the runner running before).
        runner_before_back = _unit_active(h, "gang-a-runner.service")
        back_version = h.version()
        back_entry = _run_step(h, "back", "back")
        back_step = _step_json(h.said, "back")
        back_entry["runner_active_before"] = runner_before_back
        back_entry["runner_active_after"] = _unit_active(h, "gang-a-runner.service")
        if install_b_fwd["exit"] == 0 and runner_before_back != "active":
            back_entry["red"].append({"name": "runner_active_before_back", "value": runner_before_back, "limit": "active"})
        if back_entry["runner_active_after"] == "active":
            back_entry["red"].append({"name": "runner_active_after_back", "value": back_entry["runner_active_after"], "limit": "inactive"})
        back_entry["version_before"] = back_version
        if back_version == 6:
            back_entry["proves_nothing"] = True
        back_dir = back_step.get("dir") if isinstance(back_step.get("dir"), str) else ""
        back_notes = _check_notes(os.path.join(h.p(back_dir), "notes") if back_dir else "", TODAY, PRESSED_MEMO)
        names_back = _check_guard_units(h)
        mem_code, mem_out, _ = h.memory("roster")
        terminal_answers = mem_code == 0 and bool(mem_out.strip())
        back_entry["day"] = TODAY
        back_entry["notes_files"] = back_notes["files"]
        back_entry["notes_lines"] = back_notes["lines"]
        back_entry["pressed_line_present"] = back_notes["has_pressed_line"]
        back_entry["names_after_back"] = names_back
        back_entry["terminal_answers"] = terminal_answers
        back_entry["terminal_exit"] = mem_code
        back_entry["terminal_lines"] = len(mem_out.splitlines())
        if press_kept and not back_notes["has_pressed_line"]:
            back_entry["red"].append({"name": "pressed_line_in_back_notes", "value": False, "limit": True})
        if not terminal_answers:
            back_entry["red"].append({"name": "terminal_answers_after_back", "value": mem_code, "limit": 0})
        for gname, _ in GUARD_UNITS:
            nb = names_back[gname]
            if not nb.get("ok") or nb.get("store") != "sqlite" or not isinstance(nb.get("pupils"), int) or nb["pupils"] <= 0:
                back_entry["red"].append({"name": f"{gname}_after_back", "value": nb.get("store") if nb.get("ok") else nb.get("code"), "limit": "sqlite>0"})
        record(back_entry)

        # W27: after back (SQLite v7): back --version-6 (count, then --word F) and remove-old --word E.
        w27_end_ops_base = len(_edu_ops_calls(h))
        if back_entry["exit"] != 0 or h.version() != 7:
            record(_not_walked("back --version-6 (count)", "back_failed_or_not_v7"))
            record(_not_walked("back --version-6 --word F", "back_failed_or_not_v7"))
            record(_not_walked("remove-old --word E", "back_failed_or_not_v7"))
        else:
            six_count = _run_step(h, "back --version-6 (count)", "back", "--version-6")
            six_count_step = _step_json(h.said, "count")
            six_count["expected_refusal"] = six_count["exit"] == 1 and six_count["code"] == "word_missing"
            six_count["counted_n"] = six_count_step.get("n")
            six_count["counted_left"] = six_count_step.get("left")
            _check_after_verb(h, six_count, expect_exit=1, expect_code="word_missing", student=student, bring_hw_text=hw_check, expect_version=7, edu_ops_baseline=w27_end_ops_base)
            record(six_count)

            six_apply = _run_step(h, "back --version-6 --word F", "back", "--version-6", "--word", WORDS["F"])
            _check_after_verb(h, six_apply, expect_exit=0, expect_code=None, expect_version=6, edu_ops_baseline=w27_end_ops_base)
            if six_apply["exit"] == 0:
                old_types_after = _snapshot_old_types(h.p(f"{STORE}/academy_memory.sqlite"))
                kept_six = _kept_six(h)
                old_types_before_move = _snapshot_old_types(kept_six) if kept_six else {}
                if not any(old_types_before_move.values()):
                    six_apply["red"].append({"name": "kept_version_6", "value": 0, "limit": ">0"})
                diff = _diff_old_types(old_types_before_move, old_types_after)
                if diff:
                    six_apply["old_types_diff"] = diff
                # The presses of the walk add rows, and they change a reminder and a counselling; nothing old may be gone or be another.
                if any(v["removed"] or (v["changed"] and t not in ("reminder", "counseling")) for t, v in diff.items()):
                    six_apply["red"].append({
                        "name": "old_types_differ",
                        "value": {t: {k: len(v[k]) for k in ("added", "removed", "changed")} for t, v in diff.items()},
                        "limit": {},
                    })
                else:
                    six_apply["old_types_equal"] = True
            record(six_apply)

            kept_dir = h.p(f"{KEEP}/kept")
            old_ts = dt.datetime.fromtimestamp(time.time() - OLD_KEPT_AGE_SECONDS, dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            old_kept_name = f"academy_memory-6-{old_ts}.sqlite"
            old_kept_rel = f"{KEEP}/kept/{old_kept_name}"
            old_lists_rel = f"{old_kept_rel}.lists"
            fresh_kept = {n for n in os.listdir(kept_dir) if n.startswith("academy_memory-") and n.endswith(".sqlite")} if os.path.isdir(kept_dir) else set()
            shutil.copyfile(h.p(f"{STORE}/academy_memory.sqlite"), h.p(old_kept_rel))
            os.chmod(h.p(old_kept_rel), 0o600)
            os.makedirs(h.p(old_lists_rel), mode=0o700, exist_ok=True)
            pupils_src = h.p(f"{KEEP}/pupils.json")
            if os.path.isfile(pupils_src):
                shutil.copyfile(pupils_src, h.p(f"{old_lists_rel}/pupils.json"))
                os.chmod(h.p(f"{old_lists_rel}/pupils.json"), 0o600)

            rm_old = _run_step(h, "remove-old --word E", "remove-old", "--word", WORDS["E"])
            _check_after_verb(h, rm_old, expect_exit=0, expect_code=None, expect_version=6, edu_ops_baseline=w27_end_ops_base)
            if rm_old["exit"] == 0:
                if h.there(old_kept_rel):
                    rm_old["red"].append({"name": "old_kept_not_removed", "value": old_kept_name, "limit": "absent"})
                if h.there(old_lists_rel):
                    rm_old["red"].append({"name": "old_kept_lists_not_removed", "value": f"{old_kept_name}.lists", "limit": "absent"})
                gone_fresh = sorted(n for n in fresh_kept if not h.there(f"{KEEP}/kept/{n}"))
                if gone_fresh:
                    rm_old["red"].append({"name": "fresh_kept_removed", "value": gone_fresh, "limit": []})
            rm_old["old_kept"] = old_kept_name
            rm_old["fresh_kept_count"] = len(fresh_kept)
            record(rm_old)

        # W19: with the real runner running against the fake LMS, confirm read.roster succeeded and zero write calls were made.
        all_edu_ops = _edu_ops_calls(h)
        read_roster_calls = sum(1 for c in all_edu_ops if c.get("command") == "student list" and c.get("exit") == 0)
        write_calls = [c for c in all_edu_ops if c.get("is_effect") or c.get("command") in EFFECT_COMMANDS]
        effects_red = []
        if read_roster_calls == 0:
            effects_red.append({"name": "no_read_roster_call", "value": 0, "limit": ">=1"})
        if write_calls:
            effects_red.append({"name": "effect_call_made", "value": len(write_calls), "limit": 0})
        record({
            "step": "no_effect_calls",
            "exit": 0 if not effects_red else 1,
            "code": None if not effects_red else effects_red[0]["name"],
            "seconds": 0.0,
            "red": effects_red,
            "total_calls": len(all_edu_ops),
            "read_roster_calls": read_roster_calls,
            "commands": sorted({str(c.get("command") or c.get("argv") or "") for c in all_edu_ops}),
            "write_calls": len(write_calls),
        })

        expected_refusal_steps = (
            "install --to database (old guard)",
            "install --undo health",
            "restore --dump (count)",
            "back --version-6 (count)",
        )
        refused = [
            r for r in results
            if (
                (r["step"] == "rehearse --part 1 (unjudged)" and (not r.get("expected_unjudged") or r.get("work_left")))
                or (r["step"] in expected_refusal_steps and (not r.get("expected_refusal") or r["red"]))
                or (r["step"] not in ("rehearse --part 1 (unjudged)", *expected_refusal_steps) and (
                    r["exit"] != 0
                    or r["red"]
                    or r.get("status") == "not walked"
                    or r.get("proves_nothing")
                    or r.get("work_left")
                    or (r["step"] == "rehearse --part 2" and not r.get("network_isolated"))
                ))
            )
        ]
        self.assertEqual(refused, [], f"steps refused or red: {json.dumps(refused)}")


if __name__ == "__main__":
    unittest.main()
