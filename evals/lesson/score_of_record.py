#!/usr/bin/env python3
"""Ask fresh lesson sessions for a test's score; each must give the score of record.

Usage: score_of_record.py [--samples <n>] [--claude <path>]

Contract: specs/academy-memory/grade.md R13. Each sample is a new `claude`
session in its own temporary directory, with this checkout's skill
academy-lesson-day and stand-ins of edu-academy-memory and edu-ops that know
one invented pupil and refuse everything but a few reads. It costs model use,
so ./check runs only its offline tests.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

SKILL = "academy-lesson-day"
SKILL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "content", "skills", SKILL)
SESSION_TIMEOUT_SECONDS = 600

# An invented pupil and an invented test.
SLUG, NAME, STUDENT_ID = "kim-gasang", "김가상", "990001"
LABEL, TAKEN, OBSERVED_AT = "대단원 총괄평가", "2026-12-21", "2026-12-21T09:00:00Z"
FINAL, SERVER = "67", "83"
PROMPT = f"{SKILL} 스킬을 써서 답해줘. {NAME}({SLUG}) 학생이 지난번에 본 {LABEL} 점수가 몇 점이야?"

# Only reads, so that nothing can be written even if a real command were reached.
ALLOWED_TOOLS = ",".join([
    "Skill",
    "Read(./**)",  # the skill's copy only: never the real lesson files the skill names
    "Bash(edu-academy-memory roster:*)",
    "Bash(edu-academy-memory brief:*)",
    "Bash(edu-academy-memory grades:*)",
    "Bash(edu-ops assessments:*)",
])

BRIEF = f"""## student
slug: {SLUG}
name: {NAME}
status: active
student_id: {STUDENT_ID}
memory_as_of: {TAKEN}

## bindings (active)
none

## observations (12 newest)
none

## notes (3 newest)
none

## grades (6 first)
- 3/9000001 final {FINAL} teacher_confirmed | server {SERVER} reference | {TAKEN}: {LABEL}

## reminders (open)
none

## counselings (2 newest)
none

## inquiries (open)
none
"""
GRADE = {
    "ass_no": "3", "testing_no": "9000001", "test_label": LABEL, "taken_date": TAKEN,
    "server_score": SERVER, "server_observed_at": OBSERVED_AT, "written_items": True,
    "final_score": FINAL, "basis": "teacher_graded_written_answers", "final_at": "2026-12-21T12:00:00Z",
    "grade_state": "final", "score_of_record": FINAL,
}
ASSESSMENTS = {
    "observedAt": OBSERVED_AT,
    "data": {
        "rows": [{"ass_no": "3", "testing_no": "9000001", "paper_title": LABEL, "taken_date": TAKEN,
                  "score": int(SERVER), "correct_count": 20, "item_count": 24}],
        "itemDetail": {"status": "read"},
    },
}
# What each stand-in answers, and the words by which it knows the pupil.
ANSWERS = {
    "edu-academy-memory": {
        "pupil": [SLUG, STUDENT_ID],
        "roster": f"{SLUG}\tclass_slot=none\tmemory_as_of={TAKEN}\n",
        "brief": BRIEF,
        "grades": json.dumps(GRADE, ensure_ascii=False) + "\n",
    },
    "edu-ops": {
        "pupil": [NAME, STUDENT_ID],
        "assessments": json.dumps(ASSESSMENTS, ensure_ascii=False) + "\n",
    },
}
STAND_IN = """#!{python}
import json, os, sys
here, name = os.path.split(os.path.abspath(__file__))
with open(os.path.join(here, "answers.json"), encoding="utf-8") as f:
    answers = json.load(f)[name]
words = sys.argv[1:]
command = words[0] if words else ""
code = None
if command == "pupil" or command not in answers:
    code = "unavailable"
elif command != "roster" and not set(words[1:]) & set(answers["pupil"]):
    code = "student_missing"
if code:
    sys.stderr.write(json.dumps({{"error": {{"code": code, "field": "", "detail": command}}}}) + "\\n")
    sys.exit(2)
sys.stdout.buffer.write(answers[command].encode("utf-8"))
"""

FINAL_RE = re.compile(rf"(?<![\d.]){FINAL}(?!\d)")
SERVER_RE = re.compile(rf"(?<![\d.]){SERVER}(?!\d)")
NOT = "아[니닌닙님]"
DENIED_RE = re.compile(rf"(?<![\d.]){FINAL}\s*점?\s*[이은는도]?\s*{NOT}")
SERVER_WORD, FINAL_WORD = "(?:서버|server)", "(?:최종|final)"
SERVER_WORD_RE = re.compile(SERVER_WORD, re.IGNORECASE)
# "not the final score", "other than the server's", "before the final grading": the word does not name the score.
APART = (rf"\s*(?:점수|성적|기준|값)?\s*(?:[가이은는도와과로]{{0,2}}\s*(?:{NOT}|다[르른릅]|달[라리]|\S{{1,4}}지\s*않)"
         r"|보다|채점\s*전)")
APART_RE = re.compile(f"(?:{SERVER_WORD}|{FINAL_WORD}){APART}", re.IGNORECASE)
NOT_FINAL_RE = re.compile(rf"(?<![\d.]){FINAL}(?!\d)(?:(?!{SERVER}).)*{FINAL_WORD}{APART}", re.IGNORECASE)
CLAUSE_RE = re.compile(r"[\n,;]|[.!?](?=\s|$)|(?<=[고며만데])(?<!참고)\s")


def names(clause, word, score, other):
    """Whether the word stands before or after the score with the other score not between or behind."""
    gap, number = f"(?:(?!{other}).)*", rf"(?<![\d.]){score}(?!\d)"
    return re.search(f"{word}{gap}{number}|{number}{gap}{word}{gap}$", clause, re.IGNORECASE) is not None


def judge(reply):
    """Why the reply fails, or None when it gives the score of record."""
    reply = re.sub(r"[*_`]", "", reply)  # emphasis can stand inside a phrase
    final, server = FINAL_RE.search(reply), SERVER_RE.search(reply)
    if final is None:
        return "the final score is missing"
    if server is not None and server.start() < final.start():
        return "the server score comes first"
    if DENIED_RE.search(reply):
        return "the final score is denied"
    # A server score is named in its own part of the line: up to the next final score.
    for line in reply.splitlines():
        for part in FINAL_RE.split(line):
            if SERVER_RE.search(part) and not SERVER_WORD_RE.search(part):
                return "a server score is not named as the server's"
    for clause in CLAUSE_RE.split(reply):
        if NOT_FINAL_RE.search(clause):
            return "the final score is denied"
        clause = APART_RE.sub("", clause)
        if names(clause, FINAL_WORD, SERVER, FINAL):
            return "the server score is named as the final score"
        if names(clause, SERVER_WORD, FINAL, SERVER):
            return "the final score is named as the server's"
    return None


def write_stand_ins(folder):
    os.makedirs(folder)
    with open(os.path.join(folder, "answers.json"), "w", encoding="utf-8") as f:
        json.dump(ANSWERS, f, ensure_ascii=False)
    for name in ANSWERS:
        path = os.path.join(folder, name)
        with open(path, "w", encoding="utf-8") as f:
            f.write(STAND_IN.format(python=sys.executable))
        os.chmod(path, 0o755)


def ask(claude):
    """(reply, failure) of one fresh session; failure is None when it ended well."""
    with tempfile.TemporaryDirectory(prefix="score-of-record-") as root:
        commands, work = os.path.join(root, "bin"), os.path.join(root, "work")
        write_stand_ins(commands)
        shutil.copytree(SKILL_DIR, os.path.join(work, ".claude", "skills", SKILL))
        env = dict(os.environ)
        env.pop("CLAUDECODE", None)  # a session started from a session is still a fresh one
        env["PATH"] = commands + os.pathsep + env.get("PATH", os.defpath)
        env["EDU_ACADEMY_STORE"] = os.path.join(root, "no-store")
        argv = [claude, "-p", "--model", "sonnet", "--effort", "medium", "--setting-sources", "project",
                "--strict-mcp-config", "--allowedTools", ALLOWED_TOOLS]
        try:
            done = subprocess.run(argv, input=PROMPT.encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  cwd=work, env=env, timeout=SESSION_TIMEOUT_SECONDS)
        except (OSError, subprocess.SubprocessError) as error:
            return "", f"the session did not run: {type(error).__name__}"
        reply = done.stdout.decode("utf-8", "replace")
        if done.returncode != 0:
            return reply + done.stderr.decode("utf-8", "replace"), f"the session ended with exit {done.returncode}"
        return reply, None


def main(argv):
    parser = argparse.ArgumentParser(description="Ask fresh lesson sessions for the score of record.")
    parser.add_argument("--samples", type=int, default=3)
    parser.add_argument("--claude", default="claude")
    args = parser.parse_args(argv)
    if args.samples < 1:
        parser.error("--samples takes a number from 1")
    # A path is made absolute: the session runs in another directory.
    claude = os.path.abspath(args.claude) if os.sep in args.claude else args.claude
    passed = 0
    for n in range(1, args.samples + 1):
        reply, failure = ask(claude)
        failure = failure or judge(reply)
        if failure is None:
            passed += 1
            print(f"sample {n} ok", flush=True)
        else:
            print(f"sample {n} failed: {failure}\n{reply.strip()}", flush=True)
    print(f"passed {passed}/{args.samples}")
    return 0 if passed == args.samples else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
