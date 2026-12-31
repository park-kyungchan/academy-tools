# The selection journal and its session report

## Purpose

The teacher decides which items a paper holds; the agent proposes them and keeps the decision in one private, append-only journal a selection. This contract says what `selection_journal.py session` counts in such a journal, so that the teacher and the next session can see whether the evidence, the item issues, the set items, the LMS writes and the earlier results were handled as agreed. The agents of skill `academy-item-selection` rely on it. The kinds `issue`, `unit`, `choice` and `result`, and the commands `check` and `find`, are described in `content/skills/academy-item-selection/references/journal-format.md`.

## Requirements

- R1: For each slot with a `shown` line, `session` prints the candidates, the units of those items in this journal or cited from an earlier one, how many cite a corpus range, how many are reused, and how often the teacher asked for more evidence. When a slot compares two or more items, each one without a unit is a gap. A chosen item without a `shown` line, a cite that names no accepted line, a refused line, and a journal without any `shown` line are gaps. Tests: `test_session_counts_units_reads_and_cited_results`.
- R2: An item counts as proposed after its issue record was read only when `read_at` is not after the proposal and `cites` names every issue line that other journals held for it by then. An issue counts as told only with `found_by` `agent` and `told_at`; those `found_by` `teacher` are counted apart and are no gap; any other is unknown and a gap. Tests: `test_session_counts_units_reads_and_cited_results`.
- R3: An item whose `examtext_key` is not 0 is whole only when its passage was shown and every kept sub-item (`set_keys`) was shown with the same passage key; on a printed paper, only when the passage and every kept sub-item stand on it. An item without a known `examtext_key` is never counted as whole. Each one that is not whole is a gap. Tests: `test_session_counts_split_set_items`.
- R4: Each `write` line outside `exam_save`, `exam_pool_save`, `exam_assign` and `dailyrecord`, approved after it was sent, or without a `confirmed` readback is a gap. With `--attempts`, an exam write is verified only when the attempt ledger holds its plan as `persisted`, and an exam send of the session's days (Korean time) whose plan stands in no journal is a gap. No write is reported as `none recorded`, and a ledger that was not given as `not compared`. Tests: `test_session_counts_unapproved_unverified_and_foreign_writes`.
- R5: A `result` line may come from the teacher's own marking (`marking <YYYYMMDD>`): then `paper` may be left out, and `correct` plus the distinct wrong students equals `total`. A result from any other source names its `paper`. `session` counts the earlier choices that a `shown` line cites and that had a current result by then; none is no gap. Tests: `test_result_from_the_teachers_marking`, `test_session_counts_units_reads_and_cited_results`.

## Interface

- `selection_journal.py session <journal> --days <days directory> [--attempts <attempt ledger>]`: reads only, sends no request, prints counts and slots, and each `gap: <n> <what>` on stderr.
- Exit 0: no gap; 1: at least one gap; 2: usage, an unreadable journal or ledger, or a journal that is not under the days directory.
- The last `shown` line of an item in a slot, the last `printed` line of a paper and the last `write` line of a plan count. Cites and requests for more evidence add up over all lines of the item in the slot.
- The attempt ledger is the one of [send-attempts.md](../edu-ops/send-attempts.md).
- Test file: `content/tests/test_selection_journal.py` (invented data only).

## Not included

- Proof against an agent that records what it did not do: apart from exam writes, the report rests on the journal.
- A guard on the writes themselves: `edu-ops` holds the approval, the attempt record and the readback.
- Reading the passages from a rendered PDF: the agent looks at the pages and records what it saw.
