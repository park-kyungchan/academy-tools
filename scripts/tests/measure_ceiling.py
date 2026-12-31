"""Cgroup v2 CPU-ceiling, CPU-affinity, and `ont get` scale helpers for W12 (`measure_gang_a_presses.py --ceiling`).

Stdlib only. Never simulates throttling with `sleep` or `nice`; enforces real cgroup v2 `cpu.max`
with 100 ms periods (or exits 75 via `CeilingUnavailable` when the host provides no usable cgroup v2
CPU controller).

Run doctests without touching cgroups or running any evening:

    python3 -m doctest scripts/tests/measure_ceiling.py
"""
from __future__ import annotations

import json
import os
import pathlib
import shlex
import shutil
import signal
import statistics
import subprocess
import tempfile
import time

PERIOD_USEC = 100_000
DEFAULT_REFERENCE_MS = 67.0
BENCH_CALLS = 30
HOST_RUNNER_PCT = 40.0
HOST_PG_PCT = 100.0
SERVICE_LEVELS = (60, 100, 150)
CEILING_ORDER = (60, 100, 150, 150, 100, 60)
EXIT_NO_CEILING = 75
MIN_QUOTA_USEC = 1000
CGROUP_ROOT = "/sys/fs/cgroup"
CPU_STAT_KEYS = (
    "usage_usec",
    "user_usec",
    "system_usec",
    "nr_periods",
    "nr_throttled",
    "throttled_usec",
)


class CeilingUnavailable(Exception):
    """Raised when this host cannot enforce a real cgroup v2 CPU ceiling."""

    def __init__(self, code: str, reasons: list[str]):
        super().__init__(f"{code}: {'; '.join(reasons)}")
        self.code = code
        self.reasons = reasons


def scale_quota(
    host_pct: float,
    local_ms: float,
    reference_ms: float = DEFAULT_REFERENCE_MS,
    period_usec: int = PERIOD_USEC,
    max_cpus: int = 2,
) -> dict:
    """Convert a real-host CPU quota (%) into a local cgroup v2 `cpu.max` value.

    >>> r = scale_quota(60, 25, 67)
    >>> (r["host_pct"], r["local_pct"], r["cpu_max"], r["clamped"])
    (60.0, 22.39, '22388 100000', False)
    >>> scale_quota(100, 25, 67)["cpu_max"]
    '37313 100000'
    >>> scale_quota(150, 25, 67)["cpu_max"]
    '55970 100000'
    >>> scale_quota(40, 25, 67)["cpu_max"]
    '14925 100000'
    >>> r_eq = scale_quota(60, 67, 67)
    >>> (r_eq["local_pct"], r_eq["cpu_max"], r_eq["clamped"])
    (60.0, '60000 100000', False)
    >>> r_floor = scale_quota(1, 1, 1000)
    >>> (r_floor["cpu_max"], r_floor["clamped"])
    ('1000 100000', True)
    >>> r_cap = scale_quota(150, 120, 67)
    >>> (r_cap["local_pct"], r_cap["applied_pct"], r_cap["cpu_max"], r_cap["clamped"])
    (268.66, 200.0, '200000 100000', True)
    >>> scale_quota(0, 25, 67)
    Traceback (most recent call last):
    ...
    ValueError: host_pct must be > 0
    >>> scale_quota(60, 0, 67)
    Traceback (most recent call last):
    ...
    ValueError: local_ms must be > 0
    >>> scale_quota(60, 25, 0)
    Traceback (most recent call last):
    ...
    ValueError: reference_ms must be > 0
    """
    if host_pct <= 0:
        raise ValueError("host_pct must be > 0")
    if local_ms <= 0:
        raise ValueError("local_ms must be > 0")
    if reference_ms <= 0:
        raise ValueError("reference_ms must be > 0")
    if period_usec < MIN_QUOTA_USEC:
        raise ValueError(f"period_usec must be >= {MIN_QUOTA_USEC}")
    if max_cpus < 1:
        raise ValueError("max_cpus must be >= 1")

    raw_local_pct = float(host_pct) * (float(local_ms) / float(reference_ms))
    raw_usec = round(raw_local_pct / 100.0 * period_usec)
    max_usec = period_usec * max_cpus
    quota_usec = max(MIN_QUOTA_USEC, min(max_usec, raw_usec))
    return {
        "host_pct": round(float(host_pct), 2),
        "local_pct": round(raw_local_pct, 2),
        "applied_pct": round(quota_usec / period_usec * 100.0, 2),
        "quota_usec": quota_usec,
        "period_usec": period_usec,
        "cpu_max": f"{quota_usec} {period_usec}",
        "clamped": quota_usec != raw_usec,
    }


def parse_cpu_max(text: str) -> tuple[int | None, int]:
    """Parse a cgroup v2 `cpu.max` file.

    >>> parse_cpu_max("22388 100000\\n")
    (22388, 100000)
    >>> parse_cpu_max("max 100000\\n")
    (None, 100000)
    """
    parts = text.strip().split()
    if len(parts) != 2:
        raise ValueError(f"unexpected cpu.max: {text!r}")
    quota = None if parts[0] == "max" else int(parts[0])
    period = int(parts[1])
    return quota, period


def parse_cpu_stat(text: str) -> dict[str, int]:
    """Parse a cgroup v2 `cpu.stat` file into integer counters.

    >>> parse_cpu_stat("usage_usec 1200\\nuser_usec 900\\nsystem_usec 300\\nnr_periods 10\\nnr_throttled 3\\nthrottled_usec 45000\\n")
    {'usage_usec': 1200, 'user_usec': 900, 'system_usec': 300, 'nr_periods': 10, 'nr_throttled': 3, 'throttled_usec': 45000}
    """
    out = {k: 0 for k in CPU_STAT_KEYS}
    for line in text.splitlines():
        parts = line.strip().split()
        if len(parts) == 2 and parts[0] in out:
            out[parts[0]] = int(parts[1])
    return out


def diff_cpu_stat(before: dict[str, int], after: dict[str, int]) -> dict[str, int]:
    """Return non-negative deltas between two `parse_cpu_stat` snapshots.

    >>> diff_cpu_stat({'usage_usec': 100, 'user_usec': 60, 'system_usec': 40, 'nr_periods': 5, 'nr_throttled': 1, 'throttled_usec': 2000}, {'usage_usec': 350, 'user_usec': 210, 'system_usec': 140, 'nr_periods': 15, 'nr_throttled': 4, 'throttled_usec': 9500})
    {'usage_usec': 250, 'user_usec': 150, 'system_usec': 100, 'nr_periods': 10, 'nr_throttled': 3, 'throttled_usec': 7500}
    """
    return {k: max(0, int(after.get(k, 0)) - int(before.get(k, 0))) for k in CPU_STAT_KEYS}


def cpu_stat_summary(delta: dict[str, int]) -> dict[str, float | int]:
    """Convert a `cpu.stat` delta into seconds/ms summary fields.

    >>> cpu_stat_summary({'usage_usec': 1250000, 'user_usec': 1000000, 'system_usec': 250000, 'nr_periods': 20, 'nr_throttled': 5, 'throttled_usec': 123400})
    {'cpu_seconds': 1.25, 'nr_periods': 20, 'nr_throttled': 5, 'throttled_ms': 123.4}
    """
    return {
        "cpu_seconds": round(delta.get("usage_usec", 0) / 1_000_000.0, 3),
        "nr_periods": int(delta.get("nr_periods", 0)),
        "nr_throttled": int(delta.get("nr_throttled", 0)),
        "throttled_ms": round(delta.get("throttled_usec", 0) / 1000.0, 2),
    }


def pick_two_cpus() -> tuple[int, int]:
    """Return two distinct CPUs allowed for this process."""
    allowed = sorted(os.sched_getaffinity(0))
    if len(allowed) < 2:
        raise CeilingUnavailable("fewer_than_two_cpus", [f"allowed={allowed}"])
    return allowed[0], allowed[1]


def _read_text(path: str) -> str:
    return pathlib.Path(path).read_text(encoding="utf-8")


def _write_text(path: str, content: str) -> None:
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(content)


def _proc_cgroup_rel(pid: int | str = "self") -> str | None:
    try:
        for line in _read_text(f"/proc/{pid}/cgroup").splitlines():
            if line.startswith("0::"):
                return line[3:]
    except OSError:
        return None
    return None


def _proc_is_alive(pid: int) -> bool:
    try:
        stat = _read_text(f"/proc/{pid}/stat")
        state = stat.rpartition(")")[2].split()[0]
        return state != "Z"
    except (OSError, IndexError):
        return False


def _read_proc_ids(path: str) -> list[int]:
    try:
        return [int(x) for x in _read_text(path).splitlines() if x.strip().isdigit()]
    except OSError:
        return []


def pg_pids(postmaster_pid: int) -> list[int]:
    """Return `postmaster_pid` and all live descendant / same-process-group PIDs."""
    children: dict[int, list[int]] = {}
    same_pgid: list[int] = []
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        pid = int(entry)
        try:
            stat = _read_text(f"/proc/{pid}/stat")
            fields = stat.rpartition(")")[2].split()
            state, ppid, pgid = fields[0], int(fields[1]), int(fields[2])
            if state == "Z":
                continue
        except (OSError, IndexError, ValueError):
            continue
        children.setdefault(ppid, []).append(pid)
        if pgid == postmaster_pid:
            same_pgid.append(pid)
    seen = set(same_pgid)
    stack = [postmaster_pid]
    while stack:
        cur = stack.pop()
        if cur in seen:
            continue
        if _proc_is_alive(cur):
            seen.add(cur)
        stack.extend(children.get(cur, ()))
    return sorted(seen)


def _enable_controllers(cg_dir: str, want: tuple[str, ...]) -> tuple[list[str], list[str]]:
    """Try enabling controllers in `<cg_dir>/cgroup.subtree_control`; returns `(enabled, errors)`."""
    available = set(_read_text(os.path.join(cg_dir, "cgroup.controllers")).split())
    enabled = set(_read_text(os.path.join(cg_dir, "cgroup.subtree_control")).split())
    errors: list[str] = []
    for ctrl in want:
        if ctrl in enabled:
            continue
        if ctrl not in available:
            errors.append(f"{ctrl} not in {cg_dir}/cgroup.controllers")
            continue
        try:
            _write_text(os.path.join(cg_dir, "cgroup.subtree_control"), f"+{ctrl}\n")
            enabled.add(ctrl)
        except OSError as exc:
            errors.append(f"enable +{ctrl} in {cg_dir}: {exc.strerror or exc}")
    return sorted(enabled), errors


def _set_cpuset(cg_dir: str, cpus: tuple[int, int], mems: str) -> bool:
    try:
        if mems:
            _write_text(os.path.join(cg_dir, "cpuset.mems"), f"{mems}\n")
        _write_text(os.path.join(cg_dir, "cpuset.cpus"), f"{cpus[0]},{cpus[1]}\n")
        return True
    except OSError:
        return False


def _prove_cgroup_dir(cg_dir: str, period_usec: int) -> None:
    """Verify `cpu.max` write+readback and attaching a live child PID to `cgroup.procs`."""
    cpu_max_path = os.path.join(cg_dir, "cpu.max")
    test_val = f"{period_usec // 2} {period_usec}"
    _write_text(cpu_max_path, f"{test_val}\n")
    got_q, got_p = parse_cpu_max(_read_text(cpu_max_path))
    if (got_q, got_p) != (period_usec // 2, period_usec):
        raise OSError(f"cpu.max readback mismatch: wrote {test_val!r}, got {got_q} {got_p}")
    _write_text(cpu_max_path, f"max {period_usec}\n")

    probe = subprocess.Popen(
        [shutil.which("sleep") or "/bin/sleep", "5"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        _write_text(os.path.join(cg_dir, "cgroup.procs"), f"{probe.pid}\n")
        rel = _proc_cgroup_rel(probe.pid)
        expected_rel = "/" + os.path.relpath(cg_dir, CGROUP_ROOT).strip("/")
        if rel != expected_rel:
            raise OSError(f"probe pid cgroup mismatch: got {rel!r}, want {expected_rel!r}")
    finally:
        probe.terminate()
        try:
            probe.wait(timeout=3)
        except subprocess.TimeoutExpired:
            probe.kill()
            probe.wait(timeout=3)


class CgroupManager:
    """Owns persistent cgroup v2 directories `idle`, `service`, `runner`, and `pg`."""

    def __init__(
        self,
        method: str,
        base_dir: str,
        cpus: tuple[int, int],
        period_usec: int,
        cpuset_active: bool,
        anchor: subprocess.Popen | None = None,
        own_base: bool = True,
    ):
        self.method = method
        self.base_dir = base_dir
        self.cpus = cpus
        self.period_usec = period_usec
        self.cpuset_active = cpuset_active
        self.anchor = anchor
        self.own_base = own_base
        self.pin_method = "cpuset+affinity" if cpuset_active else "affinity"
        self.groups = {
            name: os.path.join(base_dir, name)
            for name in ("idle", "service", "runner", "pg")
        }

    @classmethod
    def acquire(cls, cpus: tuple[int, int], period_usec: int = PERIOD_USEC) -> "CgroupManager":
        """Acquire a proven cgroup v2 ceiling tree or raise `CeilingUnavailable`."""
        reasons: list[str] = []
        if not os.path.isfile(os.path.join(CGROUP_ROOT, "cgroup.controllers")):
            raise CeilingUnavailable("cgroup_v2_missing", [f"{CGROUP_ROOT}/cgroup.controllers absent"])

        # Strategy 1: direct root cgroup under /sys/fs/cgroup (outside restrictive agent/user slices).
        if os.geteuid() == 0:
            try:
                return cls._try_root_parent(CGROUP_ROOT, "direct_root", cpus, period_usec)
            except OSError as exc:
                reasons.append(f"direct_root: {exc}")
        else:
            reasons.append(f"direct_root: not root (euid={os.geteuid()})")

        # Strategy 2: systemd-run --user --scope -p Delegate=yes with a persistent holder process.
        if shutil.which("systemd-run"):
            try:
                return cls._try_systemd_user_delegate(cpus, period_usec)
            except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
                reasons.append(f"systemd_user_delegate: {exc}")
        else:
            reasons.append("systemd_user_delegate: systemd-run not found")

        # Strategy 3: already-delegated subtree at or above /proc/self/cgroup.
        self_rel = _proc_cgroup_rel("self")
        if self_rel:
            candidate = os.path.normpath(CGROUP_ROOT + self_rel)
            if candidate != CGROUP_ROOT and os.path.isdir(candidate):
                for parent in (candidate, os.path.dirname(candidate)):
                    if parent == CGROUP_ROOT or not os.path.isdir(parent):
                        continue
                    try:
                        return cls._try_root_parent(parent, "delegated_subtree", cpus, period_usec)
                    except OSError as exc:
                        reasons.append(f"delegated_subtree({parent}): {exc}")
        else:
            reasons.append("delegated_subtree: /proc/self/cgroup has no v2 line")

        raise CeilingUnavailable("no_cgroup_v2_ceiling", reasons)

    @classmethod
    def _build_children(
        cls,
        method: str,
        base_dir: str,
        cpus: tuple[int, int],
        period_usec: int,
        anchor: subprocess.Popen | None = None,
        own_base: bool = True,
    ) -> "CgroupManager":
        enabled, errs = _enable_controllers(base_dir, ("cpu", "cpuset"))
        if "cpu" not in enabled:
            raise OSError(f"cpu controller unavailable in {base_dir}: {errs}")
        mems = ""
        mems_path = os.path.join(base_dir, "cpuset.mems.effective")
        if os.path.isfile(mems_path):
            mems = _read_text(mems_path).strip()
        for name in ("idle", "service", "runner", "pg"):
            os.makedirs(os.path.join(base_dir, name), exist_ok=True)
        cpuset_ok = False
        if "cpuset" in enabled:
            cpuset_ok = all(
                _set_cpuset(os.path.join(base_dir, name), cpus, mems)
                for name in ("service", "runner", "pg")
            )
        mgr = cls(method, base_dir, cpus, period_usec, cpuset_ok, anchor=anchor, own_base=own_base)
        _prove_cgroup_dir(mgr.groups["service"], period_usec)
        _prove_cgroup_dir(mgr.groups["runner"], period_usec)
        _prove_cgroup_dir(mgr.groups["pg"], period_usec)
        return mgr

    @classmethod
    def _try_root_parent(
        cls, parent: str, method: str, cpus: tuple[int, int], period_usec: int
    ) -> "CgroupManager":
        enabled, errs = _enable_controllers(parent, ("cpu", "cpuset"))
        if "cpu" not in enabled:
            raise OSError(f"cpu controller not enabled in {parent}: {errs}")
        base_dir = os.path.join(parent, f"w12-ceiling-{os.getpid()}")
        os.mkdir(base_dir)
        try:
            return cls._build_children(method, base_dir, cpus, period_usec, own_base=True)
        except Exception:
            cls._remove_tree(base_dir, own_base=True)
            raise

    @classmethod
    def _try_systemd_user_delegate(cls, cpus: tuple[int, int], period_usec: int) -> "CgroupManager":
        unit = f"w12-ceiling-{os.getpid()}"
        # Move anchor into a leaf `holder` child first so cgroup v2 no-internal-processes allows +cpu.
        anchor_code = (
            "import json, os, pathlib, sys\n"
            "rel = next(l[3:] for l in pathlib.Path('/proc/self/cgroup').read_text().splitlines() if l.startswith('0::'))\n"
            "base = '/sys/fs/cgroup' + rel\n"
            "holder = os.path.join(base, 'holder')\n"
            "os.makedirs(holder, exist_ok=True)\n"
            "open(os.path.join(holder, 'cgroup.procs'), 'w').write(f'{os.getpid()}\\n')\n"
            "print(json.dumps({'base': base}), flush=True)\n"
            "sys.stdin.read()\n"
        )
        cmd = [
            "systemd-run", "--user", "--scope", f"--unit={unit}",
            "-p", "Delegate=yes",
            "--", os.sys.executable, "-c", anchor_code,
        ]
        anchor = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        line = anchor.stdout.readline() if anchor.stdout else ""
        if not line:
            err = (anchor.stderr.read() if anchor.stderr else "").strip()
            anchor.terminate()
            try:
                anchor.wait(timeout=3)
            except subprocess.TimeoutExpired:
                anchor.kill()
                anchor.wait(timeout=3)
            raise RuntimeError(err or f"anchor exited {anchor.returncode}")
        base_dir = json.loads(line)["base"]
        try:
            return cls._build_children(
                "systemd_user_delegate", base_dir, cpus, period_usec, anchor=anchor, own_base=False
            )
        except Exception:
            if anchor.stdin:
                try:
                    anchor.stdin.close()
                except OSError:
                    pass
            try:
                anchor.wait(timeout=3)
            except subprocess.TimeoutExpired:
                anchor.kill()
                anchor.wait(timeout=3)
            cls._remove_tree(base_dir, own_base=False)
            raise

    @staticmethod
    def _remove_tree(base_dir: str, own_base: bool) -> None:
        for name in ("service", "runner", "pg", "idle"):
            path = os.path.join(base_dir, name)
            try:
                os.rmdir(path)
            except OSError:
                pass
        if own_base:
            try:
                os.rmdir(base_dir)
            except OSError:
                pass

    def check_ancestors(self) -> list[dict]:
        """List any ancestor cgroup above `base_dir` that has a non-`max` `cpu.max`."""
        limits: list[dict] = []
        cur = os.path.dirname(os.path.normpath(self.base_dir))
        root = os.path.normpath(CGROUP_ROOT)
        while cur.startswith(root) and cur != root:
            path = os.path.join(cur, "cpu.max")
            if os.path.isfile(path):
                try:
                    raw = _read_text(path).strip()
                    quota, _ = parse_cpu_max(raw)
                    if quota is not None:
                        limits.append({"path": cur, "cpu_max": raw})
                except (OSError, ValueError):
                    pass
            cur = os.path.dirname(cur)
        return limits

    def set_quotas(self, service_cpu_max: str, runner_cpu_max: str, pg_cpu_max: str) -> dict[str, str]:
        """Write and read back `cpu.max` for `service`, `runner`, and `pg`."""
        want = {
            "service": service_cpu_max,
            "runner": runner_cpu_max,
            "pg": pg_cpu_max,
        }
        got: dict[str, str] = {}
        for name, target in want.items():
            path = os.path.join(self.groups[name], "cpu.max")
            _write_text(path, f"{target}\n")
            raw = _read_text(path).strip()
            if parse_cpu_max(raw) != parse_cpu_max(target):
                raise RuntimeError(f"cpu.max mismatch on {name}: wrote {target!r}, read {raw!r}")
            got[name] = raw
        return got

    def clear_quotas(self) -> None:
        for name in ("service", "runner", "pg"):
            try:
                _write_text(os.path.join(self.groups[name], "cpu.max"), f"max {self.period_usec}\n")
            except OSError:
                pass

    def read_cpu_max(self) -> dict[str, str]:
        return {
            name: _read_text(os.path.join(self.groups[name], "cpu.max")).strip()
            for name in ("service", "runner", "pg")
        }

    def read_cpu_stat(self) -> dict[str, dict[str, int]]:
        return {
            name: parse_cpu_stat(_read_text(os.path.join(self.groups[name], "cpu.stat")))
            for name in ("service", "runner", "pg")
        }

    def move_pids(self, group: str, pids: list[int], cpus: tuple[int, int] | None = None) -> list[int]:
        """Move live PIDs into `group` (and optionally pin CPU affinity); returns moved PIDs."""
        procs_path = os.path.join(self.groups[group], "cgroup.procs")
        expected_rel = "/" + os.path.relpath(self.groups[group], CGROUP_ROOT).strip("/")
        moved: list[int] = []
        for pid in pids:
            try:
                _write_text(procs_path, f"{pid}\n")
                if cpus is not None:
                    os.sched_setaffinity(pid, cpus)
                if _proc_cgroup_rel(pid) == expected_rel:
                    moved.append(pid)
            except (OSError, ProcessLookupError):
                continue
        return moved

    def restore_affinity(self, pids: list[int], affinity: set[int]) -> None:
        for pid in pids:
            try:
                os.sched_setaffinity(pid, affinity)
            except (OSError, ProcessLookupError):
                continue

    def write_wrapper(self, path: str, group: str) -> str:
        """Write an exec wrapper that places the child in `group` and pins it to `self.cpus` before exec."""
        procs_path = os.path.join(self.groups[group], "cgroup.procs")
        taskset = shutil.which("taskset")
        cpu_spec = f"{self.cpus[0]},{self.cpus[1]}"
        if taskset:
            body = (
                "#!/bin/sh\n"
                "set -eu\n"
                f"echo $$ > {shlex.quote(procs_path)}\n"
                f"exec {shlex.quote(taskset)} -c {shlex.quote(cpu_spec)} \"$@\"\n"
            )
        else:
            body = (
                "#!/usr/bin/python3 -I\n"
                "import os, sys\n"
                f"open({procs_path!r}, 'w').write(f'{{os.getpid()}}\\n')\n"
                f"os.sched_setaffinity(0, {{{self.cpus[0]}, {self.cpus[1]}}})\n"
                "os.execv(sys.argv[1], sys.argv[1:])\n"
            )
        pathlib.Path(path).write_text(body, encoding="utf-8")
        os.chmod(path, 0o700)
        return path

    def close(self) -> None:
        self.clear_quotas()
        for name in ("service", "runner", "pg"):
            for pid in _read_proc_ids(os.path.join(self.groups[name], "cgroup.procs")):
                try:
                    _write_text(os.path.join(self.groups["idle"], "cgroup.procs"), f"{pid}\n")
                except OSError:
                    pass
        if self.anchor is not None:
            if self.anchor.stdin:
                try:
                    self.anchor.stdin.close()
                except OSError:
                    pass
            try:
                self.anchor.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.anchor.kill()
                self.anchor.wait(timeout=3)
        self._remove_tree(self.base_dir, own_base=self.own_base)


def _run_with_cpu_ms(cmd: list[str], stdin_bytes: bytes, env: dict[str, str], cpus: tuple[int, int] | None) -> tuple[int, bytes, bytes, float]:
    """Run one subprocess and measure its own CPU time (user+sys ms) via `os.wait4`."""
    def _preexec() -> None:
        if cpus is not None:
            os.sched_setaffinity(0, cpus)

    with (
        tempfile.TemporaryFile() as fin,
        tempfile.TemporaryFile() as fout,
        tempfile.TemporaryFile() as ferr,
    ):
        fin.write(stdin_bytes)
        fin.flush()
        fin.seek(0)
        proc = subprocess.Popen(
            cmd,
            env=env,
            stdin=fin,
            stdout=fout,
            stderr=ferr,
            preexec_fn=_preexec if cpus is not None else None,
        )
        _, status, rusage = os.wait4(proc.pid, 0)
        # Reap state inside Popen so __del__ does not warn or call waitpid again.
        proc.returncode = os.waitstatus_to_exitcode(status)
        fout.seek(0)
        ferr.seek(0)
        out = fout.read()
        err = ferr.read()
    cpu_ms = (rusage.ru_utime + rusage.ru_stime) * 1000.0
    return proc.returncode, out, err, cpu_ms


def measure_ont_get_cpu_ms(
    ont_bin: str,
    store_dir: str,
    env: dict[str, str],
    calls: int = BENCH_CALLS,
    cpus: tuple[int, int] | None = None,
) -> dict:
    """Measure median CPU ms of `calls` real `ont --sql-store <store_dir> get` invocations."""
    if calls < 1:
        raise ValueError("calls must be >= 1")
    search_req = json.dumps({"object_type": "student", "limit": 1}).encode("utf-8")
    code, out, err, _ = _run_with_cpu_ms(
        [ont_bin, "--sql-store", store_dir, "search"], search_req, env, cpus
    )
    if code != 0:
        raise RuntimeError(f"ont search failed exit={code}: {err.decode('utf-8', 'replace').strip()[-200:]}")
    parsed = json.loads(out.decode("utf-8"))
    objs = parsed.get("result", {}).get("objects", [])
    if not objs:
        raise RuntimeError("ont search returned 0 students on benchmark store")
    obj = objs[0]
    ident = obj.get("id") or {
        "object_type": "student",
        "namespace": obj.get("namespace"),
        "native_key": obj.get("native_key"),
    }
    get_req = json.dumps({"id": ident}).encode("utf-8")
    cmd = [ont_bin, "--sql-store", store_dir, "get"]
    samples: list[float] = []
    for i in range(calls):
        code, out, err, cpu_ms = _run_with_cpu_ms(cmd, get_req, env, cpus)
        if code != 0:
            raise RuntimeError(f"ont get #{i + 1} failed exit={code}: {err.decode('utf-8', 'replace').strip()[-200:]}")
        ans = json.loads(out.decode("utf-8"))
        if ans.get("status") != "ok" or not ans.get("result", {}).get("objects"):
            raise RuntimeError(f"ont get #{i + 1} returned empty or non-ok status: {ans.get('status')!r}")
        samples.append(round(cpu_ms, 2))
    return {
        "calls": calls,
        "median_ms": round(statistics.median(samples), 2),
        "min_ms": min(samples),
        "max_ms": max(samples),
        "ont_bin": ont_bin,
        "cpus": list(cpus) if cpus is not None else None,
        "samples_ms": samples,
    }


def summarize_ceiling_runs(runs: list[dict], levels: tuple[int, ...] = SERVICE_LEVELS) -> dict:
    """Group ceiling runs by real-host service quota to show the three ceilings side by side."""
    by_level: dict[str, dict] = {}
    for level in levels:
        group = [r for r in runs if int(r["host_quota_pct"]["service"]) == level]
        if not group:
            continue
        by_level[f"{level}%"] = {
            "runs": [r["run"] for r in group],
            "local_service_pct": group[0]["local_quota_pct"]["service"],
            "applied_service_pct": group[0]["applied_quota_pct"]["service"],
            "p50_all_ms": [r["p50_all_ms"] for r in group],
            "p95_all_ms": [r["p95_all_ms"] for r in group],
            "approve_text_p50_ms": [r["approve_text_p50_ms"] for r in group],
            "approve_text_p95_ms": [r["approve_text_p95_ms"] for r in group],
            "evening_seconds": [r["evening_seconds"] for r in group],
            "mismatches": [r["mismatches"] for r in group],
            "service_cpu_seconds": [r["cpu_seconds"]["service"] for r in group],
            "service_throttled_ms": [r["throttled_ms"]["service"] for r in group],
            "runner_throttled_ms": [r["throttled_ms"]["runner"] for r in group],
            "pg_throttled_ms": [r["throttled_ms"]["pg"] for r in group],
            "failed": [r["failed"] for r in group],
        }
    return {"kind": "w12_comparison", "levels": by_level}


def kill_process_group(pid: int) -> None:
    try:
        os.killpg(pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline:
        if not _proc_is_alive(pid):
            return
        time.sleep(0.05)
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
