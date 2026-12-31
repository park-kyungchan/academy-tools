"""Regression tests of scripts/check_private_data.py (synthetic repositories only)."""

import hashlib
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "check_private_data.py"
OLD = "m/private/old.json"


class PrivateDataCheck(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.git("init", "-q", "-b", "main")
        self.write("scripts/private-data-grandfathered.sha256", hashlib.sha256(OLD.encode()).hexdigest() + "\n")
        self.write(OLD, "{}")
        self.commit()
        self.git("commit", "-q", "--allow-empty", "-m", "e")

    def git(self, *args):
        subprocess.run(
            ["git", "-C", str(self.repo), "-c", "user.name=t", "-c", "user.email=t@example.invalid",
             "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", *args],
            check=True, capture_output=True,
        )

    def write(self, path, text):
        target = self.repo / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "c")

    def run_check(self):
        return subprocess.run([sys.executable, "-B", str(SCRIPT), str(self.repo)], capture_output=True, text=True)

    def test_grandfathered_and_other_files_pass(self):
        self.write("m/private/tool.ts", "text")
        self.write("m/privateer/new.json", "{}")
        self.write("m/public/new.json", "{}")
        self.commit()
        self.assertEqual(self.run_check().returncode, 0)

    def test_new_data_fails_without_printing_the_path(self):
        for path in ("m/private/a/new.csv", "private/x.tar.gz.part-001", "m/private/scan.PNG"):
            with self.subTest(path=path):
                self.write(path, "x")
                self.git("add", "-A")
                result = self.run_check()
                self.assertEqual(result.returncode, 1)
                self.assertNotIn(path, result.stdout + result.stderr)
                self.git("rm", "-q", "-f", path)

    def test_other_formats_and_private_directory_names_fail(self):
        endings = "xls xlsm ods hwp hwpx doc docx txt sqlite db rar 7z bz2 md html yaml xml sql sqlite3 json.bak zip.001 tar.xz".split()
        paths = [f"m/private/new.{e}" for e in endings] + ["m/private/no-ending", "private-students/a.csv", "m/lesson-private/a.csv",
                                                              "private_students/a.csv", "m/student-private-2026/a.pdf"]
        for path in paths:
            with self.subTest(path=path):
                self.write(path, "x")
                self.git("add", "-A")
                self.assertEqual(self.run_check().returncode, 1)
                self.git("rm", "-q", "-f", path)

    def merge_with_resolution(self, path):
        """A branch off origin/main whose merge of a side branch itself writes `path`."""
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.git("checkout", "-q", "-b", "side")
        self.write("side.md", "s")
        self.commit()
        self.git("checkout", "-q", "-b", "work", "main")
        self.write("work.md", "w")
        self.commit()
        self.git("merge", "-q", "--no-ff", "--no-commit", "side")
        self.write(path, "x")
        self.commit()

    def test_data_changed_inside_a_merge_resolution_fails(self):
        self.merge_with_resolution(OLD)
        self.assertEqual(self.run_check().returncode, 1)

    def test_data_added_by_a_merge_and_removed_later_fails(self):
        self.merge_with_resolution("m/private/merged.csv")
        self.git("rm", "-q", "m/private/merged.csv")
        self.commit()
        self.assertEqual(self.run_check().returncode, 1)

    def test_change_to_a_grandfathered_file_fails(self):
        self.write(OLD, '{"a": 1}')
        self.commit()
        self.assertEqual(self.run_check().returncode, 1)

    def test_data_added_then_removed_within_a_branch_fails(self):
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.write("m/private/new.pdf", "x")
        self.commit()
        self.git("rm", "-q", "m/private/new.pdf")
        self.commit()
        self.assertEqual(self.run_check().returncode, 1)

    def test_a_change_that_is_only_staged_fails(self):
        self.write(OLD, '{"a": 1}')
        self.git("add", "-A")
        self.write(OLD, "{}")
        self.assertEqual(self.run_check().returncode, 1)

    def test_deleting_a_grandfathered_file_passes(self):
        self.git("rm", "-q", OLD)
        self.commit()
        self.assertEqual(self.run_check().returncode, 0)

    def test_the_check_runner_and_ci_run_it(self):
        call = "python3 -B scripts/check_private_data.py"
        self.assertIn(call, (ROOT / "check").read_text())
        self.assertIn(call, (ROOT / ".github/workflows/rust.yml").read_text())


if __name__ == "__main__":
    unittest.main()
