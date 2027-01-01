#!/usr/bin/env python3
"""Check and search the selection journals of Academy item selection (skill academy-item-selection).

A journal is one append-only JSON-lines file a selection, kept in the private workspace (mode 0600):
  <days>/<YYYYMMDD>/selection-<kind>-<label>.jsonl
Usage:
  selection_journal.py check <journal> [--names <file>]
  selection_journal.py find <lecture_key>... --days <dir> [--journal <journal>]
  selection_journal.py session <journal> --days <dir> [--attempts <attempt ledger of edu-ops>]
Contract: specs/item-selection/journal.md (academy-tools).
This guards against mistakes, not against an adversary: every private path is an argument, none is named here.
Exit: 0 accepted, 1 a line or the file refused or a gap in a session (each on stderr), 2 usage or an unreadable file.
"""
import json
import os
import re
import stat
import sys
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

TEXT_MAX = 400
LINE_MAX = 4096
AT = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$")
KEY = re.compile(r"^[1-9][0-9]{0,11}$")
SLOT = re.compile(r"^[A-Za-z0-9_-]{1,20}$")
CODE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
REQUEST = re.compile(r"^act-rq-[0-9a-f]{32}$")
RANGE = r"[A-Za-z0-9._/-]+:[0-9]+-[0-9]+"
SOURCE = re.compile(r"^(?:(?:text|lectures) [1-9][0-9]{0,11}|card (?:obj|sbj|des) [1-9][0-9]{0,11}"
                    r"|paper [1-9][0-9]{0,11}|corpus " + RANGE + r")$")
THEORY = re.compile(r"^" + RANGE + r"$")
MARKING = re.compile(r"^marking [0-9]{8}$")
CITE = re.compile(r"^[0-9]{8}/selection-[^/\s:]{1,80}\.jsonl:[1-9][0-9]{0,5}$")
SHA = re.compile(r"^[0-9a-f]{64}$")
URL = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*://|(?<![A-Za-z0-9])www\.", re.I)
# Contact forms are searched only in the free-text fields: every other field has a closed form of its own
# (keys, typed sources, ranges, request keys), and a pattern there refused real request keys (review r4 of PR 302).
FREE_TEXT = {"detail", "statement", "data", "logic", "action", "security", "reason"}
SEP = r"[ .\-\u2010-\u2015\u2212]?"
PHONE = re.compile(r"(?<!\d)(?:\+\d{1,3}" + SEP + r"\(?\d{1,4}\)?(?:" + SEP + r"\d{2,4}){2,3}"
                   r"|\(?0\d{1,3}\)?" + SEP + r"\d{3,4}" + SEP + r"\d{4})(?!\d)")
EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@.\d]{2,}")
VARIANTS = {"obj", "sbj", "des", "any"}
IMPACTS = {"exclude", "caveat", "with_passage", "none"}
EXAM_ROUTES = {"exam_save", "exam_pool_save", "exam_assign"}
ROUTES = EXAM_ROUTES | {"dailyrecord"}
READ_KEYS_MAX = 200  # of 12 digits each: a read line stays under LINE_MAX
JOURNAL = re.compile(r"^selection-(?:monthly|clinic|homework)-[^/\s:]+\.jsonl$")


def utc_second(v):
    if not (isinstance(v, str) and AT.fullmatch(v)):
        return False
    try:
        datetime.strptime(v, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        return False
    return True


def no_duplicates(pairs):
    names = [k for k, _ in pairs]
    if len(names) != len(set(names)):
        raise ValueError("duplicate field")
    return dict(pairs)


def safe(ok, v):
    try:
        return bool(ok(v))
    except Exception:
        return False


def one_of(v, allowed):
    return isinstance(v, str) and v in allowed


def text(v, limit=TEXT_MAX):
    return isinstance(v, str) and 0 < len(v.encode()) <= limit


def key(v):
    return (isinstance(v, int) and not isinstance(v, bool) and v > 0 and KEY.fullmatch(str(v)) is not None) or (
        isinstance(v, str) and KEY.fullmatch(v) is not None)


def count(v):
    return isinstance(v, int) and not isinstance(v, bool) and v >= 0


def slot(v):
    return (count(v) and v > 0) or (isinstance(v, str) and SLOT.fullmatch(v) is not None)


def strings(v, lo, hi, ok):
    return isinstance(v, list) and lo <= len(v) <= hi and all(ok(x) for x in v)


def is_true(v):
    return v is True


def source(v):
    return isinstance(v, str) and SOURCE.fullmatch(v) is not None


def theory(v):
    return v == ["no_corpus_support"] or strings(v, 1, 4, lambda x: isinstance(x, str) and THEORY.fullmatch(x) is not None)


def marking(v):
    return isinstance(v, str) and MARKING.fullmatch(v) is not None


def cite(v):
    return isinstance(v, str) and CITE.fullmatch(v) is not None


# kind -> (required fields, optional fields); each field -> its test
FIELDS = {
    "issue": ({"lecture_key": key, "variant": lambda v: one_of(v, VARIANTS), "code": lambda v: isinstance(v, str) and CODE.fullmatch(v) is not None,
               "detail": text, "source": source, "impact": lambda v: one_of(v, IMPACTS)},
              {"found_by": lambda v: one_of(v, {"agent", "teacher"}), "told_at": utc_second,
               "told_in": lambda v: isinstance(v, str) and REQUEST.fullmatch(v) is not None}),
    "unit": ({"lecture_key": key, "variant": lambda v: one_of(v, VARIANTS), "statement": text, "data": text, "logic": text,
              "action": text, "security": text, "item_sources": lambda v: strings(v, 1, 4, source), "theory_sources": theory}, {}),
    "choice": ({"slot": slot, "request": lambda v: isinstance(v, str) and REQUEST.fullmatch(v) is not None},
               {"lecture_key": key, "variant": lambda v: one_of(v, VARIANTS | {"unknown"}), "alternatives": lambda v: strings(v, 0, 10, key),
                "reason": text, "reason_unavailable": is_true, "withdrawn": is_true}),
    "result": ({"slot": slot, "ordinal": lambda v: count(v) and v > 0, "correct": count, "total": lambda v: count(v) and v > 0,
                "wrong_student_keys": lambda v: strings(v, 0, 200, key), "source": lambda v: source(v) or marking(v),
                "observed_at": utc_second}, {"paper": key, "request": lambda v: isinstance(v, str) and REQUEST.fullmatch(v) is not None}),
    "shown": ({"slot": slot, "lecture_key": key, "variant": lambda v: one_of(v, VARIANTS), "read_at": utc_second},
              {"examtext_key": lambda v: count(v) or v == "0" or key(v), "passage_shown": is_true,
               "set_keys": lambda v: strings(v, 1, 20, key), "cites": lambda v: strings(v, 0, 40, cite), "asked": is_true}),
    "printed": ({"paper": key, "lecture_keys": lambda v: strings(v, 1, 100, key), "passages": lambda v: strings(v, 0, 50, key)}, {}),
    "write": ({"route": lambda v: isinstance(v, str) and CODE.fullmatch(v) is not None, "plan": lambda v: isinstance(v, str) and SHA.fullmatch(v) is not None,
               "request": lambda v: isinstance(v, str) and REQUEST.fullmatch(v) is not None, "approved_at": utc_second,
               "readback": lambda v: one_of(v, {"confirmed", "uncertain", "not_found"})}, {}),
    "read": ({"lecture_keys": lambda v: strings(v, 1, READ_KEYS_MAX, key)}, {}),  # written by find --journal only
}


def private_forms(v, names, free=False):
    """The first private form found: a listed name or a URL in any string (field names included);
    an e-mail address or a phone number in a string of a free-text field."""
    if isinstance(v, dict):
        for k, x in v.items():
            found = private_forms(k, names) or private_forms(x, names, free=k in FREE_TEXT)
            if found:
                return found
        return None
    if isinstance(v, list):
        for x in v:
            found = private_forms(x, names, free)
            if found:
                return found
        return None
    if not isinstance(v, str):
        return None
    v = unicodedata.normalize("NFKC", v)
    if any(n in v for n in names):
        return "a listed name"
    if URL.search(v):
        return "a URL"
    if free and EMAIL.search(v):
        return "an e-mail address"
    if free and PHONE.search(v):
        return "a phone number"
    return None


def refusal(raw, names):
    """Why the line is refused, or None with the parsed object; never raises."""
    try:
        return checked(raw, names)
    except Exception:  # a guard, not a parser of record: any surprise refuses the line instead of stopping the run
        return "unreadable line", None


ITEM_FIELDS = ("lecture_key", "variant", "alternatives", "reason", "reason_unavailable")


def checked(raw, names):
    if len(raw.encode()) > LINE_MAX:
        return f"longer than {LINE_MAX} bytes", None
    try:
        obj = json.loads(raw, object_pairs_hook=no_duplicates)
    except ValueError as e:
        return ("a field appears twice" if str(e) == "duplicate field" else "not one JSON object"), None
    if not isinstance(obj, dict):
        return "not one JSON object", None
    try:
        json.dumps(obj, ensure_ascii=False).encode("utf-8")
    except UnicodeEncodeError:
        return "holds a character that is not UTF-8 (a lone surrogate)", None
    found = private_forms(obj, names)
    if found:
        return f"holds {found}", None
    kind = obj.get("kind")
    if not isinstance(kind, str) or kind not in FIELDS:
        return f"kind is not one of {', '.join(FIELDS)}", None
    if not utc_second(obj.get("at")):
        return "at is missing or not a UTC second (YYYY-MM-DDTHH:MM:SSZ)", None
    required, optional = FIELDS[kind]
    for name in sorted(set(obj) - set(required) - set(optional) - {"kind", "at"}):
        return f"{kind}: unknown field {name}", None
    for name, ok in list(required.items()) + list(optional.items()):
        if name not in obj:
            if name in required:
                return f"{kind}: missing field {name}", None
        elif not safe(ok, obj[name]):
            return f"{kind}: field {name} is out of its form or bound", None
    if kind == "choice" and obj.get("withdrawn"):
        for name in ITEM_FIELDS:
            if name in obj:
                return f"choice: a withdrawal holds no {name}", None
    if kind == "choice" and not obj.get("withdrawn"):
        for name in ITEM_FIELDS[:3]:
            if name not in obj:
                return f"choice: missing field {name}", None
        if ("reason" in obj) == ("reason_unavailable" in obj):
            return "choice: exactly one of reason and reason_unavailable", None
    if kind == "result" and obj["correct"] > obj["total"]:
        return "result: correct is more than total", None
    if kind == "result" and not marking(obj["source"]) and "paper" not in obj:
        return "result: missing field paper", None
    if kind == "result" and marking(obj["source"]) != ("request" in obj):
        return "result: request (where the teacher gave the marking) stands with a marking source, and only there", None
    if kind == "result" and marking(obj["source"]) and obj["correct"] + len({str(k) for k in obj["wrong_student_keys"]}) != obj["total"]:
        return "result: correct and wrong_student_keys do not add up to total", None
    return None, obj


def read_journal(path, names=()):
    """(objects with line numbers, refusals); raises OSError when unreadable."""
    lines, refused = [], []
    days = Path(path).resolve().parent.parent
    with open(path, "rb") as fh:
        for n, data in enumerate(fh, 1):
            try:
                raw = data.decode("utf-8").rstrip("\n")
            except UnicodeDecodeError:
                refused.append((n, "not UTF-8"))
                continue
            if not raw.strip():
                refused.append((n, "empty line"))
                continue
            why, obj = refusal(raw, names)
            if not why and obj["kind"] == "result" and marking(obj["source"]) and not (days / obj["source"].split()[1]).is_dir():
                why = "result: the day directory of its marking does not exist"
            if why:
                refused.append((n, why))
            else:
                lines.append((n, obj))
    return lines, refused


def slot_state(lines):
    """Per slot: its last choice line; per result line: 'current', 'stale' or 'replaced' (a later line gives the
    same marking day of the same choice); the count of superseded choice lines."""
    last, result_state, attached, superseded = {}, {}, {}, 0
    for n, obj in lines:
        s = str(obj.get("slot")) if "slot" in obj else None
        if obj["kind"] == "choice":
            if s in last:
                superseded += 1
            last[s] = (n, obj)
        elif obj["kind"] == "result":
            attached[n] = last.get(s)
    by_n, newest = dict(lines), {}
    for n, choice in attached.items():
        s = None if choice is None else str(choice[1]["slot"])
        current = choice is not None and last[s][0] == choice[0] and not choice[1].get("withdrawn")
        result_state[n] = "current" if current else "stale"
        if current and marking(by_n[n]["source"]):
            before = newest.get((s, by_n[n]["source"]))
            if before:
                result_state[before] = "replaced"
            newest[s, by_n[n]["source"]] = n
    return last, result_state, attached, superseded


def cmd_check(path, names_path):
    names = []
    if names_path:
        try:
            names = [unicodedata.normalize("NFKC", w.strip()) for w in Path(names_path).read_text(encoding="utf-8").splitlines()
                     if w.strip() and not w.lstrip().startswith("#")]
        except (OSError, UnicodeDecodeError) as e:
            print(f"names file unreadable: {getattr(e, 'strerror', None) or 'not UTF-8'}", file=sys.stderr)
            return 2
    try:
        mode = os.stat(path).st_mode
        lines, refused = read_journal(path, names)
    except (OSError, UnicodeDecodeError) as e:
        print(f"journal unreadable: {getattr(e, 'strerror', None) or e}", file=sys.stderr)
        return 2
    if stat.S_IMODE(mode) != 0o600:
        refused.insert(0, (0, f"file mode is {stat.S_IMODE(mode):o}, not 600"))
    for n, why in refused:
        print(f"refused line {n}: {why}" if n else f"refused: {why}", file=sys.stderr)
    last, result_state, _, superseded = slot_state(lines)
    kinds = {k: sum(1 for _, o in lines if o["kind"] == k) for k in FIELDS}
    counts = [f"{k} {c}" for k, c in kinds.items()]
    print(" ".join(counts[:4]) + f"; superseded choices {superseded}; " + " ".join(counts[4:]))
    for s, (n, obj) in sorted(last.items(), key=lambda x: (len(x[0]), x[0])):
        if obj.get("withdrawn"):
            print(f"slot {s}: withdrawn (line {n})")
        else:
            res = [m for m, st in result_state.items() if st == "current" and str(dict(lines)[m]["slot"]) == s]
            print(f"slot {s}: {obj['lecture_key']} {obj['variant']} (line {n}; results {len(res)})")
    for m, st in sorted(result_state.items()):
        if st == "stale":
            print(f"stale result line {m}: before the last choice of its slot, after a withdrawal, or without a choice")
    return 1 if refused else 0


def log_read(path, keys):
    """Append the read of these keys in one write; a cut last line is closed first, so that it spoils only itself."""
    at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    body = "".join(json.dumps({"kind": "read", "at": at, "lecture_keys": [int(k) for k in keys[i:i + READ_KEYS_MAX]]}) + "\n"
                   for i in range(0, len(keys), READ_KEYS_MAX))
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_APPEND, 0o600)
    try:
        size = os.fstat(fd).st_size
        if size and os.pread(fd, 1, size - 1) != b"\n":
            body = "\n" + body
        os.write(fd, body.encode())
    finally:
        os.close(fd)


def cmd_find(keys, days, journal=None):
    root = Path(days)
    if not root.is_dir():
        print(f"days directory unreadable: {days}", file=sys.stderr)
        return 2
    if journal is not None:
        own = Path(journal).resolve()
        if not JOURNAL.fullmatch(own.name) or own.parent.parent != root.resolve() or not own.parent.is_dir():
            print("the journal is not a selection journal in a day directory under the days directory", file=sys.stderr)
            return 2
    hits, unread = {k: [] for k in keys}, False
    for path in sorted(root.glob("*/selection-*.jsonl")):
        try:
            lines, refused = read_journal(path)
        except (OSError, UnicodeDecodeError):
            print(f"skipped unreadable journal {path}", file=sys.stderr)
            unread = True
            continue
        for n, why in refused:
            print(f"skipped {path}:{n}: {why}", file=sys.stderr)
        last, result_state, attached, _ = slot_state(lines)
        for n, obj in lines:
            if obj["kind"] == "shown":  # says that an item was proposed, nothing about the item
                continue
            tag = ""
            if obj["kind"] == "result":
                choice = attached.get(n)
                k = None if choice is None else str(choice[1].get("lecture_key", ""))
                tag = result_state[n]
            else:
                k = str(obj.get("lecture_key", ""))
                if obj["kind"] == "choice":
                    tag = "current" if last[str(obj["slot"])][0] == n and not obj.get("withdrawn") else "superseded"
            if k in hits:
                hits[k].append((obj["at"], str(path), n, tag, obj))
    for k in keys:
        if not hits[k]:
            print(f"{k}: none")
        for at, path, n, tag, obj in sorted(hits[k]):
            print(f"{path}:{n}{' ' + tag if tag else ''} {json.dumps(obj, ensure_ascii=False, sort_keys=True)}")
    if journal is not None:
        if unread:
            print("read not logged: a journal was unreadable", file=sys.stderr)
            return 2
        try:
            sys.stdout.flush()  # the lines leave the process before their read is claimed
            log_read(own, keys)
        except OSError as e:
            print(f"read not logged: {e.strerror or e}", file=sys.stderr)
            return 2
    return 0


def exam_sends(path):
    """The latest record of every exam send that left, from the attempt ledger (specs/edu-ops/send-attempts.md)."""
    last = {}
    for raw in Path(path).read_text(encoding="utf-8").split("\n"):
        if raw.strip():
            o = json.loads(raw)
            last[o["attemptId"]] = o
    # Step A of a paper only lists items under a reserved number: a run that ended there sent nothing.
    return [o for o in last.values() if str(o.get("scopeKey", "")).startswith("exam-") and o["state"] != "absent" and o["step"] != "before_write"
            and not (o["step"] == "write_dispatched" and o.get("examStep") == "A")]


def cmd_session(path, days, attempts=None):
    """Counts what one selection recorded; a field that is absent is unknown and never counts as passed."""
    own = Path(path).resolve()
    ref = f"{own.parent.name}/{own.name}"
    try:
        books = {f"{p.parent.name}/{p.name}": read_journal(p) for p in sorted(Path(days).glob("*/selection-*.jsonl"))}
        sends = exam_sends(attempts) if attempts else []
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        print(f"a journal or the attempt ledger is unreadable: {getattr(e, 'strerror', None) or type(e).__name__}", file=sys.stderr)
        return 2
    if ref not in books or (Path(days) / ref).resolve() != own:
        print("the journal is not a selection journal under the days directory", file=sys.stderr)
        return 2
    lines, refused = books[ref]
    every = {f"{j}:{n}": o for j, (ls, _) in books.items() for n, o in ls}
    earlier = {c: o for c, o in every.items() if c.rpartition(":")[0] != ref}
    with_result = {}  # the place of a choice -> when its first current result was recorded
    for j, (ls, _) in books.items():
        _, state, attached, _ = slot_state(ls)
        for n, st in state.items():
            if st != "stale":  # a corrected result was there from its first line on
                with_result.setdefault(f"{j}:{attached[n][0]}", every[f"{j}:{n}"]["at"])

    # The last line of an item in a slot counts; its cites and the teacher's requests add up over all of them.
    shown, cites, asked = {}, {}, {}
    for o in (o for _, o in lines if o["kind"] == "shown"):
        s, k = str(o["slot"]), str(o["lecture_key"])
        shown[s, k] = o
        cites.setdefault((s, k), {}).update((c, o["at"]) for c in o.get("cites", []))
        asked[s] = asked.get(s, 0) + ("asked" in o)
    bare = 0
    for s in asked:
        keys = {k for t, k in shown if t == s}
        reused = {c for k in keys for c in cites[s, k] if c in earlier and earlier[c]["kind"] == "unit" and str(earlier[c]["lecture_key"]) in keys}
        units = [o for _, o in lines if o["kind"] == "unit" and str(o["lecture_key"]) in keys] + [earlier[c] for c in reused]
        corpus = sum(1 for o in units if o["theory_sources"] != ["no_corpus_support"])
        if len(keys) > 1:
            bare += len(keys - {str(o["lecture_key"]) for o in units})
        print(f"slot {s}: candidates {len(keys)}, units {len(units)} (corpus {corpus}, reused {len(reused)}), more evidence asked {asked[s]}")
    last, _, _, _ = slot_state(lines)
    unseen = sum(1 for s, (_, o) in last.items() if not o.get("withdrawn") and (s, str(o["lecture_key"])) not in shown)
    offered = sum(1 for s, (_, o) in last.items() for k in {str(k) for k in o.get("alternatives", [])} if (s, k) not in shown)
    dead = sum(1 for cs in cites.values() for c in cs if c not in every)

    # The first line of an item in a slot is its proposal: showing it again later never makes a late read an early one.
    # Its read is the line that find --journal wrote above it, not the word of the shown line alone.
    turns, reads, early = {}, set(), set()
    for _, o in lines:
        if o["kind"] == "read":
            reads.update(map(str, o["lecture_keys"]))
        elif o["kind"] == "shown":
            place = str(o["slot"]), str(o["lecture_key"])
            if place not in turns and place[1] in reads:
                early.add(place)
            turns.setdefault(place, []).append(o)
    unread = sum(1 for (s, k), ts in turns.items() if (s, k) not in early or min(t["read_at"] for t in ts) > ts[0]["at"] or any(
        e["kind"] == "issue" and str(e["lecture_key"]) == k and e["at"] <= ts[0]["at"] and c not in cites[s, k] for c, e in earlier.items()))
    print(f"proposed items {len(shown)}, issue record read first {len(shown) - unread}")
    # One issue is one key, variant and code. Its last line counts (a correction is a new line), but a miss stays a miss.
    issues, misses = {}, set()
    for o in (o for _, o in lines if o["kind"] == "issue"):
        name = str(o["lecture_key"]), o["variant"], o["code"]
        issues[name] = o
        if o.get("found_by") == "teacher":
            misses.add(name)
    told = [o for name, o in issues.items() if name not in misses and o.get("found_by") == "agent" and "told_at" in o]
    untold = len(issues) - len(misses) - len(told)
    print(f"issues {len(issues)}: told to the teacher {len(told)}, found by the teacher {len(misses)}, unknown {untold}; "
          f"told with the request named {sum(1 for o in told if 'told_in' in o)}")

    def passage(o):
        return "" if o is None else str(o.get("examtext_key", ""))

    in_set = {(k, passage(o)) for (_, k), o in shown.items()}
    split = sum(1 for o in shown.values() if passage(o) != "0" and not (
        passage(o) and o.get("passage_shown") and o.get("set_keys") and all((str(x), passage(o)) in in_set for x in o["set_keys"])))
    by_key = {k: o for (_, k), o in shown.items()}
    papers = {str(o["paper"]): o for _, o in lines if o["kind"] == "printed"}
    torn = 0
    for paper in papers.values():
        keys, passages = {str(k) for k in paper["lecture_keys"]}, {str(p) for p in paper["passages"]}
        for o in map(by_key.get, keys):
            if passage(o) != "0" and not (passage(o) in passages and o.get("set_keys") and all(str(x) in keys for x in o["set_keys"])):
                torn += 1
    print(f"set items shown {sum(1 for o in shown.values() if passage(o) not in ('', '0'))}, split or unknown {split}; "
          f"papers printed {len(papers)}, their items split or unknown {torn}")

    writes = {o["plan"]: o for _, o in lines if o["kind"] == "write"}
    outside = sum(1 for o in writes.values() if o["route"] not in ROUTES)
    unapproved = sum(1 for o in writes.values() if o["approved_at"] > o["at"])
    persisted = {o.get("reviewToken") for o in sends if o["state"] == "persisted"}
    unverified = sum(1 for p, o in writes.items() if o["readback"] != "confirmed" or (attempts and o["route"] in EXAM_ROUTES and p not in persisted))
    session_days = {own.parent.name} | {(datetime.strptime(o["at"], "%Y-%m-%dT%H:%M:%SZ") + timedelta(hours=9)).strftime("%Y%m%d")
                                        for _, o in lines if o["kind"] in ("shown", "choice", "write")}
    named = {o["plan"] for o in every.values() if o["kind"] == "write"}
    unlisted = sum(1 for o in sends if str(o.get("day", "")).replace("-", "") in session_days and o.get("reviewToken") not in named)
    print((f"writes {len(writes)}: outside the two routes {outside}, unapproved {unapproved}, unverified {unverified}" if writes else "writes: none recorded")
          + (f"; exam sends in no journal {unlisted}" if attempts else "; attempt ledger not compared"))
    cited = {c for cs in cites.values() for c, at in cs.items() if c in earlier and c in with_result and with_result[c] <= at}
    print(f"earlier choices cited with their result {len(cited)}")
    for c in sorted(cited):
        print(f"cited {c}: slot {earlier[c]['slot']}, {earlier[c]['lecture_key']} {earlier[c]['variant']}")

    gaps = [(n, why) for n, why in (
        (len(refused), "refused lines (run check)"),
        (int(not shown), "no shown line, so nothing was measured"),
        (unseen, "chosen items without a shown line"),
        (offered, "alternatives of a choice without a shown line"),
        (bare, "compared candidates without a unit"),
        (dead, "cites that name no accepted line"),
        (unread, "proposed items whose issue record was not read first"),
        (untold, "issues without who found them or when the teacher was told"),
        (split, "items shown with a split or unknown set"),
        (torn, "items printed with a split or unknown set"),
        (outside, "writes outside Monthly Exam and DailyRecord"),
        (unapproved, "writes not approved before they were sent"),
        (unverified, "writes without a confirmed readback"),
        (unlisted, "exam sends of these days in no journal")) if n]
    for n, why in gaps:
        print(f"gap: {n} {why}", file=sys.stderr)
    return 1 if gaps else 0


USAGE = ("usage: selection_journal.py check <journal> [--names <file>] | find <lecture_key>... --days <dir> [--journal <journal>]"
         " | session <journal> --days <dir> [--attempts <file>]")


def main(argv):
    if argv[:1] == ["check"] and (len(argv) == 2 or (len(argv) == 4 and argv[2] == "--names")):
        return cmd_check(argv[1], argv[3] if len(argv) == 4 else None)
    journal = None
    if argv[:1] == ["find"] and len(argv) >= 6 and argv[-2] == "--journal":
        journal, argv = argv[-1], argv[:-2]
    if argv[:1] == ["find"] and len(argv) >= 4 and argv[-2] == "--days" and all(KEY.fullmatch(k) for k in argv[1:-2]):
        return cmd_find(list(dict.fromkeys(argv[1:-2])), argv[-1], journal)
    if argv[:1] == ["session"] and argv[2:3] == ["--days"] and (len(argv) == 4 or (len(argv) == 6 and argv[4] == "--attempts")):
        return cmd_session(argv[1], argv[3], argv[5] if len(argv) == 6 else None)
    print(USAGE, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
