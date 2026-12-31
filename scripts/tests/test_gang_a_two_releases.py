"""Walk `undo` and `update` of `scripts/gang-a-install` across the two real releases (OLD and NEW)
on a throwaway `evening_host.Host(real_rehearsal=True)` with an invented class.

Two files lie at the root of the worktree at run time (overridable by env vars):
- `GANG_A_OLD_TREE` (default `<repo>/old-tree.pack`): plain tar of all tracked files of OLD.
- `GANG_A_RELEASES` (default `<repo>/releases.pack`): JSON `{commit: {path: sha256}}`.

They are made on the host that holds both releases, never committed:
  git archive --format=tar -o old-tree.pack <OLD>
  releases.pack: the sha256 of each file below /opt/gang-a/releases/<release>, under the commit of its provenance.json
Without them the test is skipped, so the hosted check does not walk; the Lead of the installation walks it before an update
(GANG_A_OLD_COMMIT the running release, GANG_A_NEW_COMMIT the next one). A NEW that is not installed yet has no list of files:
the walk then ends with the one red line `releases_pack_commit_missing`, which is known and says only that.

Does not stop at the first refusal: prints one JSON line per step via `print(json.dumps(...), flush=True)`
and fails at the end if any step emitted a red line. Each case runs inside its own try/except and
recovers to a known state (service and runner up, NEW active, no `held` or `slow-print` file).
Environment `TWO_RELEASES_CASES` (comma list, default all, in order given) selects cases.
"""
import datetime as dt
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from evening_host import KEEP, LACKS, REPLACED_REPO_PATHS, REPO, STORE, WORDS, Host, sh  # noqa: E402
from test_gang_a_evening import DATABASE, RELEASE  # noqa: E402
from test_gang_a_one_path import (  # noqa: E402
    EFFECT_COMMANDS,
    NAMESPACE,
    OPT_RELEASES,
    PAGE_SOCKET,
    TODAY,
    VEGA,
    _edu_ops_calls,
    _freeze_lists,
    _last_json,
    _ont_get,
    _ont_json,
    _ont_search,
    _press_record,
    _pupil_key,
    _run_step,
    _send_press,
    _unit_active,
    _unix_http,
    _wait_store_state,
    _write_lists,
)

OLD_COMMIT = os.environ.get("GANG_A_OLD_COMMIT") or "5edd79a61fd09b113503bb5e1acecb9bdbc7f712"
NEW_COMMIT = os.environ.get("GANG_A_NEW_COMMIT") or "08477f708943c7daf4e08780342355b397d122a8"
OLD_TREE = pathlib.Path(os.environ.get("GANG_A_OLD_TREE") or REPO / "old-tree.pack")
RELEASES_PACK = pathlib.Path(os.environ.get("GANG_A_RELEASES") or REPO / "releases.pack")

DEFAULT_CASES = ("held", "print", "settings11", "second_undo", "forward", "plain")
WHOLE_TYPES = ("student", "lesson_record", "homework", "effect", "lesson_decision")
UNITS = ("gang-a.service", "gang-a-runner.service")
CLOSED_NAMES = ("closed", "runner-closed")
HELD_PATH = "/rehearsal-fake/held"
SLOW_PRINT_PATH = "/rehearsal-fake/slow-print"
SLOW_PRINT_LOG = "/var/log/slow-print.jsonl"
FAKE_WORLD_PATH = "/rehearsal-fake/lms-world/world.json"
SLOW_READ_PATH = "/rehearsal-fake/lms-world/slow-show"  # `student show`, the first call of each reading of a pupil
RESULTS_PATH = "/var/lib/gang-a/service/results.json"
BACKUP_LAST_PATH = "/var/lib/agent-platform/backup-academy/last.json"
PROOF_PATH = "/proof-update.json"

OLD_PRESSED_MEMO = "two-releases-old-memo-2027-01-11"
OLD_PRESSED_TAP = "tr-old-memo-0001"
PLAIN_DAY_NEW = "2027-01-16"
PLAIN_DAY_OLD = "2027-01-17"
PLAIN_MEMO_NEW = "two-releases-plain-new-memo-2027-01-16"
PLAIN_HW_NEW = "two-releases-plain-new-hw-2027-01-16"
PLAIN_MEMO_OLD = "two-releases-plain-old-memo-2027-01-17"
MAX_FILE_DIFF_LIST = 20
BACKUP_MAX_AGE_S = 6000  # refresh before the installer's 2 h limit


def setUpModule():
    missing = list(LACKS)
    if not OLD_TREE.is_file():
        missing.append(str(OLD_TREE))
    if not RELEASES_PACK.is_file():
        missing.append(str(RELEASES_PACK))
    if missing:
        raise unittest.SkipTest(f"not here: {', '.join(missing)}")


def _utc_now():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_utc(text):
    if not isinstance(text, str) or not text:
        return None
    s = text[:-1] + "+00:00" if text.endswith("Z") else text
    try:
        d = dt.datetime.fromisoformat(s)
    except ValueError:
        return None
    return d.replace(tzinfo=dt.timezone.utc) if d.tzinfo is None else d.astimezone(dt.timezone.utc)


def _decided(opt):
    return {
        "proposal_by": "nobody",
        "seen": [],
        "options": [opt],
        "blind": False,
        "on_paper_first": False,
        "expected": "checked",
        "check_on": "2027-01-22",
    }


def _active_release_commit(h):
    cur = h.p("/opt/gang-a/current")
    if not os.path.islink(cur):
        return "", None
    rel = os.path.basename(os.readlink(cur))
    prov = h.json(f"{OPT_RELEASES}/{rel}/provenance.json", {}) or {}
    return rel, prov.get("commit")


def _closed_files(h):
    return [name for name in CLOSED_NAMES if h.there(f"{KEEP}/{name}")]


def _closed_bytes(h):
    out = {}
    for name in CLOSED_NAMES:
        p = h.p(f"{KEEP}/{name}")
        out[name] = pathlib.Path(p).read_bytes() if os.path.lexists(p) else None
    return out


def _unit_states(h):
    out = {}
    for u in UNITS:
        act = _unit_active(h, u)
        en = subprocess.run([h.p("/usr/bin/systemctl"), "is-enabled", u], env=h.env, capture_output=True, text=True, check=False).stdout.strip()
        out[u] = {"active": act, "enabled": en}
    return out


def _file_bytes(path):
    try:
        return pathlib.Path(path).read_bytes()
    except OSError:
        return None


def _read_jsonl(path):
    if not os.path.isfile(path):
        return []
    out = []
    with open(path, encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            raw = raw.strip()
            if not raw:
                continue
            try:
                obj = json.loads(raw)
            except ValueError:
                continue
            if isinstance(obj, dict):
                out.append(obj)
    return out


def _snapshot_objects(h):
    store_dir = h.p(STORE)
    snap = {}
    for obj_type in WHOLE_TYPES:
        rows = {}
        cont = None
        while True:
            ask = {"object_type": obj_type, "limit": 200, **({"continuation": cont} if cont else {})}
            rc, doc = _ont_json(h, store_dir, "search", ask=ask)
            if rc != 0 or not isinstance(doc, dict):
                raise RuntimeError(f"ont search {obj_type} failed: exit {rc}")
            res = doc.get("result") or {}
            for obj in res.get("objects") or []:
                key = obj["id"]["native_key"]
                head = obj.get("head") or {}
                fields = {k: v.get("value") for k, v in (head.get("fields") or {}).items() if isinstance(v, dict) and v.get("kind") == "value"}
                rows[key] = fields
            cont = res.get("continuation")
            if not cont:
                break
        snap[obj_type] = rows
    return snap


def _diff_objects(before, after):
    changed = []
    added = []
    for t in WHOLE_TYPES:
        bmap = before.get(t, {})
        amap = after.get(t, {})
        for k, bfields in sorted(bmap.items()):
            if k not in amap:
                changed.append({"type": t, "key": k, "why": "missing"})
            elif amap[k] != bfields:
                afields = amap[k]
                diff_fields = sorted(fk for fk in set(bfields) | set(afields) if bfields.get(fk) != afields.get(fk))
                changed.append({"type": t, "key": k, "why": "changed", "fields": diff_fields})
        for k in sorted(amap):
            if k not in bmap:
                added.append({"type": t, "key": k})
    return changed, added


def _effect_calls_since(h, baseline):
    calls = _edu_ops_calls(h)[baseline:]
    return [c for c in calls if c.get("is_effect") or c.get("command") in EFFECT_COMMANDS]


def _probe_page(sock_path, login):
    root_st, _, root_raw = _unix_http(sock_path, "GET", "/", {"tailscale-user-login": login}, timeout=10.0)
    h_st, h_json, h_raw = _unix_http(sock_path, "GET", "/api/health", {"tailscale-user-login": login}, timeout=10.0)
    return {
        "root_status": root_st,
        "root_answered": root_st == 200,
        "root_bytes": len(root_raw.encode("utf-8", "replace")) if root_st else 0,
        "health_status": h_st,
        "health_answered": h_st == 200,
        "health": h_json if isinstance(h_json, dict) else (h_raw[:200] if h_raw else None),
    }


def _check_whole(h, *, expected_commit, login, before_snap=None, allow_changed=(), ops_baseline=None, allowed_effects=0, health_timeout=30.0):
    sock_path = h.p(PAGE_SOCKET)
    rel, active_commit = _active_release_commit(h)
    units = {u: _unit_active(h, u) for u in UNITS}
    closed = _closed_files(h)
    ready, store_state = _wait_store_state(sock_path, login, "here", timeout=health_timeout)
    _, health_json, _ = _unix_http(sock_path, "GET", "/api/health", {"tailscale-user-login": login}, timeout=10.0)
    red = []
    if active_commit != expected_commit:
        red.append({"name": "active_commit", "value": active_commit, "limit": expected_commit})
    for u, st in units.items():
        if st != "active":
            red.append({"name": f"unit_not_active:{u}", "value": st, "limit": "active"})
    if closed:
        red.append({"name": "closed_files_present", "value": closed, "limit": []})
    if not ready or store_state != "here":
        red.append({"name": "health_store", "value": store_state, "limit": "here"})

    facts = {
        "active_release": rel,
        "active_commit": active_commit,
        "units": units,
        "closed_files": closed,
        "health_store": store_state,
        "health_version": health_json.get("version") if isinstance(health_json, dict) else None,
    }

    if before_snap is not None:
        after_snap = _snapshot_objects(h)
        changed, added = _diff_objects(before_snap, after_snap)
        allow_set = set(allow_changed)
        unexpected_changed = [c for c in changed if (c["type"], c["key"]) not in allow_set]
        facts["object_diff"] = changed
        facts["objects_added"] = added
        if unexpected_changed:
            red.append({"name": "objects_changed_or_missing", "value": unexpected_changed[:MAX_FILE_DIFF_LIST], "limit": []})

    if ops_baseline is not None:
        effects = _effect_calls_since(h, ops_baseline)
        facts["effect_calls_since"] = len(effects)
        facts["effect_commands_since"] = [{"command": e.get("command"), "plan_sha": e.get("plan_sha"), "approve_sha": e.get("approve_sha"), "exit": e.get("exit")} for e in effects]
        if len(effects) > allowed_effects:
            red.append({"name": "unexpected_effect_calls", "value": len(effects), "limit": allowed_effects})

    return not red, facts, red


def _ensure_fresh_backup(h, max_age_s=BACKUP_MAX_AGE_S):
    last = h.json(BACKUP_LAST_PATH, {}) or {}
    made = _parse_utc(last.get("at"))
    now = dt.datetime.now(dt.timezone.utc)
    if last.get("code") is None and made is not None and (now - made).total_seconds() < max_age_s:
        return False, None
    p = subprocess.run([h.p("/usr/bin/systemctl"), "start", "ont-backup-academy.service"], env=h.env, capture_output=True, text=True, timeout=180, check=False)
    if p.returncode != 0:
        return True, f"backup_exit_{p.returncode}"
    return True, None


def _open_gate(h, *, field, commit):
    state = h.json(f"{KEEP}/state.json", {}) or {}
    now = _utc_now()
    mem_path = h.p("/usr/local/bin/edu-academy-memory")
    memory = {"memory": hashlib.sha256(pathlib.Path(mem_path).read_bytes()).hexdigest()} if os.path.isfile(mem_path) else {}
    if field == "rehearsal":
        state["rehearsal"] = {"commit": commit, "parts": ["1", "2"], "ok": True, "at": now, **memory}
    else:
        entry = {"parts": ["1", "2"], "ok": True, "at": now, **memory}
        state.setdefault("rehearsals", {})[commit] = entry
    h.write(f"{KEEP}/state.json", state, 0o600)
    return {
        "step": "gate opened by the test",
        "exit": 0,
        "code": None,
        "detail": f"opened state[{field!r}] for {commit[:12]}",
        "seconds": 0.0,
        "red": [],
        "field": field,
        "commit": commit,
    }


def _find_pack_entry(pack, commit):
    if commit in pack:
        return commit, pack[commit]
    prefix = commit[:12]
    matches = [k for k in pack if k.startswith(prefix)]
    if len(matches) == 1:
        return matches[0], pack[matches[0]]
    return None, None


def _compare_release_files(h, step_name, release_name, pack, expected_real_commit):
    started = time.monotonic()
    prov = h.json(f"{OPT_RELEASES}/{release_name}/provenance.json", {}) or {}
    built = prov.get("sha256")
    pack_key, wanted = _find_pack_entry(pack, expected_real_commit)
    red = []
    if not isinstance(built, dict):
        red.append({"name": "provenance_sha256_missing", "value": release_name, "limit": "dict"})
        return {
            "step": step_name, "exit": 1, "code": "provenance_missing", "detail": release_name,
            "seconds": round(time.monotonic() - started, 3), "red": red, "release": release_name,
        }
    if not isinstance(wanted, dict):
        red.append({"name": "releases_pack_commit_missing", "value": expected_real_commit, "limit": sorted(pack.keys())[:10]})
        return {
            "step": step_name, "exit": 1, "code": "pack_commit_missing", "detail": expected_real_commit,
            "seconds": round(time.monotonic() - started, 3), "red": red, "release": release_name,
        }

    replaced_set = set(REPLACED_REPO_PATHS)
    differ, missing, extra = [], [], []
    replaced = []
    for path in sorted(set(built) | set(wanted)):
        in_b = path in built
        in_w = path in wanted
        if in_b and in_w:
            if built[path] == wanted[path]:
                continue
            kind = "differ"
        elif in_w:
            kind = "missing"
        else:
            kind = "extra"
        if path in replaced_set:
            replaced.append({"path": path, "kind": kind})
        elif kind == "differ":
            differ.append(path)
        elif kind == "missing":
            missing.append(path)
        else:
            extra.append(path)

    if differ or missing or extra:
        red.append({
            "name": "release_files_mismatch",
            "value": {"differ": len(differ), "missing": len(missing), "extra": len(extra)},
            "limit": {"differ": 0, "missing": 0, "extra": 0},
        })

    return {
        "step": step_name,
        "exit": 0 if not red else 1,
        "code": None if not red else "release_files_mismatch",
        "detail": f"compared {release_name} against {pack_key[:12]}",
        "seconds": round(time.monotonic() - started, 3),
        "red": red,
        "release": release_name,
        "pack_commit": pack_key,
        "built_count": len(built),
        "pack_count": len(wanted),
        "differ_count": len(differ),
        "differ": differ[:MAX_FILE_DIFF_LIST],
        "missing_count": len(missing),
        "missing": missing[:MAX_FILE_DIFF_LIST],
        "extra_count": len(extra),
        "extra": extra[:MAX_FILE_DIFF_LIST],
        "replaced_on_purpose": replaced,
    }


def _ont_get_history(h, store_dir, obj_type, native_key):
    rc, doc = _ont_json(h, store_dir, "get", ask={"id": {"object_type": obj_type, "namespace": NAMESPACE, "native_key": native_key}})
    if rc != 0 or not isinstance(doc, dict):
        return "", {}, []
    objs = (doc.get("result") or {}).get("objects") or []
    if not objs:
        return "", {}, []
    obj = objs[0]
    head = obj.get("head") or ""
    history = []
    head_fields = {}
    for obs in obj.get("observations") or []:
        rev = obs.get("revision") or ""
        fields = {k: v.get("value") for k, v in (obs.get("fields") or {}).items() if isinstance(v, dict) and v.get("kind") == "value"}
        if rev == head:
            head_fields = fields
        history.append({"revision": rev, "state": fields.get("state"), "reason": fields.get("reason"), "ask_why": fields.get("ask_why"), "calls": fields.get("calls")})
    return head, head_fields, history


def _sql_gates(h):
    rc, doc = _ont_json(h, h.p(STORE), "fn", "sql_gates", ask={"parameters": {}})
    if rc != 0 or not isinstance(doc, dict):
        return []
    ans = doc.get("answer")
    return ans if isinstance(ans, list) else []


def _ensure_gate_open_for(h, sock_path, login, origin, kind, student, tap):
    gates = _sql_gates(h)
    g = next((x for x in gates if isinstance(x, dict) and x.get("kind") == kind), None)
    if g and (g.get("state") == "open" or (g.get("state") == "first_only" and g.get("subject") == student)):
        return True, {"already": g.get("state"), "subject": g.get("subject")}
    payload = {
        "tap": tap,
        "at": _utc_now(),
        "device": "pc",
        "saw": {f"effect_gate:{kind}": g.get("revision", "") if g else ""},
        "do": "name_first",
        "kind": kind,
        "subject": student,
    }
    st, ans, _ = _send_press(sock_path, login, origin, payload)
    ok = st == 200 and ans.get("is") in ("kept", "already_kept")
    return ok, {"status": st, "is": ans.get("is"), "code": ans.get("code")}


def _poll_job(sock_path, login, origin, kind, job_input, edits, timeout=60.0):
    deadline = time.monotonic() + timeout
    headers = {"tailscale-user-login": login, "origin": origin, "content-type": "application/json"}
    last_status = 0
    last_body = None
    while time.monotonic() < deadline:
        body = json.dumps({"input": job_input, "edits": edits, "size": "pc"}).encode("utf-8")
        st, parsed, raw = _unix_http(sock_path, "POST", f"/api/job/{kind}", headers, body=body, timeout=30.0)
        last_status = st
        last_body = parsed if isinstance(parsed, dict) else {"raw": raw[:300]}
        if st == 200 and isinstance(parsed, dict):
            if parsed.get("press"):
                return st, parsed
            if parsed.get("code") != "reading":
                return st, parsed
        elif st != 0:
            return st, last_body
        time.sleep(0.5)
    return last_status, {"code": "job_poll_timeout", "last": last_body}


def _find_or_make_printable_paper(h, sock_path, login, origin, student, tap_prefix):
    store_dir = h.p(STORE)
    papers = _ont_search(h, store_dir, "paper", limit=200)
    for p in papers:
        f = p["fields"]
        if f.get("kind") == "exam" and f.get("state") == "draft":
            continue
        if f.get("items") or f.get("clinic_attempt") or f.get("lms_paper_no"):
            return p["key"], {"reused": True, "paper_kind": f.get("kind")}

    items = _ont_search(h, store_dir, "item", limit=50)
    units = _ont_search(h, store_dir, "book_unit", limit=50)
    item_key = items[0]["key"] if items else ""
    sec_unit = next((u["key"] for u in units if u["fields"].get("level") == "section"), units[0]["key"] if units else "")
    if not item_key or not sec_unit:
        return "", {"reused": False, "error": "no_item_or_unit_for_clinic"}
    cl = {
        "tap": f"{tap_prefix}-clinic",
        "at": _utc_now(),
        "device": "pc",
        "saw": {},
        "do": "choose_clinic",
        "student": student,
        "kind": "similar_items",
        "occasion": "book_or_lesson",
        "title": "TwoReleases Print Clinic",
        "sources": [],
        "section": sec_unit,
        "items": [item_key],
        "types": [],
        "dropped": [],
        "on": TODAY,
        "decided": _decided("similar_items"),
    }
    st, ans, _ = _send_press(sock_path, login, origin, cl)
    revs = ans.get("revisions") if isinstance(ans.get("revisions"), dict) else {}
    paper_key = next((k[len("paper:"):] for k in revs if k.startswith("paper:")), "")
    if st != 200 or not paper_key:
        return "", {"reused": False, "status": st, "is": ans.get("is"), "code": ans.get("code")}
    return paper_key, {"reused": False, "paper_key": paper_key, "item": item_key}


def _request_honest_print(h, sock_path, login, origin, student, tap_prefix):
    gate_ok, gate_info = _ensure_gate_open_for(h, sock_path, login, origin, "print", student, f"{tap_prefix}-gate-print")
    if not gate_ok:
        return "", {"ok": False, "stage": "gate", "detail": gate_info}
    paper_key, paper_info = _find_or_make_printable_paper(h, sock_path, login, origin, student, tap_prefix)
    if not paper_key:
        return "", {"ok": False, "stage": "paper", "detail": paper_info}
    job_input = {"subject": student, "student": student, "day": TODAY, "thing": paper_key, "paper": paper_key, "papers": [paper_key]}
    edits = {"printer": "p-0a1b2c3d"}
    st, view = _poll_job(sock_path, login, origin, "print", job_input, edits, timeout=60.0)
    if st == 200 and isinstance(view, dict) and not view.get("press"):
        already = ((view.get("beside") or {}).get("already") or {}).get("print")
        if isinstance(already, str) and already:
            st, view = _poll_job(sock_path, login, origin, "print", job_input, {**edits, "again": already}, timeout=60.0)
    if st != 200 or not isinstance(view, dict) or not view.get("press"):
        return "", {"ok": False, "stage": "job", "status": st, "code": view.get("code") if isinstance(view, dict) else None, "detail": view}
    tap = f"{tap_prefix}-print-req"
    press_body = {
        **view["press"],
        "tap": tap,
        "at": _utc_now(),
        "device": "pc",
        "pages_shown": len((view.get("view") or {}).get("pages") or [{}]),
        "saw": view.get("saw") or {},
    }
    p_st, p_ans, _ = _send_press(sock_path, login, origin, press_body)
    if p_st != 200 or p_ans.get("is") not in ("kept", "already_kept"):
        return "", {"ok": False, "stage": "press", "status": p_st, "is": p_ans.get("is"), "code": p_ans.get("code")}
    revs = p_ans.get("revisions") if isinstance(p_ans.get("revisions"), dict) else {}
    effect_key = next((k[len("effect:"):] for k in revs if k.startswith("effect:")), f"e-{tap}")
    return effect_key, {"ok": True, "paper": paper_key, "paper_info": paper_info, "gate": gate_info, "effect": effect_key, "tap": tap}


def _request_fallback_daily_record(h, sock_path, login, origin, student, tap_prefix):
    gate_ok, gate_info = _ensure_gate_open_for(h, sock_path, login, origin, "daily_record", student, f"{tap_prefix}-gate-dr")
    if not gate_ok:
        return "", {"ok": False, "stage": "gate", "detail": gate_info}
    job_input = {"student": student, "lms": VEGA, "day": TODAY, "first_day": False}
    st, view = _poll_job(sock_path, login, origin, "daily_record", job_input, {}, timeout=60.0)
    if st != 200 or not isinstance(view, dict) or not view.get("press"):
        return "", {"ok": False, "stage": "job", "status": st, "code": view.get("code") if isinstance(view, dict) else None}
    tap = f"{tap_prefix}-dr-req"
    press_body = {
        **view["press"],
        "tap": tap,
        "at": _utc_now(),
        "device": "pc",
        "pages_shown": len((view.get("view") or {}).get("pages") or [{}]),
        "saw": view.get("saw") or {},
        "decided": _decided("save"),
    }
    p_st, p_ans, _ = _send_press(sock_path, login, origin, press_body)
    if p_st != 200 or p_ans.get("is") not in ("kept", "already_kept"):
        return "", {"ok": False, "stage": "press", "status": p_st, "is": p_ans.get("is"), "code": p_ans.get("code")}
    revs = p_ans.get("revisions") if isinstance(p_ans.get("revisions"), dict) else {}
    effect_key = next((k[len("effect:"):] for k in revs if k.startswith("effect:")), f"e-{tap}")
    return effect_key, {"ok": True, "kind": "daily_record", "gate": gate_info, "effect": effect_key, "tap": tap}


def _settings_payload(language, text_px):
    return {
        "language": language,
        "text_px": text_px,
        "parts_scale": 1,
        "motion": "full",
        "sound": False,
        "scene": "3d",
        "hide": "all_but_present",
        "hide_by": ["button", "gesture"],
        "no_reasons_on": "",
        "notice_at_22": False,
        "pupil_colours": {},
        "button_places": {},
        "look": "bench",
    }


def _parse_cases():
    raw = os.environ.get("TWO_RELEASES_CASES", "").strip()
    if not raw or raw.lower() == "all":
        return list(DEFAULT_CASES)
    return [c.strip() for c in raw.split(",") if c.strip()]


class TwoReleases(unittest.TestCase):
    def test_two_releases(self):
        cases = _parse_cases()
        shown = []
        not_shown = []
        all_red = []

        def emit(entry):
            entry.setdefault("exit", 0)
            entry.setdefault("code", None)
            entry.setdefault("detail", "")
            entry.setdefault("seconds", 0.0)
            entry.setdefault("red", [])
            print(json.dumps(entry, ensure_ascii=False), flush=True)
            for r in entry["red"]:
                all_red.append({"step": entry["step"], **r})
            return entry

        pack = json.loads(RELEASES_PACK.read_text(encoding="utf-8"))
        old_dir = tempfile.mkdtemp(prefix="old-tree-")
        h = None
        try:
            sh("tar", "-xf", OLD_TREE, "-C", old_dir)
            h = Host.new(real_rehearsal=True, source=old_dir)
            host_cfg = h.json("/etc/gang-a/host.json", {}) or {}
            login = next(iter(host_cfg.get("logins") or {"teacher@tailnet.invalid": "t-1"}))
            origin = f"https://{host_cfg.get('address', 'gang-a.tailnet.invalid')}:{host_cfg.get('port', 8444)}"
            sock_path = h.p(PAGE_SOCKET)
            old_repo_commit = h.commit

            def remove_fault_files():
                for rel in (HELD_PATH, SLOW_PRINT_PATH, SLOW_READ_PATH):
                    pathlib.Path(h.p(rel)).unlink(missing_ok=True)

            def recover_to(target_commit, label):
                remove_fault_files()
                _, cur_commit = _active_release_commit(h)
                if cur_commit == target_commit and not _closed_files(h) and all(_unit_active(h, u) == "active" for u in UNITS):
                    ready_now, _ = _wait_store_state(sock_path, login, "here", timeout=15.0)
                    if ready_now:
                        return True
                _ensure_fresh_backup(h)
                if target_commit == new_repo_commit:
                    step = _run_step(h, f"recover ({label} -> NEW)", "update", new_repo_commit, "--readable-by", h.p(PROOF_PATH))
                else:
                    step = _run_step(h, f"recover ({label} -> OLD)", "undo", "--to", old_release_name)
                _, cur_commit = _active_release_commit(h)
                ok = step["exit"] == 0 and cur_commit == target_commit and not _closed_files(h) and all(_unit_active(h, u) == "active" for u in UNITS)
                if not ok:
                    step["red"].append({"name": "recover_failed", "value": {"target": target_commit[:12], "active": cur_commit}, "limit": target_commit[:12]})
                emit(step)
                return ok

            # ---- Start: OLD installed by OLD's installer ------------------------------------------------------------------
            s_rel = emit(_run_step(h, "OLD install --to release", *RELEASE))
            old_release_name, _ = _active_release_commit(h)
            if s_rel["exit"] != 0:
                self.fail("OLD install --to release failed")

            lists_dir, notes_dir = _write_lists(h)
            emit({"step": "lists written", "exit": 0, "code": None, "detail": lists_dir, "seconds": 0.0, "red": []})
            emit(_freeze_lists(h, lists_dir, notes_dir))

            emit(_open_gate(h, field="rehearsal", commit=old_repo_commit))

            s_db = emit(_run_step(h, "OLD install --to database", *DATABASE))
            if s_db["exit"] != 0:
                self.fail("OLD install --to database failed")
            s_b = emit(_run_step(h, "OLD install --word B", "install", "--word", WORDS["B"]))
            if s_b["exit"] != 0:
                self.fail("OLD install --word B failed")
            s_on = emit(_run_step(h, "OLD on --word C", "on", "--word", WORDS["C"]))
            if s_on["exit"] != 0:
                self.fail("OLD on --word C failed")

            ready, store_state = _wait_store_state(sock_path, login, "here", timeout=30.0)
            student = _pupil_key(h, "vega-star")
            old_rev, _ = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{TODAY}")
            p_t0 = time.monotonic()
            p_st, p_ans, _ = _press_record(sock_path, login, origin, student, TODAY, old_rev, OLD_PRESSED_MEMO, OLD_PRESSED_TAP)
            p_red = []
            if not ready or store_state != "here":
                p_red.append({"name": "old_store_not_here", "value": store_state, "limit": "here"})
            if p_st != 200 or p_ans.get("is") not in ("kept", "already_kept"):
                p_red.append({"name": "old_press_failed", "value": {"status": p_st, "is": p_ans.get("is"), "code": p_ans.get("code")}, "limit": "kept"})
            emit({
                "step": "press on OLD",
                "exit": 0 if not p_red else 1,
                "code": None if not p_red else str(p_ans.get("code") or "press_failed"),
                "detail": f"tap={OLD_PRESSED_TAP} status={p_st} is={p_ans.get('is')}",
                "seconds": round(time.monotonic() - p_t0, 3),
                "red": p_red,
                "student": student,
                "day": TODAY,
                "memo": OLD_PRESSED_MEMO,
            })

            # ---- Put NEW into /repo, open its rehearsal gate, proof, update ------------------------------------------------
            new_repo_commit = h.replace_repository(REPO, message="new")
            h.sign_binaries()
            # Ensure /repo/modules/gang-a/node_modules matches NEW for house-fake-ops.ts.
            h.tool("bun", "install", "--frozen-lockfile", "--ignore-scripts", "--cwd", h.p("/repo/modules/gang-a"))
            _, bak_err = _ensure_fresh_backup(h, max_age_s=BACKUP_MAX_AGE_S)
            if bak_err:
                emit({"step": "backup before initial update", "exit": 1, "code": bak_err, "detail": "", "seconds": 0.0, "red": [{"name": "backup_failed", "value": bak_err, "limit": None}]})
            emit(_open_gate(h, field="rehearsals", commit=new_repo_commit))
            h.write(PROOF_PATH, {"commit": new_repo_commit, "readable_by": [old_repo_commit]}, 0o600)

            s_upd = emit(_run_step(h, "update (OLD -> NEW)", "update", new_repo_commit, "--readable-by", h.p(PROOF_PATH)))
            new_release_name, cur_after_upd = _active_release_commit(h)
            if s_upd["exit"] != 0 or cur_after_upd != new_repo_commit:
                s_upd["red"].append({"name": "initial_update_failed", "value": cur_after_upd, "limit": new_repo_commit})
                all_red.append({"step": "update (OLD -> NEW)", "name": "initial_update_failed", "value": cur_after_upd, "limit": new_repo_commit})
                self.fail("initial update to NEW failed")

            emit(_compare_release_files(h, "files of OLD", old_release_name, pack, OLD_COMMIT))
            emit(_compare_release_files(h, "files of NEW", new_release_name, pack, NEW_COMMIT))

            # ---- Case runners ----------------------------------------------------------------------------------------------
            def run_held():
                recover_to(new_repo_commit, "held start")
                before = _snapshot_objects(h)
                ops_base = len(_edu_ops_calls(h))
                h.write(HELD_PATH, "held\n", 0o600)

                s1 = _run_step(h, "held: undo #1 (held)", "undo")
                rel1, com1 = _active_release_commit(h)
                probe1 = _probe_page(sock_path, login)
                s1.update({
                    "active_release": rel1,
                    "active_commit": com1,
                    "units": {u: _unit_active(h, u) for u in UNITS},
                    "closed_files": _closed_files(h),
                    "probe": probe1,
                    "expected_by_reading": "runner_unhealthy, page up under OLD, runner shut",
                })
                emit(s1)

                s2 = _run_step(h, "held: undo #2 (still held)", "undo")
                rel2, com2 = _active_release_commit(h)
                probe2 = _probe_page(sock_path, login)
                s2.update({
                    "active_release": rel2,
                    "active_commit": com2,
                    "units": {u: _unit_active(h, u) for u in UNITS},
                    "closed_files": _closed_files(h),
                    "probe": probe2,
                })
                emit(s2)

                pathlib.Path(h.p(HELD_PATH)).unlink(missing_ok=True)
                s3 = _run_step(h, "held: undo #3 (released)", "undo")
                ok, wfacts, wred = _check_whole(h, expected_commit=old_repo_commit, login=login, before_snap=before, ops_baseline=ops_base, allowed_effects=0)
                s3.update({"whole": ok, **wfacts})
                if s3["exit"] != 0:
                    s3["red"].append({"name": "held_undo3_exit", "value": s3["exit"], "limit": 0})
                s3["red"].extend(wred)
                emit(s3)
                shown.append("held")

            def run_print():
                recover_to(new_repo_commit, "print start")
                _ensure_fresh_backup(h)
                pathlib.Path(h.p(SLOW_PRINT_LOG)).unlink(missing_ok=True)
                h.write(SLOW_PRINT_PATH, "90\n", 0o600)
                before = _snapshot_objects(h)
                ops_base = len(_edu_ops_calls(h))

                used_fallback = False
                eff_key, req_info = _request_honest_print(h, sock_path, login, origin, student, "tr-print")
                if not eff_key:
                    used_fallback = True
                    not_shown.append("print")
                    emit({
                        "step": "print: honest print unavailable, trying fallback",
                        "exit": 0,
                        "code": "print_unavailable",
                        "detail": json.dumps(req_info, ensure_ascii=False)[:400],
                        "seconds": 0.0,
                        "red": [],
                    })
                    eff_key, req_info = _request_fallback_daily_record(h, sock_path, login, origin, student, "tr-print-fb")
                    if not eff_key:
                        emit({
                            "step": "print: request failed",
                            "exit": 1,
                            "code": "request_failed",
                            "detail": json.dumps(req_info, ensure_ascii=False)[:400],
                            "seconds": 0.0,
                            "red": [{"name": "print_and_fallback_failed", "value": req_info, "limit": "effect_queued"}],
                        })
                        return

                # Wait until slow-print begin line stands (up to 90 s).
                wait_t0 = time.monotonic()
                begin_line = None
                wait_timed_out = False
                while time.monotonic() - wait_t0 < 90.0:
                    lines = _read_jsonl(h.p(SLOW_PRINT_LOG))
                    begin_line = next((x for x in lines if x.get("event") == "begin"), None)
                    if begin_line:
                        break
                    time.sleep(0.25)
                if not begin_line:
                    wait_timed_out = True

                plan_sha = begin_line.get("plan_sha", "") if begin_line else ""
                emit({
                    "step": "print: request and wait for begin",
                    "exit": 0 if begin_line else 1,
                    "code": None if begin_line else "slow_print_begin_timeout",
                    "detail": f"effect={eff_key} plan_sha={plan_sha[:12]} fallback={used_fallback}",
                    "seconds": round(time.monotonic() - wait_t0, 3),
                    "red": [] if begin_line else [{"name": "slow_print_begin_timeout", "value": wait_timed_out, "limit": False}],
                    "request": req_info,
                    "begin_line": begin_line,
                    "fallback": used_fallback,
                })
                if not begin_line:
                    return

                # Undo immediately while print apply is in flight.
                undo_start_utc = dt.datetime.now(dt.timezone.utc)
                s_undo = _run_step(h, "print: undo during slow print", "undo")
                undo_end_utc = dt.datetime.now(dt.timezone.utc)

                log_lines = _read_jsonl(h.p(SLOW_PRINT_LOG))
                begins = [x for x in log_lines if x.get("event") == "begin" and x.get("command") == "print apply"]
                ends = [x for x in log_lines if x.get("event") == "end" and x.get("command") == "print apply"]
                matching_begins = [x for x in begins if not plan_sha or x.get("plan_sha") == plan_sha]
                end_line = next((x for x in ends if not plan_sha or x.get("plan_sha") == plan_sha), None)
                end_ts = _parse_utc(end_line.get("at")) if end_line else None
                ended_after_end = bool(end_ts is not None and undo_end_utc >= end_ts)

                # Wait briefly for the runner to write the final effect state after slow-print end (up to 30 s).
                eff_wait_deadline = time.monotonic() + 30.0
                eff_head, eff_fields, eff_hist = "", {}, []
                while time.monotonic() < eff_wait_deadline:
                    eff_head, eff_fields, eff_hist = _ont_get_history(h, h.p(STORE), "effect", eff_key)
                    if eff_fields.get("state") not in (None, "sending"):
                        break
                    time.sleep(0.5)

                world = h.json(FAKE_WORLD_PATH, {}) or {}
                world_attempts = [a for a in world.get("attempts") or [] if isinstance(a, dict) and a.get("command") == "print apply" and (not plan_sha or a.get("plan") == plan_sha)]
                world_done = [d for d in world.get("done") or [] if isinstance(d, dict) and d.get("command") == "print apply" and (not plan_sha or d.get("plan") == plan_sha)]

                after_snap = _snapshot_objects(h)
                _, added = _diff_objects(before, after_snap)
                allow_changed = [(x["type"], x["key"]) for x in added]
                # Pre-existing objects changed by choosing/printing (e.g. effect_gate or paper) are listed in object_diff.
                changed_all, _ = _diff_objects(before, after_snap)
                for c in changed_all:
                    if c["type"] in ("effect", "effect_gate", "paper", "lesson_decision"):
                        allow_changed.append((c["type"], c["key"]))

                ok, wfacts, wred = _check_whole(
                    h,
                    expected_commit=old_repo_commit,
                    login=login,
                    before_snap=before,
                    allow_changed=allow_changed,
                    ops_baseline=ops_base,
                    allowed_effects=1,
                )
                s_undo.update({
                    "undo_started_at": undo_start_utc.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
                    "undo_ended_at": undo_end_utc.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
                    "end_line": end_line,
                    "undo_ended_after_end": ended_after_end,
                    "effect_key": eff_key,
                    "effect_revision": eff_head,
                    "effect_state": eff_fields.get("state"),
                    "effect_reason": eff_fields.get("reason"),
                    "effect_history": eff_hist,
                    "begin_lines_count": len(matching_begins),
                    "world_attempts_count": len(world_attempts),
                    "world_done_count": len(world_done),
                    "whole": ok,
                    **wfacts,
                })
                if s_undo["exit"] != 0:
                    s_undo["red"].append({"name": "print_undo_exit", "value": s_undo["exit"], "limit": 0})
                if len(matching_begins) != 1:
                    s_undo["red"].append({"name": "print_begin_lines_count", "value": len(matching_begins), "limit": 1})
                if len(world_attempts) != 1:
                    s_undo["red"].append({"name": "print_world_attempts_count", "value": len(world_attempts), "limit": 1})
                s_undo["red"].extend(wred)
                emit(s_undo)
                if not used_fallback:
                    shown.append("print")

            def run_settings11():
                recover_to(new_repo_commit, "settings11 start")
                before = _snapshot_objects(h)
                ops_base = len(_edu_ops_calls(h))
                headers = {"tailscale-user-login": login, "origin": origin, "content-type": "application/json"}

                t0 = time.monotonic()
                put11_st, put11_json, put11_raw = _unix_http(sock_path, "PUT", "/api/settings", headers, body=json.dumps(_settings_payload("ko", 11)).encode("utf-8"))
                put11_red = [] if (put11_st == 200 and isinstance(put11_json, dict) and put11_json.get("text_px") == 11) else [{"name": "put_settings_11_failed", "value": {"status": put11_st, "body": put11_json or put11_raw[:200]}, "limit": 200}]
                emit({
                    "step": "settings11: PUT text_px=11 on NEW",
                    "exit": 0 if not put11_red else 1,
                    "code": None if not put11_red else "put_settings_failed",
                    "detail": f"status={put11_st}",
                    "seconds": round(time.monotonic() - t0, 3),
                    "red": put11_red,
                    "body": put11_json if isinstance(put11_json, dict) else put11_raw[:300],
                })

                s_undo = _run_step(h, "settings11: undo to OLD", "undo")
                ok, wfacts, wred = _check_whole(h, expected_commit=old_repo_commit, login=login, before_snap=before, ops_baseline=ops_base, allowed_effects=0)
                s_undo.update({"whole": ok, **wfacts})
                s_undo["red"].extend(wred)
                emit(s_undo)

                t1 = time.monotonic()
                g1_st, g1_json, g1_raw = _unix_http(sock_path, "GET", "/api/settings", {"tailscale-user-login": login})
                root_st, _, _ = _unix_http(sock_path, "GET", "/", {"tailscale-user-login": login})
                # A refusal of the first GET on OLD is a fact, not red.
                emit({
                    "step": "settings11: GET /api/settings and / on OLD",
                    "exit": 0,
                    "code": None,
                    "detail": f"settings_status={g1_st} root_status={root_st}",
                    "seconds": round(time.monotonic() - t1, 3),
                    "red": [],
                    "settings_status": g1_st,
                    "settings_body": g1_json if isinstance(g1_json, dict) else g1_raw[:400],
                    "root_status": root_st,
                })

                t2 = time.monotonic()
                put12_st, put12_json, put12_raw = _unix_http(sock_path, "PUT", "/api/settings", headers, body=json.dumps(_settings_payload("ko", 12)).encode("utf-8"))
                g2_st, g2_json, g2_raw = _unix_http(sock_path, "GET", "/api/settings", {"tailscale-user-login": login})
                red_final = []
                if g2_st != 200 or not isinstance(g2_json, dict) or g2_json.get("language") != "ko" or g2_json.get("text_px") != 12:
                    red_final.append({"name": "settings11_last_get_failed", "value": {"status": g2_st, "body": g2_json if isinstance(g2_json, dict) else g2_raw[:200]}, "limit": {"status": 200, "language": "ko", "text_px": 12}})
                emit({
                    "step": "settings11: PUT text_px=12 and GET on OLD",
                    "exit": 0 if not red_final else 1,
                    "code": None if not red_final else "settings_get_failed",
                    "detail": f"put_status={put12_st} get_status={g2_st}",
                    "seconds": round(time.monotonic() - t2, 3),
                    "red": red_final,
                    "put_status": put12_st,
                    "put_body": put12_json if isinstance(put12_json, dict) else put12_raw[:300],
                    "get_status": g2_st,
                    "get_body": g2_json if isinstance(g2_json, dict) else g2_raw[:300],
                })
                shown.append("settings11")

            def run_second_undo():
                recover_to(old_repo_commit, "second_undo start")
                state_before = _file_bytes(h.p(f"{KEEP}/state.json"))
                link_before = os.readlink(h.p("/opt/gang-a/current")) if os.path.islink(h.p("/opt/gang-a/current")) else None
                units_before = _unit_states(h)
                closed_before = _closed_bytes(h)

                s = _run_step(h, "second_undo: undo under OLD", "undo")
                state_after = _file_bytes(h.p(f"{KEEP}/state.json"))
                link_after = os.readlink(h.p("/opt/gang-a/current")) if os.path.islink(h.p("/opt/gang-a/current")) else None
                units_after = _unit_states(h)
                closed_after = _closed_bytes(h)

                same_state = state_before == state_after
                same_link = link_before == link_after
                same_units = units_before == units_after
                same_closed = closed_before == closed_after
                if s["exit"] == 0:
                    s["red"].append({"name": "second_undo_exit_zero", "value": s["exit"], "limit": "!=0"})
                if s["code"] != "not_readable":
                    s["red"].append({"name": "second_undo_code", "value": s["code"], "limit": "not_readable"})
                if not same_state:
                    s["red"].append({"name": "state_json_changed", "value": False, "limit": True})
                if not same_link:
                    s["red"].append({"name": "current_link_changed", "value": link_after, "limit": link_before})
                if not same_units:
                    s["red"].append({"name": "unit_states_changed", "value": units_after, "limit": units_before})
                if not same_closed:
                    s["red"].append({"name": "closed_files_changed", "value": False, "limit": True})
                s.update({
                    "state_unchanged": same_state,
                    "link_unchanged": same_link,
                    "units_unchanged": same_units,
                    "closed_unchanged": same_closed,
                })
                emit(s)
                shown.append("second_undo")

            def run_forward():
                recover_to(old_repo_commit, "forward start")
                _ensure_fresh_backup(h)
                before = _snapshot_objects(h)
                ops_base = len(_edu_ops_calls(h))
                releases_before = sorted(os.listdir(h.p(OPT_RELEASES))) if os.path.isdir(h.p(OPT_RELEASES)) else []
                state_releases_before = list((h.json(f"{KEEP}/state.json", {}) or {}).get("releases") or [])

                s = _run_step(h, "forward: update to NEW", "update", new_repo_commit, "--readable-by", h.p(PROOF_PATH))
                releases_after = sorted(os.listdir(h.p(OPT_RELEASES))) if os.path.isdir(h.p(OPT_RELEASES)) else []
                state_releases_after = list((h.json(f"{KEEP}/state.json", {}) or {}).get("releases") or [])
                active_rel, _ = _active_release_commit(h)
                reused_kept = active_rel in releases_before

                ok, wfacts, wred = _check_whole(h, expected_commit=new_repo_commit, login=login, before_snap=before, ops_baseline=ops_base, allowed_effects=0)
                _, old_rec = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{TODAY}")
                old_memo_there = old_rec.get("lesson_memo") == OLD_PRESSED_MEMO
                if not old_memo_there:
                    s["red"].append({"name": "old_memo_missing_after_forward", "value": old_rec.get("lesson_memo"), "limit": OLD_PRESSED_MEMO})
                s["red"].extend(wred)
                s.update({
                    "whole": ok,
                    "releases_before": releases_before,
                    "releases_after": releases_after,
                    "state_releases_before": state_releases_before,
                    "state_releases_after": state_releases_after,
                    "reused_kept_release": reused_kept,
                    "old_memo_present": old_memo_there,
                    **wfacts,
                })
                emit(s)
                shown.append("forward")

            def run_plain():
                recover_to(new_repo_commit, "plain start")
                _ensure_fresh_backup(h)
                before = _snapshot_objects(h)
                ops_base = len(_edu_ops_calls(h))

                # Press a record and a homework under NEW.
                rev_n, _ = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{PLAIN_DAY_NEW}")
                r_st, r_ans, _ = _press_record(sock_path, login, origin, student, PLAIN_DAY_NEW, rev_n, PLAIN_MEMO_NEW, "tr-plain-rec-new")
                hw_press = {
                    "tap": "tr-plain-hw-new",
                    "at": _utc_now(),
                    "device": "pc",
                    "saw": {},
                    "do": "set_homework",
                    "student": student,
                    "given_on": PLAIN_DAY_NEW,
                    "due_on": "2027-01-20",
                    "text": PLAIN_HW_NEW,
                    "units": [],
                    "free_days": 2,
                    "decided": _decided("until 2027-01-20"),
                }
                hw_st, hw_ans, _ = _send_press(sock_path, login, origin, hw_press)
                hw_revs = hw_ans.get("revisions") if isinstance(hw_ans.get("revisions"), dict) else {}
                hw_key = next((k[len("homework:"):] for k in hw_revs if k.startswith("homework:")), "")
                p_red = []
                if r_st != 200 or r_ans.get("is") not in ("kept", "already_kept"):
                    p_red.append({"name": "plain_new_record_failed", "value": {"status": r_st, "ans": r_ans}, "limit": "kept"})
                if hw_st != 200 or hw_ans.get("is") not in ("kept", "already_kept") or not hw_key:
                    p_red.append({"name": "plain_new_hw_failed", "value": {"status": hw_st, "ans": hw_ans}, "limit": "kept"})
                emit({
                    "step": "plain: press record and homework under NEW",
                    "exit": 0 if not p_red else 1,
                    "code": None if not p_red else "press_failed",
                    "detail": f"rec_day={PLAIN_DAY_NEW} hw_key={hw_key}",
                    "seconds": 0.0,
                    "red": p_red,
                })

                # Undo to OLD; verify whole (allowing the record/hw/decision we just added under NEW).
                after_new_press = _snapshot_objects(h)
                changed_n, added_n = _diff_objects(before, after_new_press)
                allow_n = [(x["type"], x["key"]) for x in changed_n + added_n]
                s_undo = _run_step(h, "plain: undo to OLD", "undo")
                ok_old, wfacts_old, wred_old = _check_whole(h, expected_commit=old_repo_commit, login=login, before_snap=before, allow_changed=allow_n, ops_baseline=ops_base, allowed_effects=0)
                s_undo.update({"whole": ok_old, **wfacts_old})
                s_undo["red"].extend(wred_old)
                emit(s_undo)

                # Read both rows through OLD's own service AND through ont.
                t_read = time.monotonic()
                _, ont_rec = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{PLAIN_DAY_NEW}")
                _, ont_hw = _ont_get(h, h.p(STORE), "homework", hw_key) if hw_key else ("", {})
                ont_memo = ont_rec.get("lesson_memo")
                ont_hw_text = ont_hw.get("text")

                b_st, b_json, _ = _unix_http(sock_path, "GET", f"/api/board?day={PLAIN_DAY_NEW}&part=1", {"tailscale-user-login": login})
                rows = (b_json.get("rows") or []) if b_st == 200 and isinstance(b_json, dict) else []
                hw_row = next((r for r in rows if r.get("part") == "homework" and r.get("key") == hw_key), None)
                rec_row = next((r for r in rows if r.get("part") == "record" and r.get("key") == f"{student}|{PLAIN_DAY_NEW}"), None)
                service_hw_text = hw_row.get("label") if isinstance(hw_row, dict) else None

                # The board's record row carries metadata only; the page reads lesson_memo through /api/job/daily_record.
                dr_st, dr_view = _poll_job(sock_path, login, origin, "daily_record", {"student": student, "lms": VEGA, "day": PLAIN_DAY_NEW, "first_day": False}, {}, timeout=30.0)
                dr_code = dr_view.get("code") if isinstance(dr_view, dict) else None
                dr_content = dr_view.get("content") if isinstance(dr_view, dict) else {}
                service_memo_text = dr_content.get("lessonMemo") if isinstance(dr_content, dict) else None

                read_red = []
                if ont_memo != PLAIN_MEMO_NEW:
                    read_red.append({"name": "plain_ont_memo_mismatch", "value": ont_memo, "limit": PLAIN_MEMO_NEW})
                if ont_hw_text != PLAIN_HW_NEW:
                    read_red.append({"name": "plain_ont_hw_mismatch", "value": ont_hw_text, "limit": PLAIN_HW_NEW})
                if service_hw_text != ont_hw_text:
                    read_red.append({"name": "plain_service_hw_differs", "value": service_hw_text, "limit": ont_hw_text})
                if rec_row is None:
                    read_red.append({"name": "plain_service_record_row_missing", "value": None, "limit": f"{student}|{PLAIN_DAY_NEW}"})
                # Every release shows a line of the record with a dash before it (contract/rules/record.ts, dashed).
                if service_memo_text != f"- {ont_memo}":
                    read_red.append({"name": "plain_service_memo_differs", "value": service_memo_text, "limit": f"- {ont_memo}"})
                emit({
                    "step": "plain: read through OLD service and ont",
                    "exit": 0 if not read_red else 1,
                    "code": None if not read_red else "read_mismatch",
                    "detail": f"board_status={b_st} dr_status={dr_st} dr_code={dr_code}",
                    "seconds": round(time.monotonic() - t_read, 3),
                    "red": read_red,
                    "ont_memo": ont_memo,
                    "service_memo": service_memo_text,
                    "dr_code": dr_code,
                    "ont_hw_text": ont_hw_text,
                    "service_hw_text": service_hw_text,
                    "record_row_present": rec_row is not None,
                })

                # Press a new record under OLD.
                rev_o, _ = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{PLAIN_DAY_OLD}")
                o_st, o_ans, _ = _press_record(sock_path, login, origin, student, PLAIN_DAY_OLD, rev_o, PLAIN_MEMO_OLD, "tr-plain-rec-old")
                o_red = [] if (o_st == 200 and o_ans.get("is") in ("kept", "already_kept")) else [{"name": "plain_old_record_failed", "value": {"status": o_st, "ans": o_ans}, "limit": "kept"}]
                emit({
                    "step": "plain: press record under OLD",
                    "exit": 0 if not o_red else 1,
                    "code": None if not o_red else "press_failed",
                    "detail": f"rec_day={PLAIN_DAY_OLD} status={o_st} is={o_ans.get('is')}",
                    "seconds": 0.0,
                    "red": o_red,
                })

                # Update back to NEW; check whole and all three rows present.
                _ensure_fresh_backup(h)
                after_old_press = _snapshot_objects(h)
                changed_o, added_o = _diff_objects(before, after_old_press)
                allow_all = [(x["type"], x["key"]) for x in changed_o + added_o]
                s_upd2 = _run_step(h, "plain: update back to NEW", "update", new_repo_commit, "--readable-by", h.p(PROOF_PATH))
                ok_new, wfacts_new, wred_new = _check_whole(h, expected_commit=new_repo_commit, login=login, before_snap=before, allow_changed=allow_all, ops_baseline=ops_base, allowed_effects=0)
                _, r1 = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{PLAIN_DAY_NEW}")
                _, hw1 = _ont_get(h, h.p(STORE), "homework", hw_key) if hw_key else ("", {})
                _, r2 = _ont_get(h, h.p(STORE), "lesson_record", f"{student}|{PLAIN_DAY_OLD}")
                three = {
                    "new_record": r1.get("lesson_memo") == PLAIN_MEMO_NEW,
                    "new_hw": hw1.get("text") == PLAIN_HW_NEW,
                    "old_record": r2.get("lesson_memo") == PLAIN_MEMO_OLD,
                }
                if not all(three.values()):
                    s_upd2["red"].append({"name": "plain_three_rows_missing", "value": three, "limit": {"new_record": True, "new_hw": True, "old_record": True}})
                s_upd2.update({"whole": ok_new, "three_present": three, **wfacts_new})
                s_upd2["red"].extend(wred_new)
                emit(s_upd2)
                shown.append("plain")

            def run_read_today():
                """R94: "read today" pressed while the reading that opening started still runs; then the way back with rows that wait, and forward."""
                who = {"tailscale-user-login": login}
                asks = {**who, "origin": origin, "content-type": "application/json"}
                waits = lambda r: any(k in r for k in ("asked", "begun", "again"))

                def board(part=1):
                    st, b, _ = _unix_http(sock_path, "GET", f"/api/board?day={TODAY}&part={part}", who, timeout=30.0)
                    return st, {r["student"]: r for r in (b or {}).get("results") or []} if isinstance(b, dict) else {}

                def read(body):
                    t = time.monotonic()
                    st, b, _ = _unix_http(sock_path, "POST", "/api/read", asks, body=json.dumps(body).encode("utf-8"), timeout=30.0)
                    return st, {r["student"]: r for r in (b or {}).get("results") or []} if isinstance(b, dict) else {}, round(time.monotonic() - t, 3)

                def until(good, timeout):
                    end, rows, st = time.monotonic() + timeout, {}, 0
                    while time.monotonic() < end:
                        st, rows = board()
                        if st == 200 and good(rows):
                            return True, rows
                        time.sleep(0.3)
                    return False, rows

                def nothing_read_yet():
                    for u in reversed(UNITS):
                        h.tool("systemctl", "stop", u)
                    pathlib.Path(h.p(RESULTS_PATH)).unlink(missing_ok=True)
                    for u in UNITS:
                        h.tool("systemctl", "start", u)
                    return _wait_store_state(sock_path, login, "here", timeout=60.0)[0]

                recover_to(new_repo_commit, "read_today start")
                before, ops_base = _snapshot_objects(h), len(_edu_ops_calls(h))
                t0 = time.monotonic()
                h.write(SLOW_READ_PATH, "8\n", 0o600)
                here = nothing_read_yet()
                st1, opened = board(1)
                board(2)
                got, opened = until(lambda rows: any("begun" in r for r in rows.values()), 10.0)
                by_board = got
                if not got:
                    read({"student": student})
                    got, opened = until(lambda rows: any("begun" in r for r in rows.values()), 10.0)
                red = []
                if not here or not got:
                    red.append({"name": "read_today_no_opening_reading", "value": opened, "limit": "begun"})
                st, pressed, took = read({})
                signs = {s: sorted(k for k in ("asked", "begun", "again") if k in r) for s, r in pressed.items()}
                if st != 200 or not pressed or any(not v for v in signs.values()):
                    red.append({"name": "read_today_press_without_sign", "value": {"status": st, "signs": signs}, "limit": "asked, begun or again on every pupil"})
                if not any("again" in r for r in pressed.values()):
                    red.append({"name": "read_today_no_again_for_the_one_being_read", "value": signs, "limit": "again"})
                emit({"step": "read_today: press while the opening reads", "exit": 0 if not red else 1, "detail": f"status={st} press_s={took} opened_by_board={by_board}", "seconds": round(time.monotonic() - t0, 3), "red": red, "signs": signs})

                t0 = time.monotonic()
                done, rows = until(lambda rows: rows and not any(waits(r) for r in rows.values()), 240.0)
                red = [] if done else [{"name": "read_today_never_ends", "value": rows, "limit": "no row waits"}]
                for s in pressed:
                    r = rows.get(s, {})
                    if "ended" not in r or not r.get("at") or "code" in r or r.get("copy") or not (isinstance(r.get("fresh_results"), int) or r.get("part") is True):
                        red.append({"name": "read_today_no_outcome", "value": r, "limit": "at, ended, fresh_results or part; no code, no copy"})
                effects = _effect_calls_since(h, ops_base)
                if effects:
                    red.append({"name": "read_today_effect_calls", "value": len(effects), "limit": 0})
                emit({"step": "read_today: every pupil has an outcome", "exit": 0 if not red else 1, "seconds": round(time.monotonic() - t0, 3), "red": red, "rows": list(rows.values())})

                # The way back while pupils wait who were never read.
                _ensure_fresh_backup(h)
                nothing_read_yet()
                board(1), board(2)
                st, pressed, took = read({})
                snap = _snapshot_objects(h)
                changed, added = _diff_objects(before, snap)
                allow = [(x["type"], x["key"]) for x in changed + added]
                s_undo = _run_step(h, "read_today: undo to OLD while pupils wait", "undo")
                kept = json.loads(pathlib.Path(h.p(RESULTS_PATH)).read_text(encoding="utf-8"))
                codes = [r.get("code") for r in kept]
                ok, facts, red = _check_whole(h, expected_commit=old_repo_commit, login=login, before_snap=before, allow_changed=allow, ops_baseline=ops_base, allowed_effects=0)
                s_undo.update({"whole": ok, "pressed": len(pressed), "file_codes": codes, "file_keys": sorted({k for r in kept for k in r}), **facts})
                s_undo["red"].extend(red)
                emit(s_undo)

                t0 = time.monotonic()
                pathlib.Path(h.p(SLOW_READ_PATH)).unlink(missing_ok=True)
                b1, _ = board(1)
                b2, _ = board(2)
                good = lambda rows: rows and all(s in rows and rows[s].get("at") and "code" not in rows[s] for s in pressed)
                done, rows = until(good, 90.0)
                by_opening = done
                if not done:
                    for s in pressed:
                        read({"student": s})
                    done, rows = until(good, 90.0)
                red = [] if done and b1 == 200 and b2 == 200 else [{"name": "read_today_old_does_not_read_them", "value": {"boards": [b1, b2], "rows": list(rows.values())}, "limit": "each pupil read"}]
                emit({"step": "read_today: OLD reads the pupils who waited", "exit": 0 if not red else 1, "detail": f"by_opening_the_board={by_opening}", "seconds": round(time.monotonic() - t0, 3), "red": red, "rows": list(rows.values())})

                _ensure_fresh_backup(h)
                snap = _snapshot_objects(h)
                changed, added = _diff_objects(before, snap)
                allow = [(x["type"], x["key"]) for x in changed + added]
                s_upd = _run_step(h, "read_today: update back to NEW", "update", new_repo_commit, "--readable-by", h.p(PROOF_PATH))
                ok, facts, red = _check_whole(h, expected_commit=new_repo_commit, login=login, before_snap=before, allow_changed=allow, ops_baseline=ops_base, allowed_effects=0)
                board(1), board(2)
                st, pressed, took = read({})
                done, rows = until(lambda rows: rows and all("ended" in rows.get(s, {}) and not waits(rows[s]) for s in pressed), 120.0)
                if st != 200 or not pressed or not done:
                    red.append({"name": "read_today_after_forward", "value": {"status": st, "rows": list(rows.values())}, "limit": "ended"})
                s_upd.update({"whole": ok, "rows": list(rows.values()), **facts})
                s_upd["red"].extend(red)
                emit(s_upd)
                shown.append("read_today")

            dispatch = {
                "read_today": run_read_today,
                "held": run_held,
                "print": run_print,
                "settings11": run_settings11,
                "second_undo": run_second_undo,
                "forward": run_forward,
                "plain": run_plain,
            }
            for case_name in cases:
                fn = dispatch.get(case_name)
                if fn is None:
                    emit({"step": case_name, "exit": 1, "code": "unknown_case", "detail": case_name, "seconds": 0.0, "red": [{"name": "unknown_case", "value": case_name, "limit": sorted(dispatch)}]})
                    continue
                try:
                    fn()
                except Exception as exc:
                    emit({
                        "step": case_name,
                        "exit": 1,
                        "code": "exception",
                        "exception": f"{type(exc).__name__}: {exc}",
                        "detail": f"{type(exc).__name__}: {exc}",
                        "seconds": 0.0,
                        "red": [{"name": "exception", "value": f"{type(exc).__name__}: {exc}", "limit": None}],
                    })
                    try:
                        recover_to(new_repo_commit, f"after exception in {case_name}")
                    except Exception as rec_exc:
                        emit({
                            "step": f"recover after {case_name}",
                            "exit": 1,
                            "code": "recover_exception",
                            "exception": f"{type(rec_exc).__name__}: {rec_exc}",
                            "detail": f"{type(rec_exc).__name__}: {rec_exc}",
                            "seconds": 0.0,
                            "red": [{"name": "recover_exception", "value": f"{type(rec_exc).__name__}: {rec_exc}", "limit": None}],
                        })
        finally:
            if h is not None:
                h.gone()
            shutil.rmtree(old_dir, ignore_errors=True)

        print(json.dumps({"step": "summary", "shown": shown, "red": all_red, "not_shown": not_shown}, ensure_ascii=False), flush=True)  # not by emit: it would append all_red to itself without end
        if all_red:
            self.fail(f"red lines: {len(all_red)}")


if __name__ == "__main__":
    unittest.main()
