import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GATE_FILES = ROOT / "ci/gate-files.json"


class GateFilesTest(unittest.TestCase):
    def test_every_listed_path_exists(self):
        paths = json.loads(GATE_FILES.read_text(encoding="utf-8"))["paths"]
        self.assertTrue(paths)
        for pattern in paths:
            if pattern.endswith("/**"):
                target = ROOT / pattern[:-3]
                self.assertTrue(target.is_dir() and any(target.rglob("*")), pattern)
            else:
                self.assertTrue((ROOT / pattern).is_file(), pattern)


if __name__ == "__main__":
    unittest.main()
