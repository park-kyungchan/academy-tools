# `[draft]` Palantir Gang-A: the runner that carries out what he approved

## Purpose

`modules/gang-a/runner/` is one Bun process beside the service. It takes the open effects from the store and carries them out through
`edu-ops`, one at a time for each of LMS, printer and Drive and each at most once, in the way of `contract.md` ("One round of the runner"). What it did, the service and the
teacher read in the store alone. It also answers the service's questions about the LMS, about files and about printers. It decides
nothing: the machine of the contract does, and its role in the store can neither press, approve nor say yes.

## Requirements

A test is named by the letter and number its title begins with, in `modules/gang-a/runner/tests/`. P1 to P4 run real processes over the real engine and are skipped where `ont` is not installed.

Which effect, and when

- R1: With `effects` off every kind is locked; with `on` the store alone says what is open (contract R17), and a kind whose job is not built stays shut (`unlockedFor`). What is locked waits in sight (`kind_locked`, `kind_first_only` in `runner_says`) and calls nothing. Tests: L1, W1; R17 in `part2.test.ts` and `both.test.ts`.
- R2: A kind that is open for one alone goes out for this one. Tests: L2.
- R3: The oldest press goes first, one at a time for each of LMS, printer and Drive: a print and a Drive job run in lanes of their own beside the one call to the LMS, and one end of a lane wakes the loop (`lanes.test.ts`). When the LMS does not answer a reading, what he pressed for the LMS on that day of that pupil goes to the end of the line in the order it had, and what he presses afterwards comes behind it: one pupil who cannot be read does not hold up the class (L8). Prints keep his order always. What is locked, asked about or waiting holds up only the same pupil and day on the same of the three. A record whose row came with another text in it is refused with that text (`there`; G8 in `part2.test.ts`). Tests: L3, L13.
- R4: A message rests 60 seconds from its turn, in which he can take it back; messages that follow each other rest side by side and go out in his order; one that he has to say yes to again rests anew and may go out after a later one of another pupil. While it rests, only what he pressed for the same pupil and day waits. Tests: L4, `lanes.test.ts`.
- R5: A yes older than ten minutes is not used; he is asked, and others go on. Tests: L5, L6.
- R6: Directly before the call it is planned anew. A changed text, row or decision ends it with that reason, and nothing goes out. Tests: L11, D1.
- R27: The last look (`before.ts`), after the plan and directly before `begin`. For a StudyReport and a message the tests of the lesson day are read live, and a written answer that nobody marked refuses (`score_not_marked`); a sitting counts as graded only when `sitting.grading` is `graded` and `sql_unmarked_in_sitting` is 0, so a written answer set back to `open` cannot slip past it. For a record with its daily-test code set, a test that our store lacks (`decision_changed`). For every text: a decision about this pupil and day that came after the press and is not proven (`decision_changed`). Held or away, the press waits. Tests: `before.test.ts`; R34, R48 in `both.test.ts`; K15-8 in `k15.test.ts`.
- R7: A pupil without a row waits. The row is looked for every 15 minutes; empty as he knew it, the text goes out by itself, otherwise not. Tests: L9, D1.

Never twice

- R8: The store keeps `sending`, then the journal has `begun` on the disk, then the call goes out. Killed at each of its steps, for each kind: at most one call, no wrong word about it, nothing left waiting, no file left behind. Tests: C1, P2.
- R9: Each recorded answer of each operation that has an effect or prepares one ends as it meant; so does each way in which the false `edu-ops` answers. Tests: C2, M1, M2, M3.
- R10: What may have happened is only looked at: at once, and again after a minute. A held account or a silent LMS says nothing; after ten minutes without an answer he is asked. Tests: L7, M4. One answer of a ledger serves every effect whose call had ended before it was asked. Tests: R14 (d) in `part2.test.ts`.
- R11: Each step is kept only if everything it was decided on still has the revision that was read, so a second runner cannot undo or repeat the first. A lock lets only one work; the second ends with 4. Tests: S9, W5, P1.
- R12: A call outlives a runner that was killed. The next one waits until it has ended, and looks only then. A call that takes too long is killed with everything it started. Tests: P2, W2, W3.
- R13: After his word the ledger of `edu-ops` hears it, and before that no other press of the same thing goes out; the guard keys by `slotOf` (R11), so papers, clinics and assignments stay blocked across midnight. Tests: L10; K15-4 in `k15.test.ts`.

What goes away and comes back

- R14: The account held: the press stays and is tried again; held for five minutes, it goes out once. Tests: L6.
- R15: The store away at any step, having kept what it was sent or not: the same bytes are sent again until it answers. An approval whose `sending` is not kept within a minute does not go out; it is planned anew. Tests: S1, S2, P4.
- R16: The end of a call is in the journal before the store hears of it; killed in between, the next runner has it from there. A print is the exception (contract R51): only the good answer of its own call, heard by the runner that made it, confirms it; else he counts the sheets once the printer has ended. While looking at a print, `still_printing` and `printer_not_reachable` are written to `runner_says`; after `printer_may_still_print`, the runner keeps looking until the printer ends (`how_many_sheets`) whenever a look call exists; the one-minute rest (`PRINTER_RESTS_MS`) is kept even when the journal is lost. Tests: S3; K15-3, K15-7, K15-9 in `k15.test.ts`.
- R17: No answer to a reading (LMS or PC off) keeps his press; a printer that says no before its first sheet gives it back. Tests: L8.
- R18: A store that came back from a dump is known by the journal, at the start, in each round, and again directly before `begin` (including across a `StoreAway` retry), or by the file `restored`. The check compares every open effect in the store that already has a line since the last restore, plus the newest entry and newest call that moved forward, so a trailing `not_begun` cannot hide an earlier confirmed call. Everything open is held and looked for; what the store does not know at all is shown to him, and nothing of that kind goes out before he has looked. Both `print.status` (also when only found printers exist) and `exam.reconcile` are read on every restore, an empty dump included. Each restore leaves one `store_restore`, and the line `restored` in the journal names it, so a store without it is known as an older one, also when the runner was killed in between. No text and no request is taken until he has looked at it (`see_restore`). Tests: S4, S5, S6, S12, S13, D1; K15-1, K15-2, K15-5, K15-6 in `k15.test.ts`.
- R19: A ledger that is held is waited for up to ten minutes; one that cannot be read becomes a stray for each kind it could hide. Tests: S8.
- R20: A journal that is gone counts as a restored store. A line `restored` without `restore`, as an older runner wrote it, is read as one that names none. At the installation `--first` says once that nothing went out yet. Only its last line can be cut; damage elsewhere stops the start. A line that cannot be written ends the runner with 1: no lane begins or writes anything after it, and the next start looks for what was in the air. Tests: S7, S10, `lanes.test.ts`.
- R21: An error of its own in one effect sets that one aside for ten minutes. Told to stop, it brings the call to its end, writes it down and begins no other. Tests: L13, L14, P3.

What it says, and to whom

- R22: The log has times, effect keys, kinds, operations and codes; no text, name, number or key of a pupil, and of an error only its place. Tests: L12, W6, F1.
- R23: The service can ask for readings and renderings, never for anything that changes something; it names files and gives no paths. The socket is for our own account only. Tests: F2, F7, P1.
- R24: A draft made through the socket is the same as one made beside `edu-ops`. For each of LMS, printer, PC and Drive his effects go first, then the readings that he looks at, then what nobody waits for; what runs is not broken off. No runner is no answer. Tests: F1, F3, F4; `Turns` in `results.test.ts`.
- R28: Results (contract R57, `results.ts`). For one pupil: courses, tests, the sections of the books that the service names; kept four tests at a time, each batch whole. Before each call and each step the runner looks at its queue, and a press that is due goes first. Read is from the day before the last whole reading on; never read, from his first day across all enrollments (`sql_enrollments`, so a class change does not drop earlier tests); a day whose test came without its items stays in. When the store lacks the newest test that a reading kept, it came back from a dump, and all is read again. Fifty tests or more with items missing say `too_many_at_once`. How far each pupil is read stands in `results.json`. Tests: `results.test.ts`; K15-10 in `k15.test.ts`.
- R29: A page of a kept file as PNG, and the card of an item, fetched once over https from the address that `item.rows` names, kept beside `files/`. Tests: G17 in `results.test.ts`.
- R25: The sheets of a print are rendered once and kept by digest for 30 days, so that he prints the file he saw. Answers come only for `teacher:`, never in one print with the sheets of pupils. The rest of a print is one new file. Papers whose items we know are rendered from exactly these (`filesOf`, `itemFile`), several of one pupil as one file; an exam has a second copy for him; `report:<key>` is the file that he put on Drive. Why there is no file is said by its code (`item_row_missing`, `not_chosen_yet`, `is_a_pool`). Tests: F5, F6, W4; "what is printed" in `both.test.ts`.
- R26: The invented day runs through the runner and the false `edu-ops` to the end that `day.ts` names. Tests: D1.

## Interface

`bun --no-env-file modules/gang-a/runner/main.ts <settings file>`. It ends with 0 after SIGTERM, 4 when another runner works, 1 on an error (the log has its place).

| Setting | Meaning |
| --- | --- |
| `store`, `ont` | directory of the store; `/usr/local/bin/ont` |
| `state` | own files, 0700: `journal`, `files/` by digest, `cards/`, `results.json`, `lock`, `restored`. No dump and no restore of the store may touch it |
| `plans` | a directory for each attempt. Not below `/root`, and below `/tmp` because Drive takes files only from there (`/tmp/gang-a-plans`) |
| `worker` | `{ "uid": 10000, "gid": 10000 }`: the account that `edu-ops` works as when root starts it |
| `effects` | `off` (default) or `on`; which kinds are open stands in the store |
| `presses` | the service's file of the presses that were kept. While it is missing nothing goes out |
| `addresses` | `"printer:<name>"` -> address |
| `socket`, `runner_says` | where the service asks; the file `{"lms","progress"}` it reads. A missing file means `away` |
| `row_every_s`, `edu_ops`, `drive_upload` | 900; `/usr/local/bin/edu-ops`; `/usr/local/bin/academy-gdrive-upload` |

The service: `runnerAnswers(socket)` of `runner/ask.ts` is its `OpAnswers`. `ask(call)` gives the `Outcome`, or null when nobody is there; `others(job, input)` gives the facts that no reading of the job names. For `print` that is `files` and `printers`. For a pupil the sheets are those of `paper`; for `class:` and `teacher:` subjects `thing` is a list of paper keys with commas: the class gets each paper, and no answers, the teacher the answers alone, as a print of their own; `papers` names several of one pupil in their order; `rest_of` gives the pages that did not come out. `print printers` is asked at most once a minute and not during a print of ours. It names no address, so only where this host has one printer its `away` is known; else `ready` means that the address is known. Printers that the search alone found stand in `found`, with their id. `results(q)` reads a pupil, `picture(of)` gives a page or a card.

How H1 starts it

1. The unit runs as root (as `edu-ops` expects it), whose uid has the role `academy_runner` in the store's `roles.json`; the runner names no other role.
2. `StateDirectory=` and `RuntimeDirectory=` with mode 0700, `UMask=0077`, `Restart=always`, `RestartPreventExitStatus=4`, no `PrivateTmp=`. Socket and `runner_says` lie in the runtime directory, so they go with the process.
3. `KillMode=mixed` and `TimeoutStopSec=1600`: SIGTERM must reach the runner alone, and a print may take 1500 seconds.
4. Once, before the first start: the same command with `--first`. Without it the first start holds everything open and asks him about prints.
5. A restore of the store ends with a file `restored` in `state`, with the time of the dump in its first line. It is removed when the restore is dealt with, before the line `restored` is written into the journal.
6. Unlocking: `effects` `on` for both and a restart; then his presses `name_first` and `open_kind` for each kind.

A trial on real days: `runner/try/days.ts` makes the drafts of given days through the socket and plans them up to the effect, on a copy of the store. Every kind is locked, `begin` is always refused, and an argument list with an approval stops it. On a day that is over the plans end before the effect; `--changed` takes one more dot in a memo as far as `begin`.

## Not included

- Printing by the id of a found printer, and his counts of an earlier print (`came_out`): `job/kinds/print.ts` passes neither to `print.plan` (R39). Several papers in one print wait for `papers` in the input of that job.
- Installation, unlocking, the photo for an outside model; any real record, message, paper, print or upload.
- The state of a printer before a print where a host has several addresses.
- Strays of records, clinics, weeks and messages when the journal is lost together with the store: no ledger lists them.
- A file that he approved more than 30 days ago is gone; its print ends with `file_missing`.
- The installed `edu-ops` has no `studyreport reconcile` and no `exam reconcile`. Until a release has them, an unclear report or exam is asked about, and a restore shows a stray for each exam kind.
