#!/usr/bin/env python3
"""List the LMS writes since a time, each with the teacher's request and its readback (design edu-decision-evidence, kept on the server; section 3, invariant 6).

Usage:
  audit_lms_writes.py --since <UTC second> [--approval <planSha256>=<act-rq key>@<UTC second>]...
--approval: the teacher's verified request (`ap request`) for one dry-run plan, and when it was given.
The writes and their readbacks come from the records edu-ops makes itself (specs/edu-ops/send-attempts.md, specs/edu-ops/dailyrecord-g3.md),
not from the session's word. Read only, 0 LMS requests; prints kinds, attempt ids, digests and request keys, never a pupil, a paper or a text.
Exit: 0 no gap, 1 a gap (each on a `gap:` line), 2 usage or a record that cannot be read.
"""
import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

LEDGER_DIR = "/var/lib/academy-gated-writes"
DAILYRECORD_DIR = "/var/lib/academy-read/edu-ops/edu-ops-dailyrecord/approvals"
APPROVAL = re.compile(r"([0-9a-f]{64})=(act-rq-[0-9a-f]{32})@([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)")
CLAIM = re.compile(r"([0-9a-f]{64})\.json")
EXAM_TOOLS = ("academy_exam_save", "academy_exam_pool", "academy_exam_assign")
EXAM, DAILYRECORD, OTHER = "monthly exam", "dailyrecord", "other"


class Unreadable(Exception):
    pass


def instant(v):
    at = datetime.fromisoformat(v.replace("Z", "+00:00"))
    if at.tzinfo is None:
        raise ValueError("no time zone")
    return at


def start(v):
    at = instant(v)
    if at > datetime.now(timezone.utc):
        raise argparse.ArgumentTypeError("lies in the future (the time is UTC)")
    return at


def approval(v):
    m = APPROVAL.fullmatch(v)
    if not m:
        raise ValueError("form")
    return m[1], m[2], instant(m[3])


def state_of(record):
    """`sendStateOf` of edu-ops attempt-ledger.ts. A state it does not know is uncertain here, so that it shows."""
    if record["state"] == "persisted":
        return "confirmed"
    if record["state"] == "absent":
        return {"teacher": "abandoned", "readback": "not_found"}.get(record.get("settledBy"), "not_sent")
    if record["state"] == "open" and (record["step"] == "before_write" or (record["step"] == "write_dispatched" and record.get("examStep") == "A")):
        return "not_sent"
    return "uncertain"


def attempts_in(path):
    """Attempt id -> its records in order; a line that cannot be read stops the audit, for it may be the only trace of a send."""
    attempts = {}
    with open(path, "rb") as fh:
        for n, raw in enumerate(fh, 1):
            try:
                record = json.loads(raw)
                if record["kind"] != "attempt":
                    continue
                if not all(isinstance(record[k], str) for k in ("attemptId", "tool", "reviewToken", "step", "state")):
                    raise ValueError("form")
                attempts.setdefault(record["attemptId"], []).append((instant(record["at"]), record))
            except (ValueError, KeyError, TypeError, AttributeError):
                raise Unreadable(f"{path} line {n}") from None
    return attempts


def sends_since(path, since):
    for attempt_id, records in attempts_in(path).items():
        last = records[-1][1]
        state = state_of(last)
        if state == "not_sent" and "settledBy" not in last and any(state_of(r) == "uncertain" for _, r in records):
            state = "uncertain"  # A clinic record closes as absent without saying what proved it.
        if state == "not_sent":
            continue
        sent = next((at for at, r in records if state_of(r) != "not_sent"), records[-1][0])
        if sent >= since:
            kind = EXAM if last["tool"] in EXAM_TOOLS else OTHER
            yield sent, kind, f"{last['tool']} {attempt_id}", last["reviewToken"], state, state in ("confirmed", "not_found")


def dailyrecord_state(record):
    """What edu-ops read back after one `dailyrecord apply`; None when it wrote nothing."""
    saved = record.get("answer") or {}
    if saved.get("status") == "saved":
        return "saved"
    if saved.get("lmsWrites") == 0:
        return None
    if record["status"] != "reconciled":
        return record["status"] if record["status"] in ("started", "unverified") else "uncertain"
    # Settled later by a read of the server; a field settled only by the teacher's word, or that holds another value, was not read back.
    read = record["reconcile"]
    settled = [f.get("reason") if f["outcome"] == "settled_before" else f["outcome"] for f in read["fields"]]
    if settled and read["recordDrift"] is False and all(o in ("persisted", "not_persisted") for o in settled):
        return "reconciled"
    return "uncertain"


def dailyrecords_since(root, since):
    for path in root.iterdir():
        m = CLAIM.fullmatch(path.name)
        if not m:
            continue
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
            # The claim is made before the first LMS request: an approval has to be older than it.
            at, state = instant(record["consumedAt"]), dailyrecord_state(record)
        except (ValueError, KeyError, TypeError, AttributeError):
            raise Unreadable(path) from None
        if at >= since and state is not None:
            yield at, DAILYRECORD, "dailyrecord apply", m[1], state, state in ("saved", "reconciled")


def audit(args):
    approvals = {}
    for sha, request, at in args.approval:
        if sha not in approvals or at < approvals[sha][1]:
            approvals[sha] = (request, at)
    writes = []
    for name in ("attempts.jsonl", "ledger.jsonl"):
        writes += sends_since(Path(args.ledgers) / name, args.since)
    writes += dailyrecords_since(Path(args.dailyrecords), args.since)
    writes.sort(key=lambda w: (w[0], w[2], w[3]))
    counts = {EXAM: 0, DAILYRECORD: 0, OTHER: 0}
    unapproved = unverified = 0
    for sent, kind, what, plan, state, read_back in writes:
        counts[kind] += 1
        request, given = approvals.get(plan, ("none", None))
        where = f"{what} plan {plan[:12]}"
        print(f"{sent.strftime('%Y-%m-%dT%H:%M:%SZ')} {kind}: {where}; approval {request}; readback {state}")
        if kind == OTHER:
            print(f"gap: {where}: neither Monthly Exam nor DailyRecord")
        if given is None or given > sent:
            unapproved += 1
            print(f"gap: {where}: " + ("no approval" if given is None else "the approval is later than the write"))
        if not read_back:
            unverified += 1
            print(f"gap: {where}: not read back ({state})")
    for sha in sorted(set(approvals) - {w[3] for w in writes}):
        print(f"note: approved plan {sha[:12]} has no recorded write since then")
    if writes:
        print(f"writes {len(writes)}: " + ", ".join(f"{k} {c}" for k, c in counts.items()) + f"; unapproved {unapproved}; not read back {unverified}")
    else:
        print("no writes recorded")
    print("not covered: CISM saves, alimtalk cancels, an alimtalk send while EDU_OPS_LEDGER_STORE_DIR is set, and writes made outside edu-ops")
    return 1 if counts[OTHER] or unapproved or unverified else 0


def main(argv):
    parser = argparse.ArgumentParser(description="List the LMS writes since a time, each with its approval and its readback. Read only.")
    parser.add_argument("--since", type=start, required=True, help="start of the session, UTC (YYYY-MM-DDTHH:MM:SSZ), not in the future")
    parser.add_argument("--approval", type=approval, action="append", default=[], help="<planSha256>=<act-rq key>@<UTC second>")
    parser.add_argument("--ledgers", default=LEDGER_DIR, help="directory of attempts.jsonl and ledger.jsonl")
    parser.add_argument("--dailyrecords", default=DAILYRECORD_DIR, help="directory of the claimed DailyRecord approvals")
    try:
        return audit(parser.parse_args(argv))
    except Unreadable as e:
        print(f"unreadable: {e}; nothing is said about the writes", file=sys.stderr)
    except OSError as e:
        print(f"unreadable: {e.filename}: {e.strerror}; nothing is said about the writes", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
