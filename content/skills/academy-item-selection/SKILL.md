---
name: academy-item-selection
description: "Use when the teacher selects items for a paper (월말평가 문항 선정, 클리닉 문항, 숙제 문항, 문항 비교, 근거): the four invariants of a selection decision, what to read before proposing an item, how candidates are shown and compared, and how issues, choices and results are kept in the private selection journal."
---

# Academy item selection

The teacher decides every selection. The agent brings evidence the teacher can check, answers any comparison the teacher asks,
and keeps the decision so the next selection can read it. Candidate count, axes and presentation follow the teacher's request:
there is no fixed card, A/B form, batch or order. Make no artefact the teacher did not ask for.
Design: edu-decision-evidence, version 4, kept on the server with the old records of the Academy.

## 1. Four invariants (Palantir's four-fold decision)

- **Data:** no claim without a read, and each claim names its read (a source token, section 4).
- **Logic:** reasoning is shown as steps the teacher can challenge, from the same reads, for any comparison asked.
- **Action:** a selection or a save happens only at the teacher's word; LMS writes go only through the Monthly Exam
  (`edu-ops exam save|assign`, academy-lesson-day) and DailyRecord routes of their owners, each with its dry-run plan and approval.
- **Governance:** the teacher's choice and reason are kept as decision data in the journal; no student name, no item text and no
  card URL enters a repository, a pull request, a review prompt or the store.

## 2. Before proposing an item

Search first, then fill. The cache is filled little by little with what a pupil needs (demand-driven fill, Q3); a whole unit or bank is never fetched.

1. Search, one call, no LMS request and no model:
   `edu-ops item-bank find --like <wrong item keys> | --type <n,..> | --unit <key> [--difficulty 1,2] [--form obj|sbj|des] [--tag <t=v>] [--not-tag <t=v>] [--explanation blank|nonblank|steps|any] [--words "<text>" [--words-in stem|all]] --for <student key> --count <n>`.
   It leaves out what the pupil has met in any sitting of the cache (`leftOut.met`, with result and day; `--keep-met` keeps it, marked, for
   a wrong-note or retest paper) and what a journal excludes, and keeps items with missing, stale or unconfirmed tags in `unknownTag` (`"not known"`). `met: "no"` is given only when every sitting from the first class day to
   today was read (today: read less than 10 minutes ago). `"not known in the days read"` and `"not known"` are not "no": say it to the teacher, with the days of `pupil.daysRead`.
   A paper that was handed out but never marked is no attempt: check the paper ledger of the day for it.
2. Read `missing`. Only when too few items fit, or the text of the shown ones is needed, run `missing.command`: it is the same search with
   `--fill` and fetches only the named types (50 items a call, `--fill-limit` at most 100) and the text of the shown items. `fill.left`
   says what is left; ask again only when still too few fit. When `missing.attempts` is there, run its command before a claim that an item is new
   (`edu-ops assessments --student-key <key> --since <first class day> --fill`: one run, counts only; a read counts for its own day for 10 minutes only, so run it again shortly before the claim).
3. `python3 scripts/selection_journal.py find <lecture_key>... --days <edu-lessons days directory> --journal <journal of this selection>`
   for every candidate, before it is shown: the tool writes the `read` line itself (make the day directory first when it is absent). Read
   each line it prints (issues, units, earlier choices with their results) or its `none`, and say what it changes. Run it also for the
   items the search started from (`--like`, the pupil's wrong items) and, for a monthly paper, for the items of the newest earlier
   journal of the grade (`check <that journal>` prints them): that is where an earlier choice with its result stands. Cite at
   least one such choice when there is one, and reuse a unit that fits instead of writing it again. Keep the time of the run and the
   places it printed: the `shown` line (section 4) needs both.
4. Read the item: `edu-ops item-bank lectures <keys...>` (its row) and `edu-ops item-bank text <keys...> --type <obj|sbj|des>`.
   Refresh or record structural and reviewed tags (T2): `edu-ops item-bank tag recompute-rules [--unit <key> | --keys <csv>] [--type <t>]`,
   and record reviewed judgments with `edu-ops item-bank tag set <key> --type <t> --tag <t> --value <v> --status <agent_read|teacher_confirmed|rejected|unconfirmed> --method <m> --evidence <text> [--request <id>]` (never URLs, phones, emails or student names in `--evidence`).
5. A set item (shared passage, `examtext_key` not 0; `passage` in the search) is proposed only with its passage and every sub-item the teacher keeps,
   and printed the same way; else not at all.
6. Re-solve the item yourself. When a claim rests on a figure, a shared passage or a mismatch between text and metadata, check the
   card of the exact variant (`edu-ops item-bank card <keys...> --type <t> --cache-only`, or the preview of `edu-ops item-bank list`) before the claim is shown. Metadata reasons (unit, type,
   difficulty) are not evidence until the text or the card agrees.

## 3. Showing candidates

For each candidate: the original card (stored only in the private host-local worker card cache under Q1, never in a repository, pull request, review prompt or ontology store), why it was selected, its issue lines, and the steps that separate it
from the other candidates as units with data, logic, action and security, each with its sources:
- data: the givens the step uses, cited from the stem;
- logic: the operation or concept and its curriculum place, with a theory range `path:a-b` or "no corpus support";
- action: what the student writes (the grading point of a written item);
- security: the misconception or failure the step exposes, and any assumption the item needs.
Answer any further comparison (any number of candidates, any axis) from the same reads; when a read is missing, read it first.
A claim later found wrong is corrected to the teacher in the next message and recorded.

## 4. The journal

One private journal a selection: `<edu-lessons>/days/<YYYYMMDD>/selection-<monthly|clinic|homework>-<label>.jsonl`, mode 0600,
one JSON object a line, appended, never edited (a correction is a new line). Fields and refusals: `references/journal-format.md`.
- `shown`: one line a candidate, in the turn it is proposed: the slot, when `find` ran, the places read (`cites`: every earlier issue
  line of the item, each reused unit, each cited choice), its `examtext_key` and, for a set item, the passage and the kept sub-items.
  When the teacher asks for more evidence, show it and append the line again with `asked`.
- `issue`: in the same turn an item-data issue is told to the teacher (code, detail, source, impact), with `told_at` and who found it
  (`found_by`: `teacher` when the teacher saw what you missed). `told_in` is the key of the teacher's request (`ap request`) that this
  message answers, or in which the teacher named the issue; without a key leave it out, never invent one.
- `read`: written by `find --journal` only, never by hand.
- `unit`: a separating step the teacher saw, so the next selection can reuse it.
- `choice`: the teacher's choice of a slot with its reason (or `reason_unavailable`) and the key of the teacher's verified
  request (`ap request`); a slot taken back is a `withdrawn` line.
- `printed`: after looking at the rendered pages of a paper, before it goes to print: its item keys and the passages seen on it.
- `write`: each LMS write of the session: route, `planSha256`, the key and time of the teacher's request, and the readback.
- `result`: after grading, per slot (ordinal, correct, total, student keys of wrong answers), from an LMS read (`paper <n>`) or, for a
  paper the teacher marked by hand, from the teacher's marking (`marking <YYYYMMDD>`, the day whose file holds it) with `request`, the key
  of the request in which the teacher gave it; without that key no line. Never from a guess.
Sources are typed tokens: `text <key>`, `card <variant> <key>`, `lectures <key>`, `paper <n>`, `corpus <path:a-b>`; never a URL.

## 5. Before the session ends

`python3 scripts/selection_journal.py check <journal> --names <private names file>`: every refused line is answered by a new,
corrected line (the refused one stays); report to the teacher the slots with their current choice and any stale result.

`python3 scripts/selection_journal.py session <journal> --days <edu-lessons days directory> --attempts /var/lib/academy-gated-writes/attempts.jsonl`:
run it before a paper is saved or printed and again at the end. Repair what a `gap` names (a missing line is appended, a split set is
shown whole; one that is dropped instead stays counted as shown split); a gap that is true and cannot be repaired is told to the
teacher, never written away.
