"""scripts/gang-a-install on an invented host (scratch_host.py): a title begins with the letter and number of its test in
specs/gang-a/install.md. Nothing here touches the machine it runs on: every path lies below a scratch root.

GANG_A_PART=2/4 runs every fourth cut, beginning with the second. Without it a small part is run, so that `./check python` stays
quick; GANG_A_PART=1/1 is every cut (specs/gang-a/install.md, "Requirements")."""
import atexit
import contextlib
import calendar
import fcntl
import hashlib
import io
import json
import os
import pathlib
import re
import shutil
import signal
import socket
import sqlite3
import stat
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import unittest
import unittest.mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from scratch_host import (  # noqa: E402
    ADDRESS, C1, C2, C3, DEFAULT_NETMAP, EVENING, FAKES, GUARD_DIR, KEEP, KINDS, LIVE, LOGIN, NAMES, OTHER, OTHER_V4, OTHER_V6,
    OWNER_V4, OWNER_V6, PC_IDENTITY, PC_KNOWN_HOSTS, PC_TARGET, PUPILS, REPO, SCRIPT, SELF_V4, SELF_V6, STORE, TEXTBOOK_DIR,
    TEXTBOOKS, WORDS, Bed, Programs, load, EDU_OPS_NEEDS)

PART, PARTS = map(int, os.environ.get("GANG_A_PART", "1/16").split("/"))
FREEZE, MARKER, STATE, KEPT = f"{STORE}/freeze.json", f"{STORE}/backend.json", f"{KEEP}/state.json", f"{KEEP}/kept"
CLOSED, RUNNER_CLOSED = f"{KEEP}/closed", f"{KEEP}/runner-closed"
NEIGHBOUR = f"{STORE}/academy_read.sqlite"
SERVICE, RUNNER, TIMER, BACKUP = "gang-a.service", "gang-a-runner.service", "gang-a-heal.timer", "ont-backup-academy.timer"
JOURNAL, PRESSES = "/var/lib/gang-a/runner/journal", "/var/lib/gang-a/service/presses"
RELEASE = ("install", "--to", "release", "--binaries", "@/binaries")
REHEARSE1 = ("rehearse", "--part", "1", "--lists", "@/rehearsal-lists")
DATABASE = ("install", "--to", "database", "--word", WORDS["A"])
INSTALL = ("install", "--word", WORDS["B"])
UPDATE = ("update", C2, "--readable-by", "@/proof.json")
DUMP = "/var/lib/agent-platform/chosen"


def argv_of(bed, argv):
    return [bed.p(a[1:]) if a.startswith("@") else a for a in argv]


def go(bed, *argv, **more):
    return bed.run(*argv_of(bed, argv), **more)


def well(bed, *argv, **more):
    code, last, steps, trace = go(bed, *argv, **more)
    if code != 0:
        raise AssertionError((argv[:4], code, last, list(steps.values())[-2:], bed.known.get("why")))
    return last, steps, trace


# ---- hosts at each safe place, made once and copied -------------------------------------------------------------------------

def rehearsed(bed):
    for part in "12":
        well(bed, *(REHEARSE1 if part == "1" else ("rehearse", "--part", part)))


def with_rehearsal(bed, commit):
    state = bed.json(STATE)
    rehearsals = state.setdefault("rehearsals", {})
    rehearsals[commit] = {
        "parts": ["1", "2"],
        "ok": True,
        "at": Programs(bed).stamp(),
        "memory": sha(bed.read("/usr/local/bin/edu-academy-memory")),
    }
    bed.write(STATE, state)


def switched(bed):
    well(bed, "on", "--word", WORDS["C"])


def moved_back(bed):
    well(bed, "install", "--undo", "move")


def updated(bed):
    with_rehearsal(bed, C2)
    well(bed, *UPDATE)


def used(bed):
    """An evening with the screen: a dump, then presses and notes after it, as V1 has them."""
    bed.later(3600)
    choose_dump(bed)
    bed.verdict("t-verdict-1")
    bed.verdict("t-verdict-2", "deneb")
    bed.save("t-save")
    bed.press("cancel_effect", "t-cancel", ("effect", "e-t-save", {**bed.heads("effect")["e-t-save"], "state": "cancelled"}))
    bed.note("after the dump, one")
    bed.note("after the dump, two", "deneb")


def choose_dump(bed):
    """The hourly backup as it is now, laid aside: the one that a restore is asked for."""
    Programs(bed).backup()
    made = bed.json("/var/lib/agent-platform/backup-academy/last.json")["backup"]
    bed.write(DUMP + "/" + os.path.basename(made), bed.read(made))


def dump_of(bed):
    return f"{DUMP}/{sorted(os.listdir(bed.p(DUMP)))[0]}"


def counted(bed):
    code, last, _, _ = go(bed, "restore", "--dump", dump_of(bed))
    assert code == 1 and last["error"]["code"] == "word_missing", last


def counted_for_six(bed):
    code, last, _, _ = go(bed, "back", "--version-6")
    assert code == 1 and last["error"]["code"] == "word_missing", last


def with_old_stores(bed):
    for n in ("academy_memory-6-20261101T120000Z.sqlite", "academy_memory-7-20261102T120000Z.sqlite"):
        bed.write(f"{KEPT}/{n}", b"invented")
    bed.write(f"{KEPT}/academy_memory-6-20261220T120000Z.sqlite", b"younger")


def fresh():
    bed = Bed.new()
    bed.write("/proof.json", {"commit": C2, "readable_by": [C1]})
    return bed


STAGES = {
    "fresh": (None, None),
    "release": ("fresh", lambda b: well(b, *RELEASE)),
    "rehearsed": ("release", rehearsed),
    "database": ("rehearsed", lambda b: well(b, *DATABASE)),
    "seven": ("database", moved_back),
    "installed": ("database", lambda b: well(b, *INSTALL)),
    "no runner": ("installed", lambda b: well(b, "install", "--undo", "runner")),
    "no tailnet": ("no runner", lambda b: well(b, "install", "--undo", "tailnet")),
    "on": ("installed", switched),
    "ready to update": ("installed", lambda b: with_rehearsal(b, C2)),
    "updated": ("installed", updated),
    "used": ("installed", used),
    "counted": ("used", counted),
    "counted for six": ("used", counted_for_six),
    "counted on sqlite": ("seven", lambda b: (choose_dump(b), b.later(60), b.note("after the dump, one"), counted(b))),
    "with old stores": ("installed", with_old_stores),
}
MADE = {}


def host(name):
    if name not in MADE:
        before, make = STAGES[name]
        MADE[name] = host(before) if before else fresh()
        if make:
            make(MADE[name])
    return MADE[name].copy()


@atexit.register
def leave_nothing():
    for bed in MADE.values():
        bed.gone()


# ---- what is read of a host ---------------------------------------------------------------------------------------------------

def looks(bed):
    """One sum over everything that a cut could leave: every name, size, inode and time, and what the stand-ins remember."""
    out = []
    for folder, dirs, files in os.walk(bed.root):
        for name in (*dirs, *files):
            path = os.path.join(folder, name)
            if not path.endswith("/world.json"):
                st = os.lstat(path)
                out.append((path, st.st_ino, st.st_size, st.st_mtime_ns if not stat.S_ISDIR(st.st_mode) else 0, st.st_mode))
    known = {k: v for k, v in bed.known.items() if k not in ("calls", "copy_calls", "now", "log", "busy")}
    return hashlib.sha256(repr((sorted(out), sorted(known.items()))).encode()).hexdigest()


def cuts_of(bed, argv):
    """[(number of the change, what comes next)]: every moment of a verb at which the host stands as at no moment before."""
    seen, out = set(), []
    code, last, steps, trace = go(bed, *argv, on_tick=lambda what: [what, looks(bed)])
    if code != 0:
        raise AssertionError((argv[:4], last, list(steps.values())[-2:]))
    for n, (what, sum_) in enumerate(trace, 1):
        if sum_ not in seen:
            seen.add(sum_)
            out.append((n, what))
    return out


def sha(data):
    return hashlib.sha256(data).hexdigest()


def rows(path):
    with contextlib.closing(sqlite3.connect(f"file:{path}?mode=ro", uri=True)) as c:
        return sha(repr([c.execute(f"SELECT * FROM {t} ORDER BY 1").fetchall() for t in ("schema_installs", "heads", "action_log")]).encode())


def stores(bed):
    """Every store file, kept store, dump and database with its bytes, and the marker of the move: what `heal` never touches."""
    out = {}
    for place in (STORE, f"{STORE}/backup", KEPT, "/pg", "/var/lib/agent-platform/pg/dumps-academy"):
        if bed.there(place):
            for name in sorted(os.listdir(bed.p(place))):
                if name.endswith((".sqlite", ".dump", ".gang-a-next", ".export")):
                    out[f"{place}/{name}"] = sha(bed.read(f"{place}/{name}"))
    marker = bed.json(MARKER)
    out[MARKER] = marker if marker != {"backend": "closed"} else None
    return out


def commit_of(bed):
    return bed.json("/opt/gang-a/current/provenance.json", {}).get("commit")


def end(bed):
    """What a verb leaves, without what differs from run to run by its time."""
    known, state = bed.known, bed.json(STATE, {})
    effects = {w: bed.json(f"/etc/gang-a/{w}.json", {}).get("effects") for w in ("service", "runner")}
    heads = {t: sorted(bed.heads(t)) for t in ("student", "observation", "lesson_record", "lesson_decision", "effect")}
    return {
        "frozen": bed.there(FREEZE), "marker": bed.json(MARKER), "next": bed.there(f"{STORE}/academy_memory.gang-a-next"),
        "side files": [s for s in ("-wal", "-shm", "-journal") if bed.there(LIVE + s)],
        "active": known["active"], "enabled": known["enabled"], "failed": known["failed"],
        "running": {u: (r["commit"], r["effects"]) for u, r in known["running"].items()},
        "version": bed.version_of(bed.file_of()), "cache beside it": bed.there(NEIGHBOUR), "notes": bed.notes(), "heads": heads,
        "effects": {k: e["state"] for k, e in bed.heads("effect").items()},
        "edu-ops": bed.json("/opt/edu-ops/current/provenance.json")["sourceCommit"],
        "binaries": [bed.json(f"/usr/local/bin/{n}")["build"] for n in ("edu", "edu-academy-memory")],
        "serve": known["serve"], "units": sorted(n for n in os.listdir(bed.p("/etc/systemd/system")) if n.startswith("gang-a")),
        "closed": bed.there(CLOSED), "runner-closed": bed.there(RUNNER_CLOSED), "restored": bed.there("/var/lib/gang-a/runner/restored"),
        "roles": bed.json(f"{STORE}/roles.json")["principals"], "release": commit_of(bed), "settings": effects,
        "host": bed.json("/etc/gang-a/host.json")["effects"], "open": state.get("open"), "checks": state.get("checks", []),
        "steps": sorted(state.get("steps", {})), "tmp": sorted(set(os.listdir(bed.p(f"{KEEP}/tmp"))) - {"move"}) if bed.there(f"{KEEP}/tmp") else [],
        "containers": known["containers"], "sent": known["sent"], "database": known.get("database", False),
        "scratch databases": sorted(n for n in os.listdir(bed.p("/pg")) if n != "academy.sqlite"),
        "partial": [n for n in os.listdir(bed.p("/opt/gang-a/releases")) if n.endswith(".partial")] if bed.there("/opt/gang-a/releases") else [],
        "removing": state.get("removing"), "kept old": bed.there(f"{KEPT}/academy_memory-6-20261101T120000Z.sqlite"),
    }


def differs(a, b):
    return {k: (a[k], b[k]) for k in a if a[k] != b[k]}


def release_is_whole(bed):
    """The active release holds every file of its provenance, with these bytes."""
    if not bed.there("/opt/gang-a/current"):
        return True
    base = bed.p("/opt/gang-a/current") + "/"
    made = json.loads(pathlib.Path(base, "provenance.json").read_text() or "null")
    return bool(made) and all(want.startswith("-> ") or sha(pathlib.Path(base, name).read_bytes()) == want for name, want in made["sha256"].items())


# ---- every verb that changes something, from the place where it begins -------------------------------------------------------

VERBS = {
    "install --to release": ("fresh", RELEASE),
    "rehearse": ("release", REHEARSE1),
    "install --to database": ("rehearsed", DATABASE),
    "install": ("database", INSTALL),
    "undo edu-ops": ("release", ("install", "--undo", "edu-ops")),
    "undo memory": ("release", ("install", "--undo", "memory")),
    "undo database": ("release", ("install", "--undo", "database")),
    "undo release": ("release", ("install", "--undo", "release")),
    "undo schema": ("seven", ("install", "--undo", "schema")),
    "undo move": ("database", ("install", "--undo", "move")),
    "undo service": ("no tailnet", ("install", "--undo", "service")),
    "undo tailnet": ("no runner", ("install", "--undo", "tailnet")),
    "undo runner": ("installed", ("install", "--undo", "runner")),
    "on": ("installed", ("on", "--word", WORDS["C"])),
    "off": ("on", ("off",)),
    "update": ("ready to update", UPDATE),
    "undo": ("updated", ("undo",)),
    "back": ("used", ("back",)),
    "left": ("used", ("left",)),
    "back --version-6": ("counted for six", ("back", "--version-6", "--word", WORDS["F"])),
    "restore": ("counted", ("restore", "--word", WORDS["D"])),
    "restore on SQLite": ("counted on sqlite", ("restore", "--word", WORDS["D"])),
    "remove-old": ("with old stores", ("remove-old", "--word", WORDS["E"])),
}


class Case(unittest.TestCase):
    maxDiff = None

    def setUp(self):
        self.wrong = []

    def tearDown(self):
        # Every cut is tried, and the first of them that went wrong are shown together.
        if self.wrong:
            self.fail(f"{len(self.wrong)} wrong:\n" + "\n".join(str(w)[:1500] for w in self.wrong[:6]))

    def refused(self, code, bed, *argv):
        status, last, _, _ = go(bed, *argv)
        self.assertEqual((status, last.get("error", {}).get("code")), (1, code), last)
        return last

    def bed(self, name):
        bed = host(name)
        self.addCleanup(bed.gone)
        return bed


def each_verb(cls):
    """One test for each verb, so that a report names the verb and a run can be narrowed to one."""
    for name in VERBS:
        def test(self, name=name):
            self.over_every_cut(name)
        test.__doc__ = f"{cls.title}: {name}"
        setattr(cls, "test_" + "".join(c if c.isalnum() else "_" for c in f"{cls.title.split(':')[0]} {name}"), test)
    return cls


WHOLE = {}


class Cut(Case):
    """Runs one verb, cuts a copy of its host at every moment that leaves another state, and hands each on."""

    def over_every_cut(self, name, **how):
        stage, argv = VERBS[name]
        base = self.bed(stage)
        if name not in WHOLE:  # the same for each class: one host, one clock, one course
            whole = base.copy()
            WHOLE[name] = cuts_of(whole, argv), end(whole)
            whole.gone()
        cuts, expected = WHOLE[name]
        self.assertGreater(len(cuts), 3)
        for i, (n, what) in enumerate(cuts):
            if i % PARTS != PART - 1:
                continue
            bed = base.copy()
            try:
                status, _, _, _ = go(bed, *argv, cut=n, **how)
                self.assertEqual(status, -signal.SIGKILL, (name, n, what))
                self.after_the_cut(name, bed, argv, expected, f"{name}, cut {n} at {what}")
            except Exception as e:  # noqa: BLE001 - one cut that goes wrong must not hide the others
                self.wrong.append(f"{name}, cut {n} at {what}: {type(e).__name__} {e}")
            finally:
                bed.gone()

    def again(self, bed, argv, expected, where, alike=()):
        """The same command by a person. It had ended already when nothing is open and the host stands as at its end, but for
        the timer of `heal`, which then ends itself."""
        if bed.json(STATE, {}).get("open") is None and set(differs(end(bed), expected)) <= {"active", "enabled"}:
            bed.heal_comes(1)
            return True
        code, last, steps, _ = go(bed, *argv)
        if code == 0:
            return True
        if last["error"]["code"] in alike:
            return False
        self.wrong.append((where, last, [s for s in steps.values() if not s["ok"]]))
        return False


@each_verb
class K1RunAgain(Cut):
    title = "K1: killed anywhere and run again, a verb ends as if it had not been killed"

    def after_the_cut(self, name, bed, argv, expected, where):
        if self.again(bed, argv, expected, where) and (d := differs(end(bed), expected)):
            self.wrong.append((where, d))


def units_after(name, bed):
    """(the service runs, the runner runs) after `heal`, by the table of "When it is cut"; None where the table leaves them alone."""
    open_ = bed.json(STATE, {}).get("open")
    if open_ is None or "gang-a.service" not in os.listdir(bed.p("/etc/systemd/system")) or name in ("remove-old", "undo move"):
        return None
    if name in ("on", "off", "update", "undo"):
        return None if open_["step"] == "build" else (True, False)
    if name == "back" or name == "back --version-6":
        return (True, False) if open_["step"] in ("a", "b") else (False, False)
    return False, False


HEALS = ("systemctl", "ont", "docker", "ap-academy-move")


class Healed(Cut):
    def heal(self, bed, where, armed):
        before, called = stores(bed), len(bed.known["calls"])
        code = bed.heal_comes(2)
        if before != stores(bed):  # K5
            self.wrong.append((where, "heal changed a store", differs(before, stores(bed)) if before.keys() == stores(bed).keys() else "names"))
        for call in bed.known["calls"][called:]:
            if call[0] not in HEALS or (call[0] == "ap-academy-move" and call[1:] != ["lift"]):
                self.wrong.append((where, "heal called", call[:3]))
        open_ = bed.json(STATE, {}).get("open")
        if open_ and armed and (code != 1 and code is not None or "gang-a-heal.service" not in bed.known["failed"]):
            self.wrong.append((where, "nobody is told", code))
        return open_

    def stands(self, name, bed, where, open_):
        """What the table says: the store lifted, a note taken, the backup on, no rehearsal left, the units as named."""
        faults = []
        if bed.there(FREEZE) or bed.json(MARKER, {}).get("backend") == "closed":
            faults.append(("frozen", bed.json(FREEZE), bed.json(STATE).get("healed")))
        elif not bed.note("a line at the next lesson"):
            faults.append("the terminal cannot write")
        if BACKUP not in bed.known["active"]:
            faults.append("no backup")
        if bed.known["containers"]:
            faults.append("a container is left")
        if not release_is_whole(bed):
            faults.append("current names a half release")
        expected = units_after(name, bed)
        found = tuple(u in bed.known["active"] for u in (SERVICE, RUNNER))
        if expected is not None and found != expected:
            faults.append(("units", found, "instead of", expected))
        if bed.known["sent"]:
            faults.append(("sent", bed.known["sent"]))
        if open_:
            code, _, steps, _ = go(bed, "status")
            cut = steps["status"]["cut"]
            if code != 0 or (cut["verb"], cut["step"]) != (open_["verb"], open_["step"]):
                faults.append(("status", cut))
        if faults:
            self.wrong.append((where, *faults))


# After a note of his, a way back that would lose it is refused, and says so.
MAY_REFUSE = {"undo schema": ("actions_since",), "restore": ("counts_changed",), "restore on SQLite": ("counts_changed",)}


@each_verb
class K2Healed(Healed):
    title = "K2: cut anywhere, within ten minutes the terminal writes again, and the verb goes on from there with his notes"

    def after_the_cut(self, name, bed, argv, expected, where):
        armed = TIMER in bed.known["active"]
        open_ = self.heal(bed, where, armed)
        self.stands(name, bed, where, open_)
        bed.note("a second line", "deneb")
        notes = {"a line at the next lesson", "a second line"}
        if open_ is None:
            expected = {**expected, "notes": sorted({*expected["notes"], *notes})}
        if self.again(bed, argv, expected, where, MAY_REFUSE.get(name, ())):
            d = {k: v for k, v in differs(end(bed), expected).items() if k != "notes"}
            if d:
                self.wrong.append((where, d))
        if missing := notes - set(bed.notes()):
            self.wrong.append((where, "lost", missing))
        if bed.there(FREEZE) or bed.json(MARKER, {}).get("backend") == "closed" or BACKUP not in bed.known["active"]:
            self.wrong.append((where, "left frozen, shut or without a backup"))


@each_verb
class K3PowerLost(Healed):
    title = "K3: the power goes, what was not synced is empty, /run and /tmp are gone: the same within ten minutes of the boot"

    def over_every_cut(self, name):
        super().over_every_cut(name, power=True)

    def after_the_cut(self, name, bed, argv, expected, where):
        armed = TIMER in bed.known["enabled"]
        bed.reboot()
        if bed.known["sent"]:
            self.wrong.append((where, "sent by a boot"))
        self.stands(name, bed, where, self.heal(bed, where, armed))


class K3Children(Case):
    """Real processes: the script is killed while a program that it called goes on."""

    def real(self, stage):
        """The scratch host with a wrapper in the place of every program, and the real clock."""
        bed = self.bed(stage)
        here = json.loads(bed.read("/etc/gang-a/host.json"))
        bed.write("/etc/gang-a/host.json", {**here, "lesson_hours": ["29:59", "00:00"]})
        with bed.knowing() as k:
            k["now"] = time.time()
        for path in load().PROGRAMS.values():
            if not path.endswith("edu-academy-memory"):
                bed.write(path, f'#!/bin/sh\nexec {sys.executable} -B {pathlib.Path(__file__).with_name("scratch_host.py")} {bed.root} {path.split("/")[-1]} "$@"\n', 0o755)
        return bed

    def start(self, bed, *argv, **env):
        return subprocess.Popen([sys.executable, "-B", str(SCRIPT), *argv], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                                env={"PATH": "/usr/bin:/bin", "GANG_A_ROOT": bed.root, "GANG_A_REPO": bed.p("/repo"), **env})

    def wait_for(self, what, seconds=30):
        deadline = time.monotonic() + seconds
        while not what():
            self.assertLess(time.monotonic(), deadline, "it did not come to pass")
            time.sleep(0.05)

    def test_k3_heal_waits_for_a_child_that_outlived_the_script(self):
        bed = self.real("release")
        with bed.knowing() as k:
            k["slow"] = {"ap-academy-move": 3}
        script = self.start(bed, "install", "--undo", "database")
        self.addCleanup(script.stdout.close)
        self.wait_for(lambda: bed.json(STATE, {}).get("open") and subprocess.run(["pgrep", "-f", f"{bed.root} ap-academy-move"], capture_output=True).returncode == 0)
        script.kill()
        script.wait()
        first = self.start(bed, "heal")
        said = json.loads(first.communicate()[0].splitlines()[-1])
        self.assertEqual((first.returncode, said.get("waits")), (0, True), said)
        with bed.knowing() as k:
            k["slow"] = {}

        def free():
            with open(bed.p(f"{KEEP}/lock"), "ab") as fh:
                try:
                    fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    return False
            return True
        self.wait_for(free)
        second = self.start(bed, "heal")
        said = json.loads(second.communicate()[0].splitlines()[-1])
        self.assertEqual((second.returncode, said["error"], said["verb"]), (1, "verb_cut", "install --undo"), said)
        self.assertFalse(bed.there(FREEZE))
        self.assertTrue(bed.note("a line at the next lesson"))

    def test_k3_a_signal_lets_the_script_do_what_heal_would(self):
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            with self.subTest(number):
                bed = self.real("release")
                with bed.knowing() as k:
                    k["slow"] = {"ap-academy-move": 2}
                script = self.start(bed, "install", "--undo", "database")
                self.wait_for(lambda: bed.json(STATE, {}).get("open") and subprocess.run(["pgrep", "-f", f"{bed.root} ap-academy-move"], capture_output=True).returncode == 0)
                script.send_signal(number)
                said = [json.loads(line) for line in script.communicate()[0].splitlines()]
                self.assertEqual((script.returncode, said[-1]["error"]["code"]), (1, "signal"), said[-1])
                self.assertIn("healed", bed.json(STATE))
                self.assertIn(BACKUP, bed.known["active"])
                self.assertNotIn(TIMER, bed.known["active"])

    def test_k3_a_verb_that_hangs_is_told_after_an_hour(self):
        bed = self.real("release")
        bed.write(STATE, {**bed.json(STATE), "open": {"run": "r", "verb": "rehearse", "key": "1", "step": "rehearse", "at": time.time() - 3700, "scratch": []}})
        with open(bed.p(f"{KEEP}/lock"), "ab") as fh:
            fcntl.flock(fh, fcntl.LOCK_EX)
            heal = self.start(bed, "heal")
            said = json.loads(heal.communicate()[0].splitlines()[-1])
        self.assertEqual((heal.returncode, said["error"]), (1, "verb_hangs"))

    def test_k3_the_copy_that_heal_runs_is_the_script_that_began_the_verb(self):
        bed = self.bed("fresh")
        go(bed, *RELEASE, cut=60)
        self.assertEqual(bed.read(f"{KEEP}/heal/gang-a-install"), SCRIPT.read_bytes())
        unit = bed.read("/etc/systemd/system/gang-a-heal.service").decode()
        self.assertIn(f"{KEEP}/heal/gang-a-install heal --this-host", unit)

    def test_k3_status_changes_nothing(self):
        bed = self.real("release")
        kept = {p: v for p, v in self.files(bed).items() if p != "/world.json"}
        script = self.start(bed, "status")
        said = [json.loads(line) for line in script.communicate()[0].splitlines()]
        self.assertEqual(script.returncode, 0, said)
        self.assertEqual({p: v for p, v in self.files(bed).items() if p != "/world.json"}, kept)

    def files(self, bed):
        return {os.path.join(d, n)[len(bed.root):]: os.lstat(os.path.join(d, n)).st_mtime_ns for d, _, names in os.walk(bed.root) for n in names}


class K3Heal(Case):
    def test_k3_heal_killed_anywhere_and_started_again_ends_the_same(self):
        for name, at_ in (("install --to database", "before rename"), ("install", "before systemctl restart"), ("restore", "after COMMIT"),
                          ("undo move", "move: marked"), ("rehearse", "before ap-academy-rehearse")):
            stage, argv = VERBS[name]
            base = self.bed(stage)
            whole = base.copy()
            trace = go(whole, *argv)[3]
            whole.gone()
            wanted = [n for n, what in enumerate(trace, 1) if what.startswith(at_)] or [len(trace) // 2]
            go(base, *argv, cut=wanted[0])
            healed = base.copy()
            cuts = cuts_of_heal(healed)
            expected = {**end(healed), "failed": None}
            for n in cuts[PART - 1::PARTS]:
                bed = base.copy()
                bed.later(300)
                bed.run("heal", cut=n)
                bed.heal_comes(2)
                if d := differs({**end(bed), "failed": None}, expected):
                    self.wrong.append((name, f"heal cut {n}", d))
                bed.gone()
            healed.gone()


def cuts_of_heal(bed):
    bed.later(300)
    seen, out = set(), []
    for n, (_, sum_) in enumerate(bed.run("heal", on_tick=lambda what: [what, looks(bed)])[3], 1):
        if sum_ not in seen:
            seen.add(sum_)
            out.append(n)
    return out


class K4Swap(Case):
    SWAPS = ("install --to database", "undo schema", "restore on SQLite", "back --version-6")

    def test_k4_a_line_written_between_any_two_changes_is_refused_or_in_the_live_store(self):
        for name in self.SWAPS:
            stage, argv = VERBS[name]
            bed, taken = self.bed(stage), self.bed("fresh").p("/taken")

            def writer(what):
                n = bed.ticks
                try:
                    good = bed.note(f"line {n}")
                except Exception:  # noqa: BLE001 - whatever the engine says to a writer in the middle, it did not take the line
                    good = False
                if good:
                    with open(taken, "a", encoding="utf-8") as fh:
                        fh.write(f"line {n}\n")
            code, last, _, trace = go(bed, *argv, on_tick=writer)
            lines = pathlib.Path(taken).read_text().split("\n")[:-1]
            os.unlink(taken)
            with self.subTest(name):
                # A way back that would lose a line is refused; then the line stays where it was taken.
                self.assertTrue(code == 0 or last["error"]["code"] in ("actions_since", "counts_changed", "live_differs"), last)
                self.assertGreater(len(lines), 3)
                self.assertLess(len(lines), len(trace))
                self.assertEqual(set(lines) - set(bed.notes()), set())

    def test_k4_a_reader_that_stays_stops_the_swap_and_nothing_is_renamed(self):
        for name in self.SWAPS[:3]:
            stage, argv = VERBS[name]
            bed = self.bed(stage)
            os.makedirs(bed.p("/proc/999/fd"))
            bed.write("/proc/999/comm", b"ont\n")
            os.symlink(bed.p(LIVE), bed.p("/proc/999/fd/5"))
            before = bed.version_of(bed.file_of())
            code, last, _, _ = go(bed, *argv)
            with self.subTest(name):
                self.assertEqual((code, last["error"]["code"]), (1, "store_in_use"), last)
                self.assertIn("999", last["error"]["detail"])
                self.assertEqual(bed.version_of(bed.file_of()), before)
                self.assertTrue(bed.note("the reader writes later"))
                self.assertIn("the reader writes later", bed.notes())

    def test_k4_an_engine_that_was_started_on_the_store_counts_as_a_reader(self):
        bed = self.bed("rehearsed")
        os.makedirs(bed.p("/proc/998/fd"))
        bed.write("/proc/998/comm", b"ont\n")
        bed.write("/proc/998/environ", b"")
        bed.write("/proc/998/cmdline", f"ont\0--sql-store\0{bed.p(STORE)}\0mcp\0".encode())
        self.assertIn("998", self.refused("store_in_use", bed, *DATABASE)["error"]["detail"])

    def test_k4_the_door_is_shut_while_the_file_is_changed(self):
        bed, seen = self.bed("rehearsed"), self.bed("fresh").p("/seen")

        def look(what):
            if what == f"before rename {LIVE}":
                with open(seen, "a", encoding="utf-8") as fh:
                    fh.write(json.dumps([bed.json(MARKER), bed.there(FREEZE), [s for s in ("-wal", "-shm") if bed.there(LIVE + s)]]) + "\n")
        well(bed, *DATABASE, on_tick=look)
        self.assertEqual([json.loads(line) for line in pathlib.Path(seen).read_text(encoding="utf-8").splitlines()], [[{"backend": "closed"}, True, []]])


class K5Stays(Case):
    """Where the store is not whole, or the freeze is not ours, it stays, and the next try comes."""

    def frozen(self, stage, name, moment):
        stage_, argv = VERBS[name]
        bed = self.bed(stage or stage_)
        probe = bed.copy()
        trace = go(probe, *argv)[3]
        probe.gone()
        n = next(n for n, what in enumerate(trace, 1) if what.startswith(moment))
        go(bed, *argv, cut=n)
        return bed

    def stays(self, bed, why):
        self.assertEqual(bed.heal_comes(1), 1)
        self.assertTrue(bed.there(FREEZE))
        self.assertIn(why, str(bed.json(STATE)["healed"]["why"]))
        self.assertIn(TIMER, bed.known["active"])
        self.assertIn("gang-a-heal.service", bed.known["failed"])

    def test_k5_a_live_file_cut_short_stays_frozen(self):
        bed = self.frozen(None, "install --to database", f"before rename {LIVE}")
        os.truncate(bed.p(LIVE), 200)
        self.stays(bed, "store_not_whole")

    def test_k5_a_foreign_freeze_stays(self):
        bed = self.frozen(None, "install --to database", f"before rename {LIVE}")
        bed.write(FREEZE, {"reason": "somebody else"})
        self.stays(bed, "freeze_foreign")

    def test_k5_a_freeze_of_another_run_is_foreign(self):
        bed = self.frozen(None, "install --to database", f"before rename {LIVE}")
        bed.write(FREEZE, {"reason": "gang-a-install", "run": "20260101T000000Z"})
        self.stays(bed, "freeze_foreign")

    def test_k5_a_database_that_does_not_answer_stays_frozen_until_it_does(self):
        for name, moment, why in (("undo move", "move: frozen", "store_frozen"), ("restore", "inside psql", "store_not_whole")):
            with self.subTest(name):
                bed = self.frozen(None, name, moment)
                with bed.knowing() as k:
                    k["server_down"] = True
                self.stays(bed, why)
                with bed.knowing() as k:
                    k["server_down"] = False
                bed.heal_comes(1)
                self.assertFalse(bed.there(FREEZE))
                self.assertTrue(bed.note("the terminal again"))
                self.assertNotIn(TIMER, bed.known["active"])

    def test_k5_after_a_cut_every_other_verb_is_refused_and_off_is_taken(self):
        bed = self.frozen(None, "on", "before systemctl restart")
        bed.heal_comes(1)
        self.refused("cut_open", bed, *UPDATE)
        self.refused("cut_open", bed, "remove-old")
        well(bed, "off")
        self.assertNotIn(RUNNER, bed.known["active"])
        self.assertTrue(bed.there(RUNNER_CLOSED))

    def test_k5_nothing_is_changed_when_the_timer_cannot_be_armed(self):
        bed = self.bed("fresh")
        with bed.knowing() as k:
            k["no_timer"] = True
        before = end(bed)
        self.refused("heal_not_armed", bed, *RELEASE)
        self.assertEqual({k for k in differs(end(bed), before)} - {"units"}, set())


class I1Installed(Case):
    def test_i1_install_undo_and_install_again_leave_the_same(self):
        bed = self.bed("fresh")
        for n in ("edu", "edu-academy-memory"):
            bed.write(f"/usr/local/bin/{n}.prev", {"name": n, "words": False, "build": "much older"}, 0o755)
        before = end(bed)
        well(bed, *RELEASE)
        first = end(bed)
        for step in ("release", "database", "memory", "edu-ops"):
            well(bed, "install", "--undo", step)
        after = end(bed)
        self.assertEqual(after["binaries"], ["old", "old"])
        self.assertEqual({k: v for k, v in differs(after, before).items() if k not in ("units",)}, {})
        well(bed, *RELEASE)
        self.assertEqual(differs(end(bed), first), {})

    def test_i1_the_second_run_changes_nothing(self):
        bed = self.bed("release")
        before = {**stores(bed), **end(bed)}
        _, steps, _ = well(bed, *RELEASE)
        self.assertEqual([s.get("changed") for s in steps.values()], [False] * 4)
        self.assertEqual({**stores(bed), **end(bed)}, before)

    def test_i1_a_dirty_tree_and_an_unmerged_commit_are_refused(self):
        bed = self.bed("fresh")
        with bed.knowing() as k:
            k["dirty"] = True
        self.refused("tree_dirty", bed, *RELEASE)
        with bed.knowing() as k:
            k.update(dirty=False, head=OTHER)
        self.refused("not_merged", bed, *RELEASE)
        self.assertFalse(bed.there("/opt/gang-a"))

    def test_i1_an_edu_ops_without_what_gang_a_needs_is_refused(self):
        for lacks in EDU_OPS_NEEDS:
            bed = self.bed("fresh")
            with bed.knowing() as k:
                k["edu_ops_brings"] = [n for n in EDU_OPS_NEEDS if n != lacks]
            self.assertEqual(self.refused("edu_ops_old", bed, *RELEASE)["error"]["detail"], lacks)

    def test_i1_what_edu_ops_needs_is_in_this_tree(self):
        self.assertEqual(load().EDU_OPS_NEEDS, EDU_OPS_NEEDS)
        for name in EDU_OPS_NEEDS:
            self.assertTrue((REPO / name).is_file(), name)

    def test_i1_the_real_books_of_the_host_go_into_a_release_and_nothing_else_does(self):
        bed = self.bed("fresh")
        well(bed, *RELEASE)
        release = f"/opt/gang-a/releases/{os.path.basename(os.readlink(bed.p('/opt/gang-a/current')))}"
        place = f"{release}/modules/academy-workbench/tools/edu-ops/data"
        self.assertEqual(sorted(os.listdir(bed.p(place))), sorted(TEXTBOOKS))
        made = bed.json(f"{release}/provenance.json")
        for name, text in TEXTBOOKS.items():
            self.assertEqual(bed.read(f"{place}/{name}"), text.encode())
            self.assertEqual(os.stat(bed.p(f"{place}/{name}")).st_mode & 0o777, 0o644)
            self.assertEqual(made["textbooks"][name], hashlib.sha256(text.encode()).hexdigest())
            self.assertEqual(made["sha256"][f"modules/academy-workbench/tools/edu-ops/data/{name}"], made["textbooks"][name])

    def test_i1_the_invented_books_or_none_are_refused_before_anything_is_changed(self):
        for name, text in TEXTBOOKS.items():
            invented = (REPO / "modules/academy-workbench/tools/edu-ops/data" / name).read_text(encoding="utf-8")
            cases = [("textbooks_missing", None), ("textbooks_missing", "{"), ("textbooks_missing", "[]"), ("textbooks_missing", json.dumps({**json.loads(text), "records": []})),
                     ("textbooks_missing", json.dumps({**json.loads(text), "schemaVersion": "another/1"})), ("textbooks_invented", invented)]
            for code, given in cases:
                bed = self.bed("fresh")
                path, before = f"{TEXTBOOK_DIR}/{name}", os.readlink(bed.p("/opt/edu-ops/current"))
                if given is None:
                    os.unlink(bed.p(path))
                else:
                    bed.write(path, given, 0o600)
                self.assertEqual(self.refused(code, bed, *RELEASE)["error"]["detail"], path)
                self.assertFalse(bed.there("/opt/gang-a"))
                self.assertEqual(os.readlink(bed.p("/opt/edu-ops/current")), before)

    def test_i1_books_that_are_gone_stop_the_next_install_and_the_release_stays(self):
        bed = self.bed("fresh")
        well(bed, *RELEASE)
        active, before = os.readlink(bed.p("/opt/gang-a/current")), sorted(os.listdir(bed.p("/opt/gang-a/releases")))
        with bed.knowing() as k:
            k["head"] = C2
        bed.sign_binaries(C2)
        os.unlink(bed.p(f"{TEXTBOOK_DIR}/textbook-structure-lms.json"))
        self.refused("textbooks_missing", bed, *RELEASE)
        self.assertEqual((os.readlink(bed.p("/opt/gang-a/current")), sorted(os.listdir(bed.p("/opt/gang-a/releases")))), (active, before))

    def test_i1_binaries_of_another_commit_or_with_other_bytes_are_refused(self):
        bed = self.bed("fresh")
        bed.sign_binaries(C2)
        self.refused("binaries_foreign", bed, *RELEASE)
        bed.sign_binaries(C1)
        bed.write("/binaries/release/edu", b"{}", 0o755)
        self.refused("binaries_foreign", bed, *RELEASE)

    def test_i1_too_little_room_is_refused(self):
        bed = self.bed("fresh")
        with bed.knowing() as k:
            k["free"] = 9 << 30
        self.refused("disk_floor", bed, *RELEASE)

    def test_i2_a_changed_file_of_a_release_is_refused(self):
        bed = self.bed("updated")
        older = next(n for n in os.listdir(bed.p("/opt/gang-a/releases")) if n.startswith(C1[:12]))
        bed.write(f"/opt/gang-a/releases/{older}/page/index.html", b"changed")
        self.refused("release_changed", bed, "undo")
        self.assertEqual(commit_of(bed), C2)

    def test_i2_of_four_releases_three_stay(self):
        bed = self.bed("updated")
        with_rehearsal(bed, C3)
        for commit, before in ((C3, C2), (C1, C3)):
            bed.write("/proof.json", {"commit": commit, "readable_by": [before]})
            bed.later(60)
            well(bed, "update", commit, "--readable-by", "@/proof.json")
        self.assertEqual(len(os.listdir(bed.p("/opt/gang-a/releases"))), 3)

    def test_i3_journal_and_presses_are_what_the_two_processes_wrote(self):
        bed = self.bed("installed")
        with_rehearsal(bed, C2)
        for n in range(5):
            bed.verdict(f"t-{n}")
        presses, journal = bed.read(PRESSES), bed.read(JOURNAL)
        for argv in (UPDATE, ("undo",), ("back",), DATABASE, INSTALL):
            bed.later(60)
            well(bed, *argv)
            self.assertTrue(bed.read(PRESSES).startswith(presses), argv)
            self.assertTrue(bed.read(JOURNAL).startswith(journal), argv)
        self.assertEqual(bed.read(PRESSES), presses)
        self.assertEqual({json.loads(line)["is"] for line in bed.read(JOURNAL).splitlines()}, {"restored"})

    def test_i3_a_journal_that_is_gone_is_never_begun_anew_over_an_effect(self):
        bed = self.bed("installed")
        bed.save("t-1")
        well(bed, "install", "--undo", "runner")
        os.unlink(bed.p(JOURNAL))
        self.refused("journal_missing", bed, *INSTALL)
        self.assertFalse(bed.there(JOURNAL))

    def test_i3_step_runner_refuses_without_presses_and_after_cut_before_first(self):
        bed = self.bed("installed")
        well(bed, "install", "--undo", "runner")
        os.unlink(bed.p(JOURNAL))
        os.unlink(bed.p(PRESSES))
        script = load()
        script.ROOT = bed.root
        programs = Programs(bed)
        script.run, script.now, script.pause = programs, bed.now, bed.later
        script.over_socket, script.over_tailnet = programs.over_socket, programs.over_tailnet
        calls_before = len(bed.known["calls"])
        for content in (None, b""):
            if content is not None:
                bed.write(PRESSES, content)
            with self.assertRaises(script.Stop) as stopped:
                script.Install().step_runner()
            self.assertEqual(stopped.exception.code, "presses_missing")
            self.assertFalse(bed.there(JOURNAL))
        self.assertFalse([c for c in bed.known["calls"][calls_before:] if c[0] == "bun" and any("runner/main.ts" in a for a in c)])

        bed = self.bed("database")
        probe = bed.copy()
        trace = well(probe, *INSTALL)[2]
        probe.gone()
        first = next(i for i, what in enumerate(trace, 1) if what.startswith("before bun ") and "runner/main.ts" in what)
        go(bed, *INSTALL, cut=first)
        self.assertFalse(bed.there(JOURNAL))
        if bed.there(PRESSES):
            os.unlink(bed.p(PRESSES))
        bed.heal_comes(1)
        seen = bed.p("/seen")

        def watch(what):
            if what.startswith("before bun ") and "runner/main.ts" in what:
                with open(seen, "a", encoding="utf-8") as fh:
                    fh.write(json.dumps(bed.there(PRESSES) and os.path.getsize(bed.p(PRESSES)) > 0) + "\n")
        well(bed, *INSTALL, on_tick=watch)
        self.assertEqual([json.loads(line) for line in pathlib.Path(seen).read_text(encoding="utf-8").splitlines()], [True])
        self.assertTrue(bed.there(JOURNAL))

    def test_i4_write_settings_writes_current_members_and_never_unlocked(self):
        bed = self.bed("installed")
        service, runner = bed.json("/etc/gang-a/service.json"), bed.json("/etc/gang-a/runner.json")
        self.assertEqual(service.get("journal"), JOURNAL)
        self.assertEqual(service.get("presses"), PRESSES)
        self.assertEqual(service.get("runner"), "/run/gang-a-runner/ask.sock")
        self.assertEqual(service.get("runner_says"), "/run/gang-a-runner/says.json")
        self.assertEqual(service.get("effects"), "off")
        self.assertNotIn("unlocked", service)
        self.assertNotIn("first_day", service)
        self.assertEqual(runner.get("presses"), PRESSES)
        self.assertEqual(runner.get("runner_says"), "/run/gang-a-runner/says.json")
        self.assertEqual(runner.get("effects"), "off")
        self.assertNotIn("unlocked", runner)

    def test_i4_scratch_host_matches_settings_json_and_refuses_bad_settings(self):
        import scratch_host
        self.assertEqual(scratch_host.KNOWN, json.loads((REPO / "deploy/gang-a/settings.json").read_text()))
        bed = self.bed("installed")
        programs = Programs(bed)
        for which, required in (("service", "journal"), ("runner", "presses")):
            original = bed.json(f"/etc/gang-a/{which}.json")
            missing = {k: v for k, v in original.items() if k != required}
            bed.write(f"/etc/gang-a/{which}.json", missing)
            self.assertEqual(programs.process(which), f"{which}: settings", (which, "missing", required))
            bed.write(f"/etc/gang-a/{which}.json", {**original, "unlocked": []})
            self.assertEqual(programs.process(which), f"{which}: settings", (which, "unknown"))
            bed.write(f"/etc/gang-a/{which}.json", original)


class Tailnet(Case):
    def foreign(self, bed):
        return {m: {k: v for k, v in e.items() if "8444" not in k} for m, e in bed.known["serve"].items()}

    def test_t1_the_entries_of_others_stay_as_they_were(self):
        bed = self.bed("database")
        before = bed.known["serve"]
        well(bed, *INSTALL)
        self.assertEqual(self.foreign(bed), before)
        self.assertEqual(bed.known["serve"]["Web"][f"{ADDRESS}:8444"], {"Handlers": {"/": {"Proxy": "unix:/run/gang-a/page.sock"}}})
        well(bed, "install", "--undo", "runner")
        well(bed, "install", "--undo", "tailnet")
        self.assertEqual(self.foreign(bed), before)
        self.assertNotIn("8444", json.dumps(bed.known["serve"]))
        self.assertFalse([c for c in bed.known["calls"] if c[0] == "tailscale" and ("reset" in c or "funnel" in c)])

    def test_t2_a_port_with_funnel_or_with_another_answer_is_taken_off_again(self):
        for fault in ("funnel", "other_answers", "serve_spoils"):
            with self.subTest(fault):
                bed = self.bed("database")
                with bed.knowing() as k:
                    k[fault] = True
                self.refused("tailnet_wrong", bed, *INSTALL)
                self.assertNotIn("8444", json.dumps(bed.known["serve"]))
                self.assertNotIn(RUNNER, bed.known["active"])

    def test_t2_a_proxy_that_passes_a_login_through_is_taken_off_again(self):
        for state in ("database", "installed"):
            with self.subTest(state):
                bed = self.bed(state)
                with bed.knowing() as k:
                    k["pass_through"] = True
                last = self.refused("tailnet_wrong", bed, *INSTALL)
                self._no_tailnet_secrets(json.dumps(last))
                self.assertIn("login", last["error"]["detail"])
                self.assertNotIn("8444", json.dumps(bed.known["serve"]))
                if state == "database":
                    self.assertNotIn(RUNNER, bed.known["active"])

    def test_t2_entries_changed_before_serve_stop_without_changing_anything(self):
        bed = self.bed("database")
        before_calls = len(bed.known["calls"])
        with bed.knowing() as k:
            k["serve_changes_before_set"] = True
        last = self.refused("tailnet_wrong", bed, *INSTALL)
        self._no_tailnet_secrets(json.dumps(last))
        self.assertNotIn("8444", json.dumps(bed.known["serve"]))
        self.assertIn("9443", json.dumps(bed.known["serve"]))
        mutating = [c for c in bed.known["calls"][before_calls:] if c[:2] == ["tailscale", "serve"] and c[2:] != ["status", "--json"]]
        self.assertEqual(mutating, [])
        self.assertNotIn(RUNNER, bed.known["active"])

    def test_t2_a_port_of_somebody_else_and_a_node_without_a_tag_are_refused(self):
        bed = self.bed("database")
        with bed.knowing() as k:
            k["serve"]["TCP"]["8444"] = {"HTTPS": True}
            k["serve"]["Web"][f"{ADDRESS}:8444"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:3"}}}
        before = bed.known["serve"]
        self.refused("port_taken", bed, *INSTALL)
        self.assertEqual(bed.known["serve"], before)
        bed = self.bed("database")
        with bed.knowing() as k:
            k["tags"] = None
        self.refused("node_not_tagged", bed, *INSTALL)

    def test_t2_a_port_that_funnel_can_use_is_no_port_for_us(self):
        bed = self.bed("fresh")
        for port in (443, 8443, 10000):
            bed.write("/etc/gang-a/host.json", {**bed.json("/etc/gang-a/host.json"), "port": port})
            self.assertEqual(self.refused("host_invalid", bed, *RELEASE)["error"]["detail"], "port")

    def test_n1_a_service_that_answers_a_foreign_login_is_not_healthy(self):
        bed = self.bed("database")
        with bed.knowing() as k:
            k["open_to_all"] = True
        self.refused("service_open", bed, *INSTALL)

    def _no_tailnet_secrets(self, text):
        for secret in (LOGIN, OWNER_V4, OWNER_V6, OTHER_V4, OTHER_V6, SELF_V4, SELF_V6, "Traceback"):
            self.assertNotIn(secret, text)

    def test_t2_owner_device_rule_forms_ipv4_and_ipv6(self):
        cases = (
            ("single_v4", [OWNER_V4], SELF_V4, 8444, 8444, None),
            ("single_v6", [OWNER_V6], SELF_V6, 8444, 8444, None),
            ("prefix_v4", ["100.64.0.0/10"], "100.64.0.0/24", 8444, 8444, None),
            ("prefix_v6", ["fd7a:115c:a1e0::/48"], "fd7a:115c:a1e0::/64", 8444, 8444, None),
            ("range_v4", ["100.64.0.15-100.64.0.25"], "100.64.0.5-100.64.0.12", 8444, 8444, None),
            ("range_v6", ["fd7a:115c:a1e0::10-fd7a:115c:a1e0::30"], "fd7a:115c:a1e0::1-fd7a:115c:a1e0::15", 8444, 8444, None),
            ("wildcard", ["*"], "*", 8440, 8450, None),
            ("tcp_only", [OWNER_V4], SELF_V4, 8444, 8444, [6]),
        )
        for name, srcs, dst_net, first, last, protos in cases:
            with self.subTest(name):
                rule = {"Srcs": srcs, "Dsts": [{"Net": dst_net, "Ports": {"First": first, "Last": last}}]}
                if protos is not None:
                    rule["IPProto"] = protos
                bed = self.bed("database")
                with bed.knowing() as k:
                    k["netmap"] = {"PacketFilter": [rule]}
                raw_status = bed.run("status", raw=True)
                self._no_tailnet_secrets(raw_status)
                status_step = [json.loads(line) for line in raw_status.splitlines() if line.startswith("{")][0]
                self.assertEqual(status_step["port_access"]["state"], "open", status_step)
                self.assertNotIn("tailnet port 8444 open", status_step["missing"])
                raw_install = bed.run(*argv_of(bed, INSTALL), raw=True)
                self._no_tailnet_secrets(raw_install)
                last_line = [json.loads(line) for line in raw_install.splitlines() if line.startswith("{")][-1]
                self.assertTrue(last_line["ok"], last_line)

        # A tagged peer with the owner's login, another user's peer, or UDP-only does not open the port.
        closed_cases = (
            ("tagged_owner_peer", {"nodekey:tagged": {"UserID": 1001, "Tags": ["tag:server"], "TailscaleIPs": [OWNER_V4]},
                                   "nodekey:real": {"UserID": 1001, "Tags": None, "TailscaleIPs": [OTHER_V4]}},
             {"1001": {"ID": 1001, "LoginName": LOGIN}},
             {"PacketFilter": [{"Srcs": [OWNER_V4], "Dsts": [{"Net": SELF_V4, "Ports": {"First": 8444, "Last": 8444}}]}]}),
            ("other_login_peer", {"nodekey:other": {"UserID": 2002, "Tags": None, "TailscaleIPs": [OTHER_V4]},
                                  "nodekey:owner": {"UserID": 1001, "Tags": None, "TailscaleIPs": [OWNER_V4]}},
             {"1001": {"ID": 1001, "LoginName": LOGIN}, "2002": {"ID": 2002, "LoginName": "other@tailnet.invalid"}},
             {"PacketFilter": [{"Srcs": [OTHER_V4], "Dsts": [{"Net": SELF_V4, "Ports": {"First": 8444, "Last": 8444}}]}]}),
            ("udp_only", {"nodekey:owner": {"UserID": 1001, "Tags": None, "TailscaleIPs": [OWNER_V4]}},
             {"1001": {"ID": 1001, "LoginName": LOGIN}},
             {"PacketFilter": [{"Srcs": [OWNER_V4], "Dsts": [{"Net": SELF_V4, "Ports": {"First": 8444, "Last": 8444}}], "IPProto": [17]}]}),
            ("empty_filter", {"nodekey:owner": {"UserID": 1001, "Tags": None, "TailscaleIPs": [OWNER_V4]}},
             {"1001": {"ID": 1001, "LoginName": LOGIN}},
             {"PacketFilter": []}),
        )
        for name, peers, users, netmap in closed_cases:
            with self.subTest(name):
                bed = self.bed("database")
                with bed.knowing() as k:
                    k.update(peers=peers, users=users, netmap=netmap)
                last = self.refused("port_closed_by_the_tailnet", bed, *INSTALL)
                self._no_tailnet_secrets(json.dumps(last))
                self.assertNotIn("8444", json.dumps(bed.known["serve"]))

    def test_t2_closed_port_stops_before_effect_and_resumes_once_opened(self):
        closed_netmap = {"PacketFilter": [
            {"Srcs": [OWNER_V4, OWNER_V6], "Dsts": [
                {"Net": SELF_V4, "Ports": {"First": 22, "Last": 22}},
                {"Net": SELF_V4, "Ports": {"First": 443, "Last": 443}},
                {"Net": SELF_V4, "Ports": {"First": 7432, "Last": 7432}},
            ]}
        ]}
        bed = self.bed("database")
        with bed.knowing() as k:
            k["netmap"] = closed_netmap
        raw_status = bed.run("status", raw=True)
        self._no_tailnet_secrets(raw_status)
        status_step = [json.loads(line) for line in raw_status.splitlines() if line.startswith("{")][0]
        self.assertIn("tailnet port 8444 open", status_step["missing"])
        self.assertEqual(status_step["port_access"]["error"], "port_closed_by_the_tailnet")
        self.assertEqual(status_step["port_access"]["open_ports"], "22, 443, 7432")

        raw_install = bed.run(*argv_of(bed, INSTALL), raw=True)
        self._no_tailnet_secrets(raw_install)
        last = [json.loads(line) for line in raw_install.splitlines() if line.startswith("{")][-1]
        self.assertEqual(last["error"]["code"], "port_closed_by_the_tailnet", last)
        detail = last["error"]["detail"]
        self.assertIn("8444", detail)
        self.assertIn("22, 443, 7432", detail)
        self.assertIn("only the owner", detail)
        self.assertIn("Tailscale admin console", detail)
        self.assertNotIn("8444", json.dumps(bed.known["serve"]))
        self.assertNotIn(RUNNER, bed.known["active"])

        # Once the owner opens the port, the exact same command goes on.
        with bed.knowing() as k:
            k["netmap"] = DEFAULT_NETMAP
        well(bed, *INSTALL)
        self.assertIn(f"{ADDRESS}:8444", bed.known["serve"]["Web"])

        # Even when 8444 is already served, a closed tailnet rule stops step 8.
        with bed.knowing() as k:
            k["netmap"] = closed_netmap
        self.refused("port_closed_by_the_tailnet", bed, *INSTALL)

    def test_t2_unreadable_rule_warns_and_marks_opening_not_proven(self):
        cases = (
            ("netmap_fails", {"fails": ["tailscale debug netmap"]}),
            ("netmap_not_json", {"netmap_raw": "not json\n"}),
            ("netmap_bad_shape", {"netmap": {"PacketFilter": "wrong"}}),
            ("netmap_missing_filter", {"netmap": {}}),
            ("netmap_bad_port_order", {"netmap": {"PacketFilter": [
                {"Srcs": [OWNER_V4], "Dsts": [{"Net": SELF_V4, "Ports": {"First": 9000, "Last": 8000}}]}]}}),
            ("netmap_bool_port", {"netmap": {"PacketFilter": [
                {"Srcs": [OWNER_V4], "Dsts": [{"Net": SELF_V4, "Ports": {"First": True, "Last": 8444}}]}]}}),
            ("netmap_bad_src_ip", {"netmap": {"PacketFilter": [
                {"Srcs": ["not-an-ip"], "Dsts": [{"Net": SELF_V4, "Ports": {"First": 8444, "Last": 8444}}]}]}}),
            ("no_owner_device", {"peers": {}}),
            ("only_tagged_owner_peer", {"peers": {"nodekey:owner": {"UserID": 1001, "Tags": ["tag:other"], "TailscaleIPs": [OWNER_V4]}}}),
            ("no_self_address", {"self_ips": []}),
        )
        for name, patch in cases:
            with self.subTest(name):
                bed = self.bed("database")
                with bed.knowing() as k:
                    k.update(patch)
                raw_status = bed.run("status", raw=True)
                self._no_tailnet_secrets(raw_status)
                status_lines = [json.loads(line) for line in raw_status.splitlines() if line.startswith("{")]
                self.assertTrue(any(l.get("warning") == "port_rule_not_readable" for l in status_lines), status_lines)
                self.assertTrue(status_lines[-1]["ok"], status_lines[-1])
                self.assertIn("not proven", status_lines[-1].get("note", ""))

                raw_install = bed.run(*argv_of(bed, INSTALL), raw=True)
                self._no_tailnet_secrets(raw_install)
                lines = [json.loads(line) for line in raw_install.splitlines() if line.startswith("{")]
                self.assertTrue(any(l.get("warning") == "port_rule_not_readable" for l in lines), lines)
                self.assertTrue(lines[-1]["ok"], lines[-1])
                self.assertIn("not proven", lines[-1].get("note", ""))

        # Command missing in tailscale_port_access (Stop("program_missing")).
        script = load()
        me = script.Install()

        def missing(*_a, **_kw):
            raise script.Stop("program_missing", "tailscale")
        me.call = missing
        got = me.tailnet_port_access({"port": 8444, "logins": {LOGIN: "t-1"}})
        self.assertEqual(got, {"state": "unreadable", "reason": "command_missing"})

        # Already served (idempotent path) still warns and says opening is not proven.
        bed = self.bed("installed")
        with bed.knowing() as k:
            k["fails"] = ["tailscale debug netmap"]
        raw_again = bed.run(*argv_of(bed, INSTALL), raw=True)
        self._no_tailnet_secrets(raw_again)
        again_lines = [json.loads(line) for line in raw_again.splitlines() if line.startswith("{")]
        self.assertTrue(any(l.get("warning") == "port_rule_not_readable" for l in again_lines), again_lines)
        self.assertTrue(again_lines[-1]["ok"], again_lines[-1])
        self.assertIn("not proven", again_lines[-1].get("note", ""))

    def test_t2_undo_tailnet_does_not_read_netmap(self):
        bed = self.bed("no runner")
        with bed.knowing() as k:
            k["fails"] = ["tailscale debug netmap"]
        called_before = len(bed.known["calls"])
        well(bed, "install", "--undo", "tailnet")
        self.assertNotIn("8444", json.dumps(bed.known["serve"]))
        tailscale_calls = [c for c in bed.known["calls"][called_before:] if c[:3] == ["tailscale", "debug", "netmap"]]
        self.assertEqual(tailscale_calls, [])


class Quiet(Case):
    def test_g1_no_line_that_is_printed_holds_a_name_a_text_a_login_a_number_or_a_key(self):
        bed, said = self.bed("fresh"), []

        def tell(*argv):
            said.append(bed.run(*argv_of(bed, argv), raw=True))
        for argv in (("status",), RELEASE, REHEARSE1, ("rehearse", "--part", "2"), DATABASE, INSTALL, ("status",), ("on", "--word", WORDS["C"])):
            tell(*argv)
        used(bed)
        with_rehearsal(bed, C2)
        for argv in (("left",), ("left", "--day", "2026-12-23"), UPDATE, ("undo",), ("off",), ("restore", "--dump", dump_of(bed)), ("restore", "--word", WORDS["D"]), ("status",), ("back",),
                     ("back", "--version-6"), ("back", "--version-6", "--word", WORDS["F"])):
            tell(*argv)
        text = "\n".join(said)
        self.assertGreater(text.count('"ok":true'), 40)
        secrets = [*NAMES.values(), *PUPILS, *PUPILS.values(), LOGIN, "900100", "900101", "first of", "after the dump", "8 of 10", "192.0.2.10", "progress"]
        self.assertEqual([s for s in secrets if s in text], [])

    def test_g1_a_wrong_member_of_host_json_is_named_and_its_value_is_not(self):
        bed = self.bed("fresh")
        bed.write("/etc/gang-a/host.json", {**bed.json("/etc/gang-a/host.json"), "logins": ["somebody@tailnet.invalid"], "password": "x"})
        last = self.refused("host_invalid", bed, *RELEASE)
        self.assertEqual(last["error"]["detail"], "logins, password")
        self.assertNotIn("somebody", json.dumps(last))


class W1Words(Case):
    PLACES = (("A", "rehearsed", ("install", "--to", "database")), ("B", "database", ("install",)), ("C", "installed", ("on",)),
              ("D", "counted", ("restore",)), ("E", "with old stores", ("remove-old",)), ("F", "counted for six", ("back", "--version-6")))

    def test_w1_without_a_word_of_his_for_this_act_nothing_is_changed(self):
        for letter, stage, argv in self.PLACES:
            bed = self.bed(stage)
            if letter != "B":  # step 7 comes before word B; the port is what waits for it
                before = {**end(bed), **stores(bed)}
            for code, word in (("word_missing", ()), ("word_unknown", ("--word", "act-rq-" + "0" * 32)), ("word_used", ("--word", WORDS["A" if letter != "A" else "B"]))):
                if letter == "A" and code == "word_used":
                    bed.write(STATE, {**bed.json(STATE), "words": {WORDS["B"]: "another"}})
                if letter == "D" and code == "word_missing":
                    word = ("--dump", dump_of(bed))
                with self.subTest(letter=letter, code=code):
                    last = self.refused(code, bed, *argv, *word)
                    self.assertRegex(last["sentence"], "적어 주세요")
                    self.assertNotRegex(last["sentence"], r"[{}]")
                    self.assertNotIn(TIMER, bed.known["active"])
                    if letter == "B":
                        self.assertNotIn("8444", json.dumps(bed.known["serve"]))
                    else:
                        self.assertEqual({**end(bed), **stores(bed)}, before)

    def test_w1_a_word_for_something_else_serves_for_no_act(self):
        """Each act takes its own phrase alone, so that no word of his can serve for another step."""
        key, whole = "act-rq-" + "d" * 32, load()
        approval = "1-추천\n2-안씀\n3-승인\n4-추천\n5-승인"  # his word of 2026-12-26 for pull request 369
        for letter, stage, argv in self.PLACES:
            bed = self.bed(stage)
            foreign = [p for x, ps in whole.PHRASES.items() if x != letter for p in ps]
            before = {**end(bed), **stores(bed)}
            own = whole.PHRASES[letter][0]
            for words in (approval, "\n".join(foreign), f"{own}고 하면 어떻게 되나?", f"아직 {own}", "", None):
                with bed.knowing() as k:
                    k["said"] = [*WORDS.values(), key]
                    k["requests"][key] = {"words": words}
                with self.subTest(letter=letter, words=words):
                    last = self.refused("word_for_something_else", bed, *argv, "--word", key)
                    self.assertRegex(last["sentence"], "적어 주세요")
                    if letter != "B":  # step 7 comes before word B
                        self.assertEqual({**end(bed), **stores(bed)}, before)
            with self.subTest(letter=letter, unverified=True):
                with bed.knowing() as k:
                    k["requests"][key] = {"words": own, "words_verified": False}
                self.refused("word_unknown", bed, *argv, "--word", key)

    def test_w1_version_7_wants_a_word_said_after_his_trial(self):
        key, argv, trial = "act-rq-" + "d" * 32, ("install", "--to", "database"), "/etc/gang-a/trial.json"
        bed = self.bed("rehearsed")
        good = bed.json(trial)
        before = {**end(bed), **stores(bed)}
        for value in ({}, [], {"ok": False, "ended_at": good["ended_at"]}, {"ok": True}, {"ok": True, "ended_at": "2099-01-01T00:00:00Z"}):
            bed.write(trial, value)
            with self.subTest(trial=value):
                self.refused("trial_missing", bed, *argv, "--word", WORDS["A"])
        bed.write(trial, good)
        for said_at in ("2026-12-20T11:29:59Z", good["ended_at"], None):
            with bed.knowing() as k:
                k["said"] = [*WORDS.values(), key]
                k["requests"][key] = {"words": "옮겨", "said_at": said_at}
            with self.subTest(said_at=said_at):
                self.refused("word_too_early", bed, *argv, "--word", key)
                self.assertEqual({**end(bed), **stores(bed)}, before)
        with bed.knowing() as k:
            k["requests"][key] = {"words": "3-옮겨."}
        well(bed, *argv, "--word", key)

    def test_w1_the_sentences_are_those_of_the_specification(self):
        spec = " ".join((REPO / "specs/gang-a/install.md").read_text().split())
        for letter, sentence in load().SENTENCES.items():
            if letter != "back":
                self.assertIn(sentence.replace("({files})", "({file, date, ...})"), spec, letter)

    def test_w1_after_an_off_the_switch_wants_a_new_word(self):
        bed = self.bed("on")
        well(bed, "off")
        self.refused("word_used", bed, "on", "--word", WORDS["C"])


class E1Effects(Case):
    def pressed(self, bed, tap):
        """Every kind pressed, with an open gate for each in the store."""
        for n, kind in enumerate(KINDS):
            bed.apply(STORE, ("effect_gate", kind, {"state": "open"}), request=f"gate-{tap}-{kind}")
            bed.save(f"{tap}-{n}", kind=kind)
        Programs(bed).round()

    def test_e1_after_the_installation_nothing_goes_out_whatever_is_pressed(self):
        bed = self.bed("installed")
        self.pressed(bed, "a")
        self.assertEqual(bed.known["sent"], [])
        host_ = bed.json("/etc/gang-a/host.json")
        bed.write("/etc/gang-a/host.json", {**host_, "effects": "on"})
        bed.reboot()
        Programs(bed).round()
        self.assertEqual(bed.known["sent"], [])

    def test_e1_on_written_by_hand_without_his_word_is_off_in_the_settings(self):
        bed = self.bed("installed")
        bed.write("/etc/gang-a/host.json", {**bed.json("/etc/gang-a/host.json"), "effects": "on"})
        with_rehearsal(bed, C2)
        well(bed, *UPDATE)
        self.assertEqual([r["effects"] for r in bed.known["running"].values()], ["off", "off"])
        self.pressed(bed, "a")
        self.assertEqual(bed.known["sent"], [])

    def test_e1_the_switch_sends_and_off_ends_it(self):
        bed = self.bed("on")
        self.pressed(bed, "a")
        self.assertEqual(len(bed.known["sent"]), len(KINDS))  # so a 0 above and below is a 0 of the script's making
        well(bed, "off")
        self.pressed(bed, "b")
        bed.reboot()
        Programs(bed).round()
        self.assertEqual(len(bed.known["sent"]), len(KINDS))

    def test_e1_on_and_off_killed_at_each_write_then_a_boot_send_nothing(self):
        for name in ("on", "off"):
            stage, argv = VERBS[name]
            base = self.bed(stage)
            whole = base.copy()
            cuts = cuts_of(whole, argv)
            whole.gone()
            for n, what in cuts[PART - 1::PARTS]:
                bed = base.copy()
                go(bed, *argv, cut=n)
                # Until `runner-closed` stands, an `off` has not begun; after the last start an `on` has ended.
                if bed.there(RUNNER_CLOSED) or name == "on" and "effects_word" not in bed.json(STATE):
                    with bed.knowing() as k:
                        k["running"].pop(RUNNER, None)
                    self.pressed(bed, "a")
                    bed.reboot()
                    bed.heal_comes(2)
                    Programs(bed).round()
                    if bed.known["sent"]:
                        self.wrong.append((name, n, what, "sent", len(bed.known["sent"])))
                bed.gone()

    def test_e1_on_waits_for_the_rehearsal_of_this_very_release(self):
        bed = self.bed("updated")
        state = bed.json(STATE)
        state.get("rehearsals", {}).pop(C2, None)
        bed.write(STATE, state)
        self.refused("rehearsal_missing", bed, "on", "--word", WORDS["C"])

    def test_e1_a_release_that_knows_no_effects_is_not_switched_on(self):
        bed = self.bed("fresh")
        with bed.knowing() as k:
            k["commits"][C1]["older"] = True
        bed.installed()
        self.refused("release_knows_no_effects", bed, "on", "--word", WORDS["C"])
        self.assertNotIn(RUNNER, bed.known["active"])
        well(bed, "off")

    def test_e1_an_open_gate_that_nobody_opened_here_stops_the_health(self):
        bed = self.bed("database")
        bed.apply(STORE, ("effect_gate", "print", {"state": "open"}), request="gate")
        self.refused("gate_open", bed, *INSTALL)

    def test_e1_first_day_is_seoul_day_of_first_on_and_never_changes(self):
        bed = self.bed("installed")
        self.assertNotIn("first_day", bed.json(STATE))
        self.assertNotIn("first_day", bed.json("/etc/gang-a/service.json"))
        korea(bed, 1, "00:30")  # 2026-12-24T15:30:00Z, 2026-12-25 in Seoul
        well(bed, "on", "--word", WORDS["C"])
        self.assertEqual(bed.json(STATE).get("first_day"), "2026-12-25")
        self.assertEqual(bed.json("/etc/gang-a/service.json").get("first_day"), "2026-12-25")
        well(bed, "off")
        self.assertEqual(bed.json(STATE).get("first_day"), "2026-12-25")
        self.assertEqual(bed.json("/etc/gang-a/service.json").get("first_day"), "2026-12-25")
        second_word = "act-rq-" + "f" * 32
        with bed.knowing() as k:
            k["said"].append(second_word)
            k["requests"][second_word] = {"words": "오늘 바꾼다"}
        korea(bed, 3, "12:00")
        well(bed, "on", "--word", second_word)
        self.assertEqual(bed.json(STATE).get("first_day"), "2026-12-25")
        self.assertEqual(bed.json("/etc/gang-a/service.json").get("first_day"), "2026-12-25")


class M1Terminal(Case):
    def test_m1_a_binary_that_answers_otherwise_on_version_7_is_not_installed(self):
        bed = self.bed("fresh")
        bed.write("/binaries/release/edu-academy-memory", {"name": "edu-academy-memory", "words": False, "build": "new"}, 0o755)
        bed.sign_binaries()
        self.refused("words_differ", bed, *RELEASE)
        self.assertEqual(bed.json("/usr/local/bin/edu-academy-memory")["build"], "old")

    def test_m2_one_who_reads_and_writes_all_through_loses_nothing(self):
        bed, seen = self.bed("fresh"), self.bed("fresh").p("/seen")

        def teacher(what):
            """A read and a write at every change, as (tick, read, written, frozen, shut)."""
            shut = bed.json(MARKER, {}).get("backend") == "closed"
            frozen, read = bed.there(FREEZE), False
            try:
                read = Programs(bed)(["edu-academy-memory", "brief", "vega"])[0] == 0
            except Exception:  # noqa: BLE001 - no answer is what is counted here
                read = False
            text = f"{os.getpid()}-{bed.ticks}"
            written = read and bed.note(text)
            with open(seen, "a", encoding="utf-8") as fh:
                fh.write(json.dumps([what, read, written, frozen, shut, text]) + "\n")
        for argv in (RELEASE, REHEARSE1, ("rehearse", "--part", "2"), DATABASE, INSTALL):
            well(bed, *argv, on_tick=teacher)
        lines = [json.loads(line) for line in pathlib.Path(seen).read_text(encoding="utf-8").splitlines()]
        self.assertEqual([x[0] for x in lines if not x[1] and not x[4]], [], "a read was refused with the door open")
        self.assertEqual([x[0] for x in lines if not x[2] and not x[3] and not x[4]], [], "a write was refused without a freeze")
        self.assertEqual([x[0] for x in lines if x[2] and x[3]], [], "a write was taken under a freeze")
        self.assertEqual({x[5] for x in lines if x[2]} - set(bed.notes()), set())
        self.assertLess(sum(x[4] for x in lines), 30)


def korea(bed, day, clock):
    """That time of a day after the switch, in Korea; the host itself has the clock of UTC."""
    hour, minute = map(int, clock.split(":"))
    with bed.knowing() as k:
        k["now"] = EVENING - 22.5 * 3600 + day * 86400 + hour * 3600 + minute * 60
    bed.write("/var/lib/agent-platform/backup-academy/last.json",
              {**bed.json("/var/lib/agent-platform/backup-academy/last.json"), "at": Programs(bed).stamp()})


class U1Update(Case):
    def test_u1_in_the_lesson_hours_of_the_first_days_there_is_no_update_but_an_undo_and_an_off(self):
        bed = self.bed("on")
        with_rehearsal(bed, C2)
        with_rehearsal(bed, C3)
        korea(bed, 3, "16:00")
        self.refused("in_lesson", bed, *UPDATE)
        self.assertEqual(commit_of(bed), C1)
        korea(bed, 3, "21:31")
        well(bed, *UPDATE)
        korea(bed, 4, "16:00")
        well(bed, "undo")
        well(bed, "off")
        korea(bed, 15, "16:00")
        bed.write("/proof.json", {"commit": C3, "readable_by": [C1]})
        well(bed, "update", C3, "--readable-by", "@/proof.json")

    def test_u1_a_move_waits_for_the_evening_and_back_goes_on_then(self):
        bed = self.bed("used")
        korea(bed, 1, "13:00")
        last, steps, _ = well(bed, "back")
        self.assertEqual((last["left_open"], steps["back"]["left_open"]), ("move", "move"))
        self.assertTrue(bed.there(MARKER))
        self.assertTrue(bed.note("the database as it is"))
        korea(bed, 1, "21:31")
        well(bed, "back")
        self.assertFalse(bed.there(MARKER))
        self.assertIn("the database as it is", bed.notes())

    def test_u1_no_store_moves_from_three_hours_before_a_lesson(self):
        for stage, argv in (("rehearsed", DATABASE), ("database", ("install", "--undo", "move")), ("release", ("install", "--undo", "database")),
                            ("seven", ("install", "--undo", "schema"))):
            bed = self.bed(stage)
            for clock in ("12:00", "15:00", "21:30"):
                korea(bed, 1, clock)
                self.refused("in_lesson", bed, *argv)
        korea(bed, 1, "11:59")
        well(bed, *argv)

    def test_u1_an_undo_of_the_schema_never_takes_a_line_of_his(self):
        bed = self.bed("seven")
        bed.note("written on version 7")
        self.refused("actions_since", bed, "install", "--undo", "schema")
        self.assertIn("written on version 7", bed.notes())

    def test_u1_after_the_way_back_to_version_6_the_next_evening_goes_through(self):
        """The database kept the actions of version 7, and `ap-academy-move` lays no older store over them."""
        bed = self.bed("seven")
        self.assertTrue(bed.known["database"])
        well(bed, "install", "--undo", "schema")
        self.assertEqual((bed.version_of(bed.file_of()), bed.known["database"]), (6, False))
        bed.later(24 * 3600)
        well(bed, *DATABASE)
        self.assertTrue(bed.there(MARKER))

    def test_u1_the_evening_of_a_cut_installs_no_service(self):
        bed = self.bed("rehearsed")
        go(bed, *DATABASE, cut=150)
        bed.heal_comes(1)
        well(bed, *DATABASE)
        self.refused("evening_unclear", bed, *INSTALL)
        bed.later(12 * 3600)
        Programs(bed).backup()
        well(bed, *INSTALL)


class U2Undo(Case):
    def test_u2_an_undo_keeps_every_row_and_the_effects_of_host_json(self):
        bed = self.bed("on")
        with_rehearsal(bed, C2)
        bed.later(60)
        well(bed, "update", C2, "--readable-by", "@/proof.json")
        for n in range(3):
            bed.verdict(f"t-{n}")
        well(bed, "off")
        well(bed, "undo")
        self.assertEqual((commit_of(bed), len(bed.heads("lesson_decision"))), (C1, 3))
        self.assertEqual([r["effects"] for r in bed.known["running"].values()], ["off", "off"])

    def test_u2_older_release_gets_no_unknown_members_and_no_unlocked(self):
        bed = self.bed("fresh")
        with bed.knowing() as k:
            k["commits"][C1]["older"] = True
        bed.installed()
        for which in ("service", "runner"):
            settings = bed.json(f"/etc/gang-a/{which}.json")
            self.assertNotIn("unlocked", settings)
            self.assertNotIn("effects", settings)
            self.assertNotIn("presses", settings)
        with_rehearsal(bed, C2)
        well(bed, *UPDATE)
        self.assertEqual(bed.json("/etc/gang-a/service.json").get("journal"), JOURNAL)
        bed.write(STATE, {**bed.json(STATE), "first_day": "2026-12-25"})
        well(bed, "undo")
        older_known = bed.json("/opt/gang-a/current/deploy/gang-a/settings.json")
        for which in ("service", "runner"):
            settings = bed.json(f"/etc/gang-a/{which}.json")
            self.assertEqual(set(settings) - set(older_known[which]), set())
            for member in ("unlocked", "effects", "presses", "first_day", "journal", "runner"):
                self.assertNotIn(member, settings)

    def test_u3_without_a_way_back_there_is_no_update_and_no_undo(self):
        bed = self.bed("installed")
        bed.write("/proof.json", {"commit": C2, "readable_by": [C3]})
        before = {**end(bed), **stores(bed)}
        self.refused("no_way_back", bed, *UPDATE)
        self.assertEqual({**end(bed), **stores(bed)}, before)
        bed = self.bed("updated")
        name = next(n for n in os.listdir(bed.p("/opt/gang-a/releases")) if n.startswith(C2[:12]))
        path = f"/opt/gang-a/releases/{name}/provenance.json"
        bed.write(path, {**bed.json(path), "readable_by": [C3]})
        self.refused("not_readable", bed, "undo")
        self.assertEqual(commit_of(bed), C2)

    def test_u3_a_release_with_a_newer_schema_goes_back_and_the_older_one_reads_it(self):
        for fault in ("broken", "away"):
            with self.subTest(fault):
                bed = self.bed("installed")
                with_rehearsal(bed, C2)
                with bed.knowing() as k:
                    k["commits"][C2]["schema"] = 8
                    k[fault] = [C2]
                last = self.refused("release_unhealthy", bed, *UPDATE)
                self.assertIn("is back", last["error"]["detail"])
                self.assertEqual((commit_of(bed), bed.version_of(bed.file_of())), (C1, 8))
                self.assertEqual({r["commit"] for r in bed.known["running"].values()}, {C1})

    def test_u3_a_schema_that_breaks_stops_before_the_flip(self):
        bed = self.bed("installed")
        with_rehearsal(bed, C2)
        with bed.knowing() as k:
            k["commits"][C2]["schema"], k["schema_breaks"] = 8, True
        self.refused("schema_breaks", bed, *UPDATE)
        self.assertEqual((commit_of(bed), bed.version_of(bed.file_of())), (C1, 7))
        self.assertIn(RUNNER, bed.known["active"])

    def test_u4_a_release_that_does_not_start_or_has_no_store_goes_back_by_itself(self):
        for fault in ("broken", "away"):
            with self.subTest(fault):
                bed = self.bed("installed")
                with_rehearsal(bed, C2)
                bed.verdict("t-1")
                presses = bed.read(PRESSES)
                with bed.knowing() as k:
                    k[fault] = [C2]
                self.refused("release_unhealthy", bed, *UPDATE)
                self.assertEqual({r["commit"] for r in bed.known["running"].values()}, {C1})
                self.assertEqual((bed.read(PRESSES), len(bed.heads("lesson_decision"))), (presses, 1))
                self.assertIsNone(bed.json(STATE).get("open"))

    def test_u4_a_backup_that_fails_meanwhile_sends_nothing_back(self):
        bed = self.bed("installed")
        with_rehearsal(bed, C2)
        with bed.knowing() as k:
            k["backup_fails"] = True
        well(bed, *UPDATE)
        self.assertEqual(commit_of(bed), C2)


class B1Back(Case):
    def work(self, bed):
        """Three records that are not on the LMS, an effect nobody knows the end of, two verdicts."""
        with bed.knowing() as k:
            k["now"] += 9 * 86400
        bed.save("t-1", "vega", "2026-12-15", text="[progress]\ninvented")  # waits for its row for nine days
        bed.save("t-2", "deneb", "2026-12-23", text="# a line that notes cannot hold")
        bed.save("t-3", "altair", "2026-12-23", text="[progress]\ninvented")
        effect = bed.heads("effect")["e-t-1"]
        bed.apply(STORE, ("effect", "e-t-1", {**effect, "state": "uncertain"}), request="uncertain", actor={"role": "academy_runner"})
        bed.verdict("t-4")
        bed.verdict("t-5", "deneb")

    def test_b1_what_is_not_on_the_lms_is_written_down_counted_and_said_in_the_terminal(self):
        bed = self.bed("installed")
        self.work(bed)
        _, steps, _ = well(bed, "back")
        said = steps["back"]
        self.assertEqual({k: said[k] for k in ("records", "texts", "effects", "verdicts")}, {"records": 2, "texts": 1, "effects": 3, "verdicts": 2})
        self.assertEqual(sorted(os.listdir(bed.p(said["dir"] + "/notes"))), ["altair-2026-12-23.notes", "deneb-2026-12-23.txt", "vega-2026-12-15.notes"])
        self.assertEqual((len(bed.json(said["dir"] + "/effects.json")), len(bed.json(said["dir"] + "/verdicts.json"))), (3, 2))
        reminder = bed.heads("reminder")["gang-a-back"]
        self.assertEqual(reminder["status"], "open")
        self.assertIn(said["dir"], reminder["text"])
        self.assertEqual(end(bed)["units"], [])
        self.assertEqual(bed.version_of(bed.file_of()), 7)

    def test_b2_version_6_and_then_version_7_again_with_the_same_keys(self):
        bed = self.bed("installed")
        for n in range(10):
            bed.verdict(f"t-{n}")
        bed.apply(STORE, ("student", "p-dddddddddd", {"slug": "rigel", "name": NAMES["rigel"], "student_id": "900104", "status": "active"}), request="new pupil")
        bed.note("a note by the terminal", "rigel")
        bed.note("another note")
        code, last, counted, _ = go(bed, "back", "--version-6")
        self.assertEqual((code, last["error"]["code"]), (1, "word_missing"))
        self.assertIn("10건", last["sentence"])
        # What the copy made itself is no work of his: the Lead reads that number, he is not asked about it.
        self.assertEqual({k: counted["count"][k] for k in ("n", "left")}, {"n": 10, "left": 11})
        _, steps, _ = well(bed, "back", "--version-6", "--word", WORDS["F"])
        self.assertEqual({k: steps["back"][k] for k in ("left_since", "left")}, {"left_since": 10, "left": 11})
        self.assertEqual(bed.version_of(bed.file_of()), 6)
        self.assertFalse(bed.there(MARKER))
        notes = set(bed.notes())
        self.assertLessEqual({"a note by the terminal", "another note"}, notes)
        left = [n for n in os.listdir(bed.p(KEPT)) if n.endswith(".left.json")]
        self.assertEqual([r["type"] for r in bed.json(f"{KEPT}/{left[0]}")["rows"] if r["since"]], ["lesson_decision"] * 10)
        bed.later(3600)
        well(bed, *DATABASE)
        self.assertEqual((bed.version_of(bed.file_of()), bed.key("rigel")), (7, "p-dddddddddd"))
        self.assertEqual(set(bed.notes()), notes)
        self.assertTrue(bed.there(MARKER))

    def test_b1_a_row_that_is_missing_stops_no_one_from_leaving_and_is_counted(self):
        bed = self.bed("used")
        with bed.knowing() as k:
            k["rows_missing"] = 2
        _, steps, _ = well(bed, "back")
        self.assertEqual((steps["back"]["differences"], end(bed)["units"]), (2, []))

    def test_b2_a_store_that_lacks_a_row_never_becomes_version_6(self):
        for stage, argv in (("used", ("back", "--version-6")), ("counted for six", ("back", "--version-6", "--word", WORDS["F"]))):
            bed = self.bed(stage)
            with bed.knowing() as k:
                k["rows_missing"] = 1
            self.assertIn("differences.json", self.refused("rows_differ", bed, *argv)["error"]["detail"])
            self.assertEqual((bed.version_of(bed.file_of()), bed.there(FREEZE)), (7, False))

    def test_b2_after_the_end_the_same_command_finds_nothing_to_do(self):
        bed = self.bed("counted for six")
        well(bed, "back", "--version-6", "--word", WORDS["F"])
        before = {**stores(bed), **end(bed)}
        well(bed, "back", "--version-6", "--word", WORDS["F"])
        well(bed, "back")
        self.assertEqual({**stores(bed), **end(bed)}, before)

    def test_b2_one_more_than_he_was_told_is_asked_anew(self):
        bed = self.bed("counted for six")
        bed.verdict("t-late")
        self.refused("counts_changed", bed, "back", "--version-6", "--word", WORDS["F"])
        self.assertEqual(bed.version_of(bed.file_of()), 7)
        self.assertTrue(bed.note("the terminal goes on"))

    def test_b2_the_second_evening_after_back_to_version_6_keeps_the_three_files(self):
        bed = self.bed("counted for six")
        well(bed, "back", "--version-6", "--word", WORDS["F"])
        self.assertTrue(bed.there(f"{KEEP}/corrected.json"))
        bed.write(f"{KEEP}/corrected.json", '[{"about":"item:1","by":"d-1","pressed":"2026-12-24T12:00:00Z"}]')
        bed.write(f"{KEEP}/taken.json", '{"stand":["s1"],"gone":["g1"]}')
        bed.note("new note after back")
        before = {n: bed.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json")}
        for step in ("database", "release", "memory"):
            well(bed, "install", "--undo", step)
        bed.later(3600)
        Programs(bed).backup()
        well(bed, *RELEASE)
        self.assertEqual({n: bed.read(f"{KEEP}/{n}") for n in before}, before)
        well(bed, *REHEARSE1)
        well(bed, "rehearse", "--part", "2")
        well(bed, *DATABASE)
        self.assertEqual(bed.version_of(bed.file_of()), 7)
        self.assertIn("new note after back", bed.notes())

    def test_b2_a_missing_corrections_list_stops_the_trial_copy(self):
        bed = self.bed("counted for six")
        well(bed, "back", "--version-6", "--word", WORDS["F"])
        for step in ("database", "release", "memory"):
            well(bed, "install", "--undo", step)
        os.unlink(bed.p(f"{KEEP}/corrected.json"))
        bed.later(3600)
        Programs(bed).backup()
        err = self.refused("copy_failed", bed, *RELEASE)["error"]["detail"]
        self.assertIn("corrections_missing", err)
        self.assertFalse(bed.there(f"{KEEP}/corrected.json"))


class L1Left(Case):
    """left: the notes files of the way back, without leaving the screen."""

    def _seed_work(self, bed):
        # Record waiting on LMS for 2026-12-23 (vega), plain txt record for 2026-12-22 (deneb),
        # a decision with day 2026-12-21 (no record -> from_decisions=1),
        # and a decision after written_at on 2026-12-23 (-> later=1).
        vega = bed.key("vega")
        deneb = bed.key("deneb")
        bed.apply(STORE, ("lesson_record", f"{vega}|2026-12-23", {
            "student": vega, "day": "2026-12-23", "text": "[progress]\ninvented", "state": "approved",
            "written_at": "2026-12-23T08:00:00Z",
        }), ("lesson_record", f"{deneb}|2026-12-22", {
            "student": deneb, "day": "2026-12-22", "text": "# cannot hold", "state": "approved",
        }), ("lesson_decision", "d-no-rec", {
            "student": vega, "day": "2026-12-21", "at": "2026-12-21T09:00:00Z",
        }), ("lesson_decision", "d-late", {
            "student": vega, "day": "2026-12-23", "at": "2026-12-23T09:00:00Z", "what": "late judge",
        }), request="seed-left")

    def test_l1_left_in_lesson_hours_leaves_status_byte_for_byte_same(self):
        bed = self.bed("used")
        with bed.knowing() as k:
            # 2026-12-25 16:30 KST = 07:30 UTC (inside lesson hours 15:00-21:30 KST)
            k["now"] = calendar.timegm(time.strptime("2026-12-25T07:30:00", "%Y-%m-%dT%H:%M:%S"))
        status_before = bed.run("status", raw=True)
        keep_before = {n: bed.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json") if bed.there(f"{KEEP}/{n}")}
        before_end = end(bed)
        last, steps, _ = well(bed, "left")
        status_after = bed.run("status", raw=True)
        self.assertEqual(status_after, status_before)
        self.assertEqual(end(bed), before_end)
        self.assertEqual({n: bed.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json") if bed.there(f"{KEEP}/{n}")}, keep_before)
        said = steps["left"]
        self.assertRegex(said["dir"], rf"^{re.escape(KEEP)}/left-\d{{8}}T\d{{6}}Z$")
        self.assertEqual(oct(os.stat(bed.p(said["dir"])).st_mode & 0o777), "0o700")
        for f in ("notes", "later.json", "effects.json", "verdicts.json", "open-work.json", "corrected.json", "differences.json"):
            self.assertTrue(bed.there(f"{said['dir']}/{f}"), f)
        self.assertEqual(said["day"], "2026-12-25")
        self.assertEqual((said["from_decisions"], said["later"], said["differences"]), (0, 0, 0))
        self.assertNotIn("later_file", said)
        self.assertNotIn("gang-a-back", bed.heads("reminder"))
        self.assertIn("dir", last)

    def test_l1_day_from_decisions_and_later_file_on_left_and_back(self):
        bed = self.bed("installed")
        self._seed_work(bed)
        raw = bed.run("left", "--day", "2026-12-23", raw=True)
        self.assertNotIn("vega", raw)
        self.assertNotIn("deneb", raw)
        last, steps, _ = well(bed, "left", "--day", "2026-12-23")
        said = steps["left"]
        self.assertEqual((said["records"], said["texts"], said["from_decisions"], said["later"]), (1, 1, 1, 1))
        self.assertEqual(said["later_file"], f"{said['dir']}/later.json")
        self.assertEqual(last["later_file"], f"{said['dir']}/later.json")
        self.assertEqual(said["day"], "2026-12-23")
        self.assertEqual((said["day_records"], said["day_texts"], said["day_notes"]), (1, 0, 1))
        self.assertEqual(sorted(os.listdir(bed.p(f"{said['dir']}/notes"))), ["deneb-2026-12-22.txt", "vega-2026-12-21.notes", "vega-2026-12-23.notes"])
        self.assertEqual(len(bed.json(f"{said['dir']}/later.json")), 1)
        # Also verify `back` passes both numbers and later_file on.
        _, bsteps, _ = well(bed, "back")
        bsaid = bsteps["back"]
        self.assertEqual((bsaid["from_decisions"], bsaid["later"]), (1, 1))
        self.assertEqual(bsaid["later_file"], f"{bsaid['dir']}/later.json")

    def test_l1_invalid_day_refused(self):
        bed = self.bed("used")
        for bad in ("2026-02-30", "20261223", "not-a-day"):
            code, last, _, _ = go(bed, "left", "--day", bad)
            self.assertEqual((code, last["error"]["code"]), (2, "usage"), bad)

    def test_l1_left_between_two_presses_and_five_newest(self):
        bed = self.bed("installed")
        bed.verdict("t-p1")
        _, s1, _ = well(bed, "left")
        bed.later(1)
        bed.verdict("t-p2")
        _, s2, _ = well(bed, "left")
        self.assertNotEqual(s1["left"]["dir"], s2["left"]["dir"])
        self.assertEqual(s1["left"]["verdicts"], 1)
        self.assertEqual(s2["left"]["verdicts"], 2)
        self.assertEqual(sorted(bed.heads("lesson_decision")), ["d-t-p1", "d-t-p2"])
        self.assertIn(SERVICE, bed.known["active"])
        self.assertIn(RUNNER, bed.known["active"])
        # Same second twice writes a new directory, and only 5 newest stay.
        for _ in range(5):
            well(bed, "left")
        kept_left = sorted(n for n in os.listdir(bed.p(KEEP)) if n.startswith("left-"))
        self.assertEqual(len(kept_left), 5)
        self.assertNotIn(os.path.basename(s1["left"]["dir"]), kept_left)
        self.assertNotIn(os.path.basename(s2["left"]["dir"]), kept_left)

    def test_l1_left_refuses_when_other_verb_open_or_locked(self):
        bed = self.bed("used")
        state = bed.json(STATE)
        bed.write(STATE, {**state, "open": {"run": "r", "verb": "update", "key": "c", "step": "update", "at": bed.now(), "scratch": []}})
        self.refused("cut_open", bed, "left")
        bed.write(STATE, state)
        with open(bed.p(f"{KEEP}/lock"), "ab") as fh:
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.refused("already_running", bed, "left")

    def test_l1_cut_leaves_only_scratch_cleaned_by_next_run_or_heal(self):
        bed = self.bed("used")
        probe = bed.copy()
        self.addCleanup(probe.gone)
        cuts = cuts_of(probe, ("left",))
        cut_at = next(n for n, what in cuts if "out/back" in what or "store" in what)
        before_left = {n for n in os.listdir(bed.p(KEEP)) if n.startswith("left-")}
        status, _, _, _ = go(bed, "left", cut=cut_at)
        self.assertEqual(status, -signal.SIGKILL)
        self.assertEqual({n for n in os.listdir(bed.p(KEEP)) if n.startswith("left-")}, before_left)
        scratches = [n for n in os.listdir(bed.p(f"{KEEP}/tmp")) if n.startswith("left-")]
        self.assertTrue(scratches, cuts)
        # Next run removes the old scratch and succeeds.
        well(bed, "left")
        self.assertEqual([n for n in os.listdir(bed.p(f"{KEEP}/tmp")) if n.startswith("left-")], [])
        # Cut again, then heal removes the scratch and returns 0.
        bed2 = self.bed("used")
        status2, _, _, _ = go(bed2, "left", cut=cut_at)
        self.assertEqual(status2, -signal.SIGKILL)
        self.assertTrue([n for n in os.listdir(bed2.p(f"{KEEP}/tmp")) if n.startswith("left-")])
        code, _, _, _ = go(bed2, "heal")
        self.assertEqual(code, 0)
        self.assertEqual([n for n in os.listdir(bed2.p(f"{KEEP}/tmp")) if n.startswith("left-")], [])

    def test_l1_left_on_version_6(self):
        bed = self.bed("fresh")
        status_before = bed.run("status", raw=True)
        last, steps, _ = well(bed, "left")
        self.assertEqual(bed.run("status", raw=True), status_before)
        self.assertEqual([n for n in os.listdir(bed.p(KEEP)) if n.startswith("left-")], [])
        self.assertIn("nothing of a screen", json.dumps({**last, **steps["left"]}))


class BringTerminalDay(Case):
    """W24 bring: bring one terminal lesson day into version 7 via from-record and ont action batch."""

    def _seed_terminal_day(self, bed, day="2026-12-23", pressed_pupil="deneb"):
        vega = bed.key("vega")
        deneb = bed.key("deneb")
        altair = bed.key("altair")
        bed.apply(
            STORE,
            ("lesson_record", f"{vega}|{day}", {
                "student": {"object_type": "student", "native_key": vega},
                "lesson_on": day,
                "homework": "- 2026-12-28까지\n- invented hw vega 5문항",
                "progress": "invented progress vega",
                "state": "on_lms",
            }),
            ("lesson_record", f"{deneb}|{day}", {
                "student": {"object_type": "student", "native_key": deneb},
                "lesson_on": day,
                "homework": "- 2026-12-28까지\n- invented terminal hw deneb 9문항",
                "progress": "invented progress deneb",
                "state": "on_lms",
            }),
            ("lesson_record", f"{altair}|{day}", {
                "student": {"object_type": "student", "native_key": altair},
                "lesson_on": day,
                "homework": "no due line here",
                "progress": "invented progress altair",
                "state": "on_lms",
            }),
            request="seed-bring-records",
        )
        # Teacher pressed homework for `pressed_pupil` on `day`.
        pressed_key = bed.key(pressed_pupil)
        bed.apply(
            STORE,
            ("lesson_decision", "d-teacher-press-bring", {
                "kind": "set_homework",
                "student": {"object_type": "student", "native_key": pressed_key},
                "device": "pc",
                "tapped_at": f"{day}T09:00:00Z",
                "given_on": day,
            }),
            ("homework", "h-teacher-press-bring", {
                "student": {"object_type": "student", "native_key": pressed_key},
                "given_on": day,
                "due_on": "2026-12-28",
                "text": "- 2026-12-28까지\n- teacher pressed homework exact",
                "decision": {"object_type": "lesson_decision", "native_key": "d-teacher-press-bring"},
                "state": "given",
            }),
            request="seed-bring-press",
        )
        with bed.knowing() as k:
            k["bring_papers"] = [{"key": "p-bring-clinic-1", "student": vega, "day": day, "title": "invented clinic paper"}]
            k["bring_skip_no_due"] = [altair]
        return vega, deneb, altair

    def test_w24_dry_run_leaves_store_unchanged_and_write_brings_in_idempotently(self):
        bed = self.bed("used")
        with bed.knowing() as k:
            # 2026-12-25 16:30 KST (inside lesson hours; dry run is allowed).
            k["now"] = calendar.timegm(time.strptime("2026-12-25T07:30:00", "%Y-%m-%dT%H:%M:%S"))
        vega, deneb, altair = self._seed_terminal_day(bed)
        pressed_before = bed.heads("homework")["h-teacher-press-bring"]
        store_before = hashlib.sha256(bed.read(f"{STORE}/academy_memory.sqlite")).hexdigest()

        # Dry run: prints counts, no pupil names/keys/texts, store byte for byte unchanged.
        raw = bed.run("bring", "--day=2026-12-23", raw=True)
        for secret in ("vega", "deneb", "altair", vega, deneb, altair, "invented hw", "teacher pressed", "invented clinic"):
            self.assertNotIn(secret, raw)
        last, steps, _ = well(bed, "bring", "--day=2026-12-23")
        said = steps["bring"]
        self.assertEqual(said["mode"], "dry_run")
        self.assertEqual(said["rest"], True)
        self.assertEqual((said["homeworks"], said["papers"], said["skipped"]), (1, 1, 2))
        self.assertEqual(said["skipped_by_code"], {"explained": 1, "no_due_day": 1})
        self.assertEqual(said["differ"], 0)
        self.assertEqual(hashlib.sha256(bed.read(f"{STORE}/academy_memory.sqlite")).hexdigest(), store_before)
        self.assertEqual([n for n in os.listdir(bed.p(f"{KEEP}/tmp")) if n.startswith("bring-")], [])
        self.assertIn("homeworks", last)

        # Outside lesson hours: --write brings homework and paper in, leaves teacher's press untouched.
        with bed.knowing() as k:
            k["now"] = calendar.timegm(time.strptime("2026-12-25T13:00:00", "%Y-%m-%dT%H:%M:%S"))  # 22:00 KST
        _, wsteps, _ = well(bed, "bring", "--day=2026-12-23", "--write")
        wsaid = wsteps["bring"]
        self.assertEqual(wsaid["mode"], "write")
        self.assertEqual((wsaid["written"], wsaid["already_applied"], wsaid["left"]), (2, 0, 0))
        self.assertEqual(wsaid["actions_grew"], wsaid["written_actions"])
        self.assertEqual((wsaid["remaining_batches"], wsaid["remaining_actions"]), (0, 0))
        self.assertEqual([n for n in os.listdir(bed.p(f"{KEEP}/tmp")) if n.startswith("bring-")], [])

        hws = bed.heads("homework")
        self.assertEqual(hws["h-teacher-press-bring"], pressed_before)
        self.assertEqual(len(hws), 2)
        brought_hw = next(v for k_, v in hws.items() if k_ != "h-teacher-press-bring")
        self.assertEqual(brought_hw["text"], "- 2026-12-28까지\n- invented hw vega 5문항")
        self.assertIn("p-bring-clinic-1", bed.heads("paper"))

        # Run --write twice: nothing new written.
        store_after_first = hashlib.sha256(bed.read(f"{STORE}/academy_memory.sqlite")).hexdigest()
        _, w2steps, _ = well(bed, "bring", "--day=2026-12-23", "--write")
        w2said = w2steps["bring"]
        self.assertEqual((w2said["batches"], w2said["written"], w2said["actions_grew"]), (0, 0, 0))
        self.assertEqual(hashlib.sha256(bed.read(f"{STORE}/academy_memory.sqlite")).hexdigest(), store_after_first)

    def test_w24_batch_refused_in_middle_stops_with_counts_and_reruns_cleanly(self):
        bed = self.bed("used")
        with bed.knowing() as k:
            k["now"] = calendar.timegm(time.strptime("2026-12-25T13:00:00", "%Y-%m-%dT%H:%M:%S"))
        self._seed_terminal_day(bed)
        with bed.knowing() as k:
            k["refuse_batch"] = {"index": 1, "code": "engine_rule_refused"}
        code, last, steps, _ = go(bed, "bring", "--day=2026-12-23", "--write")
        self.assertEqual(code, 1)
        self.assertEqual(last["error"]["code"], "engine_rule_refused")
        bstep = steps["bring"]
        self.assertEqual((bstep["written"], bstep["left"]), (1, 1))
        self.assertEqual([n for n in os.listdir(bed.p(f"{KEEP}/tmp")) if n.startswith("bring-")], [])
        # First batch stayed, second batch did not.
        self.assertEqual(len(bed.heads("homework")), 2)
        self.assertNotIn("p-bring-clinic-1", bed.heads("paper"))

        # Clear refusal and run again: finishes the remaining batch.
        with bed.knowing() as k:
            k.pop("refuse_batch", None)
        _, wsteps, _ = well(bed, "bring", "--day=2026-12-23", "--write")
        self.assertEqual((wsteps["bring"]["written"], wsteps["bring"]["left"]), (1, 0))
        self.assertIn("p-bring-clinic-1", bed.heads("paper"))

    def test_w24_refusals(self):
        bed = self.bed("used")
        with bed.knowing() as k:
            k["now"] = calendar.timegm(time.strptime("2026-12-25T13:00:00", "%Y-%m-%dT%H:%M:%S"))  # 22:00 KST
        # No day / invalid day.
        self.refused("day_invalid", bed, "bring")
        for bad in ("2026-02-30", "20261223", "not-a-day", ""):
            self.refused("day_invalid", bed, "bring", f"--day={bad}")
        # Day after today in Korea (2026-12-25).
        self.refused("day_in_future", bed, "bring", "--day=2026-12-26")
        # In lesson hours with --write.
        with bed.knowing() as k:
            k["now"] = calendar.timegm(time.strptime("2026-12-25T07:30:00", "%Y-%m-%dT%H:%M:%S"))  # 16:30 KST
        self.refused("in_lesson", bed, "bring", "--day=2026-12-23", "--write")
        with bed.knowing() as k:
            k["now"] = calendar.timegm(time.strptime("2026-12-25T13:00:00", "%Y-%m-%dT%H:%M:%S"))
        # Freeze.
        bed.write(FREEZE, {"reason": "someone", "at": "2026-12-25T12:00:00Z"})
        self.refused("store_frozen", bed, "bring", "--day=2026-12-23")
        os.unlink(bed.p(FREEZE))
        # Open step.
        state = bed.json(STATE)
        bed.write(STATE, {**state, "open": {"run": "r", "verb": "update", "key": "c", "step": "update", "at": bed.now(), "scratch": []}})
        self.refused("cut_open", bed, "bring", "--day=2026-12-23")
        bed.write(STATE, state)
        # Lock held.
        with open(bed.p(f"{KEEP}/lock"), "ab") as fh:
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.refused("already_running", bed, "bring", "--day=2026-12-23")
        # Store does not answer.
        with bed.knowing() as k:
            k["fails"] = ["ont "]
        self.refused("store_unreadable", bed, "bring", "--day=2026-12-23")
        with bed.knowing() as k:
            k["fails"] = []
        # Version below 7.
        fresh = self.bed("fresh")
        with fresh.knowing() as k:
            k["now"] = calendar.timegm(time.strptime("2026-12-25T13:00:00", "%Y-%m-%dT%H:%M:%S"))
        self.refused("store_not_version_7", fresh, "bring", "--day=2026-12-23")

    def test_w24_bring_not_whole_when_second_pass_still_has_work(self):
        bed = self.bed("used")
        with bed.knowing() as k:
            k["now"] = calendar.timegm(time.strptime("2026-12-25T13:00:00", "%Y-%m-%dT%H:%M:%S"))
            k["bring_not_whole"] = True
        self.refused("bring_not_whole", bed, "bring", "--day=2026-12-23", "--write")
        self.assertEqual([n for n in os.listdir(bed.p(f"{KEEP}/tmp")) if n.startswith("bring-")], [])

    def test_w24_cut_at_every_point_ends_in_same_store_and_cleans_scratch(self):
        bed_ref = self.bed("used")
        with bed_ref.knowing() as k:
            k["now"] = calendar.timegm(time.strptime("2026-12-25T13:00:00", "%Y-%m-%dT%H:%M:%S"))
        self._seed_terminal_day(bed_ref)
        well(bed_ref, "bring", "--day=2026-12-23", "--write")
        want_hws = bed_ref.heads("homework")
        want_papers = bed_ref.heads("paper")

        probe = self.bed("used")
        self.addCleanup(probe.gone)
        with probe.knowing() as k:
            k["now"] = calendar.timegm(time.strptime("2026-12-25T13:00:00", "%Y-%m-%dT%H:%M:%S"))
        self._seed_terminal_day(probe)
        cuts = cuts_of(probe, ("bring", "--day=2026-12-23", "--write"))
        self.assertTrue(cuts)
        for cut_at, _ in cuts:
            bed = self.bed("used")
            with bed.knowing() as k:
                k["now"] = calendar.timegm(time.strptime("2026-12-25T13:00:00", "%Y-%m-%dT%H:%M:%S"))
            self._seed_terminal_day(bed)
            status, _, _, _ = go(bed, "bring", "--day=2026-12-23", "--write", cut=cut_at)
            self.assertEqual(status, -signal.SIGKILL)
            well(bed, "bring", "--day=2026-12-23", "--write")
            self.assertEqual(bed.heads("homework"), want_hws)
            self.assertEqual(bed.heads("paper"), want_papers)
            self.assertEqual([n for n in os.listdir(bed.p(f"{KEEP}/tmp")) if n.startswith("bring-")], [])
            bed.gone()

        # Also check heal cleans leftover bring-* scratch.
        bed_heal = self.bed("used")
        os.makedirs(bed_heal.p(f"{KEEP}/tmp/bring-20261225T130000Z"), mode=0o700, exist_ok=True)
        code, _, _, _ = go(bed_heal, "heal")
        self.assertEqual(code, 0)
        self.assertEqual([n for n in os.listdir(bed_heal.p(f"{KEEP}/tmp")) if n.startswith("bring-")], [])


class RehearseLists(Case):
    """R5 points 7-9: --lists for part 1, info lines, and exit code 3."""

    def _make_lists(self, bed, path="/lists-src"):
        os.makedirs(bed.p(f"{path}/notes"), mode=0o700, exist_ok=True)
        os.chmod(bed.p(path), 0o700)
        os.chmod(bed.p(f"{path}/notes"), 0o700)
        for name in ("d1", "r1", "d2", "r2"):
            bed.write(f"{path}/{name}.jsonl", json.dumps({"secret": f"top-secret-{name}"}) + "\n", 0o600)
            bed.write(f"{path}/{name}.jsonl.freeze.json", {"frozen": True}, 0o600)
        bed.write(f"{path}/notes/vega-2026-12-22.notes", "[progress]\nsecret-note-body\n", 0o600)
        return bed.p(path)

    def test_r5_rehearse_part1_copies_lists_records_digests_and_counts_extras(self):
        bed = self.bed("release")
        src = self._make_lists(bed)
        bed.write("/lists-src/extra.txt", "ignore me\n", 0o600)
        bed.write("/lists-src/notes/extra.txt", "ignore me too\n", 0o600)
        raw = bed.run("rehearse", "--part", "1", "--lists", src, raw=True)
        self.assertNotIn("top-secret-", raw)
        self.assertNotIn("secret-note-body", raw)
        self.assertNotIn("vega", raw)
        lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
        rline = next(n for n in lines if n.get("step") == "rehearse")
        self.assertTrue(rline["ok"])
        info = rline["lists"]
        self.assertEqual(info["skipped"], 2)
        self.assertEqual(info["notes"], 1)
        self.assertEqual(info["files"]["d1.jsonl"], sha(bed.read("/lists-src/d1.jsonl")))
        self.assertEqual(info["notes_digests"], [sha(bed.read("/lists-src/notes/vega-2026-12-22.notes"))])

    def test_r5_rehearse_part1_optional_unsaid_copied_digested_and_never_logged(self):
        # With unsaid.jsonl: copied 0600, digested, not counted in skipped, text never printed.
        bed = self.bed("release")
        src = self._make_lists(bed)
        unsaid = json.dumps({"sid": "s-1", "why": "secret-unsaid-reason"}) + "\n"
        bed.write("/lists-src/unsaid.jsonl", unsaid, 0o600)
        bed.write("/lists-src/extra.txt", "ignore me\n", 0o600)
        bed.write("/lists-src/notes/extra.txt", "ignore me too\n", 0o600)
        raw = bed.run("rehearse", "--part", "1", "--lists", src, raw=True)
        self.assertNotIn("secret-unsaid-reason", raw)
        lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
        rline = next(n for n in lines if n.get("step") == "rehearse")
        self.assertTrue(rline["ok"])
        want_sha = sha(bed.read("/lists-src/unsaid.jsonl"))
        self.assertEqual(rline["lists"]["skipped"], 2)
        self.assertEqual(rline["lists"]["files"]["unsaid.jsonl"], want_sha)
        self.assertEqual(bed.known["rehearsed_lists"]["unsaid.jsonl"], want_sha)
        # Without unsaid.jsonl: ok, no unsaid.jsonl key in digests or staged lists.
        b_no = self.bed("release")
        src_no = self._make_lists(b_no, "/lists-no-unsaid")
        raw_no = b_no.run("rehearse", "--part", "1", "--lists", src_no, raw=True)
        rline_no = next(json.loads(line) for line in raw_no.splitlines() if line.strip() and json.loads(line).get("step") == "rehearse")
        self.assertTrue(rline_no["ok"])
        self.assertNotIn("unsaid.jsonl", rline_no["lists"]["files"])
        self.assertNotIn("unsaid.jsonl", b_no.known["rehearsed_lists"])

    def test_r5_rehearse_part1_invalid_unsaid_refused(self):
        b_sym = self.bed("release")
        d_sym = self._make_lists(b_sym, "/unsaid-sym")
        os.symlink(os.path.join(d_sym, "d1.jsonl"), os.path.join(d_sym, "unsaid.jsonl"))
        self.refused("lists_invalid", b_sym, "rehearse", "--part", "1", "--lists", d_sym)
        b_big = self.bed("release")
        d_big = self._make_lists(b_big, "/unsaid-big")
        with open(os.path.join(d_big, "unsaid.jsonl"), "wb") as fh:
            fh.seek(5 * 1024 * 1024)
            fh.write(b"x")
        self.refused("lists_invalid", b_big, "rehearse", "--part", "1", "--lists", d_big)

    def test_r5_rehearse_part1_missing_invalid_and_part2_refused(self):
        bed = self.bed("release")
        # Without --lists
        self.refused("lists_missing", bed, "rehearse", "--part", "1")
        self.assertEqual([n for n in os.listdir(bed.p(KEEP)) if n.startswith("rehearsal-")], [])
        # Part 2 with --lists refused as usage
        src = self._make_lists(bed)
        code, last, _, _ = go(bed, "rehearse", "--part", "2", "--lists", src)
        self.assertEqual((code, last["error"]["code"]), (2, "usage"))
        # Missing each of the 8 files or notes/
        for missing in ("d1.jsonl", "d1.jsonl.freeze.json", "r1.jsonl", "r1.jsonl.freeze.json",
                        "d2.jsonl", "d2.jsonl.freeze.json", "r2.jsonl", "r2.jsonl.freeze.json", "notes"):
            b = self.bed("release")
            d = self._make_lists(b, f"/miss-{missing}")
            target = os.path.join(d, missing)
            if os.path.isdir(target):
                shutil.rmtree(target)
            else:
                os.unlink(target)
            self.refused("lists_missing", b, "rehearse", "--part", "1", "--lists", d)
            self.assertEqual([n for n in os.listdir(b.p(KEEP)) if n.startswith("rehearsal-")], [])
        # Symlink refused
        b_sym = self.bed("release")
        d_sym = self._make_lists(b_sym, "/sym")
        os.unlink(os.path.join(d_sym, "d1.jsonl"))
        os.symlink(os.path.join(d_sym, "r1.jsonl"), os.path.join(d_sym, "d1.jsonl"))
        self.refused("lists_invalid", b_sym, "rehearse", "--part", "1", "--lists", d_sym)
        # Symlink inside notes/*.notes refused
        b_nsym = self.bed("release")
        d_nsym = self._make_lists(b_nsym, "/nsym")
        os.symlink(os.path.join(d_nsym, "d1.jsonl"), os.path.join(d_nsym, "notes", "link.notes"))
        self.refused("lists_invalid", b_nsym, "rehearse", "--part", "1", "--lists", d_nsym)
        # File > 5 MB refused
        b_big = self.bed("release")
        d_big = self._make_lists(b_big, "/big")
        with open(os.path.join(d_big, "d1.jsonl"), "wb") as fh:
            fh.seek(5 * 1024 * 1024)
            fh.write(b"x")
        self.refused("lists_invalid", b_big, "rehearse", "--part", "1", "--lists", d_big)
        # Non-root owner refused
        b_own = self.bed("release")
        d_own = self._make_lists(b_own, "/own")
        script = load()
        script.ROOT = ""
        target = os.path.join(d_own, "d1.jsonl")
        real_lstat = os.lstat
        def fake_lstat(path):
            st = real_lstat(path)
            if path == target:
                return os.stat_result((st.st_mode, st.st_ino, st.st_dev, st.st_nlink, 65534, 65534, st.st_size,
                                       st.st_atime, st.st_mtime, st.st_ctime))
            return st
        with unittest.mock.patch("os.lstat", side_effect=fake_lstat):
            with self.assertRaises(script.Stop) as stopped:
                script.read_rehearsal_lists(d_own)
        self.assertEqual(stopped.exception.code, "lists_invalid")
        self.assertIn("owner is not root", stopped.exception.detail)

    def test_r5_rehearse_info_lines_and_limit_rules(self):
        # Good run with informative line (limit=null, ok=null) passes and shows it.
        bed = self.bed("release")
        src = self._make_lists(bed)
        with bed.knowing() as k:
            k["rehearsal_lines"] = [
                {"name": "differences of the copy", "value": 0, "limit": 0, "ok": True, "engine": "sqlite"},
                {"name": "freeze seconds", "value": 12.5, "limit": None, "ok": None, "engine": "sqlite"},
            ]
        raw = bed.run("rehearse", "--part", "1", "--lists", src, raw=True)
        lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
        self.assertTrue(lines[-1]["ok"])
        self.assertIn({"name": "freeze seconds", "value": 12.5, "limit": None, "ok": None, "engine": "sqlite"}, lines)
        # Limit with ok=null fails.
        for bad_lines in (
            [{"name": "with limit", "value": 1, "limit": 0, "ok": None, "engine": "sqlite"}],
            [{"name": "info only", "value": 1, "limit": None, "ok": None, "engine": "sqlite"}],
            [{"name": "no limit key", "value": 1, "ok": None, "engine": "sqlite"}],
            [{"name": "null limit ok true only", "value": 1, "limit": None, "ok": True, "engine": "sqlite"}],
        ):
            b = self.bed("release")
            s = self._make_lists(b)
            with b.knowing() as k:
                k["rehearsal_lines"] = bad_lines
            self.refused("rehearsal_failed", b, "rehearse", "--part", "1", "--lists", s)

    def test_r5_rehearse_exit_3_only_a_trial(self):
        bed = self.bed("release")
        src = self._make_lists(bed)
        with bed.knowing() as k:
            k["rehearsal_lines"] = [{"name": "all ok", "value": 0, "limit": 0, "ok": True, "engine": "sqlite"}]
            k["rehearsal_exit"] = 3
        last = self.refused("rehearsal_failed", bed, "rehearse", "--part", "1", "--lists", src)
        self.assertIn("only a trial", last["error"]["detail"])
        self.assertFalse(bed.json(STATE)["rehearsals"][C1]["ok"])
        self.assertNotIn("1", bed.json(STATE)["rehearsals"][C1]["parts"])
        self.refused("rehearsal_missing", bed, *DATABASE)

    def _make_judged(self, bed, path="/judged-src"):
        os.makedirs(bed.p(path), mode=0o700, exist_ok=True)
        os.chmod(bed.p(path), 0o700)
        for name, body in (
            ("key.json", json.dumps({"secret": ("top-secret-key")}) + "\n"),
            ("judge1.jsonl", '{"id":"p-0001","said":false,"by":[],"lacks":"secret-j1"}\n'),
            ("judge2.jsonl", '{"id":"p-0001","said":false,"by":[],"lacks":"secret-j2"}\n'),
        ):
            bed.write(f"{path}/{name}", body, 0o600)
        return bed.p(path)

    def test_r5_rehearse_part1_judged_copies_digests_and_keeps_only_results(self):
        bed = self.bed("release")
        src = self._make_lists(bed)
        jdir = self._make_judged(bed)
        bed.write("/judged-src/pairs.jsonl", '{"id":"p-0001"}\n', 0o600)
        raw = bed.run("rehearse", "--part", "1", "--lists", src, "--judged", jdir, raw=True)
        self.assertNotIn("top-secret-key", raw)
        self.assertNotIn("secret-j1", raw)
        self.assertNotIn("secret-j2", raw)
        lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
        rline = next(n for n in lines if n.get("step") == "rehearse")
        self.assertTrue(rline["ok"])
        self.assertEqual(rline["judged"]["skipped"], 1)
        self.assertEqual(rline["judged"]["files"]["key.json"], sha(bed.read("/judged-src/key.json")))
        self.assertEqual(rline["judged"]["files"]["judge1.jsonl"], sha(bed.read("/judged-src/judge1.jsonl")))
        self.assertEqual(rline["judged"]["files"]["judge2.jsonl"], sha(bed.read("/judged-src/judge2.jsonl")))
        argv = bed.known["rehearsed"]
        out_arg = next(a[6:] for a in argv if a.startswith("--out="))
        self.assertTrue(out_arg.startswith("/var/tmp/gang-a-rehearsal/"))
        self.assertIn(f"--judge-key={out_arg}/judged/key.json", argv)
        self.assertIn(f"--judge1={out_arg}/judged/judge1.jsonl", argv)
        self.assertIn(f"--judge2={out_arg}/judged/judge2.jsonl", argv)
        # Working dir is removed; KEEP/rehearsal-<run> stays with lines, report.json and digests only.
        self.assertEqual(os.listdir(bed.p("/var/tmp/gang-a-rehearsal")), [])
        kept = sorted(n for n in os.listdir(bed.p(KEEP)) if n.startswith("rehearsal-"))
        self.assertEqual(len(kept), 1)
        kept_files = sorted(os.listdir(bed.p(f"{KEEP}/{kept[0]}")))
        self.assertEqual(kept_files, ["digests.json", "lines.jsonl", "report.json"])
        self.assertEqual(bed.json(f"{KEEP}/{kept[0]}/digests.json")["judged"], rline["judged"])

    def test_r5_rehearse_part1_judged_missing_invalid_and_part2_refused(self):
        bed = self.bed("release")
        jdir = self._make_judged(bed)
        code, last, _, _ = go(bed, "rehearse", "--part", "2", "--judged", jdir)
        self.assertEqual((code, last["error"]["code"]), (2, "usage"))
        # Missing directory
        b_miss = self.bed("release")
        self.refused("judged_missing", b_miss, "rehearse", "--part", "1", "--lists", self._make_lists(b_miss),
                     "--judged", b_miss.p("/no-such-judged"))
        # Missing each required file
        for missing in ("key.json", "judge1.jsonl", "judge2.jsonl"):
            b = self.bed("release")
            lsrc = self._make_lists(b)
            j = self._make_judged(b, f"/j-miss-{missing}")
            os.unlink(os.path.join(j, missing))
            self.refused("judged_missing", b, "rehearse", "--part", "1", "--lists", lsrc, "--judged", j)
            self.assertEqual([n for n in os.listdir(b.p(KEEP)) if n.startswith("rehearsal-")], [])
        # Symlinked file refused
        b_sym = self.bed("release")
        lsrc = self._make_lists(b_sym)
        j_sym = self._make_judged(b_sym, "/j-sym")
        os.unlink(os.path.join(j_sym, "judge1.jsonl"))
        os.symlink(os.path.join(j_sym, "judge2.jsonl"), os.path.join(j_sym, "judge1.jsonl"))
        self.refused("judged_invalid", b_sym, "rehearse", "--part", "1", "--lists", lsrc, "--judged", j_sym)
        # Symlinked directory refused
        b_dsym = self.bed("release")
        lsrc = self._make_lists(b_dsym)
        j_real = self._make_judged(b_dsym, "/j-real")
        j_link = b_dsym.p("/j-link")
        os.symlink(j_real, j_link)
        self.refused("judged_invalid", b_dsym, "rehearse", "--part", "1", "--lists", lsrc, "--judged", j_link)
        # Non-root owner refused
        b_own = self.bed("release")
        j_own = self._make_judged(b_own, "/j-own")
        script = load()
        script.ROOT = ""
        target = os.path.join(j_own, "key.json")
        real_lstat = os.lstat
        def fake_lstat(path):
            st = real_lstat(path)
            if path == target:
                return os.stat_result((st.st_mode, st.st_ino, st.st_dev, st.st_nlink, 65534, 65534, st.st_size,
                                       st.st_atime, st.st_mtime, st.st_ctime))
            return st
        with unittest.mock.patch("os.lstat", side_effect=fake_lstat):
            with self.assertRaises(script.Stop) as stopped:
                script.read_rehearsal_judged(j_own)
        self.assertEqual(stopped.exception.code, "judged_invalid")
        self.assertIn("owner is not root", stopped.exception.detail)

    def test_r5_rehearse_work_exists_or_symlink_refused(self):
        script = load()
        # Pre-existing working directory refused and left intact.
        b_ex = self.bed("release")
        run_id = script.stamp(b_ex.known["now"])
        src = self._make_lists(b_ex)
        work_rel = f"/var/tmp/gang-a-rehearsal/{run_id}"
        os.makedirs(b_ex.p("/var/tmp/gang-a-rehearsal"), mode=0o700, exist_ok=True)
        os.chmod(b_ex.p("/var/tmp/gang-a-rehearsal"), 0o700)
        os.makedirs(b_ex.p(work_rel), mode=0o700, exist_ok=True)
        os.chmod(b_ex.p(work_rel), 0o700)
        b_ex.write(f"{work_rel}/keep.txt", "do not delete\n", 0o600)
        self.refused("rehearsal_work_exists", b_ex, "rehearse", "--part", "1", "--lists", src)
        self.assertTrue(b_ex.there(f"{work_rel}/keep.txt"))
        self.assertEqual([n for n in os.listdir(b_ex.p(KEEP)) if n.startswith("rehearsal-")], [])
        # Symlink in place of working directory refused and left intact.
        b_sl = self.bed("release")
        sl_run_id = script.stamp(b_sl.known["now"])
        sl_work_rel = f"/var/tmp/gang-a-rehearsal/{sl_run_id}"
        src = self._make_lists(b_sl)
        os.makedirs(b_sl.p("/var/tmp/gang-a-rehearsal"), mode=0o700, exist_ok=True)
        os.chmod(b_sl.p("/var/tmp/gang-a-rehearsal"), 0o700)
        os.makedirs(b_sl.p("/elsewhere"), mode=0o700, exist_ok=True)
        os.symlink(b_sl.p("/elsewhere"), b_sl.p(sl_work_rel))
        self.refused("rehearsal_work_invalid", b_sl, "rehearse", "--part", "1", "--lists", src)
        self.assertTrue(os.path.islink(b_sl.p(sl_work_rel)))
        # Symlink in place of /var/tmp/gang-a-rehearsal refused.
        b_bs = self.bed("release")
        src = self._make_lists(b_bs)
        os.makedirs(b_bs.p("/elsewhere"), mode=0o700, exist_ok=True)
        os.symlink(b_bs.p("/elsewhere"), b_bs.p("/var/tmp/gang-a-rehearsal"))
        self.refused("rehearsal_work_invalid", b_bs, "rehearse", "--part", "1", "--lists", src)
        self.assertTrue(os.path.islink(b_bs.p("/var/tmp/gang-a-rehearsal")))

    def test_r5_rehearse_refused_and_killed_clean_work_dir_by_open_name(self):
        # Refused run removes its working dir.
        b_fail = self.bed("release")
        src = self._make_lists(b_fail)
        with b_fail.knowing() as k:
            k["rehearsal_fails"] = True
        self.refused("rehearsal_failed", b_fail, "rehearse", "--part", "1", "--lists", src)
        self.assertEqual(os.listdir(b_fail.p("/var/tmp/gang-a-rehearsal")), [])
        # Killed run: heal removes the exact working dir named in open["scratch"], leaving an unrelated sibling untouched.
        b_trace = self.bed("release")
        trace_src = self._make_lists(b_trace)
        trace = go(b_trace, "rehearse", "--part", "1", "--lists", trace_src)[3]
        cut_at = next(n for n, what in enumerate(trace, 1) if what.startswith("before ap-academy-rehearse"))
        b_kill = self.bed("release")
        src = self._make_lists(b_kill)
        os.makedirs(b_kill.p("/var/tmp/gang-a-rehearsal/unrelated"), mode=0o700, exist_ok=True)
        os.chmod(b_kill.p("/var/tmp/gang-a-rehearsal"), 0o700)
        b_kill.write("/var/tmp/gang-a-rehearsal/unrelated/stay.txt", "stay\n", 0o600)
        go(b_kill, "rehearse", "--part", "1", "--lists", src, cut=cut_at)
        open_scratch = b_kill.json(STATE)["open"]["scratch"]
        work_entries = [p for p in open_scratch if p.startswith("/var/tmp/gang-a-rehearsal/")]
        self.assertEqual(len(work_entries), 1)
        b_kill.run("heal", "--this-host")
        self.assertFalse(b_kill.there(work_entries[0]))
        self.assertTrue(b_kill.there("/var/tmp/gang-a-rehearsal/unrelated/stay.txt"))

    def test_r5_rehearse_keeps_fault_reason_and_names_expected_form(self):
        for err_line in (
            "rehearsal_broken: TypeError ENOENT at rehearsal/main.ts:1970",
            "rehearsal_broken: Error at a place not known",
        ):
            b = self.bed("release")
            src = self._make_lists(b)
            with b.knowing() as k:
                k["rehearsal_exit"] = 2
                k["rehearsal_lines"] = [{"name": "fault", "value": "rehearsal_broken", "limit": "ok", "ok": False, "engine": "none"}]
                k["rehearsal_fault_txt"] = err_line + "\n"
                k["rehearsal_stderr"] = err_line + "\nstack line\n"
            last = self.refused("rehearsal_failed", b, "rehearse", "--part", "1", "--lists", src)
            self.assertIn(err_line, last["error"]["detail"])
            self.assertNotIn("stack line", last["error"]["detail"])
            self.assertEqual(os.listdir(b.p("/var/tmp/gang-a-rehearsal")), [])
            kept = [n for n in os.listdir(b.p(KEEP)) if n.startswith("rehearsal-")]
            self.assertEqual(len(kept), 1)
            fault_path = b.p(f"{KEEP}/{kept[0]}/fault.txt")
            self.assertTrue(os.path.isfile(fault_path) and not os.path.islink(fault_path))
            self.assertEqual(os.stat(fault_path).st_mode & 0o777, 0o600)
            self.assertEqual(b.read(f"{KEEP}/{kept[0]}/fault.txt"), (err_line + "\n").encode("utf-8"))
        # Oversized fault.txt (>64 KB) is not copied.
        b_big = self.bed("release")
        src_big = self._make_lists(b_big)
        with b_big.knowing() as k:
            k["rehearsal_exit"] = 2
            k["rehearsal_lines"] = [{"name": "fault", "value": "rehearsal_broken", "limit": "ok", "ok": False, "engine": "none"}]
            k["rehearsal_fault_txt"] = "x" * (64 * 1024 + 1)
            k["rehearsal_stderr"] = "rehearsal_broken: Error at rehearsal/main.ts:1\n"
        self.refused("rehearsal_failed", b_big, "rehearse", "--part", "1", "--lists", src_big)
        kept_big = [n for n in os.listdir(b_big.p(KEEP)) if n.startswith("rehearsal-")]
        self.assertEqual(len(kept_big), 1)
        self.assertFalse(b_big.there(f"{KEEP}/{kept_big[0]}/fault.txt"))

    def test_r5_rehearse_other_stderr_text_stays_out_of_message(self):
        for bad_err in (
            "secret: invented-secret-pupil at rehearsal/main.ts:12\n",
            "rehearsal_broken: Error at rehearsal/main.ts:12 invented-secret-pupil\n",
            "rehearsal_broken: Error at other/file.ts:12\n",
            "\nrehearsal_broken: Error at rehearsal/main.ts:12\n",
        ):
            b = self.bed("release")
            src = self._make_lists(b)
            with b.knowing() as k:
                k["rehearsal_exit"] = 2
                k["rehearsal_lines"] = [{"name": "fault", "value": "rehearsal_broken", "limit": "ok", "ok": False, "engine": "none"}]
                k["rehearsal_fault_txt"] = "invented-secret-pupil\n"
                k["rehearsal_stderr"] = bad_err
            last = self.refused("rehearsal_failed", b, "rehearse", "--part", "1", "--lists", src)
            detail = last["error"]["detail"]
            self.assertNotIn("invented-secret-pupil", detail)
            self.assertNotIn("secret", detail)
            self.assertNotIn("other/file.ts", detail)
            self.assertIn("fault.txt", detail)
            kept = [n for n in os.listdir(b.p(KEEP)) if n.startswith("rehearsal-")]
            fault_path = b.p(f"{KEEP}/{kept[0]}/fault.txt")
            self.assertTrue(os.path.isfile(fault_path))
            self.assertEqual(os.stat(fault_path).st_mode & 0o777, 0o600)
            self.assertEqual(b.read(f"{KEEP}/{kept[0]}/fault.txt"), b"invented-secret-pupil\n")

    def test_r5_rehearse_linked_fault_txt_is_not_followed(self):
        b = self.bed("release")
        src = self._make_lists(b)
        b.write("/secret-fault-target.txt", "linked-secret-data\n", 0o600)
        with b.knowing() as k:
            k["rehearsal_exit"] = 2
            k["rehearsal_lines"] = [{"name": "fault", "value": "rehearsal_broken", "limit": "ok", "ok": False, "engine": "none"}]
            k["rehearsal_fault_link"] = b.p("/secret-fault-target.txt")
            k["rehearsal_stderr"] = "rehearsal_broken: Error at rehearsal/main.ts:1970\n"
        last = self.refused("rehearsal_failed", b, "rehearse", "--part", "1", "--lists", src)
        self.assertNotIn("linked-secret-data", json.dumps(last))
        kept = [n for n in os.listdir(b.p(KEEP)) if n.startswith("rehearsal-")]
        self.assertEqual(len(kept), 1)
        self.assertFalse(b.there(f"{KEEP}/{kept[0]}/fault.txt"))
        self.assertEqual(b.read("/secret-fault-target.txt"), b"linked-secret-data\n")

    def test_i1_release_archive_contains_all_external_paths_and_nothing_extra(self):
        script = load()
        paths = script.RELEASE_PATHS
        self.assertFalse([p for p in paths if p.startswith("modules/academy-workbench")])
        archive = subprocess.run(["git", "-C", str(REPO), "archive", "--format=tar", "HEAD", *paths],
                                 capture_output=True, check=True).stdout
        members = set()
        with tarfile.open(fileobj=io.BytesIO(archive), mode="r:") as tar:
            for m in tar.getmembers():
                members.add(m.name.rstrip("/"))
        # Nothing of academy-workbench, so never the invented books: the build puts the real ones of the host in their place.
        self.assertEqual([m for m in members if m.startswith("modules/academy-workbench")], [])
        members |= {script.TEXTBOOK_PLACE, *(f"{script.TEXTBOOK_PLACE}/{n}" for n in script.TEXTBOOK_FILES)}
        self.assertEqual(sorted(script.TEXTBOOK_FILES), ["textbook-structure-lms.json", "textbook-structure.json"])
        self.assertEqual(script.TEXTBOOK_PLACE, "modules/academy-workbench/tools/edu-ops/data")
        # Every relative path read/imported outside modules/gang-a by non-test runtime files must exist in the release.
        root = (REPO / "modules/gang-a").resolve()
        repo = REPO.resolve()
        rel_pat = re.compile(r"""["'`](\.\./[^"'`\s${}]+)["'`]""")
        repo_root_pat = re.compile(r"""join\(\s*REPO_ROOT\s*,\s*["']([^"']+)["']\s*\)""")
        missing = []
        for p in sorted(root.rglob("*")):
            if not p.is_file() or p.suffix not in (".ts", ".tsx", ".js", ".mjs", ".cjs"):
                continue
            rel = p.relative_to(root).as_posix()
            if ("/tests/" in rel or rel.endswith(".test.ts") or rel.startswith("tests/")
                    or "/try/" in rel or "/proof/" in rel or rel == "contract/recordings/record.ts"):
                continue
            text = p.read_text(encoding="utf-8", errors="ignore")
            for i, line in enumerate(text.splitlines(), 1):
                for m in rel_pat.finditer(line):
                    target = (p.parent / m.group(1)).resolve()
                    try:
                        target.relative_to(root)
                        continue
                    except ValueError:
                        pass
                    try:
                        trel = target.relative_to(repo).as_posix()
                    except ValueError:
                        missing.append((f"{rel}:{i}", m.group(1)))
                        continue
                    if trel != "." and trel not in members:
                        missing.append((f"{rel}:{i}", trel))
            if "REPO_ROOT" in text:
                for m in repo_root_pat.finditer(text):
                    if m.group(1) not in members:
                        missing.append((rel, m.group(1)))
        self.assertEqual(missing, [], f"release archive lacks external paths: {missing}")


class V1Restore(Case):
    def test_v1_he_is_told_what_leaves_and_nothing_is_sent(self):
        bed = self.bed("on")
        used(bed)
        bed.apply(STORE, ("effect_gate", "daily_record", {"state": "open"}), request="gate")
        journal, presses = bed.read(JOURNAL), bed.read(PRESSES)
        choose_older = dump_of(bed)
        code, last, steps, _ = go(bed, "restore", "--dump", choose_older)
        self.assertEqual((code, last["error"]["code"]), (1, "word_missing"))
        self.assertEqual((steps["count"]["n"], steps["count"]["m"]), (4, 3))  # the gate is an action of no device: it counts as the terminal's
        self.assertIn("누르신 4건과 터미널로 적은 3건", last["sentence"])
        folder = steps["count"]["dir"]
        self.assertEqual({r["tap"] for r in bed.json(f"{folder}/lost-press.json")}, {"t-verdict-1", "t-verdict-2", "t-save", "t-cancel"})
        self.assertLessEqual({"vega", "deneb"}, {r["pupil"] for r in bed.json(f"{folder}/lost-terminal.json")})
        well(bed, "restore", "--word", WORDS["D"])
        self.assertEqual((bed.known["sent"], bed.heads("lesson_decision"), bed.read(PRESSES)), ([], {}, presses))
        self.assertTrue(bed.read(JOURNAL).startswith(journal))
        self.assertNotIn("after the dump, one", bed.notes())
        self.assertFalse(bed.there("/var/lib/gang-a/runner/restored"))  # the runner has seen it and taken it away
        self.assertEqual(json.loads(bed.read(JOURNAL).splitlines()[-1])["is"], "restored")
        self.assertTrue([n for n in os.listdir(bed.p(folder)) if n.startswith("before-")])

    def test_v1_an_effect_that_was_open_in_the_dump_is_held(self):
        bed = self.bed("on")
        bed.save("t-open", kind="clinic")  # no gate: it waits in the dump
        used(bed)
        go(bed, "restore", "--dump", dump_of(bed))
        well(bed, "restore", "--word", WORDS["D"])
        bed.apply(STORE, ("effect_gate", "clinic", {"state": "open"}), request="gate")
        Programs(bed).round()
        self.assertEqual((bed.known["sent"], bed.heads("effect")["e-t-open"]["state"]), ([], "refused"))

    def test_v2_a_note_between_word_and_freeze_is_never_lost(self):
        bed = self.bed("counted")
        bed.note("nobody showed him this")
        self.refused("counts_changed", bed, "restore", "--word", WORDS["D"])
        self.assertIn("nobody showed him this", bed.notes())
        self.assertEqual({SERVICE, RUNNER} & set(bed.known["active"]), {SERVICE, RUNNER})
        self.assertIsNone(bed.json(STATE).get("open"))

    def test_v2_in_the_lesson_hours_the_word_alone_is_not_enough(self):
        bed = self.bed("counted")
        korea(bed, 1, "16:00")
        self.refused("in_lesson", bed, "restore", "--word", WORDS["D"])
        well(bed, "restore", "--word", WORDS["D"], "--in-lesson")

    def test_v3_a_stream_that_ends_anywhere_leaves_the_rows_of_before(self):
        base = self.bed("counted")
        before = rows(base.p("/pg/academy.sqlite"))
        for tenth in range(1, 10):
            bed = base.copy()
            with bed.knowing() as k:
                k["stream_ends"] = tenth / 10
            code, last, _, _ = go(bed, "restore", "--word", WORDS["D"])
            if (code, last["error"]["code"], rows(bed.p("/pg/academy.sqlite"))) != (1, "psql_failed", before) or bed.there(FREEZE):
                self.wrong.append((tenth, last))
            with bed.knowing() as k:
                k["stream_ends"] = None
            well(bed, "restore", "--give-up")
            self.assertLessEqual({SERVICE, RUNNER}, set(bed.known["active"]))
            self.assertIn("after the dump, one", bed.notes())
            bed.gone()

    def test_v3_a_dump_of_another_version_or_of_the_other_store_is_refused(self):
        bed = self.bed("seven")
        self.refused("dump_other_schema", bed, "restore", "--dump", next(iter(sorted(
            f"{STORE}/backup/{n}" for n in os.listdir(bed.p(f"{STORE}/backup"))))))
        bed = self.bed("used")
        self.refused("dump_other_store", bed, "restore", "--dump", f"{STORE}/backup/{sorted(os.listdir(bed.p(STORE + '/backup')))[0]}")
        with contextlib.closing(sqlite3.connect(bed.p(f"{STORE}/backup/{sorted(os.listdir(bed.p(STORE + '/backup')))[0]}"))) as c:
            old = "\n".join(c.iterdump()).encode()
        with tarfile.open(bed.p("/six.dump"), "w") as tar:
            info = tarfile.TarInfo("academy.dump")
            info.size = len(old)
            tar.addfile(info, io.BytesIO(old))
        before = stores(bed)
        self.refused("dump_other_schema", bed, "restore", "--dump", "/six.dump")
        self.assertEqual(stores(bed), before)

    def test_v4_after_a_commit_whose_answer_was_lost_the_later_notes_stay(self):
        bed = self.bed("counted")
        trace = go(probe := bed.copy(), "restore", "--word", WORDS["D"])[3]
        probe.gone()
        go(bed, "restore", "--word", WORDS["D"], cut=trace.index("after COMMIT") + 1)
        folder = bed.json(STATE)["restore"]["dir"]
        lists = {n: bed.read(f"{folder}/{n}") for n in ("lost-press.json", "lost-terminal.json", "shown.json")}
        bed.heal_comes(2)
        for n in range(5):
            self.assertTrue(bed.note(f"later {n}"))
        well(bed, "restore", "--word", WORDS["D"])
        self.assertLessEqual({f"later {n}" for n in range(5)}, set(bed.notes()))
        self.assertEqual({n: bed.read(f"{folder}/{n}") for n in lists}, lists)
        self.assertNotIn("after the dump, one", bed.notes())

    def test_v4_an_answer_that_is_lost_is_read_from_the_rows(self):
        bed = self.bed("counted")
        with bed.knowing() as k:
            k["answer_lost"] = True
        well(bed, "restore", "--word", WORDS["D"])
        self.assertNotIn("after the dump, one", bed.notes())


class Guards(Case):
    """What the rules name without a test of their own."""

    def test_r5_the_rehearsal_is_walled_and_effects_never_meet_the_real_edu_ops(self):
        bed = self.bed("release")
        for more in (("--edu-ops", "real"), ("--network", "lms")):
            self.refused("rehearsal_open", bed, "rehearse", "--part", "2", *more)
        well(bed, "rehearse", "--part", "2")
        argv = " ".join(bed.known["rehearsed"])
        self.assertIn("PrivateNetwork=yes", argv)
        self.assertIn("InaccessiblePaths=/usr/local/bin/edu-ops /opt/edu-ops", argv)
        self.assertIn("--slice=system-gang_a_rehearsal.slice", argv)

    def test_r5_a_rehearsal_that_fails_opens_neither_the_database_nor_the_switch(self):
        bed = self.bed("release")
        with bed.knowing() as k:
            k["rehearsal_fails"] = True
        self.refused("rehearsal_failed", bed, *REHEARSE1)
        self.refused("rehearsal_missing", bed, *DATABASE)

    def test_r5_what_others_still_lack_stops_the_step_that_needs_it(self):
        bed = self.bed("rehearsed")
        with bed.knowing() as k:
            k["texts"] = ""
        self.refused("copy_old", bed, *DATABASE)
        with bed.knowing() as k:
            k.update(texts="B16:", no_lift=True)
        self.refused("lift_missing", bed, *DATABASE)
        self.assertEqual((bed.version_of(bed.file_of()), bed.there(MARKER)), (7, False))
        self.assertEqual(go(bed, "status")[2]["status"]["missing"], ["edu-academy-memory with the old words", "ap-academy-move lift"])

    def test_r5_a_copy_that_differs_changes_nothing(self):
        bed = self.bed("rehearsed")
        before = rows(bed.p(LIVE))
        with bed.knowing() as k:
            k["copy_differs"] = True
        self.refused("copy_failed", bed, *DATABASE)
        self.assertEqual((rows(bed.p(LIVE)), bed.there(FREEZE), BACKUP in bed.known["active"]), (before, False, True))

    def test_r5_a_pupil_who_cannot_be_read_stops_before_anything(self):
        bed = self.bed("rehearsed")
        with bed.knowing() as k:
            k["busy"] = 3
        well(host_ := bed.copy(), *DATABASE)  # the account was free after three tries
        host_.gone()
        with bed.knowing() as k:
            k["busy"] = 1000
        self.refused("cache_old", bed, *DATABASE)
        self.assertEqual(bed.version_of(bed.file_of()), 6)

    def test_r5_steps_that_others_stand_on_are_not_taken_back(self):
        bed = self.bed("installed")
        for step, code in (("edu-ops", "runner_needs_it"), ("release", "runner_needs_it"), ("service", "runner_needs_it"), ("memory", "store_needs_new_words"),
                           ("schema", "move_first"), ("health", "nothing_kept")):
            self.refused(code, bed, "install", "--undo", step)
        bed = self.bed("release")
        os.makedirs(bed.p("/var/lib/academy-gated-writes"))
        bed.write("/var/lib/academy-gated-writes/attempts.jsonl", '{"attemptId":"a","state":"open"}\n{"attemptId":"b","state":"open"}\n{"attemptId":"b","state":"done"}\n')
        self.assertIn("1 attempts", self.refused("send_open", bed, "install", "--undo", "edu-ops")["error"]["detail"])

    def test_r14_only_kept_stores_older_than_30_days_go(self):
        bed = self.bed("with old stores")
        last = self.refused("word_missing", bed, "remove-old")
        self.assertIn("2개", last["sentence"])
        self.assertNotIn("20261220", last["sentence"])
        kept = set(os.listdir(bed.p(KEPT)))
        well(bed, "remove-old", "--word", WORDS["E"])
        self.assertEqual({n[:16] for n in kept - set(os.listdir(bed.p(KEPT)))}, {"academy_memory-6", "academy_memory-7"})
        self.assertIn("academy_memory-6-20261220T120000Z.sqlite", os.listdir(bed.p(KEPT)))

    # (what is wrong on the host, the place where the verb begins, the verb, its answer)
    FAULTS = (
        ({"fails": ["git"]}, "fresh", RELEASE, "git_failed"),
        ({"fails": ["bash"]}, "fresh", RELEASE, "script_failed"),
        ({"fails": ["bun install"]}, "fresh", RELEASE, "build_failed"),
        ({"silent": [C1]}, "fresh", RELEASE, "edu_ops_silent"),
        ({"texts": "B16:"}, "fresh", RELEASE, "memory_old"),
        ({"fails": ["ap-academy-move status"]}, "fresh", RELEASE, "move_failed"),
        ({"fails": ["sync"]}, "fresh", RELEASE, "sync_failed"),
        ({"fails": ["systemd-analyze"]}, "fresh", RELEASE, "unit_invalid"),
        ({}, "fresh", RELEASE[:3], "binaries_missing"),
        ({}, "fresh", DATABASE, "release_missing"),
        ({}, "fresh", REHEARSE1, "release_missing"),
        ({"rehearsal_sends": True}, "release", REHEARSE1, "rehearsal_sent"),
        ({"fails": ["ap-academy-rehearse"]}, "release", REHEARSE1, "rehearsal_failed"),
        ({"fails": ["systemctl stop ont-backup"]}, "rehearsed", DATABASE, "timer_runs"),
        ({"active": [BACKUP, "ont-backup-academy.service"]}, "rehearsed", DATABASE, "backup_runs"),
        ({"backup_fails": True}, "rehearsed", DATABASE, "backup_not_proven"),
        ({"backup_code": "invented"}, "rehearsed", DATABASE, "backup_failed"),
        ({"copy_takes": 1300}, "rehearsed", DATABASE, "frozen_too_long"),
        ({"fails": ["edu-academy-memory roster"]}, "rehearsed", DATABASE, "terminal_silent"),
        ({"fails": ["ap-academy-move install"]}, "rehearsed", DATABASE, "move_failed"),
        ({"fails": ["edu-academy-memory remind"]}, "rehearsed", DATABASE, "terminal_silent"),
        ({"away": [C1]}, "database", INSTALL, "service_unhealthy"),
        ({"board_short": True}, "database", INSTALL, "board_differs"),
        ({"board_away": True}, "database", INSTALL, "board_unanswered"),
        ({"fails": ["tailscale serve status"]}, "database", INSTALL, "tailscale_failed"),
        ({"fails": ["bun --no-env-file"]}, "database", INSTALL, "runner_failed"),
        ({"lms_away": True}, "database", INSTALL, "runner_unhealthy"),
        ({"restarts": True}, "database", INSTALL, "unit_restarts"),
        ({}, "rehearsed", INSTALL, "move_first"),
        ({}, "installed", ("remove-old",), "nothing_old"),
        ({}, "installed", ("restore", "--give-up"), "nothing_open"),
        ({}, "installed", ("update", C2, "--readable-by", "@/none.json"), "file_missing"),
        ({}, "installed", ("update", C2, "--readable-by", "@/etc/machine-id"), "file_invalid"),
        ({}, "installed", ("undo",), "release_missing"),
        ({}, "database", ("on", "--word", WORDS["C"]), "not_installed"),
        ({}, "database", UPDATE, "not_installed"),
        ({"fails": ["ont-pg-corpus"]}, "used", ("back",), "export_failed"),
        ({"fails": ["edu-academy-memory remind"]}, "used", ("back",), "terminal_silent"),
        ({"fails": ["ap-pg restore"]}, "used", ("restore", "--dump", "?"), "restore_failed"),
        ({"fails": ["ap-pg scratch-drop"]}, "used", ("restore", "--dump", "?"), "scratch_failed"),
        ({"fails": ["ap-pg dump-private"]}, "counted", ("restore", "--word", WORDS["D"]), "dump_failed"),
        ({"transactions": 1}, "counted", ("restore", "--word", WORDS["D"]), "transaction_open"),
    )

    def test_r5_each_fault_stops_with_its_name_and_the_terminal_goes_on(self):
        for fault, stage, argv, code in self.FAULTS:
            bed = self.bed(stage)
            with bed.knowing() as k:
                k.update(fault)
            argv = [dump_of(bed) if a == "?" else a for a in argv]
            status, last, _, _ = go(bed, *argv)
            with bed.knowing() as k:
                k.update(fails=[], transactions=0)
            with self.subTest(fault=fault, verb=argv[:3]):
                self.assertEqual((status, last.get("error", {}).get("code")), (1, code), last)
                bed.heal_comes(1)  # where the store itself could not be read a moment ago, the freeze goes with the next try
                self.assertFalse(bed.there(FREEZE))
                self.assertTrue(bed.note("the terminal goes on"))

    def test_r5_a_weekday_on_which_only_a_pupil_sits_who_is_still_to_come_stops_nothing(self):
        for ahead in range(3):
            bed = self.bed("database")
            with bed.knowing() as k:
                day = time.gmtime(k["now"] + 9 * 3600 + ahead * 86400)
                k["to_come_on"] = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")[day.tm_wday]
            with self.subTest(ahead=ahead):
                well(bed, *INSTALL)

    def test_r5_what_a_file_of_the_host_says_wrong_stops_the_verb(self):
        backup, last = "/etc/agent-platform/backup-academy.json", "/var/lib/agent-platform/backup-academy/last.json"
        for path, value, stage, argv, code in (
                (STATE, [], "release", RELEASE, "state_unreadable"), (backup, {"store": "/elsewhere"}, "rehearsed", DATABASE, "backup_settings"),
                (f"{STORE}/roles.json", {}, "fresh", RELEASE, "store_unreadable"), (f"{KEPT}/bin/edu", b"changed", "release", ("install", "--undo", "memory"), "kept_changed"),
                (last, {"at": "2026-12-24T10:00:00Z", "code": None}, "installed", UPDATE, "backup_old"),
                (last, {"at": "2026-12-24T10:00:00Z", "code": None}, "database", INSTALL, "backup_old")):
            with self.subTest(code):
                bed = self.bed(stage)
                bed.write(path, value)
                self.refused(code, bed, *argv)

    def test_r5_a_list_of_roles_that_is_none_is_never_written_over(self):
        bed, script = self.bed("fresh"), load()
        script.ROOT = bed.root
        for value in ([], {"principals": ["uid:0"]}):
            bed.write(f"{STORE}/roles.json", value)
            with self.assertRaises(script.Stop) as stopped:
                script.Install().write_role(True)
            self.assertEqual((stopped.exception.code, bed.json(f"{STORE}/roles.json")), ("roles_unreadable", value))

    def test_r5_a_release_in_use_is_changed_by_update_alone(self):
        bed = self.bed("installed")
        with bed.knowing() as k:
            k["head"] = C2
        bed.sign_binaries(C2)
        self.refused("use_update", bed, *RELEASE)
        self.assertEqual(commit_of(bed), C1)

    def test_r5_an_installation_begins_with_effects_off_and_no_check_open(self):
        bed = self.bed("database")
        bed.write("/etc/gang-a/host.json", {**bed.json("/etc/gang-a/host.json"), "effects": "on"})
        self.refused("effects_not_off", bed, *INSTALL)
        bed = self.bed("database")
        bed.write(STATE, {**bed.json(STATE), "checks": ["backup"]})
        self.refused("checks_open", bed, *INSTALL)

    def test_r5_two_verbs_never_run_at_once(self):
        bed = self.bed("installed")
        with open(bed.p(f"{KEEP}/lock"), "ab") as fh:
            fcntl.flock(fh, fcntl.LOCK_EX)
            self.refused("already_running", bed, *UPDATE)

    def test_r5_a_pupil_who_is_missing_after_the_swap_brings_version_6_back_at_once(self):
        bed = self.bed("rehearsed")

        def lose_one(what):
            if what == f"after rename {LIVE}":
                with bed.knowing() as k:
                    k["roster_short"] = True
        code, last, _, _ = go(bed, *DATABASE, on_tick=lose_one)
        self.assertEqual((code, last["error"]["code"]), (1, "pupils_missing"), last)
        self.assertIn("version 6 is back", last["error"]["detail"])
        self.assertEqual((bed.version_of(bed.file_of()), bed.there(FREEZE), BACKUP in bed.known["active"]), (6, False, True))
        self.assertIsNone(bed.json(STATE).get("open"))
        self.assertTrue([n for n in os.listdir(bed.p(KEPT)) if n.startswith("academy_memory-7-")])

    def test_r5_the_cache_domain_lies_beside_version_6_alone(self):
        """The engine opens no directory in which two domains define one type, as `academy_read` and version 7 do."""
        bed = self.bed("seven")
        self.assertEqual((bed.there(NEIGHBOUR), bed.there(f"{STORE}-read/academy_read.sqlite")), (False, True))
        before = bed.read(f"{STORE}-read/academy_read.sqlite")
        bed.write(NEIGHBOUR, before)
        self.assertFalse(bed.note("nobody reads this"))
        os.unlink(bed.p(NEIGHBOUR))
        well(bed, "install", "--undo", "schema")
        self.assertEqual((bed.version_of(bed.file_of()), bed.read(NEIGHBOUR)), (6, before))

    def test_r5_a_cache_domain_with_a_row_stops_step_5_before_anything_changes(self):
        bed = self.bed("rehearsed")
        with bed.db(bed.p(NEIGHBOUR)) as c:
            c.execute("INSERT INTO heads VALUES('lesson_record', 'x', '{}')")
        self.refused("cache_holds_rows", bed, *DATABASE)
        self.assertEqual((bed.version_of(bed.file_of()), bed.there(NEIGHBOUR), bed.there(FREEZE), BACKUP in bed.known["active"]), (6, True, False, True))

    def test_every_fake_names_the_test_that_replaces_it(self):
        self.assertEqual(sorted(FAKES), ["ap-academy-move", "edu-academy-memory"])


class TravelsWithStore(Case):
    """R17: what must travel with a store (LISTS beside --pupils, SOURCES in --from)."""

    def test_r17_lists_and_sources_match_the_copy_tool(self):
        script = load()
        copy_dir = REPO / "modules" / "gang-a" / "copy"
        beside, in_from = {"pupils.json"}, {"days"}
        for path in sorted(copy_dir.glob("*.ts")):
            text = path.read_text(encoding="utf-8")
            beside.update(re.findall(r'join\(\s*dirname\(\s*(?:pupils|list)\s*\)\s*,\s*"([^"]+)"\s*\)', text))
            for raw in re.findall(r'join\(\s*(?:notMoved\()?(?:o\.)?from\)?\s*,\s*(?:"([^"]+)"|`([^`]+)`|([A-Z_]+))\s*\)', text):
                name = raw[0] or raw[1].replace("${DOMAIN}", script.DOMAIN) or (f"{script.DOMAIN}.sqlite" if raw[2] == "FILE" else raw[2])
                in_from.add(name)
            in_from.update(re.findall(r'join\(\s*days\s*,\s*"\.\."\s*,\s*"([^"]+)"\s*\)', text))
        self.assertEqual(beside, set(script.LISTS))
        self.assertEqual(in_from, set(script.SOURCES))
        src = SCRIPT.read_text(encoding="utf-8")
        for name in script.LISTS:
            # Each list filename appears only in the single LISTS constant definition.
            self.assertEqual(len(re.findall(rf'["\']{re.escape(name)}["\']', src)), 1, name)

    def test_r17_every_copy_call_gets_the_lists_and_trials_leave_keep_untouched(self):
        bed = self.bed("fresh")
        well(bed, *RELEASE)
        well(bed, *REHEARSE1)
        well(bed, "rehearse", "--part", "2")
        well(bed, *DATABASE)
        well(bed, *INSTALL)
        well(bed, "on", "--word", WORDS["C"])
        used(bed)
        plain = bed.copy()
        self.addCleanup(plain.gone)
        well(plain, "back")
        before_count = {n: bed.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json") if bed.there(f"{KEEP}/{n}")}
        code, last, _, _ = go(bed, "back", "--version-6")
        self.assertEqual((code, last["error"]["code"]), (1, "word_missing"))
        after_count = {n: bed.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json") if bed.there(f"{KEEP}/{n}")}
        self.assertEqual(after_count, before_count)
        well(bed, "back", "--version-6", "--word", WORDS["F"])
        bed.write(f"{KEEP}/taken.json", '{"stand":["s1"],"gone":["g1"]}')
        bed.note("second evening note")
        for step in ("database", "release", "memory"):
            well(bed, "install", "--undo", step)
        bed.later(3600)
        Programs(bed).backup()
        well(bed, *RELEASE)
        well(bed, *REHEARSE1)
        well(bed, "rehearse", "--part", "2")
        well(bed, *DATABASE)
        calls = [*plain.known.get("copy_calls", []), *bed.known.get("copy_calls", [])]
        self.assertTrue(calls)
        for call in calls:
            for name, digest in call["keep_before"].items():
                self.assertEqual(call["pupils_dir_files"].get(name), digest, (call["pupils_dir"], name))
            if call["from_dir_files"] is not None:
                required = {"academy_memory.sqlite", "edu-ops-cache.sqlite", "days"}
                required |= {k for k, v in call["sources_present"].items() if v}
                self.assertLessEqual(required, set(call["from_dir_files"]))
            if call["pupils_dir"] != KEEP:
                self.assertEqual(call["keep_after"], call["keep_before"], call["pupils_dir"])

    def test_r17_kept_stores_carry_their_lists_beside_them(self):
        bed = self.bed("seven")
        well(bed, "install", "--undo", "schema")
        bed.later(3600)
        Programs(bed).backup()
        well(bed, *DATABASE)
        well(bed, *INSTALL)
        used(bed)
        counted_for_six(bed)
        well(bed, "back", "--version-6", "--word", WORDS["F"])
        kept_stores = [n for n in sorted(os.listdir(bed.p(KEPT))) if n.startswith("academy_memory-") and n.endswith(".sqlite")]
        self.assertGreaterEqual(len(kept_stores), 3)
        for name in kept_stores:
            lists_dir = f"{KEPT}/{name}.lists"
            self.assertTrue(os.path.isdir(bed.p(lists_dir)), lists_dir)
            if name.startswith("academy_memory-7-"):
                self.assertIn("pupils.json", os.listdir(bed.p(lists_dir)))
        seven_after_back = [n for n in kept_stores if n.startswith("academy_memory-7-")][-1]
        self.assertIn("corrected.json", os.listdir(bed.p(f"{KEPT}/{seven_after_back}.lists")))

    def test_r17_missing_corrections_stops_rehearse_by_code(self):
        bed = self.bed("counted for six")
        well(bed, "back", "--version-6", "--word", WORDS["F"])
        for step in ("database", "release", "memory"):
            well(bed, "install", "--undo", step)
        bed.later(3600)
        Programs(bed).backup()
        well(bed, *RELEASE)
        os.unlink(bed.p(f"{KEEP}/corrected.json"))
        err = self.refused("rehearsal_failed", bed, *REHEARSE1)["error"]["detail"]
        self.assertIn("exit 2", err)
        self.assertIn("corrections_missing", err)
        self.assertFalse(bed.there(f"{KEEP}/corrected.json"))

    def test_r17_restore_of_a_dump_older_than_the_lists(self):
        bed = self.bed("counted for six")
        well(bed, "back", "--version-6", "--word", WORDS["F"])
        bed.later(3600)
        Programs(bed).backup()
        well(bed, *DATABASE)
        well(bed, *INSTALL)
        choose_dump(bed)
        pupils = {**bed.json(f"{KEEP}/pupils.json"), "sirius": "p-fffffffff2"}
        bed.write(f"{KEEP}/pupils.json", pupils)
        bed.write(f"{KEEP}/corrected.json", '[{"about":"item:1","by":"d-1","pressed":"2026-12-24T12:00:00Z"}]')
        bed.write(f"{KEEP}/taken.json", '{"stand":["s1"],"gone":["g1"]}')
        before = {n: bed.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json")}
        bed.note("after the dump")
        counted(bed)
        well(bed, "restore", "--word", WORDS["D"])
        self.assertEqual({n: bed.read(f"{KEEP}/{n}") for n in before}, before)
        self.assertNotIn("after the dump", bed.notes())

    def test_r17_remove_old_and_heal_leave_lists(self):
        bed = self.bed("with old stores")
        for n, data in (("corrected.json", '[{"about":"item:1","by":"d-1","pressed":"2026-12-24T12:00:00Z"}]'),
                        ("taken.json", '{"stand":["s1"],"gone":["g1"]}')):
            bed.write(f"{KEEP}/{n}", data)
        before = {n: bed.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json")}
        old_name = "academy_memory-6-20261101T120000Z.sqlite"
        for n, data in before.items():
            bed.write(f"{KEPT}/{old_name}.lists/{n}", data)
        well(bed, "remove-old", "--word", WORDS["E"])
        self.assertEqual({n: bed.read(f"{KEEP}/{n}") for n in before}, before)
        self.assertFalse(bed.there(f"{KEPT}/{old_name}.lists"))
        cut_bed = self.bed("release")
        for n, data in (("pupils.json", '{"altair":"p-aaaaaaaaaa"}'),
                        ("corrected.json", '[{"about":"item:1","by":"d-1","pressed":"2026-12-24T12:00:00Z"}]'),
                        ("taken.json", '{"stand":["s1"],"gone":["g1"]}')):
            cut_bed.write(f"{KEEP}/{n}", data)
        before_cut = {n: cut_bed.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json")}
        go(cut_bed, *REHEARSE1, cut=2)
        cut_bed.heal_comes(1)
        self.assertEqual({n: cut_bed.read(f"{KEEP}/{n}") for n in before_cut}, before_cut)

    def test_r17_empty_output_refusal_reports_exit_and_code(self):
        bed, script = self.bed("rehearsed"), load()
        script.ROOT, me = bed.root, script.Install()
        me.call = lambda *a, **k: (2, b"", b"corrections_missing: detail\n")
        with self.assertRaises(script.Stop) as stopped:
            me.move("status")
        self.assertIn("exit 2", stopped.exception.detail)
        self.assertIn("corrections_missing", stopped.exception.detail)
        me.call = lambda *a, **k: (2, b"", b"freeze_stays: detail\n")
        bed.write(FREEZE, {"reason": "ap-academy-move", "for": "install"})
        said = me.free_the_move()
        self.assertIn("exit 2", said)
        self.assertIn("freeze_stays", said)


class SecondCopy(Case):
    """R18: LISTS and readings.json go to the teacher's PC with manifest and digest readback."""

    def _seed_lists(self, bed, readings=None):
        bed.write(f"{KEEP}/pupils.json", {"altair": PUPILS["altair"], "vega": PUPILS["vega"]})
        bed.write(f"{KEEP}/corrected.json", [{"about": "item:1", "by": "d-1", "pressed": "2026-12-24T12:00:00Z"}])
        bed.write(f"{KEEP}/taken.json", {"stand": [], "gone": []})
        if readings is not None:
            bed.write(f"{KEEP}/readings.json", readings)

    def _answers_file(self, bed, entries):
        bed.write("/answers.json", {"provenance": "teacher_confirmed", "answers": entries})
        return bed.p("/answers.json")

    def test_r18_second_copy_endings_options_and_manifest(self):
        # Happy path: default home folder, MANIFEST.json fields, strict ssh/scp options.
        bed = self.bed("installed")
        self._seed_lists(bed, [{"place": "altair|2026-12-22|note|1", "text": "invented text", "means": "open", "provenance": "teacher_confirmed"}])
        last, steps, _ = well(bed, "second-copy")
        self.assertEqual(last["result"], "copied")
        self.assertEqual(last["files"], 5)
        self.assertRegex(last["dir"], r"^gang-a-lists/\d{8}T\d{6}Z-[0-9a-f]{6}$")
        self.assertEqual(steps["second-copy"]["dir"], last["dir"])
        self.assertEqual(bed.pc_dirs(), [last["dir"]])
        files = bed.pc_files(last["dir"])
        self.assertEqual(sorted(files), ["MANIFEST.json", "corrected.json", "pupils.json", "readings.json", "taken.json"])
        manifest = json.loads(files["MANIFEST.json"])
        self.assertEqual(manifest["why"], "manual")
        self.assertEqual(manifest["commit"], C1)
        self.assertRegex(manifest["time"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
        by_name = {e["name"]: e for e in manifest["files"]}
        self.assertEqual(sorted(by_name), ["corrected.json", "pupils.json", "readings.json", "taken.json"])
        for name, entry in by_name.items():
            self.assertEqual(entry["bytes"], len(files[name]))
            self.assertEqual(entry["sha256"], sha(files[name]))
            self.assertEqual(files[name], bed.read(f"{KEEP}/{name}"))
        ssh_calls = [c for c in bed.known["calls"] if c[0] in ("ssh", "scp")]
        self.assertEqual([c[0] for c in ssh_calls], ["ssh", "scp", "ssh"])
        for call in ssh_calls:
            self.assertIn("StrictHostKeyChecking=yes", call)
            self.assertIn("BatchMode=yes", call)
            self.assertIn("IdentitiesOnly=yes", call)
            self.assertIn("ConnectTimeout=5", call)
            self.assertIn(f"UserKnownHostsFile={PC_KNOWN_HOSTS}", call)
            self.assertIn(PC_IDENTITY, call)
            self.assertIn("-F", call)

        # Optional pc_folder in host.json overrides home folder; invalid value rejected without leaking it.
        custom = r"C:\Backups\GangA"
        bed.write("/etc/gang-a/host.json", {**bed.json("/etc/gang-a/host.json"), "pc_folder": custom})
        last_custom, _, _ = well(bed, "second-copy")
        self.assertEqual(bed.pc_dirs(custom), [last_custom["dir"]])
        bed.write("/etc/gang-a/host.json", {**bed.json("/etc/gang-a/host.json"), "pc_folder": "C:\\bad;secret"})
        bad = self.refused("host_invalid", bed, "second-copy")
        self.assertEqual(bad["error"]["detail"], "pc_folder")
        self.assertNotIn("secret", json.dumps(bad))

        # pc_not_configured: missing env files and print env override.
        no_pc = self.bed("installed")
        self._seed_lists(no_pc)
        os.unlink(no_pc.p("/etc/agent-platform/edu-ops-pdf.env"))
        err = self.refused("second_copy_missing", no_pc, "second-copy")
        self.assertEqual(err["error"]["detail"], "pc_not_configured")
        self.assertEqual(no_pc.pc_dirs(), [])

        # pc_unreachable at mkdir, scp, and digest readback.
        for where in ("mkdir", "scp", "digest"):
            with self.subTest(where=where):
                unreach = self.bed("installed")
                self._seed_lists(unreach)
                with unreach.knowing() as k:
                    k["pc_unreachable"] = where
                err = self.refused("second_copy_missing", unreach, "second-copy")
                self.assertEqual(err["error"]["detail"], "pc_unreachable")

        # digest_differs: mutated file on PC and corrupted readback digest.
        for knob in ("pc_file_corrupt", "pc_digest_corrupt"):
            with self.subTest(knob=knob):
                diff = self.bed("installed")
                self._seed_lists(diff, [])
                with diff.knowing() as k:
                    k[knob] = True
                err = self.refused("second_copy_missing", diff, "second-copy")
                self.assertEqual(err["error"]["detail"], "digest_differs")

    def test_r18_same_second_twice_gives_two_directories(self):
        bed = self.bed("installed")
        self._seed_lists(bed, [])
        first, _, _ = well(bed, "second-copy")
        second, _, _ = well(bed, "second-copy")
        self.assertNotEqual(first["dir"], second["dir"])
        self.assertEqual(sorted(bed.pc_dirs()), sorted([first["dir"], second["dir"]]))
        self.assertEqual(first["dir"][:len("gang-a-lists/20261224T133000Z")], second["dir"][:len("gang-a-lists/20261224T133000Z")])

    def test_r18_no_invented_name_text_key_or_target_in_args_or_output(self):
        bed = self.bed("installed")
        self._seed_lists(bed, [{"place": "vega|2026-12-22|note|1", "text": "secret sentence", "means": "open", "provenance": "teacher_confirmed"}])
        ans = self._answers_file(bed, [{"place": "altair|2026-12-22|note|1", "text": "another secret", "means": "nothing"}])
        out1 = bed.run("second-copy", raw=True)
        out2 = bed.run("answers", "--from", ans, raw=True)
        with bed.knowing() as k:
            k["pc_unreachable"] = True
        out3 = bed.run("second-copy", raw=True)
        out4 = bed.run("status", raw=True)
        text = "\n".join((out1, out2, out3, out4))
        secrets = [*NAMES.values(), *PUPILS, *PUPILS.values(), LOGIN, "900100", "900101", "secret sentence", "another secret",
                   PC_TARGET, PC_IDENTITY, PC_KNOWN_HOSTS]
        self.assertEqual([s for s in secrets if s in text], [])
        ssh_scp_args = " ".join(arg for call in bed.known["calls"] if call[0] in ("ssh", "scp") for arg in call)
        arg_secrets = [*NAMES.values(), *PUPILS, *PUPILS.values(), "900100", "900101", "secret sentence", "another secret"]
        self.assertEqual([s for s in arg_secrets if s in ssh_scp_args], [])

    def test_r18_answers_takes_after_second_copy_and_pc_away_changes_nothing(self):
        bed = self.bed("installed")
        initial_readings = [{"place": "altair|2026-12-22|note|1", "text": "old sentence", "means": "open", "provenance": "teacher_confirmed"}]
        self._seed_lists(bed, initial_readings)
        before = {n: bed.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json", "readings.json")}
        ans = self._answers_file(bed, [
            {"place": "vega|2026-12-22|note|1", "text": "new sentence", "means": "nothing"},
            {"place": "stale|2026-12-22|note|2", "text": "changed sentence", "means": "nothing"},
        ])
        # PC away: originals byte-for-byte unchanged, output explicitly says answers are NOT taken.
        for knob, val, why in (("pc_unreachable", True, "pc_unreachable"), ("pc_digest_corrupt", True, "digest_differs")):
            with self.subTest(knob=knob):
                away = bed.copy()
                self.addCleanup(away.gone)
                with away.knowing() as k:
                    k[knob] = val
                err = self.refused("second_copy_missing", away, "answers", "--from", ans)
                self.assertIn(why, err["error"]["detail"])
                self.assertIn("NOT taken", err["error"]["detail"])
                self.assertEqual({n: away.read(f"{KEEP}/{n}") for n in before}, before)
        no_pc = bed.copy()
        self.addCleanup(no_pc.gone)
        os.unlink(no_pc.p("/etc/agent-platform/edu-ops-pdf.env"))
        err = self.refused("second_copy_missing", no_pc, "answers", "--from", ans)
        self.assertIn("pc_not_configured", err["error"]["detail"])
        self.assertIn("NOT taken", err["error"]["detail"])
        self.assertEqual({n: no_pc.read(f"{KEEP}/{n}") for n in before}, before)

        # PC reachable: second copy goes BEFORE KEEP writes; reports taken and not_taken.
        last, steps, trace = well(bed, "answers", "--from", ans)
        self.assertEqual((steps["answers"]["taken"], steps["answers"]["not_taken"]), (1, 1))
        self.assertEqual(last["result"], "copied")
        self.assertEqual(len(bed.pc_dirs()), 1)
        pc_files = bed.pc_files(bed.pc_dirs()[0])
        for name in ("pupils.json", "corrected.json", "taken.json", "readings.json"):
            self.assertEqual(pc_files[name], bed.read(f"{KEEP}/{name}"))
        self.assertEqual(len(bed.json(f"{KEEP}/readings.json")), 2)
        self.assertNotIn("pending", bed.json(f"{KEEP}/taken.json"))
        # Order check: digest ssh finished before any list/readings put into KEEP.
        keep_files = tuple(f"before put {KEEP}/{n}" for n in ("pupils.json", "corrected.json", "taken.json", "readings.json"))
        first_keep_put = next(i for i, t in enumerate(trace) if t in keep_files)
        last_scp = max(i for i, t in enumerate(trace) if t.startswith("after scp "))
        last_ssh = max(i for i, t in enumerate(trace) if t.startswith("after ssh "))
        self.assertLess(last_scp, first_keep_put)
        self.assertLess(last_ssh, first_keep_put)

    def test_r18_answers_killed_at_every_step_preserves_pending_and_reruns(self):
        base = self.bed("installed")
        self._seed_lists(base, [{"place": "altair|2026-12-22|note|1", "text": "old sentence", "means": "open", "provenance": "teacher_confirmed"}])
        ans = self._answers_file(base, [{"place": "vega|2026-12-22|note|1", "text": "new sentence", "means": "nothing"}])
        argv = ("answers", "--from", ans)
        old_files = {n: base.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json", "readings.json")}
        whole = base.copy()
        self.addCleanup(whole.gone)
        cuts = cuts_of(whole, argv)
        new_files = {n: whole.read(f"{KEEP}/{n}") for n in ("pupils.json", "corrected.json", "taken.json", "readings.json")}
        self.assertNotEqual(old_files["readings.json"], new_files["readings.json"])
        self.assertGreater(len(cuts), 3)
        saw_pending_with_old_readings = False
        saw_pending_with_new_readings = False
        for n, what in cuts:
            bed = base.copy()
            try:
                status, _, _, _ = go(bed, *argv, cut=n)
                self.assertEqual(status, -signal.SIGKILL, (n, what))
                now_files = {k: bed.read(f"{KEEP}/{k}") for k in old_files}
                taken = json.loads(now_files["taken.json"])
                pc_dirs = bed.pc_dirs()
                if now_files == old_files:
                    pass
                elif now_files == new_files:
                    self.assertTrue(pc_dirs, (n, what))
                    pc_now = bed.pc_files(pc_dirs[-1])
                    for k in new_files:
                        self.assertEqual(pc_now[k], new_files[k], (n, what, k))
                else:
                    # Intermediate cut: must have a verified second copy on the PC and preserve answers.ts `pending` semantics.
                    self.assertTrue(pc_dirs, (n, what))
                    pc_now = bed.pc_files(pc_dirs[-1])
                    for k in new_files:
                        self.assertEqual(pc_now[k], new_files[k], (n, what, k))
                    self.assertTrue(taken.get("pending"), (n, what, taken))
                    self.assertEqual(taken["stand"], json.loads(old_files["taken.json"])["stand"], (n, what))
                    if now_files["readings.json"] == old_files["readings.json"]:
                        saw_pending_with_old_readings = True
                    elif now_files["readings.json"] == new_files["readings.json"]:
                        saw_pending_with_new_readings = True
                    else:
                        self.fail(f"unexpected readings.json at cut {n} ({what})")
                # Re-running answers ends cleanly with the exact expected final state and second copy.
                well(bed, *argv)
                self.assertEqual({k: bed.read(f"{KEEP}/{k}") for k in new_files}, new_files, (n, what))
                self.assertNotIn("pending", bed.json(f"{KEEP}/taken.json"))
                self.assertTrue(bed.pc_dirs(), (n, what))
            finally:
                bed.gone()
        self.assertTrue(saw_pending_with_old_readings, "expected a cut leaving pending in taken.json with old readings.json")
        self.assertTrue(saw_pending_with_new_readings, "expected a cut leaving pending in taken.json with new readings.json")

    def test_r18_to_version_6_pc_away_before_and_after(self):
        # Before first change: PC away stops back --version-6 and changes nothing.
        before_bed = self.bed("counted for six")
        self._seed_lists(before_bed, [{"place": "altair|2026-12-22|note|1", "text": "keep me", "means": "open", "provenance": "teacher_confirmed"}])
        snap = {**end(before_bed), **stores(before_bed)}
        with before_bed.knowing() as k:
            k["pc_unreachable"] = True
        err = self.refused("second_copy_missing", before_bed, "back", "--version-6", "--word", WORDS["F"])
        self.assertEqual(err["error"]["detail"], "pc_unreachable")
        self.assertEqual({**end(before_bed), **stores(before_bed)}, snap)

        # After swap: store is version 6, open check `second_copy` in state.json, status and reminder say it;
        # `second-copy` closes check and reminder.
        after_bed = self.bed("counted for six")
        self._seed_lists(after_bed, [{"place": "altair|2026-12-22|note|1", "text": "keep me", "means": "open", "provenance": "teacher_confirmed"}])
        def fail_pc_after_swap(what):
            if what.startswith(f"after rename {LIVE}"):
                with after_bed.knowing() as k:
                    k["pc_unreachable"] = True

        last, steps, _ = well(after_bed, "back", "--version-6", "--word", WORDS["F"], on_tick=fail_pc_after_swap)
        self.assertEqual(after_bed.version_of(after_bed.file_of()), 6)
        self.assertEqual(after_bed.json(STATE)["checks"], ["second_copy"])
        self.assertEqual(steps["back"]["second_copy"], "missing")
        _, status_steps, _ = well(after_bed, "status")
        self.assertIn("second_copy", status_steps["status"]["checks"])
        reminder = after_bed.heads("reminder")["gang-a-second-copy"]
        self.assertEqual(reminder["status"], "open")
        self.assertIn("second-copy", reminder["text"])
        # Once PC returns, `second-copy` (no word asked) closes the check and the reminder.
        with after_bed.knowing() as k:
            k["pc_unreachable"] = False
        well(after_bed, "second-copy")
        self.assertEqual(after_bed.json(STATE)["checks"], [])
        self.assertEqual(after_bed.heads("reminder")["gang-a-second-copy"]["status"], "closed")

        # Also test that a rerun of `back --version-6` closes the open check and reminder.
        rerun_bed = self.bed("counted for six")
        self._seed_lists(rerun_bed, [])
        well(rerun_bed, "back", "--version-6", "--word", WORDS["F"],
             on_tick=lambda what: rerun_bed.write("/world.json", {**rerun_bed.known, "pc_unreachable": True}) if what.startswith(f"after rename {LIVE}") else None)
        self.assertEqual(rerun_bed.json(STATE)["checks"], ["second_copy"])
        with rerun_bed.knowing() as k:
            k["pc_unreachable"] = False
        well(rerun_bed, "back", "--version-6", "--word", WORDS["F"])
        self.assertEqual(rerun_bed.json(STATE)["checks"], [])
        self.assertEqual(rerun_bed.heads("reminder")["gang-a-second-copy"]["status"], "closed")

    def test_r18_status_shows_last_second_copy_and_changed_and_heal_sends_nothing(self):
        bed = self.bed("installed")
        self._seed_lists(bed, [{"place": "altair|2026-12-22|note|1", "text": "one", "means": "open", "provenance": "teacher_confirmed"}])
        _, s0, _ = well(bed, "status")
        self.assertIsNone(s0["status"]["second_copy"]["at"])
        self.assertTrue(s0["status"]["second_copy"]["changed"])
        well(bed, "second-copy")
        _, s1, _ = well(bed, "status")
        self.assertRegex(s1["status"]["second_copy"]["at"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
        self.assertFalse(s1["status"]["second_copy"]["changed"])
        bed.write(f"{KEEP}/readings.json", [{"place": "altair|2026-12-22|note|1", "text": "two", "means": "open", "provenance": "teacher_confirmed"}])
        _, s2, _ = well(bed, "status")
        self.assertTrue(s2["status"]["second_copy"]["changed"])
        well(bed, "second-copy")
        _, s3, _ = well(bed, "status")
        self.assertFalse(s3["status"]["second_copy"]["changed"])
        # Heal sends nothing.
        cut_bed = self.bed("release")
        self._seed_lists(cut_bed, [])
        go(cut_bed, *REHEARSE1, cut=2)
        calls_before = len(cut_bed.known["calls"])
        cut_bed.heal_comes(1)
        new_calls = [c[0] for c in cut_bed.known["calls"][calls_before:]]
        self.assertNotIn("ssh", new_calls)
        self.assertNotIn("scp", new_calls)


class Root(unittest.TestCase):
    def script(self, root, *argv):
        env = {"PATH": "/usr/bin:/bin", **({"GANG_A_ROOT": root} if root is not None else {})}
        done = subprocess.run([sys.executable, "-B", str(SCRIPT), *argv], env=env, capture_output=True, text=True, check=False)
        return done.returncode, json.loads(done.stdout.splitlines()[-1])["error"]["code"] if done.stdout.startswith("{") else done.stdout

    def test_without_a_root_it_refuses(self):
        # Without --this-host nothing below is reached on any machine, the real host included.
        for verb in ("status", "heal", "off", "back"):
            self.assertEqual(self.script(None, verb), (1, "root_not_given"))
        for root in ("/", "relative", "/nowhere/at/all", "//", "/tmp/.."):
            self.assertEqual(self.script(root, "status")[1], "root_invalid" if root not in ("/", "//") else "root_not_given")

    def test_with_the_word_it_still_wants_the_machine_that_host_json_was_made_for(self):
        # In this process and without a verb: nothing but these two files is read.
        script = load()
        for made, here in (({"machine": "a" * 32}, "b" * 32), ({}, "b" * 32), (None, None)):
            script.read_json, script.Install.machine = lambda _path, made=made: made, staticmethod(lambda here=here: here)
            with self.assertRaises(script.Stop) as stopped, unittest.mock.patch("os.geteuid", return_value=0):
                script.on_the_right_host("off", {"--this-host": True})
            self.assertEqual(stopped.exception.code, "not_this_host")

    def test_a_wrong_command_line_is_refused(self):
        for argv in ((), ("instal",), ("install", "--to", "all-of-it"), ("install", "--undo", "nothing"), ("rehearse",), ("update",), ("update", "main"),
                     ("restore",), ("restore", "--give-up", "--word", "x"), ("back", "--word", "x"), ("status", "extra"), ("on", "--word")):
            self.assertEqual(self.script("/", *argv), (2, "usage"), argv)


class Forms(Case):
    """How the programs of the host really speak, each with the place where that is written."""

    def test_the_word_lift_in_the_help_is_not_the_verb(self):
        bed = self.bed("fresh")
        with bed.knowing() as k:
            k["no_lift"] = True
        self.assertIn(b"lift", Programs(bed)(["ap-academy-move", "--help"])[1])
        self.assertIn("ap-academy-move lift", go(bed, "status")[2]["status"]["missing"])

    def test_a_schema_is_installed_with_the_owner_and_name_of_the_repository(self):
        bed = self.bed("installed")
        with_rehearsal(bed, C2)
        with bed.knowing() as k:
            k["commits"][C2]["schema"] = 8
        well(bed, *UPDATE)
        call = next(c for c in bed.known["calls"] if c[:1] == ["ont"] and c[3:5] == ["schema", "install"])
        self.assertEqual(call[call.index("--source-repository") + 1], "park-kyungchan/academy-tools")

    def test_a_store_whose_file_the_engine_does_not_open_never_goes_live(self):
        bed, script = self.bed("rehearsed"), load()
        script.ROOT, me = bed.root, script.Install()
        os.makedirs(bed.p("/plain"))
        shutil.copyfile(bed.p(LIVE), bed.p("/plain/academy_memory.sqlite"))
        shutil.copyfile(bed.p(f"{STORE}/roles.json"), bed.p("/plain/roles.json"))
        with contextlib.closing(sqlite3.connect(bed.p("/plain/academy_memory.sqlite"))) as c:
            c.execute("PRAGMA journal_mode=DELETE")
        code, out, err = Programs(bed)(["ont", "--sql-store", bed.p("/plain"), "describe"])
        self.assertEqual((code, script.refusal(out, err)), (1, "store_failure"))
        me.settled_file("/plain/academy_memory.sqlite")
        self.assertEqual(Programs(bed)(["ont", "--sql-store", bed.p("/plain"), "describe"])[0], 0)

    def test_what_still_lies_in_a_side_file_comes_into_the_copy(self):
        bed, script = self.bed("rehearsed"), load()
        script.ROOT, me = bed.root, script.Install()
        os.makedirs(bed.p("/made"))
        shutil.copyfile(bed.p(LIVE), bed.p("/made/academy_memory.sqlite"))
        shutil.copyfile(bed.p(f"{STORE}/roles.json"), bed.p("/made/roles.json"))
        asked = script.contents_of("/made/academy_memory.sqlite")["fn_calls"][0]
        Programs(bed)(["edu-academy-memory", "--store", bed.p("/made"), "roster"])
        self.assertTrue(os.path.getsize(bed.p("/made/academy_memory.sqlite-wal")))
        self.assertEqual(script.contents_of("/made/academy_memory.sqlite")["fn_calls"][0], asked)
        me.settled_file("/made/academy_memory.sqlite")
        self.assertEqual(sorted(os.listdir(bed.p("/made"))), ["academy_memory.sqlite", "roles.json"])
        self.assertEqual(script.contents_of("/made/academy_memory.sqlite")["fn_calls"][0], asked + 1)

    def test_whose_an_action_is(self):
        action, copied = load().action, f"copy-{'a' * 40}/3"
        edits = json.dumps([{"id": {"object_type": "student", "native_key": "p-aaaaaaaaaa"}, "revision": "1"}])
        for actor, request, who in (({"role": "academy"}, "x", "terminal"), ({"role": "academy", "session": "s"}, "x", "terminal"),
                                    ({"role": "academy", "agent": "t-1", "session": "phone"}, "tap-1/1", "press"),
                                    ({"role": "academy_runner", "agent": "runner"}, "x", "runner"), ({"role": "academy", "agent": "t-1", "session": "terminal"}, copied, "copy"),
                                    ({"role": "academy", "agent": "gang-a.copy", "session": "terminal"}, copied, "copy")):
            self.assertEqual(action(("a", "t", json.dumps(actor), 1, request, edits, "{}"))["who"], who, (actor, request))

    def test_a_text_with_a_line_separator_of_unicode_is_one_line(self):
        script = load()
        text = json.dumps({"text": "one\u2028two\u0085three"}, ensure_ascii=False)
        self.assertEqual([v["text"] for v in script.json_lines(f"{text}\n{text}\n".encode())], ["one\u2028two\u0085three"] * 2)
        self.assertEqual(script.last_json(text.encode()), json.loads(text))
        bed = self.bed("used")
        self.assertTrue(bed.note("one\u2028two\u0085three"))
        counted(bed)

    def test_a_refusal_is_named_by_its_code_in_each_form_and_its_text_is_not(self):
        refusal = load().refusal
        for out, err in ((b'{"status":"refused","code":"store_failure","hint":"Invented Vega"}\n', b""), (b"", b'{"error":{"code":"store_failure","detail":"Invented Vega"}}'),
                         (b'{"ok":false,"error":{"code":"store_failure","detail":"x"}}', b""), (b"made\n", b"store_failure: Invented Vega\n"), (b"", b"store_failure@crates/x.rs:1\n")):
            self.assertEqual(refusal(out, err), "store_failure")
        self.assertEqual(refusal(b"[]", b"Invented Vega"), "")
        # A fault of the copy tool says its kind and place; anything else beside a code stays unsaid.
        self.assertEqual(refusal(b"", b"copy_broken: SyntaxError at copy/answers.ts:12\n"), "copy_broken: SyntaxError at copy/answers.ts:12")
        self.assertEqual(refusal(b"", b"copy_broken: Error at Invented Vega\n"), "copy_broken")

    def test_the_reminder_of_the_way_back_fits_the_store(self):
        text = load().SENTENCES["back"].format(records=999, texts=999, effects=999, verdicts=9999, dir=f"{KEEP}/back-20261224T133000Z/out/back")
        self.assertLessEqual(len(text.encode()), 600)

    def test_git_never_asks_a_terminal_for_a_login(self):
        self.assertEqual(load().run(["sh", "-c", "echo $GIT_TERMINAL_PROMPT"], program="/bin/sh"), (0, b"0\n", b""))


class Sockets(unittest.TestCase):
    """The one part of the script that the stand-ins replace and no wrapper reaches: a request over a socket."""

    def test_a_request_over_a_socket_brings_status_headers_and_value(self):
        with tempfile.TemporaryDirectory() as root:
            script, got = load(), []
            script.ROOT = root
            with socket.socket(socket.AF_UNIX) as server:
                server.bind(f"{root}/s")
                server.listen()

                def answer():
                    for body in (b'{"store":"here"}', b"no json"):
                        with server.accept()[0] as c:
                            got.append(c.recv(4096))
                            c.sendall(b"HTTP/1.1 200 OK\r\nContent-Security-Policy: x\r\nContent-Length: %d\r\n\r\n" % len(body) + body)
                thread = threading.Thread(target=answer)
                thread.start()
                status, headers, value = script.over_socket("/s", "GET", "/api/health", {"tailscale-user-login": "a@invalid"})
                self.assertEqual((status, headers["content-security-policy"], value), (200, "x", {"store": "here"}))
                self.assertIn(b"tailscale-user-login: a@invalid", got[0])
                self.assertEqual(script.over_socket("/s", "GET", "/")[::2], (200, None))
                thread.join()
            self.assertEqual(script.over_socket("/s", "GET", "/"), (0, {}, None))
            self.assertEqual(script.over_socket("/none", "GET", "/"), (0, {}, None))

    def test_a_program_gets_its_input_the_lock_and_a_limit(self):
        with tempfile.TemporaryDirectory() as root:
            script = load()
            script.ROOT = root
            lock = os.open(f"{root}/lock", os.O_CREAT | os.O_RDWR)
            self.addCleanup(os.close, lock)
            code, out, err = script.run(["sh", "-c", f"/bin/cat; echo $ONT_ROLE; echo bad >&2; [ -e /proc/self/fd/{lock} ] && exit 7"], b"in\n", lock=lock, program="/bin/sh")
            self.assertEqual((code, out, err), (7, b"in\nacademy\n", b"bad\n"))
            with self.assertRaises(script.Stop) as stopped:
                script.run(["sleep", "5"], timeout=0.2, program="/bin/sleep")
            self.assertEqual(stopped.exception.code, "timeout")
            with self.assertRaises(script.Stop) as stopped:
                script.run(["git"])
            # What the child started ends with it: an engine that outlived its caller would go on writing.
            with self.assertRaises(script.Stop):
                script.run(["sh", "-c", f"/bin/sleep 30 & echo $! > {root}/pid; wait"], timeout=0.5, program="/bin/sh")
            pid = pathlib.Path(root, "pid").read_text().strip()
            for _ in range(100):
                try:
                    if pathlib.Path(f"/proc/{pid}/stat").read_text().split(")")[1].split()[0] == "Z":
                        break
                except (FileNotFoundError, ProcessLookupError):  # it can end between a look and the reading
                    break
                time.sleep(0.02)
            else:
                self.fail("the grandchild runs on")
            with self.assertRaises(script.Stop) as stopped:
                script.run(["git"])
            self.assertEqual(stopped.exception.code, "program_missing")


class W9NameGuards(Case):
    """W9: no live move until ap-pupil-terms and ap-live-copy speak --check-store and agree."""

    @staticmethod
    def _snapshot(bed):
        out = {}
        for folder, _, names in os.walk(bed.root):
            for name in names:
                path = os.path.join(folder, name)
                rel = path[len(bed.root):]
                if rel == "/world.json":
                    continue
                st = os.lstat(path)
                digest = os.readlink(path).encode() if stat.S_ISLNK(st.st_mode) else pathlib.Path(path).read_bytes()
                out[rel] = (st.st_mode, st.st_mtime_ns, hashlib.sha256(digest).hexdigest())
        return out

    @staticmethod
    def _assert_no_pupil_leak(testcase, obj):
        text = json.dumps(obj, ensure_ascii=False)
        for word, key in PUPILS.items():
            testcase.assertNotIn(word, text)
            testcase.assertNotIn(key, text)
        for name in NAMES.values():
            testcase.assertNotIn(name, text)

    def test_w9_both_good_and_back_reads_sqlite_again(self):
        bed = self.bed("rehearsed")
        code, _, steps, _ = go(bed, "status")
        self.assertEqual(code, 0)
        self.assertNotIn("ap-pupil-terms --check-store", steps["status"]["missing"])
        self.assertNotIn("ap-live-copy --check-store", steps["status"]["missing"])

        well(bed, *DATABASE)
        move_state = bed.json(STATE)["steps"]["move"]
        self.assertTrue(move_state.get("rested"))
        self.assertEqual(move_state.get("pupils"), len(PUPILS))

        guard_calls = [c for c in bed.known["calls"] if c[0] in ("ap-pupil-terms", "ap-live-copy")]
        self.assertTrue(any(c[0] == "ap-pupil-terms" and "--check-store" in c for c in guard_calls), guard_calls)
        self.assertTrue(any(c[0] == "ap-live-copy" and "--check-store" in c for c in guard_calls), guard_calls)
        for call in guard_calls:
            self.assertNotIn("--daily", call)
            self.assertNotIn("--watch", call)

        before_calls = len(bed.known["calls"])
        well(bed, *DATABASE)
        after_calls = [c for c in bed.known["calls"][before_calls:] if c[0] in ("ap-pupil-terms", "ap-live-copy")]
        self.assertEqual(after_calls, [])

        well(bed, "back")
        self.assertFalse(bed.there(MARKER))
        for gname in ("ap-pupil-terms", "ap-live-copy"):
            p = subprocess.run([bed.p("/usr/bin/python3"), "-I", "-B", bed.p(f"{GUARD_DIR}/{gname}"), "--check-store"],
                               capture_output=True, text=True, check=False)
            self.assertEqual(p.returncode, 0, (gname, p.stdout, p.stderr))
            self.assertEqual(json.loads(p.stdout), {"ok": True, "store": "sqlite", "pupils": len(PUPILS)})

    def test_w9_one_old_refuses_before_move_and_changes_nothing(self):
        bed = self.bed("seven")
        bed.write(f"{GUARD_DIR}/ap-live-copy", "#!/usr/bin/env python3\nimport sys\n"
                  "if '--help' in sys.argv: print('usage: ap-live-copy'); sys.exit(0)\n"
                  "sys.stderr.write('error: unrecognized arguments: --check-store\\n'); sys.exit(2)\n", 0o755)
        snap = self._snapshot(bed)

        code, _, steps, _ = go(bed, "status")
        self.assertEqual(code, 0)
        self.assertIn("ap-live-copy --check-store", steps["status"]["missing"])
        self.assertNotIn("ap-pupil-terms --check-store", steps["status"]["missing"])
        self.assertEqual(self._snapshot(bed), snap)

        before_calls = len(bed.known["calls"])
        last = self.refused("names_unguarded", bed, *DATABASE)
        self.assertIn("ap-live-copy", last["error"]["detail"])
        self._assert_no_pupil_leak(self, last)
        live_calls = [c for c in bed.known["calls"][before_calls:] if c[0] == "ap-live-copy"]
        self.assertFalse(any("--check-store" in c for c in live_calls), live_calls)
        self.assertEqual(self._snapshot(bed), snap)
        self.assertFalse(bed.there(MARKER))

    def test_w9_one_says_sqlite_after_move_rolls_back(self):
        bed = self.bed("seven")
        bed.write(f"{GUARD_DIR}/ap-pupil-terms", "#!/usr/bin/env python3\nimport json, sys\n"
                  "if '--help' in sys.argv: print('usage: ap-pupil-terms [--check-store]'); sys.exit(0)\n"
                  f"print(json.dumps({{'ok': True, 'store': 'sqlite', 'pupils': {len(PUPILS)}}}))\n", 0o755)
        last = self.refused("names_unguarded", bed, *DATABASE)
        self.assertIn("ap-pupil-terms", last["error"]["detail"])
        self._assert_no_pupil_leak(self, last)
        self.assertFalse(bed.there(MARKER))
        self.assertFalse(bed.json(STATE, {}).get("steps", {}).get("move", {}).get("rested"))
        self.assertIsNone(bed.json(STATE, {}).get("open"))
        self.assertTrue(bed.note("still writable on sqlite"))

    def test_w9_one_says_sqlite_after_move_rollback_failure_stays_open(self):
        bed = self.bed("seven")
        bed.write(f"{GUARD_DIR}/ap-pupil-terms", "#!/usr/bin/env python3\nimport json, sys\n"
                  "if '--help' in sys.argv: print('usage: ap-pupil-terms [--check-store]'); sys.exit(0)\n"
                  f"print(json.dumps({{'ok': True, 'store': 'sqlite', 'pupils': {len(PUPILS)}}}))\n", 0o755)
        with bed.knowing() as k:
            k["fails"] = ["ap-academy-move back"]
        last = self.refused("names_unguarded", bed, *DATABASE)
        self.assertIn("ap-pupil-terms", last["error"]["detail"])
        self.assertIn("way back failed", last["error"]["detail"])
        self._assert_no_pupil_leak(self, last)
        self.assertIsNotNone(bed.json(STATE, {}).get("open"))
        self.assertFalse(bed.json(STATE, {}).get("steps", {}).get("move", {}).get("rested"))

    def test_w9_numbers_differ_refuses_before_move(self):
        bed = self.bed("seven")
        bed.write(f"{GUARD_DIR}/ap-live-copy", "#!/usr/bin/env python3\nimport json, sys\n"
                  "if '--help' in sys.argv: print('usage: ap-live-copy [--check-store]'); sys.exit(0)\n"
                  f"print(json.dumps({{'ok': True, 'store': 'sqlite', 'pupils': {len(PUPILS) + 1}}}))\n", 0o755)
        snap = self._snapshot(bed)
        last = self.refused("names_unguarded", bed, *DATABASE)
        self._assert_no_pupil_leak(self, last)
        self.assertEqual(self._snapshot(bed), snap)
        self.assertFalse(bed.there(MARKER))

    def test_w9_one_hangs_times_out_before_move(self):
        bed = self.bed("seven")
        bed.write(f"{GUARD_DIR}/ap-pupil-terms", "#!/usr/bin/env python3\nimport sys, time\n"
                  "if '--help' in sys.argv: print('usage: ap-pupil-terms [--check-store]'); sys.exit(0)\n"
                  "time.sleep(30)\n", 0o755)
        snap = self._snapshot(bed)
        t0 = time.monotonic()
        last = self.refused("names_unguarded", bed, *DATABASE)
        elapsed = time.monotonic() - t0
        self.assertLess(elapsed, 25)
        self.assertIn("ap-pupil-terms", last["error"]["detail"])
        self.assertIn("timeout", last["error"]["detail"])
        self._assert_no_pupil_leak(self, last)
        self.assertEqual(self._snapshot(bed), snap)

    def test_w9_unit_missing_and_unclear_exec_start(self):
        bed = self.bed("seven")
        os.unlink(bed.p("/etc/systemd/system/ap-pupil-terms.service"))
        snap = self._snapshot(bed)
        code, _, steps, _ = go(bed, "status")
        self.assertEqual(code, 0)
        self.assertIn("ap-pupil-terms --check-store", steps["status"]["missing"])
        last = self.refused("names_unguarded", bed, *DATABASE)
        self.assertIn("ap-pupil-terms", last["error"]["detail"])
        self.assertEqual(self._snapshot(bed), snap)

        bed.write("/etc/systemd/system/ap-pupil-terms.service",
                  "[Unit]\nDescription=unclear\n\n[Service]\nExecStart=/bin/sh -c 'true'\n", 0o644)
        snap2 = self._snapshot(bed)
        last2 = self.refused("names_unguarded", bed, *DATABASE)
        self.assertIn("ap-pupil-terms", last2["error"]["detail"])
        self.assertEqual(self._snapshot(bed), snap2)

    def test_w9_continued_run_after_move_reproves(self):
        base = self.bed("seven")
        trace_bed = base.copy()
        self.addCleanup(trace_bed.gone)
        cuts = cuts_of(trace_bed, DATABASE)
        after_mark = next(n for n, what in cuts if "before edu-academy-memory remind" in what or "after ap-academy-move install" in what)
        cut_bed = base.copy()
        self.addCleanup(cut_bed.gone)
        status, _, _, _ = go(cut_bed, *DATABASE, cut=after_mark)
        self.assertEqual(status, -signal.SIGKILL)
        self.assertTrue(cut_bed.there(MARKER))
        self.assertFalse(cut_bed.json(STATE, {}).get("steps", {}).get("move", {}).get("rested"))
        self.assertEqual(cut_bed.json(STATE, {}).get("steps", {}).get("move", {}).get("pupils"), len(PUPILS))

        bad = cut_bed.copy()
        self.addCleanup(bad.gone)
        bad.write(f"{GUARD_DIR}/ap-live-copy", "#!/usr/bin/env python3\nimport json, sys\n"
                  "if '--help' in sys.argv: print('usage: ap-live-copy [--check-store]'); sys.exit(0)\n"
                  f"print(json.dumps({{'ok': True, 'store': 'sqlite', 'pupils': {len(PUPILS)}}}))\n", 0o755)
        last = self.refused("names_unguarded", bad, *DATABASE)
        self.assertIn("ap-live-copy", last["error"]["detail"])
        self.assertFalse(bad.there(MARKER))

        good = cut_bed.copy()
        self.addCleanup(good.gone)
        before_calls = len(good.known["calls"])
        well(good, *DATABASE)
        re_calls = [c for c in good.known["calls"][before_calls:] if c[0] in ("ap-pupil-terms", "ap-live-copy") and "--check-store" in c]
        self.assertEqual({c[0] for c in re_calls}, {"ap-pupil-terms", "ap-live-copy"})
        self.assertTrue(good.json(STATE)["steps"]["move"]["rested"])
        self.assertEqual(good.json(STATE)["steps"]["move"]["pupils"], len(PUPILS))


class Q1RehearsalsByCommit(Case):
    """U7a (D1, D2, D3): rehearsals keyed by commit, `rehearse --commit`, and `update` rehearsal gate."""

    @staticmethod
    def _entry_for(state, commit):
        entries = state.get("rehearsals")
        if isinstance(entries, dict) and isinstance(entries.get(commit), dict):
            return entries[commit]
        legacy = state.get("rehearsal")
        if isinstance(legacy, dict) and legacy.get("commit") == commit:
            return legacy
        return {}

    def _new_word_c(self, bed):
        word = "act-rq-" + "f" * 32
        with bed.knowing() as k:
            k["said"] = [*k["said"], word]
            k["requests"][word] = {"words": "오늘 바꾼다"}
        return word

    def test_q1_red_part1_of_active_green_commit_still_allows_off_and_on(self):
        bed = self.bed("on")
        with bed.knowing() as k:
            k["rehearsal_fails"] = True
        self.refused("rehearsal_failed", bed, *REHEARSE1)
        well(bed, "off")
        word = self._new_word_c(bed)
        well(bed, "on", "--word", word)
        entry = self._entry_for(bed.json(STATE), C1)
        self.assertTrue(entry.get("ok"))
        self.assertEqual(entry.get("parts"), ["1", "2"])
        self.assertEqual(list(entry.get("last_red") or {}), ["1"])

    def test_q2_cut_part1_of_active_green_commit_healed_keeps_ok_and_last_red(self):
        bed = self.bed("on")
        probe = bed.copy()
        self.addCleanup(probe.gone)
        trace = go(probe, *REHEARSE1)[3]
        cut_at = next(n for n, what in enumerate(trace, 1) if what.startswith("before systemd-run "))
        status, _, _, _ = go(bed, *REHEARSE1, cut=cut_at)
        self.assertEqual(status, -signal.SIGKILL)
        bed.heal_comes(1)
        entry = self._entry_for(bed.json(STATE), C1)
        self.assertTrue(entry.get("ok"))
        self.assertEqual(entry.get("parts"), ["1", "2"])
        self.assertEqual(list(entry.get("last_red") or {}), ["1"])
        well(bed, "off")
        with bed.knowing() as k:
            k["rehearsal_fails"] = True
        self.refused("rehearsal_failed", bed, *REHEARSE1)
        word = self._new_word_c(bed)
        well(bed, "on", "--word", word)

    def test_q3_red_part_of_candidate_leaves_active_entry_byte_for_byte_unchanged(self):
        bed = self.bed("rehearsed")
        before_state = bed.json(STATE)
        active_in_map = isinstance(before_state.get("rehearsals"), dict) and C1 in before_state["rehearsals"]
        active_before = json.dumps(self._entry_for(before_state, C1), separators=(",", ":")).encode()
        link_before = os.readlink(bed.p("/opt/gang-a/current"))
        with bed.knowing() as k:
            k["rehearsal_fails"] = True
        self.refused("rehearsal_failed", bed, "rehearse", "--part", "1", "--commit", C2, "--lists", "@/rehearsal-lists")
        self.assertEqual(os.readlink(bed.p("/opt/gang-a/current")), link_before)
        after_state = bed.json(STATE)
        active_after = after_state["rehearsals"][C1] if active_in_map else after_state.get("rehearsal")
        self.assertEqual(json.dumps(active_after, separators=(",", ":")).encode(), active_before)
        cand_entry = self._entry_for(after_state, C2)
        self.assertFalse(cand_entry.get("ok"))
        self.assertNotIn("1", cand_entry.get("parts", []))
        cand_dir = next(n for n in os.listdir(bed.p("/opt/gang-a/releases")) if n.startswith(C2[:12]))
        cand_base = f"/opt/gang-a/releases/{cand_dir}"
        self.assertIn(f"{cand_base}/modules/gang-a/rehearsal/main.ts", bed.known["rehearsed"])
        self.assertEqual(bed.known["copy_calls"][-1]["tool"], f"{cand_base}/modules/gang-a/copy/run.ts")

    def test_q4_legacy_rehearsal_key_allows_on_and_stays_untouched_by_other_commit(self):
        bed = self.bed("installed")
        mem_sha = sha(bed.read("/usr/local/bin/edu-academy-memory"))
        legacy = {"commit": C1, "parts": ["1", "2"], "ok": True, "at": Programs(bed).stamp(), "memory": mem_sha}
        legacy_bytes = json.dumps(legacy, separators=(",", ":")).encode()
        state = bed.json(STATE)
        state.pop("rehearsals", None)
        state["rehearsal"] = legacy
        bed.write(STATE, state)
        well(bed, "on", "--word", WORDS["C"])
        self.assertEqual(json.dumps(bed.json(STATE).get("rehearsal"), separators=(",", ":")).encode(), legacy_bytes)
        link_before = os.readlink(bed.p("/opt/gang-a/current"))
        well(bed, "rehearse", "--part", "2", "--commit", C2)
        self.assertEqual(json.dumps(bed.json(STATE).get("rehearsal"), separators=(",", ":")).encode(), legacy_bytes)
        self.assertEqual(os.readlink(bed.p("/opt/gang-a/current")), link_before)
        self.assertEqual(bed.json(STATE)["rehearsals"][C2]["parts"], ["2"])
        self.assertFalse(bed.json(STATE)["rehearsals"][C2]["ok"])

    def test_q5_update_refuses_missing_partial_and_red_since_before_stopping_unit(self):
        cases = (
            ("missing", None),
            ("one_part", {"parts": ["1"], "ok": False, "at": "2026-12-24T13:30:00Z"}),
            ("red_since", {"parts": ["1", "2"], "ok": True, "at": "2026-12-24T13:30:00Z", "last_red": {"1": "2026-12-24T13:31:00Z"}}),
        )
        for label, entry in cases:
            with self.subTest(label):
                bed = self.bed("installed")
                if entry is not None:
                    state = bed.json(STATE)
                    state.setdefault("rehearsals", {})[C2] = {**entry, "memory": sha(bed.read("/usr/local/bin/edu-academy-memory"))}
                    bed.write(STATE, state)
                before_calls = len(bed.known["calls"])
                before_active = list(bed.known["active"])
                code, last, steps, _ = go(bed, *UPDATE)
                self.assertEqual((code, last.get("error", {}).get("code")), (1, "rehearsal_missing"), last)
                self.assertNotIn("build", steps)
                self.assertEqual(bed.known["active"], before_active)
                self.assertEqual(commit_of(bed), C1)
                self.assertIsNone(bed.json(STATE).get("open"))
                stopped = [c for c in bed.known["calls"][before_calls:] if c[:2] in (["systemctl", "stop"], ["systemctl", "restart"])]
                self.assertEqual(stopped, [])
        # Both parts red after a green one: each must be green again by itself, the second does not speak for the first.
        bed = self.bed("ready to update")
        for part in ("1", "2"):
            with bed.knowing() as k:
                k["rehearsal_fails"] = True
            self.refused("rehearsal_failed", bed, "rehearse", "--part", part, "--commit", C2, *(("--lists", "@/rehearsal-lists") if part == "1" else ()))
        with bed.knowing() as k:
            k["rehearsal_fails"] = False
        well(bed, "rehearse", "--part", "2", "--commit", C2)
        self.refused("rehearsal_missing", bed, *UPDATE)
        well(bed, "rehearse", "--part", "1", "--commit", C2, "--lists", "@/rehearsal-lists")
        tried = [n for n in os.listdir(bed.p("/opt/gang-a/releases")) if n.startswith(C2[:12])]
        bed.later(60)
        well(bed, *UPDATE)
        self.assertEqual(commit_of(bed), C2)
        self.assertEqual([os.path.basename(os.readlink(bed.p("/opt/gang-a/current")))], tried)  # the very one that was rehearsed

    def test_q6_rehearse_commit_unmerged_refused_and_current_never_moves(self):
        bed = self.bed("rehearsed")
        link_before = os.readlink(bed.p("/opt/gang-a/current"))
        releases_before = sorted(os.listdir(bed.p("/opt/gang-a/releases")))
        self.refused("not_merged", bed, "rehearse", "--part", "1", "--commit", OTHER, "--lists", "@/rehearsal-lists")
        self.refused("not_merged", bed, "rehearse", "--part", "2", "--commit", OTHER)
        self.assertEqual(os.readlink(bed.p("/opt/gang-a/current")), link_before)
        self.assertEqual(sorted(os.listdir(bed.p("/opt/gang-a/releases"))), releases_before)
        for bad in ("main", "123456", "g" * 12, "A" * 12, "1" * 41):
            code, last, _, _ = go(bed, "rehearse", "--part", "2", "--commit", bad)
            self.assertEqual((code, last["error"]["code"]), (2, "usage"), bad)
        code, last, _, _ = go(bed, "rehearse", "--part", "2", "--commit")
        self.assertEqual((code, last["error"]["code"]), (2, "usage"))
        bed2 = self.bed("updated")
        bed2.write("/proof.json", {"commit": C3, "readable_by": [C2]})
        with_rehearsal(bed2, C3)
        bed2.later(60)
        well(bed2, "update", C3, "--readable-by", "@/proof.json")
        kept_before = sorted(os.listdir(bed2.p("/opt/gang-a/releases")))
        self.assertEqual(len(kept_before), 3)
        link_before2 = os.readlink(bed2.p("/opt/gang-a/current"))
        c4 = "4" * 40
        with bed2.knowing() as k:
            k["commits"][c4] = {"merged": True, "schema": 7}
        well(bed2, "rehearse", "--part", "2", "--commit", c4)
        kept_after = sorted(os.listdir(bed2.p("/opt/gang-a/releases")))
        self.assertEqual(os.readlink(bed2.p("/opt/gang-a/current")), link_before2)
        self.assertLessEqual(set(kept_before), set(kept_after))
        self.assertEqual(len(kept_after), 4)

    def test_q7_part1_on_moved_store_uses_restored_dump_and_never_touches_live_pg(self):
        bed = self.bed("installed")
        self.assertTrue(bed.note("in the dump"))
        Programs(bed).backup()
        self.assertTrue(bed.note("only in live pg"))

        def rows(path):
            with contextlib.closing(sqlite3.connect(f"file:{path}?immutable=1", uri=True)) as c:
                return [list(r) for r in c.execute("SELECT type, key, fields FROM heads ORDER BY type, key")]

        def watch(what):  # in the child that runs the verb: what it saw comes back by a file
            work = bed.p("/var/tmp/gang-a-rehearsal")
            if what.startswith("before systemd-run ") or (what.startswith("before bun ") and what.endswith("copy/run.ts back")):
                work = f"{work}/{sorted(os.listdir(work))[-1]}"
                where = "from" if "systemd-run" in what else "seven"
                bed.write(f"/seen-{where}.json", rows(f"{work}/{where}/academy_memory.sqlite"))

        calls_before = len(bed.known["calls"])
        raw = bed.run("rehearse", "--part", "1", "--lists", bed.p("/rehearsal-lists"), raw=True, on_tick=watch)
        lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
        self.assertTrue(lines[-1]["ok"], lines[-1])
        self.assertIn({"name": "source", "value": "kept", "limit": None, "ok": None}, lines)
        self.assertIn({"name": "back_to_six_differences", "value": 0, "limit": 0, "ok": True}, lines)
        left_line = next(n for n in lines if n.get("name") == "back_to_six_left")
        self.assertEqual((left_line["limit"], left_line["ok"]), (None, None))
        self.assertIsInstance(left_line["value"], int)
        kept = sorted(n for n in os.listdir(bed.p(KEEP)) if n.startswith("rehearsal-"))
        kept_lines = [json.loads(l) for l in bed.read(f"{KEEP}/{kept[-1]}/lines.jsonl").decode().splitlines() if l.strip()]
        self.assertIn({"name": "source", "value": "kept", "limit": None, "ok": None}, kept_lines)
        self.assertIn({"name": "back_to_six_differences", "value": 0, "limit": 0, "ok": True}, kept_lines)
        self.assertIn(left_line, kept_lines)
        kept = bed.json(STATE)["steps"]["schema"]["six"]
        self.assertEqual(bed.json("/seen-from.json"), json.loads(json.dumps(rows(bed.p(kept)))))  # the past days: the kept file
        back_from = json.dumps(bed.json("/seen-seven.json"))
        self.assertIn("in the dump", back_from)
        self.assertNotIn("only in live pg", back_from)
        self.assertEqual(bed.known["containers"], {})
        self.assertFalse(bed.there(f"{KEEP}/tmp/move/pg"))
        self.assertFalse(bed.there(f"{KEEP}/tmp/move/run"))
        self.assertEqual(os.listdir(bed.p("/var/tmp/gang-a-rehearsal")), [])
        new_calls = bed.known["calls"][calls_before:]
        for call in new_calls:
            joined = " ".join(call)
            self.assertNotIn("backend.json", joined)
            self.assertNotIn("/pg/academy.sqlite", joined)
            if call[0] == "systemd-run":
                self.assertIn("--property=InaccessiblePaths=-/run/ap-pg", call)
                rest = " ".join(a for a in call if a != "--property=InaccessiblePaths=-/run/ap-pg")
                self.assertNotIn("/run/ap-pg", rest)
            else:
                self.assertNotIn("/run/ap-pg", joined)
            if call[0] == "docker":
                self.assertNotIn("ap-pg", call[1:])
            if call[0] == "ont-pg-corpus":
                host_arg = call[call.index("--host") + 1]
                self.assertTrue(host_arg.startswith(bed.p(f"{KEEP}/tmp/move/")), host_arg)
                self.assertLess(len(os.fsencode(f"{host_arg}/.s.PGSQL.5432")), 107)
        docker_run = next(c for c in new_calls if c[:2] == ["docker", "run"])
        self.assertTrue(docker_run[docker_run.index("--name") + 1].startswith("gang-a-rehearse-"))
        self.assertEqual(docker_run[docker_run.index("--network") + 1], "none")
        back_call = next(c for c in bed.known["copy_calls"] if c["sub"] == "back")
        self.assertNotEqual(back_call["pupils_dir"], KEEP)
        # Candidate release (--commit): write_back uses the candidate's copy tool without moving current.
        link_before = os.readlink(bed.p("/opt/gang-a/current"))
        bed.later(1)
        well(bed, "rehearse", "--part", "1", "--commit", C2, "--lists", "@/rehearsal-lists")
        self.assertEqual(os.readlink(bed.p("/opt/gang-a/current")), link_before)
        cand_dir = next(n for n in os.listdir(bed.p("/opt/gang-a/releases")) if n.startswith(C2[:12]))
        cand_back = [c for c in bed.known["copy_calls"] if c["sub"] == "back"][-1]
        self.assertEqual(cand_back["tool"], f"/opt/gang-a/releases/{cand_dir}/modules/gang-a/copy/run.ts")
        # Dumps that do not restore: red, nothing left standing, active commit stays ok with last_red.
        for label, payload in (("not_tar", b"not a tar"), ("bad_sql", None)):
            with self.subTest(label):
                bad = self.bed("installed")
                dump_rel = f"/{label}.dump"
                if payload is not None:
                    bad.write(dump_rel, payload)
                else:
                    sql = b"NOT VALID SQL;\n"
                    buf = io.BytesIO()
                    with tarfile.open(fileobj=buf, mode="w") as tar:
                        info = tarfile.TarInfo("academy.dump")
                        info.size = len(sql)
                        tar.addfile(info, io.BytesIO(sql))
                    bad.write(dump_rel, buf.getvalue())
                last_path = "/var/lib/agent-platform/backup-academy/last.json"
                bad.write(last_path, {**bad.json(last_path), "backup": dump_rel, "code": None})
                self.refused("rehearsal_failed", bad, *REHEARSE1)
                self.assertEqual(bad.known["containers"], {})
                self.assertFalse(bad.there(f"{KEEP}/tmp/move"))
                self.assertEqual(os.listdir(bad.p("/var/tmp/gang-a-rehearsal")), [])
                self.assertIsNone(bad.json(STATE).get("open"))
                entry = self._entry_for(bad.json(STATE), C1)
                self.assertTrue(entry.get("ok"))
                self.assertEqual(list(entry.get("last_red") or {}), ["1"])

    def test_q8_part1_on_moved_store_back_to_six_difference_is_red_without_pupil_text(self):
        bed = self.bed("installed")
        Programs(bed).backup()
        with bed.knowing() as k:
            k["rows_missing"] = 2
        calls_before = len(bed.known["calls"])
        raw = bed.run("rehearse", "--part", "1", "--lists", bed.p("/rehearsal-lists"), raw=True)
        lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
        self.assertEqual(lines[-1].get("error", {}).get("code"), "rehearsal_failed", lines[-1])
        self.assertIn({"name": "source", "value": "kept", "limit": None, "ok": None}, lines)
        self.assertIn({"name": "back_to_six_differences", "value": 2, "limit": 0, "ok": False}, lines)
        left_line = next(n for n in lines if n.get("name") == "back_to_six_left")
        self.assertEqual((left_line["limit"], left_line["ok"]), (None, None))
        self.assertIsInstance(left_line["value"], int)
        kept = sorted(n for n in os.listdir(bed.p(KEEP)) if n.startswith("rehearsal-"))
        kept_text = bed.read(f"{KEEP}/{kept[-1]}/lines.jsonl").decode()
        secrets = [*NAMES.values(), *PUPILS, *PUPILS.values(), LOGIN, "900100", "900101", "first of", "8 of 10"]
        self.assertEqual([s for s in secrets if s in raw or s in kept_text], [])
        self.assertEqual(bed.known["containers"], {})
        self.assertFalse(bed.there(f"{KEEP}/tmp/move"))
        self.assertEqual(os.listdir(bed.p("/var/tmp/gang-a-rehearsal")), [])
        self.assertIsNone(bed.json(STATE).get("open"))
        self.assertFalse(any(c[0] == "systemd-run" for c in bed.known["calls"][calls_before:]))
        self.assertEqual(list(self._entry_for(bed.json(STATE), C1).get("last_red") or {}), ["1"])

    def test_q9_kill_during_d4_container_heal_removes_container_and_dir_only(self):
        bed = self.bed("installed")
        Programs(bed).backup()
        probe = bed.copy()
        self.addCleanup(probe.gone)
        trace = go(probe, *REHEARSE1)[3]
        cut_at = next(n for n, what in enumerate(trace, 1) if what.startswith("after docker run"))
        with bed.knowing() as k:
            k["containers"]["gang-a-rehearse-other"] = bed.p("/elsewhere/data")
            k["containers"]["ap-pg"] = bed.p("/var/lib/agent-platform/pg/data")
        os.makedirs(bed.p("/var/tmp/gang-a-rehearsal/unrelated"), mode=0o700, exist_ok=True)
        os.chmod(bed.p("/var/tmp/gang-a-rehearsal"), 0o700)
        bed.write("/var/tmp/gang-a-rehearsal/unrelated/stay.txt", "stay\n", 0o600)
        status, _, _, _ = go(bed, *REHEARSE1, cut=cut_at)
        self.assertEqual(status, -signal.SIGKILL)
        rehearse_names = [n for n in bed.known["containers"] if n.startswith("gang-a-rehearse-") and n != "gang-a-rehearse-other"]
        self.assertEqual(len(rehearse_names), 1)
        open_scratch = bed.json(STATE)["open"]["scratch"]
        work_entries = [p for p in open_scratch if p.startswith("/var/tmp/gang-a-rehearsal/")]
        self.assertEqual(len(work_entries), 1)
        self.assertIn(f"{KEEP}/tmp/move", open_scratch)
        bed.heal_comes(1)
        self.assertNotIn(rehearse_names[0], bed.known["containers"])
        self.assertIn("gang-a-rehearse-other", bed.known["containers"])
        self.assertIn("ap-pg", bed.known["containers"])
        self.assertFalse(bed.there(f"{KEEP}/tmp/move"))
        self.assertFalse(bed.there(work_entries[0]))
        self.assertTrue(bed.there("/var/tmp/gang-a-rehearsal/unrelated/stay.txt"))
        self.assertTrue(bed.note("after heal"))
        self.assertEqual(list(self._entry_for(bed.json(STATE), C1).get("last_red") or {}), ["1"])

    def test_q10_unmoved_store_part1_makes_same_calls_as_before(self):
        bed = self.bed("release")
        before = len(bed.known["calls"])
        raw = bed.run("rehearse", "--part", "1", "--lists", bed.p("/rehearsal-lists"), raw=True)
        lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
        self.assertTrue(lines[-1]["ok"], lines[-1])
        self.assertIn({"name": "source", "value": "backup", "limit": None, "ok": None}, lines)
        self.assertFalse(any(l.get("name") in ("back_to_six_differences", "back_to_six_left") for l in lines))
        new_calls = bed.known["calls"][before:]
        self.assertEqual(
            [c[:2] if c[0] == "systemctl" else c[:1] for c in new_calls],
            [
                ["systemctl", "daemon-reload"],
                ["systemctl", "enable"],
                ["systemctl", "is-active"],
                ["systemctl", "is-enabled"],
                ["systemctl", "daemon-reload"],
                ["systemd-run"],
                ["ap-academy-rehearse"],
                ["systemctl", "disable"],
                ["systemctl", "reset-failed"],
            ],
        )
        self.assertEqual([c for c in new_calls if c[0] in ("ap-pg", "docker", "ont-pg-corpus")], [])
        self.assertEqual([c for c in bed.known.get("copy_calls", []) if c["sub"] == "back"], [])

    def test_q11_part2_on_moved_store_passes_pg_env_walls_live_socket_and_removes_container(self):
        bed = self.bed("installed")
        before = len(bed.known["calls"])
        raw = bed.run("rehearse", "--part", "2", raw=True)
        lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
        self.assertTrue(lines[-1]["ok"], lines[-1])
        sb = next(n for n in lines if n.get("name") == "store_behind")
        self.assertTrue(sb["ok"])
        self.assertEqual(sb["engine"], "postgresql")
        for line in lines:
            if "engine" in line:
                self.assertEqual(line["engine"], "postgresql")
        kept = sorted(n for n in os.listdir(bed.p(KEEP)) if n.startswith("rehearsal-"))
        kept_lines = [json.loads(l) for l in bed.read(f"{KEEP}/{kept[-1]}/lines.jsonl").decode().splitlines() if l.strip()]
        self.assertIn(sb, kept_lines)
        argv = bed.known["rehearsed"]
        setenv = dict(a[len("--setenv="):].partition("=")[::2] for a in argv if a.startswith("--setenv="))
        self.assertEqual(set(setenv), {"GANG_A_PG_SOCKET", "GANG_A_PG_USER", "GANG_A_PG_CONTAINER"})
        self.assertTrue(setenv["GANG_A_PG_SOCKET"].startswith(bed.p(f"{KEEP}/tmp/move/")), setenv["GANG_A_PG_SOCKET"])
        self.assertLess(len(os.fsencode(f"{setenv['GANG_A_PG_SOCKET']}/.s.PGSQL.5432")), 107)
        self.assertEqual(setenv["GANG_A_PG_USER"], "academy_engine")
        self.assertTrue(setenv["GANG_A_PG_CONTAINER"].startswith("gang-a-rehearse-"))
        self.assertIn("--property=PrivateNetwork=yes", argv)
        self.assertIn("--property=InaccessiblePaths=/usr/local/bin/edu-ops /opt/edu-ops", argv)
        self.assertIn("--property=InaccessiblePaths=-/run/ap-pg", argv)
        self.assertEqual(bed.known["containers"], {})
        self.assertFalse(bed.there(f"{KEEP}/tmp/move/pg"))
        self.assertFalse(bed.there(f"{KEEP}/tmp/move/run"))
        self.assertEqual(os.listdir(bed.p("/var/tmp/gang-a-rehearsal")), [])
        new_calls = bed.known["calls"][before:]
        for call in new_calls:
            joined = " ".join(call)
            self.assertNotIn("backend.json", joined)
            self.assertNotIn("/pg/academy.sqlite", joined)
            if call[0] == "systemd-run":
                rest = " ".join(a for a in call if a != "--property=InaccessiblePaths=-/run/ap-pg")
                self.assertNotIn("/run/ap-pg", rest)
            else:
                self.assertNotIn("/run/ap-pg", joined)
            if call[0] == "docker":
                self.assertNotIn("ap-pg", call[1:])
        docker_run = next(c for c in new_calls if c[:2] == ["docker", "run"])
        self.assertEqual(docker_run[docker_run.index("--name") + 1], setenv["GANG_A_PG_CONTAINER"])
        self.assertEqual(docker_run[docker_run.index("--network") + 1], "none")
        run_idx = next(i for i, c in enumerate(new_calls) if c[0] == "systemd-run")
        rm_idx = next(i for i, c in enumerate(new_calls) if c[:2] == ["docker", "rm"])
        self.assertLess(new_calls.index(docker_run), run_idx)
        self.assertLess(run_idx, rm_idx)

    def test_q12_part2_on_moved_store_missing_store_behind_or_sqlite_engine_is_red(self):
        cases = (
            ("missing_store_behind", [{"name": "effects_not_ended", "value": 0, "limit": 0, "ok": True, "engine": "postgresql"}], True),
            ("engine_sqlite_limited", [
                {"name": "effects_not_ended", "value": 0, "limit": 0, "ok": True, "engine": "sqlite"},
                {"name": "store_behind", "value": {"pg_heads": 1, "pg_effects": 1, "sqlite_file": False},
                 "limit": "pg_effects>0,sqlite_file=false", "ok": True, "engine": "postgresql"},
            ], False),
            ("engine_sqlite_info", [
                {"name": "evening_seconds", "value": 1, "limit": None, "ok": None, "engine": "sqlite"},
                {"name": "store_behind", "value": {"pg_heads": 1, "pg_effects": 1, "sqlite_file": False},
                 "limit": "pg_effects>0,sqlite_file=false", "ok": True, "engine": "postgresql"},
            ], False),
            ("store_behind_false", [
                {"name": "store_behind", "value": {"pg_heads": 1, "pg_effects": 0, "sqlite_file": True},
                 "limit": "pg_effects>0,sqlite_file=false", "ok": False, "engine": "postgresql"},
            ], False),
            ("store_behind_null", [
                {"name": "store_behind", "value": None, "limit": None, "ok": None, "engine": "postgresql"},
            ], False),
        )
        for label, bad_lines, expect_missing in cases:
            with self.subTest(label):
                bed = self.bed("installed")
                with bed.knowing() as k:
                    k["rehearsal_lines"] = bad_lines
                raw = bed.run("rehearse", "--part", "2", raw=True)
                lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
                self.assertEqual(lines[-1].get("error", {}).get("code"), "rehearsal_failed", lines[-1])
                if expect_missing:
                    missing = {"name": "store_behind", "value": "missing", "limit": "postgresql", "ok": False}
                    self.assertIn(missing, lines)
                    kept = sorted(n for n in os.listdir(bed.p(KEEP)) if n.startswith("rehearsal-"))
                    kept_lines = [json.loads(l) for l in bed.read(f"{KEEP}/{kept[-1]}/lines.jsonl").decode().splitlines() if l.strip()]
                    self.assertIn(missing, kept_lines)
                entry = self._entry_for(bed.json(STATE), C1)
                self.assertTrue(entry.get("ok"))
                self.assertEqual(list(entry.get("last_red") or {}), ["2"])
                self.assertEqual(bed.known["containers"], {})
                self.assertFalse(bed.there(f"{KEEP}/tmp/move"))
                self.assertEqual(os.listdir(bed.p("/var/tmp/gang-a-rehearsal")), [])
                self.assertIsNone(bed.json(STATE).get("open"))

    def test_q13_kill_during_part2_container_heal_removes_container_and_dir_only(self):
        bed = self.bed("installed")
        probe = bed.copy()
        self.addCleanup(probe.gone)
        trace = go(probe, "rehearse", "--part", "2")[3]
        cut_at = next(n for n, what in enumerate(trace, 1) if what.startswith("before systemd-run "))
        with bed.knowing() as k:
            k["containers"]["gang-a-rehearse-other"] = bed.p("/elsewhere/data")
            k["containers"]["ap-pg"] = bed.p("/var/lib/agent-platform/pg/data")
        os.makedirs(bed.p("/var/tmp/gang-a-rehearsal/unrelated"), mode=0o700, exist_ok=True)
        os.chmod(bed.p("/var/tmp/gang-a-rehearsal"), 0o700)
        bed.write("/var/tmp/gang-a-rehearsal/unrelated/stay.txt", "stay\n", 0o600)
        status, _, _, _ = go(bed, "rehearse", "--part", "2", cut=cut_at)
        self.assertEqual(status, -signal.SIGKILL)
        rehearse_names = [n for n in bed.known["containers"] if n.startswith("gang-a-rehearse-") and n != "gang-a-rehearse-other"]
        self.assertEqual(len(rehearse_names), 1)
        open_scratch = bed.json(STATE)["open"]["scratch"]
        work_entries = [p for p in open_scratch if p.startswith("/var/tmp/gang-a-rehearsal/")]
        self.assertEqual(len(work_entries), 1)
        self.assertIn(f"{KEEP}/tmp/move", open_scratch)
        bed.heal_comes(1)
        self.assertNotIn(rehearse_names[0], bed.known["containers"])
        self.assertIn("gang-a-rehearse-other", bed.known["containers"])
        self.assertIn("ap-pg", bed.known["containers"])
        self.assertFalse(bed.there(f"{KEEP}/tmp/move"))
        self.assertFalse(bed.there(work_entries[0]))
        self.assertTrue(bed.there("/var/tmp/gang-a-rehearsal/unrelated/stay.txt"))
        self.assertTrue(bed.note("after heal"))
        self.assertEqual(list(self._entry_for(bed.json(STATE), C1).get("last_red") or {}), ["2"])

    def test_q15_a_cut_under_an_open_that_another_cut_left_is_noted_for_its_own_commit(self):
        for healed in (True, False):  # the first cut noted by heal, or by the next attempt itself
            for order in ((C1, C2), (C2, C1), (C2, C2)):
                with self.subTest(healed=healed, order=order):
                    bed = self.bed("ready to update")
                    for commit in order:
                        argv = (*REHEARSE1, "--commit", commit)
                        probe = bed.copy()
                        trace = go(probe, *argv)[3]
                        probe.gone()
                        cut_at = next(n for n, what in enumerate(trace, 1) if what.startswith("before systemd-run "))
                        self.assertEqual(go(bed, *argv, cut=cut_at)[0], -signal.SIGKILL)
                        if healed or commit is order[-1]:
                            bed.heal_comes(1)
                    for commit in set(order):
                        entry = self._entry_for(bed.json(STATE), commit)
                        self.assertTrue(entry["ok"])
                        self.assertEqual(list(entry.get("last_red") or {}), ["1"], commit)
                    if order[-1] == C2:
                        well(bed, *REHEARSE1)  # closes what is open; it says nothing for C2
                        self.refused("rehearsal_missing", bed, *UPDATE)

    def test_q16_cut_anywhere_on_a_moved_store_heal_leaves_nothing_and_the_green_stays(self):
        for argv in (REHEARSE1, ("rehearse", "--part", "2")):
            base = self.bed("installed")
            Programs(base).backup()
            with base.knowing() as k:
                k["containers"]["ap-pg"] = base.p("/var/lib/agent-platform/pg/data")
            probe = base.copy()
            cuts = cuts_of(probe, argv)
            probe.gone()
            for n, what in cuts[PART - 1::PARTS]:
                bed = base.copy()
                go(bed, *argv, cut=n)
                if bed.json(STATE).get("open"):
                    bed.heal_comes(1)
                said = (argv[2], n, what)
                self.assertEqual(list(bed.known["containers"]), ["ap-pg"], said)
                self.assertFalse(bed.there(f"{KEEP}/tmp/move/pg") or bed.there(f"{KEEP}/tmp/move/run"), said)
                work = bed.p("/var/tmp/gang-a-rehearsal")
                self.assertEqual(os.listdir(work) if os.path.isdir(work) else [], [], said)
                self.assertTrue(self._entry_for(bed.json(STATE), C1).get("ok"), said)
                bed.gone()

    def test_q17_whatever_way_a_part_ends_red_off_and_on_stay_possible(self):
        copy_back = "bun --no-env-file {}/modules/gang-a/copy/run.ts back"
        ways = (("back refused", (), copy_back), ("no build", ("--commit", C3), "bun install"), ("seven refused", (), "ap-academy-rehearse"),
                ("dump refused", (), "ap-pg restore"), ("killed", (), None))
        for label, more, fails in ways:
            for heals in (0, 1):
                with self.subTest(label, heals=heals):
                    bed, argv = self.bed("on"), (*REHEARSE1, *more)
                    Programs(bed).backup()
                    if fails is None:
                        probe = bed.copy()
                        trace = go(probe, *argv)[3]
                        probe.gone()
                        go(bed, *argv, cut=next(n for n, what in enumerate(trace, 1) if what.startswith("before systemd-run ")))
                    else:
                        with bed.knowing() as k:
                            k["fails"] = [fails.format(bed.p("/opt/gang-a/current"))]
                        self.assertEqual(go(bed, *argv)[0], 1)
                        with bed.knowing() as k:
                            k["fails"] = []
                    bed.heal_comes(heals)
                    well(bed, "off")
                    well(bed, "on", "--word", self._new_word_c(bed))
                    self.assertIn(RUNNER, bed.known["active"])
                    self.assertIsNone(bed.json(STATE).get("open"))
                    self.assertEqual(bed.known["containers"], {})
                    self.assertFalse(bed.there(f"{KEEP}/tmp/move"))
                    self.assertTrue(self._entry_for(bed.json(STATE), C1)["ok"])

    def test_q18_a_rehearsal_that_sent_or_whose_server_stays_is_in_the_way(self):
        bed = self.bed("on")
        with bed.knowing() as k:
            k["rehearsal_sends"] = True
        self.refused("rehearsal_sent", bed, "rehearse", "--part", "2")
        self.refused("cut_open", bed, "left")
        bed = self.bed("on")
        with bed.knowing() as k:
            k["fails"] = ["docker rm"]
        self.assertEqual(go(bed, "rehearse", "--part", "2")[0], 1)
        self.refused("cut_open", bed, "left")
        with bed.knowing() as k:
            k["fails"] = []
        well(bed, "left")
        self.assertEqual(bed.known["containers"], {})

    def test_q19_without_the_kept_store_of_the_move_part_1_is_refused_before_anything(self):
        bed = self.bed("on")
        os.unlink(bed.p(bed.json(STATE)["steps"]["schema"]["six"]))
        before = bed.json(STATE)
        self.refused("nothing_kept", bed, *REHEARSE1)
        self.assertEqual(bed.json(STATE), before)

    def test_q20_a_kill_while_the_rehearsed_release_gets_its_proof_is_no_changed_release(self):
        bed = self.bed("on")
        well(bed, "rehearse", "--part", "2", "--commit", C2)
        name = next(n for n in os.listdir(bed.p("/opt/gang-a/releases")) if n.startswith(C2[:12]))
        bed.write(f"/opt/gang-a/releases/{name}/.provenance.json.new", "{", 0o644)
        well(bed, *REHEARSE1, "--commit", C2)
        self.assertEqual([n for n in os.listdir(bed.p("/opt/gang-a/releases")) if n.startswith(C2[:12])], [name])
        self.assertFalse(bed.there(f"/opt/gang-a/releases/{name}/.provenance.json.new"))

    def test_q14_unmoved_store_part2_makes_same_calls_as_before(self):
        bed = self.bed("release")
        before = len(bed.known["calls"])
        raw = bed.run("rehearse", "--part", "2", raw=True)
        lines = [json.loads(line) for line in raw.splitlines() if line.strip()]
        self.assertTrue(lines[-1]["ok"], lines[-1])
        self.assertFalse(any(l.get("name") == "store_behind" for l in lines))
        new_calls = bed.known["calls"][before:]
        self.assertEqual(
            [c[:2] if c[0] == "systemctl" else c[:1] for c in new_calls],
            [
                ["systemctl", "daemon-reload"],
                ["systemctl", "enable"],
                ["systemctl", "is-active"],
                ["systemctl", "is-enabled"],
                ["systemctl", "daemon-reload"],
                ["systemd-run"],
                ["systemctl", "disable"],
                ["systemctl", "reset-failed"],
            ],
        )
        self.assertEqual([c for c in new_calls if c[0] in ("ap-pg", "docker", "ont-pg-corpus")], [])
        argv = bed.known["rehearsed"]
        self.assertIn("--property=PrivateNetwork=yes", argv)
        self.assertIn("--property=InaccessiblePaths=/usr/local/bin/edu-ops /opt/edu-ops", argv)
        self.assertNotIn("--property=InaccessiblePaths=-/run/ap-pg", argv)
        self.assertFalse(any(a.startswith("--setenv=GANG_A_PG_") for a in argv))


if __name__ == "__main__":
    unittest.main()
