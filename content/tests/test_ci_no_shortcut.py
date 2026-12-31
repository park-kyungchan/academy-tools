# spec: specs/check.md#R22
import re
import unittest
from pathlib import Path

WORKFLOW = Path(__file__).resolve().parents[2] / ".github/workflows/rust.yml"


def code_lines():
    """The workflow without its comment lines."""
    lines = WORKFLOW.read_text(encoding="utf-8").splitlines()
    return [line for line in lines if not line.lstrip().startswith("#")]


class NoShortcutTest(unittest.TestCase):
    def test_no_job_reads_the_event_action(self):
        reads = [line.strip() for line in code_lines()
                 if re.search(r"EVENT_ACTION|github\.event\.action", line)]
        self.assertEqual(reads, [])

    def test_marking_ready_starts_the_run(self):
        found = re.search(r"^  pull_request:\n    types: \[([^\]]*)\]", "\n".join(code_lines()), re.M)
        self.assertIsNotNone(found)
        self.assertIn("ready_for_review", [t.strip() for t in found.group(1).split(",")])


if __name__ == "__main__":
    unittest.main()
