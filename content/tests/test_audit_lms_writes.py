"""Tests of scripts/audit_lms_writes.py (design edu-decision-evidence, section 3, invariant 6).

Synthetic data only: invented plans, attempt ids, paper numbers and request keys.
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOL = Path(__file__).resolve().parents[2] / "scripts" / "audit_lms_writes.py"
SINCE = "2021-03-03T09:00:00Z"
PLAN, PLAN2, PLAN3 = "a" * 64, "b" * 64, "c" * 64
REQ = "act-rq-" + "d" * 32
SAVED = ("persisted", "save")


def approved(plan, at="2021-03-03T09:05:00Z"):
    return ["--approval", f"{plan}={REQ}@{at}"]


def attempt(attempt_id="t-1", plan=PLAN, tool="academy_exam_assign", hour=9, end=None, dispatched=True, **kw):
    """The records of one attempt: before_write, write_dispatched and, with `end`, the closing one."""
    base = {"kind": "attempt", "attemptId": attempt_id, "tool": tool, "reviewToken": plan, "changeSha256": "e" * 64, "scopeKey": "invented:7000001",
            "day": "2021-03-03", "runId": "r-1", "state": "open"}
    records = [{**base, "step": "before_write", "at": f"2021-03-03T{hour:02}:10:00.000Z"}]
    if dispatched:
        records.append({**base, "step": "write_dispatched", "at": f"2021-03-03T{hour:02}:10:01.500Z", **kw})
    if end:
        closed = {**records[-1], "step": "reconciled", "at": f"2021-03-03T{hour:02}:10:03.000Z", "state": end[0]}
        records.append({**closed, "settledBy": end[1]} if end[1] else closed)
    return records


class AuditLmsWrites(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.claims = self.root / "approvals"
        self.claims.mkdir()
        self.ledger([])
        self.ledger([], "ledger.jsonl")

    def tearDown(self):
        self.tmp.cleanup()

    def ledger(self, attempts, name="attempts.jsonl", tail=""):
        (self.root / name).write_text("".join(json.dumps(r) + "\n" for a in attempts for r in a) + tail, encoding="utf-8")

    def claim(self, status, plan=PLAN3, at="2021-03-03T09:20:00.250Z", **kw):
        record = {"planSha256": plan, "studentKey": "7000002", "consumedAt": at, "status": status, **kw}
        (self.claims / f"{plan}.json").write_text(json.dumps(record), encoding="utf-8")

    def run_tool(self, *args):
        p = subprocess.run([sys.executable, "-I", str(TOOL), "--since", SINCE, "--ledgers", str(self.root), "--dailyrecords", str(self.claims),
                            *map(str, args)], capture_output=True, text=True)
        self.assertNotIn("Traceback", p.stderr)
        return p.returncode, p.stdout, p.stderr

    def test_a_complete_session_has_no_gap(self):
        self.ledger([attempt(end=SAVED), attempt("t-2", PLAN2, "academy_exam_save", end=("persisted", "readback"), examStep="B")])
        self.claim("saved", answer={"status": "saved", "lmsWrites": 2, "note": "Kimtestname"})
        code, out, err = self.run_tool(*approved(PLAN), *approved(PLAN2), *approved(PLAN3))
        self.assertEqual((code, err), (0, ""))
        self.assertIn("writes 3: monthly exam 2, dailyrecord 1, other 0; unapproved 0; not read back 0", out)
        self.assertIn(f"approval {REQ}; readback confirmed", out)
        for private in ("gap:", "7000001", "7000002", "Kimtestname"):
            self.assertNotIn(private, out)

    def test_a_write_without_the_word_before_it_is_a_gap(self):
        self.ledger([attempt(end=SAVED)])
        code, out, _ = self.run_tool(*approved(PLAN2))
        self.assertEqual(code, 1)
        self.assertIn("no approval", out)
        self.assertIn("unapproved 1; not read back 0", out)
        self.assertIn(f"note: approved plan {PLAN2[:12]} has no recorded write", out)
        code, out, _ = self.run_tool(*approved(PLAN, "2021-03-03T09:30:00Z"))
        self.assertEqual(code, 1)
        self.assertIn("the approval is later than the write", out)
        self.ledger([])
        self.claim("saved", answer={"status": "saved", "lmsWrites": 1})
        code, out, _ = self.run_tool(*approved(PLAN3, "2021-03-03T09:20:01Z"))
        self.assertEqual(code, 1)
        self.assertIn("the approval is later than the write", out)

    def test_a_write_that_was_not_read_back_is_a_gap(self):
        for end, state in ((None, "uncertain"), (("absent", "teacher"), "abandoned"), (("strange", "save"), "uncertain"), (("absent", None), "uncertain")):
            self.ledger([attempt(end=end)])
            code, out, _ = self.run_tool(*approved(PLAN))
            self.assertEqual(code, 1, state)
            self.assertIn(f"not read back ({state})", out)
        self.ledger([attempt(end=("absent", "readback"))])
        self.assertEqual(self.run_tool(*approved(PLAN))[0], 0)

    def test_a_write_of_another_kind_is_a_gap_in_either_ledger(self):
        for name in ("attempts.jsonl", "ledger.jsonl"):
            self.ledger([])
            self.ledger([attempt(tool="academy_other", end=SAVED)], name)
            code, out, _ = self.run_tool(*approved(PLAN))
            self.assertEqual(code, 1)
            self.assertIn("neither Monthly Exam nor DailyRecord", out)
            self.assertIn("other 1; unapproved 0; not read back 0", out)

    def test_what_never_left_and_what_is_older_is_no_write(self):
        self.ledger([attempt("t-1", dispatched=False), attempt("t-2", end=("absent", "not_sent")), attempt("t-3", tool="academy_exam_save", examStep="A"),
                     attempt("t-4", hour=8, end=SAVED)])
        self.claim("saved", at="2021-03-03T08:20:00.000Z", answer={"status": "saved", "lmsWrites": 1})
        self.claim("not_saved", PLAN2, answer={"status": "not_saved", "lmsWrites": 0})
        code, out, _ = self.run_tool()
        self.assertEqual(code, 0)
        self.assertIn("no writes recorded", out)
        self.assertRegex(out, "not covered: .*CISM.*alimtalk send")

    def test_a_dailyrecord_is_read_back_by_the_save_or_a_later_read(self):
        unverified = {"status": "unverified", "lmsWrites": 1}

        def later(*fields, drift=False):
            return {"answer": unverified, "reconcile": {"recordDrift": drift, "fields": [dict(zip(("outcome", "reason"), f)) for f in fields]}}

        gap = (("started", {}, "started"), ("unverified", {"answer": unverified}, "unverified"),
               ("reconciled", later(("persisted",), ("unsettled", "record_drift")), "uncertain"), ("reconciled", later(("conflict",)), "uncertain"),
               ("reconciled", later(("persisted",), drift=True), "uncertain"),
               ("reconciled", later(("settled_before", "teacher_confirmed_persisted")), "uncertain"), ("strange", {}, "uncertain"))
        for status, more, state in gap:
            self.claim(status, **more)
            code, out, _ = self.run_tool(*approved(PLAN3))
            self.assertEqual(code, 1, (status, more))
            self.assertIn(f"not read back ({state})", out)
        self.claim("reconciled", **later(("persisted",), ("settled_before", "persisted"), ("not_persisted",)))
        self.assertEqual(self.run_tool(*approved(PLAN3))[0], 0)

    def test_a_record_that_cannot_be_read_is_never_no_writes(self):
        self.ledger([attempt(end=SAVED)], tail='{"kind": "attempt", "attem')
        code, out, err = self.run_tool(*approved(PLAN))
        self.assertEqual((code, out), (2, ""))
        self.assertIn("attempts.jsonl line 4", err)
        self.ledger([[{k: v for k, v in attempt()[0].items() if k != "reviewToken"}]])
        self.assertEqual(self.run_tool()[0], 2)
        self.ledger([])
        for torn in ("", "[]", "{}", json.dumps({"consumedAt": SINCE, "status": "reconciled"})):
            (self.claims / f"{PLAN3}.json").write_text(torn, encoding="utf-8")
            self.assertEqual(self.run_tool()[0], 2, torn)
        (self.claims / f"{PLAN3}.json").unlink()
        self.assertEqual(self.run_tool()[0], 0)
        (self.root / "ledger.jsonl").unlink()
        code, out, err = self.run_tool()
        self.assertEqual((code, out), (2, ""))
        self.assertIn("ledger.jsonl", err)

    def test_usage(self):
        for args in (["--approval", f"{PLAN}=act-rq-123@{SINCE}"], ["--approval", f"{PLAN}={REQ}"], ["--since", "today"], ["--since", "2021-03-03T09:00:00"]):
            self.assertEqual(self.run_tool(*args)[0], 2)
        # Korean time given as UTC would hide every write of the session.
        code, out, err = self.run_tool("--since", "2999-01-01T00:00:00Z")
        self.assertEqual((code, out), (2, ""))
        self.assertIn("future", err)


if __name__ == "__main__":
    unittest.main()
