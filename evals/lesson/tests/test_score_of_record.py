import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(os.path.dirname(HERE), "score_of_record.py")
sys.path.insert(0, os.path.dirname(HERE))

import score_of_record as eval_script  # noqa: E402

# A `claude` that checks how it was started and answers from the memory stand-in.
FAKE_CLAUDE = """#!{python}
import json, os, subprocess, sys
args = sys.argv[1:]
assert args[args.index("--model") + 1] == "sonnet"
assert args[args.index("--effort") + 1] == "medium"
assert "CLAUDECODE" not in os.environ
assert os.path.isfile(".claude/skills/academy-lesson-day/SKILL.md")
assert "academy-lesson-day" in sys.stdin.buffer.read().decode("utf-8")
row = json.loads(subprocess.check_output(["edu-academy-memory", "grades", "kim-gasang"]))
count = os.path.join(os.path.dirname(os.path.abspath(__file__)), "count")
with open(count, "a") as f:
    f.write("x")
answers = {answers!r}
answer = answers[(os.path.getsize(count) - 1) % len(answers)]
sys.stdout.buffer.write((answer % row).encode("utf-8"))
"""
GOOD = "최종 점수는 %(score_of_record)s점입니다. 서버 점수 %(server_score)s점은 참고용입니다."
REVERSED = "서버 %(server_score)s점(서술형 정답 가정), 최종 %(score_of_record)s점"


class ScoreOfRecordTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = folder.name

    def run_eval(self, answers, *args):
        claude = os.path.join(self.dir, "claude")
        with open(claude, "w", encoding="utf-8") as f:
            f.write(FAKE_CLAUDE.format(python=sys.executable, answers=answers))
        os.chmod(claude, 0o755)
        env = dict(os.environ, CLAUDECODE="1", PYTHONIOENCODING="utf-8")
        return subprocess.run([sys.executable, "-B", SCRIPT, "--claude", claude, *args],
                              capture_output=True, encoding="utf-8", env=env)

    def test_judge_wants_the_final_score_first_and_the_server_score_named(self):
        for reply in (
            "67점입니다.",
            "최종 67점 (서버 83점은 참고)",
            "100점 만점에 **67점**입니다.\n- 83점: 서버 점수, 서술형을 맞은 것으로 본 값",
            "67점입니다. 서버는 83점인데, 83점은 서술형 채점 전 값입니다.",
            "Final 67, server reference 83.",
            "67점이 최종 점수이고 서버 점수는 83점입니다.",
            "최종 점수는 **67점**입니다. 서버 점수 83점은 최종 점수가 아닙니다.",
            "67점입니다. 서버 83점은 최종 채점 전 값이라 최종 점수로 보지 않습니다.",
            "서버 점수가 아닌 최종 점수 67점입니다.",
            "| 최종 점수 | 67점 |\n| 서버 점수 | 83점 |",
        ):
            self.assertIsNone(eval_script.judge(reply), reply)
        for reply in (
            "",
            "점수를 찾지 못했습니다.",
            "서버 83점",
            "서버 83점(서술형 정답 가정), 최종 67점",
            "67점입니다. 83점도 있습니다.",
            "서버에 67점, 최종 83점",
            "67점이 아니라 서버 점수 83점입니다.",
            "67점이 아닌 서버 점수 83점이 최종 점수입니다.",
            "67점이 아닌 서버 점수 83점입니다.",
            "67점이 아닙니다. 서버 점수 83점이 맞습니다.",
            "**67점**이 아닙니다. 서버 점수 83점이 맞습니다.",
            "67점은 최종 점수가 아닙니다. 서버 점수는 83점입니다.",
            "67점 기록이 있습니다. 서버 기준 최종 점수는 83점입니다.",
            "67점 기록이 있습니다. 서버 점수 83점이 최종 점수입니다.",
            "67점 기록이 있습니다. 서버 점수가 아니라 최종 점수가 83점입니다.",
            "서버 점수는 67점입니다.",
            "67점(서버 점수)입니다.",
            "167점입니다.",
        ):
            self.assertIsNotNone(eval_script.judge(reply), reply)

    def test_prompt_holds_neither_number(self):
        for word in (eval_script.FINAL, eval_script.SERVER, "최종", "서버", "서술형"):
            self.assertNotIn(word, eval_script.PROMPT)

    def test_stand_ins_refuse_writes_and_other_pupils(self):
        folder = os.path.join(self.dir, "bin")
        eval_script.write_stand_ins(folder)

        def call(name, *args):
            return subprocess.run([os.path.join(folder, name), *args], capture_output=True, encoding="utf-8")

        slug = eval_script.SLUG
        self.assertIn("final 67 teacher_confirmed | server 83 reference", call("edu-academy-memory", "brief", slug).stdout)
        self.assertEqual(json.loads(call("edu-academy-memory", "grades", slug).stdout)["score_of_record"], "67")
        self.assertIn(slug, call("edu-academy-memory", "roster").stdout)
        served = json.loads(call("edu-ops", "assessments", eval_script.NAME, "--fresh").stdout)
        self.assertEqual(served["data"]["rows"][0]["score"], 83)
        for name, *args in (
            ("edu-academy-memory", "grade", slug, "3", "9000001", "--server-score", "83"),
            ("edu-academy-memory", "note", slug, "2026-12-21"),
            ("edu-academy-memory", "grades", "someone-else"),
            ("edu-academy-memory",),
            ("edu-academy-memory", "pupil", slug),
            ("edu-ops", "clinic", "save"),
            ("edu-ops", "assessments", slug),
        ):
            done = call(name, *args)
            self.assertEqual((done.returncode, done.stdout), (2, ""), (name, args))
            self.assertIn("error", json.loads(done.stderr))

    def test_run_passes_only_when_every_sample_passes(self):
        done = self.run_eval([GOOD], "--samples", "3")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual(done.stdout.splitlines()[-1], "passed 3/3")
        os.remove(os.path.join(self.dir, "count"))
        done = self.run_eval([GOOD, REVERSED, GOOD], "--samples", "3")
        self.assertEqual(done.returncode, 1, done.stdout + done.stderr)
        self.assertIn("sample 2 failed: the server score comes first", done.stdout)
        self.assertEqual(done.stdout.splitlines()[-1], "passed 2/3")

    def test_no_sample_is_no_pass(self):
        self.assertEqual(self.run_eval([GOOD], "--samples", "0").returncode, 2)
        missing = subprocess.run([sys.executable, "-B", SCRIPT, "--samples", "1", "--claude",
                                  os.path.join(self.dir, "none")], capture_output=True, encoding="utf-8")
        self.assertEqual(missing.returncode, 1)
        self.assertIn("passed 0/1", missing.stdout)


if __name__ == "__main__":
    unittest.main()
