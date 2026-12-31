# `[draft]` Palantir Gang-A: the board, and the frame the other parts hang in

## Purpose

`modules/gang-a/screen/` is the page the teacher has open all day, on a PC and on a phone: the board of a lesson part, the
six verdicts, and the places where later parts put theirs. It speaks to the service only in the messages of
[contract.md](contract.md), so it runs against an invented class without any service. Whoever builds a later part of the
screen, the service or the Android shell reads this file.

## Requirements

Tests named by a letter and a number are the titles in `modules/gang-a/screen/tests/`. `proof <part>` is a part of
`screen/proof/run.mjs`, which presses the built page in a real browser with the invented class; `served <part>` one of `screen/proof/served.mjs`,
which does so with the real service on a copy of a store. `./check` runs neither.

The board

- R1: A plate stands as high as its oldest open work is old: one line for each week, at most eight; assumed stands half as high; settled lies level. Tests: L3.
- R2: No open item is ever left out: what has no room of its own is counted on a plate that leads to it, far units first and the items of today last. Tests: L1, L5, L9; `proof long`.
- R28: A unit of today with more sections than fit first counts the answers of a section, then whole sections, the youngest first. Units with nothing open lie together before one with open work does. Tests: L10, L11.
- R3: The unit of today is unfolded on opening. Tests: L2, B1.
- R4: The ball lies at the first plate that stands up. Tests: L4.
- R5: A bare figure on a plate is an item. A count says so in words, or with a plus where words have no room. Tests: F3.
- R6: A printed number that the book uses a second time does not name the second unit; its title does. Tests: L8.

- R29: What was open before the pupil came to him and what he has said nothing to (`early`) stands as one plate a pupil, low and not red, with its number and the words "Before your time, end not known". It does not count as open and does not stop the ball. Behind it each lies where it is in the book and is settled alone; all at once takes only what is true of all, waived or checked on paper. One press takes all of it back. Tests: E1 to E6; `served before`.

Presses

- R7: A verdict is two presses, by mouse, finger and keyboard, on the bench and in the list. Tests: B1; `proof presses`.
- R8: One press takes the last verdict back, also before the service has answered. The store learns nothing from it (`typo`). Tests: B2; `proof presses`.
- R9: What the store would surely refuse is off, and says so in the store's own word. Tests: B3, S4.
- R10: A written answer without a mark is marked before its section can be done; a wrong mark is taken back in one press. Tests: B4, B5.
- R11: Digits take the item of that number of the present pupil: today's unit first, the same number again goes on. Tests: B8.
- R12: One press goes one level out, and the address opens the same place again. Tests: B9.
- R13: A press is never lost and never given to another key (`aim.ts`). What his own press has brought takes the next one at once; only the second half of a double tap, within 0.35 s at the same place on another key, is none. What lay under the finger when it came down is pressed, also when the page moved before it went up. A key that something else has slid to where another one lay takes no press there for 0.6 s, and he reads that the page moved (`moved_press_again`). Every key that acts on a pupil names that pupil; when the pupil in front leaves the part from outside, no other pupil is shown silently and nothing acts until he presses a pupil (`pupil_left_part`). Tests: K18.4, K26-1; `proof presses`.
- R14: A press targets appearing on the page within a goal of 200 ms (`press_time_goal_ms`, reported with no limit; stops nothing by owner's word of 2026-12-26) with six pupils and 200 open items. Tests: `proof time`.

Line and conflict

- R15: A press is kept on the device before it is sent, survives the closing of the page, and goes in its order when the line is back. How many are not sent yet always stands in the head, also when it is none. Updating a waiting press uses a single disk transaction (never drop then keep), and disk writes and drops are serialized so an in-flight write never overtakes a cancel or dismissal. Tests: B6, T1, K18.3; `proof line`.
- R30: What leaves the house or speaks of an effect is sent once, never kept on the device, never sent later by itself, and never retried into a restored store (`store_restored`). Without a line it is refused at once; when the line breaks before the answer he reads that nobody knows (`answer_lost`) and the send key stays shut until the page knows how it ended. Tests: X2, X3, X4, K18.6.
- R31: A refused save or send says "Not saved" in both languages, whatever the reason, until he has read it. Tests: X1, X9.
- R32: That something is kept here is said only of what lies on this device, with its number. Tests: X5; `served taps`.
- R33: One press that is not kept holds up no answer of the others; a backlog goes in groups of eight, so that no call outlasts its time. Tests: X6, X11.
- R34: What the service has put aside, and what went out unknown to the store, is a bar under the head until he has looked. Tests: X7, X8; `served aside`.
- R35: Each lesson part has a stream of its own. One that the browser has given up is opened again from the last event. A book that does not come takes no work off the board. Tests: T3, X10; `served taps`.
- R16: An object that another device has judged asks on its own plate; nothing is overwritten, and one press settles it. Settling a `record_outcome` conflict with "take mine" sets `supersedes` to the standing `outcome:<key>`. Tests: B7, K18.9; `proof day`.
- R36: Each press names in `saw` every object that it writes over, at the revision that stood on the page, and `""` for one that was not there (contract R23). There is one way out of the page, `#out` in `desk.ts`; it takes the list from `writesOver`, never from the view that made the press. What is not on the page and is no word of his own is therefore asked about, not overwritten. Tests: R23 in `saw.test.ts` (each form of press beside a list written by hand), S3, S4.
- R37: A later press of his on the same thing rests on what his earlier one left, so his own words ask him nothing. A press that was perhaps sent already is never changed. Tests: R23 in `saw.test.ts`.
- R17: A new version is loaded only when nothing is under way: nothing in his hand or open sheet, no marks, digits, reason or reminder open, no dirty tool (new or unkept edits keep a tool dirty even after an earlier kept press), and nothing keeping, sending, carrying a photo or waiting in a 6-second take-back moment. Tests: T2, K18.1, K22.5.

Shape and look

- R18: The layout comes from width, height and fold, never from the name of a device: all pupils, one pupil, folded with the digits below, or a closed cover with one figure. Tests: L6.
- R19: At every size of the contract and one made up, light and dark, in both languages: no error, nothing sideways, no letters under 17 px on a phone unless he sets the text smaller (down to 11, his, 2026-12-26: then every word follows, and none is under 11), no target under 48 px, no button covered (viewport sets `interactive-widget=resizes-content` so the foot stays above the phone keyboard), no word outside its button; also with letters of 24 and of 11 px and with long titles. Tests: K22.4, small-text; `proof sizes`, `proof letters`, `proof long`.
- R20: Every colour he can choose gets an ink of at least 4.5 to 1. Two pupils of a part never share a colour he has not chosen. Tests: L7.
- R21: The page asks no address outside itself, for letters or for anything else. Tests: every part of the proof.
- R22: 3D lies beneath the page and is loaded afterwards: the first press does not wait for it, and where it is missing or slow the drawn relief stays. Tests: `proof bench`.
- R23: At rest nothing is drawn. The first press ends the opening movement. Who wishes no movement sees none. Tests: A1, A2, A3; `proof bench`.
- R24: The names of all others, or of all, blur by a button and by drawing the head bar down. Tests: `proof line`.

The frame

- R25: Every job kind of the contract hangs in the frame by `jobOf(kind)`, with its own view and presses. The frame names none, and one that does not exist yet hangs in it without a change there. A kind that has only its name yet (`UNBUILT` of the contract) does not hang there. `Pupil.rest` keeps `book` rows so open steps on an in-use book (`n > 0`) make their tool hang out on the shelf, while `book` rows stay out of `collected` and settled books (`n <= 0`) do not hang a lane tag. Tests: F1, F2, K21.
- R26: A press that no part carries out yet is shown and is off. Tests: F2.

The drawer of a tool. `Qn` are the rules `Rn` of [jobs.md](jobs.md), tested in `screen/tests/jobs/`; `jobs <part>` is a part of `screen/proof/jobs.mjs`, which walks every tool that brings a file in `screen/proof/jobs/`.

- R38: A tool is its pupil's bed pulled out of the bench. The sheets lie on it as one roll, reached by scrolling; below them the foot, always at the same place, where the ball of the board runs over five stations, Pressed, Kept, Its turn, On its way and Read back, and the state stands in words. A tool without an effect outside has the first two. Tests: Q1, Q4, Q8, Q9; `jobs states`, `jobs sizes`.
- R39: `standOf` (`stand.ts`) alone makes state, keys and ball out of what the service has said. No view decides a state, and no state is told by a colour or by the ball alone. Tests: Q8; `jobs states`.
- R40: The main button sends the press that the service made for exactly the draft on the page, and says why when it is off: locked, first use, restored and not looked at, no line, being made ready, not all of it seen. A tool without effects that defines its own press may still wait for the line, but is off while the draft is not ready (`being_made_ready`), while a judgement on its object is held (`held`), when `answer.code` is set, or when the store is `restored`. `OpenJob.beside` exposes `jobAnswer.beside` (dropped when a `screen_only` drawer closes), and `InventedJobs` computes it with the shared `besideOf`. The same press again while the first one waits does nothing. Tests: Q3, Q4, Q8, Q13, `k8.test.ts`; `jobs rest`.
- R47: What came to its end while there was no line, or before the page was opened, is read from the whole board (updating stale cached effects and dropping ones absent from their part's whole board); a line that breaks before the answer says that nobody knows, never "Not sent". Per-effect inputs (`number`, `no_number`, `printer_stopped`) are scoped to their effect and cleared on the next effect. Tests: Q8, K18.5, K18.9; `life line`, `life closed`.
- R41: Two messages for one act: the second goes only after `kept` of the first and only if the new draft shows what he saw; if the first fails to start, is refused, questioned or cancelled, the pending second is cleared. Tests: Q2, K18.9.
- R42: After a restore the tools that send are off until he has pressed "I have looked", that press sends nothing again, and any pre-restore `confirmed` digest is cleared so nothing confirmed before the restore still reads as confirmed. Tests: Q8, Q12, K18.5.
- R43: A choice against a rule is on the page at once and is kept on the device, going out with his answer, with the next thing he does, or after five seconds (a page that dies meanwhile sends it when opened again). A correction whose reason is still missing waits without a timer and is not kept on the device; "Never mind", closing the tool, going to another pupil, or reloading the page drops it with a word (only the tool name is kept for the reload notice). Neither can go first and the reason follow (contract, "Changed where parts 2 and 3 met"). "No reasons today" lies with his settings. Tests: Q6, Q7.
- R44: What a rule proposes is said by a slip above the keys and by a ring and a word on the one key; hidden, the slip says only that there is a proposal. Tests: Q5, Q89.
- R45: "Not here", "For next time" and "Read today" are on every pupil's bench. Local absence state is scoped to the board day so yesterday's absence never shows after midnight, while yesterday's unfinished clinic, print, exam or paper/report upload remains visible (contract R11). "For next time" and every edit field of the frame count UTF-8 bytes (`bounds.ts`) while typing, refuse over-limit text before sending, and keep typed text until `kept`. Tests: Q16, Q84, Q86, K18.7, K18.8; `jobs bench`.
- R46: One pad marks every paper (`views/pad.ts`), one tray shows every item (`views/items.ts`); neither knows a job. Tests: `pad.test.ts`; `jobs states` of the invented sky sheet.

A day without a lesson

- R70: A board that came and is empty is not waiting. `desk.stands` is `waiting` (no board), `lesson`, `part_empty` (only the other part has a lesson; one line says so) or `no_lesson` (nobody of `board.next` comes on the board's day). Tests: `empty-day.test.ts`.
- R71: On a day without a lesson the page shows the day, that there is no lesson, for a closed day its reason from the calendar, the next lesson day with its parts and pupils, the tools that need no class, records not saved, the week report while one is due, and everybody's card by name. A press on a pupil of the next lesson opens the bench with its tools; anybody else has the card. Tests: `empty-day.test.ts`; look: `today=sunday|closed|half` of the trial page.
- R73: The days of the class stand with the class and on a day without a lesson: five weeks from this Monday, with what the calendar says and where lessons are. A press takes one day, a second one all days between; then he says closed, month exam, extra lesson or as usual, with a reason from a key or typed. Before he presses he reads the sentence of the record's memo, made by `calendarNoticesOf` alone, and the names of who has a lesson on a day that he sets. Each day is a press of its own (`set_day`); a refused one is marked on its day and goes again alone. "As usual" takes back. Tests: `class-days.test.ts`; look: `refuse=<day>` of the trial page.
- R74: The label of a day is his reason, or the plain Korean word of its kind (`DAY_LABELS`); a word of the page never goes out, and an empty label neither, for the store refuses it (`text_empty`). Tests: `class-days.test.ts`, Q20.
- R72: After ten seconds without a board, or as soon as it is known, the page says what is missing and offers to try again. Tests: `empty-day.test.ts`; look: `today=never`.

The invented class

- R27: The invented class answers each verdict as the store of the contract does, and every press the board makes is taken by that store. Tests: S2, S3, S4, B10.

## Interface

Commands, in `modules/gang-a`:

| Command | What it does |
| --- | --- |
| `bun test screen` | the tests above, without a browser |
| `bun screen/build.ts <directory> [--one]` | the page into a directory outside the module; `--one` makes one file, `gang-a.html`, with the invented class in it |
| `bun screen/invented/make.ts [--check]` | the invented board out of the contract's store, or compares it |
| `GANG_A_PLAYWRIGHT=<directory> node screen/proof/served.mjs <store> <built page> <new directory> <part> [--day=] [--size=] [--pictures=]` | the page served by the real service on a COPY of a store: `board`, `taps`, `aside`, `before`, `time`, `look`; ends all it started |
| `GANG_A_PLAYWRIGHT=<directory> node screen/proof/life.mjs [pictures] [part ...]` | the invented job, brought in as a part brings its own, on the real service and runner with the false edu-ops: `life`, `line`, `closed`, `refused`, and `speed`, from the press to what he sees and apart from it until the store has it |
| `GANG_A_PLAYWRIGHT=<directory> node screen/proof/jobs.mjs <gang-a.html> <part> [pictures] [job]` | the drawers in a real browser: `states`, `sizes`, `count`, `keys`, `rest`, `bench`, or `all` |
| `GANG_A_PLAYWRIGHT=<directory> node screen/proof/run.mjs <gang-a.html> <part> [pictures]` | the page in a real browser; parts and pieces stand at its head, `time` without the emulated graphics card |

Address: `[?day=YYYY-MM-DD]#/<lesson part>[/<pupil>[/<unit>[/<section>]]]`; `before` as the unit is the work from before his time.

For a job: `desk.give(press)` sends a press that lies on no plate; `desk.said.get(tap)` says how it stands, and only `kept` may be shown as saved or sent. `JobShown.answer` holds the press for the draft shown.

Measured on 2026-12-24 with `served time` on a copy of the real store, a day with few pupils, five openings: from the address to the first plates 0.4 s on a PC (2.2 s the first time after a start), 1.1 s with a quarter of the processor; from a press to the changed page at most 24 and 89 ms.

Measured on 2026-12-25 with `life speed`: seen after at most 18 ms on a PC and 35 ms with a quarter of the processor, also when the store needs 3 s more; kept after 0.1 s and 0.2 s in the middle, 0.27 s at worst. Until it is kept the plate has its folded corner and the counter says "Not sent yet: 1". An item that is judged anew after "Take back" needs two calls, because no row names the word that was taken back.

In a drawer: `Ctrl+Enter` the main button, `Esc` closes; on the pad digits take a number, the space bar ends it, `B` makes it blank, `Backspace` takes the last one back.

Keys: digits take an item; `D` done, `N` done without working, `P` checked on paper, `A` assumed, `W` waived, `O` open;
`R`, `X`, `B` mark a written answer right, wrong or blank; `Backspace` or `Ctrl+Z` takes back; `Esc` lets go or goes out; `L` list; `H` hide;
`PageUp` and `PageDown` the pupil before and after; arrows to the next press in that direction.

What `gang-a.html` takes after `?`: `full=<n>` that many open items, `long` a book with long titles and many units, `drawn` no 3D, `patient` 3D also where it is slow, `bare`
without the sheet that switches the line, `job=<kind>` a job of the contract that lives its whole life from its own example.

How a later part comes in: by files found by their name, `screen/jobs/<job>.ts` with its `Face` (and `.css`, `tests/jobs/<job>.test.ts`, `proof/jobs/<job>.mjs`): which rows wait for it, its
input, what its presses do and, if the blocks of the contract are not enough, a drawing of its own. Two invented jobs are the pattern: `invented/star-map` with an effect, `invented/sky-sheet` with the pad and the cards.

## Not included

- [Save], [Print] and [Send] themselves: their rules are here, their buttons come with the jobs.
- `tailscale serve` itself: in the proof a small proxy stands in its place.
- A real phone, a real fold, a real graphics card, and the Android shell.
- Sound: a setting for it exists in the contract, but the device port has no part that makes one.
- The proposal "a done may be wrong": the rows of the board do not carry it.
- The work of the ten jobs. Until its part is built, each shows its own example, marked as one.
- After a page is loaded again: the two texts of a refusal beside each other, when it was refused before. The tool then says why, and shows what stands there now.
