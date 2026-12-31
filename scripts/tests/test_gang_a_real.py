"""scripts/gang-a-install with the REAL engine and the REAL copy tool, over the invented class of modules/gang-a/copy/invented.

What the stand-ins of scratch_host.py answer is a reading of the real programs; here the script meets the programs themselves, and the
stand-ins are held to them. It needs `ont` and `bun` on PATH, as `ap check` gives them on the PC, and the packages of modules/gang-a,
which it takes from bun's own cache and from no network; elsewhere it is skipped and says what is missing. Everything lies below one scratch root, and no store of a host is opened."""
import contextlib
import json
import os
import pathlib
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from scratch_host import EVENING, KEEP, LIVE, NEIGHBOUR, REPO, STORE, Bed, Programs, load, of_the_engine  # noqa: E402

MODULE = REPO / "modules" / "gang-a"
LACKS = [n for n in ("ont", "bun") if shutil.which(n) is None]
if not LACKS and not (MODULE / "node_modules" / "zod").is_dir() and subprocess.run(
        ["bun", "install", "--frozen-lockfile", "--ignore-scripts", "--offline"], cwd=MODULE, capture_output=True, check=False).returncode != 0:
    LACKS = ["the packages of modules/gang-a in bun's cache"]
WORD, NAME = "act-rq-" + "a" * 32, "academy_memory.sqlite"
SIDE = ("-wal", "-shm", "-journal")
WRITE = """import { writeAll } from "%s"; writeAll(process.argv[2]);"""


def plain_mode(source, to):
    """The same store as a file of the older journal mode, as the script made its copies until H1C."""
    shutil.copyfile(source, to)
    with contextlib.closing(sqlite3.connect(to)) as c:
        c.execute("PRAGMA journal_mode=DELETE")


@unittest.skipIf(LACKS, f"not here: {', '.join(LACKS)} (run it through `ap check`)")
class RealEngine(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = tempfile.mkdtemp(prefix="gang-a-real-")
        cls.addClassCleanup(shutil.rmtree, cls.root, True)
        cls.script = load()
        cls.script.ROOT, cls.script.HERE = cls.root, str(REPO / "scripts" / "gang-a-install")
        for d in (STORE, f"{KEEP}/tmp", f"{KEEP}/kept", "/usr/local/bin", "/proc", "/from", "/etc"):
            os.makedirs(cls.p(d))
        for n in ("ont", "bun"):
            os.symlink(shutil.which(n), cls.p(f"/usr/local/bin/{n}"))
        os.symlink("/usr/bin", cls.p("/usr/bin"))
        me = cls.me = cls.script.Install()
        me.state = {"open": {"run": "20261224T133000Z", "verb": "test", "key": "", "step": "x", "at": EVENING, "scratch": []}}
        # The one thing that is not as on the host: the invented class has a book and a day of its own.
        me.copy_tool_of_checkout = lambda *argv, may=(0,): me.copy_run(str(MODULE / "copy" / "invented" / "run.ts"), argv, may)
        me.copy_tool = me.copy_tool_of_checkout
        me.repo = str(REPO)
        me.git = lambda *argv: "1" * 40
        writer = pathlib.Path(cls.root, "write.ts")
        writer.write_text(WRITE % (MODULE / "copy" / "invented" / "sources.ts"))
        status, _, err = me.call("bun", "--no-env-file", str(writer), cls.p("/from"))
        assert status == 0, err
        if os.path.isdir(cls.p("/from/days")) is False:
            os.rename(next(p for p in pathlib.Path(cls.root, "from").iterdir() if p.is_dir()), cls.p("/from/days"))
        cls.seven = me.make_seven("/from", f"{KEEP}/store-1", WORD)

    @classmethod
    def p(cls, path):
        return cls.root + path

    def ont(self, store, *argv):
        return self.me.call("ont", "--sql-store", self.p(store), *argv, stdin=b"{}")

    def a_store(self, name, file, how=shutil.copyfile):
        os.makedirs(self.p(name))
        how(self.p(file), self.p(f"{name}/{NAME}"))
        shutil.copyfile(self.p(f"{self.seven}/roles.json"), self.p(f"{name}/roles.json"))
        os.chmod(self.p(f"{name}/{NAME}"), 0o600)
        return name

    def test_the_engine_opens_the_scripts_copy_and_refuses_one_in_the_older_mode(self):
        old, new = self.a_store("/plain", f"{self.seven}/{NAME}", plain_mode), self.a_store("/made", f"{self.seven}/{NAME}")
        status, out, err = self.ont(old, "describe")
        self.assertEqual((status, self.script.refusal(out, err), of_the_engine(self.p(f"{old}/{NAME}"))), (1, "store_failure", False))
        for make in (lambda: self.me.settled_file(f"{old}/{NAME}"), lambda: self.me.copy_store(f"{self.seven}/{NAME}", f"{new}/{NAME}")):
            make()
        for store in (old, new):
            self.assertEqual(sorted(os.listdir(self.p(store))), [NAME, "roles.json"])
            self.assertEqual((self.me.version(store), isinstance(self.me.roster(store), list), of_the_engine(self.p(f"{store}/{NAME}"))), (7, True, True))

    def test_a_question_leaves_a_row_that_only_a_settled_copy_has(self):
        store = self.a_store("/asked", f"{self.seven}/{NAME}")
        before = self.script.contents_of(f"{store}/{NAME}")["fn_calls"][0]
        self.me.roster(store)
        self.me.settled_file(f"{store}/{NAME}")
        self.assertEqual(self.script.contents_of(f"{store}/{NAME}")["fn_calls"][0], before + 1)
        self.assertEqual(sorted(os.listdir(self.p(store))), [NAME, "roles.json"])

    def test_version_6_and_7_take_each_others_place_and_the_engine_reads_both(self):
        me, out = self.me, f"{KEEP}/six"
        said = me.write_back(self.seven, out, "--version-6")
        # Nothing happened since the copy: he would be asked about 0, and the Lead reads how much the copy made itself.
        self.assertEqual((said["left_since"], said["left"] > 0, said["differences"]), (0, True, 0))
        six = f"{out}/back/academy/{NAME}"
        me.copy_store(six, LIVE)
        shutil.copyfile(self.p(f"{self.seven}/roles.json"), self.p(f"{STORE}/roles.json"))
        self.assertEqual((me.version(), of_the_engine(self.p(LIVE))), (6, True))
        # The cache domain beside it, as on the host: the engine opens the two with version 6 and not with version 7.
        self.assertEqual(self.ont(STORE, "schema", "install", str(REPO / "ontology" / "academy-read.schema.json"))[0], 0)
        both, read = self.a_store("/both", f"{self.seven}/{NAME}"), f"{STORE}/{NEIGHBOUR}"
        shutil.copyfile(self.p(read), self.p(f"{both}/{NEIGHBOUR}"))
        bed = Bed.new()
        self.addCleanup(bed.gone)
        bed.write(LIVE, bed.read(LIVE))
        with bed.db(bed.p(LIVE)) as c:
            c.execute("INSERT INTO schema_installs VALUES(7, 'invented')")
        status, said, _ = self.ont(both, "describe")
        fake, says, _ = Programs(bed)(["ont", "--sql-store", bed.p(STORE), "describe"])
        self.assertEqual((status, self.script.last_json(said)["code"]), (2, "schema_violation"))
        self.assertEqual((fake, self.script.last_json(says)["code"]), (2, "schema_violation"))
        beside = []
        rename = self.script.rename

        def look(old, new):
            beside.append([f + s for f in (old, new) for s in SIDE if os.path.lexists(self.p(f + s))])
            self.assertTrue(of_the_engine(self.p(old)))
            rename(old, new)
        self.script.rename = look
        self.addCleanup(setattr, self.script, "rename", rename)
        for new, kept, version in ((f"{self.seven}/{NAME}", f"{KEEP}/kept/6.sqlite", 7), (six, f"{KEEP}/kept/7.sqlite", 6)):
            me.roster(os.path.dirname(new))  # the terminal looks at it before the swap, as step 5 does
            me.freeze()
            self.assertEqual(self.ont(STORE, "fn", "sql_roster_overview")[0], 0)
            me.copy_store(LIVE, kept)
            me.swap(new, kept)
            me.lift()
            self.assertEqual((me.version(), isinstance(me.roster(), list), me.on_postgresql()), (version, True, False))
            self.assertEqual(os.path.exists(self.p(read)), version == 6)
        self.assertEqual(beside, [[], []])

    def test_the_stand_in_speaks_as_the_copy_tool_does(self):
        out = f"{KEEP}/said"
        real = self.me.write_back(self.seven, out, "--version-6")
        bed = Bed.new()
        self.addCleanup(bed.gone)
        run = lambda *argv: Programs(bed)(["bun", "--no-env-file", "/x/copy/run.ts", *argv])  # noqa: E731
        bed.write("/in/academy_memory.sqlite", bed.read(LIVE))
        where = (f"--out={bed.p('/out')}", f"--pupils={bed.p('/pupils.json')}")
        self.assertEqual(run("make", f"--from={bed.p('/in')}", *where, f"--provenance={WORD}", f"--commit={'1' * 40}")[0], 0)
        code, said, _ = run("back", f"--store={bed.p('/out/sqlite')}", *where, "--since=1970-01-01T00:00:00Z", "--version-6")
        self.assertEqual((code, set(self.script.last_json(said))), (0, set(real)))
        for name in ("back/left.json", "back/differences.json"):
            self.assertEqual(set(bed.json(f"/out/{name}")), set(self.script.read_json(f"{out}/{name}")), name)
        self.assertLessEqual(set(bed.json("/out/back/left.json")["rows"][0]), set(self.script.read_json(f"{out}/back/left.json")["rows"][0]))
        self.assertTrue(of_the_engine(bed.p(f"/out/back/academy/{NAME}")) and of_the_engine(self.p(f"{out}/back/academy/{NAME}")))
        # Refusals: the same code, the same status, the same form.
        for fault in ((f"--store={{}}{STORE}",), ("--store={}/sqlite", "--since=yesterday")):
            for root, call, base in ((bed.root, run, "/out"), (self.root, lambda *a: self.me.call("bun", "--no-env-file", str(MODULE / "copy/invented/run.ts"), *a, env={"GANG_A_ROOT": self.root}), f"{KEEP}/store-1")):
                argv = [a.format(root + (base if "/sqlite" in a else "")) for a in fault]
                status, _, err = call("back", *argv, f"--out={root}{base}", f"--pupils={root}{base}/pupils.json", *(() if len(fault) > 1 else ("--since=1970-01-01T00:00:00Z",)))
                self.assertEqual((status, self.script.refusal(b"", err)), (2, "option_wrong" if len(fault) > 1 else "live_store_refused"), (root, err))

    def test_the_stand_in_refuses_as_the_engine_does(self):
        """Each kind of store that the script can meet, asked of both: the same status, and the same code to the script."""
        bed = Bed.new()
        self.addCleanup(bed.gone)
        bed.make_store("/seven", 7)
        made, schema = f"{self.seven}/{NAME}", str(MODULE / "contract/schema/academy-memory.v7.json")
        install = ("schema", "install", schema, "--accepted-by", WORD, "--source-commit", "1" * 40, "--source-repository")
        note = json.dumps({"domain": "academy_memory", "request_id": "a", "actions": [{"request_id": "1", "action_type": "close_reminder", "parameters": {}}]}).encode()
        for name, beside, asked, answer in (
                ("whole", {}, ("describe",), (0, "")), ("whole", {}, ("fn", "sql_roster_overview"), (0, "")),
                ("whole", {}, (*install, "academy-tools"), (2, "invalid_argument")),
                ("frozen", {"freeze.json": {"reason": "gang-a-install"}}, ("fn", "sql_roster_overview"), (0, "")),
                ("frozen", {}, (*install, "owner/name"), (2, "store_frozen")), ("frozen", {}, ("action", "batch"), (2, "store_frozen")),
                ("shut", {"backend.json": {"backend": "closed"}}, ("describe",), (2, "backend_marker_invalid")),
                ("no roles", {"roles.json": None}, ("describe",), (2, "role_not_admitted")), ("no roles", {}, ("fn", "sql_roster_overview"), (2, "role_not_admitted")),
                ("older mode", {NAME: plain_mode}, ("describe",), (1, "store_failure")), ("older mode", {}, ("fn", "sql_roster_overview"), (1, "store_failure")),
                ("cut short", {NAME: lambda source, to: (shutil.copyfile(source, to), os.truncate(to, 200))}, ("describe",), (1, "store_failure")),
                ("a link", {NAME: os.symlink}, ("describe",), (2, "store_path_is_symlink")),
                ("no file", {NAME: None}, ("describe",), (0, "")), ("no file", {}, ("fn", "sql_roster_overview"), (2, "unknown_function")),
                ("nowhere", None, ("describe",), (2, "store_not_found"))):
            store = f"/{name.replace(' ', '-')}"
            for path, source in ((self.p, self.p(made)), (bed.p, bed.p(f"/seven/{NAME}"))):
                if beside is None or os.path.exists(path(store)):
                    continue
                os.makedirs(path(store))
                roles = json.dumps({"principals": {f"uid:{os.getuid()}": ["academy"], "uid:0": ["academy"]}})
                for file, value in {NAME: shutil.copyfile, "roles.json": json.loads(roles), **beside}.items():
                    if callable(value):
                        value(source, path(f"{store}/{file}"))
                    elif value is not None:
                        pathlib.Path(path(f"{store}/{file}")).write_text(json.dumps(value))
            given = note if asked[0] == "action" else b"{}"
            with self.subTest(store=name, asked=asked[:2]):
                status, out, err = self.me.call("ont", "--sql-store", self.p(store), *asked, stdin=given)
                self.assertEqual((status, "" if status == 0 else self.script.refusal(out, err)), answer, (out[:300], err[:300]))
                if asked[0] != "action":  # the stand-in writes through World.apply
                    status, out, err = Programs(bed)(["ont", "--sql-store", bed.p(store), *asked], given)
                    self.assertEqual((status, "" if status == 0 else self.script.refusal(out, err)), answer, "the stand-in")


if __name__ == "__main__":
    unittest.main()
