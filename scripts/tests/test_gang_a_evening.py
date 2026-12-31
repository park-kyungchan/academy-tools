"""The evening of the installation with the REAL programs (evening_host.py says which, and what stands in for the rest): steps 1 to 6,
their undos, `heal`, `back`, `back --version-6` and `restore`, first whole, then cut by SIGKILL at the places of the table "When it is
cut" of specs/gang-a/install.md that touch these programs.

It runs on the PC with the archive evening.pack in the root of the worktree, else it is skipped and says what is missing:

    ap check <worktree> -- env GANG_A_PART=1/3 python3 -B scripts/tests/test_gang_a_evening.py      (2/3 and 3/3 beside it)

GANG_A_PART=2/3 takes every third cut, beginning with the second; without it every cut is made, one after the other.

    ap check <worktree> -- env GANG_A_LARGE=1 python3 -B scripts/tests/test_gang_a_evening.py Standstill

prints how long writes stand still in steps 5 and 6 on an invented class of the size of the real one."""
import contextlib
import glob
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from evening_host import FILE, KEEP, LACKS, LIFECYCLE, LIVE, PG_DIR, RUN_PG, STORE, WORDS, Host  # noqa: E402

PART, PARTS = map(int, os.environ.get("GANG_A_PART", "1/1").split("/"))
DATABASE = ("install", "--to", "database", "--word", WORDS["A"])
RELEASE = ("install", "--to", "release", "--binaries", "@/binaries")
UNDO = {n: ("install", "--undo", n) for n in ("edu-ops", "memory", "database", "release", "schema", "move")}
SIX = ("back", "--version-6", "--word", WORDS["F"])
RESTORE = ("restore", "--word", WORDS["D"])
FREEZE, MARKER, APART = f"{STORE}/freeze.json", f"{STORE}/backend.json", f"{STORE}-read"
GANG, MOVE = "gang-a-install", "ap-academy-move"
LIVE_FILE, SHUT = rf"^rename {LIVE}$", rf"^rename {MARKER}$"
BACKUP, TIMER, HEAL = "ont-backup-academy.service", "ont-backup-academy.timer", "gang-a-heal.timer"


def well(host, *argv):
    code, last, steps = host.run(*[host.p(a[1:]) if a.startswith("@") else a for a in argv])
    if code != 0:
        raise AssertionError((argv, host.said[-1500:]))
    return last, steps


def asked(host, *argv):
    """A verb that ends with his sentence, because his word is missing."""
    code, last, steps = host.run(*argv)
    if code != 1 or last["error"]["code"] != "word_missing":
        raise AssertionError((argv, host.said[-1500:]))
    return last, steps


# ---- hosts at each safe place, made once, each standing still ------------------------------------------------------------------

def rehearsed(h):
    lists = h.p("/rehearsal-lists")
    if not os.path.isdir(lists):
        os.makedirs(os.path.join(lists, "notes"), mode=0o700, exist_ok=True)
        os.chmod(lists, 0o700)
        os.chmod(os.path.join(lists, "notes"), 0o700)
        for name in ("d1", "r1", "d2", "r2"):
            for suffix, data in ((".jsonl", b'{"invented":true}\n'), (".jsonl.freeze.json", b'{"frozen":true}\n')):
                p = os.path.join(lists, f"{name}{suffix}")
                with open(p, "wb") as fh:
                    fh.write(data)
                os.chmod(p, 0o600)
    well(h, *RELEASE)
    for part in "12":
        well(h, "rehearse", "--part", part, *(["--lists", lists] if part == "1" else []))


def choose_dump(h):
    """The last backup as it is now, laid aside, then what came after it."""
    h.tool("systemctl", "start", BACKUP)
    made = h.json("/var/lib/agent-platform/backup-academy/last.json")["backup"]
    os.makedirs(h.p("/var/lib/agent-platform/chosen"))
    shutil.copy(made, h.p("/var/lib/agent-platform/chosen"))
    time.sleep(1.1)
    assert h.note("after the dump, one\tand a tab") and h.note("after the dump, two\nof two lines"), h.refused


def dump_of(h):
    return f"/var/lib/agent-platform/chosen/{os.listdir(h.p('/var/lib/agent-platform/chosen'))[0]}"


STAGES = {
    "rehearsed": (None, rehearsed),
    "moved": ("rehearsed", lambda h: well(h, *DATABASE)),
    "seven": ("moved", lambda h: well(h, *UNDO["move"])),
    "written": ("moved", lambda h: h.note("on version 7") or 1 / 0),
    "counted for six": ("written", lambda h: asked(h, "back", "--version-6")),
    "counted": ("written", lambda h: (choose_dump(h), asked(h, "restore", "--dump", dump_of(h)))),
    "counted on sqlite": ("seven", lambda h: (choose_dump(h), asked(h, "restore", "--dump", dump_of(h)))),
}
MADE = {}


def stage(name):
    if name not in MADE:
        before, make = STAGES[name]
        h = Host.new() if before is None else stage(before).copy()
        try:
            make(h)
        except BaseException:
            h.gone()
            raise
        h.stop_server()
        MADE[name] = h
    return MADE[name]


def setUpModule():
    if LACKS:
        raise unittest.SkipTest(f"not here: {', '.join(LACKS)} (run it through `ap check`, with the archive)")


def tearDownModule():
    for h in MADE.values():
        h.gone()


class Evening(unittest.TestCase):
    @contextlib.contextmanager
    def host(self, name):
        h = stage(name).copy()
        try:
            yield h
        finally:
            h.gone()

    def rests(self, h, version, database, databases, texts=()):
        """What each verb leaves at its end: one store that is read and written, nothing shut, nothing left over."""
        # The move of c211b9ef names the database of its test restore by its process, so what a killed one left stays; the next version
        # of it takes one name for all. Nothing else may be left.
        here = [n for n in h.databases() if not re.fullmatch(r"rehearse_first_\d+", n)]
        self.assertEqual((h.version(), h.on_postgresql(), h.there(FREEZE), here), (version, database, False, databases))
        self.assertEqual({n: n in h.units()["active"] for n in (TIMER, HEAL)}, {TIMER: True, HEAL: False})
        self.assertNotIn("open", h.json(f"{KEEP}/state.json"))
        self.assertEqual(h.json(f"{KEEP}/state.json").get("checks", []), [])
        self.assertEqual(sorted(os.listdir(h.p("/var/lib/docker"))), ["ap-pg.json"])
        self.assertEqual([n for n in os.listdir(h.p(f"{KEEP}/tmp")) if n != "heal"], [])
        self.assertEqual([n for n in os.listdir(h.p(STORE)) if "gang-a-next" in n or n.endswith(".new")], [])
        # The cache domain beside version 6 alone: the engine opens no directory in which two domains define one type.
        self.assertEqual(h.there(f"{STORE}/academy_read.sqlite"), version == 6)
        self.assertLessEqual(set(texts), set(h.notes()))
        self.assertTrue(h.note(f"after {time.time()}"), getattr(h, "refused", ""))


class Whole(Evening):
    def test_steps_1_to_6_and_every_undo(self):
        with self.host("moved") as h:
            self.assertTrue(h.note("on version 7, in PostgreSQL"))
            view = [h.memory(*a) for a in (("roster",), ("brief", "vega-star"), ("grades", "vega-star"), ("due", "vega-star", "2027-01-11"))]
            self.assertEqual([c for c, _, _ in view], [0] * 4)
            self.assertEqual(oct(os.stat(h.p(APART)).st_mode & 0o777), "0o700")
            self.assertEqual(json.loads(h.tool("ont", "--sql-store", h.p(APART), "describe", input=b"{}"))["status"], "ok")
            well(h, *DATABASE)  # once more: nothing is left to do
            well(h, *UNDO["move"])
            self.assertEqual([h.memory(*a) for a in (("roster",), ("brief", "vega-star"), ("grades", "vega-star"), ("due", "vega-star", "2027-01-11"))], view)
            code, last, _ = h.run(*UNDO["schema"])  # it would lose the note
            self.assertEqual((code, last["error"]["code"]), (1, "actions_since"))
            self.rests(h, 7, False, ["academy", "corpus", "postgres"], ["on version 7, in PostgreSQL"])

    def test_the_way_back_without_a_line_of_his_and_the_evening_once_more(self):
        with self.host("seven") as h:
            well(h, *UNDO["schema"])
            self.rests(h, 6, False, ["corpus", "postgres"])
            keys = h.json(f"{KEEP}/pupils.json")
            well(h, *DATABASE)
            self.rests(h, 7, True, ["academy", "corpus", "postgres"])
            self.assertEqual(h.json(f"{KEEP}/pupils.json"), keys)

    def test_the_undo_of_steps_3_4_2_and_1(self):
        with self.host("rehearsed") as h:
            script, new = h.p("/usr/local/lib/agent-platform/backup-store.sh"), h.p(f"{LIFECYCLE}/scripts/backup-store.sh")
            self.assertEqual(pathlib.Path(script).read_bytes(), pathlib.Path(new).read_bytes())
            for n in ("database", "release", "memory", "edu-ops"):
                well(h, *UNDO[n])
            self.assertNotEqual(pathlib.Path(script).read_bytes(), pathlib.Path(new).read_bytes())
            self.rests(h, 6, False, ["corpus", "postgres"])
            self.assertEqual(h.json(f"{STORE}/roles.json"), {"principals": {"uid:0": ["academy"]}})
            rehearsed(h)

    def test_back_and_the_evening_once_more(self):
        with self.host("written") as h:
            last, steps = well(h, "back")
            self.assertEqual((steps["back"]["differences"], h.there(f"{steps['back']['dir']}/open-work.json")), (0, True))
            self.assertIn("gang-a-back", h.memory("class-start", "2027-01-11", "vega-star")[1])
            self.rests(h, 7, False, ["academy", "corpus", "postgres"], ["on version 7"])
            well(h, *DATABASE)
            self.rests(h, 7, True, ["academy", "corpus", "postgres"], ["on version 7"])

    def test_left_without_leaving_the_screen(self):
        with self.host("written") as h:
            units = h.units()
            h.write("/var/lib/systemd.json", {**units, "active": sorted({*units["active"], "gang-a.service", "gang-a-runner.service"})})
            before = h.units()["active"]
            _, steps = well(h, "left")
            said = steps["left"]
            self.assertTrue(said["dir"].startswith(f"{KEEP}/left-"))
            self.assertEqual(oct(os.stat(h.p(said["dir"])).st_mode & 0o777), "0o700")
            self.assertTrue(h.there(f"{said['dir']}/later.json"))
            self.assertTrue(h.there(f"{said['dir']}/open-work.json"))
            self.assertEqual(h.units()["active"], before)
            self.assertIn("gang-a.service", h.units()["active"])
            self.assertIn("gang-a-runner.service", h.units()["active"])
            self.assertNotIn("gang-a-back", h.memory("class-start", "2027-01-11", "vega-star")[1])
            self.rests(h, 7, True, ["academy", "corpus", "postgres"], ["on version 7"])

    def test_back_to_version_6_and_the_evening_once_more(self):
        with self.host("counted for six") as h:
            keys = h.json(f"{KEEP}/pupils.json")
            _, steps = well(h, *SIX)
            self.assertEqual((steps["back"]["differences"], steps["back"]["left_since"]), (0, 0))
            self.rests(h, 6, False, ["corpus", "postgres"], ["on version 7"])
            for n in ("database", "release", "memory"):
                well(h, *UNDO[n])
            before = {n: pathlib.Path(h.p(f"{KEEP}/{n}")).read_bytes() for n in ("pupils.json", "corrected.json", "taken.json") if h.there(f"{KEEP}/{n}")}
            self.assertIn("corrected.json", before)
            rehearsed(h)
            self.assertEqual({n: pathlib.Path(h.p(f"{KEEP}/{n}")).read_bytes() for n in before}, before)
            well(h, *DATABASE)
            self.rests(h, 7, True, ["academy", "corpus", "postgres"], ["on version 7"])
            self.assertEqual(h.json(f"{KEEP}/pupils.json"), keys)

    def test_missing_corrections_stops_after_back_to_version_6(self):
        with self.host("counted for six") as h:
            well(h, *SIX)
            for n in ("database", "release", "memory"):
                well(h, *UNDO[n])
            os.unlink(h.p(f"{KEEP}/corrected.json"))
            code, last, _ = h.run(*[h.p(a[1:]) if a.startswith("@") else a for a in RELEASE])
            self.assertEqual((code, last["error"]["code"]), (1, "copy_failed"))
            self.assertIn("corrections_missing", last["error"]["detail"])
            self.assertFalse(h.there(f"{KEEP}/corrected.json"))

    def test_the_first_evening_without_back_or_corrected(self):
        h = Host.new(returned=False)
        self.addCleanup(h.gone)
        try:
            self.assertFalse(h.there(f"{KEEP}/corrected.json"))
            rehearsed(h)
            well(h, *DATABASE)
            self.rests(h, 7, True, ["academy", "corpus", "postgres"])
        finally:
            h.stop_server()

    def test_a_dump_in_the_place_of_the_store(self):
        for name, database in (("counted", True), ("counted on sqlite", False)):
            with self.subTest(name), self.host(name) as h:
                shown = h.json(f"{KEEP}/state.json")["restore"]
                self.assertEqual((shown["n"], shown["m"]), (0, 2))
                lost = h.json(f"{shown['dir']}/lost-terminal.json")
                self.assertEqual([(a["pupil"], a["parameters"]["text"]) for a in lost], [("vega-star", "after the dump, one\tand a tab"), ("vega-star", "after the dump, two\nof two lines")])
                before = h.notes()
                self.assertTrue(h.note("after he was told"))  # one more than he was told: asked anew, and nothing is lost
                code, last, _ = h.run(*RESTORE)
                self.assertEqual((code, last["error"]["code"]), (1, "counts_changed"))
                self.assertEqual(h.notes(), sorted([*before, "after he was told"]))
                asked(h, "restore", "--dump", dump_of(h))
                well(h, "restore", "--word", WORDS["G"])
                self.assertEqual(h.notes(), [t for t in before if "after the dump" not in t])
                self.rests(h, 7, database, ["academy", "corpus", "postgres"])

    def test_the_terminal_reads_and_writes_all_through_the_evening(self):
        """M2: each reading is answered but in the swap, a writing is refused only between freeze and lift, and none is lost."""
        with self.host("rehearsed") as h:
            taken, ended = [], threading.Event()

            def terminal():
                n = 0
                while not ended.is_set():
                    n += 1
                    code, _, err = h.memory("remind", "open", f"m2-{n}", "--text", "invented", "--provenance", "planned")
                    taken.append((f"m2-{n}", code, json.loads(err)["error"]["code"] if code else ""))
            t = threading.Thread(target=terminal)
            t.start()
            try:
                well(h, *DATABASE)
            finally:
                ended.set()
                t.join()
            self.assertLessEqual({c for _, _, c in taken} - {""}, {"store_frozen", "backend_marker_invalid"}, taken)
            for name, code, _ in taken:
                self.assertEqual(h.memory("show", "reminder", name)[0] == 0, code == 0, name)


@unittest.skipIf(LACKS, "without the programs")
class RestoreDrill(Evening):
    """H5: after step 6, one real backup and the real restore-drill.sh on PostgreSQL (green, missing one action, and cut in half)."""

    def _drill_files(self, h):
        drill_sh = h.p(f"{LIFECYCLE}/scripts/restore-drill.sh")
        service_file = h.p(f"{LIFECYCLE}/deploy/ap-restore-drill-academy.service")
        backup_sh = h.p("/usr/local/lib/agent-platform/backup-store.sh")
        ap_pg = h.p(f"{LIFECYCLE}/scripts/ap-pg")
        secret_asc = h.p("/drill-key/secret.asc")
        for label, path in (
            ("restore-drill.sh (add to evening.pack under lifecycle/scripts/)", drill_sh),
            ("ap-restore-drill-academy.service (add to evening.pack under lifecycle/deploy/)", service_file),
            ("backup-store.sh", backup_sh),
            ("ap-pg", ap_pg),
            ("throwaway gpg secret key", secret_asc),
        ):
            self.assertTrue(os.path.isfile(path), f"missing {label}: {path}")
        self.assertEqual(pathlib.Path(backup_sh).read_bytes(), pathlib.Path(h.p(f"{LIFECYCLE}/scripts/backup-store.sh")).read_bytes())
        return drill_sh, service_file, backup_sh, ap_pg, secret_asc

    def _service_env(self, service_file):
        env = {}
        for line in pathlib.Path(service_file).read_text(encoding="utf-8").splitlines():
            if line.startswith("Environment="):
                key, _, value = line.removeprefix("Environment=").partition("=")
                env[key] = value
        return env

    def _live_counts(self, h):
        sql = (
            "SELECT 'heads', count(*) FROM academy_memory.heads "
            "UNION ALL SELECT 'history', count(*) FROM academy_memory.history "
            "UNION ALL SELECT 'action_log', count(*) FROM academy_memory.action_log;\n"
        )
        out = h.tool("docker", "exec", "-i", "--user", "postgres", "ap-pg", "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
                     "-A", "-t", "-F", "\t", "-U", "postgres", "-d", "academy", input=sql.encode()).decode()
        counts = {}
        for line in out.splitlines():
            cols = line.split("\t")
            if len(cols) == 2:
                counts[cols[0]] = int(cols[1])
        self.assertEqual(set(counts), {"heads", "history", "action_log"}, out)
        return counts

    def _prepare_drill(self, h):
        drill_sh, service_file, backup_sh, ap_pg, secret_asc = self._drill_files(h)
        bin_dir = pathlib.Path(h.p("/drill-bin"))
        bin_dir.mkdir(exist_ok=True)
        record_body = h.p("/drill-record.json")
        record_args = h.p("/drill-record.args.json")
        record_env = h.p("/drill-record.env.json")
        fake_ont = bin_dir / "ont"
        fake_ont.write_text(f"""#!/usr/bin/python3 -I
import json, os, sys
open({record_args!r}, "w").write(json.dumps(sys.argv[1:]))
open({record_env!r}, "w").write(json.dumps({{"ONT_ROLE": os.environ.get("ONT_ROLE"), "ONT_AGENT": os.environ.get("ONT_AGENT")}}))
open({record_body!r}, "w").write(sys.stdin.read())
print(json.dumps({{"status": "ok", "result": {{"outcome": "applied"}}}}))
""", encoding="utf-8")
        fake_ont.chmod(0o755)
        fake_gcloud = bin_dir / "gcloud"
        fake_gcloud.write_text(f"""#!/usr/bin/env bash
set -euo pipefail
[ "$1" = "secrets" ] && [ "$2" = "versions" ] && [ "$3" = "access" ] && [ "$4" = "latest" ] || exit 9
cat {secret_asc}
""", encoding="utf-8")
        fake_gcloud.chmod(0o755)

        real_rclone = shutil.which("rclone")
        path_prefix = [str(bin_dir)]
        extra_env = {}
        if real_rclone:
            (bin_dir / "rclone").symlink_to(real_rclone)
            conf = h.p("/drill-rclone.conf")
            pathlib.Path(conf).write_text(f"[invented]\ntype = alias\nremote = {h.p('/remote')}\n", encoding="utf-8")
            extra_env["RCLONE_CONFIG"] = conf
            rclone_kind = f"real ({real_rclone})"
        else:
            rclone_kind = "shim (evening_host.py)"
        base_path = ":".join(path_prefix + [h.env["PATH"]])
        ap_pg_bin = ap_pg
        if not os.access(ap_pg, os.X_OK):
            wrap = bin_dir / "ap-pg"
            wrap.write_text(f'#!/bin/sh\nexec python3 -I -B "{ap_pg}" "$@"\n', encoding="utf-8")
            wrap.chmod(0o755)
            ap_pg_bin = str(wrap)

        # Length 24 ("/dev/shm/drlshm.XXXXXXXX") yields a 54-char GNUPGHOME, avoiding GnuPG 2.4.8 bad lengths.
        shm_base = tempfile.mkdtemp(prefix="drlshm.", dir="/dev/shm")
        os.chmod(shm_base, 0o700)
        self.addCleanup(shutil.rmtree, shm_base, ignore_errors=True)
        host_shm_before = set(glob.glob("/dev/shm/ap-restore-drill.*"))

        # Run one real backup of the moved PostgreSQL store.
        backup_env = {
            "PATH": base_path,
            "HOME": h.p("/root"),
            "TZ": "UTC",
            "AP_BACKUP_CONFIG": h.p("/etc/agent-platform/backup-academy.json"),
            "AP_BACKUP_SERVICE": BACKUP,
            "AP_PG_DIR": h.p(PG_DIR),
            "RUNTIME_DIRECTORY": h.p(RUN_PG),
            "AP_PG_BIN": ap_pg_bin,
            **extra_env,
        }
        bp = subprocess.run(["/bin/bash", backup_sh, "--verify-restore"], env=backup_env, capture_output=True, text=True, timeout=180)
        self.assertEqual(bp.returncode, 0, f"backup failed ({rclone_kind}): out={bp.stdout} err={bp.stderr}")
        last = h.json("/var/lib/agent-platform/backup-academy/last.json")
        self.assertEqual((last["code"], last["remote"]), (None, "copied"), last)
        self.assertRegex(last["remote_name"], r"^pg-academy-\d{8}T\d{6}Z-[0-9a-f]{12}\.dump\.gpg$")

        svc = self._service_env(service_file)
        drill_env = {
            **svc,
            "PATH": base_path,
            "HOME": h.p("/root"),
            "AP_BACKUP_CONFIG": h.p("/etc/agent-platform/backup-academy.json"),
            "AP_DRILL_DOMAIN": svc["AP_DRILL_DOMAIN"],
            "AP_DRILL_RECORD_STORE": h.p(svc["AP_DRILL_RECORD_STORE"]),
            "AP_DRILL_SHM_BASE": shm_base,
            "AP_PG_DIR": h.p(PG_DIR),
            "RUNTIME_DIRECTORY": h.p(RUN_PG),
            "ONT_BIN": str(fake_ont),
            **extra_env,
        }
        # Do not pass AP_PG_BIN so restore-drill.sh invokes `python3 -I -B .../ap-pg` beside itself.
        return {
            "drill_sh": drill_sh,
            "drill_env": drill_env,
            "last": last,
            "shm_base": shm_base,
            "host_shm_before": host_shm_before,
            "record_body": record_body,
            "record_args": record_args,
            "record_env": record_env,
            "rclone_kind": rclone_kind,
            "remote_dir": pathlib.Path(h.p("/remote/backup")),
        }

    def _run_drill(self, ctx):
        for p in (ctx["record_body"], ctx["record_args"], ctx["record_env"]):
            pathlib.Path(p).unlink(missing_ok=True)
        proc = subprocess.run(["/bin/bash", ctx["drill_sh"]], env=ctx["drill_env"], capture_output=True, text=True, timeout=300)
        lines = [line for line in proc.stdout.splitlines() if line.strip()]
        self.assertEqual(len(lines), 1, f"expected one JSON line: rc={proc.returncode} out={proc.stdout} err={proc.stderr}")
        return proc, json.loads(lines[0])

    def _assert_clean(self, h, ctx):
        scratch = [n for n in h.databases() if n.startswith("rehearse")]
        self.assertEqual(scratch, [], f"scratch database left: {scratch}")
        self.assertEqual(glob.glob(f"{ctx['shm_base']}/ap-restore-drill.*"), [])
        self.assertEqual(set(glob.glob("/dev/shm/ap-restore-drill.*")) - ctx["host_shm_before"], set())

    def test_green_drill_matches_live_counts_and_cleans_up(self):
        with self.host("moved") as h:
            live = self._live_counts(h)
            ctx = self._prepare_drill(h)
            proc, summary = self._run_drill(ctx)
            self.assertEqual(proc.returncode, 0, f"{ctx['rclone_kind']}: out={proc.stdout} err={proc.stderr}")
            self.assertEqual((summary["status"], summary["code"], summary["integrity"]), ("ok", None, "ok"), summary)
            self.assertEqual(summary["remote_file"], ctx["last"]["remote_name"])
            self.assertIs(summary["local_sha_match"], True)
            self.assertIsNone(summary["local_counts"])
            self.assertIsNone(summary["archive_read"])
            self.assertIs(summary["eval_run_recorded"], True)
            self.assertEqual(summary["counts"], {"academy_memory": live})
            body = json.loads(pathlib.Path(ctx["record_body"]).read_text(encoding="utf-8"))
            self.assertEqual(body["action_type"], "record_eval_run")
            self.assertEqual(body["role"], "measure")
            self.assertEqual(body["parameters"]["suite"], "backup-restore-drill")
            self.assertEqual(body["parameters"]["target_model"], "academy_memory-postgresql")
            self.assertEqual((body["parameters"]["passed"], body["parameters"]["failed"], body["parameters"]["score_bps"]), (1, 0, 10000))
            self.assertEqual(json.loads(pathlib.Path(ctx["record_env"]).read_text(encoding="utf-8")), {"ONT_ROLE": None, "ONT_AGENT": None})
            self.assertEqual(json.loads(pathlib.Path(ctx["record_args"]).read_text(encoding="utf-8"))[:2], ["--store", ctx["drill_env"]["AP_DRILL_RECORD_STORE"]])
            self._assert_clean(h, ctx)

    def test_dump_lacking_one_action_is_caught_by_live_count_comparison(self):
        with self.host("moved") as h:
            dumped_counts = self._live_counts(h)
            ctx = self._prepare_drill(h)
            self.assertTrue(h.note("after the dump, missing from copy"), getattr(h, "refused", ""))
            live_after = self._live_counts(h)
            self.assertEqual(live_after["action_log"], dumped_counts["action_log"] + 1)

            # restore-drill.sh does not query the live database itself, so its exit code is 0;
            # the missing action is caught when the caller compares summary.counts against live DB counts.
            proc, summary = self._run_drill(ctx)
            self.assertEqual((proc.returncode, summary["status"], summary["remote_file"]), (0, "ok", ctx["last"]["remote_name"]),
                             f"out={proc.stdout} err={proc.stderr}")
            got = summary["counts"]["academy_memory"]
            self.assertEqual(got["action_log"], live_after["action_log"] - 1)
            self.assertNotEqual(got, live_after)
            self._assert_clean(h, ctx)

    def test_truncated_dumps_fail_red_and_clean_up(self):
        with self.host("moved") as h:
            ctx = self._prepare_drill(h)
            enc_path = ctx["remote_dir"] / ctx["last"]["remote_name"]
            full_enc = enc_path.read_bytes()

            with self.subTest("encrypted_dump_cut_in_half"):
                enc_path.write_bytes(full_enc[: len(full_enc) // 2])
                proc, summary = self._run_drill(ctx)
                self.assertNotEqual(proc.returncode, 0, proc.stdout + proc.stderr)
                self.assertEqual((summary["status"], summary["code"]), ("failed", "decrypt_failed"), summary)
                self.assertIn("restore-drill: gpg:", proc.stderr)
                self.assertIs(summary["eval_run_recorded"], True)
                body = json.loads(pathlib.Path(ctx["record_body"]).read_text(encoding="utf-8"))
                self.assertEqual((body["parameters"]["passed"], body["parameters"]["failed"], body["parameters"]["score_bps"]), (0, 1, 0))
                self._assert_clean(h, ctx)

            with self.subTest("plain_dump_cut_in_half_valid_sha"):
                enc_path.unlink()
                plain = pathlib.Path(ctx["last"]["backup"]).read_bytes()
                half = pathlib.Path(h.p("/tmp/half.dump"))
                half.write_bytes(plain[: len(plain) // 2])
                sha12 = hashlib.sha256(half.read_bytes()).hexdigest()[:12]
                bad_name = f"pg-academy-20991231T235959Z-{sha12}.dump.gpg"
                enc_home = h.p("/tmp/enc-half")
                os.makedirs(enc_home, mode=0o700, exist_ok=True)
                gp = subprocess.run(
                    ["gpg", "--batch", "--no-tty", "--quiet", "--encrypt",
                     "--recipient-file", h.p("/etc/agent-platform/recipient.gpg"),
                     "--output", str(ctx["remote_dir"] / bad_name), "--", str(half)],
                    env={"PATH": h.env["PATH"], "GNUPGHOME": enc_home},
                    capture_output=True, text=True, timeout=60,
                )
                self.assertEqual(gp.returncode, 0, gp.stderr)
                subprocess.run(["gpgconf", "--kill", "all"], env={"PATH": h.env["PATH"], "GNUPGHOME": enc_home}, capture_output=True, check=False)
                proc, summary = self._run_drill(ctx)
                self.assertNotEqual(proc.returncode, 0, proc.stdout + proc.stderr)
                self.assertEqual((summary["status"], summary["code"]), ("failed", "pg_restore_failed"), summary)
                self.assertIs(summary["eval_run_recorded"], True)
                body = json.loads(pathlib.Path(ctx["record_body"]).read_text(encoding="utf-8"))
                self.assertEqual((body["parameters"]["passed"], body["parameters"]["failed"], body["parameters"]["score_bps"]), (0, 1, 0))
                self._assert_clean(h, ctx)


@unittest.skipUnless(os.environ.get("GANG_A_LARGE"), "a measurement, only when asked for")
class Standstill(Evening):
    def test_how_long_writes_stand_still_in_steps_5_and_6(self):
        h = Host.new(large=True)
        self.addCleanup(h.gone)
        six = h.rows(h.p(LIVE))
        rehearsed(h)
        well(h, *DATABASE)
        trace, said = h.trace(), {"rows of version 6": six}

        def between(first, last, prog):
            """Seconds from the change `first` to the change `last`, and what ran for longer than half a second meanwhile."""
            a = next(i for i, (_, p, c) in enumerate(trace) if p == prog and re.search(first, c))
            b = next(i for i, (_, p, c) in enumerate(trace) if i > a and p == prog and re.search(last, c))
            ran = [(round(y[0] - x[0], 1), x[2][:60]) for x, y in zip(trace[a:b], trace[a + 1:b + 1]) if y[0] - x[0] > 0.5]
            return round(trace[b][0] - trace[a][0], 1), ran
        said["step 5, freeze to lift"] = between(rf"^rename {FREEZE}$", rf"^remove {FREEZE}$", GANG)
        said["its swap, no read either"] = between(SHUT, rf"^remove {MARKER}$", GANG)
        said["step 6, freeze to lift"] = between(rf"^rename {FREEZE}$", rf"^remove {FREEZE}$", MOVE)
        said["rows of version 7"] = h.tool("docker", "exec", "-i", "--user", "postgres", "ap-pg", "psql", "-X", "-q", "-At", "-U", "postgres", "-d", "academy", "-c",
                                           "SELECT type || ' ' || count(*) FROM academy_memory.heads GROUP BY type ORDER BY 1").decode().split("\n")
        print(json.dumps(said, indent=1), file=sys.stderr, flush=True)
        self.assertLess(said["step 5, freeze to lift"][0], 20 * 60)  # after that it lifts and stops
        self.rests(h, 7, True, ["academy", "corpus", "postgres"])


# ---- cut anywhere -----------------------------------------------------------------------------------------------------------------

class Cut:
    """One place: everything of the verb gets SIGKILL before the `nth` change that fits `what`, or `delay` seconds after it began."""

    def __init__(self, argv, start, prog, what, nth=1, delay=0.0):
        self.argv, self.start = argv, start
        self.cut = {"prog": prog, "what": what, "nth": nth, "delay": delay}

    def __str__(self):
        return f"{' '.join(self.argv[:3])} | {self.cut['prog']} | {self.cut['what']} {self.cut['nth']}{' +%gs' % self.cut['delay'] if self.cut['delay'] else ''}"


CUTS = [
    # step 2 and step 3, and their undos
    *(Cut(("again",), "rehearsed", *c) for c in ((GANG, r"deliver-host\.sh", 1, 0.1), (MOVE, r"^run ap-pg private-create"), (MOVE, "^run ap-academy-rehearse", 1, 1.0), (MOVE, "^run ap-academy-rehearse", 1, 2.0))),
    *(Cut(UNDO["database"], "rehearsed", *c) for c in ((MOVE, rf"^remove {FREEZE}$"), (MOVE, "^run docker exec psql", 2), (MOVE, r"^rename /usr/local/lib/agent-platform/backup-store\.sh$"))),
    # step 5, by the letters of the specification
    *(Cut(DATABASE, "rehearsed", GANG, *c) for c in (
        (f"^run systemctl stop {TIMER}",), (rf"^rename {FREEZE}$",), ("^run edu-academy-memory roster", 2), (f"^run systemctl start {BACKUP}", 1, 0.15), (r"copy/run\.ts make", 1, 0.7), (r"copy/run\.ts compare", 1, 0.2),
        (SHUT,), (rf"^remove {STORE}/academy_read\.sqlite$",), (LIVE_FILE,), (rf"^remove {MARKER}$",), ("^run ont describe", 2), (rf"^remove {FREEZE}$",), (f"^run systemctl start {BACKUP}", 2, 0.15), (f"^run systemctl start {TIMER}",))),
    # step 6
    *(Cut(DATABASE, "seven", *c) for c in (
        (MOVE, "^run ap-academy-rehearse", 1, 1.5), (MOVE, f"^run systemctl stop {TIMER}"), (MOVE, rf"^rename {FREEZE}$"), (MOVE, f"^run systemctl start {BACKUP}", 1, 0.15), (MOVE, "^run docker exec psql academy", 3),
        (MOVE, "^run ont-pg-corpus sync-and-bench"), (MOVE, "^run ont-pg-corpus sync-and-bench", 1, 0.1), (MOVE, "^run ont-pg-corpus sync-and-bench", 1, 0.4), (MOVE, SHUT), (MOVE, "^run ont fn sql_roster_overview", 1),
        (MOVE, rf"^remove {FREEZE}$"), (MOVE, "^run ont pg reconcile-indexes", 1, 0.05), (MOVE, f"^run systemctl start {BACKUP}", 2, 0.15), (MOVE, "^run ap-pg restore", 1, 0.2), (MOVE, "^run ap-pg scratch-drop"),
        (MOVE, f"^run systemctl start {TIMER}"), (GANG, "^run edu-academy-memory remind open"), (GANG, "^run edu-academy-memory remind close"))),
    # the undo of step 6, and that of step 5 with the database emptied first
    *(Cut(UNDO["move"], "written", MOVE, *c) for c in ((rf"^rename {FREEZE}$",), ("^run ont-pg-corpus export", 1, 0.05), (LIVE_FILE,), (rf"^remove {MARKER}$",), ("^run ont fn sql_roster_overview",), (rf"^remove {FREEZE}$",), (f"^run systemctl start {BACKUP}",))),
    *(Cut(UNDO["schema"], "seven", *c) for c in ((MOVE, "^run docker exec psql postgres", 3), (GANG, rf"^rename {FREEZE}$"), (GANG, SHUT), (GANG, LIVE_FILE), (GANG, rf"^remove {MARKER}$"), (GANG, rf"^rename {STORE}/academy_read\.sqlite$"), (GANG, rf"^remove {FREEZE}$"),
                                                 (GANG, f"^run systemctl start {BACKUP}", 1, 0.15))),
    # the two ways off the host
    *(Cut(("back",), "written", *c) for c in ((GANG, "^run ont-pg-corpus export", 1, 0.05), (GANG, r"copy/run\.ts back", 1, 0.1), (GANG, "^run edu-academy-memory remind open"), (MOVE, LIVE_FILE), (MOVE, rf"^remove {FREEZE}$"))),
    *(Cut(SIX, "counted for six", *c) for c in ((MOVE, LIVE_FILE), (MOVE, "^run docker exec psql postgres", 4), (GANG, rf"^rename {FREEZE}$"), (GANG, r"copy/run\.ts back", 2, 0.2), (GANG, SHUT), (GANG, LIVE_FILE), (GANG, rf"^remove {MARKER}$"), (GANG, rf"^remove {FREEZE}$"),
                                               (GANG, f"^run systemctl start {BACKUP}", 2, 0.15))),
    # restore: the letters (a) to (f), and three moments of the one transaction
    *(Cut(RESTORE, "counted", GANG, *c) for c in (("^run ap-pg restore", 1, 0.2), (rf"^rename {FREEZE}$",), ("^run ap-pg dump-private", 1, 0.1), ("^run docker exec pg_restore",), ("^run docker exec psql academy", 5), ("^run docker exec psql academy", 5, 0.05),
                                                  ("^run docker exec psql academy", 5, 0.12), ("^run docker exec psql academy", 6), (rf"^remove {FREEZE}$",), ("^run ap-pg scratch-drop", 2))),
    *(Cut(RESTORE, "counted on sqlite", GANG, *c) for c in ((SHUT,), (LIVE_FILE,), (rf"^remove {MARKER}$",), (rf"^remove {FREEZE}$",))),
]
END = {DATABASE: (7, True), UNDO["move"]: (7, False), UNDO["schema"]: (6, False), UNDO["database"]: (6, False), ("again",): (6, False), ("back",): (7, False), SIX: (6, False)}


@unittest.skipIf(LACKS, "without the programs")
class Killed(Evening):
    def the_state_of_the_table(self, h, place):
        """Within ten minutes a line by the terminal is taken; the store is a whole one, and nothing was moved by `heal`."""
        files = lambda: {n: os.stat(h.p(f"{STORE}/{n}")).st_ino for n in os.listdir(h.p(STORE)) if n.endswith(".sqlite")}  # noqa: E731
        before, marked = files(), h.there(MARKER) and h.json(MARKER) != {"backend": "closed"}
        for _ in range(12):  # what the cut verb left running in the container ends meanwhile
            healed = h.heal_comes()
            if healed is None or not h.there(FREEZE):
                break
            time.sleep(0.5)
        self.assertEqual((h.there(FREEZE), h.there(MARKER)), (False, marked), h.said)
        self.assertEqual(files(), before)
        self.assertEqual((TIMER in h.units()["active"], HEAL in h.units()["active"]), (True, False))
        self.assertEqual(sorted(os.listdir(h.p("/var/lib/docker"))), ["ap-pg.json"])
        o = h.json(f"{KEEP}/state.json").get("open")
        self.assertEqual(o is None, healed is not None and healed[0] == 0, (o, healed))
        return o

    def play(self, place, boot):
        with self.host(place.start) as h:
            argv = place.argv
            if argv == ("again",):  # steps 1 to 4 once more, with the database and the binaries of before
                for n in ("database", "release", "memory"):
                    well(h, *UNDO[n])
                argv = RELEASE
            real = [h.p(a[1:]) if a.startswith("@") else a for a in argv]
            code, _, _ = h.run(*real, cut={**place.cut, "boot": boot})
            self.assertTrue(h.there("/was-cut"), f"this place was not reached: {h.said[-600:]} {[c for _, p, c in h.trace() if p == place.cut['prog']][-60:]}")
            self.assertEqual(code, -9)
            if boot:
                h.boot()
            o = self.the_state_of_the_table(h, place)
            six_done = argv == UNDO["schema"] and h.version() == 6
            if argv == RESTORE:
                return self.restored(h, o)
            # His line in between. The undo of step 5 would refuse one on version 7, but for a reminder as step 6 itself writes it.
            text = "in between"
            if argv == UNDO["schema"] and not six_done:
                self.assertEqual(h.memory("remind", "open", "gang-a-20261224T200000Z", "--text", "in between", "--provenance", "planned")[0], 0)
                text = None
            else:
                self.assertTrue(h.note(text), getattr(h, "refused", ""))
            code, last, _ = h.run(*real)
            if code != 0 and last["error"]["code"] == "counts_changed":
                self.fail(h.said)
            self.assertEqual(code, 0, h.said[-1500:])
            version, database = END[place.argv]
            there = ["corpus", "postgres"] if argv in (UNDO["schema"], UNDO["database"], SIX) else ["academy", "corpus", "postgres"]
            if argv == ("back",) or argv == SIX:
                self.assertFalse(h.there("/etc/systemd/system/gang-a-heal.timer"))
            self.rests(h, version, database, there, [text] if text else [])

    def restored(self, h, o):
        """Again with the same word: the rows are those of the dump, whether the cut came before or after its COMMIT."""
        done = not any("after the dump" in t for t in h.notes())
        if done:
            self.assertTrue(h.note("after the dump had come back"))
        code, _, steps = h.run(*RESTORE)
        self.assertEqual(code, 0, h.said[-1500:])
        self.assertEqual([t for t in h.notes() if t.startswith("after")], ["after the dump had come back"] if done else [])
        self.rests(h, 7, h.on_postgresql(), ["academy", "corpus", "postgres"])

    def test_every_place(self):
        for n, place in enumerate(CUTS):
            if n % PARTS != PART - 1:
                continue
            # Every other place with a boot after it: then the server, its containers and the backup are cut as well.
            for boot in (bool((n // PARTS) % 2),) if PARTS > 1 or "GANG_A_PART" not in os.environ else (False, True):
                started = time.monotonic()
                with self.subTest(place=str(place), boot=boot):
                    self.play(place, boot)
                print(f"{n:3} {time.monotonic() - started:5.1f} s {'boot' if boot else 'kill'} {place}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    unittest.main()
