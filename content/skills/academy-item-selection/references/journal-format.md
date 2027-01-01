# Selection journal: line fields and refusals

One append-only JSON-lines file a selection, in the private workspace only (never a repository):
`<days>/<YYYYMMDD>/selection-<kind>-<label>.jsonl`, mode 0600, kind `monthly`, `clinic` or `homework`.
One JSON object a line, UTF-8, at most 4096 bytes. Nothing is edited or removed: a correction is a new line.
Contract: `specs/item-selection/journal.md`. Design: edu-decision-evidence (version 4, section 2), kept on the server with the old records of the Academy.

## Lines

Every line has `kind` and `at` (UTC second, `YYYY-MM-DDTHH:MM:SSZ`). No other field is accepted.

| kind | fields |
| --- | --- |
| `issue` | `lecture_key`, `variant` (`obj`, `sbj`, `des`, `any`), `code` (lower-case word, `_` allowed, at most 40), `detail` (at most 400 bytes), `source`, `impact` (`exclude`, `caveat`, `with_passage`, `none`); optional `found_by` (`agent`, `teacher`) and `told_at` (UTC second of the message that told the teacher) and `told_in` (the key `act-rq-<32 hex>` of the teacher's request that this message answers, or in which the teacher named the issue) |
| `unit` | `lecture_key`, `variant`, `statement`, `data`, `logic`, `action`, `security` (each at most 400 bytes), `item_sources` (1 to 4 sources), `theory_sources` (1 to 4 `path:a-b` ranges, or `["no_corpus_support"]`) |
| `choice` | `slot`, `request` (the key `act-rq-<32 hex>` of the teacher's verified request); then either `withdrawn: true`, or `lecture_key`, `variant` (or `unknown` for an imported line), `alternatives` (0 to 10 lecture keys) and exactly one of `reason` (at most 400 bytes) and `reason_unavailable: true` |
| `result` | `slot`, `paper` (LMS paper number; may be left out only with a `marking` source), `ordinal`, `correct`, `total` (pupils marked), `wrong_student_keys` (student keys only; not full marks counts as wrong), `source`, `observed_at`; with a `marking` source also `request` (the key of the request in which the teacher gave the marking) |
| `shown` | `slot`, `lecture_key`, `variant`, `read_at` (UTC second `find` ran for the item); optional `cites` (0 to 40 places `<YYYYMMDD>/selection-<...>.jsonl:<line>`, the end of the path `find` prints), `examtext_key` (0: no passage; left out: not known), `passage_shown: true`, `set_keys` (1 to 20: every sub-item the teacher keeps, this one too), `asked: true` (shown again because the teacher asked for more evidence) |
| `printed` | `paper`, `lecture_keys` (1 to 100), `passages` (0 to 50 `examtext_key` values seen on the rendered pages) |
| `write` | `route` (`exam_save`, `exam_pool_save`, `exam_assign`, `dailyrecord`; any other word is accepted and reported), `plan` (`planSha256`), `request` (the teacher's verified request), `approved_at`, `readback` (`confirmed`, `uncertain`, `not_found`); `at` is when the write was sent |
| `read` | `lecture_keys` (1 to 200): the keys whose lines `find --journal` printed; written by the tool only |

A source is one typed token, never a URL: `text <lecture_key>`, `card <obj|sbj|des> <lecture_key>`, `lectures <lecture_key>`,
`paper <n>`, `corpus <path:a-b>`; in a `result` line also `marking <YYYYMMDD>`, the teacher's own marking as that day's file holds it
(the day directory must exist, so it stays beside the journal's own). One line a slot and marking day: a later one corrects it.

Reading rule: for a slot the last choice line wins (a withdrawal leaves the slot without a choice); a result line counts only when
it follows the slot's last choice line, else it is `stale`; a `marking` line that a later one of the same day corrects is `replaced`.

## Commands

```
python3 scripts/selection_journal.py check <journal> [--names <private names file>]
python3 scripts/selection_journal.py find <lecture_key>... --days <days directory> [--journal <journal>]
python3 scripts/selection_journal.py session <journal> --days <days directory> [--attempts <attempt ledger>]
```

`check` prints `issue N unit N choice N result N; superseded choices N; shown N printed N write N read N`, one line a slot
(`slot S: <lecture_key> <variant> (line N; results N)` or `slot S: withdrawn (line N)`) and `stale result line N: ...`.
`find` prints, from every `*/selection-*.jsonl` under the days directory, the issue, unit, choice and result lines of each key,
oldest first (`<path>:<line> [current|superseded|stale|replaced] <line>`), or `<key>: none`. Read it before proposing an item.
With `--journal` it then appends the `read` line of the keys to that journal (made with mode 0600 when absent). Exit 2 and no `read` line when
the journal is not a selection journal in an existing day directory under the days directory, when a journal there is unreadable, or
when the printed lines did not leave the process.
`session` prints counts (and the place, slot and item of each earlier choice cited with its result): a slot's candidates, units and requests for more evidence; items whose issue record was read first; issues
told; set items split; writes; earlier choices cited with their result. Each `gap: N <what>` stands on stderr (exit 1). The last `shown`
line of an item in a slot, the last `printed` line of a paper, the last `write` line of a plan and the last `issue` line
of a key, variant and code count, so a correction is a new line; an issue once `found_by` `teacher` stays one.

## Refusals of check (stderr, exit 1)

- `refused: file mode is <mode>, not 600`
- `refused line N: empty line` · `not one JSON object` · `longer than 4096 bytes`
- `refused line N: kind is not one of issue, unit, choice, result, shown, printed, write, read` · `at is missing or not a UTC second (YYYY-MM-DDTHH:MM:SSZ)`
- `refused line N: <kind>: missing field <f>` · `<kind>: unknown field <f>` · `<kind>: field <f> is out of its form or bound`
- `refused line N: choice: exactly one of reason and reason_unavailable` · `result: correct is more than total` · `result: correct and wrong_student_keys do not add up to total` (`marking` source)
- `refused line N: result: request (where the teacher gave the marking) stands with a marking source, and only there` · `result: the day directory of its marking does not exist`
- `refused line N: holds a URL` · `holds an e-mail address` · `holds a phone number` · `holds a listed name` (the name is never printed;
  the names file is one name a line, `#` lines ignored, given only with `--names`)

## What the private-data guard covers

Exact (a miss is a defect): a name of the names file anywhere in a line, field names included, compared after NFKC
normalisation of both sides; a URL (`<scheme>://` or `www.`) in any field.
Best effort over these named contact forms only, searched in the free-text fields (`detail`, `statement`, `data`, `logic`,
`action`, `security`, `reason`; every other field has a closed form of its own), each with a test in
`content/tests/test_selection_journal.py`:
- Korean numbers with a leading 0: `010-xxxx-xxxx`, `070-xxxx-xxxx`, `02-xxx-xxxx`, `0505-xxx-xxxx` (x a digit), written with a
  space, `.`, `-` or a dash-like character (en dash, em dash, minus) between the groups, or with none;
- numbers with a leading `+82` (and other `+<country>` numbers): `+82 10-xxxx-xxxx`;
- e-mail addresses `<local>@<domain>.<top>`, the top-level domain ASCII or not (`example.org`, `example.한국`).
A contact form not named here is not a defect of the tool: the journal is a private file that never enters a repository,
and the guard catches mistakes, not an adversary.

Exit 2: usage, or the journal, the names file or the days directory unreadable. `find` skips refused lines with a note on stderr.
The tool guards against mistakes, not against an adversary (one OS account).
