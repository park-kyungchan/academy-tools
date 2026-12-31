"""An invented host for the tests of scripts/gang-a-install: a root of its own, and stand-ins for every program it calls.

Everything lies below one scratch directory, also what the stand-ins know (world.json), so a verb can run in a child process that
is killed and the next one finds what was left. Every pupil, word, number and login is invented.

A stand-in refuses what the real program refuses, as far as the script can meet it: each such place names the source it was read
from. The kill tests need them, for they run a verb thousands of times. The copy tool and the engine themselves run in
test_gang_a_real.py, and with the terminal, ap-academy-move and a PostgreSQL in test_gang_a_evening.py; both hold these stand-ins to
them. FAKES names what only a stand-in answers here, with the test of the program itself."""
import base64
import contextlib
import datetime
import hashlib
import io
import json
import os
import pathlib
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import traceback
import types

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "gang-a-install"
REPO = SCRIPT.parents[1]
FAKES = {
    "edu-academy-memory": "alias_same_bytes and its neighbours in crates/edu-academy-memory/tests/real_engine.rs (branch gang-a/memory-words); test_gang_a_evening.py",
    "ap-academy-move": "the class Lift of ci/test_ap_academy_move.py (pull request 1054 of lifecycle-platform); test_gang_a_evening.py",
}

EVENING = 1798119000.0  # 2026-12-24T13:30:00Z, 22:30 in Korea: after the lessons
PUPILS = {"altair": "p-aaaaaaaaaa", "vega": "p-bbbbbbbbbb", "deneb": "p-cccccccccc", "mizar": "p-eeeeeeeeee"}
GONE = ("mizar",)  # no longer in the class: the roster of the terminal leaves him out
NAMES = {"altair": "Invented Altair", "vega": "Invented Vega", "deneb": "Invented Deneb", "mizar": "Invented Mizar", "rigel": "Invented Rigel"}
LOGIN, MACHINE, ADDRESS = "teacher@tailnet.invalid", "0123456789abcdef0123456789abcdef", "gang-a.tailnet.invalid"
SELF_V4, SELF_V6 = "100.64.0.10", "fd7a:115c:a1e0::10"
OWNER_V4, OWNER_V6 = "100.64.0.20", "fd7a:115c:a1e0::20"
OTHER_V4, OTHER_V6 = "100.64.0.30", "fd7a:115c:a1e0::30"
DEFAULT_NETMAP = {
    "PacketFilter": [
        {"Srcs": [OWNER_V4, OWNER_V6], "Dsts": [
            {"Net": SELF_V4, "Ports": {"First": 22, "Last": 22}},
            {"Net": SELF_V4, "Ports": {"First": 443, "Last": 443}},
            {"Net": SELF_V4, "Ports": {"First": 7432, "Last": 7432}},
            {"Net": SELF_V4, "Ports": {"First": 8444, "Last": 8444}},
        ]}
    ]
}
PC_TARGET, PC_IDENTITY, PC_KNOWN_HOSTS = "invented@pc.invalid", "/etc/gang-a-test/id_ed25519", "/etc/gang-a-test/known_hosts"
STORE = "/var/lib/ontology-platform/academy"
LIVE = f"{STORE}/academy_memory.sqlite"
NEIGHBOUR = "academy_read.sqlite"  # the engine's cache domain: a second file beside the first, without a row
KEEP = "/var/lib/gang-a/install"
WORDS = {x: f"act-rq-{ord(x):032x}" for x in "ABCDEF"}
SAID = {"A": "1-7판을 받아들인다\n2-추천", "B": "수업 화면 서비스를 Tailscale 안에서 켜도 돼", "C": "오늘 바꾼다", "D": "되돌린다", "E": "옛 저장소를 지운다.", "F": "6판으로 되돌린다"}
C1, C2, C3, OTHER = "1" * 40, "2" * 40, "3" * 40, "9" * 40
PG = {"backend": "postgresql", "socket_dir": "/run/ap-pg/socket", "port": 5432, "database": "academy", "user": "academy_engine", "domains": [{"name": "academy_memory", "pg_schema": "academy_memory"}]}
TABLES = """
CREATE TABLE schema_installs(version INTEGER, sha256 TEXT);
CREATE TABLE history(sequence INTEGER, type TEXT, key TEXT, fields TEXT);
CREATE TABLE heads(type TEXT, key TEXT, fields TEXT, PRIMARY KEY(type, key));
CREATE TABLE action_log(seq INTEGER PRIMARY KEY AUTOINCREMENT, action_id TEXT UNIQUE, action_type TEXT, actor TEXT, submitted_at INTEGER,
 parameters TEXT, edits TEXT, outcome TEXT, request_id TEXT);
CREATE TABLE action_edits(action_id TEXT, key TEXT);
CREATE TABLE fn_calls(at INTEGER);
"""
TEXTBOOK_DIR = "/root/workspace/private/textbook-structure"
# In the shape of the real files of the host: the installer takes them, and refuses the invented ones of the repository.
TEXTBOOKS = {"textbook-structure.json": '{"schemaVersion": "academy.textbook-structure/2", "records": [{"book": "of this host"}]}',
             "textbook-structure-lms.json": '{"schemaVersion": "academy.textbook-structure-lms/1", "records": [{"bookCode": "9ZZZ"}]}'}
EDU_OPS_NEEDS = tuple(f"modules/academy-workbench/tools/edu-ops/src/{n}.ts" for n in ("alimtalk-attempt", "printers", "item-find"))
APPLICATION = 1330533459  # `application_id` of a file of the engine (engine/crates/ont-sql/src/lib.rs, open_existing_read_only)
SOCKET_BELOW = "/ap-academy-rehearse-12345678/run/socket/.s.PGSQL.5432"  # below its TMPDIR; the kernel takes 107 bytes for the whole
OLD_TYPES = ("student", "lesson_note", "observation", "reminder")
KNOWN = json.loads((REPO / "deploy/gang-a/settings.json").read_text())
REQUIRED = {
    "service": {"socket", "store", "state", "origin", "logins", "journal"},
    "runner": {"store", "state", "plans", "presses"},
}
OLDER = {k: [m for m in v if m not in ("effects", "presses", "first_day", "journal", "runner")] for k, v in KNOWN.items()}
KINDS = ("daily_record", "clinic", "print", "drive", "study_report", "alimtalk", "exam_paper", "exam_assign", "cism")
GUARD_DIR = "/root/workspace/platforms/lifecycle-platform/scripts"
GUARD_UNITS = (("ap-pupil-terms", "--daily"), ("ap-live-copy", "--watch"))
GUARD_SCRIPT = r'''#!/usr/bin/env python3
import contextlib
import json
import os
import pathlib
import sqlite3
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
        db_path = root / "pg" / f"{db_name}.sqlite"
        kind = "postgresql"
    else:
        db_path = store / "academy_memory.sqlite"
        kind = "sqlite"
    if not db_path.is_file():
        return fail("store_unreadable")
    wal_path = pathlib.Path(f"{db_path}-wal")
    uri = f"file:{db_path}?mode=ro" if wal_path.exists() and wal_path.stat().st_size > 0 else f"file:{db_path}?mode=ro&immutable=1"
    try:
        with contextlib.closing(sqlite3.connect(uri, uri=True, timeout=5)) as c:
            count = c.execute("SELECT count(*) FROM heads WHERE type = 'student'").fetchone()[0]
    except sqlite3.Error:
        return fail("store_unreadable")
    if count <= 0:
        return fail("store_empty")
    print(json.dumps({"ok": True, "store": kind, "pupils": int(count)}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
'''


CODE = compile(SCRIPT.read_bytes(), str(SCRIPT), "exec")


def load():
    """The script as a module, made anew each time: it keeps the root in a global."""
    module = types.ModuleType("gang_a_install")
    module.__file__ = str(SCRIPT)
    exec(CODE, module.__dict__)
    return module


class Refused(Exception):
    """A program refuses, with its code."""


class Broken(Refused):
    """What the engine opens and cannot read is no refusal to it: status 1, and `<code>@<place>` on stderr."""


class CopyRefused(Exception):
    """The copy tool refuses in a line of its own form, `<code>: <detail>`."""


def new_store(c, version):
    """The tables of a store in an open file, marked as the engine marks its own."""
    c.execute(f"PRAGMA application_id={APPLICATION}")
    c.execute("PRAGMA user_version=2")
    c.executescript(TABLES)
    if version:
        c.execute("INSERT INTO schema_installs VALUES(?, 'invented')", (version,))


def of_the_engine(path):
    """What the engine asks of a file before it opens it: its own mark, a known format, and WAL. Else `store_failure`."""
    with open(path, "rb") as fh:
        head = fh.read(100)
    return head[18:20] == b"\2\2" and int.from_bytes(head[68:72], "big") == APPLICATION and int.from_bytes(head[60:64], "big") in (1, 2)


class World:
    """One invented host. `cut` is the number of the change before which everything ends; None: nothing is cut."""

    def __init__(self, root):
        self.root = str(root)
        self.ticks, self.cut, self.power, self.trace, self.on_tick, self.hurt = 0, None, False, [], None, False

    # ---- files and what is remembered ------------------------------------------------------------------------------------

    def p(self, path):
        return self.root + path

    def read(self, path):
        with open(self.p(path), "rb") as fh:
            return fh.read()

    def json(self, path, otherwise=None):
        try:
            return json.loads(self.read(path))
        except (OSError, ValueError):
            return otherwise

    def write(self, path, data, mode=0o600):
        """As a careful program writes: whole, synced, renamed."""
        os.makedirs(os.path.dirname(self.p(path)), exist_ok=True)
        tmp = self.p(path) + ".w"
        with open(tmp, "wb") as fh:
            fh.write(data if isinstance(data, bytes) else data.encode() if isinstance(data, str) else json.dumps(data).encode())
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, self.p(path))

    def there(self, path):
        return os.path.lexists(self.p(path))

    @property
    def known(self):
        return self.json("/world.json")

    @contextlib.contextmanager
    def knowing(self):
        value = self.known
        yield value
        self.write("/world.json", value)

    # ---- where everything can end ----------------------------------------------------------------------------------------

    def tick(self, what):
        """Between two changes. Every change of the script and of a stand-in passes here before and after it is made."""
        seen, look = None, self.on_tick
        if look:
            self.on_tick = None  # what the hook does itself is no change of the verb
            seen = look(what)
            self.on_tick = look
        self.ticks += 1
        self.trace.append(what if seen is None else seen)
        if self.cut is not None and self.ticks == self.cut:
            if self.power:
                self.lose_power()
            os.kill(os.getpid(), signal.SIGKILL)

    # ---- the store -------------------------------------------------------------------------------------------------------

    @contextlib.contextmanager
    def db(self, path):
        with contextlib.closing(sqlite3.connect(path, isolation_level=None, timeout=5)) as c:
            yield c
        if os.path.exists(path):  # the engine syncs what it has kept
            fd = os.open(path, os.O_RDONLY)
            os.fsync(fd)
            os.close(fd)

    def file_of(self, store=STORE):
        """The file that the engine opens for a store: SQLite's, or the one that stands for the database."""
        marker = self.json(f"{store}/backend.json") if self.there(f"{store}/backend.json") else None
        if marker is None:
            path = f"{store}/academy_memory.sqlite"
        elif marker.get("backend") == "postgresql":
            if self.known.get("server_down"):
                raise Broken("store_failure")
            path = f"/pg/{marker['database']}.sqlite"
        else:
            raise Refused("backend_marker_invalid")
        if not self.there(path):
            raise Refused("store_not_found")
        if os.path.islink(self.p(path)):
            raise Refused("store_path_is_symlink")
        if not path.startswith("/pg/") and not of_the_engine(self.p(path)):
            raise Broken("store_failure")
        # Two domains of one directory may not define one type: both have `lesson_record` from version 7 on (duplicate_type_name).
        if not path.startswith("/pg/") and self.there(f"{store}/{NEIGHBOUR}") and self.version_of(self.p(path)) >= 7:
            raise Refused("schema_violation")
        return self.p(path)

    def note_a_question(self, store):
        """The engine notes each question it answers in the store itself (`fn_calls`), but not under a freeze. In a store that
        nobody else has open, the row still lies in the side files when the engine has ended."""
        file = self.file_of(store)
        if self.there(f"{store}/freeze.json"):
            return
        with self.db(file) as c:
            whole = pathlib.Path(file).read_bytes()
            c.execute("INSERT INTO fn_calls VALUES(?)", (int(self.now()),))
            side = {s: pathlib.Path(file + s).read_bytes() for s in ("-wal", "-shm")} if store != STORE else {}
        if side:
            for path, data in ((file, whole), *((file + s, d) for s, d in side.items())):
                with open(path, "r+b" if path == file else "wb") as fh:
                    fh.write(data)
                    fh.truncate()
                    fh.flush()
                    os.fsync(fh.fileno())

    def version_of(self, file):
        with self.db(file) as c:
            return c.execute("SELECT max(version) FROM schema_installs").fetchone()[0]

    def apply(self, store, *changes, request, actor=None, act="invented"):
        """One batch of actions, all or nothing: [(type, key, fields)]. The same request again changes nothing."""
        if self.there(f"{store}/freeze.json"):
            raise Refused("store_frozen")
        actor = {"principal": "uid:0", "role": "academy", **(actor or {})}
        if actor["role"] not in ((self.json(f"{store}/roles.json") or {}).get("principals") or {}).get("uid:0", []):
            raise Refused("role_not_admitted")
        with self.db(self.file_of(store)) as c:
            if c.execute("SELECT 1 FROM action_log WHERE request_id = ? OR request_id LIKE ?", (request, request + "/%")).fetchone():
                return "already_applied"
            c.execute("BEGIN IMMEDIATE")
            for i, (kind, key, fields) in enumerate(changes):
                name = "act-rq-" + hashlib.sha256(f"{request}/{i}".encode()).hexdigest()[:32]
                c.execute("INSERT INTO heads VALUES(?,?,?) ON CONFLICT(type, key) DO UPDATE SET fields = excluded.fields", (kind, key, json.dumps(fields)))
                c.execute("INSERT INTO action_log(action_id, action_type, actor, submitted_at, parameters, edits, outcome, request_id)"
                          " VALUES(?,?,?,?,?,?,'applied',?)",
                          (name, act, json.dumps(actor), int(self.now()), json.dumps(fields),
                           json.dumps([{"id": {"object_type": kind, "native_key": key}}]), f"{request}/{i}" if len(changes) > 1 else request))
            c.execute("COMMIT")
        return "applied"

    def heads(self, kind, store=STORE):
        with self.db(self.file_of(store)) as c:
            return {k: json.loads(f) for k, f in c.execute("SELECT key, fields FROM heads WHERE type = ? ORDER BY key", (kind,))}

    def notes(self, store=STORE):
        return sorted(f["text"] for f in self.heads("lesson_note", store).values())

    def make_store(self, directory, version=6):
        """The invented class of before: three pupils and one who has gone, each with a note and a reading."""
        os.makedirs(self.p(directory), exist_ok=True)
        with self.db(self.p(f"{directory}/academy_memory.sqlite")) as c:
            c.execute("PRAGMA journal_mode=WAL")
            new_store(c, version)
        self.write(f"{directory}/roles.json", {"principals": {"uid:0": ["academy"], "uid:7": ["academy"]}}, 0o640)
        for n, word in enumerate(PUPILS):
            self.apply(directory, ("student", word, {"slug": word, "name": NAMES[word], "student_id": str(900100 + n), "status": "inactive" if word in GONE else "active"}),
                       ("lesson_note", f"{word}|2026-12-22", {"student": word, "text": f"first of {word}"}),
                       ("observation", f"{word}|dailytest|2026-12-22", {"student": word, "text": "8 of 10", "tool": "edu-ops"}), request=f"seed-{word}")

    # ---- the clock -------------------------------------------------------------------------------------------------------

    def now(self):
        return self.known["now"]

    def later(self, seconds):
        with self.knowing() as w:
            w["now"] += seconds

    def lose_power(self):
        """What was not synced is empty after it, and /run and /tmp are gone."""
        self.hurt = True
        for folder, _, files in os.walk(self.root):
            for name in files:
                path = os.path.join(folder, name)
                if os.path.islink(path) or path == self.p("/world.json"):
                    continue
                st = os.stat(path)
                if (st.st_ino, st.st_mtime_ns) in self.synced or st.st_size == 0:
                    continue
                os.truncate(path, 0)

    def all_synced(self):
        """`sync -f`, and what lay there before the verb began."""
        for folder, _, files in os.walk(self.root):
            for name in files:
                with contextlib.suppress(FileNotFoundError):
                    st = os.lstat(os.path.join(folder, name))
                    self.synced.add((st.st_ino, st.st_mtime_ns))

    synced: set


# ---- the programs ----------------------------------------------------------------------------------------------------------

class Programs:
    """Each answers (exit status, stdout, stderr) as the real one does, as far as the script reads it."""

    def __init__(self, world, real_run=None):
        self.w = world
        self.real_run = real_run

    def __call__(self, argv, stdin=b"", timeout=0, env=None, lock=None, program=None):
        name, args, env, self.questions = argv[0], list(argv[1:]), env or {}, []
        text = stdin if isinstance(stdin, bytes) else stdin.read()
        self.w.tick(f"before {name} {' '.join(args[:3])}")
        with self.w.knowing() as known:
            known["calls"].append([name, *args])
        if any(" ".join([name, *args]).startswith(f) for f in known.get("fails", [])):  # what a test wants to fail does nothing
            return 1, b"", b""
        if name in ("ap-pupil-terms", "ap-live-copy"):
            if self.real_run is not None:
                code, out, err = self.real_run(argv, stdin=stdin, timeout=timeout, env=env, lock=lock, program=program)
            else:
                p = subprocess.run([program, *args], input=text, capture_output=True, timeout=timeout or None, check=False)
                code, out, err = p.returncode, p.stdout, p.stderr
            self.w.tick(f"after {name} {' '.join(args[:3])}")
            return code, out, err
        try:
            got = getattr(self, name.replace("-", "_"))(args, text, env, program)
            if len(got) == 3:
                code, out, err = got
            else:
                code, out = got
                err = b""
            # Last, for whatever else this stand-in opens would write the side files back.
            for store in self.questions:
                self.w.note_a_question(store)
        except CopyRefused as e:
            code, out, err = 2, b"", f"{e}: invented\n".encode()
        except (Broken, sqlite3.Error) as e:
            code, out, err = 1, b"", f"{e if isinstance(e, Broken) else 'store_failure'}@invented:1\n".encode()
        except Refused as e:
            said = {"ont": {"status": "refused", "code": str(e), "hint": "invented"}}.get(name, {"error": {"code": str(e), "field": "", "detail": "invented"}})
            code, out, err = 2, json.dumps(said).encode() if name == "ont" else b"", b"" if name == "ont" else json.dumps(said).encode()
        self.w.tick(f"after {name} {' '.join(args[:3])}")
        return code, out if isinstance(out, bytes) else out.encode() if isinstance(out, str) else json.dumps(out).encode() + b"\n", err

    def ours(self, path):
        """A path in an argument, without the root."""
        return path[len(self.w.root):] if path.startswith(self.w.root) else path

    # systemd
    def systemctl(self, args, _in, _env, _p):
        w, verb = self.w, args[0]
        rest = [a for a in args[1:] if not a.startswith("-")]
        unit = rest[0] if rest else None
        if verb in ("daemon-reload", "reset-failed"):
            if verb == "reset-failed":
                with w.knowing() as k:
                    k["failed"] = [u for u in k["failed"] if u not in rest]
            return 0, b""
        if verb == "is-active":
            active = unit in w.known["active"]
            return (0, "active\n") if active else (3, "failed\n" if unit in w.known["failed"] else "inactive\n")
        if verb == "is-enabled":
            return (0, "enabled\n") if unit in w.known["enabled"] else (1, "disabled\n")
        if verb == "show":
            if "NRestarts" in " ".join(args):
                with w.knowing() as k:
                    k["starts"] = k.get("starts", 0) + bool(k.get("restarts"))
                return 0, f"{k['starts']}\n0\n"
            return 0, "250ms\n"
        if verb == "enable":
            if not w.there(f"/etc/systemd/system/{unit}"):
                return 1, b""
            if w.known.get("no_timer") and unit == "gang-a-heal.timer":
                return 0, b""
            with w.knowing() as k:
                k["enabled"] = sorted({*k["enabled"], unit})
            if "--now" in args:
                self.begin(unit)
            return 0, b""
        if verb in ("disable", "stop"):
            if verb == "disable":
                with w.knowing() as k:
                    k["enabled"] = [u for u in k["enabled"] if u != unit]
            if verb == "stop" or "--now" in args:
                self.end(unit)
            return 0, b""
        if verb in ("start", "restart"):
            if verb == "restart":
                self.end(unit)
            return self.begin(unit), b""
        raise AssertionError(args)

    def end(self, unit):
        w = self.w
        with w.knowing() as k:
            k["active"] = [u for u in k["active"] if u != unit]
            k["running"].pop(unit, None)
        for path in {"gang-a.service": ["/run/gang-a/page.sock"],
                     "gang-a-runner.service": ["/run/gang-a-runner/ask.sock", "/run/gang-a-runner/says.json"]}.get(unit, []):
            with contextlib.suppress(FileNotFoundError):
                os.unlink(w.p(path))

    def begin(self, unit):
        """Starts a unit by its own file: a condition that does not hold leaves it stopped and is no failure."""
        w = self.w
        if unit == "ont-backup-academy.service":
            return self.backup()
        path = f"/etc/systemd/system/{unit}"
        if not w.there(path) and unit != "ont-backup-academy.timer":
            return 5
        text = w.read(path).decode() if w.there(path) else ""
        if any(w.there(c) for c in re.findall(r"^ConditionPathExists=!(.+)$", text, re.M)):
            return 0
        if unit in ("gang-a.service", "gang-a-runner.service"):
            which = "service" if unit == "gang-a.service" else "runner"
            fault = self.process(which)
            if fault:
                with w.knowing() as k:
                    k["failed"] = sorted({*k["failed"], unit})
                    k["why"] = fault
                return 1
        with w.knowing() as k:
            k["active"] = sorted({*k["active"], unit})
            k["failed"] = [u for u in k["failed"] if u != unit]
        return 0

    def process(self, which):
        """The two processes: they read their settings as strictly as the real ones, and only then answer."""
        w = self.w
        release = os.path.basename(os.readlink(w.p("/opt/gang-a/current"))) if w.there("/opt/gang-a/current") else None
        base = f"/opt/gang-a/releases/{release}"
        known, settings = w.json(f"{base}/deploy/gang-a/settings.json"), w.json(f"/etc/gang-a/{which}.json")
        if not known or which not in known or not isinstance(settings, dict):
            return f"{which}: settings"
        allowed = set(known[which])
        required = REQUIRED[which] & allowed
        if (set(settings) - allowed) or (required - set(settings)):
            return f"{which}: settings"
        if w.json(f"{base}/provenance.json")["commit"] in w.known["broken"]:
            return f"{which}: broken"
        page = w.json(f"{base}/page/index.html")
        state = settings["state"]
        os.makedirs(w.p(state), exist_ok=True)
        if which == "service":
            presses = settings.get("presses") or f"{state}/presses"
            if "presses" in known[which] and not w.there(presses):
                w.write(presses, json.dumps({"at": self.stamp(), "is": "new"}) + "\n")
            os.makedirs(w.p("/run/gang-a"), exist_ok=True)
            w.write("/run/gang-a/page.sock", b"")
        else:
            if not w.there(f"{state}/journal"):
                w.write(f"{state}/journal", json.dumps({"at": self.stamp(), "is": "restoring"}) + "\n")
            os.makedirs(w.p("/run/gang-a-runner"), exist_ok=True)
            w.write("/run/gang-a-runner/ask.sock", b"")
            w.write("/run/gang-a-runner/says.json", {"lms": "here", "progress": []})
        with w.knowing() as k:
            k["running"][{"service": "gang-a.service", "runner": "gang-a-runner.service"}[which]] = {
                "release": release, "page": page, "effects": settings.get("effects", "off"), "commit": w.json(f"{base}/provenance.json")["commit"]}
            k["log"].append([w.now(), "started"])
        if which == "runner":
            self.round()
        return None

    def round(self):
        """One round of the runner: after a restore it holds everything open, else it sends what is approved and unlocked."""
        w = self.w
        runner = w.known["running"].get("gang-a-runner.service")
        if runner is None:
            return
        state = "/var/lib/gang-a/runner"
        lines = [json.loads(line) for line in w.read(f"{state}/journal").decode().splitlines()]
        fresh = not any(line["is"] == "restored" for line in lines)
        if w.there(f"{state}/restored") or fresh:
            for key, e in w.heads("effect").items():
                if e["state"] == "queued":
                    w.apply(STORE, ("effect", key, {**e, "state": "refused"}), request=f"held-{key}-{len(lines)}", actor={"role": "academy_runner"})
            self.add_line(f"{state}/journal", {"at": self.stamp(), "is": "restored"})
            with contextlib.suppress(FileNotFoundError):
                os.unlink(w.p(f"{state}/restored"))
            return
        if runner["effects"] != "on":
            return
        gates = {k for k, g in w.heads("effect_gate").items() if g["state"] == "open"}
        for key, e in w.heads("effect").items():
            if e["state"] == "queued" and e["kind"] in gates:
                with w.knowing() as k:
                    k["sent"].append(key)
                w.apply(STORE, ("effect", key, {**e, "state": "confirmed"}), request=f"sent-{key}", actor={"role": "academy_runner"})
                self.add_line(f"{state}/journal", {"at": self.stamp(), "is": "ended", "effect": key})

    def add_line(self, path, value):
        self.w.write(path, self.w.read(path) + json.dumps(value).encode() + b"\n")

    def stamp(self):
        import time
        return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(self.w.now()))

    def short_stamp(self):
        return self.stamp().replace("-", "").replace(":", "")

    def systemd_analyze(self, args, *_):
        return (0 if all(os.path.exists(a) for a in args[1:] if not a.startswith("-")) else 1), b""

    def journalctl(self, args, *_):
        since = float(args[args.index("--since") + 1][1:])
        return 0, "".join(f'{{"is":"{line}"}}\n' for at, line in self.w.known["log"] if at >= since)

    def _dir_digests(self, rel_dir):
        full = self.w.p(rel_dir)
        if not os.path.isdir(full):
            return {}
        out = {}
        for name in sorted(os.listdir(full)):
            path = os.path.join(full, name)
            if os.path.isfile(path):
                out[name] = hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()
            elif os.path.isdir(path):
                out[name] = "dir"
        return out

    def systemd_run(self, args, *_):
        w = self.w
        opts = dict(a[2:].partition("=")[::2] for a in args if a.startswith("--") and "=" in a)
        setenv = dict(a[len("--setenv="):].partition("=")[::2] for a in args if a.startswith("--setenv="))
        out = opts["out"]
        with w.knowing() as k:
            k["rehearsed"] = args
        if opts.get("part") == "1":
            if not all(k in opts for k in ("from", "days", "pupils")):
                raise CopyRefused("option_missing")
            assert out.startswith("/var/tmp/gang-a-rehearsal/"), out
            work_base = w.p("/var/tmp/gang-a-rehearsal")
            work_dir = w.p(out)
            assert os.path.isdir(work_base) and not os.path.islink(work_base) and (os.stat(work_base).st_mode & 0o777) == 0o700, work_base
            assert os.path.isdir(work_dir) and not os.path.islink(work_dir) and (os.stat(work_dir).st_mode & 0o777) == 0o700, work_dir
            lists_dir = w.p(f"{out}/lists")
            expected = [f"{n}.jsonl{s}" for n in ("d1", "r1", "d2", "r2") for s in ("", ".freeze.json")]
            assert os.path.isdir(lists_dir) and (os.stat(lists_dir).st_mode & 0o777) == 0o700, lists_dir
            present = sorted(os.listdir(lists_dir))
            if "unsaid.jsonl" in present:
                expected.append("unsaid.jsonl")
            assert present == sorted([*expected, "notes"]), present
            for name in expected:
                p = os.path.join(lists_dir, name)
                assert os.path.isfile(p) and not os.path.islink(p) and (os.stat(p).st_mode & 0o777) == 0o600, p
            with w.knowing() as k:
                k["rehearsed_lists"] = {n: hashlib.sha256(pathlib.Path(lists_dir, n).read_bytes()).hexdigest()
                                        for n in expected if n == "unsaid.jsonl"}
            notes_dir = os.path.join(lists_dir, "notes")
            assert os.path.isdir(notes_dir) and not os.path.islink(notes_dir) and (os.stat(notes_dir).st_mode & 0o777) == 0o700, notes_dir
            for name in os.listdir(notes_dir):
                p = os.path.join(notes_dir, name)
                assert name.endswith(".notes") and os.path.isfile(p) and not os.path.islink(p) and (os.stat(p).st_mode & 0o777) == 0o600, p
            judge_opts = ("judge-key", "judge1", "judge2")
            if any(k in opts for k in judge_opts):
                assert all(k in opts for k in judge_opts), opts
                judged_dir = w.p(f"{out}/judged")
                assert os.path.isdir(judged_dir) and not os.path.islink(judged_dir) and (os.stat(judged_dir).st_mode & 0o777) == 0o700, judged_dir
                for opt_name, fname in (("judge-key", "key.json"), ("judge1", "judge1.jsonl"), ("judge2", "judge2.jsonl")):
                    assert opts[opt_name] == f"{out}/judged/{fname}", opts[opt_name]
                    jp = os.path.join(judged_dir, fname)
                    assert os.path.isfile(jp) and not os.path.islink(jp) and (os.stat(jp).st_mode & 0o777) == 0o600, jp
            main_ts = next((a for a in args if a.endswith("/modules/gang-a/rehearsal/main.ts")), None)
            rel_base = main_ts.removesuffix("/modules/gang-a/rehearsal/main.ts") if main_ts else "/opt/gang-a/current"
            run_commit = (w.json(f"{rel_base}/provenance.json") or {}).get("commit", C1)
            code, _ = self.bun(
                ["--no-env-file", f"{w.p(rel_base)}/modules/gang-a/copy/run.ts", "make",
                 f"--from={w.p(opts['from'])}", f"--days={w.p(opts['days'])}", f"--pupils={w.p(opts['pupils'])}",
                 f"--out={w.p(out)}/made", "--provenance=trial", f"--commit={run_commit}"],
                b"", {}, None)
            if code != 0:
                return code, b""
            os.makedirs(w.p(out), exist_ok=True)
            shutil.copyfile(w.p(f"{out}/made/sqlite/academy_memory.sqlite"), w.p(f"{out}/academy_memory.sqlite"))
            w.write(f"{out}/report.json", {"too_many": [], "wrong_pupil": []}, 0o600)
            with w.knowing() as k:
                k["containers"]["ap-academy-rehearse-7"] = w.p(f"{out}/move/data")
        if w.known.get("rehearsal_fault_link"):
            os.makedirs(w.p(out), exist_ok=True)
            os.symlink(w.known["rehearsal_fault_link"], w.p(f"{out}/fault.txt"))
        elif w.known.get("rehearsal_fault_txt") is not None:
            fault_data = w.known["rehearsal_fault_txt"]
            w.write(f"{out}/fault.txt", fault_data, 0o600)
        if w.known.get("rehearsal_sends"):
            w.write("/var/lib/academy-gated-writes/attempts.jsonl", '{"attemptId":"a","state":"open"}\n')
        good = not w.known.get("rehearsal_fails")
        lines = w.known.get("rehearsal_lines")
        if lines is None:
            if opts.get("part") == "2" and setenv.get("GANG_A_PG_SOCKET"):
                lines = (
                    {"name": "effects_not_ended", "value": 0 if good else 1, "limit": 0, "ok": good, "engine": "postgresql"},
                    {"name": "store_behind", "value": {"pg_heads": 1, "pg_effects": 1, "sqlite_file": False},
                     "limit": "pg_effects>0,sqlite_file=false", "ok": good, "engine": "postgresql"},
                )
            else:
                lines = ({"name": "differences of the copy", "value": 0 if good else 1, "limit": 0, "ok": good, "engine": "sqlite", "pupil": NAMES["vega"]},)
        status = w.known.get("rehearsal_exit", 0 if good else 1)
        out_text = "".join(json.dumps(line) + "\n" for line in lines)
        if "rehearsal_stderr" in w.known:
            err_val = w.known["rehearsal_stderr"]
            err_bytes = err_val if isinstance(err_val, bytes) else err_val.encode("utf-8")
            return status, out_text.encode("utf-8"), err_bytes
        return status, out_text

    # the backup
    def backup(self):
        """The hourly backup: a copy of the file, or a dump of the database, and its record."""
        w = self.w
        if w.known.get("backup_fails"):
            return 1
        w.later(1)
        if w.there(f"{STORE}/backend.json"):
            made = self.dump()
        else:
            made = f"{STORE}/backup/academy_memory-{self.short_stamp()}.sqlite"
            os.makedirs(w.p(f"{STORE}/backup"), exist_ok=True)
            with w.db(w.file_of()) as a, w.db(w.p(made)) as b:
                a.backup(b)
        w.write("/var/lib/agent-platform/backup-academy/last.json",
                {"at": self.stamp(), "code": w.known.get("backup_code"), "remote": "copied", "backup": made, "store": STORE})
        return 0

    def dump(self):
        w = self.w
        made = f"/var/lib/agent-platform/pg/dumps-academy/ap-pg-academy-{self.short_stamp()}.dump"
        os.makedirs(os.path.dirname(w.p(made)), exist_ok=True)
        with w.db(w.p("/pg/academy.sqlite")) as c:
            data = "\n".join(c.iterdump()).encode()
        with tarfile.open(w.p(made), "w") as tar:
            info = tarfile.TarInfo("academy.dump")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
        fd = os.open(w.p(made), os.O_RDONLY)
        os.fsync(fd)
        os.close(fd)
        return made

    # PostgreSQL
    def docker(self, args, text, *_):
        w = self.w
        if args[0] == "run":
            name = args[args.index("--name") + 1]
            vols = [args[i + 1].split(":", 1)[0] for i, a in enumerate(args) if a == "--volume"]
            with w.knowing() as k:
                k["containers"][name] = "\n".join(vols)
            return 0, name + "\n"
        if args[0] == "ps":
            filt = next((a[5:] for a in args if a.startswith("name=")), "")
            return 0, "\n".join(n for n in w.known["containers"] if filt in n)
        if args[0] == "container" and len(args) >= 2 and args[1] == "inspect":
            name = args[-1]
            if name not in w.known["containers"]:
                return 1, b""
            return 0, w.known["containers"][name] + "\n"
        if args[0] == "inspect":
            name = args[-1]
            if name not in w.known["containers"]:
                return 1, b""
            return 0, w.known["containers"][name] + "\n"
        if args[0] == "rm":
            name = args[-1]
            if name not in w.known["containers"]:
                return 1, b""
            with w.knowing() as k:
                mounts = k["containers"].pop(name)
                if "rehearse_pg" in k:
                    bases = tuple(os.path.dirname(m) + "/" for m in mounts.split("\n") if m.endswith("/data"))
                    k["rehearse_pg"] = {h: p for h, p in k["rehearse_pg"].items() if not (bases and p.startswith(bases))}
            return 0, b""
        if "pg_restore" in args:
            return 0, text
        if w.known.get("server_down"):
            return 1, b""
        base = args[args.index("-d") + 1]
        sql = text.decode()
        if "pg_stat_activity" in sql:
            return 0, f"{w.known['transactions']}\n"
        if sql.startswith("SET lock_timeout"):
            return self.pour(base, sql), b""
        if not w.there(f"/pg/{base}.sqlite"):
            return 2, b""
        with w.db(w.p(f"/pg/{base}.sqlite")) as c:
            if sql.startswith("SELECT string_agg(name"):
                return 0, self.sums(c) + "\n"
            rows = c.execute(sql.replace("academy_memory.", "")).fetchall()
        return 0, "".join("\t".join(map(str, r)) + "\n" for r in rows)

    @staticmethod
    def sums(c):
        out = []
        for t in sorted(("schema_installs", "history", "heads", "action_log", "action_edits", "fn_calls")):
            rows = sorted(repr(r) for r in c.execute(f"SELECT * FROM {t}"))
            out.append(f"{t}:{len(rows)}:{hashlib.sha256(''.join(rows).encode()).hexdigest()[:32]}")
        return ",".join(out)

    def pour(self, base, sql):
        """psql over a stream that may end anywhere: what has not seen COMMIT is taken back by the server."""
        w = self.w
        if w.known.get("stream_ends"):
            sql = sql[:int(len(sql) * w.known["stream_ends"])]
        path = w.p(f"/pg/{base}.sqlite")
        trial = path + ".transaction"
        head, _, rest = sql.partition("DROP SCHEMA academy_memory CASCADE;\n")
        if not rest or "BEGIN;" not in head:
            return 3
        body, _, tail = rest.partition("\nDO $check$")
        w.tick("inside psql")
        if not tail or not tail.rstrip().endswith("COMMIT;"):
            return 3
        with contextlib.suppress(FileNotFoundError):
            os.unlink(trial)
        body = "\n".join(line for line in body.splitlines() if line not in ("BEGIN TRANSACTION;", "COMMIT;"))
        with w.db(trial) as c:
            c.executescript(body)
            if self.sums(c) != re.search(r"IS DISTINCT FROM '([^']*)'", tail)[1]:
                return 3
        w.tick("before COMMIT")
        os.replace(trial, path)
        w.tick("after COMMIT")
        return 3 if w.known.get("answer_lost") else 0

    def ap_pg(self, args, _in, env, _p):
        w = self.w
        pg_dir = env.get("AP_PG_DIR")
        run_dir = env.get("RUNTIME_DIRECTORY")
        if args[0] == "prepare":
            assert pg_dir and run_dir, env
            os.makedirs(os.path.join(pg_dir, "data"), mode=0o700, exist_ok=True)
            os.makedirs(os.path.join(pg_dir, "dumps"), mode=0o700, exist_ok=True)
            os.makedirs(os.path.join(run_dir, "socket"), mode=0o755, exist_ok=True)
            pathlib.Path(run_dir, "bootstrap-password").write_bytes(b"invented")
            return 0, {"ok": True, "verb": "prepare", "dir": pg_dir, "secrets": "created"}
        if args[0] == "roles":
            assert pg_dir and env.get("AP_PG_CONTAINER"), env
            return 0, {"ok": True, "verb": "roles", "database": "corpus"}
        if args[0] == "private-create":
            assert pg_dir and env.get("AP_PG_CONTAINER"), env
            return 0, {"ok": True, "verb": "private-create", "database": PG["database"], "role": PG["user"], "changed": ["role", "database"]}
        if args[0] == "dump-private":
            return 0, {"ok": True, "verb": "dump-private", "file": self.dump()}
        if args[0] == "scratch-drop":
            assert re.fullmatch(r"rehearse_[a-z0-9_]{1,54}", args[1]), args
            with contextlib.suppress(FileNotFoundError):
                os.unlink(w.p(f"/pg/{args[1]}.sqlite"))
            return 0, {"ok": True}
        o = dict(zip(args[1::2], args[2::2]))
        if pg_dir:
            assert env.get("AP_PG_CONTAINER") in w.known["containers"], env.get("AP_PG_CONTAINER")
            target = os.path.join(pg_dir, f"{o['--into']}.sqlite")
        else:
            target = w.p(f"/pg/{o['--into']}.sqlite")
        try:
            with tarfile.open(self.at_root(o["--file"]), "r:") as tar:
                member = tar.getmember(f"{o['--database']}.dump")
                text = tar.extractfile(member).read().decode()
        except (OSError, tarfile.TarError, KeyError, UnicodeDecodeError):
            return 1, {"ok": False, "error": "file_invalid"}
        try:
            with w.db(target) as c:
                c.executescript(text)
        except sqlite3.Error:
            return 1, {"ok": False, "error": "pg_restore_failed"}
        if pg_dir and run_dir:
            with w.knowing() as k:
                k.setdefault("rehearse_pg", {})[os.path.join(run_dir, "socket")] = target
        return 0, {"ok": True, "verb": "restore", "relations": 6}

    def at_root(self, path):
        return path if path.startswith(self.w.root) else self.w.p(path)

    def ont_pg_corpus(self, args, *_):
        to = args[args.index("--to") + 1]
        if any(os.path.lexists(to + s) for s in ("", "-wal", "-shm", "-journal")):
            raise Refused("target_exists")
        host = args[args.index("--host") + 1] if "--host" in args else None
        source = (self.w.known.get("rehearse_pg") or {}).get(host)
        if host and host != PG["socket_dir"]:
            if not source or not os.path.isfile(source):
                raise Refused("connect_failed")
            self.exported(to, source)
        else:
            self.exported(to)
        return 0, {"ok": True}

    def exported(self, to, source=None):
        with self.w.db(source or self.w.p("/pg/academy.sqlite")) as a, self.w.db(to) as b:
            a.backup(b)
            b.execute(f"PRAGMA application_id={APPLICATION}")  # a dump that was poured in carries no mark
            b.execute("PRAGMA user_version=2")
            b.execute("PRAGMA journal_mode=WAL")

    # ap-academy-move and its rehearsal, with `lift` (pull request 1054 of lifecycle-platform)
    def ap_academy_move(self, args, _in, env, _p):
        w = self.w
        if args == ["--help"]:
            # The version without the verb has a step of that name, so the word alone says nothing.
            usage = "Usage: ap-academy-move status | install [--until rehearsal] | back [--everything]" + ("" if w.known.get("no_lift") else " | lift")
            return 0, f"ap-academy-move: invented\n\n{usage}\n\n            lift       freeze.json goes\n"
        freeze, marker, live = f"{STORE}/freeze.json", f"{STORE}/backend.json", w.p(LIVE)

        def said(ok, *steps, code=None, detail=None):
            last = {"ok": ok, "verb": args[0], "store": "postgresql" if w.there(marker) else "sqlite", "frozen": w.there(freeze),
                    **({} if ok else {"error": {"code": code, "detail": detail or code}})}
            return 0 if ok else 1, "".join(json.dumps(s) + "\n" for s in (*steps, last))

        def timer(on):
            self.systemctl(["start" if on else "stop", "ont-backup-academy.timer"], b"", {}, None)

        def gone(path):
            with contextlib.suppress(FileNotFoundError):
                os.unlink(w.p(path))

        def newer(file):
            """The actions of the database that a SQLite file lacks (database_is_behind)."""
            with w.db(w.p("/pg/academy.sqlite")) as a, w.db(file) as b:
                return {r[0] for r in a.execute("SELECT action_id FROM action_log")} - {r[0] for r in b.execute("SELECT action_id FROM action_log")}

        # Any marker or freeze that is not its own stops every verb, `status` too (on_postgresql, frozen_for).
        frozen = w.json(freeze) if w.there(freeze) else None
        held = None if frozen is None else frozen.get("for")
        foreign = "marker_foreign" if w.there(marker) and w.json(marker) != PG else \
            "freeze_foreign" if w.there(freeze) and ((frozen or {}).get("reason") != "ap-academy-move" or held not in ("install", "back")) else None
        if foreign and (foreign == "freeze_foreign" or args[0] != "lift"):
            return said(False, code=foreign)
        if args[0] == "status":
            return said(True, {"step": "status", "ok": True, "frozen_for": held})
        if args[0] == "lift":
            if held is None:
                return said(True)  # without a freeze it changes nothing, a stopped timer included
            why = foreign
            try:
                w.version_of(w.file_of())
            except (Refused, sqlite3.Error):
                why = why or "read_failed"
            if w.there(marker) and w.known["transactions"]:
                why = why or "transaction_open"
            if why:
                return said(False, code="freeze_stays", detail=f"{why}: invented")
            timer(True)
            w.tick("inside lift")
            gone(freeze)
            return said(True)
        if args[0] == "install" and held == "back":
            return said(False, code="way_back_begun")
        if args[0] == "install" and w.there(marker) and len(args) > 1:
            return said(False, code="marker_set")
        os.makedirs(w.p(f"{KEEP}/tmp/move"), exist_ok=True)
        if args == ["install", "--until", "rehearsal"]:
            with w.knowing() as k:
                k["containers"]["ap-academy-rehearse-9"] = env["TMPDIR"] + "/rehearse/data"
            w.tick("inside the rehearsal")
            with w.knowing() as k:
                k["containers"].pop("ap-academy-rehearse-9")
                k["database"] = True
            return said(True, {"step": "rehearsal", "ok": True, "stand_still_ms": 1200})
        timer(False)
        w.tick("move: quiet")
        if args[0] == "install":
            if not w.there(marker):
                w.write(freeze, {"reason": "ap-academy-move", "for": "install"})
                w.tick("move: frozen")
                os.makedirs(w.p("/pg"), exist_ok=True)
                if w.there("/pg/academy.sqlite"):
                    if newer(live):
                        gone(freeze)
                        timer(True)
                        return said(False, code="database_is_newer")
                    os.unlink(w.p("/pg/academy.sqlite"))
                with w.db(live) as a, w.db(w.p("/pg/academy.sqlite")) as b:
                    a.backup(b)
                w.tick("move: copied")
                if w.there(f"{STORE}/{NEIGHBOUR}") and not w.there(f"{STORE}-read/{NEIGHBOUR}"):  # its step `cache`
                    w.write(f"{STORE}-read/{NEIGHBOUR}", w.read(f"{STORE}/{NEIGHBOUR}"))
                w.write(marker, PG)
                w.tick("move: marked")
            gone(freeze)
            w.tick("move: lifted")
            self.backup()
            timer(True)
            return said(True, {"step": "copy", "ok": True, "ms": 5}, {"step": "dump", "ok": True, "restored_relations": 6})
        w.write(freeze, {"reason": "ap-academy-move", "for": "back"})
        w.tick("move: frozen")
        if w.there(marker):
            self.exported(live + ".export")
            os.replace(live + ".export", live)
            w.tick("move: swapped")
            gone(marker)
            w.tick("move: unmarked")
        gone(freeze)
        w.tick("move: lifted")
        self.backup()
        if "--everything" in args:
            if w.there("/pg/academy.sqlite") and newer(w.p(w.json("/var/lib/agent-platform/backup-academy/last.json")["backup"])):
                timer(True)
                return said(False, code="database_is_newer")
            gone("/pg/academy.sqlite")
            with w.knowing() as k:
                k["database"] = False
        timer(True)
        return said(True)

    def ap_academy_rehearse(self, args, _in, env, _p):
        backup = args[args.index("--backup") + 1]
        if self.ours(backup).startswith(STORE + "/") and not self.ours(backup).startswith(f"{STORE}/backup/"):
            return 2, {"ok": False, "error": {"step": "backup", "detail": "a file of the live store"}}
        assert of_the_engine(backup) and self.w.version_of(backup) == 7
        assert self.ours(env["TMPDIR"]).startswith(KEEP)
        if len(self.ours(env["TMPDIR"]) + SOCKET_BELOW) > 107:
            return 2, {"ok": False, "steps": [], "error": {"step": "server", "detail": "its socket has too long a path"}}
        with self.w.knowing() as k:  # its own only: one that somebody else left standing stays to be seen
            for name in [n for n in k["containers"] if n.startswith("ap-academy-rehearse-")]:
                k["containers"].pop(name)
        return 0, {"ok": True, "steps": 9}

    # the engine
    def ont(self, args, text, env, _p):
        w = self.w
        if args == ["get"]:
            key = json.loads(text)["id"]["native_key"]
            if key not in w.known["said"]:
                raise Refused("unavailable")
            said = {"status": "current", "words_verified": True, "kind": "answer", "said_at": "2026-12-20T12:00:00Z", **w.known["requests"].get(key, {})}
            fields = {k: {"kind": "value", "value": v} for k, v in said.items()}
            return 0, {"result": {"objects": [{"head": "r1", "observations": [{"revision": "r1", "fields": fields}]}]}}
        store, asked = self.ours(args[1]), args[2:]
        try:
            file = w.file_of(store)
        except Refused as e:
            if str(e) != "store_not_found" or not w.there(store):
                raise
            if asked != ["describe"]:  # a directory without a file is a store without a domain
                raise Refused("unknown_function") from None
            return 0, {"status": "ok", "result": {"domains": []}}
        if env.get("ONT_ROLE", "academy") not in ((w.json(f"{store}/roles.json") or {}).get("principals") or {}).get("uid:0", []):
            raise Refused("role_not_admitted")  # to a reader too
        version = w.version_of(file)
        if asked == ["describe"]:
            return 0, {"status": "ok", "result": {"domains": [{"domain": "academy_memory", "version": version}]}}
        if asked == ["search"]:
            return 0, {"status": "ok", "result": {"objects": list(w.heads(json.loads(text)["object_type"], store))[:1]}}
        if asked[:2] == ["schema", "plan"]:
            return 0, {"status": "ok", "breaking": bool(w.known.get("schema_breaks"))}
        if asked[:2] == ["schema", "install"]:
            o = dict(zip(asked[3::2], asked[4::2]))
            if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", o.get("--source-repository", "")) or not re.fullmatch(r"[0-9a-f]{40}", o.get("--source-commit", "")):
                raise Refused("invalid_argument")
            if w.there(f"{store}/freeze.json"):
                raise Refused("store_frozen")
            with w.db(file) as c:
                c.execute("INSERT INTO schema_installs VALUES(?, 'invented')", (json.loads(pathlib.Path(self.at_root(asked[2])).read_bytes())["version"],))
            return 0, {"status": "ok"}
        if asked == ["action", "batch"]:
            return self.action_batch(store, file, json.loads(text), env)
        name, given = asked[1], json.loads(text).get("parameters", {})
        self.questions.append(store)
        if name == "sql_roster_overview":
            return 0, {"answer": sorted(w.heads("student", store))}
        if version < 7:
            raise Refused("unknown_function")
        students = {k: f for k, f in w.heads("student", store).items() if f["status"] == "active"}
        if name == "sql_gates":
            return 0, {"answer": [{"kind": k, "state": g["state"]} for k, g in w.heads("effect_gate", store).items()]}
        if name == "sql_lesson_part":
            come = w.known.get("to_come_on")  # a weekday on which only pupils sit who are still to come
            return 0, {"answer": [{"student": s, "part": 1 + i % 2, "state": "to_come" if given["weekday"] == come else "here"} for i, s in enumerate(students)]
                       if given["weekday"] in ("tue", come) else []}
        if name == "sql_board":
            return 0, {"answer": [{"student": s, "part": "pupil"} for s in given["students"] if s in students]}
        raise AssertionError(name)

    def action_batch(self, store, file, batch, env, refusals=True):
        w = self.w
        if w.there(f"{store}/freeze.json"):
            raise Refused("store_frozen")
        req_id = batch.get("request_id", "")
        actions = batch.get("actions") or []
        actor = {
            "principal": "uid:0",
            "role": env.get("ONT_ROLE", "academy"),
            **({"agent": batch["agent"]} if "agent" in batch else {}),
            **({"session": batch["session"]} if "session" in batch else {}),
        }
        with w.db(file) as c:
            if c.execute("SELECT 1 FROM action_log WHERE request_id = ? OR request_id LIKE ?", (req_id, req_id + "/%")).fetchone():
                return 0, {"status": "ok", "result": {"outcome": "already_applied", "request_id": req_id, "items": []}}
            refuse = w.known.get("refuse_batch") if refusals else None
            if isinstance(refuse, dict):
                idx = getattr(self, "_batch_idx", 0)
                self._batch_idx = idx + 1
                if refuse.get("request_id") == req_id or refuse.get("index") == idx:
                    return 1, {"status": "refused", "code": refuse.get("code", "invalid_parameter"), "item": 0}
            items = []
            c.execute("BEGIN IMMEDIATE")
            for i, a in enumerate(actions):
                atype = a.get("action_type", "")
                params = a.get("parameters") or {}
                edits = []
                if atype == "set_homework":
                    dk = params["this"]["native_key"]
                    hk = params["homework"]["native_key"]
                    dec_fields = {k: v for k, v in params.items() if k not in ("this", "homework", "text", "given_on", "due_on", "units", "item_count", "free_days")}
                    dec_fields["kind"] = "set_homework"
                    hw_fields = {k: params[k] for k in ("student", "given_on", "due_on", "text", "units", "item_count", "free_days") if k in params}
                    hw_fields["state"] = "given"
                    hw_fields["decision"] = params["this"]
                    for kind, key, flds in (("lesson_decision", dk, dec_fields), ("homework", hk, hw_fields)):
                        c.execute("INSERT INTO heads VALUES(?,?,?) ON CONFLICT(type, key) DO UPDATE SET fields = excluded.fields", (kind, key, json.dumps(flds)))
                        edits.append({"id": {"object_type": kind, "native_key": key}, "revision": f"r-{req_id}-{i}"})
                elif atype == "choose_clinic":
                    dk = params["this"]["native_key"]
                    pk = params["paper"]["native_key"]
                    dec_fields = {k: v for k, v in params.items() if k not in ("this", "paper", "title", "made_on")}
                    dec_fields["kind"] = "choose_clinic"
                    p_fields = {k: params[k] for k in ("student", "title", "made_on") if k in params}
                    p_fields["decision"] = params["this"]
                    for kind, key, flds in (("lesson_decision", dk, dec_fields), ("paper", pk, p_fields)):
                        c.execute("INSERT INTO heads VALUES(?,?,?) ON CONFLICT(type, key) DO UPDATE SET fields = excluded.fields", (kind, key, json.dumps(flds)))
                        edits.append({"id": {"object_type": kind, "native_key": key}, "revision": f"r-{req_id}-{i}"})
                name = "act-rq-" + hashlib.sha256(f"{req_id}/{i}".encode()).hexdigest()[:32]
                c.execute(
                    "INSERT INTO action_log(action_id, action_type, actor, submitted_at, parameters, edits, outcome, request_id)"
                    " VALUES(?,?,?,?,?,?,'applied',?)",
                    (name, atype, json.dumps(actor), int(w.now()), json.dumps(params), json.dumps(edits), f"{req_id}/{a.get('request_id', i + 1)}"),
                )
                items.append({"action_id": name, "action_type": atype, "edits": edits, "outcome": "applied"})
            c.execute("COMMIT")
            return 0, {"status": "ok", "result": {"outcome": "applied", "request_id": req_id, "items": items}}

    # the terminal's own command. On version 7 it asks for the old word, as "Needed of others" has it
    def edu_academy_memory(self, args, _in, _env, program):
        w, store = self.w, STORE
        known = json.loads(pathlib.Path(program or w.p("/usr/local/bin/edu-academy-memory")).read_bytes())
        if args[0] == "--store":
            store, args = self.ours(args[1]), args[2:]
        seven = w.version_of(w.file_of(store)) >= 7
        students = w.heads("student", store)
        by_word = {f["slug"]: k for k, f in students.items()} if seven and known["words"] else {k: k for k in students}
        if args[0] in ("roster", "brief", "grades", "due", "scan") or args[:2] == ["remind", "open"] and seven:
            self.questions.append(store)  # sql_student_by_alias, sql_student_grades and their like
        if args[0] == "roster":
            here = sorted(word for word, k in by_word.items() if students[k]["status"] in ("active", "onboarding"))
            if w.known.get("roster_short"):
                here.pop()
            return 0, "".join(f"{word}\tclass_slot=slot-1\tmemory_as_of=-\n" for word in here) or "none\n"
        if args[0] == "scan" or args[:2] == ["inquiry", "list"]:
            return 0, b"none\n"
        if args[0] == "remind":  # id and text as open_write and the schema bound them; a second `open` writes over the first
            name, had = args[2], w.heads("reminder", store).get(args[2])
            if not re.fullmatch(r"[A-Za-z0-9._-]{1,32}", name):
                raise Refused("invalid_input")
            if args[1] == "open":
                fields = {"text": args[args.index("--text") + 1], "provenance": args[args.index("--provenance") + 1], "status": "open"}
                if len(fields["text"].encode()) > 600:
                    raise Refused("submission_criteria")
            elif had is None:
                raise Refused("reminder_not_open")
            else:
                fields = {**had, "status": "closed"}
            if had != fields:
                w.apply(store, ("reminder", name, fields), request=f"{args[1]}-{name}-{w.now()}-{len(w.known['calls'])}")
            return 0, {"outcome": "already_applied" if had == fields else "applied"}
        if args[:2] == ["show", "reminder"]:
            if args[2] not in w.heads("reminder", store):
                return 2, b""
            f = w.heads("reminder", store)[args[2]]
            lines = [f"reminder {args[2]}", "head: invented"] + [f"{k}: {v}" for k, v in f.items() if isinstance(v, str)]
            return 0, "\n".join(lines) + "\n"
        word = args[2] if args[0] == "show" else args[1]
        if word not in by_word:
            raise Refused("student_missing")
        key = by_word[word]
        if args[0] == "show":
            return 0, f"student {word}\nhead: r\nslug: {word}\nstudent_id: {students[key]['student_id']}\n"
        if args[0] == "note":
            # One note a pupil and day (note_write): a later one takes the place of the earlier.
            text = args[args.index("--text") + 1]
            w.apply(store, ("lesson_note", f"{key}|{args[2]}", {"student": key, "text": text}), request=f"note-{word}-{args[2]}-{text}")
            return 0, b"{}"
        if args[0] == "student":
            raise AssertionError("made by World.new_pupil")
        mine = [f["text"] for kind in ("lesson_note", "observation") for k, f in w.heads(kind, store).items()
                if k.startswith(f"{key}|") and f.get("tool") != "gang-a/copy"]
        return 0, f"{args[0]} {word} {students[key]['name']}\n" + "\n".join(mine) + "\n"

    # bun: the packages, the page, the copy tool, and the runner's `--first`
    def bun(self, args, _in, env, _p):
        w = self.w
        if args[0] == "install":
            where = pathlib.Path(args[args.index("--cwd") + 1])
            (where / "node_modules" / "zod").mkdir(parents=True, exist_ok=True)
            (where / "node_modules" / "zod" / "index.js").write_text("invented\n")
            return 0, b""
        script, rest = args[1], args[2:]
        if script.endswith("screen/build.ts"):
            os.makedirs(rest[0])
            pathlib.Path(rest[0], "index.html").write_text(json.dumps("page of " + pathlib.Path(script).parents[1].joinpath("commit").read_text()))
            return 0, b""
        if script.endswith("contract/store/check-books.ts"):
            place = pathlib.Path(script).parents[4] / "modules/academy-workbench/tools/edu-ops/data"
            return (0 if all((place / n).read_bytes() == t.encode() for n, t in TEXTBOOKS.items()) else 1), b""
        if script.endswith("page-version.ts"):
            return 0, hashlib.sha256(pathlib.Path(rest[0], "index.html").read_bytes()).hexdigest()[:12] + "\n"
        if script.endswith("runner/main.ts"):
            assert rest[1:] == ["--first"]
            assert not w.there("/var/lib/gang-a/runner/journal")
            w.write("/var/lib/gang-a/runner/journal", json.dumps({"at": self.stamp(), "is": "restored"}) + "\n")
            return 0, b""
        if script.endswith("from-record/run.ts"):
            return self.from_record_cmd(rest)
        assert script.endswith("copy/run.ts"), script
        o = dict(a[2:].partition("=")[::2] for a in rest[1:])
        out = self.ours(o["out"]) if "out" in o else ""
        pupils_dir = os.path.dirname(self.ours(o["pupils"])) if "pupils" in o else out
        keep_before = {n: d for n, d in self._dir_digests(KEEP).items() if n in ("pupils.json", "corrected.json", "taken.json")}
        rec = {
            "sub": rest[0],
            "tool": self.ours(script),
            "pupils_dir": pupils_dir,
            "pupils_dir_files": self._dir_digests(pupils_dir),
            "from_dir_files": self._dir_digests(self.ours(o["from"])) if "from" in o else None,
            "keep_before": keep_before,
            "sources_present": {
                "STATE.md": w.there("/root/workspace/work/edu-lessons/STATE.md"),
                "readings.json": w.there(f"{KEEP}/readings.json"),
            },
        }
        try:
            for name in ("from", "out", "store"):  # B11
                if name in o and re.match(r"/(var/lib/(ontology-platform|academy-read|gang-a/(service|runner))|etc|opt)(/|$)", self.ours(o[name])):
                    raise CopyRefused("live_store_refused")
            if rest[0] in ("make", "compare"):
                pupils_file = self.ours(o["pupils"])
                if self.returned(self.ours(o["from"]) + "/academy_memory.sqlite") and not w.there(os.path.join(os.path.dirname(pupils_file), "corrected.json")):
                    raise CopyRefused("corrections_missing")
            if rest[0] == "make":
                w.later(w.known.get("copy_takes", 0))
                if not o.get("provenance") or not re.fullmatch(r"[0-9a-f]{40}", o.get("commit", "")):
                    raise CopyRefused("provenance_missing")
                self.seven(self.ours(o["from"]) + "/academy_memory.sqlite", f"{out}/sqlite", self.pupils(pupils_file, o["from"]), o["provenance"])
                return (1 if w.known.get("copy_differs") else 0), b"made\n"
            if rest[0] == "compare":
                return (0 if w.version_of(w.p(f"{out}/sqlite/academy_memory.sqlite")) == 7 else 1), b"compared\n"
            if rest[0] == "questions":
                return self.questions_cmd(o, out, os.path.dirname(self.ours(o["pupils"])))
            assert rest[0] == "back"
            if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", o["since"]):
                raise CopyRefused("option_wrong")
            if w.version_of(w.p(self.ours(o["store"]) + "/academy_memory.sqlite")) != 7:
                raise CopyRefused("store_not_version_7")
            said = self.written_back(self.ours(o["store"]), f"{out}/back", self.ours(o["pupils"]), o["since"], "version-6" in o)
            return 1 if said["differences"] else 0, "since the copy: invented\n" + json.dumps(said) + "\n"
        finally:
            rec["keep_after"] = {n: d for n, d in self._dir_digests(KEEP).items() if n in ("pupils.json", "corrected.json", "taken.json")}
            with w.knowing() as k:
                k.setdefault("copy_calls", []).append(rec)

    def from_record_cmd(self, rest):
        """Stand-in for modules/gang-a/from-record/run.ts including --steps-out."""
        w = self.w
        flags = {a for a in rest if not a.startswith("--") or "=" not in a}
        opts = dict(a[2:].partition("=")[::2] for a in rest if a.startswith("--") and "=" in a)
        for name in ("store", "from", "days", "pupils"):
            if name in opts and re.match(r"/(var/lib/(ontology-platform|academy-read|gang-a/(service|runner))|etc|opt)(/|$)", self.ours(opts[name])):
                raise CopyRefused("live_store_refused")
        store = self.ours(opts["store"])
        day = opts["day"]
        way = opts.get("way", "read_back")
        use_rest = "--rest" in flags
        device = "terminal" if way == "terminal" else "read_back"
        hws = w.heads("homework", store)
        decs = w.heads("lesson_decision", store)
        recs = w.heads("lesson_record", store)
        papers = w.heads("paper", store)
        skip_no_due = set(w.known.get("bring_skip_no_due") or [])
        drift_keys = set(w.known.get("bring_drift") or [])

        batches = []
        skipped = []
        drift = []
        total_actions = 0
        total_steps = 0

        def make_batch(actions):
            payload = {"actions": actions, "saw": []}
            rid = f"copy-{self._digest(self._canonical(payload))[:40]}"
            return {
                "domain": "academy_memory",
                "agent": "gang-a.copy",
                "session": "device-copy",
                "request_id": rid,
                "actions": actions,
            }

        for rkey, r in sorted(recs.items()):
            rday = r.get("lesson_on") or r.get("day")
            if rday != day:
                continue
            hw_text = r.get("homework", "")
            if not isinstance(hw_text, str) or not hw_text.strip():
                continue
            st = r.get("student")
            pupil = st.get("native_key") if isinstance(st, dict) else str(st or "")
            tap = f"fr-{hashlib.sha256(f'set_homework|{pupil}|{day}'.encode()).hexdigest()[:16]}"
            dk, hk = f"d-{tap}", f"h-{tap}"
            if dk in decs or hk in hws:
                skipped.append("there")
                continue
            has_hw = any(
                (h.get("student", {}).get("native_key") if isinstance(h.get("student"), dict) else h.get("student")) == pupil
                and h.get("given_on") == day
                for h in hws.values()
            )
            has_dec = any(
                d.get("kind") == "set_homework"
                and (d.get("student", {}).get("native_key") if isinstance(d.get("student"), dict) else d.get("student")) == pupil
                and (d.get("given_on") == day or str(d.get("tapped_at", "")).startswith(day))
                for d in decs.values()
            )
            if has_hw or has_dec:
                skipped.append("explained")
                continue
            if pupil in skip_no_due:
                skipped.append("no_due_day")
                continue
            actions = [{
                "request_id": "1",
                "action_type": "set_homework",
                "parameters": {
                    "this": {"object_type": "lesson_decision", "native_key": dk},
                    "homework": {"object_type": "homework", "native_key": hk},
                    "student": {"object_type": "student", "native_key": pupil},
                    "given_on": day,
                    "due_on": "2026-12-28",
                    "text": hw_text,
                    "device": device,
                    "tapped_at": f"{day}T00:00:00Z",
                    "units": [],
                    "free_days": 1,
                },
            }]
            b = make_batch(actions)
            batches.append(b)
            total_actions += 1
            total_steps += 1
            if rkey in drift_keys:
                drift.append(("lesson_record", rkey, ["progress"]))

        if use_rest:
            for pspec in w.known.get("bring_papers") or []:
                if pspec["day"] != day:
                    continue
                pk = pspec["key"]
                if pk in papers:
                    if papers[pk].get("title") != pspec["title"]:
                        drift.append(("paper", pk, ["title"]))
                    continue
                pupil = pspec["student"]
                dk = f"d-paper-{pk}"
                actions = [{
                    "request_id": "1",
                    "action_type": "choose_clinic",
                    "parameters": {
                        "this": {"object_type": "lesson_decision", "native_key": dk},
                        "paper": {"object_type": "paper", "native_key": pk},
                        "student": {"object_type": "student", "native_key": pupil},
                        "made_on": day,
                        "title": pspec["title"],
                        "device": device,
                        "tapped_at": f"{day}T00:00:00Z",
                    },
                }]
                batches.append(make_batch(actions))
                total_actions += 1
                total_steps += 1

        if w.known.get("bring_not_whole") and not batches:
            batches.append(make_batch([{
                "request_id": "1",
                "action_type": "set_homework",
                "parameters": {
                    "this": {"object_type": "lesson_decision", "native_key": "d-phantom"},
                    "homework": {"object_type": "homework", "native_key": "h-phantom"},
                    "student": {"object_type": "student", "native_key": "p-phantom"},
                    "given_on": day,
                    "due_on": "2026-12-28",
                    "text": "phantom",
                    "device": device,
                    "tapped_at": f"{day}T00:00:00Z",
                },
            }]))
            total_actions += 1
            total_steps += 1

        if drift_keys:
            for rkey in sorted(drift_keys):
                if rkey in recs and not any(k == rkey for _, k, _ in drift):
                    drift.append(("lesson_record", rkey, ["progress"]))

        # As the real one: what it steps it has also written into the copy that it was given.
        for b in batches:
            self.action_batch(store, w.file_of(store), b, {}, refusals=False)

        if "steps-out" in opts:
            steps_file = self.at_root(self.ours(opts["steps-out"]))
            os.makedirs(os.path.dirname(steps_file), mode=0o700, exist_ok=True)
            body = {"day": day, "batches": batches}
            digest = hashlib.sha256(self._canonical(body).encode("utf-8")).hexdigest()
            tmp = steps_file + ".new"
            with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as fh:
                json.dump({**body, "sha256": digest}, fh)
            os.replace(tmp, steps_file)

        lines = [f"from-record {day}{' --rest' if use_rest else ''}: {total_steps} steps written ({total_actions} actions), {len(skipped)} skipped, {len(drift)} differ and were left"]
        if skipped:
            counts = {}
            for s in skipped:
                counts[s] = counts.get(s, 0) + 1
            parts = [f"{r} {n}" for r, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
            lines.append(f"skipped: {', '.join(parts)}")
        for t, k, flds in drift:
            lines.append(f"drift {t} {k}: {', '.join(flds)}")
        return (1 if drift else 0), ("\n".join(lines) + "\n").encode()

    @staticmethod
    def _canonical(value):
        return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)

    @classmethod
    def _digest(cls, text):
        return hashlib.sha256(text.encode("utf-8")).hexdigest()[:32]

    @classmethod
    def _entry_id(cls, entry):
        return cls._digest(cls._canonical(entry))

    @staticmethod
    def _replaced_by(entry):
        instead = entry.get("instead") if isinstance(entry, dict) else None
        return [str(i) for i in instead] if isinstance(instead, list) else []

    @classmethod
    def _new_to(cls, had, entries):
        known = set()
        for x in had:
            known.add(cls._entry_id(x))
            known.update(cls._replaced_by(x))
        return sum(1 for x in entries if cls._entry_id(x) not in known)

    def _taken_for(self, taken_path):
        if not self.w.there(taken_path):
            return {"stand": [], "gone": []}
        try:
            data = self.w.json(taken_path)
        except Exception:
            raise CopyRefused("answers_list_broken") from None
        if not isinstance(data, dict):
            raise CopyRefused("answers_list_broken")
        stand, gone, pending = data.get("stand"), data.get("gone"), data.get("pending")
        is_ids = lambda v: isinstance(v, list) and all(isinstance(i, str) for i in v)  # noqa: E731
        is_pending = lambda v: isinstance(v, dict) and isinstance(v.get("id"), str) and isinstance(v.get("place"), str) and is_ids(v.get("instead"))  # noqa: E731
        if not is_ids(stand) or not is_ids(gone) or (pending is not None and (not isinstance(pending, list) or not all(is_pending(p) for p in pending))):
            raise CopyRefused("answers_list_broken")
        return {"stand": list(stand), "gone": list(gone), **({"pending": list(pending)} if pending else {})}

    def questions_cmd(self, o, out, pupils_dir):
        """Stand-in for copy/run.ts `questions` and answers.ts `markPending`/`growTaken`/`noneReplaced`."""
        w = self.w
        from_dir = self.ours(o["from"])
        mine = f"{out}/readings.json"
        from_readings_path = f"{from_dir}/readings.json"
        from_readings = w.json(from_readings_path, []) if w.there(from_readings_path) else []
        if not isinstance(from_readings, list):
            raise CopyRefused("readings_unreadable")
        kept = w.json(mine, []) if w.there(mine) else list(from_readings)
        if not isinstance(kept, list):
            raise CopyRefused("readings_unreadable")
        if self._new_to(kept, from_readings):
            raise CopyRefused("answers_elsewhere")
        taken_path = f"{pupils_dir}/taken.json"
        readings = list(kept)
        turned = []
        if "answers" in o:
            ans_path = self.ours(o["answers"])
            try:
                got = json.loads(w.read(ans_path))
            except (OSError, ValueError):
                raise CopyRefused("answers_unreadable") from None
            if not isinstance(got, dict) or set(got) != {"provenance", "answers"} or not isinstance(got["answers"], list):
                raise CopyRefused("answers_unreadable")
            if got["provenance"] != "teacher_confirmed":
                raise CopyRefused("answers_not_confirmed")
            for x in got["answers"]:
                if not isinstance(x, dict) or not isinstance(x.get("place"), str) or not isinstance(x.get("text"), str) or "means" not in x:
                    raise CopyRefused("answers_unreadable")
            places = {x["place"] for x in got["answers"]}
            others = [x for x in kept if (x.get("place") if isinstance(x, dict) else None) not in places]
            said = [{**x, "provenance": "teacher_confirmed"} for x in got["answers"]]
            turned = [x for x in said if x["place"].startswith("stale|")]
            turned_places = {x["place"] for x in turned}
            older = {}
            for x in kept:
                p = x.get("place") if isinstance(x, dict) else None
                older.setdefault(p, []).append(x)
            next_readings = list(others)
            for x in said:
                was = older.get(x["place"], [])
                chain = sorted({self._entry_id(item) for item in was} | {i for item in was for i in self._replaced_by(item)})
                if x["place"] in turned_places:
                    if was:
                        next_readings.append({**x, "provenance": "withdrawn", "instead": chain})
                elif len(was) == 1 and self._canonical({**was[0], "instead": None}) == self._canonical({**x, "instead": None}):
                    next_readings.append(was[0])
                else:
                    next_readings.append({**x, "instead": chain} if was else x)
            readings = next_readings
            answered = {self._digest(p) for p in places}
            # noneReplaced
            was_taken = self._taken_for(taken_path)
            gone_set, stand_set = set(was_taken["gone"]), set(was_taken["stand"])
            next_ids = {self._entry_id(x) for x in readings}
            pending_ids = {p["id"] for p in was_taken.get("pending", [])}
            resaid = {i for x in readings if self._entry_id(x) in stand_set for i in self._replaced_by(x)}
            pending_gone = {i for p in was_taken.get("pending", []) if p["place"] not in answered and p["id"] not in next_ids for i in p["instead"]}
            if any(((eid := self._entry_id(x)) in gone_set and eid not in resaid and eid not in pending_ids) or eid in pending_gone for x in kept):
                raise CopyRefused("answers_newer")
            # markPending
            reading_ids = {self._entry_id(x) for x in readings}
            next_pending = []
            for p in was_taken.get("pending", []):
                if p["place"] in answered and p["id"] not in reading_ids:
                    gone_set.add(p["id"])
                elif p["id"] not in stand_set and (p["id"] not in gone_set or p["id"] in reading_ids):
                    next_pending.append(p)
            for x in readings:
                eid, pdig = self._entry_id(x), self._digest(str(x.get("place", "")))
                if eid not in stand_set and (eid not in gone_set or pdig in answered) and not any(p["id"] == eid for p in next_pending):
                    next_pending.append({"id": eid, "place": pdig, "instead": self._replaced_by(x)})
            os.makedirs(w.p(pupils_dir), exist_ok=True)
            pending_doc = {"stand": sorted(stand_set), "gone": sorted(gone_set)}
            if next_pending:
                pending_doc["pending"] = sorted(next_pending, key=lambda p: p["id"])
            w.write(taken_path, pending_doc)
            os.makedirs(w.p(out), exist_ok=True)
            w.write(mine, json.dumps(readings, indent=1, ensure_ascii=False))
            # growTaken
            revived = {self._entry_id(x) for x in readings if self._entry_id(x) in pending_ids or self._digest(str(x.get("place", ""))) in answered}
            old_ids = {i for i in gone_set if i not in revived} | {i for x in readings for i in self._replaced_by(x)}
            ids = {self._entry_id(x) for x in readings}
            stand_final = sorted((stand_set | ids) - old_ids)
            gone_final = sorted(old_ids)
            pending_final = [p for p in pending_doc.get("pending", []) if p["id"] not in ids and p["id"] not in old_ids and p["id"] not in set(stand_final)]
            final_doc = {"stand": stand_final, "gone": gone_final}
            if pending_final:
                final_doc["pending"] = pending_final
            w.write(taken_path, final_doc)
            taken_n = len(places) - len(turned_places)
            not_taken_n = len(turned_places)
            lines = [f"{taken_n} answers taken into {w.p(mine)}, {not_taken_n} not taken: what they speak of has changed"]
        else:
            lines = []
        os.makedirs(w.p(out), exist_ok=True)
        w.write(f"{out}/questions.json", {"made_at": self.stamp(), "questions": [], "books": [], "papers": [], "homework": [], "refused": turned})
        lines.append(f"0 old sentences and 0 books wait for his answer, 0 homeworks for his hand on the screen; {w.p(out)}/questions.json")
        lines.append(f"readings.json: {len(readings)} entries count, {len(turned)} are refused and close nothing")
        return (1 if turned else 0), "\n".join(lines) + "\n"

    def returned(self, store_file):
        """copy/sources.ts: true when `back` of the copy tool wrote this store."""
        with self.w.db(self.w.p(store_file)) as c:
            if not any(r[1] == "request_id" for r in c.execute("PRAGMA table_info('action_log')")):
                return False
            return c.execute("SELECT 1 FROM action_log WHERE request_id GLOB 'copy-[0-9a-f]*/*' LIMIT 1").fetchone() is not None

    def pupils(self, file, source):
        """B13: one list for every run on a host. It only grows."""
        kept = self.w.json(file, {})
        with self.w.db(source + "/academy_memory.sqlite") as c:
            for (word,) in c.execute("SELECT key FROM heads WHERE type = 'student' ORDER BY key").fetchall():
                kept.setdefault(word, PUPILS.get(word) or "p-" + hashlib.sha256(word.encode()).hexdigest().translate(str.maketrans("01", "xy"))[:10])
        self.w.write(file, kept)
        return kept

    def seven(self, source, to, keys, _provenance):
        """Version 7 out of a version 6 file: every key begins with that of the pupil; what the copy adds is marked as its own."""
        w = self.w
        with w.db(w.p(source)) as c:
            heads = c.execute("SELECT type, key, fields FROM heads").fetchall()
            log = c.execute("SELECT action_id, action_type, actor, submitted_at, parameters, edits, outcome, request_id FROM action_log ORDER BY seq").fetchall()
        os.makedirs(w.p(to), exist_ok=True)
        with contextlib.suppress(FileNotFoundError):
            os.unlink(w.p(f"{to}/academy_memory.sqlite"))
        w.write(f"{to}/roles.json", {"principals": {"uid:0": ["academy"]}})

        def key(k):
            first, bar, rest = k.partition("|")
            return keys.get(first, PUPILS.get(first, first)) + bar + rest
        with w.db(w.p(f"{to}/academy_memory.sqlite")) as c:
            c.execute("PRAGMA journal_mode=WAL")
            new_store(c, 7)
            c.execute("BEGIN")
            # What the copy makes from its sources, and what version 6 has no place for.
            c.execute("INSERT INTO heads VALUES('book', 'zz05', '{}')")
            for kind, k, fields in heads:
                fields = json.loads(fields)
                if "student" in fields:
                    fields["student"] = key(fields["student"])
                c.execute("INSERT INTO heads VALUES(?,?,?)", (kind, key(k), json.dumps(fields)))
                if kind == "student":
                    c.execute("INSERT INTO heads VALUES('observation',?,?)", (f"{key(k)}|other|copy", json.dumps({"student": key(k), "text": "made", "tool": "gang-a/copy"})))
            for n, row in enumerate(log, 1):
                by = json.dumps({"principal": "uid:0", "role": "academy", "agent": "t-1", "session": "terminal"})
                c.execute("INSERT INTO action_log(action_id, action_type, actor, submitted_at, parameters, edits, outcome, request_id) VALUES(?,?,?,?,?,?,?,?)",
                          ("copy-" + row[0], row[1], by, *row[3:7], f"copy-{'a' * 40}/{n}"))
            c.execute("COMMIT")

    def written_back(self, store, out, pupils, since, six):
        """B15 and B16: files for the terminal; with --version-6 also the old store, and what it cannot hold."""
        w = self.w
        students = w.heads("student", store)
        words, kept = {k: f["slug"] for k, f in students.items()}, w.json(pupils, {})
        w.write(pupils, {**kept, **{word: k for k, word in words.items() if word not in kept}})
        corrected = os.path.join(os.path.dirname(pupils), "corrected.json")
        if not w.there(corrected):
            w.write(corrected, [])
        shutil.rmtree(w.p(out), ignore_errors=True)
        os.makedirs(w.p(f"{out}/notes"))
        count = {"records": 0, "texts": 0, "from_decisions": 0, "later": 0, "effects": 0, "verdicts": 0}
        record_days = {}
        for r in w.heads("lesson_record", store).values():
            record_days[(r["student"], r["day"])] = r
            if r["state"] != "on_lms":
                plain = r["text"].lstrip().startswith("#")  # a line that notes would read as a comment
                w.write(f"{out}/notes/{words[r['student']]}-{r['day']}.{'txt' if plain else 'notes'}", r["text"])
                count["texts" if plain else "records"] += 1
        later = list(w.known.get("later_rows") or [])
        seen_from = set()
        for d in w.heads("lesson_decision", store).values():
            day = d.get("day")
            if not day:
                continue
            pair = (d["student"], day)
            rec = record_days.get(pair)
            if rec is None:
                if pair not in seen_from:
                    seen_from.add(pair)
                    w.write(f"{out}/notes/{words[d['student']]}-{day}.notes", "[progress]\nfrom decision\n")
                    count["from_decisions"] += 1
            elif rec.get("written_at") and d.get("at", "") > rec["written_at"]:
                later.append({"word": words[d["student"]], "day": day, "what": d.get("what", "decision")})
        effects = [e for e in w.heads("effect", store).values() if e["state"] in ("queued", "waiting", "uncertain")]
        verdicts = [d for d in w.heads("lesson_decision", store).values() if d["at"] >= since]
        w.write(f"{out}/later.json", later)
        w.write(f"{out}/effects.json", effects)
        w.write(f"{out}/verdicts.json", verdicts)
        w.write(f"{out}/open-work.json", [])
        w.write(f"{out}/corrected.json", [])
        count.update(later=len(later), effects=len(effects), verdicts=len(verdicts))
        with w.db(w.p(f"{store}/academy_memory.sqlite")) as c:
            heads = c.execute("SELECT type, key, fields FROM heads").fetchall()
            since_copy = {(e["id"]["object_type"], e["id"]["native_key"]) for (edits,) in c.execute(
                "SELECT edits FROM action_log WHERE request_id NOT LIKE 'copy-%'") for e in json.loads(edits)}
        count["differences"] = w.known.get("rows_missing", 0)
        w.write(f"{out}/differences.json", {"differences": [{"what": "missing"}] * count["differences"], "added": {}, "changed": {}})
        left = [{"type": t, "key": k, "since": (t, k) in since_copy, "props": json.loads(f)} for t, k, f in heads if t not in OLD_TYPES and t != "effect_gate"]
        if six:
            count.update(left=len(left), left_since=sum(r["since"] for r in left))
            w.write(f"{out}/left.json", {"counts": {}, "rows": left})
            os.makedirs(w.p(f"{out}/academy"))
            with w.db(w.p(f"{out}/academy/academy_memory.sqlite")) as c:
                c.execute("PRAGMA journal_mode=WAL")
                new_store(c, 6)
                for t, k, f in heads:
                    f, (first, bar, rest) = json.loads(f), k.partition("|")
                    if t not in OLD_TYPES or f.get("tool") == "gang-a/copy":
                        continue
                    if "student" in f:
                        f["student"] = words[f["student"]]
                    c.execute("INSERT INTO heads VALUES(?,?,?)", (t, words.get(first, first) + bar + rest, json.dumps(f)))
                    rid = f"copy-{hashlib.sha256(f'{t}-{k}'.encode()).hexdigest()[:40]}/1"
                    c.execute("INSERT INTO action_log(action_id, action_type, actor, submitted_at, parameters, edits, outcome, request_id)"
                              " VALUES(?, 'copy', '{}', 1, '{}', '[]', 'applied', ?)", (f"back-{t}-{k}", rid))
        return count

    # what is delivered from the checkout
    def git(self, args, *_):
        w, known = self.w, self.w.known
        args = args[2:]
        if args[0] == "status":
            return 0, " M invented.ts\n" if known.get("dirty") else b""
        if args[0] == "fetch":
            return 0, b""
        if args[0] == "rev-parse":
            name = args[-1].removesuffix("^{commit}")
            name = known["head"] if name == "HEAD" else name
            found = [c for c in known["commits"] if c.startswith(name)]
            return (0, found[0] + "\n") if found else (1, b"")
        if args[0] == "merge-base":
            return (0 if known["commits"][args[2]]["merged"] else 1), b""
        if args[0] == "cat-file":
            commit, _, path = args[2].partition(":")
            return (0 if commit in known["commits"] and path in known["edu_ops_brings"] else 1), b""
        if args[0] == "show":
            return 0, known["texts"]
        assert args[0] == "archive", args
        commit = args[2]
        requested = set(args[3:])
        about = known["commits"][commit]
        files = {
            "modules/gang-a/commit": commit, "modules/gang-a/package.json": "{}", "ontology/academy-memory.schema.json": "{}",
            **{f"modules/gang-a/{p}": f"// {commit}\n" for p in ("service/main.ts", "service/page-version.ts", "runner/main.ts", "screen/build.ts", "copy/run.ts", "from-record/run.ts", "rehearsal/main.ts")},
            f"modules/gang-a/contract/schema/academy-memory.v{about['schema']}.json": json.dumps({"version": about["schema"]}),
            **{f"deploy/gang-a/{n}": (REPO / "deploy" / "gang-a" / n).read_text() for n in ("gang-a.service", "gang-a-runner.service", "tmpfiles.conf")},
            "deploy/gang-a/settings.json": json.dumps(OLDER if about.get("older") else KNOWN),
        }
        assert requested == {"modules/gang-a", "ontology", "deploy/gang-a"}, requested
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode="w") as tar:
            for name, text in files.items():
                info = tarfile.TarInfo(name)
                info.size = len(text.encode())
                tar.addfile(info, io.BytesIO(text.encode()))
        return 0, out.getvalue()

    def sync(self, args, *_):
        self.w.all_synced()
        return 0, b""

    def bash(self, args, _in, env, _p):
        """install-worker.sh and deliver-host.sh, with the sync that they make before what they install becomes active."""
        w = self.w
        if args[0].endswith("deliver-host.sh"):
            for n in ("edu", "edu-academy-memory"):
                new, dst = pathlib.Path(env["CARGO_TARGET_DIR"], "release", n).read_bytes(), f"/usr/local/bin/{n}"
                if w.read(dst) != new:
                    w.write(f"{dst}.prev", w.read(dst), 0o755)
                    w.tick("inside deliver-host")
                    w.write(dst, new, 0o755)
            return 0, b""
        assert self.ours(env["EDU_OPS_TEXTBOOK_DIR"]) == TEXTBOOK_DIR, env["EDU_OPS_TEXTBOOK_DIR"]
        base = self.ours(env.get("EDU_OPS_WORKER_BASE", w.p("/opt/edu-ops")))
        release = f"{w.known['head'][:12]}-{self.short_stamp()}"
        w.write(f"{base}/releases/{release}/provenance.json", {"sourceCommit": w.known["head"]})
        w.tick("inside install-worker")
        with contextlib.suppress(FileNotFoundError):
            os.unlink(w.p(f"{base}/current.next"))
        os.symlink(f"releases/{release}", w.p(f"{base}/current.next"))
        os.replace(w.p(f"{base}/current.next"), w.p(f"{base}/current"))
        front = env.get("EDU_OPS_FRONT_BIN")
        if front:
            w.write(self.ours(front), base, 0o755)
        return 0, b""

    def edu_ops(self, args, _in, _env, program):
        w = self.w
        base = pathlib.Path(program).read_text() if program else "/opt/edu-ops"
        if args == ["--version"]:
            made = w.json(f"{base}/current/provenance.json")
            return (0, "edu-ops\n") if made and made["sourceCommit"] not in w.known["silent"] else (1, b"")
        if args[0] == "sync":
            with w.knowing() as k:
                if k["busy"] > 0:
                    k["busy"] -= 1
                    return 4, b""
            return 0, b"{}"
        raise AssertionError(args)

    # ssh and scp: the teacher's PC backed by <root>/pc/
    def _check_ssh_opts(self, args):
        """Hold both ssh and scp to the exact strict options of edu-ops-pdf buildSshArgv."""
        must = [
            ("-i",),
            ("-o", "BatchMode=yes"),
            ("-o", "StrictHostKeyChecking=yes"),
            ("-o", "IdentitiesOnly=yes"),
            ("-o", "ConnectTimeout=5"),
            ("-F", "none"),
        ]
        for pair in must:
            if len(pair) == 1:
                assert pair[0] in args, args
            else:
                assert any(args[i:i + 2] == list(pair) for i in range(len(args) - 1)), (pair, args)
        assert any(a.startswith("UserKnownHostsFile=") for a in args), args

    def _pc_local_dir(self, base, leaf):
        """Map a remote base (`$HOME` when None) and relative path into `<root>/pc/`."""
        if base is None:
            return self.w.p(f"/pc/home/{leaf}")
        norm = base.replace("\\", "/").strip("/")
        key = hashlib.sha256(norm.encode()).hexdigest()[:12]
        return self.w.p(f"/pc/custom/{key}/{leaf}")

    def ssh(self, args, *_):
        w = self.w
        self._check_ssh_opts(args)
        assert "-T" in args, args
        target_idx = args.index("-T") + 1
        target, cmd = args[target_idx], args[target_idx + 1]
        assert target == w.known.get("pc_target", PC_TARGET), target
        prefix = "powershell -NoProfile -NonInteractive -EncodedCommand "
        assert cmd.startswith(prefix), cmd
        ps = base64.b64decode(cmd[len(prefix):]).decode("utf-16-le")
        unreach = w.known.get("pc_unreachable")
        m_home = re.search(r"\$d=Join-Path \$HOME '([^']+)'", ps)
        m_custom = re.search(r"\$d=Join-Path '([^']+)' '([^']+)'", ps)
        if m_home:
            base, rel = None, m_home[1]
        elif m_custom:
            base, rel = m_custom[1].replace("''", "'"), m_custom[2]
        else:
            raise AssertionError(ps)
        local_dir = self._pc_local_dir(base, rel)
        if "'CREATED'" in ps:
            if unreach in (True, "mkdir"):
                return 255, b""
            if os.path.exists(local_dir):
                return 1, b""  # never overwrite an existing directory
            os.makedirs(local_dir, exist_ok=False)
            return 0, "CREATED\n"
        if "Get-FileHash" in ps:
            if unreach in (True, "digest"):
                return 255, b""
            if not os.path.isdir(local_dir):
                return 1, b""
            out = []
            for i, name in enumerate(sorted(os.listdir(local_dir))):
                path = os.path.join(local_dir, name)
                if not os.path.isfile(path):
                    continue
                data = pathlib.Path(path).read_bytes()
                digest = hashlib.sha256(data).hexdigest()
                if i == 0 and w.known.get("pc_digest_corrupt"):
                    digest = ("0" if digest[0] != "0" else "1") + digest[1:]
                out.append(f"H:{name}|{len(data)}|{digest}")
            out.append("END")
            return 0, "\n".join(out) + "\n"
        raise AssertionError(ps)

    def scp(self, args, *_):
        w = self.w
        self._check_ssh_opts(args)
        assert "-q" in args, args
        if w.known.get("pc_unreachable") in (True, "scp"):
            return 255, b""
        q_idx = args.index("-q")
        sources, dest = args[q_idx + 1:-1], args[-1]
        target, _, remote = dest.partition(":")
        assert target == w.known.get("pc_target", PC_TARGET), target
        remote = remote.rstrip("/")
        if remote.startswith("gang-a-lists/"):
            base, rel = None, remote
        else:
            base, sep, leaf = remote.partition("/gang-a-lists/")
            assert sep, remote
            rel = f"gang-a-lists/{leaf}"
        local_dir = self._pc_local_dir(base, rel)
        if not os.path.isdir(local_dir):
            return 1, b""
        for i, src in enumerate(sources):
            dst = os.path.join(local_dir, os.path.basename(src))
            if os.path.exists(dst):
                return 1, b""  # never overwrite an existing file
            data = pathlib.Path(src).read_bytes()
            if i == 0 and w.known.get("pc_file_corrupt") and data:
                data = bytes([data[0] ^ 1]) + data[1:]
            pathlib.Path(dst).write_bytes(data)
        return 0, b""

    # tailscale
    def tailscale(self, args, *_):
        w = self.w
        if args == ["status", "--json"]:
            if "status_raw" in w.known:
                return w.known.get("status_exit", 0), w.known["status_raw"]
            return 0, {
                "Self": {"Tags": w.known["tags"], "TailscaleIPs": w.known.get("self_ips", [SELF_V4, SELF_V6])},
                "Peer": w.known.get("peers", {
                    "nodekey:owner": {"UserID": 1001, "Tags": None, "TailscaleIPs": [OWNER_V4, OWNER_V6]},
                }),
                "User": w.known.get("users", {
                    "1001": {"ID": 1001, "LoginName": LOGIN},
                }),
            }
        if args == ["debug", "netmap"]:
            if "netmap_raw" in w.known:
                return w.known.get("netmap_exit", 0), w.known["netmap_raw"]
            return 0, w.known.get("netmap", DEFAULT_NETMAP)
        assert args[0] == "serve" and "reset" not in args and args[0] != "funnel", args
        if args[1:] == ["status", "--json"]:
            count = w.known.get("serve_status_calls", 0)
            with w.knowing() as k:
                k["serve_status_calls"] = count + 1
                if k.get("serve_changes_before_set") and count == 1:
                    k["serve"]["TCP"]["9443"] = {"HTTPS": True}
                    k["serve"]["Web"]["other.tailnet.invalid:9443"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:9"}}}
            return 0, w.known["serve"]
        port = next(a.split("=")[1] for a in args if a.startswith("--https="))
        with w.knowing() as k:
            serve = k["serve"]
            for member in ("TCP", "Web", "AllowFunnel"):
                serve[member] = {n: v for n, v in serve.get(member, {}).items() if n != port and not n.endswith(f":{port}")}
            if args[-1] != "off":
                serve["TCP"][port] = {"HTTPS": True}
                serve["Web"][f"{ADDRESS}:{port}"] = {"Handlers": {"/": {"Proxy": args[-1]}}}
                if k.get("funnel"):
                    serve["AllowFunnel"][f"{ADDRESS}:{port}"] = True
                if k.get("serve_spoils"):
                    serve["Web"].pop(f"{ADDRESS}:443")
        return 0, b""

    # the two sockets and the address in the tailnet
    def over_socket(self, path, method, url, headers=None, body=None, timeout=0):
        w = self.w
        running = w.known["running"].get("gang-a.service" if path == "/run/gang-a/page.sock" else "gang-a-runner.service")
        if running is None:
            return 0, {}, None
        if path != "/run/gang-a/page.sock":
            assert json.loads(body)["op"] == "read.roster"
            if w.known.get("lms_away"):
                return 200, {}, {"is": "failed", "code": "invented"}
            return 200, {}, {"is": "ok", "data": [NAMES["altair"]]}
        settings = w.json("/etc/gang-a/service.json")
        if (headers or {}).get("tailscale-user-login") not in settings["logins"] and not w.known.get("open_to_all"):
            return 403, {"content-security-policy": "default-src 'none'"}, None
        try:
            students = sorted(k for k, f in w.heads("student").items() if f["status"] == "active")
            store = "away" if running["commit"] in w.known["away"] else "here"
        except Refused:
            store, students = "away", []
        if store == "here" and not w.known["running"].get("gang-a-runner.service") and w.there("/var/lib/gang-a/runner/journal"):
            store = "restored"  # only the runner ends that (contract R52)
        if url == "/api/health":
            return 200, {}, {"store": store, "version": hashlib.sha256(json.dumps(running["page"]).encode()).hexdigest()[:12]}
        if url == "/":
            return 200, {"content-type": "text/html"}, None
        if w.known.get("board_away"):
            return 503, {}, {"code": "store_away"}
        part, day = int(re.search(r"part=(\d)", url)[1]), re.search(r"day=(\d{4}-\d{2}-\d{2})", url)[1]
        if ("mon", "tue", "wed", "thu", "fri", "sat", "sun")[datetime.date.fromisoformat(day).weekday()] == w.known.get("to_come_on"):
            return 200, {}, {"rows": []}  # the board of the next lesson day, here without rows
        return 200, {}, {"rows": [{"student": s} for i, s in enumerate(students) if 1 + i % 2 == part and not w.known.get("board_short")]}

    def over_tailnet(self, address, port, timeout=0, headers=None):
        w = self.w
        served = w.known["serve"]["Web"].get(f"{address}:{port}")
        if not served or w.known.get("other_answers") or "gang-a.service" not in w.known["running"]:
            return (200, {}, None) if served else (0, {}, None)
        forwarded = headers if (headers and w.known.get("pass_through")) else {}
        return self.over_socket("/run/gang-a/page.sock", "GET", "/", forwarded)


# ---- one host, and a verb on it ----------------------------------------------------------------------------------------------

class Bed(World):
    """A scratch host on which verbs are run, each in a process of its own that can be cut."""

    def __init__(self, root):
        super().__init__(root)
        self.synced = set()

    @classmethod
    def new(cls):
        fast = "/dev/shm" if os.path.isdir("/dev/shm") and os.access("/dev/shm", os.W_OK) else None
        bed = cls(tempfile.mkdtemp(prefix="gang-a-host-", dir=fast))
        for d in ("/etc/systemd/system", "/etc/gang-a", "/etc/agent-platform", "/usr/bin", "/usr/local/bin", "/proc", "/pg", "/run", "/tmp", "/var/tmp", "/opt", f"{STORE}/backup",
                  "/pc/home", "/repo", "/binaries/release", "/root/workspace/work/edu-lessons/days/20261222", "/root/.agents/skills/invented"):
            os.makedirs(bed.p(d))
        os.symlink(sys.executable, bed.p("/usr/bin/python3"))
        for gname, garg in GUARD_UNITS:
            bed.write(f"{GUARD_DIR}/{gname}", GUARD_SCRIPT, 0o755)
            bed.write(f"/etc/systemd/system/{gname}.service",
                      f"[Unit]\nDescription=invented {gname}\n\n[Service]\nExecStart=/usr/bin/python3 -I -B {GUARD_DIR}/{gname} {garg}\n", 0o644)
        bed.write("/world.json", {
            "now": EVENING, "active": ["ont-backup-academy.timer"], "enabled": ["ont-backup-academy.timer"], "failed": [], "running": {},
            "log": [], "calls": [], "containers": {}, "transactions": 0, "sent": [], "broken": [], "away": [], "silent": [], "busy": 0,
            "head": C1, "edu_ops_brings": list(EDU_OPS_NEEDS), "said": list(WORDS.values()), "requests": {WORDS[x]: {"words": SAID[x]} for x in WORDS}, "tags": ["tag:vps"], "netmap": DEFAULT_NETMAP,
            "commits": {C1: {"merged": True, "schema": 7}, C2: {"merged": True, "schema": 7}, C3: {"merged": True, "schema": 7},
                        OTHER: {"merged": False, "schema": 7}},
            "texts": "B16: and student_ambiguous", "serve": {
                "TCP": {"443": {"HTTPS": True}, "8443": {"HTTPS": True}},
                "Web": {f"{ADDRESS}:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:1"}}},
                        f"{ADDRESS}:8443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:2"}}}},
                "AllowFunnel": {f"{ADDRESS}:8443": True}}})
        for name, text in TEXTBOOKS.items():
            bed.write(f"{TEXTBOOK_DIR}/{name}", text, 0o600)
        bed.write("/etc/machine-id", MACHINE + "\n")
        bed.write("/etc/gang-a/host.json", {
            "machine": MACHINE, "address": ADDRESS, "port": 8444, "logins": {LOGIN: "t-1"}, "printers": {"bench": "192.0.2.10"}, "effects": "off",
            "lesson_hours": ["15:00", "21:30"]})
        bed.write("/etc/gang-a/trial.json", {"ok": True, "ended_at": "2026-12-20T11:30:00Z"})
        bed.write("/etc/agent-platform/backup-academy.json", {"store": STORE, "state": "/var/lib/agent-platform/backup-academy", "remote": "invented:"})
        bed.write("/etc/agent-platform/edu-ops-pdf.env",
                  f"EDU_OPS_PDF_PC_TARGET={PC_TARGET}\nEDU_OPS_PDF_PC_IDENTITY={PC_IDENTITY}\nEDU_OPS_PDF_PC_KNOWN_HOSTS={PC_KNOWN_HOSTS}\n")
        bed.write("/etc/systemd/system/agents.slice.d/10-ceiling.conf", "[Slice]\nCPUQuota=80%\n")
        bed.write("/root/workspace/platforms/lifecycle-platform/deploy/ap-pg.service",
                  "[Service]\nExecStart=docker run pgvector/pgvector@sha256:" + "0" * 64 + "\n", 0o644)
        bed.write("/root/workspace/work/edu-lessons/STATE.md", "invented\n")
        bed.write("/root/workspace/work/edu-lessons/days/20261222/PAPERS-20261222.md", "invented\n")
        os.makedirs(bed.p("/rehearsal-lists/notes"), mode=0o700, exist_ok=True)
        os.chmod(bed.p("/rehearsal-lists"), 0o700)
        os.chmod(bed.p("/rehearsal-lists/notes"), 0o700)
        for name in ("d1", "r1", "d2", "r2"):
            bed.write(f"/rehearsal-lists/{name}.jsonl", '{"invented":true}\n', 0o600)
            bed.write(f"/rehearsal-lists/{name}.jsonl.freeze.json", {"frozen": True}, 0o600)
        bed.write("/rehearsal-lists/notes/vega-2026-12-22.notes", "[progress]\ninvented\n", 0o600)
        bed.write("/root/.agents/skills/invented/SKILL.md", "ont fn sql_student_brief <word>\n")
        for n in ("edu", "edu-academy-memory"):
            bed.write(f"/usr/local/bin/{n}", {"name": n, "words": False, "build": "old"}, 0o755)
            bed.write(f"/binaries/release/{n}", {"name": n, "words": True, "build": "new"}, 0o755)
        bed.sign_binaries()
        bed.write("/opt/edu-ops/releases/before-20261201T000000Z/provenance.json", {"sourceCommit": "0" * 40})
        os.symlink("releases/before-20261201T000000Z", bed.p("/opt/edu-ops/current"))
        os.makedirs(bed.p("/var/lib/academy-read/edu-ops"))
        with bed.db(bed.p("/var/lib/academy-read/edu-ops/edu-ops-cache.sqlite")) as c:
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("CREATE TABLE invented(x)")
        bed.make_store(STORE)
        with bed.db(bed.p(f"{STORE}/{NEIGHBOUR}")) as c:
            c.execute("PRAGMA journal_mode=WAL")
            new_store(c, 1)
        Programs(bed).backup()
        return bed

    def pc_dirs(self, base=None):
        """Relative `gang-a-lists/<UTC>-<6 hex>` directories stored on the fake PC."""
        if base is None:
            parent = self.p("/pc/home/gang-a-lists")
        else:
            key = hashlib.sha256(base.replace("\\", "/").strip("/").encode()).hexdigest()[:12]
            parent = self.p(f"/pc/custom/{key}/gang-a-lists")
        if not os.path.isdir(parent):
            return []
        return sorted(f"gang-a-lists/{name}" for name in os.listdir(parent) if os.path.isdir(os.path.join(parent, name)))

    def pc_files(self, rel_dir, base=None):
        """{name: bytes} for every file in one fake-PC backup directory."""
        if base is None:
            folder = self.p(f"/pc/home/{rel_dir}")
        else:
            key = hashlib.sha256(base.replace("\\", "/").strip("/").encode()).hexdigest()[:12]
            folder = self.p(f"/pc/custom/{key}/{rel_dir}")
        return {name: pathlib.Path(folder, name).read_bytes() for name in sorted(os.listdir(folder)) if os.path.isfile(os.path.join(folder, name))}

    def sign_binaries(self, commit=C1):
        self.write("/binaries/provenance.json", {"commit": commit, "sha256": {
            n: hashlib.sha256(self.read(f"/binaries/release/{n}")).hexdigest() for n in ("edu", "edu-academy-memory")}})

    def copy(self):
        """The same host once more, at the same moment."""
        root = tempfile.mkdtemp(prefix="gang-a-host-", dir=os.path.dirname(self.root))
        os.rmdir(root)
        shutil.copytree(self.root, root, symlinks=True)
        bed = Bed(root)
        for name, place in bed.known["containers"].items():
            with bed.knowing() as k:
                k["containers"][name] = place.replace(self.root, root)
        return bed

    def gone(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def run(self, *argv, cut=None, power=False, on_tick=None, raw=False):
        """(exit status, last line, {step: line}, the changes that were passed). A cut verb ends by SIGKILL: status -9."""
        out = tempfile.TemporaryFile()
        said, saying = os.pipe()
        pid = os.fork()
        if pid == 0:
            status = 70
            try:
                os.close(said)
                os.dup2(out.fileno(), 1)
                sys.stdout = io.TextIOWrapper(io.FileIO(1, "w", closefd=False), encoding="utf-8", line_buffering=True)
                status = self.inside(argv, cut, power, on_tick)
                sys.stdout.flush()
                with os.fdopen(saying, "w") as fh:
                    fh.write(json.dumps(self.trace))
            except BaseException:
                traceback.print_exc()
            finally:
                os._exit(status)
        os.close(saying)
        with os.fdopen(said) as fh:
            trace = fh.read()
        _, ended = os.waitpid(pid, 0)
        out.seek(0)
        text = out.read().decode()
        out.close()
        lines = [json.loads(line) for line in text.splitlines() if line.startswith("{")]
        if raw:
            return text
        steps = {line["step"]: line for line in lines if "step" in line}
        return os.waitstatus_to_exitcode(ended), lines[-1] if lines else {}, steps, json.loads(trace or "[]")

    def inside(self, argv, cut, power, on_tick):
        """In the child: the script itself, with the ways in which it changes something made cuttable, and this host behind it."""
        self.cut, self.power, self.on_tick = cut, power, on_tick
        module = load()
        programs = Programs(self, real_run=module.run)
        self.synced = set()
        self.all_synced()
        real_sync = os.fsync

        def fsync(fd):
            real_sync(fd)
            st = os.fstat(fd)
            self.synced.add((st.st_ino, st.st_mtime_ns))
        os.fsync = fsync
        for name in ("put", "remove", "rename", "link", "make_dir", "remove_tree"):
            def cuttable(*args, _real=getattr(module, name), _name=name, **more):
                what = f"{_name} {args[0] if _name not in ('link', 'rename') else args[1]}"
                self.tick(f"before {what}")
                _real(*args, **more)
                self.tick(f"after {what}")
            setattr(module, name, cuttable)
        module.run, module.now, module.pause = programs, self.now, self.later
        module.over_socket, module.over_tailnet, module.free_bytes = programs.over_socket, programs.over_tailnet, lambda path: self.known.get("free", 1 << 40)
        os.environ.update(GANG_A_ROOT=self.root, GANG_A_REPO=self.p("/repo"))
        return module.main(list(argv))

    # ---- what happens on the host while no verb runs ------------------------------------------------------------------------

    def heal_comes(self, times=1, **more):
        """The timer, as systemd runs it: only when it is active. The unit is failed when it ends with another status than 0."""
        code = None
        for _ in range(times):
            if "gang-a-heal.timer" not in self.known["active"]:
                return code
            self.later(300)
            code, last, _, _ = self.run("heal", "--this-host", **more)
            if code == 1:
                with self.knowing() as k:
                    k["failed"] = sorted({*k["failed"], "gang-a-heal.service"})
        return code

    def reboot(self):
        """The host comes up again: /run and /tmp are empty, and each enabled unit starts by its own conditions."""
        for d in ("/run", "/tmp"):
            shutil.rmtree(self.p(d))
            os.makedirs(self.p(d))
        with self.knowing() as k:
            enabled, k["active"], k["running"], k["now"] = k["enabled"], [], {}, k["now"] + 60
        for unit in enabled:
            Programs(self).begin(unit)

    def note(self, text, word="vega", store=STORE):
        """The terminal, as he uses it. True when it was taken. Each note is of another day, for one day keeps one."""
        with self.knowing() as k:
            k["days"] = k.get("days", 0) + 1
        day = (datetime.date(2026, 12, 24) + datetime.timedelta(k["days"])).isoformat()
        code, _, _ = Programs(self)(["edu-academy-memory", *(["--store", self.p(store)] if store != STORE else []),
                                     "note", word, day, "--provenance", "teacher_confirmed", "--text", text])
        return code == 0

    def press(self, do, tap, *changes):
        """A press on the page: kept in the store with his key and device, then named in `presses` (contract R52, R56)."""
        self.apply(STORE, *changes, request=tap, actor={"agent": "t-1", "session": "phone"}, act=do)
        Programs(self).add_line("/var/lib/gang-a/service/presses", {"at": Programs(self).stamp(), "is": "kept", "tap": tap, "do": do})

    def save(self, tap, word="vega", day="2026-12-22", kind="daily_record", text="progress"):
        key = self.key(word)
        self.press("approve_text", tap, ("lesson_record", f"{key}|{day}", {"student": key, "day": day, "text": text, "state": "approved"}),
                   ("effect", f"e-{tap}", {"kind": kind, "student": key, "day": day, "state": "queued"}))

    def verdict(self, tap, word="vega"):
        self.press("judge_section", tap, ("lesson_decision", f"d-{tap}", {"student": self.key(word), "at": Programs(self).stamp()}))

    def key(self, word):
        return next(k for k, f in self.heads("student").items() if f["slug"] == word)

    def installed(self, *steps):
        """Runs the installation as far as a step, as the Lead would, and asserts that each part ends well."""
        def good(*argv):
            code, last, lines, _ = self.run(*argv)
            if code != 0:
                raise AssertionError((argv, last, list(lines.values())[-3:]))
        until = steps[0] if steps else "health"
        good("install", "--to", "release", "--binaries", self.p("/binaries"))
        if until == "release":
            return self
        for part in "12":
            good("rehearse", "--part", part, *(["--lists", self.p("/rehearsal-lists")] if part == "1" else []))
        if until == "rehearse":
            return self
        good("install", "--to", "database", "--word", WORDS["A"])
        if until == "database":
            return self
        good("install", "--word", WORDS["B"])
        return self


# ---- the same stand-ins as programs, for the tests of real processes -----------------------------------------------------------

def as_program():
    """`scratch_host.py <root> <program> <arguments>`: what a wrapper below the scratch root calls."""
    root, name, *args = sys.argv[1:]
    bed = Bed(root)
    slow = os.environ.get("GANG_A_SLOW") or (bed.known.get("slow") or {}).get(name)
    if slow:
        import time
        time.sleep(float(slow))
    code, out, err = Programs(bed)([name, *args], sys.stdin.buffer.read(), env=dict(os.environ))
    sys.stdout.buffer.write(out)
    sys.stderr.buffer.write(err)
    sys.exit(code)


if __name__ == "__main__":
    as_program()
