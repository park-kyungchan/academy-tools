"""What becomes active is on the disk before (specs/gang-a/install.md, "Needed of others").

A power loss just after a rename may leave the new name with an empty file behind it. So whatever a script renames onto the
name that is run must be synced directly before, with no write in between. The programs that write are logged by shims
that then do the real thing; nothing outside the scratch directory is touched, and no root is needed."""
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
WORKER = "modules/academy-workbench/tools/edu-ops"
LOGGED = ("sync", "mv", "cp", "ln", "install", "chmod")
STUB = '#!/bin/sh\n[ "$1" = --version ] && echo "NAME 0.0.0-VERSION"\n[ "$1" = --version ] || [ "$1" = roster ]\n'


class SyncBeforeRename(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.dir = pathlib.Path(scratch.name).resolve()
        self.log, self.shims = self.dir / "log", self.dir / "shims"
        self.shims.mkdir()
        for name in LOGGED:
            real = shutil.which(name)
            # Only root may give a file to root; the owner is not what is looked at here.
            strip = 'for a; do shift; case "$a" in -o|-g) skip=1;; *) [ -n "$skip" ] && skip= || set -- "$@" "$a";; esac; done\n'
            self.shim(name, f'echo "{name} $*" >>"{self.log}"\n{strip if name == "install" else ""}exec {real} "$@"\n')
        self.env = {**os.environ, "PATH": f"{self.shims}:{os.environ['PATH']}"}
        for name in ("BUN_INSTALL_CACHE_DIR", "CARGO_TARGET_DIR"):
            self.env.pop(name, None)

    def shim(self, name, body):
        (self.shims / name).write_text(f"#!/bin/sh\n{body}")
        (self.shims / name).chmod(0o755)

    def run_it(self, *argv, **env):
        self.log.write_text("")
        cp = subprocess.run([str(a) for a in argv], capture_output=True, text=True, timeout=60, env={**self.env, **env})
        self.assertEqual(cp.returncode, 0, cp.stderr)
        return self.log.read_text().splitlines()

    def synced_before(self, lines, active):
        """Each rename onto `active` comes directly after a sync that covers what is renamed."""
        renames = [i for i, line in enumerate(lines) if line.startswith("mv ") and line.endswith(f" {active}")]
        self.assertTrue(renames, (active, lines))
        for i in renames:
            self.assertTrue(i and lines[i - 1].startswith("sync "), (active, lines[max(0, i - 2):i + 1]))

    def binaries(self, version):
        for name in ("edu", "edu-academy-memory"):
            path = self.dir / "target" / "release" / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(STUB.replace("NAME", name).replace("VERSION", version))
            path.chmod(0o755)

    def test_each_binary_that_deliver_host_installs_takes_back_or_recovers(self):
        deliver, root = ROOT / "scripts" / "deliver-host.sh", self.dir / "bin"
        env = {"CARGO_TARGET_DIR": str(self.dir / "target")}
        for version in ("v1", "v2"):
            self.binaries(version)
            lines = self.run_it(deliver, "--root", root, "--no-build", **env)
            for name in ("edu", "edu-academy-memory"):
                self.synced_before(lines, root / name)
        (root / "edu").unlink()
        self.synced_before(self.run_it(deliver, "--root", root, "--no-build", **env), root / "edu")
        self.binaries("v3")
        self.run_it(deliver, "--root", root, "--no-build", **env)
        lines = self.run_it(deliver, "--root", root, "--undo")
        for name in ("edu", "edu-academy-memory"):
            self.synced_before(lines, root / name)

    def test_the_release_of_edu_ops_and_what_starts_it(self):
        repo, base, bins = self.dir / "repo", self.dir / "opt", self.dir / "bin"
        for path in (f"{WORKER}/scripts/install-worker.sh", "scripts/install-edu-ops.sh", "scripts/install-record.sh"):
            (repo / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(ROOT / path, repo / path)
        books = self.dir / "books"
        books.mkdir()
        for name, schema in (("textbook-structure.json", "academy.textbook-structure/2"), ("textbook-structure-lms.json", "academy.textbook-structure-lms/1")):
            (books / name).write_text(json.dumps({"schemaVersion": schema, "records": [{}]}) + "\n")
        (repo / "apps/academy/dc-gang-a/node_modules/jsdom").mkdir(parents=True)
        (repo / "apps/academy/dc-gang-a/node_modules/jsdom/index.js").write_text("invented\n")
        self.shim("id", "echo 0\n")
        self.shim("chown", "exit 0\n")
        self.shim("bun", 'for a; do [ "$last" = --outfile ] && echo invented >"$a"; last=$a; done; exit 0\n')
        git = ["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@example.invalid"]
        for argv in (["init", "-q"], ["add", "-A"], ["commit", "-qm", "invented"]):
            subprocess.run([*git, *argv], check=True, capture_output=True, env=self.env)
        env = {"EDU_OPS_WORKER_ALLOW_UNMERGED": "1", "EDU_OPS_WORKER_BASE": str(base), "EDU_OPS_BUN_BIN": str(self.shims / "bun"),
               "EDU_OPS_WORKER_STORE_DIR": str(self.dir / "store"), "EDU_OPS_FRONT_BIN": str(bins / "edu-ops"),
               "EDU_OPS_DRIVE_BIN_DIR": str(bins), "EDU_OPS_TEXTBOOK_DIR": str(books)}
        lines = self.run_it("bash", repo / WORKER / "scripts/install-worker.sh", **env)
        for active in (base / "current", bins / "edu-ops", bins / "academy-gdrive-upload", bins / "academy-paper-file"):
            self.synced_before(lines, active)
        self.assertEqual((base / "current" / "edu-ops.mjs").read_text(), "invented\n")


if __name__ == "__main__":
    unittest.main()
