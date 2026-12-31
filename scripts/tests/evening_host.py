"""A host for one evening, on which scripts/gang-a-install meets the REAL programs: the engine (`ont`, `ont-pg-corpus`), the terminal
(`edu-academy-memory`), `ap-academy-move` with `ap-academy-rehearse`, `ap-pg` and the backup script, and a PostgreSQL 17 of the image
that lifecycle-platform pins. All of it lies below one short scratch root; the class is invented.

It needs `ont` and `bun` on PATH, as `ap check` gives them on the PC, and an archive with the rest: `evening.pack` in the root of the
worktree, or the file that GANG_A_PACK names (tools/evening-pack.sh of the task makes it). SHIMS lists everything here that is not as on
the host, and why. What it answers holds the stand-ins of scratch_host.py: a difference is closed there."""
import contextlib
import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import shutil
import signal
import sqlite3
import subprocess
import tempfile
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
PACK = pathlib.Path(os.environ.get("GANG_A_PACK") or REPO / "evening.pack")
REPO_TREE_PATHS = (
    "modules/gang-a",
    "modules/academy-workbench/tools/edu-ops/data",
    "modules/academy-workbench/tools/edu-ops/src",
    "ontology",
    "deploy/gang-a",
    "scripts",
    "specs",
    ".gitignore",
    "apps/academy/dc-gang-a/package.json",
    "apps/academy/dc-gang-a/bun.lock",
)
REPLACED_REPO_PATHS = (
    "modules/gang-a/copy/invented/large.ts",
    "modules/academy-workbench/tools/edu-ops/scripts/install-worker.sh",
    "crates/edu-academy-memory/README.md",
)
STORE, KEEP = "/var/lib/ontology-platform/academy", "/var/lib/gang-a/install"
LIVE, FILE = f"{STORE}/academy_memory.sqlite", "academy_memory.sqlite"
LIFECYCLE = "/root/workspace/platforms/lifecycle-platform"
PG_DIR, RUN_PG = "/var/lib/agent-platform/pg", "/run/ap-pg"
DEFAULT_STORE, DEFAULT_ENGINE = STORE.encode(), b"/usr/local/bin/ont"  # as the terminal has them compiled in
WORDS = {x: f"act-rq-{ord(x):032x}" for x in "ABCDEFGH"}
SHIMS = {
    "docker": "exec, run, rm, ps and inspect over processes of this sandbox: no container is made, one server process answers for each",
    "me.so": "tells the server that it is not root, and that a process which `docker exec --user postgres` began belongs to postgres",
    "python3": "names the scratch root to ap-academy-move and ap-pg by the variables that they have for tests, and loads the hook that cuts",
    "ont": "answers `ont get` (his word in the store of the work, which the PC does not have) and puts the place of the store for the path that the terminal has "
           "compiled in; every other call is the real engine's",
    "bun": "takes the packages from the cache of the PC, and gives the copy tool the book and the day of the invented class",
    "edu-academy-memory": "the real binary; the two paths that are compiled in, of the store and of the engine, are others of the same length",
    "systemctl": "default: remembers what is active and enabled; the backup's service runs the real backup script; with real_rehearsal=True: parses ExecStart= from the installer-written unit file and starts/stops gang-a.service and gang-a-runner.service as real child processes under the scratch root, rewriting path fields of /etc/gang-a/*.json into a /run/evening-*.json copy (leaving /etc/gang-a/*.json untouched; gang-a-runner.service copy drops optional `worker` so runner/files.ts stays inside the 0700 scratch root without chown). Unit walls (PrivateNetwork, RestrictAddressFamilies, CapabilityBoundingSet, NoNewPrivileges, ProtectSystem, ProtectHome, PrivateTmp, ReadWritePaths, BindPaths, LimitCORE, CPUWeight, CPUQuota, MemoryMax, OOMScoreAdjust, UMask, ConditionPathExists, Restart=always) are NOT enforced; show --property=NRestarts prints 0",
    "systemd-run": "default: F1 stand-in (part 1 makes the version 7 file with the real copy tool, part 2 says ok); with real_rehearsal=True: drops systemd-run options, runs the command under the scratch root with invented edu-ops and ledger for part 1, stdout/stderr/exit unchanged (PrivateNetwork=yes and InaccessiblePaths are NOT enforced)",
    "systemd-analyze": "says yes",
    "tailscale": "default: says yes; with real_rehearsal=True: stores serve entries in /var/lib/tailscale/serve.json (seeded with foreign entries on 443 and 8443), answers `status --json` (Self.Tags non-empty) and `serve status --json` in scratch_host.py's form, returns exit 1 for `debug netmap` (honestly producing port_rule_not_readable), and for `serve --bg --https=<port> unix:<sock>` runs an HTTPS proxy on 127.0.0.1:<port> with a per-test X.509 cert (/etc/tailscale-shim/cert.pem, trusted only via SSL_CERT_FILE in the installer's env, hostname mapped to 127.0.0.1 in sitecustomize.py). Strips incoming tailscale-user-login and leaves it absent for tagged self-requests (does NOT inject host.json's login because step_tailnet's reached() expects 403+CSP on a tagged node's self-request). Optional /var/lib/tailscale/fault.json injects test faults. Does NOT show: the real tailnet, its ACL (PacketFilter), or a device's login",
    "journalctl": "default: says yes; with real_rehearsal=True: prints /var/log/<unit>.log written by the real_rehearsal systemctl shim",
    "rclone": "copies between a local path and a directory, and lists with or without `--format hsp --hash MD5` and `--include`; gpg is the real one, with a key made here (secret half kept in /drill-key/secret.asc for the restore drill)",
    "edu-ops, install-worker.sh": "default: a release that answers --version and logs non---version calls with no stdout; with real_rehearsal=True: non---version calls exec modules/gang-a/rehearsal/house-fake-ops.ts (invented class pupils from contract/invented/class.ts, own world in /rehearsal-fake/lms-world; `sync` only says yes, for the false LMS knows no such command and the cache of the host is laid by hand) and append safe call metadata to /var/log/edu-ops-calls.jsonl",
    "ap-pupil-terms, ap-live-copy": "default: stand-in GUARD_SCRIPT; with real_rehearsal=True: the real programs from evening.pack (lifecycle/scripts/, needing ap_pupil_store.py and ap-storage-check beside them); quoted default paths (/var/lib/ontology-platform/academy/academy_memory.sqlite, /var/lib/agent-platform/private/pupil-terms[/roster.json], /var/lib/agent-platform/live-copy, /var/lib/studio/export/names.json, /etc/agent-platform/backup.json, /root/.local/share/academy-capture-20261113/inputs/students-*.json, /root/workspace/platforms, /root/workspace/external/reference-docs, /root/workspace/work) are prefixed with the scratch root in the copied scripts; PG socket comes from backend.json",
    "ssh, scp": "default: host symlinks; with real_rehearsal=True: local-PC stand-ins backed by <root>/pc/ with strict edu-ops-pdf SSH option checks, EncodedCommand PowerShell mkdir/Get-FileHash SHA-256 readback, and /etc/agent-platform/edu-ops-pdf.env pointing at invented@pc.invalid and dummy files in /etc/gang-a-test/",
}
LACKS = [n for n in ("ont", "bun", "cc", "gpg", "localedef", "xz") if shutil.which(n) is None] + ([] if PACK.is_file() else [str(PACK)])
GUARD_DIR = "/root/workspace/platforms/lifecycle-platform/scripts"
GUARD_UNITS = (("ap-pupil-terms", "--daily"), ("ap-live-copy", "--watch"))
GUARD_REQUIRES = ("ap-pupil-terms", "ap-live-copy", "ap_pupil_store.py", "ap-storage-check")
GUARD_PATHS = (
    "/var/lib/ontology-platform/academy/academy_memory.sqlite",
    "/var/lib/agent-platform/private/pupil-terms/roster.json",
    "/var/lib/agent-platform/private/pupil-terms",
    "/var/lib/agent-platform/live-copy",
    "/var/lib/studio/export/names.json",
    "/etc/agent-platform/backup.json",
    "/root/.local/share/academy-capture-20261113/inputs/students-*.json",
    "/root/workspace/platforms",
    "/root/workspace/external/reference-docs",
    "/root/workspace/work",
)
GUARD_PATHS_RE = re.compile(r'"(' + "|".join(re.escape(p) for p in sorted(GUARD_PATHS, key=len, reverse=True)) + r')"')
GUARD_SCRIPT = r'''#!/usr/bin/env python3
import contextlib
import json
import os
import pathlib
import sqlite3
import subprocess
import sys


def fail(code):
    print(json.dumps({"ok": False, "error": {"code": code}}, separators=(",", ":")))
    return 1


def main(argv):
    if argv in (["--help"], ["-h"]):
        print(f"usage: {os.path.basename(__file__)} [--check-store]")
        return 0
    if argv != ["--check-store"]:
        sys.stderr.write("error: unrecognized arguments\n")
        return 2
    root = pathlib.Path(__file__).resolve().parents[5]
    store = root / "var/lib/ontology-platform/academy"
    marker_path = store / "backend.json"
    if marker_path.exists():
        try:
            marker = json.loads(marker_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return fail("store_unreadable")
        if not isinstance(marker, dict) or marker.get("backend") != "postgresql":
            return fail("store_unreadable")
        db_name = marker.get("database")
        if not isinstance(db_name, str) or not db_name:
            return fail("store_unreadable")
        p = subprocess.run(
            [str(root / "usr/bin/docker"), "exec", "-i", "--user", "postgres", "ap-pg",
             "psql", "-X", "-q", "-At", "-U", "postgres", "-d", db_name,
             "-c", "SELECT count(*) FROM academy_memory.heads WHERE type = 'student'"],
            capture_output=True, text=True, timeout=10, check=False,
        )
        if p.returncode != 0:
            return fail("store_unreadable")
        try:
            count = int(p.stdout.strip())
        except ValueError:
            return fail("store_unreadable")
        kind = "postgresql"
    else:
        db_path = store / "academy_memory.sqlite"
        if not db_path.is_file():
            return fail("store_unreadable")
        wal_path = pathlib.Path(f"{db_path}-wal")
        uri = f"file:{db_path}?mode=ro" if wal_path.exists() and wal_path.stat().st_size > 0 else f"file:{db_path}?mode=ro&immutable=1"
        try:
            with contextlib.closing(sqlite3.connect(uri, uri=True, timeout=5)) as c:
                count = c.execute("SELECT count(*) FROM heads WHERE type = 'student'").fetchone()[0]
        except sqlite3.Error:
            return fail("store_unreadable")
        kind = "sqlite"
    if count <= 0:
        return fail("store_empty")
    print(json.dumps({"ok": True, "store": kind, "pupils": int(count)}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
'''

ME_C = r"""
#define _GNU_SOURCE
#include <dlfcn.h>
#include <fcntl.h>
#include <pwd.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>
#define REAL(name) static __typeof__(&name) f; if (!f) f = dlsym(RTLD_NEXT, #name)
#define MINE if (!r && b->st_uid == 0) b->st_uid = 999; return r
uid_t geteuid(void) { return 999; }
uid_t getuid(void) { return 999; }
int stat(const char *p, struct stat *b) { REAL(stat); int r = f(p, b); MINE; }
int lstat(const char *p, struct stat *b) { REAL(lstat); int r = f(p, b); MINE; }
int fstat(int d, struct stat *b) { REAL(fstat); int r = f(d, b); MINE; }
static int as_postgres(pid_t pid) {
  char name[64], text[65536]; snprintf(name, sizeof name, "/proc/%d/environ", (int)pid);
  int d = open(name, O_RDONLY); if (d < 0) return 0;
  ssize_t n = 0, k; while (n < (ssize_t)sizeof text && (k = read(d, text + n, sizeof text - n)) > 0) n += k;
  close(d); return memmem(text, n, "EVENING_USER=postgres", 21) != NULL;
}
int getsockopt(int s, int level, int name, void *v, socklen_t *n) {
  REAL(getsockopt); int r = f(s, level, name, v, n);
  if (!r && level == SOL_SOCKET && name == SO_PEERCRED && as_postgres(((struct ucred *)v)->pid)) ((struct ucred *)v)->uid = 999;
  return r;
}
static struct passwd *postgres(struct passwd *p) {
  memset(p, 0, sizeof *p); p->pw_uid = p->pw_gid = 999; p->pw_passwd = p->pw_name = p->pw_gecos = p->pw_shell = "postgres"; p->pw_dir = "/"; return p;
}
struct passwd *getpwuid(uid_t u) { static struct passwd one; REAL(getpwuid); return u == 999 ? postgres(&one) : f(u); }
int getpwuid_r(uid_t u, struct passwd *p, char *b, size_t n, struct passwd **o) {
  REAL(getpwuid_r); if (u != 999) return f(u, p, b, n, o);
  *o = postgres(p); return 0;
}
"""

DOCKER = r'''#!/usr/bin/python3 -I
import json, os, pathlib, signal, subprocess, sys, threading, time
R = str(pathlib.Path(__file__).resolve().parents[2]); BOX = f"{R}/var/lib/docker"; os.makedirs(BOX, exist_ok=True)
a = sys.argv[1:]
def box(name):
    try: return json.load(open(f"{BOX}/{name}.json"))
    except OSError: return None
def alive(b):
    try: return b is not None and open(f"/proc/{b['pid']}/stat").read().rpartition(")")[2].split()[0] != "Z"
    except OSError: return False
def inside(**more):
    return {"PATH": f"{R}/pg/usr/lib/postgresql/17/bin:/usr/bin", "LD_LIBRARY_PATH": f"{R}/pg/lib", "LOCPATH": f"{R}/pg/locale", "LANG": "en_US.utf8", "TZ": "UTC", "EVENING": R, "OUTSIDE": "1", **more}
def none(name):
    sys.stderr.write(f"Error response from daemon: No such container: {name}\n"); sys.exit(1)
if a[0] == "ps":
    want = a[a.index("--filter") + 1].removeprefix("name=") if "--filter" in a else ""
    print("\n".join(sorted(f[:-5] for f in os.listdir(BOX) if want in f and f.endswith(".json")))); sys.exit(0)
if a[0] == "inspect" or a[:2] == ["container", "inspect"]:
    b = box(a[-1]) or none(a[-1]); print("\n".join(b["mounts"]) + "\n"); sys.exit(0)
if a[0] == "rm":
    b = box(a[-1])
    if b is None: none(a[-1])
    for s, n in ((signal.SIGINT, 40), (signal.SIGKILL, 40)):
        for _ in range(n):
            if not alive(b): break
            try: os.kill(b["pid"], s)
            except ProcessLookupError: break
            time.sleep(0.05)
    os.unlink(f"{BOX}/{a[-1]}.json"); print(a[-1]); sys.exit(0)
if a[0] == "run":
    name, mounts, rest = None, {}, a[1:]
    while rest and not rest[0].startswith("pgvector/"):
        o = rest.pop(0)
        if o == "--name": name = rest.pop(0)
        elif o == "--volume": src, _, dst = rest.pop(0).removesuffix(":ro").partition(":"); mounts[dst] = src
        elif o in ("--detach", "--rm"): pass
        else: rest.pop(0)
    data, sock = mounts["/var/lib/postgresql/data"], mounts["/var/run/postgresql"]
    if alive(box(name)): sys.stderr.write("Conflict. The container name is already in use\n"); sys.exit(125)
    if not os.path.exists(f"{data}/PG_VERSION"):
        subprocess.run(["cp", "-a", f"{R}/pg/first/.", data], check=True)  # what the first initdb of the image makes, made once
    with contextlib_suppress(): os.unlink(f"{data}/postmaster.pid")
    log = open(f"{R}/var/log/{name}.log", "ab")
    extra = json.load(open(f"{R}/evening.json")).get("server", [])
    p = subprocess.Popen([f"{R}/pg/usr/lib/postgresql/17/bin/postgres", "-D", data, "-k", sock, *extra, *rest[2:]], stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                         env=inside(LD_PRELOAD=f"{R}/pg/me.so"), start_new_session=True)
    with open(f"{BOX}/{name}.json", "w") as fh: json.dump({"pid": p.pid, "sock": sock, "mounts": list(mounts.values())}, fh)
    for _ in range(200):
        if os.path.exists(f"{sock}/.s.PGSQL.5432") or p.poll() is not None: break
        time.sleep(0.02)
    print("0" * 64); sys.exit(0)
assert a[0] == "exec", a
rest, user, given = a[1:], "root", False
while rest[0].startswith("-"):
    o = rest.pop(0)
    if o == "-i": given = True
    elif o == "--user": user = rest.pop(0)
name, cmd = rest[0], rest[1:]
b = box(name)
if not alive(b): none(name)
if cmd[0] == "sh": sys.exit(0)  # another user of the container
if cmd[0] == "pg_isready": cmd = [c for c in cmd if c not in ("-h", "127.0.0.1", "-p", "5432")]
# As in a container: what runs there is no child of the client, and ends its input when the client is killed.
p = subprocess.Popen([f"{R}/pg/usr/lib/postgresql/17/bin/{cmd[0]}", *cmd[1:]], stdin=subprocess.PIPE if given else subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                     env=inside(PGHOST=b["sock"], EVENING_USER=user), start_new_session=True)
def pump(source, sink, close):
    try:
        while part := os.read(source, 1 << 16):
            while part: part = part[os.write(sink, part):]
    except OSError: pass
    if close:
        try: os.close(sink)
        except OSError: pass
if given:
    sink = os.dup(p.stdin.fileno()); p.stdin.close(); threading.Thread(target=pump, args=(0, sink, True), daemon=True).start()
out = [threading.Thread(target=pump, args=(f.fileno(), n, False)) for f, n in ((p.stdout, 1), (p.stderr, 2))]
for t in out: t.start()
for t in out: t.join()
sys.exit(p.wait())
'''.replace("contextlib_suppress()", "__import__('contextlib').suppress(OSError)")

SYSTEMCTL = r'''#!/usr/bin/python3 -I
import fcntl, json, os, pathlib, subprocess, sys, time
R = str(pathlib.Path(__file__).resolve().parents[2]); FILE = f"{R}/var/lib/systemd.json"; RUNS = f"{R}/run/backup.pid"
BACKUP = "ont-backup-academy.service"
verb, rest = sys.argv[1], [x for x in sys.argv[2:] if not x.startswith("-")]
unit = rest[0] if rest else ""
def change(f):
    with open(FILE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        s = json.load(open(FILE)); f(s)
        with open(FILE + ".new", "w") as fh: json.dump(s, fh)
        os.rename(FILE + ".new", FILE)
def running():
    try: return os.path.exists(f"/proc/{int(open(RUNS).read())}") and open(f"/proc/{int(open(RUNS).read())}/stat").read().rpartition(")")[2].split()[0] != "Z"
    except (OSError, ValueError): return False
def put(member, value):
    change(lambda s: s.__setitem__(member, sorted({*s[member], unit} if value else set(s[member]) - {unit})))
s = json.load(open(FILE))
if verb == "is-active":
    if unit == BACKUP: state = "activating" if running() else "failed" if unit in s["failed"] else "inactive"
    else: state = "active" if unit in s["active"] else "failed" if unit in s["failed"] else "inactive"
    print(state); sys.exit(0 if state == "active" else 3)
if verb == "is-enabled":
    print("enabled" if unit in s["enabled"] else "disabled"); sys.exit(0 if unit in s["enabled"] else 1)
if verb == "enable": put("enabled", True); verb = "start" if "--now" in sys.argv else "none"
elif verb == "disable": put("enabled", False); verb = "stop" if "--now" in sys.argv else "none"
elif verb == "reset-failed": put("failed", False)
if verb == "stop": put("active", False)
if verb in ("start", "restart"):
    if unit != BACKUP: put("active", True); sys.exit(0)
    if not running():
        # Of systemd, not of whoever asked for it: it goes on when the caller is killed.
        env = {"PATH": ":".join(f"{R}{d}" for d in ("/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin")), "HOME": f"{R}/root", "EVENING": R, "OUTSIDE": "1",
               "AP_BACKUP_CONFIG": f"{R}/etc/agent-platform/backup-academy.json", "AP_BACKUP_SERVICE": BACKUP, "AP_PG_DIR": f"{R}/var/lib/agent-platform/pg",
               "RUNTIME_DIRECTORY": f"{R}/run/ap-pg", "AP_PG_BIN": f"{R}/root/workspace/platforms/lifecycle-platform/scripts/ap-pg"}
        p = subprocess.Popen(["/bin/bash", f"{R}/usr/local/lib/agent-platform/backup-store.sh"], env=env, stdin=subprocess.DEVNULL, stdout=open(f"{R}/var/log/backup.log", "ab"),
                             stderr=subprocess.STDOUT, start_new_session=True)
        with open(RUNS, "w") as fh: fh.write(str(p.pid))
        code = p.wait(); put("failed", code != 0); sys.exit(1 if code else 0)
    while running(): time.sleep(0.05)
    sys.exit(1 if unit in json.load(open(FILE))["failed"] else 0)
'''

SYSTEMCTL_REAL = r'''#!/usr/bin/python3 -I
import fcntl, json, os, pathlib, shlex, signal, subprocess, sys, time
R = str(pathlib.Path(__file__).resolve().parents[2]); FILE = f"{R}/var/lib/systemd.json"; RUNS = f"{R}/run/backup.pid"
BACKUP = "ont-backup-academy.service"
REAL_UNITS = {"gang-a.service", "gang-a-runner.service"}
PATH_KEYS = ("ont", "store", "runner_says", "presses", "socket", "state", "page", "journal", "runner", "plans", "edu_ops", "drive_upload")
verb = sys.argv[1] if len(sys.argv) > 1 else ""
rest = [x for x in sys.argv[2:] if not x.startswith("-")]
unit = rest[0] if rest else ""
def change(f):
    with open(FILE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        s = json.load(open(FILE)); f(s)
        with open(FILE + ".new", "w") as fh: json.dump(s, fh)
        os.rename(FILE + ".new", FILE)
def pid_alive(pid):
    try:
        return pid > 0 and open(f"/proc/{pid}/stat").read().rpartition(")")[2].split()[0] != "Z"
    except OSError:
        return False
def read_pid(path):
    try: return int(open(path).read().strip())
    except (OSError, ValueError): return 0
def running():
    return pid_alive(read_pid(RUNS))
def put(member, value):
    change(lambda s: s.__setitem__(member, sorted({*s[member], unit} if value else set(s[member]) - {unit})))
def pidfile(u): return f"{R}/run/{u}.pid"
def under_root(p):
    if not isinstance(p, str) or not p.startswith("/") or p == R or p.startswith(R + "/"):
        return p
    return R + p
def read_exec_start(u):
    path = f"{R}/etc/systemd/system/{u}"
    if not os.path.isfile(path):
        return None
    for line in open(path, encoding="utf-8"):
        if line.startswith("ExecStart="):
            return shlex.split(line.removeprefix("ExecStart=").strip())
    return None
def prepare_settings(src, u):
    data = json.load(open(src, encoding="utf-8"))
    for k in PATH_KEYS:
        if k in data and isinstance(data[k], str):
            data[k] = under_root(data[k])
    if u == "gang-a-runner.service":
        data.pop("worker", None)
    for k, mode in (("state", 0o700), ("plans", 0o700)):
        if k in data and isinstance(data[k], str):
            os.makedirs(data[k], mode=mode, exist_ok=True)
    for k in ("socket", "runner_says", "presses", "journal"):
        if k in data and isinstance(data[k], str):
            os.makedirs(os.path.dirname(data[k]), mode=0o700, exist_ok=True)
    dst = f"{R}/run/evening-{u}.json"
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    tmp = dst + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=1)
        fh.flush()
        os.fsync(fh.fileno())
    os.chmod(tmp, 0o600)
    os.replace(tmp, dst)
    return dst
def read_stop_policy(u):
    path = f"{R}/etc/systemd/system/{u}"
    if not os.path.isfile(path):
        return None, None
    section, timeout_raw, kill_mode = "", None, None
    for raw in open(path, encoding="utf-8"):
        line = raw.strip()
        if not line or line.startswith(("#", ";")):
            continue
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1].strip()
            continue
        if section != "Service" or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key, val = key.strip(), val.strip()
        if key == "TimeoutStopSec":
            timeout_raw = val
        elif key == "KillMode":
            kill_mode = val.lower()
    if timeout_raw is None and kill_mode is None:
        return None, None
    return parse_timeout_sec(timeout_raw) if timeout_raw is not None else 20.0, kill_mode
def parse_timeout_sec(raw):
    text = str(raw).strip().lower()
    if text in ("infinity", "inf"):
        return None
    if text.isdigit():
        return float(int(text))
    units = {"us": 1e-6, "usec": 1e-6, "ms": 1e-3, "msec": 1e-3, "s": 1.0, "sec": 1.0, "second": 1.0, "seconds": 1.0,
             "m": 60.0, "min": 60.0, "minute": 60.0, "minutes": 60.0, "h": 3600.0, "hr": 3600.0, "hour": 3600.0, "hours": 3600.0}
    total, pos, found = 0.0, 0, False
    import re as _re
    for m in _re.finditer(r"(\d+(?:\.\d+)?)\s*([a-z]*)", text):
        if m.start() != pos and text[pos:m.start()].strip():
            return 20.0
        val = float(m.group(1))
        suf = m.group(2)
        if suf and suf not in units:
            return 20.0
        total += val * units.get(suf, 1.0)
        pos = m.end()
        found = True
    if not found or text[pos:].strip():
        return 20.0
    return total
def stop_real(u):
    pf = pidfile(u)
    pid = read_pid(pf)
    timeout_s, kill_mode = read_stop_policy(u)
    if pid_alive(pid):
        if kill_mode == "control-group":
            try: os.killpg(pid, signal.SIGTERM)
            except (ProcessLookupError, PermissionError):
                try: os.kill(pid, signal.SIGTERM)
                except ProcessLookupError: pass
        elif kill_mode != "none":
            try: os.kill(pid, signal.SIGTERM)
            except ProcessLookupError: pass
        if timeout_s is None:
            while pid_alive(pid):
                time.sleep(0.05)
        else:
            deadline = time.monotonic() + timeout_s
            while pid_alive(pid) and time.monotonic() < deadline:
                time.sleep(0.05)
        if pid_alive(pid):
            if kill_mode in ("mixed", "control-group"):
                try: os.killpg(pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    try: os.kill(pid, signal.SIGKILL)
                    except ProcessLookupError: pass
            elif kill_mode != "none":
                try: os.kill(pid, signal.SIGKILL)
                except ProcessLookupError: pass
            for _ in range(40):
                if not pid_alive(pid): break
                time.sleep(0.05)
    try: os.unlink(pf)
    except OSError: pass
    change(lambda s: s.__setitem__("active", sorted(set(s["active"]) - {u})))
def start_real(u):
    stop_real(u)
    cmd = read_exec_start(u)
    if not cmd:
        sys.stderr.write(f"systemctl shim: no ExecStart= in {u}\n")
        sys.exit(1)
    argv = [under_root(x) for x in cmd]
    if argv and argv[-1].startswith(f"{R}/etc/gang-a/") and argv[-1].endswith(".json") and os.path.isfile(argv[-1]):
        argv[-1] = prepare_settings(argv[-1], u)
    os.makedirs(f"{R}/var/log", exist_ok=True)
    os.makedirs(f"{R}/run", exist_ok=True)
    os.makedirs(f"{R}/tmp", exist_ok=True)
    env = {
        "PATH": ":".join(f"{R}{d}" for d in ("/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin")),
        "HOME": f"{R}/root",
        "LC_ALL": "C.UTF-8",
        "BUN_TMPDIR": f"{R}/tmp",
        "TMPDIR": f"{R}/tmp",
        "GANG_A_ROOT": R,
    }
    trace_file = os.environ.get("GANG_A_ONT_TRACE", "").strip()
    trace_preload = os.environ.get("GANG_A_ONT_TRACE_PRELOAD", "").strip()
    fn_ro = os.environ.get("GANG_A_ONT_FN_READ_ONLY", "").strip()
    fn_stats = os.environ.get("GANG_A_ONT_FN_STATS", "").strip()
    if u == "gang-a.service" and trace_preload and (trace_file or fn_ro == "1" or fn_stats):
        at = argv.index("--no-env-file") + 1 if "--no-env-file" in argv else 1
        argv[at:at] = ["--preload", trace_preload]
        if trace_file:
            env["GANG_A_ONT_TRACE"] = trace_file
        if fn_ro == "1":
            env["GANG_A_ONT_FN_READ_ONLY"] = "1"
        if fn_stats:
            env["GANG_A_ONT_FN_STATS"] = fn_stats
    log = open(f"{R}/var/log/{u}.log", "wb")
    p = subprocess.Popen(argv, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
    log.close()
    with open(pidfile(u), "w") as fh: fh.write(str(p.pid))
    change(lambda s: (s.__setitem__("active", sorted({*s["active"], u})), s.__setitem__("failed", sorted(set(s["failed"]) - {u}))))
    sys.exit(0)
if verb == "show":
    if "--property=NRestarts" in sys.argv:
        for _ in (rest or [""]):
            print("0")
    sys.exit(0)
if verb == "daemon-reload":
    sys.exit(0)
s = json.load(open(FILE))
if verb == "is-active":
    if unit == BACKUP:
        state = "activating" if running() else "failed" if unit in s["failed"] else "inactive"
    elif unit in REAL_UNITS:
        pf = pidfile(unit)
        state = "active" if pid_alive(read_pid(pf)) else "failed" if (os.path.exists(pf) or unit in s["failed"]) else "inactive"
    else:
        state = "active" if unit in s["active"] else "failed" if unit in s["failed"] else "inactive"
    print(state); sys.exit(0 if state == "active" else 3)
if verb == "is-enabled":
    print("enabled" if unit in s["enabled"] else "disabled"); sys.exit(0 if unit in s["enabled"] else 1)
if verb == "enable": put("enabled", True); verb = "start" if "--now" in sys.argv else "none"
elif verb == "disable": put("enabled", False); verb = "stop" if "--now" in sys.argv else "none"
elif verb == "reset-failed": put("failed", False)
if verb == "stop":
    if unit in REAL_UNITS: stop_real(unit); sys.exit(0)
    put("active", False)
if verb in ("start", "restart"):
    if unit in REAL_UNITS: start_real(unit)
    if unit != BACKUP: put("active", True); sys.exit(0)
    if not running():
        env = {"PATH": ":".join(f"{R}{d}" for d in ("/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin")), "HOME": f"{R}/root", "EVENING": R, "OUTSIDE": "1",
               "AP_BACKUP_CONFIG": f"{R}/etc/agent-platform/backup-academy.json", "AP_BACKUP_SERVICE": BACKUP, "AP_PG_DIR": f"{R}/var/lib/agent-platform/pg",
               "RUNTIME_DIRECTORY": f"{R}/run/ap-pg", "AP_PG_BIN": f"{R}/root/workspace/platforms/lifecycle-platform/scripts/ap-pg"}
        p = subprocess.Popen(["/bin/bash", f"{R}/usr/local/lib/agent-platform/backup-store.sh"], env=env, stdin=subprocess.DEVNULL, stdout=open(f"{R}/var/log/backup.log", "ab"),
                             stderr=subprocess.STDOUT, start_new_session=True)
        with open(RUNS, "w") as fh: fh.write(str(p.pid))
        code = p.wait(); put("failed", code != 0); sys.exit(1 if code else 0)
    while running(): time.sleep(0.05)
    sys.exit(1 if unit in json.load(open(FILE))["failed"] else 0)
'''

TAILSCALE_REAL = r'''#!/usr/bin/python3 -I
import contextlib, fcntl, http.client, http.server, json, os, pathlib, signal, socket, ssl, subprocess, sys, time

R = str(pathlib.Path(__file__).resolve().parents[2])
STATE_DIR = f"{R}/var/lib/tailscale"
SERVE_FILE = f"{STATE_DIR}/serve.json"
FAULT_FILE = f"{STATE_DIR}/fault.json"
CERT_FILE = f"{R}/etc/tailscale-shim/cert.pem"
KEY_FILE = f"{R}/etc/tailscale-shim/key.pem"
HOST_FILE = f"{R}/etc/gang-a/host.json"
PROXY_LOG = f"{R}/var/log/tailscale-proxy.log"
HOP_BY_HOP = {"host", "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers", "transfer-encoding", "upgrade"}

def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return default

def write_json_atomic(path, data):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    tmp = f"{path}.tmp.{os.getpid()}"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=1)
        fh.flush()
        os.fsync(fh.fileno())
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)

@contextlib.contextmanager
def serve_lock():
    os.makedirs(STATE_DIR, mode=0o700, exist_ok=True)
    with open(f"{SERVE_FILE}.lock", "a+") as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        yield

def pidfile(port):
    return f"{R}/run/tailscale-proxy-{port}.pid"

def read_pid(path):
    try:
        return int(open(path, encoding="utf-8").read().strip())
    except (OSError, ValueError):
        return 0

def pid_alive(pid):
    try:
        return pid > 0 and open(f"/proc/{pid}/stat", encoding="utf-8").read().rpartition(")")[2].split()[0] != "Z"
    except OSError:
        return False

def stop_proxy(port):
    pf = pidfile(port)
    pid = read_pid(pf)
    if pid_alive(pid):
        with contextlib.suppress(ProcessLookupError):
            os.kill(pid, signal.SIGTERM)
        for _ in range(100):
            if not pid_alive(pid):
                break
            time.sleep(0.02)
        if pid_alive(pid):
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, signal.SIGKILL)
            for _ in range(50):
                if not pid_alive(pid):
                    break
                time.sleep(0.02)
    with contextlib.suppress(OSError):
        os.unlink(pf)

def log_proxy(entry):
    os.makedirs(os.path.dirname(PROXY_LOG), exist_ok=True)
    with open(PROXY_LOG, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, separators=(",", ":")) + "\n")

def unix_request(sock_path, method, path, headers, body):
    class _UnixConn(http.client.HTTPConnection):
        def connect(self):
            self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            self.sock.settimeout(self.timeout)
            self.sock.connect(sock_path)
    conn = _UnixConn("localhost", timeout=30)
    try:
        conn.request(method, path, body=body, headers=headers)
        resp = conn.getresponse()
        data = resp.read()
        return resp.status, resp.getheaders(), data
    finally:
        conn.close()

def run_proxy_daemon(port, sock_path):
    full_sock = sock_path if sock_path.startswith(R + "/") else R + sock_path
    host_cfg = read_json(HOST_FILE, {})
    first_login = next(iter((host_cfg.get("logins") or {})), "")

    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        def log_message(self, format, *args):
            return
        def _forward(self):
            fault = read_json(FAULT_FILE, {})
            length = int(self.headers.get("Content-Length") or "0")
            body = self.rfile.read(length) if length > 0 else None
            incoming_login = self.headers.get("tailscale-user-login")
            out_headers = {}
            for k, v in self.headers.items():
                kl = k.lower()
                if kl in HOP_BY_HOP or kl == "tailscale-user-login":
                    continue
                out_headers[k] = v
            if fault.get("pass_through") and incoming_login is not None:
                out_headers["tailscale-user-login"] = incoming_login
                login_action = "passed_through"
            elif fault.get("inject_login") and first_login:
                out_headers["tailscale-user-login"] = first_login
                login_action = "injected"
            else:
                login_action = "stripped" if incoming_login is not None else "absent"
            if body is not None:
                out_headers["Content-Length"] = str(len(body))
            try:
                status, rheaders, rbody = unix_request(full_sock, self.command, self.path, out_headers, body)
            except (OSError, http.client.HTTPException) as exc:
                log_proxy({"at": time.time(), "port": port, "login_header": login_action, "status": 502, "error": type(exc).__name__})
                msg = b""
                self.send_response(502)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            log_proxy({"at": time.time(), "port": port, "method": self.command, "path": self.path, "login_header": login_action, "status": status})
            self.send_response(status)
            for k, v in rheaders:
                if k.lower() in ("transfer-encoding", "connection", "keep-alive", "content-length"):
                    continue
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(rbody)))
            self.end_headers()
            if self.command != "HEAD" and rbody:
                self.wfile.write(rbody)
        do_GET = do_POST = do_PUT = do_DELETE = do_HEAD = do_OPTIONS = _forward

    class Server(http.server.ThreadingHTTPServer):
        allow_reuse_address = True
        daemon_threads = True

    srv = Server(("127.0.0.1", port), Handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(CERT_FILE, KEY_FILE)
    srv.socket = ctx.wrap_socket(srv.socket, server_side=True)

    stop_event = __import__("threading").Event()
    def _on_term(_signum, _frame):
        stop_event.set()
    signal.signal(signal.SIGTERM, _on_term)
    signal.signal(signal.SIGINT, _on_term)
    t = __import__("threading").Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        while not stop_event.is_set():
            stop_event.wait(0.2)
    finally:
        with contextlib.suppress(OSError):
            srv.shutdown()
        with contextlib.suppress(OSError):
            srv.server_close()

def start_proxy(port, sock_path):
    stop_proxy(port)
    os.makedirs(f"{R}/run", exist_ok=True)
    os.makedirs(os.path.dirname(PROXY_LOG), exist_ok=True)
    log = open(f"{R}/var/log/tailscale-proxy-{port}.log", "wb")
    env = {"PATH": "/usr/bin:/bin", "GANG_A_ROOT": R, "LC_ALL": "C.UTF-8"}
    p = subprocess.Popen(
        [sys.executable, "-I", __file__, "--serve-proxy", str(port), sock_path],
        env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
        close_fds=True, start_new_session=True,
    )
    log.close()
    with open(pidfile(port), "w", encoding="utf-8") as fh:
        fh.write(str(p.pid))
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        if p.poll() is not None:
            sys.stderr.write(f"tailscale shim: proxy exited {p.returncode}\n")
            sys.exit(1)
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                return
        except OSError:
            time.sleep(0.02)
    stop_proxy(port)
    sys.stderr.write(f"tailscale shim: proxy did not listen on 127.0.0.1:{port}\n")
    sys.exit(1)

def main():
    args = sys.argv[1:]
    if len(args) == 3 and args[0] == "--serve-proxy":
        run_proxy_daemon(int(args[1]), args[2])
        return
    if args == ["status", "--json"]:
        fault = read_json(FAULT_FILE, {})
        tags = fault["tags"] if "tags" in fault else ["tag:invented"]
        print(json.dumps({"Self": {"Tags": tags, "TailscaleIPs": ["100.64.0.10"]}, "Peer": {}, "User": {}}))
        return
    if args == ["debug", "netmap"]:
        sys.stderr.write("debug netmap unavailable on test host\n")
        sys.exit(1)
    if args == ["serve", "status", "--json"]:
        with serve_lock():
            print(json.dumps(read_json(SERVE_FILE, {"TCP": {}, "Web": {}, "AllowFunnel": {}})))
        return
    if args and args[0] == "serve":
        if "reset" in args or "funnel" in args:
            sys.stderr.write("tailscale shim: reset/funnel refused\n")
            sys.exit(2)
        port_s = next((a.split("=", 1)[1] for a in args if a.startswith("--https=")), "")
        if not port_s.isdigit():
            sys.stderr.write(f"tailscale shim: bad serve args: {args}\n")
            sys.exit(2)
        port = int(port_s)
        target = args[-1]
        address = read_json(HOST_FILE, {}).get("address", "gang-a.tailnet.invalid")
        fault = read_json(FAULT_FILE, {})
        if target == "off":
            stop_proxy(port)
            with serve_lock():
                serve = read_json(SERVE_FILE, {"TCP": {}, "Web": {}, "AllowFunnel": {}})
                for member in ("TCP", "Web", "AllowFunnel"):
                    serve[member] = {k: v for k, v in (serve.get(member) or {}).items() if k != port_s and not k.endswith(f":{port_s}")}
                write_json_atomic(SERVE_FILE, serve)
            return
        if not target.startswith("unix:"):
            sys.stderr.write(f"tailscale shim: unsupported target {target}\n")
            sys.exit(2)
        sock_path = target.removeprefix("unix:")
        with serve_lock():
            serve = read_json(SERVE_FILE, {"TCP": {}, "Web": {}, "AllowFunnel": {}})
            for member in ("TCP", "Web", "AllowFunnel"):
                serve.setdefault(member, {})
            if fault.get("race_other_port"):
                rp = str(fault["race_other_port"])
                serve["TCP"][rp] = {"HTTPS": True}
                serve["Web"][f"other.tailnet.invalid:{rp}"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:9"}}}
            if fault.get("race_same_port_overwrite"):
                serve["TCP"][port_s] = {"HTTPS": True}
                serve["Web"][f"{address}:{port_s}"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:9999"}}}
            for member in ("TCP", "Web", "AllowFunnel"):
                serve[member] = {k: v for k, v in (serve.get(member) or {}).items() if k != port_s and not k.endswith(f":{port_s}")}
            serve["TCP"][port_s] = {"HTTPS": True}
            serve["Web"][f"{address}:{port_s}"] = {"Handlers": {"/": {"Proxy": target}}}
            if fault.get("race_same_port_keep"):
                serve["Web"][f"other.tailnet.invalid:{port_s}"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:9999"}}}
            if fault.get("funnel"):
                serve["AllowFunnel"][f"{address}:{port_s}"] = True
            if fault.get("serve_spoils"):
                serve["Web"].pop(f"{address}:443", None)
            write_json_atomic(SERVE_FILE, serve)
        start_proxy(port, sock_path)
        return
    sys.stderr.write(f"tailscale shim: unsupported args {args}\n")
    sys.exit(2)

if __name__ == "__main__":
    main()
'''

JOURNALCTL_REAL = r'''#!/usr/bin/python3 -I
import os, pathlib, sys
R = str(pathlib.Path(__file__).resolve().parents[2])
args, unit, i = sys.argv[1:], "", 0
while i < len(args):
    if args[i] in ("--unit", "-u") and i + 1 < len(args):
        unit = args[i + 1]; i += 2
    elif args[i].startswith("--unit="):
        unit = args[i].split("=", 1)[1]; i += 1
    else:
        i += 1
path = f"{R}/var/log/{unit}.log" if unit else ""
if path and os.path.isfile(path):
    sys.stdout.buffer.write(open(path, "rb").read())
'''

PC_SHIM_COMMON = r'''
import base64, hashlib, os, pathlib, re, sys
R = str(pathlib.Path(__file__).resolve().parents[2])
def _env_target():
    for rel in ("/etc/agent-platform/edu-ops-print.env", "/etc/agent-platform/edu-ops-pdf.env"):
        p = R + rel
        if not os.path.isfile(p):
            continue
        for line in open(p, encoding="utf-8", errors="replace").read().splitlines():
            s = line.strip()
            if s.startswith(("EDU_OPS_PRINT_PC_TARGET=", "EDU_OPS_PDF_PC_TARGET=")):
                val = s.split("=", 1)[1].strip().strip("'\"")
                if val:
                    return val
    return "invented@pc.invalid"
def _check_ssh_opts(args):
    must = [("-i",), ("-o", "BatchMode=yes"), ("-o", "StrictHostKeyChecking=yes"), ("-o", "IdentitiesOnly=yes"), ("-o", "ConnectTimeout=5"), ("-F", "none")]
    for pair in must:
        if len(pair) == 1:
            if pair[0] not in args:
                sys.stderr.write(f"pc shim: missing {pair[0]}\n"); sys.exit(2)
        elif not any(args[i:i + 2] == list(pair) for i in range(len(args) - 1)):
            sys.stderr.write(f"pc shim: missing {' '.join(pair)}\n"); sys.exit(2)
    if not any(a.startswith("UserKnownHostsFile=") for a in args):
        sys.stderr.write("pc shim: missing UserKnownHostsFile\n"); sys.exit(2)
def _pc_local_dir(base, leaf):
    if base is None:
        return f"{R}/pc/home/{leaf}"
    norm = base.replace("\\", "/").strip("/")
    key = hashlib.sha256(norm.encode()).hexdigest()[:12]
    return f"{R}/pc/custom/{key}/{leaf}"
'''

SSH_REAL = "#!/usr/bin/python3 -I\n" + PC_SHIM_COMMON + r'''
args = sys.argv[1:]
_check_ssh_opts(args)
if "-T" not in args:
    sys.stderr.write("ssh shim: missing -T\n"); sys.exit(2)
idx = args.index("-T") + 1
if idx + 1 >= len(args):
    sys.stderr.write("ssh shim: missing target/command\n"); sys.exit(2)
target, cmd = args[idx], args[idx + 1]
if target != _env_target():
    sys.stderr.write("ssh shim: unexpected target\n"); sys.exit(255)
prefix = "powershell -NoProfile -NonInteractive -EncodedCommand "
if not cmd.startswith(prefix):
    sys.stderr.write("ssh shim: unexpected command\n"); sys.exit(2)
ps = base64.b64decode(cmd[len(prefix):]).decode("utf-16-le")
m_home = re.search(r"\$d=Join-Path \$HOME '([^']+)'", ps)
m_custom = re.search(r"\$d=Join-Path '([^']+)' '([^']+)'", ps)
if m_home:
    base, rel = None, m_home[1]
elif m_custom:
    base, rel = m_custom[1].replace("''", "'"), m_custom[2]
else:
    sys.stderr.write("ssh shim: unrecognized script\n"); sys.exit(2)
local_dir = _pc_local_dir(base, rel)
if "'CREATED'" in ps:
    if os.path.exists(local_dir):
        sys.exit(1)
    os.makedirs(local_dir, exist_ok=False)
    print("CREATED")
elif "Get-FileHash" in ps:
    if not os.path.isdir(local_dir):
        sys.exit(1)
    for name in sorted(os.listdir(local_dir)):
        path = os.path.join(local_dir, name)
        if not os.path.isfile(path):
            continue
        data = pathlib.Path(path).read_bytes()
        print(f"H:{name}|{len(data)}|{hashlib.sha256(data).hexdigest()}")
    print("END")
else:
    sys.stderr.write("ssh shim: unsupported script\n"); sys.exit(2)
'''

SCP_REAL = "#!/usr/bin/python3 -I\n" + PC_SHIM_COMMON + r'''
args = sys.argv[1:]
_check_ssh_opts(args)
if "-q" not in args:
    sys.stderr.write("scp shim: missing -q\n"); sys.exit(2)
q_idx = args.index("-q")
sources, dest = args[q_idx + 1:-1], args[-1]
target, _, remote = dest.partition(":")
if target != _env_target():
    sys.stderr.write("scp shim: unexpected target\n"); sys.exit(255)
remote = remote.rstrip("/")
if remote.startswith("gang-a-lists/"):
    base, rel = None, remote
else:
    base, sep, leaf = remote.partition("/gang-a-lists/")
    if not sep:
        sys.stderr.write("scp shim: bad destination\n"); sys.exit(2)
    rel = f"gang-a-lists/{leaf}"
local_dir = _pc_local_dir(base, rel)
if not os.path.isdir(local_dir):
    sys.exit(1)
for src in sources:
    dst = os.path.join(local_dir, os.path.basename(src))
    if os.path.exists(dst):
        sys.exit(1)
    pathlib.Path(dst).write_bytes(pathlib.Path(src).read_bytes())
'''

# Loaded by every Python of the script and of ap-academy-move: it writes down each change before it is made, and cuts at the one asked for.
HOOK = r'''
import os, sys
def _arm():
    R = os.path.abspath(__file__).removesuffix("/usr/lib/evening/sitecustomize.py")
    prog = next((os.path.basename(x) for x in sys.orig_argv[1:] if not x.startswith("-")), "")
    if prog not in ("gang-a-install", "ap-academy-move", "ap-academy-rehearse"): return
    import json, re, time
    busy = []
    def short(x):
        x = os.fsdecode(x) if isinstance(x, (str, bytes, os.PathLike)) else str(x)
        x = re.sub(r"\d{8}T\d{6}Z(-\d+)?", "<UTC>", x.replace(R, ""))
        return re.sub(r"(rehearse[-_][a-z_-]*|ap-academy-rehearse-|rule-)[a-z0-9_]+", r"\1*", x)
    def hook(event, args):
        if busy or event not in ("os.rename", "os.remove", "os.symlink", "os.mkdir", "shutil.rmtree", "subprocess.Popen"): return
        busy.append(1)
        try:
            if event == "subprocess.Popen":
                argv = [os.fspath(x) for x in args[1]]; argv = argv[3:] if argv[0] == sys.executable else argv
                if os.path.basename(argv[0]) == "bash": argv = argv[1:]
                words = [short(os.path.basename(argv[0])), *[short(x) for x in argv[1:]]]
                if words[0] == "ont" and "--sql-store" in words: words[1:3] = []
                if words[0] == "docker" and words[1] == "exec": words = ["docker", "exec", next((w for w in words if w in ("psql", "pg_restore", "pg_dump")), "?"), words[-1]]
                what = "run " + " ".join(words[:4])
            else: what = {"os.rename": "rename", "os.remove": "remove", "os.symlink": "link", "os.mkdir": "mkdir", "shutil.rmtree": "rmtree"}[event] + " " + short(args[1] if event in ("os.rename", "os.symlink") else args[0])
            fd = os.open(f"{R}/trace", os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
            os.write(fd, f"{time.time():.3f}\t{prog}\t{what}\n".encode()); os.close(fd)
            try: cut = json.load(open(f"{R}/cut.json"))
            except OSError: return
            if cut["prog"] != prog or not re.search(cut["what"], what): return
            seen = sum(re.search(cut["what"], line.rstrip("\n").split("\t")[2]) is not None for line in open(f"{R}/trace") if line.split("\t")[1] == prog)
            if seen != cut["nth"]: return
            os.unlink(f"{R}/cut.json")
            if os.fork() == 0:
                time.sleep(cut.get("delay", 0)); me, quiet = os.getpid(), 0
                while quiet < 2:
                    found = 0
                    for pid in filter(str.isdigit, os.listdir("/proc")):
                        if int(pid) == me: continue
                        try: env = open(f"/proc/{pid}/environ", "rb").read()
                        except OSError: continue
                        if R.encode() + b"/" not in env + b"/" or (b"OUTSIDE=1" in env and not cut["boot"]): continue
                        try: os.kill(int(pid), 9); found = 1
                        except OSError: pass
                    quiet = 0 if found else quiet + 1; time.sleep(0.02)
                open(f"{R}/was-cut", "w").close(); os._exit(0)
            if not cut.get("delay"):
                while True: time.sleep(1)
        finally: busy.clear()
    sys.addaudithook(hook)
    if prog == "gang-a-install" and os.path.isfile(f"{R}/etc/tailscale-shim/cert.pem"):
        import socket as _socket
        try:
            _addr = json.load(open(f"{R}/etc/gang-a/host.json", encoding="utf-8")).get("address")
        except (OSError, ValueError):
            _addr = None
        if isinstance(_addr, str) and _addr:
            _real_getaddrinfo = _socket.getaddrinfo
            def _evening_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
                if host == _addr:
                    return _real_getaddrinfo("127.0.0.1", port, family, type, proto, flags)
                return _real_getaddrinfo(host, port, family, type, proto, flags)
            _socket.getaddrinfo = _evening_getaddrinfo
_arm()
'''

EDU_OPS_SHIM = r'''#!/usr/bin/python3 -I
"""Stand-in edu-ops launcher for real_rehearsal: enforces <root>/rehearsal-fake/held (LMS account lock, 45 s wait ->
owner_account_busy exit 3) and <root>/rehearsal-fake/slow-print (delays `print apply`, logging begin/end to
<root>/var/log/slow-print.jsonl), then execs house-fake-ops.ts.

Lock delegation rule matches modules/academy-workbench/tools/edu-ops/src/delegate.ts:28-36, 54-62, 498, 512.
Wait duration (45 s) matches modules/academy-workbench/tools/edu-ops/src/runner.ts:20-22.
Busy JSON shape and exit code 3 match modules/gang-a/contract/recordings/invented.json:5
(and modules/academy-workbench/tools/edu-ops/src/runner.ts:248-256, types.ts:74-86).
"""
import datetime as dt
import json
import os
import pathlib
import re
import sys
import time

R = str(pathlib.Path(__file__).resolve().parents[1])
LOCK_WAIT_SECONDS = 45.0
BUSY_ANSWER = {
    "ok": False,
    "status": "unavailable",
    "schemaVersion": "academy.edu-ops/4",
    "exitCode": 3,
    "causeClass": "system_error",
    "reasonCode": "owner_account_busy",
    "checked": ["/var/lib/academy-read/native-academy-account.lock"],
    "nextAction": "Canonical account lock timed out after waiting; retry once the active LMS worker finishes.",
}
HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
ROOT_LOCAL_COMMANDS = {"help", "pdf", "print"}
TWO_WORD_COMMANDS = {"item-bank", "dailyrecord", "clinic", "studyreport", "alimtalk", "exam", "cism", "pdf", "print", "report", "student"}


def utc_iso():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def command_words(argv):
    words = [a for a in argv if not a.startswith("-")]
    first = words[0] if len(words) > 0 else ""
    second = words[1] if len(words) > 1 else ""
    if first == "paper" and second in {"pools", "search", "set"}:
        return f"paper {second}"
    if first in TWO_WORD_COMMANDS:
        return f"{first} {second}" if second else first
    return first


def flag_value(argv, name):
    prefix = f"{name}="
    for i, a in enumerate(argv):
        if a.startswith(prefix):
            return a[len(prefix):]
        if a == name and i + 1 < len(argv):
            return argv[i + 1]
    return ""


def needs_account_lock(argv):
    if not argv:
        return False
    if any(a in ("--help", "-h", "--version", "-V") for a in argv):
        return False
    cmd = argv[0]
    sub = argv[1] if len(argv) > 1 else ""
    if cmd in ROOT_LOCAL_COMMANDS:
        return False
    if cmd == "lesson" and sub == "apply":
        return False
    if cmd == "dailyrecord" and sub == "check":
        return False
    if cmd == "alimtalk" and sub in ("plan", "send") and any(a == "--report-input" or a.startswith("--report-input=") for a in argv):
        return False
    if cmd == "item-bank" and sub == "text":
        return False
    if cmd == "item-bank" and sub == "find" and "--fill" not in argv:
        return False
    return True


def append_jsonl(path, entry):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = (json.dumps(entry, separators=(",", ":")) + "\n").encode("utf-8")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    try:
        os.write(fd, data)
        os.fsync(fd)
    finally:
        os.close(fd)


def extract_plan_sha(argv):
    approve = flag_value(argv, "--approve")
    if HEX64_RE.fullmatch(approve):
        return approve
    plan_path = flag_value(argv, "--plan")
    if plan_path and os.path.isfile(plan_path):
        try:
            doc = json.load(open(plan_path, encoding="utf-8"))
            sha = doc.get("planSha256", "") if isinstance(doc, dict) else ""
            if isinstance(sha, str) and HEX64_RE.fullmatch(sha):
                return sha
        except (OSError, ValueError):
            pass
    return ""


def main():
    args = sys.argv[1:]
    cmd = command_words(args)
    held_file = f"{R}/rehearsal-fake/held"
    slow_print_file = f"{R}/rehearsal-fake/slow-print"
    slow_log = f"{R}/var/log/slow-print.jsonl"
    call_log = os.environ.get("GANG_A_CALL_LOG") or f"{R}/var/log/edu-ops-calls.jsonl"

    if needs_account_lock(args) and os.path.exists(held_file):
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while os.path.exists(held_file) and time.monotonic() < deadline:
            time.sleep(min(0.1, max(0.01, deadline - time.monotonic())))
        if os.path.exists(held_file):
            approve_sha = flag_value(args, "--approve")
            if not HEX64_RE.fullmatch(approve_sha):
                approve_sha = ""
            append_jsonl(call_log, {
                "at": utc_iso(),
                "command": cmd,
                "approve_sha": approve_sha,
                "plan_sha": "",
                "exit": 3,
                "is_effect": False,
                "reason": "owner_account_busy",
            })
            sys.stdout.write(json.dumps(BUSY_ANSWER, separators=(",", ":")) + "\n")
            sys.stdout.flush()
            sys.exit(3)

    if cmd == "print apply" and os.path.isfile(slow_print_file):
        try:
            secs = float(open(slow_print_file, encoding="utf-8").read().strip() or "0")
        except (OSError, ValueError):
            secs = 0.0
        if secs > 0:
            plan_sha = extract_plan_sha(args)
            append_jsonl(slow_log, {"at": utc_iso(), "event": "begin", "command": cmd, "plan_sha": plan_sha, "pid": os.getpid(), "seconds": secs})
            end_at = time.monotonic() + secs
            while time.monotonic() < end_at:
                time.sleep(max(0.0, end_at - time.monotonic()))
            append_jsonl(slow_log, {"at": utc_iso(), "event": "end", "command": cmd, "plan_sha": plan_sha, "pid": os.getpid(), "seconds": secs})

    bun = f"{R}/usr/local/bin/bun"
    target = f"{R}/repo/modules/gang-a/rehearsal/house-fake-ops.ts"
    os.execv(bun, [bun, target, *args])


if __name__ == "__main__":
    main()
'''

INSTALL_WORKER = r"""#!/usr/bin/env bash
# Invented: a release of edu-ops that answers. The real script writes to /opt of its machine.
set -euo pipefail
root=$(cd "$(dirname "$0")/../../../../../.." && pwd); repo=$root/repo
base=${EDU_OPS_WORKER_BASE:-$root/opt/edu-ops}; front=${EDU_OPS_FRONT_BIN:-$root/usr/local/bin/edu-ops}
commit=$(git -C "$repo" rev-parse HEAD); name=${commit:0:12}-$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$base/releases/$name"; printf '{"sourceCommit":"%s"}\n' "$commit" > "$base/releases/$name/provenance.json"
ln -sfn "releases/$name" "$base/current.next"; mv -Tf "$base/current.next" "$base/current"
if [ -f "$root/rehearsal-fake/edu-ops" ]; then
cat > "$front.new" <<EOF
#!/bin/sh
if [ "\${1:-}" = --version ]; then
  cat "$base/current/provenance.json"
elif [ "\${1:-}" = sync ]; then
  mkdir -p "$root/var/log"; printf '{"command":"sync","exit":0,"is_effect":false}\n' >> "$root/var/log/edu-ops-calls.jsonl"
else
  export GANG_A_FAKE_DIR="$root/rehearsal-fake/lms-world"
  export GANG_A_FAKE="ok"
  export GANG_A_CALL_LOG="$root/var/log/edu-ops-calls.jsonl"
  mkdir -p "$root/var/log" "$root/rehearsal-fake/lms-world"
  if [ -f "$root/rehearsal-fake/edu-ops-shim.py" ]; then
    exec /usr/bin/python3 -I "$root/rehearsal-fake/edu-ops-shim.py" "\$@"
  else
    exec "$root/usr/local/bin/bun" "$root/repo/modules/gang-a/rehearsal/house-fake-ops.ts" "\$@"
  fi
fi
EOF
else
cat > "$front.new" <<EOF
#!/bin/sh
if [ "\${1:-}" = --version ]; then
  cat "$base/current/provenance.json"
else
  /usr/bin/python3 -c 'import json,sys,time; open(sys.argv[1],"a").write(json.dumps({"at":time.time(),"argv":sys.argv[2:]})+"\n")' "$root/var/log/edu-ops-calls.jsonl" "\$@" 2>/dev/null || true
fi
EOF
fi
chmod 755 "$front.new"; mv -f "$front.new" "$front"
"""

SYSTEMD_RUN = r'''#!/usr/bin/python3 -I
import json, os, pathlib, shutil, subprocess, sys
R = str(pathlib.Path(__file__).resolve().parents[2])
o = dict(a[2:].split("=", 1) for a in sys.argv if a.startswith(("--part=", "--out=", "--from=", "--days=", "--pupils=")))
if o["part"] == "1":
    out = f"{R}{o['out']}"
    p = subprocess.run([f"{R}/usr/local/bin/bun", "--no-env-file", f"{R}/opt/gang-a/current/modules/gang-a/copy/run.ts", "make",
                        f"--from={R}{o['from']}", f"--days={R}{o['days']}", f"--pupils={R}{o['pupils']}",
                        f"--out={out}/made", "--provenance=trial", f"--commit={'1' * 40}"],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env={**os.environ})
    if p.returncode != 0:
        lines = [line for line in (p.stderr or p.stdout).splitlines() if line.strip()]
        if lines:
            sys.stderr.write(lines[-1] + "\n")
        sys.exit(p.returncode)
    shutil.copyfile(f"{out}/made/sqlite/academy_memory.sqlite", f"{out}/academy_memory.sqlite")
print(json.dumps({"name": f"part {o['part']}", "value": 0, "limit": 0, "ok": True, "engine": "sqlite"}))
'''

SYSTEMD_RUN_REAL = r'''#!/usr/bin/python3 -I
import os, pathlib, sys
R = str(pathlib.Path(__file__).resolve().parents[2])
args = sys.argv[1:]
i = 0
flags = {"--wait", "--collect", "--pipe", "--quiet", "--scope", "--pty", "--same-dir", "--no-block", "--no-ask-password"}
with_value = {"--slice", "--property", "-p", "--unit", "-u", "--description", "--working-directory", "--setenv", "--uid", "--gid"}
while i < len(args):
    a = args[i]
    if a == "--":
        i += 1
        break
    if a in flags:
        i += 1
        continue
    if a in with_value:
        i += 2
        continue
    if a.startswith("-"):
        i += 1
        continue
    break
cmd = args[i:]
if not cmd:
    sys.stderr.write("systemd-run shim: missing command\n")
    sys.exit(2)
def under_root(p):
    if not p.startswith("/") or p == R or p.startswith(R + "/"):
        return p
    return R + p
rewritten = [under_root(cmd[0])]
is_part1 = False
has_edu_ops = False
has_ledger = False
for a in cmd[1:]:
    if a == "--part=1":
        is_part1 = True
    if a.startswith("--edu-ops="):
        has_edu_ops = True
    if a.startswith("--ledger="):
        has_ledger = True
    if a.startswith(("--out=", "--from=", "--days=", "--pupils=", "--judge-key=", "--judge1=", "--judge2=", "--edu-ops=", "--ledger=", "--plans=")):
        k, v = a.split("=", 1)
        rewritten.append(f"{k}={under_root(v)}")
    elif a.endswith("/modules/gang-a/rehearsal/main.ts"):
        rewritten.append(under_root(a))
    else:
        rewritten.append(a)
if is_part1:
    if not has_edu_ops:
        rewritten.append(f"--edu-ops={R}/rehearsal-fake/edu-ops")
    if not has_ledger:
        rewritten.append(f"--ledger={R}/rehearsal-fake/ledger")
os.execv(rewritten[0], rewritten)
'''

RCLONE = r'''#!/usr/bin/python3 -I
import fnmatch, hashlib, os, pathlib, shutil, sys
R = str(pathlib.Path(__file__).resolve().parents[2])
at = lambda x: f"{R}/remote/{x.partition(':')[2]}" if ":" in x else x
args = sys.argv[1:]
verb = args[0]
if verb == "copyto":
    src, dst = at(args[1]), at(args[2])
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)
elif verb == "lsf":
    fmt, include, target, i = "", None, None, 1
    while i < len(args):
        if args[i] == "--format": fmt = args[i + 1]; i += 2
        elif args[i] == "--hash": i += 2
        elif args[i] == "--include": include = args[i + 1]; i += 2
        else: target = args[i]; i += 1
    folder = at(target)
    if not os.path.isdir(folder): sys.exit(0)
    for n in sorted(os.listdir(folder)):
        if include and not fnmatch.fnmatch(n, include): continue
        if fmt == "hsp":
            d = open(f"{folder}/{n}", "rb").read()
            print(f"{hashlib.md5(d).hexdigest()};{len(d)};{n}")
        else:
            print(n)
else:
    sys.exit(9)
'''


def sh(*argv, **more):
    p = subprocess.run([str(a) for a in argv], capture_output=True, check=False, **more)
    if p.returncode != 0:
        raise AssertionError((argv[:6], p.returncode, p.stdout[-1500:].decode("utf-8", "replace"), p.stderr[-1500:].decode("utf-8", "replace")))
    return p.stdout


def _iter_source_files(src_root):
    src_root = pathlib.Path(src_root)
    if (src_root / ".git").exists():
        files = sh("git", "-C", src_root, "ls-files", "-z", "--", *REPO_TREE_PATHS).decode()
        return [name for name in filter(None, files.split("\0")) if os.path.lexists(src_root / name) and ((src_root / name).is_file() or (src_root / name).is_symlink())]
    found = []
    for entry in REPO_TREE_PATHS:
        target = src_root / entry
        if target.is_symlink() or target.is_file():
            found.append(entry)
        elif target.is_dir():
            for folder, dirs, files in os.walk(target):
                dirs[:] = sorted(d for d in dirs if d not in (".git", "node_modules") and not os.path.islink(os.path.join(folder, d)))
                for name in sorted(files):
                    full = os.path.join(folder, name)
                    if os.path.isfile(full) or os.path.islink(full):
                        found.append(os.path.relpath(full, src_root))
    return sorted(dict.fromkeys(found))


def _copy_tree_file(src, dst):
    dst = pathlib.Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.is_symlink() or dst.exists():
        dst.unlink()
    if os.path.islink(src):
        os.symlink(os.readlink(src), dst)
    else:
        shutil.copy2(src, dst)


def digest(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


class Host:
    """One host. `new` makes it with the store of version 6; `copy` makes the same one again elsewhere, with its server started."""

    def __init__(self, root):
        self.root = root

    def p(self, path):
        return self.root + path

    def write(self, path, data, mode=0o600):
        where = pathlib.Path(self.p(path))
        where.parent.mkdir(parents=True, exist_ok=True)
        where.write_bytes(data if isinstance(data, bytes) else (data if isinstance(data, str) else json.dumps(data)).encode())
        where.chmod(mode)

    def json(self, path, otherwise=None):
        try:
            return json.loads(pathlib.Path(self.p(path)).read_bytes())
        except (OSError, ValueError):
            return otherwise

    def there(self, path):
        return os.path.lexists(self.p(path))

    @staticmethod
    def place():
        """Short, for the path of a socket has 107 bytes; and always as long as any other, for the terminal's own path is replaced."""
        root = tempfile.mkdtemp(prefix="e-", dir="/tmp")
        assert len(root) == 15, root
        return root

    # ---- how it is made --------------------------------------------------------------------------------------------------

    @classmethod
    def new(cls, large=False, returned=True, real_rehearsal=False, source=None):
        """`large`: with about the rows of the real store (evening_large.ts), and a server that syncs, for a measurement of time.
        `returned`: make version 6 via `back --version-6` with its corrected.json; False builds a fresh engine store with no corrected.json.
        `real_rehearsal`: install SYSTEMD_RUN_REAL so `gang-a-install rehearse` executes the real modules/gang-a/rehearsal/main.ts.
        `source`: optional directory whose tree populates the initial commit of /repo (default: this worktree)."""
        me = cls(cls.place())
        for d in ("/etc/agent-platform", "/etc/gang-a", "/etc/systemd/system", "/usr/bin", "/usr/local/bin", "/usr/local/sbin", "/usr/lib/evening", "/usr/local/lib/agent-platform", "/var/lib", "/var/log",
                  "/run", "/tmp", "/var/tmp", "/opt", "/pack", "/root/workspace/work/edu-lessons", f"{STORE}/backup", KEEP, "/binaries/release", "/remote", "/var/lib/academy-read/edu-ops"):
            os.makedirs(me.p(d))
        os.chmod(me.p(STORE), 0o700)
        os.chmod(me.p(KEEP), 0o700)
        me.write("/evening.json", {"server": [] if large else ["-c", "fsync=off"], "tool": f"modules/gang-a/copy/invented/{'large' if large else 'run'}.ts"})
        sh("tar", "-xJf", PACK, "-C", me.p("/pack"))
        # PostgreSQL finds its share directory from its own path, but only in the layout it was built for.
        for source_dir, to in (("17", "usr/lib/postgresql"), ("share", "usr/share/postgresql"), ("lib", "")):
            os.makedirs(me.p(f"/pg/{to}"), exist_ok=True)
            os.rename(me.p(f"/pack/pg/{source_dir}"), me.p(f"/pg/{to}/17" if to else "/pg/lib"))
        shutil.copytree(me.p("/pack/lifecycle"), me.p(LIFECYCLE))
        os.symlink("/proc", me.p("/proc"))
        os.symlink("usr/bin", me.p("/bin"))
        os.symlink("usr/local/bin/ont", me.p("/nt"))
        me.programs(real_rehearsal=real_rehearsal)
        me.server_files()
        me.repository(source=source)
        if real_rehearsal:
            me.setup_real_rehearsal_fakes()
            me.setup_real_rehearsal_pc()
        me.settings(real_rehearsal=real_rehearsal)
        if real_rehearsal:
            me.setup_real_rehearsal_tailscale()
        me.start_server(first=True)
        me.store(large, returned=returned)
        return me

    def programs(self, real_rehearsal=False):
        shims = {"docker": DOCKER, "systemctl": SYSTEMCTL_REAL if real_rehearsal else SYSTEMCTL, "systemd-run": SYSTEMD_RUN_REAL if real_rehearsal else SYSTEMD_RUN, "rclone": RCLONE, "systemd-analyze": "#!/bin/sh\n",
                 "journalctl": JOURNALCTL_REAL if real_rehearsal else "#!/bin/sh\n",
                 "tailscale": TAILSCALE_REAL if real_rehearsal else "#!/bin/sh\necho '{\"Self\":{\"Tags\":[\"tag:invented\"]}}'\n",
                 **({"ssh": SSH_REAL, "scp": SCP_REAL} if real_rehearsal else {})}
        for n in os.listdir("/usr/bin"):
            if n not in shims:
                os.symlink(f"/usr/bin/{n}", self.p(f"/usr/bin/{n}"))
        for n, text in shims.items():
            self.write(f"/usr/bin/{n}", text, 0o755)
        self.write("/usr/lib/evening/sitecustomize.py", HOOK)
        here = 'R=$(cd "$(dirname "$0")/../../.." && pwd)\n'
        self.write("/usr/local/sbin/python3", "#!/bin/sh\n" + here + f"""export AP_MOVE_CONFIG="$R/etc/agent-platform/backup-academy.json" AP_MOVE_DIR="$R/var/lib/agent-platform/academy-move"
export AP_MOVE_SCRIPT="$R/usr/local/lib/agent-platform/backup-store.sh" AP_MOVE_TOOL="$R{LIFECYCLE}/scripts/ap-pg" PYTHONPATH="$R/usr/lib/evening" EVENING="$R"
export AP_PG_DIR="${{AP_PG_DIR:-$R{PG_DIR}}}" RUNTIME_DIRECTORY="${{RUNTIME_DIRECTORY:-$R{RUN_PG}}}"
exec /usr/bin/python3 "$@"
""", 0o755)
        # `ont get` alone is not the engine's here: the store of the work, where his words stand, is not on the PC.
        word = {"result": {"objects": [{"head": "r1", "observations": [{"revision": "r1", "fields": {k: {"kind": "value", "value": v} for k, v in (("status", "current"), ("words_verified", True), ("kind", "answer"), ("said_at", "2026-12-20T12:00:00Z"),
            ("words", "7판을 받아들인다\n화면을 켠다\n오늘 바꾼다\n되돌린다\n옛 저장소를 지운다\n6판으로 되돌린다"))}}]}]}}
        self.write("/usr/local/bin/ont", f"""#!/bin/sh
[ "$1" != get ] || {{ cat >/dev/null; printf '%s\\n' '{json.dumps(word)}'; exit 0; }}
case "${{2:-}}" in */s//*) of=$1 root=${{2%%/s//*}}; shift 2; set -- "$of" "$root{STORE}" "$@" ;; esac
exec {os.path.realpath(shutil.which("ont"))} "$@"
""", 0o755)
        bun_rewrite = ""
        if real_rehearsal:
            bun_rewrite = """if [ "${#args[@]}" -ge 4 ] && [[ "${args[1]:-}" == */modules/gang-a/runner/main.ts ]] && [ "${args[2]:-}" = "$R/etc/gang-a/runner.json" ] && [ "${args[3]:-}" = --first ]; then
  args[2]=$(/usr/bin/python3 -I -c '
import json, os, sys
R, src = sys.argv[1], sys.argv[2]
KEYS = ("ont", "store", "runner_says", "presses", "socket", "state", "page", "journal", "runner", "plans", "edu_ops", "drive_upload")
data = json.load(open(src, encoding="utf-8"))
for k in KEYS:
    if k in data and isinstance(data[k], str) and data[k].startswith("/") and not (data[k] == R or data[k].startswith(R + "/")):
        data[k] = R + data[k]
dst = f"{R}/run/evening-gang-a-runner-first.json"
os.makedirs(os.path.dirname(dst), exist_ok=True)
tmp = dst + ".tmp"
with open(tmp, "w", encoding="utf-8") as fh:
    json.dump(data, fh, indent=1)
os.chmod(tmp, 0o600)
os.replace(tmp, dst)
print(dst)
' "$R" "${args[2]}")
fi
"""
        self.write("/usr/local/bin/bun", "#!/bin/bash\n" + here + f"""export BUN_INSTALL_CACHE_DIR={os.environ.get("BUN_INSTALL_CACHE_DIR", "/nonexistent")} HOME="$R/root" GANG_A_ROOT="$R" BUN_TMPDIR="${{TMPDIR:-$R/tmp}}"
args=("$@")
case "${{args[1]:-}}" in */copy/run.ts) args[1]=${{args[1]%/modules/gang-a/copy/run.ts}}/$(sed 's/.*"tool": "\\([^"]*\\)".*/\\1/' "$R/evening.json") ;; esac
{bun_rewrite}exec {os.path.realpath(shutil.which("bun"))} "${{args[@]}}"
""", 0o755)
        shutil.copy(self.p("/pack/bin/ont-pg-corpus"), self.p("/usr/local/bin/ont-pg-corpus"))
        # Each path that is compiled in, by one of the same length that begins with the root: `ont` above puts the place of the store for it, and /nt is a link to that `ont`.
        # The compiler puts the last two letters of such a path into its code, so they stay as they are.
        mine = f"{self.root}/s".encode()
        path = mine + b"/" * (len(DEFAULT_STORE) - len(mine) - len(b"academy")) + b"academy"
        for source, to in (("before", "/usr/local/bin"), ("new", "/binaries/release")):
            for n in ("edu", "edu-academy-memory"):
                data = pathlib.Path(self.p(f"/pack/{source}/{n}")).read_bytes()
                assert {data.count(DEFAULT_STORE), data.count(DEFAULT_ENGINE)} == {int(n != "edu")}, n
                self.write(f"{to}/{n}", data.replace(DEFAULT_STORE, path).replace(DEFAULT_ENGINE, f"{self.root}/nt".encode()), 0o755)

    def server_files(self):
        self.write("/pg/me.c", ME_C)
        sh("cc", "-shared", "-fPIC", "-o", self.p("/pg/me.so"), self.p("/pg/me.c"), "-ldl")
        os.makedirs(self.p("/pg/locale"))
        subprocess.run(["localedef", "-i", "en_US", "-f", "UTF-8", self.p("/pg/locale/en_US.utf8")], capture_output=True, check=False)  # warns, and ends with 1
        env = {"PATH": "/usr/bin", "LD_LIBRARY_PATH": self.p("/pg/lib"), "LOCPATH": self.p("/pg/locale"), "LANG": "en_US.utf8", "TZ": "UTC", "LD_PRELOAD": self.p("/pg/me.so")}
        sh(self.p("/pg/usr/lib/postgresql/17/bin/initdb"), "-D", self.p("/pg/first"), "-U", "postgres", "--no-sync", "--auth-local=trust", "--auth-host=trust", env=env)
        conf = pathlib.Path(self.p("/pg/first/postgresql.conf"))
        conf.write_text(re.sub(r"(?m)^#?listen_addresses = .*$", "listen_addresses = ''", conf.read_text()))  # no port: a socket alone

    def setup_real_rehearsal_fakes(self):
        """Invented edu-ops wrapper (contract/fake/edu-ops.ts) and ledger for real_rehearsal part 1."""
        fake_root = self.p("/rehearsal-fake")
        world_dir = os.path.join(fake_root, "world")
        ledger_dir = os.path.join(fake_root, "ledger")
        os.makedirs(world_dir, mode=0o700, exist_ok=True)
        os.makedirs(ledger_dir, mode=0o700, exist_ok=True)
        os.chmod(fake_root, 0o700)
        os.chmod(world_dir, 0o700)
        os.chmod(ledger_dir, 0o700)
        seed_world = {
            "done": [],
            "attempts": [],
            "rows": {
                "900000000001|2027-01-11": {
                    "progress": "",
                    "homework": "",
                    "lessonMemo": "- Invented memo",
                    "attendance": "Y",
                    "dailyTestAssessment": "0",
                    "previousHomeworkAssessment": "-1",
                },
                "900000000001|2027-01-06": {
                    "progress": "",
                    "homework": "",
                    "lessonMemo": "",
                    "attendance": "Y",
                    "dailyTestAssessment": "-1",
                    "previousHomeworkAssessment": "-1",
                },
            },
            "no_row": [],
            "reports": {},
            "messages": [],
            "week": {},
        }
        lms_world_dir = os.path.join(fake_root, "lms-world")
        os.makedirs(lms_world_dir, mode=0o700, exist_ok=True)
        os.chmod(lms_world_dir, 0o700)
        self.write("/rehearsal-fake/world/world.json", seed_world, 0o600)
        self.write("/rehearsal-fake/lms-world/world.json", seed_world, 0o600)
        self.write("/rehearsal-fake/ledger/attempts.jsonl", '{"seed":1}\n', 0o600)
        bun_path = self.p("/usr/local/bin/bun")
        fake_ts = self.p("/repo/modules/gang-a/contract/fake/edu-ops.ts")
        self.write("/rehearsal-fake/edu-ops", f"""#!/usr/bin/env bash
set -euo pipefail
export GANG_A_FAKE_DIR="{world_dir}"
export GANG_A_FAKE="ok"
exec "{bun_path}" "{fake_ts}" "$@"
""", 0o700)
        self.write("/rehearsal-fake/edu-ops-shim.py", EDU_OPS_SHIM, 0o700)

    def setup_real_rehearsal_pc(self):
        """Local-PC stand-in config matching edu-ops-pdf.env with synthetic target and dummy files."""
        self.write("/etc/gang-a-test/id_ed25519", b"invented-not-a-key\n", 0o600)
        self.write("/etc/gang-a-test/known_hosts", b"pc.invalid ssh-ed25519 invented\n", 0o600)
        self.write(
            "/etc/agent-platform/edu-ops-pdf.env",
            f"EDU_OPS_PDF_PC_TARGET=invented@pc.invalid\n"
            f"EDU_OPS_PDF_PC_IDENTITY={self.p('/etc/gang-a-test/id_ed25519')}\n"
            f"EDU_OPS_PDF_PC_KNOWN_HOSTS={self.p('/etc/gang-a-test/known_hosts')}\n",
            0o600,
        )

    def setup_real_rehearsal_tailscale(self):
        """Per-test X.509 cert for host.json's address and seeded serve.json for the real_rehearsal tailscale shim."""
        address = (self.json("/etc/gang-a/host.json") or {}).get("address", "gang-a.tailnet.invalid")
        os.makedirs(self.p("/etc/tailscale-shim"), mode=0o700, exist_ok=True)
        os.makedirs(self.p("/var/lib/tailscale"), mode=0o700, exist_ok=True)
        sh(
            "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
            "-keyout", self.p("/etc/tailscale-shim/key.pem"),
            "-out", self.p("/etc/tailscale-shim/cert.pem"),
            "-days", "365",
            "-subj", f"/CN={address}",
            "-addext", f"subjectAltName=DNS:{address},IP:127.0.0.1",
        )
        os.chmod(self.p("/etc/tailscale-shim/key.pem"), 0o600)
        os.chmod(self.p("/etc/tailscale-shim/cert.pem"), 0o644)
        self.write("/var/lib/tailscale/serve.json", {
            "TCP": {"443": {"HTTPS": True}, "8443": {"HTTPS": True}},
            "Web": {
                f"{address}:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:1"}}},
                f"{address}:8443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:2"}}},
            },
            "AllowFunnel": {f"{address}:8443": True},
        }, 0o600)

    def _apply_repo_replacements(self, src_root):
        large_src = pathlib.Path(src_root) / "scripts/tests/evening_large.ts"
        if not large_src.is_file():
            large_src = REPO / "scripts/tests/evening_large.ts"
        dst_large = pathlib.Path(self.p("/repo/modules/gang-a/copy/invented/large.ts"))
        dst_large.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(large_src, dst_large)
        self.write("/repo/modules/academy-workbench/tools/edu-ops/scripts/install-worker.sh", INSTALL_WORKER, 0o755)
        # The host has books of its own, which the installer puts into the release; here they are the invented ones without their mark.
        for name in ("textbook-structure.json", "textbook-structure-lms.json"):
            books = json.loads((pathlib.Path(REPO) / "modules/academy-workbench/tools/edu-ops/data" / name).read_text(encoding="utf-8"))
            del books["invented"]
            self.write(f"/root/workspace/private/textbook-structure/{name}", json.dumps(books, ensure_ascii=False), 0o600)
        self.write("/repo/crates/edu-academy-memory/README.md", pathlib.Path(self.p("/pack/new/README.md")).read_bytes(), 0o644)

    def repository(self, source=None):
        """A checkout on origin/main whose files are those of `source` (default: this worktree), with the README of the branch of the terminal."""
        src_root = pathlib.Path(source).resolve() if source is not None else REPO
        for name in _iter_source_files(src_root):
            _copy_tree_file(src_root / name, self.p(f"/repo/{name}"))
        self._apply_repo_replacements(src_root)
        git = lambda *argv: sh("git", "-C", self.p("/repo"), "-c", "user.name=invented", "-c", "user.email=invented@invented.invalid", "-c", "commit.gpgsign=false", *argv)  # noqa: E731
        git("init", "-q", "-b", "main")
        git("add", "-A")
        git("commit", "-q", "-m", "invented")
        # The installer of a release from before this repository (the walk over two releases) looks for these titles in the log.
        for n in (364, 365, 367):
            made = git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-p", git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "work").decode().strip(), "-m", f"Merge pull request #{n} from invented").decode().strip()
            git("reset", "-q", "--soft", made)
        sh("git", "init", "-q", "--bare", "-b", "main", self.p("/origin.git"))
        git("remote", "add", "origin", "../origin.git")
        git("push", "-q", "origin", "main")
        self.commit = git("rev-parse", "HEAD").decode().strip()
        self.sign_binaries()

    def replace_repository(self, source=REPO, message="new"):
        """Replace /repo's tracked files with those of `source` (default: REPO), remove files no longer present, apply the same
        replacements, commit, push to origin main, and return the new commit."""
        src_root = pathlib.Path(source).resolve()
        repo_dir = self.p("/repo")
        git = lambda *argv: sh("git", "-C", repo_dir, "-c", "user.name=invented", "-c", "user.email=invented@invented.invalid", "-c", "commit.gpgsign=false", *argv)  # noqa: E731
        tracked = git("ls-files", "-z").decode()
        repo_path = pathlib.Path(repo_dir)
        for name in filter(None, tracked.split("\0")):
            target = repo_path / name
            if target.is_symlink() or target.is_file():
                target.unlink(missing_ok=True)
                parent = target.parent
                while parent != repo_path and parent.exists():
                    try:
                        parent.rmdir()
                    except OSError:
                        break
                    parent = parent.parent
        for name in _iter_source_files(src_root):
            _copy_tree_file(src_root / name, self.p(f"/repo/{name}"))
        self._apply_repo_replacements(src_root)
        git("add", "-A")
        if git("status", "--porcelain"):
            git("commit", "-q", "-m", message)
        git("push", "-q", "origin", "main")
        self.commit = git("rev-parse", "HEAD").decode().strip()
        return self.commit

    def sign_binaries(self):
        commit = sh("git", "-C", self.p("/repo"), "rev-parse", "HEAD").decode().strip()
        self.write("/binaries/provenance.json", {"commit": commit, "sha256": {n: digest(self.p(f"/binaries/release/{n}")) for n in ("edu", "edu-academy-memory")}})

    def install_guard_script(self, gname, before_1139=False):
        """Lay one real pupil-name guard from the unpacked pack into GUARD_DIR with quoted default paths under self.root."""
        folder = "before-1139" if before_1139 else "scripts"
        src_rel = f"{LIFECYCLE}/{folder}/{gname}"
        src = pathlib.Path(self.p(src_rel))
        if not src.is_file():
            raise RuntimeError(f"pack lacks {src_rel}; no fallback to stand-in")
        text = GUARD_PATHS_RE.sub(lambda m: f'"{self.root}{m.group(1)}"', src.read_text(encoding="utf-8"))
        self.write(f"{GUARD_DIR}/{gname}", text, 0o755)

    def settings(self, real_rehearsal=False):
        away = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))) + dt.timedelta(hours=12)
        hour = min(max(away.hour, 4), 22)  # half a day from now, and no window over midnight
        self.write("/etc/machine-id", "0" * 32 + "\n")
        if real_rehearsal:
            for req in GUARD_REQUIRES:
                rel = f"{LIFECYCLE}/scripts/{req}"
                if not pathlib.Path(self.p(rel)).is_file():
                    raise RuntimeError(f"pack lacks {rel}; no fallback to stand-in")
        for gname, garg in GUARD_UNITS:
            if real_rehearsal:
                self.install_guard_script(gname)
            else:
                self.write(f"{GUARD_DIR}/{gname}", GUARD_SCRIPT, 0o755)
            self.write(f"/etc/systemd/system/{gname}.service",
                       f"[Unit]\nDescription=invented {gname}\n\n[Service]\nExecStart=/usr/bin/python3 -I -B {GUARD_DIR}/{gname} {garg}\n", 0o644)
        self.write("/etc/gang-a/host.json", {"machine": "0" * 32, "address": "gang-a.tailnet.invalid", "port": 8444, "logins": {"teacher@tailnet.invalid": "t-1"}, "printers": {"bench": "192.0.2.10"},
                                             "effects": "off", "lesson_hours": [f"{hour:02}:00", f"{hour:02}:30"]})
        self.write("/etc/gang-a/trial.json", {"ok": True, "ended_at": "2026-12-20T11:30:00Z"})
        self.write("/etc/agent-platform/backup-academy.json", {"store": self.p(STORE), "state": self.p("/var/lib/agent-platform/backup-academy"), "remote": "invented:backup", "recipient": self.p("/etc/agent-platform/recipient.gpg")})
        shutil.copy(self.p(f"{LIFECYCLE}/scripts/backup-store.sh"), self.p("/usr/local/lib/agent-platform/backup-store.sh"))
        with open(self.p("/usr/local/lib/agent-platform/backup-store.sh"), "a") as fh:
            fh.write("# as it stood before\n")  # other bytes, so that the step `script` of the move has something to put in place
        self.write("/var/lib/systemd.json", {"active": ["ont-backup-academy.timer"], "enabled": ["ont-backup-academy.timer"], "failed": []})
        self.write("/opt/edu-ops/releases/before-20261201T000000Z/provenance.json", {"sourceCommit": "0" * 40})
        os.symlink("releases/before-20261201T000000Z", self.p("/opt/edu-ops/current"))
        self.write("/usr/local/bin/edu-ops", "#!/bin/sh\n", 0o755)
        with tempfile.TemporaryDirectory(prefix="gpg-", dir="/tmp") as home:
            env = {"PATH": "/usr/bin", "GNUPGHOME": home}
            sh("gpg", "--batch", "--passphrase", "", "--quick-gen-key", "invented@invented.invalid", "default", "default", "never", env=env)
            sh("gpg", "--batch", "--output", self.p("/etc/agent-platform/recipient.gpg"), "--export", env=env)
            os.makedirs(self.p("/drill-key"), mode=0o700, exist_ok=True)
            sh("gpg", "--batch", "--armor", "--output", self.p("/drill-key/secret.asc"), "--export-secret-keys", env=env)
            os.chmod(self.p("/drill-key/secret.asc"), 0o600)
            subprocess.run(["gpgconf", "--kill", "all"], env=env, capture_output=True, check=False)

    def store(self, large, returned=True):
        """The class in a store of version 6 that the engine itself has written: returned by `back` (with corrected.json), or fresh (without)."""
        module = self.p("/repo/modules/gang-a")
        self.tool("bun", "install", "--frozen-lockfile", "--ignore-scripts", "--cwd", module)
        self.write("/tmp/write.ts", f'import {{ writeAll }} from "{module}/copy/invented/sources.ts"; writeAll(process.argv[2]);')
        os.makedirs(self.p("/tmp/class"))
        self.tool("bun", "--no-env-file", *([f"{module}/copy/invented/large.ts", "write"] if large else [self.p("/tmp/write.ts")]), self.p("/tmp/class"))
        if returned:
            where = [f"--from={self.p('/tmp/class')}", f"--days={self.p('/tmp/class/days')}", f"--out={self.p('/tmp/made')}"]
            self.tool("bun", "--no-env-file", f"{module}/copy/run.ts", "make", *where, "--provenance=invented", f"--commit={'1' * 40}")
            self.tool("bun", "--no-env-file", f"{module}/copy/run.ts", "back", f"--store={self.p('/tmp/made/sqlite')}", where[2], "--since=1970-01-01T00:00:00Z", "--version-6")
            shutil.copyfile(self.p(f"/tmp/made/back/academy/{FILE}"), self.p(LIVE))
            shutil.copyfile(self.p("/tmp/made/corrected.json"), self.p(f"{KEEP}/corrected.json"))
            os.chmod(self.p(f"{KEEP}/corrected.json"), 0o600)
        else:
            # Written directly through the engine with `seed-*` request_ids so action_log never matches `copy-[0-9a-f]*/*`.
            self.write("/tmp/seed.ts", f'''import {{ readMemory }} from "{module}/copy/sources.ts";
import {{ oldSteps }} from "{module}/copy/derive.ts";
import {{ Engine, settle }} from "{module}/copy/store.ts";
import {{ V6_PATH }} from "{module}/contract/schema/build.ts";
const m = readMemory(process.argv[2]);
const keys = Object.fromEntries(m.objects.filter((o) => o.type === "student").map((o) => [o.key, o.key]));
const t = Engine.open(process.argv[3], V6_PATH);
const actions = oldSteps(m, keys).flatMap((s) => s.actions).map((a, i) => ({{ ...a, request_id: String(i + 1) }}));
for (let i = 0; i < actions.length; i += 64) {{
  const r = t.batch({{ request_id: `seed-${{i}}`, actions: actions.slice(i, i + 64) }});
  if (!r.ok) throw new Error(r.code);
}}
settle(t.dir);
''')
            self.tool("bun", "--no-env-file", self.p("/tmp/seed.ts"), self.p("/tmp/class/academy_memory.sqlite"), self.p("/tmp/fresh"))
            shutil.copyfile(self.p(f"/tmp/fresh/{FILE}"), self.p(LIVE))
        os.chmod(self.p(LIVE), 0o600)
        self.write(f"{STORE}/roles.json", {"principals": {"uid:0": ["academy"]}})
        self.tool("ont", "--sql-store", self.p(STORE), "schema", "install", self.p("/repo/ontology/academy-read.schema.json"))
        os.rename(self.p("/tmp/class/edu-ops-cache.sqlite"), self.p("/var/lib/academy-read/edu-ops/edu-ops-cache.sqlite"))
        os.rename(self.p("/tmp/class/readings.json"), self.p(f"{KEEP}/readings.json"))
        for n in ("days", "STATE.md"):
            os.rename(self.p(f"/tmp/class/{n}"), self.p(f"/root/workspace/work/edu-lessons/{n}"))
        shutil.rmtree(self.p("/tmp"))
        os.makedirs(self.p("/tmp"))
        self.tool("systemctl", "start", "ont-backup-academy.service")

    # ---- the server ------------------------------------------------------------------------------------------------------

    @property
    def env(self):
        """As the units and the terminal have it."""
        return {"PATH": ":".join(self.p(d) for d in ("/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin")), "HOME": self.p("/root"), "ONT_ROLE": "academy", "LC_ALL": "C.UTF-8"}

    def tool(self, *argv, **more):
        return sh(shutil.which(argv[0], path=self.env["PATH"]) or argv[0], *argv[1:], env=self.env, **more)

    def ap_pg(self, *argv):
        return self.tool("python3", self.p(f"{LIFECYCLE}/scripts/ap-pg"), *argv)

    def start_server(self, first=False):
        """ap-pg.service, as systemd starts it: `prepare`, the container, `roles`."""
        os.makedirs(self.p("/var/lib/agent-platform"), exist_ok=True)
        subprocess.run([self.p("/usr/bin/docker"), "rm", "--force", "ap-pg"], capture_output=True, check=False)
        self.ap_pg("prepare")
        self.tool("docker", "run", "--detach", "--name", "ap-pg", "--volume", f"{self.p(PG_DIR)}/data:/var/lib/postgresql/data", "--volume", f"{self.p(RUN_PG)}/socket:/var/run/postgresql", "pgvector/pgvector", "postgres",
                  "-c", "shared_buffers=128MB")
        self.ap_pg("roles")

    def stop_server(self):
        subprocess.run([self.p("/usr/bin/docker"), "rm", "--force", "ap-pg"], capture_output=True, check=False)

    def databases(self):
        return self.tool("docker", "exec", "-i", "--user", "postgres", "ap-pg", "psql", "-X", "-q", "-At", "-U", "postgres", "-d", "postgres", "-c", "SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY 1").decode().split()

    # ---- the same host once more -----------------------------------------------------------------------------------------

    def copy(self):
        """This one must stand still: its server is stopped. The root is written into files of its own, and the digest of the binary with it."""
        new = Host(self.place())
        new.days = self.days
        os.rmdir(new.root)
        sh("cp", "-a", "--reflink=auto", self.root, new.root)
        old, now, digests = self.root.encode(), new.root.encode(), {}
        texts = []
        for folder, dirs, files in os.walk(new.root):
            if folder in (new.p("/usr/bin"), new.p("/pg"), new.p("/pack"), new.p(f"{PG_DIR}/data"), new.p("/repo/.git"), new.p("/origin.git")):
                dirs.clear()
                continue
            dirs[:] = [d for d in dirs if d != "node_modules"]
            for name in files:
                path = pathlib.Path(folder, name)
                if path.is_symlink() or not (name.endswith((".json", "edu-academy-memory", "edu-ops", "edu-academy-memory.prev"))):
                    continue
                data, st = path.read_bytes(), path.stat()
                if old in data:
                    if data[:4] == b"\x7fELF":
                        digests[hashlib.sha256(data).hexdigest().encode()] = hashlib.sha256(data.replace(old, now)).hexdigest().encode()
                    path.write_bytes(data.replace(old, now))
                    path.chmod(st.st_mode & 0o7777)
                if name.endswith(".json"):
                    texts.append(path)
        for path in texts:
            data, mode = path.read_bytes(), path.stat().st_mode & 0o7777
            changed = data
            for a, b in digests.items():
                changed = changed.replace(a, b)
            if changed != data:
                path.write_bytes(changed)
                path.chmod(mode)
        new.start_server()
        return new

    def gone(self):
        self.end_all()
        shutil.rmtree(self.root, ignore_errors=True)

    def end_all(self):
        mark = self.root.encode()
        for _ in range(3):
            for pid in filter(str.isdigit, os.listdir("/proc")):
                with contextlib.suppress(OSError):
                    if int(pid) != os.getpid() and mark in pathlib.Path(f"/proc/{pid}/environ").read_bytes():
                        os.kill(int(pid), signal.SIGKILL)
            time.sleep(0.02)

    # ---- a verb, a cut, and what the host does by itself afterwards ------------------------------------------------------

    def begin(self, *argv, cut=None):
        """`cut`: {"prog", "what": a pattern, "nth", "delay", "boot"}: SIGKILL for everything of the verb before the change that fits, or
        `delay` seconds after it began; with `boot` for the server, its containers and the backup too."""
        for n in ("trace", "was-cut"):
            pathlib.Path(self.p(f"/{n}")).unlink(missing_ok=True)
        if cut:
            self.write("/cut.json", {"nth": 1, "delay": 0, "boot": False, **cut})
        env = {**self.env, "GANG_A_ROOT": self.root, "GANG_A_REPO": self.p("/repo"), "PYTHONPATH": self.p("/usr/lib/evening")}
        if self.there("/etc/tailscale-shim/cert.pem"):
            env["SSL_CERT_FILE"] = self.p("/etc/tailscale-shim/cert.pem")
        script = self.p(f"{KEEP}/heal/gang-a-install") if argv[0] == "heal" else self.p("/repo/scripts/gang-a-install")
        return subprocess.Popen(["/usr/bin/python3", "-B", script, *argv], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    def run(self, *argv, cut=None):
        """(exit status, last line, {step: line})."""
        p = self.begin(*argv, cut=cut)
        out, err = p.communicate(timeout=900)
        if cut:
            for _ in range(200):  # the one that killed them ends last
                if self.there("/was-cut"):
                    break
                time.sleep(0.02)
        lines = [json.loads(line) for line in out.decode().split("\n") if line.startswith("{")]
        self.said = out.decode() + err.decode()
        return p.returncode, lines[-1] if lines else {}, {line["step"]: line for line in lines if "step" in line}

    def trace(self):
        """[(second, program, change)] of the last verb, each written down before it was made."""
        with open(self.p("/trace"), encoding="utf-8") as fh:
            return [(float(a), b, c) for a, b, c in (line.rstrip("\n").split("\t") for line in fh)]

    def boot(self):
        """The host comes up again: /run and /tmp are empty, the server's unit starts, enabled timers run."""
        self.end_all()
        for d in ("/run", "/tmp"):
            shutil.rmtree(self.p(d), ignore_errors=True)
            os.makedirs(self.p(d))
        for f in os.listdir(self.p("/var/lib/docker")):
            os.unlink(self.p(f"/var/lib/docker/{f}"))
        units = self.json("/var/lib/systemd.json")
        self.write("/var/lib/systemd.json", {**units, "active": units["enabled"]})
        self.start_server()

    def units(self):
        return self.json("/var/lib/systemd.json")

    def heal_comes(self):
        """The timer, when it runs. None when it does not."""
        return self.run("heal", "--this-host") if "gang-a-heal.timer" in self.units()["active"] else None

    # ---- the terminal ----------------------------------------------------------------------------------------------------

    def memory(self, *argv):
        p = subprocess.run([self.p("/usr/local/bin/edu-academy-memory"), *argv], env=self.env, capture_output=True, check=False)
        return p.returncode, p.stdout.decode(), p.stderr.decode()

    days = 0

    def note(self, text, word="vega-star"):
        """One line of his, on a day of its own. True when it was taken."""
        self.days += 1
        day = (dt.date(2026, 6, 1) + dt.timedelta(self.days)).isoformat()
        code, _, err = self.memory("note", word, day, "--provenance", "teacher_confirmed", "--text", text)
        self.refused = err
        return code == 0

    def notes(self):
        """The texts of all notes in the store that lives, as the engine answers."""
        out, more = [], None
        while True:
            asked = {"object_type": "lesson_note", "limit": 200, **({"continuation": more} if more else {})}
            r = json.loads(self.tool("ont", "--sql-store", self.p(STORE), "search", input=json.dumps(asked).encode()))["result"]
            out += [o["head"]["fields"]["text"]["value"] for o in r["objects"]]
            more = r.get("continuation")
            if not more:
                return sorted(out)

    def version(self):
        r = json.loads(self.tool("ont", "--sql-store", self.p(STORE), "describe", input=b"{}"))
        return next(d["version"] for d in r["result"]["domains"] if d["domain"] == "academy_memory")

    def on_postgresql(self):
        return self.there(f"{STORE}/backend.json")

    def rows(self, path):
        with contextlib.closing(sqlite3.connect(f"file:{path}?mode=ro", uri=True)) as c:
            return {t: c.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ("history", "heads", "action_log", "action_edits", "fn_calls")}
