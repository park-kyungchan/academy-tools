# `[draft]` Palantir Gang-A: the service between his pages and the store

## Purpose

`modules/gang-a/service/` is one Bun process on a unix socket. It serves the page and the calls of `messages/api.ts`
(`contract.md`), keeps every press in the store through `ont`, and tells every open page what changed. It never calls `edu-ops`, holds no credential and names no job.

## Requirements

A test is named by the letter and number its title begins with, in `modules/gang-a/service/tests/`. Those of a real engine are skipped where `ont` is not installed, and so are those in `copy/`, `from-record/` and `rehearsal/` that keep or read rows; the refusals of the practice house run everywhere (`rehearsal/tests/stand-in.ts`). GitHub has no `ont`: before a merge all of them run by `ap check <worktree> -- bash -c 'cd modules/gang-a && bun install --frozen-lockfile && bun test'` on the PC or the cloud host, which have it.

A press

- R1: The invented day over HTTP and events comes to its expected end; what each page was told, step by step, is what the store says. Tests: G1 (in memory, real engine).
- R2: Presses go into the store one after the other, in the order in which they came. A tap id is one press however often it comes; the same id with other content is `request_id_reused`. Tests: G2.
- R3: The batch made from a press is on the disk before the store hears of it, and only these bytes are ever sent again, because the same press made into a batch later is another batch. Killed in the middle, the service changes nothing twice. A refused or questioned press has its end synced to disk before the page gets its answer, so a kill cannot replay it. Tests: G2, G5, `k17.test.ts`.
- R4: The store away: a tap goes to the disk and waits, the page hears `not_kept`; save, print and send are refused with `store_away`. When the store is back the taps go in by themselves. Tests: G3, G8.
- R5: A save, print or send whose answer was lost is never sent again by itself: the store is asked whether it stands there; if not, it is refused and he presses again. Tests: G4.
- R6: An answer about the store or our own set-up (busy, a wrong role, an older schema, `status: internal`) is "away", never a refusal of a tap. A refused read is never taken for an absence (`null`): `OntStore.get` asks `history: 1` (while `was` keeps the history), answers `null` without calling `ont` for an empty key, returns `null` only on `status: ok` without an object or on `ont get`'s anti-oracle `unavailable` for a type that `ont describe` confirms this role may read (cached per `authorization_revision`; a type it does not confirm is "away"), and throws `StoreRefused` on every other refusal; `batch`, `applied`, `fn`, `any`, `naming` and `lastSeq` require the expected `status`. Tests: G26, `store-refusal.test.ts`.
- R25: One press that the engine cannot take is put aside after three failures, whole and with its code, once another press went in directly after it; those behind it go on. A press alone is put aside on trial and comes back in front when the store fails at the next one too. That the store is busy, missing or not ours is held against no press. If an unsure press is found standing in the store before it is put aside, it is sent once more, which changes nothing, and answered as the store then says (`again: true`, its `effect` and `revisions`); when that answer is lost too, it is answered with its `effect` and no revisions. Its `presses` line carries the same `effect`. It outlives a restart; `POST /api/aside` tries it again or lets it go, and every page is told (`beside`). Tests: G30, G31; `served aside`; `k35-restart.test.ts`.
- R7: Asked to stop, it ends the batch on its way, answers and exits with 0. Tests: G6.
- R8: A question says what stands there now, since when and from which device; a taken slot names the open effect. It is looked for by `slotOf` of the contract: only a text and a file on Drive have the day in their slot. Tests: G7; R11 in `taps.test.ts`.
- R29: A later press of one outbox takes the revision that an earlier one of the same outbox left, also when the earlier was kept in a call before or waits on the disk (`afterOwn`, contract R23). A live press (`POST /api/press`) never lifts its revision from earlier outbox presses, and presses that come in two calls say nothing of each other. Tests: R23 in `taps.test.ts`, `k17.test.ts`.
- R9: Each tap of an outbox has its own answer. What may not wait offline is refused there, what waits for the PC is refused from a phone. With `effects` off, or while the job of a kind is not built (`unlockedFor`), a text and a request are refused before the queue (`kind_locked`); else the store alone says what is open (contract R17). A tap that is known keeps its first answer. Tests: G8, G17; R17 in `part2.test.ts` and `runner/tests/both.test.ts`.
- R30: A press is acknowledged when the store holds it and its line stands synced in the file `presses`, in this order. That file and the journal of the runner say at the start, and whenever the store was away, was announced, or holds less than expected after our own writes (or after three busy beats in a row), whether it came back from a dump (always running `wasRestored`, so a second restore before the next beat is seen too): then no press is taken until the runner has dealt with it, and what was lost stands on every board (`restores`). Tests: R52, R53 in `part2.test.ts`; R52 in `runner/tests/both.test.ts`; `runner/tests/kills.test.ts` (real processes); `k17.test.ts`.
- R31: What a press needs of the store stands behind no reading of the board (`Store.fn` with `press`). Shown by `try/measure.ts`.

The board and the events

- R10: A board comes from memory. After a write of ours it is read again and compared row by row; a write of somebody else is seen by the store's last sequence, asked every 3 seconds; a number that was read while a press of ours was on its way counts for nothing, and the next beat decides; after three such beats in a row, and when the store was away, all is read again. A press that takes a pupil in or changes the class reads anew who sits in it. Tests: G1, G19, G20.
- R11: Each event has a number. A page that names its last one gets what it missed, or the whole board when that is gone; numbers begin at the clock, so none is used twice after a restart. A silent line stays open. A page of an older version is told to load anew. Tests: G19, G20.
- R26: A page that named no day is told the board of the new day after midnight; one that reconnects after midnight with an event id from an earlier day receives the new day's full board, never diffs on the old day. Tests: G32, `k17.test.ts`.
- R27: The books come by `GET /api/book/<edition>`, read once and again after somebody else wrote. Tests: G9, G27.
- R28: What the store does not know and yet went out (`sql_strays`) stands on every board until he has looked. Tests: G29.
- R12: Every open effect has a line with what only he can answer; time alone brings the question after ten minutes. Tests: G21.
- R32: Results (contract R57). The pupil he opens (`POST /api/read` with `student`), the pupils of a lesson part when its board of today is opened first, and all of today by "Read today" are read by the runner, one after the other; nobody waits, and the board says as of when (`results`) and why not (`code`; the time stays that of the last whole reading), and which marks on the LMS are others than ours (`differs`, by the name of the test). Within five minutes a pupil is not read again, unless a text was refused for want of a reading (`score_not_marked`, `decision_changed`, `read_failed`): then he is read at once and past the cache. What failed for want of a runner or of the LMS is read when it is back; a runner that is not there is asked again after 2 seconds, then after twice as long, up to five minutes. The sections are read of each book in use and of a finished one that `sql_unfinished` says is not handed in. Tests: `runner/tests/results.test.ts`.
- R33: Proposals (contract R33, R47): `all_done_a` for homework that is due, `done_all_solved` for a section, `homework_amount` and the tray `wrong_items` of `clinic_from_wrong` for a pupil (`object` is `student:<key>`). `reason` is the name of the rule, for the words of the page. Hidden is drawn from the object and its decision, or pupil and day. A stopped rule proposes nothing from the moment it stops. They are made after the board is told, one pupil after the other. Tests: `proposals.test.ts`.
- R34: The items that the LMS picked for a clinic are read by its attempt once it is made, and kept on the paper (`fill_paper`). Tests: G14 in `runner/tests/both.test.ts`.
- R13: On the PC, the press time and a board from memory target a goal of 200 ms (`press_time_goal_ms`) and are reported (`press_time_p95_ms`, no limit; stops nothing by owner's word of 2026-12-26), with a history of invented lessons behind them. Shown by `try/measure.ts`; the historical figures stand below.

Who may speak

- R14: Only a request with the one login header of `tailscale serve`, and a login of the settings, is answered; every other one is 403 without a word, also for the page. A request through Funnel is refused. Tests: G10.
- R15: A write needs the page's own `Origin`; a call that the browser marks as from another site is refused. Tests: G11.
- R16: It listens on its socket alone (mode 0600); no setting can name a port or an address. A second service on the same socket does not start. Tests: G14, G15.
- R17: A body above its limit is 413: press and job 256 KiB, outbox 4 MiB, photo 15 MiB. A batch above the engine's 64 KiB is `too_many_at_once`. Tests: G12.
- R18: The page may load, ask and draw only from its own address (no inline script or style); it is read once at the start, so a path outside it cannot be asked for. Only the calls of the contract are answered. A picture goes out as what its first bytes say it is, and anything else, an SVG too, is 404. Tests: G9, G13, G17 in `gate.test.ts` and `runner/tests/results.test.ts`.

Jobs, photos, his look, the log

- R19: A job's view comes from `jobOf(kind)`, with the press for exactly that draft and the bytes it needs (`draftOf`, `drawn`, `bytesOf`). A kind's `beside?(draft, facts)` is parsed via `besideShape` (`besideOf`), returned in `jobAnswer.beside` (also while `reading` when it can be made), excluded from `digest`, `base`, `saw` and the press, capped at 16,000 canonical JSON bytes (`beside_too_long` only when no other `code` stands there), and inherits `screen_only` when a read is screen-only (R81). What the store knows (`lms`, `first_day`, `name`, `title`, `course`, `book`) is always filled from the store alone (`inputs.ts`), never from the caller's input. At the press the draft is derived anew from the device's own kept view (a phone never borrows the PC's view or page count): what the other side said is what he was shown, what our store says is read again; a view the service no longer knows is opened again. A job that must ask the LMS is answered at once with `reading`, and the event `job` says when the rest is there; the reading goes on without the page, and uncached fetches (`item_bank.fill`, `read.tests_fill`) are delivered once when ready without restarting (never keeping screen-only facts). An answer is kept ten minutes, and forgotten when a press or an effect of this pupil ends or a reading brought something new. Tests: G28, `jobs.test.ts`, `jobs-k8.test.ts`, `k17.test.ts`, R54 and R58 in `part2.test.ts`. Facts of the LMS, of files and of printers come through `OpAnswers`, which only the runner fills; until then the job says `not_known_yet`. Tests: G23, G24.
- R20: The model for wording is a form with one answer, "not here". Tests: G24.
- R21: A photo is kept once, by its digest, when its first bytes are a picture's; a press for one that is not there can be sent again. His look is kept for each login's teacher. Tests: G16, G18. `GET /api/photo/<digest>` gives it back (G17).
- R22: The work log holds begin, end, answer, corrections, times and numbers; no word and no key of a pupil. `read-work.ts` counts from it what `tools/baseline.py` counted. Tests: G25.
- R23: Waiting taps, photos and log are for this account only; the words of a tap leave the disk at the next rewriting after it was answered (at a start, or after 256 KiB). Tests: G5, G16.
- R24: How the LMS is and how far a long job has come is what the runner writes into `runner_says`; silence is `away`. Tests: G22.

## Interface

`bun --no-env-file modules/gang-a/service/main.ts <settings file>` prints `gang-a: ready` when it answers; a wrong setting ends it with 1 and is named.

| Setting | Meaning |
| --- | --- |
| `socket`, `store`, `state` | the socket; the directory of the store; own files (`taps.jsonl`, `work.jsonl`, `results.json`, `prestudy.json`, `photos/`, `views/`, looks, page version) |
| `origin`, `logins` | the page's address as the browser writes it; login in the tailnet -> key of the teacher |
| `page` | the built page with `index.html`; without it only the calls are answered |
| `effects` | `off` (default): every kind is locked on this host. `on`: the gates of the store decide (contract R17) |
| `journal`, `presses`, `runner` | the journal of the runner, read only; our file of the presses that were kept (default `<state>/presses`); the socket of the runner |
| `ont`, `zone`, `runner_says` | `/usr/local/bin/ont`; `Asia/Seoul`; file `{"lms":"here\|busy\|away","progress":[{"job","word","n","of"}]}`, written whole and renamed |
| `by_hand`, `clinic_from_wrong_counts` | `true`: he decides first, `homework_amount` is always hidden and `done_all_solved` is not sent to the page (contract R33, `loop.md` Q17); `false`: the list of `clinic_from_wrong` is no case of a rule and stops nothing |

`GET /api/health` says `store`, `lms`, `waiting`, `aside`, `pages`, `seq`, `version` (of the page that is served) and `wording`. `bun service/page-version.ts <page>` prints the version of a page on the disk in the same words, or ends with 1 when there is no `index.html`. The marks `closed` and `runner-closed` are conditions of the units (`ConditionPathExists`); neither process reads them.

At the installation the service starts first and begins `presses`; only then `runner/main.ts --first`. The other way round both files look as if a dump had come back.

How H1 starts it: a unit with `ExecStart=` the line above, `RuntimeDirectory=` and `StateDirectory=` with mode 0700, `UMask=0077`,
`Restart=always`, `KillMode=mixed` (or the engine gets the signal too) and `TimeoutStopSec=20`, as the account whose uid has the role
`academy` in the store's `roles.json`; then `tailscale serve --bg unix:<socket>`, never `funnel`. A new version: put the page and
the source in place, restart; pages come back by themselves. The way back is the old release; `state` is the same for both.

Measured on 2026-12-25, 00:46 to 00:52 UTC, on the PC (SQLite, 14 processors for the check, other checks beside it): `try/load.ts` with 30 lessons for each of six pupils (3,968 actions), then `try/measure.ts` four times with 45 presses, three pages open, and an LMS that never answers, so that a reading of results and one of a job were on their way all the time. In ms:

| | middle | 95 % | worst |
| --- | --- | --- | --- |
| a press | 79 to 115 | 119 to 173 | 120 to 449 |
| the other page sees it | 319 to 417 | 355 to 787 | 407 to 829 |
| a board from memory | 1 to 2 | 2 to 5 | 3 to 9 |
| the first board after a start | | | 396 to 745 |

The limit of 150 ms was kept by 95 % of the presses in three of the four runs; the presses above it are others in each run and come with the load beside it. A press is two to four processes of the engine, 31 to 39 ms each here. With 100 lessons for each pupil (12,314 actions) the filling took 751 s; nothing was measured on that store with this version. PostgreSQL was not measured again.

## Not included

- The views of kinds that are not built (`UNBUILT` of the contract), each an open test in `live.test.ts` (G23).
- Marks on the LMS that differ from ours (contract R57) come back from the runner and are not shown: `resultsRead` of the contract has no field for them.
- `homework_amount` counts only sections that have open items: nobody counts the items of a section before it was tried. The trays `similar_items` and `retest` need a search and are filled by their job.
- The installation and the unlocking.
- With the store away at a start there is no board until it is back. That `tailscale serve` strips a forged login header is its documentation's word, not tried here.
