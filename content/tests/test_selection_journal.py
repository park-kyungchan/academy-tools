"""Tests of content/skills/academy-item-selection/scripts/selection_journal.py (design edu-decision-evidence v4, section 3).

Synthetic data only: invented lecture keys, invented names and invented request keys.
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1] / "skills" / "academy-item-selection" / "scripts" / "selection_journal.py"
REQ = "act-rq-" + "a" * 32
REQ2 = "act-rq-" + "b" * 32


def issue(key=900001, **kw):
    line = {"kind": "issue", "at": "2026-01-05T10:00:00Z", "lecture_key": key, "variant": "any", "code": "figure_mismatch",
            "detail": "the figure shows 5 apples, the stem says 4", "source": f"card obj {key}", "impact": "caveat"}
    line.update(kw)
    return line


def choice(slot=1, key=900001, at="2026-01-05T10:10:00Z", **kw):
    line = {"kind": "choice", "at": at, "slot": slot, "lecture_key": key, "variant": "obj", "alternatives": [900002],
            "reason": "two-step division with remainder", "request": REQ}
    line.update(kw)
    return line


def result(slot=1, at="2026-01-20T09:00:00Z", **kw):
    line = {"kind": "result", "at": at, "slot": slot, "paper": 7000001, "ordinal": 1, "correct": 7, "total": 9,
            "wrong_student_keys": [5001, 5002], "source": "paper 7000001", "observed_at": "2026-01-19T12:00:00Z"}
    line.update(kw)
    return line


def unit(key=900001, **kw):
    line = {"kind": "unit", "at": "2026-01-05T10:05:00Z", "lecture_key": key, "variant": "obj",
            "statement": "divides the total into equal groups", "data": "12 sweets, 3 bags (stem)", "logic": "division as sharing",
            "action": "writes 12 / 3 = 4", "security": "confuses grouping with sharing", "item_sources": [f"text {key}"],
            "theory_sources": ["no_corpus_support"]}
    line.update(kw)
    return line


def shown(slot=1, key=900001, **kw):
    line = {"kind": "shown", "at": "2026-02-01T09:00:00Z", "slot": slot, "lecture_key": key, "variant": "obj",
            "read_at": "2026-02-01T08:50:00Z", "examtext_key": 0}
    line.update(kw)
    return line


def write(plan="c" * 64, **kw):
    line = {"kind": "write", "at": "2026-02-01T10:00:00Z", "route": "exam_save", "plan": plan, "request": REQ,
            "approved_at": "2026-02-01T09:55:00Z", "readback": "confirmed"}
    line.update(kw)
    return line


class Journal(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def journal(self, lines, day="20260105", name="selection-monthly-2026-01-g3.jsonl", mode=0o600, raw=None):
        path = self.root / "days" / day / name
        path.parent.mkdir(parents=True, exist_ok=True)
        body = raw if raw is not None else "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in lines)
        path.write_text(body, encoding="utf-8")
        os.chmod(path, mode)
        return path

    def run_tool(self, *args):
        p = subprocess.run([sys.executable, "-I", str(TOOL), *map(str, args)], capture_output=True, text=True)
        return p.returncode, p.stdout, p.stderr

    def test_accepts_every_kind_and_reports_counts(self):
        path = self.journal([issue(), unit(), choice(), result()])
        code, out, err = self.run_tool("check", path)
        self.assertEqual((code, err), (0, ""))
        self.assertIn("issue 1 unit 1 choice 1 result 1; superseded choices 0", out)
        self.assertIn("slot 1: 900001 obj (line 3; results 1)", out)

    # Invariant 1: names, phones and e-mails are refused with the line number.
    def test_refuses_listed_name_phone_email_and_url(self):
        names = self.root / "names.txt"
        names.write_text("# synthetic\nKimtestname\n", encoding="utf-8")
        path = self.journal([issue(), issue(detail="Kimtestname found it"), issue(detail="call 010-1234-5678"),
                             issue(detail="mail x.y@example.org"), issue(detail="see https://lms.example/card")])
        code, _, err = self.run_tool("check", path, "--names", names)
        self.assertEqual(code, 1)
        for n, form in ((2, "a listed name"), (3, "a phone number"), (4, "an e-mail address"), (5, "a URL")):
            self.assertIn(f"refused line {n}: holds {form}", err)
        self.assertNotIn("refused line 1", err)
        self.assertNotIn("Kimtestname", err)

    def test_refuses_malformed_lines(self):
        cases = [
            ("[1, 2]", "not one JSON object"),
            ("{not json", "not one JSON object"),
            (json.dumps(issue(kind="memo")), "kind is not one of"),
            (json.dumps(issue(at="2026-01-05 10:00")), "at is missing"),
            (json.dumps({k: v for k, v in issue().items() if k != "impact"}), "issue: missing field impact"),
            (json.dumps(issue(detail="x" * 401)), "issue: field detail is out of its form or bound"),
            (json.dumps(issue(source="card 900001")), "issue: field source is out of its form or bound"),
            (json.dumps(issue(extra=1)), "issue: unknown field extra"),
            (json.dumps(choice(request="act-rq-123")), "choice: field request"),
            (json.dumps(choice(reason_unavailable=True)), "choice: exactly one of reason and reason_unavailable"),
            (json.dumps(result(correct=10)), "result: correct is more than total"),
            (json.dumps(unit(theory_sources=[])), "unit: field theory_sources"),
            ("", "empty line"),
        ]
        path = self.journal([], raw="".join(line + "\n" for line, _ in cases))
        code, _, err = self.run_tool("check", path)
        self.assertEqual(code, 1)
        for n, (_, why) in enumerate(cases, 1):
            self.assertIn(f"refused line {n}: {why}", err)

    def test_round1_findings(self):
        names = self.root / "names.txt"
        names.write_text("Kimtestname\n", encoding="utf-8")
        ok = json.dumps(issue())
        cases = [
            (json.dumps(issue(detail="call +82 10-0000-0000")), "holds a phone number"),
            (ok[:-1] + ', "detail": "Kimtestname"}', "a field appears twice"),
            (ok.replace('"detail": ', '"detail": "Kimtestname", "detail": ', 1), "a field appears twice"),
            (json.dumps(issue(Kimtestname="sample")), "holds a listed name"),
            (json.dumps(issue(kind=[])), "kind is not one of"),
            (json.dumps(issue(lecture_key="900001\n")), "issue: field lecture_key is out of its form or bound"),
            (json.dumps(issue(at="2026-02-30T25:00:00Z")), "at is missing"),
        ]
        path = self.journal([], raw="".join(line + "\n" for line, _ in cases))
        code, _, err = self.run_tool("check", path, "--names", names)
        self.assertEqual(code, 1)
        for n, (_, why) in enumerate(cases, 1):
            self.assertIn(f"refused line {n}: {why}", err)
        self.assertNotIn("Kimtestname", err)
        self.assertNotIn("Traceback", err)
        self.journal([], day="20260101", raw=json.dumps(issue(kind=[])) + "\n")
        self.journal([choice(slot=1, key=900002)], day="20260102")
        code, out, err = self.run_tool("find", 900002, "--days", self.root / "days")
        self.assertEqual(code, 0)
        self.assertIn("20260102/selection-monthly-2026-01-g3.jsonl:1 current", out)

    def test_round2_findings(self):
        ok = json.dumps(issue())
        cases = [
            (json.dumps(issue(detail="call 070-0000-0000")), "holds a phone number"),
            (json.dumps(issue(detail="call 02-000-0000")), "holds a phone number"),
            (json.dumps(issue(detail="call 0505-000-0000")), "holds a phone number"),
            (json.dumps(issue(variant=[])), "issue: field variant is out of its form or bound"),
            (json.dumps(issue(impact={})), "issue: field impact is out of its form or bound"),
            (json.dumps(choice(variant=[])), "choice: field variant is out of its form or bound"),
            (ok.replace('"the figure', '"\\ud800 the figure'), "holds a character that is not UTF-8"),
            (json.dumps({"kind": "choice", "at": "2026-01-05T11:00:00Z", "slot": 1, "request": REQ2, "withdrawn": True,
                         "lecture_key": 900002}), "choice: a withdrawal holds no lecture_key"),
        ]
        path = self.journal([], raw="".join(line + "\n" for line, _ in cases))
        code, _, err = self.run_tool("check", path)
        self.assertEqual(code, 1)
        self.assertNotIn("Traceback", err)
        for n, (_, why) in enumerate(cases, 1):
            self.assertIn(f"refused line {n}: {why}", err)
        self.journal([], day="20260101", raw="".join(line + "\n" for line, _ in cases))
        self.journal([choice(slot=1, key=900003)], day="20260102")
        code, out, err = self.run_tool("find", 900003, 900002, "--days", self.root / "days")
        self.assertEqual(code, 0)
        self.assertNotIn("Traceback", err)
        self.assertIn("20260102/selection-monthly-2026-01-g3.jsonl:1 current", out)
        self.assertIn("900002: none", out)

    def test_round3_findings(self):
        import unicodedata
        names = self.root / "names.txt"
        names.write_text("\uac00\uc0c1\uc5f0\uc2b5\n", encoding="utf-8")
        cases = [
            (json.dumps(issue(detail="call +1 202-555-0100")), "holds a phone number"),
            (json.dumps(issue(detail="call 010\u20130000\u20130000")), "holds a phone number"),
            (json.dumps(issue(detail="mail synthetic@example.\ud55c\uad6d")), "holds an e-mail address"),
            (json.dumps(issue(detail=unicodedata.normalize("NFD", "\uac00\uc0c1\uc5f0\uc2b5"))), "holds a listed name"),
        ]
        body = "".join(line + "\n" for line, _ in cases).encode() + b"\xff\n" + (json.dumps(choice(key=900001)) + "\n").encode()
        path = self.journal([], raw="")
        path.write_bytes(body)
        code, _, err = self.run_tool("check", path, "--names", names)
        self.assertEqual(code, 1)
        for n, (_, why) in enumerate(cases, 1):
            self.assertIn(f"refused line {n}: {why}", err)
        self.assertIn("refused line 5: not UTF-8", err)
        _, out, _ = self.run_tool("find", 900001, "--days", self.root / "days")
        self.assertIn(":6 current ", out)
        bad = self.root / "bad-names.txt"
        bad.write_bytes(b"\xff\n")
        code, _, err = self.run_tool("check", path, "--names", bad)
        self.assertEqual(code, 2)
        self.assertNotIn("Traceback", err)
        clean = self.journal([issue(detail="lecture 900001, paper 7000001, range 12-34, 2026-01-05")], day="20260109")
        self.assertEqual(self.run_tool("check", clean)[0], 0)

    def test_round4_findings(self):
        import random
        cases = [
            (json.dumps(issue(detail="\ucc38\uace0www.example.com/card")), "holds a URL"),
            (json.dumps(issue(detail="see www.example.com")), "holds a URL"),
            (json.dumps(issue(at="\u0662\u0660\u0662\u0666-01-05T10:00:00Z")), "at is missing"),
        ]
        path = self.journal([], raw="".join(line + "\n" for line, _ in cases))
        code, _, err = self.run_tool("check", path)
        self.assertEqual(code, 1)
        for n, (_, why) in enumerate(cases, 1):
            self.assertIn(f"refused line {n}: {why}", err)
        rng = random.Random(302)
        keys = ["act-rq-a4a774c164a7a0690432450b26b8dc1d", "act-rq-0123456789abcdef0123456789abcdef"]
        keys += ["act-rq-" + "".join(rng.choice("0123456789abcdef") for _ in range(32)) for _ in range(2000)]
        lines = [choice(slot=1, key=900001 + i % 2, request=k) for i, k in enumerate(keys)]
        path = self.journal(lines, day="20260107")
        code, out, err = self.run_tool("check", path)
        self.assertEqual((code, err), (0, ""))
        self.assertIn(f"choice {len(keys)} result 0; superseded choices {len(keys) - 1}", out)
        _, found, _ = self.run_tool("find", 900002, "--days", self.root / "days")
        self.assertIn(f":{len(keys)} current ", found)

    def test_result_around_a_withdrawal_is_stale(self):
        path = self.journal([choice(slot=1), result(slot=1), {"kind": "choice", "at": "2026-01-21T09:00:00Z", "slot": 1,
                                                               "request": REQ2, "withdrawn": True}, result(slot=1)])
        code, out, _ = self.run_tool("check", path)
        self.assertEqual(code, 0)
        self.assertIn("slot 1: withdrawn (line 3)", out)
        self.assertIn("stale result line 2", out)
        self.assertIn("stale result line 4", out)
        _, found, _ = self.run_tool("find", 900001, "--days", self.root / "days")
        self.assertIn(":1 superseded ", found)
        self.assertIn(":2 stale ", found)
        self.assertNotIn(":4 ", found)

    def test_refuses_a_journal_others_can_read(self):
        for mode in (0o644, 0o700):
            path = self.journal([issue()], mode=mode)
            code, _, err = self.run_tool("check", path)
            self.assertEqual(code, 1)
            self.assertIn(f"file mode is {mode:o}, not 600", err)

    # Invariant 2: nothing is lost by a correction.
    def test_choose_choose_again_withdraw(self):
        path = self.journal([choice(slot=1, key=900001), choice(slot=1, key=900002, request=REQ2),
                             choice(slot=2, key=900003), {"kind": "choice", "at": "2026-01-05T11:00:00Z", "slot": 2,
                                                          "request": REQ2, "withdrawn": True}])
        code, out, _ = self.run_tool("check", path)
        self.assertEqual(code, 0)
        self.assertIn("choice 4 result 0; superseded choices 2", out)
        self.assertIn("slot 1: 900002 obj (line 2; results 0)", out)
        self.assertIn("slot 2: withdrawn (line 4)", out)

    # Invariant 3: a result never attaches to a withdrawn or replaced choice.
    def test_result_before_a_new_choice_is_stale(self):
        path = self.journal([choice(slot=1, key=900001), result(slot=1), choice(slot=1, key=900002, request=REQ2), result(slot=3)])
        code, out, _ = self.run_tool("check", path)
        self.assertEqual(code, 0)
        self.assertIn("slot 1: 900002 obj (line 3; results 0)", out)
        self.assertIn("stale result line 2", out)
        self.assertIn("stale result line 4", out)
        _, found, _ = self.run_tool("find", 900001, "--days", self.root / "days")
        self.assertIn(":2 stale ", found)
        self.assertIn(":1 superseded ", found)

    # Invariant 4: find answers none for a key without lines and never mixes keys.
    def test_find_across_journals(self):
        self.journal([issue(key=900001), choice(slot=1, key=900001), result(slot=1)])
        self.journal([issue(key=900002, at="2026-02-01T08:00:00Z"), choice(slot=4, key=900001, at="2026-02-01T09:00:00Z")],
                     day="20260201", name="selection-clinic-feb.jsonl")
        code, out, _ = self.run_tool("find", 900001, 900009, "--days", self.root / "days")
        self.assertEqual(code, 0)
        lines = out.splitlines()
        self.assertEqual(lines[-1], "900009: none")
        hits = lines[:-1]
        self.assertEqual(len(hits), 4)
        self.assertTrue(all("900002" not in h.split(" ", 2)[-1].replace('"alternatives": [900002]', "") for h in hits))
        self.assertIn("20260201/selection-clinic-feb.jsonl:2 current", hits[-1])
        self.assertIn(":3 current ", "\n".join(hits))

    def session(self, lines, *args, read=True, **kw):
        keys = [x["lecture_key"] for x in lines if x["kind"] == "shown"]
        if read and keys:  # as find --journal writes it before the items are shown
            lines = [{"kind": "read", "at": "2026-02-01T08:50:00Z", "lecture_keys": keys}] + lines
        path = self.journal(lines, day="20260201", name="selection-clinic-feb.jsonl", **kw)
        return self.run_tool("session", path, "--days", self.root / "days", *args)

    # spec: specs/item-selection/journal.md#R1, #R2, #R5
    def test_session_counts_units_reads_and_cited_results(self):
        old = "20260105/selection-monthly-2026-01-g3.jsonl:"
        self.journal([unit(), choice(), result(), issue()])
        new = [unit(900002, theory_sources=["corpus/division.md:10-20"]),
               shown(cites=[old + "1", old + "2", old + "4"]), shown(key=900002), shown(asked=True),
               shown(slot=2, cites=[old + "1", old + "4"]), choice(at="2026-02-01T09:10:00Z"),
               issue(900002, found_by="agent", told_at="2026-02-01T09:00:00Z"), issue(900002, code="wrong_answer_key", found_by="teacher")]
        code, out, err = self.session(new)
        self.assertEqual((code, err), (0, ""))
        self.assertIn("slot 1: candidates 2, units 2 (corpus 1, reused 1), more evidence asked 1", out)
        self.assertIn("slot 2: candidates 1, units 1 (corpus 0, reused 1), more evidence asked 0", out)
        self.assertIn("proposed items 3, issue record read first 3", out)
        self.assertIn("issues 2: told to the teacher 1, found by the teacher 1, unknown 0", out)
        self.assertIn("earlier choices cited with their result 1", out)
        _, found, _ = self.run_tool("find", 900002, "--days", self.root / "days")
        self.assertNotIn('"kind": "shown"', found)
        # The earlier issue is not cited, a cite names no line, an old issue line lacks the new fields, a candidate has no unit.
        code, out, err = self.session([shown(cites=[old + "99"]), shown(key=900002), issue(900002), choice(slot=3)])
        self.assertEqual(code, 1)
        for gap in ("1 proposed items whose issue record was not read first", "1 cites that name no accepted line",
                    "1 issues without who found them or when the teacher was told", "2 compared candidates without a unit",
                    "1 chosen items without a shown line"):
            self.assertIn("gap: " + gap, err)
        self.assertIn("earlier choices cited with their result 0", out)
        code, _, err = self.session([], raw="")
        self.assertEqual(code, 1)
        self.assertIn("nothing was measured", err)
        code, _, err = self.session([], raw=json.dumps(shown(slot=9, key=900009)) + "\n" + '{"kind": "sho')
        self.assertEqual(code, 1)
        self.assertIn("gap: 1 refused lines", err)

    # spec: specs/item-selection/journal.md#R2
    def test_showing_an_item_again_does_not_hide_a_late_read(self):
        self.journal([issue()])
        late = {"read_at": "2026-02-01T09:05:00Z", "cites": ["20260105/selection-monthly-2026-01-g3.jsonl:1"]}
        code, out, err = self.session([shown(**late), shown(at="2026-02-01T09:20:00Z", asked=True, **late)])
        self.assertEqual(code, 1)
        self.assertIn("proposed items 1, issue record read first 0", out)
        self.assertIn("gap: 1 proposed items whose issue record was not read first", err)

    # spec: specs/item-selection/journal.md#R3
    def test_session_counts_split_set_items(self):
        whole = {"examtext_key": 77, "passage_shown": True, "set_keys": [900001, 900002]}
        pair = [shown(slot=1, **whole), shown(slot=2, key=900002, **whole)]
        paper = {"kind": "printed", "at": "2026-02-01T11:00:00Z", "paper": 7000001, "lecture_keys": [900001, 900002], "passages": [77]}
        code, out, err = self.session(pair + [paper])
        self.assertEqual((code, err), (0, ""))
        self.assertIn("set items shown 2, split or unknown 0; papers printed 1, their items split or unknown 0", out)
        unknown = {k: v for k, v in shown().items() if k != "examtext_key"}
        no_passage = {k: v for k, v in pair[0].items() if k != "passage_shown"}
        for lines in ([pair[0]], [no_passage, pair[1]], [unknown]):
            code, _, err = self.session(lines)
            self.assertEqual(code, 1)
            self.assertIn("gap: 1 items shown with a split or unknown set", err)
        for bad, n in ({**paper, "passages": []}, 2), ({**paper, "lecture_keys": [900001]}, 1), ({**paper, "lecture_keys": [900001, 900002, 900003]}, 1):
            code, _, err = self.session(pair + [bad])
            self.assertEqual(code, 1)
            self.assertIn(f"gap: {n} items printed with a split or unknown set", err)
        self.assertEqual(self.session(pair + [{**paper, "passages": []}, paper])[0], 0)

    # spec: specs/item-selection/journal.md#R4
    def test_session_counts_unapproved_unverified_and_foreign_writes(self):
        code, out, _ = self.session([shown()])
        self.assertEqual(code, 0)
        self.assertIn("writes: none recorded; attempt ledger not compared", out)
        self.assertEqual(self.session([shown(), write(readback="uncertain"), write()])[0], 0)
        for bad, gap in ((write(route="clinic_save"), "writes outside Monthly Exam and DailyRecord"),
                         (write(approved_at="2026-02-01T10:00:01Z"), "writes not approved before they were sent"),
                         (write(readback="uncertain"), "writes without a confirmed readback")):
            code, _, err = self.session([shown(), bad])
            self.assertEqual(code, 1)
            self.assertIn(f"gap: 1 {gap}", err)
        code, _, err = self.session([shown(), {k: v for k, v in write().items() if k != "request"}])
        self.assertEqual(code, 1)
        self.assertIn("gap: 1 refused lines", err)
        ledger = self.root / "attempts.jsonl"
        sent = {"kind": "attempt", "attemptId": "a1", "scopeKey": "exam-save:1", "reviewToken": "c" * 64, "day": "2026-02-01",
                "step": "write_dispatched", "state": "open"}
        done = {**sent, "step": "reconciled", "state": "persisted"}
        never = {**sent, "attemptId": "a2", "reviewToken": "d" * 64, "step": "reconciled", "state": "absent"}
        ledger.write_text("".join(json.dumps(x) + "\n" for x in (sent, done, never)), encoding="utf-8")
        code, out, err = self.session([shown(), write()], "--attempts", ledger)
        self.assertEqual((code, err), (0, ""))
        self.assertIn("writes 1: outside the two routes 0, unapproved 0, unverified 0; exam sends in no journal 0", out)
        code, _, err = self.session([shown()], "--attempts", ledger)
        self.assertEqual(code, 1)
        self.assertIn("gap: 1 exam sends of these days in no journal", err)
        ledger.write_text(json.dumps(sent) + "\n", encoding="utf-8")
        code, _, err = self.session([shown(), write()], "--attempts", ledger)
        self.assertEqual(code, 1)
        self.assertIn("gap: 1 writes without a confirmed readback", err)
        ledger.write_text('{"kind": "att', encoding="utf-8")
        code, _, err = self.session([shown(), write()], "--attempts", ledger)
        self.assertEqual(code, 2)
        self.assertNotIn("Traceback", err)

    # spec: specs/item-selection/journal.md#R5
    def test_result_from_the_teachers_marking(self):
        (self.root / "days" / "20260119").mkdir(parents=True)
        marked = {k: v for k, v in result(source="marking 20260119", request=REQ2).items() if k != "paper"}
        code, out, err = self.run_tool("check", self.journal([choice(), marked]))
        self.assertEqual((code, err), (0, ""))
        self.assertIn("slot 1: 900001 obj (line 1; results 1)", out)
        no_paper = {k: v for k, v in result().items() if k != "paper"}
        path = self.journal([{**marked, "total": 10}, {**marked, "wrong_student_keys": [5001, "5001"]}, no_paper,
                             issue(source="marking 20260119"), {k: v for k, v in marked.items() if k != "request"},
                             {**marked, "source": "marking 20260120"}, result(request=REQ2)])
        code, _, err = self.run_tool("check", path)
        self.assertEqual(code, 1)
        for n, why in ((1, "result: correct and wrong_student_keys do not add up to total"),
                       (2, "result: correct and wrong_student_keys do not add up to total"),
                       (3, "result: missing field paper"), (4, "issue: field source is out of its form or bound"),
                       (5, "result: request (where the teacher gave the marking) stands with a marking source, and only there"),
                       (6, "result: the day directory of its marking does not exist"),
                       (7, "result: request (where the teacher gave the marking) stands with a marking source, and only there")):
            self.assertIn(f"refused line {n}: {why}", err)

    # spec: specs/item-selection/journal.md#R2, #R6
    def test_find_logs_the_read_that_session_asks_for(self):
        self.journal([issue(900003)])
        cited = {"cites": ["20260105/selection-monthly-2026-01-g3.jsonl:1"]}
        days = self.root / "days"
        path = days / "20260201" / "selection-clinic-feb.jsonl"
        path.parent.mkdir()
        code, out, err = self.run_tool("find", 900001, 900002, "--days", days, "--journal", path)
        self.assertEqual((code, out, err), (0, "900001: none\n900002: none\n", ""))
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)

        def append(*lines):
            with open(path, "a", encoding="utf-8") as fh:
                fh.writelines(json.dumps(x) + "\n" for x in lines)
        append(shown(), shown(slot=2, key=900003, **cited))
        self.assertEqual(self.run_tool("find", 900003, "--days", days, "--journal", path)[0], 0)
        append(shown(slot=2, key=900003, asked=True, **cited), shown(slot=3, key=900004))
        # Read above its first shown line: 900001. Read below it: 900003. Never read: 900004.
        code, out, err = self.run_tool("session", path, "--days", days)
        self.assertEqual(code, 1)
        self.assertIn("proposed items 3, issue record read first 1", out)
        self.assertIn("gap: 2 proposed items whose issue record was not read first", err)
        code, out, _ = self.run_tool("check", path)
        self.assertEqual(code, 0)
        self.assertIn("shown 4 printed 0 write 0 read 2", out)
        self.assertNotIn('"kind": "read"', self.run_tool("find", 900001, "--days", days)[1])

    # spec: specs/item-selection/journal.md#R6
    def test_read_after_a_cut_line_and_of_many_keys(self):
        path = self.journal([], raw='{"kind": "iss')
        keys = [100000000000 + i for i in range(201)]
        self.assertEqual(self.run_tool("find", *keys, "--days", self.root / "days", "--journal", path)[0], 0)
        code, out, err = self.run_tool("check", path)
        self.assertEqual((code, err), (1, "refused line 1: not one JSON object\n"))
        self.assertIn("read 2", out)

    # spec: specs/item-selection/journal.md#R6
    def test_read_is_logged_only_when_every_journal_was_read_and_the_lines_left(self):
        days = self.root / "days"
        path = self.journal([issue()])
        before = path.read_bytes()
        outside = self.root / "selection-clinic-x.jsonl"
        for other in (days / "20260105" / "notes.txt", outside, days / "20260106" / "selection-clinic-x.jsonl"):
            code, out, err = self.run_tool("find", 900001, "--days", days, "--journal", other)
            self.assertEqual((code, out), (2, ""))
            self.assertIn("not a selection journal", err)
            self.assertFalse(other.exists())
        reader, writer = os.pipe()
        os.close(reader)
        p = subprocess.run([sys.executable, "-I", str(TOOL), "find", "900001", "--days", str(days), "--journal", str(path)],
                           stdout=writer, stderr=subprocess.PIPE, text=True)
        os.close(writer)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("read not logged", p.stderr)
        (days / "20260106" / "selection-clinic-x.jsonl").mkdir(parents=True)
        code, out, err = self.run_tool("find", 900001, "--days", days, "--journal", path)
        self.assertEqual(code, 2)
        self.assertIn("figure_mismatch", out)
        self.assertIn("read not logged: a journal was unreadable", err)
        self.assertEqual(path.read_bytes(), before)

    # spec: specs/item-selection/journal.md#R2
    def test_a_corrected_issue_line_counts_once_and_a_miss_stays(self):
        told = {"found_by": "agent", "told_at": "2026-02-01T09:00:00Z"}
        code, out, err = self.session([shown(), issue(), issue(told_in=REQ, **told), issue(900002, found_by="teacher"), issue(900002, **told)])
        self.assertEqual((code, err), (0, ""))
        self.assertIn("issues 2: told to the teacher 1, found by the teacher 1, unknown 0; told with the request named 1", out)

    # spec: specs/item-selection/journal.md#R1
    def test_an_alternative_that_was_never_recorded_as_shown_is_a_gap(self):
        code, _, err = self.session([shown(), choice(alternatives=[900001, 900005])])
        self.assertEqual(code, 1)
        self.assertIn("gap: 1 alternatives of a choice without a shown line", err)

    # spec: specs/item-selection/journal.md#R2, #R6
    def test_refuses_a_malformed_read_line_and_request_of_an_issue(self):
        cases = [(issue(told_in="yesterday"), "issue: field told_in"),
                 ({"kind": "read", "at": "2026-01-05T10:00:00Z", "lecture_keys": []}, "read: field lecture_keys")]
        code, _, err = self.run_tool("check", self.journal([line for line, _ in cases]))
        self.assertEqual(code, 1)
        for n, (_, why) in enumerate(cases, 1):
            self.assertIn(f"refused line {n}: {why} is out of its form or bound", err)

    # spec: specs/item-selection/journal.md#R5
    def test_a_corrected_marking_replaces_the_line_of_its_day_and_can_be_cited(self):
        for day in ("20260119", "20260120"):
            (self.root / "days" / day).mkdir(parents=True)
        first = result(source="marking 20260119", request=REQ2)
        path = self.journal([choice(), first, {**first, "source": "marking 20260120"},
                             {**first, "at": "2026-02-03T09:00:00Z", "correct": 8, "wrong_student_keys": [5001]}])
        code, out, err = self.run_tool("check", path)
        self.assertEqual((code, err), (0, ""))
        self.assertIn("slot 1: 900001 obj (line 1; results 2)", out)
        self.assertNotIn("stale", out)
        _, found, _ = self.run_tool("find", 900001, "--days", self.root / "days")
        for tag in (":2 replaced ", ":3 current ", ":4 current "):
            self.assertIn(tag, found)
        # The correction came after the later session showed the item: its cite still had a result.
        old = "20260105/selection-monthly-2026-01-g3.jsonl:1"
        code, out, err = self.session([shown(slot=5, key=900007, cites=[old])])
        self.assertEqual((code, err), (0, ""))
        self.assertIn(f"earlier choices cited with their result 1\ncited {old}: slot 1, 900001 obj\n", out)

    def test_usage(self):
        self.assertEqual(self.run_tool("find", "x", "--days", self.root)[0], 2)
        self.assertEqual(self.run_tool("check")[0], 2)
        self.assertEqual(self.run_tool("check", self.root / "absent.jsonl")[0], 2)


if __name__ == "__main__":
    unittest.main()
