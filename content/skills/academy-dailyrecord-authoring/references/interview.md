# The field interview (`DailyRecord 인터뷰`)

Read when a lesson ends or the teacher asks to fill the DailyRecord. The aim is few questions, each with its answer already proposed, not a form to fill in.

## 1. Read before asking

Wait until in-class work and test grading finish before the first live draft. Per student, in one script: the open day file and checklist, `edu-academy-memory brief` and `due` (its JSON in a file is `draft --memory-due <file>`: the due notices stand as proposals), today's reminders, today's attempts, clinics, DT/ZT papers and pre-study (the draft command reads these), the homework of the `직전 수업일`, the next open lesson from the standing calendar. Run `edu-ops dailyrecord draft` once with the words the teacher already said today (a notes file first passes `edu-ops dailyrecord check --notes <file>`, offline; without `--teacher-notes` when there are none); it writes nothing and shows what is still missing. Never ask what these answer, and never ask again what the teacher said earlier today.

## 2. Ask

Use the CLI's question tool (`AskUserQuestion` in Claude Code) without being told to. One student at a time when several are waiting, unless the teacher answers for all of them together. Drop every question whose answer is already known. The tool takes four questions a call: rows 1-4 go first, what is left of rows 5-6 in a second call right after. Row 6 is asked now, so that the StudyReport does not need another round. No open question is dropped for lack of room. Each question shows the proposed value and where it comes from.

| Order | Ask | Propose |
| --- | --- | --- |
| 1 | What was done, and what was left unfinished | the draft's `progress` lines; name each planned item with no evidence |
| 2 | Homework and deadline | the unfinished items and the next section; the deadline is the next **open** lesson, with the volume for a closure gap |
| 3 | Grade of the previous homework, and the DT score code | the draft's suggestion with its rule; no suggestion: list the choices |
| 4 | Notices for the parent (`lessonMemo`) | closures, exam day, schedule notices that are due; "없음" is a choice |
| 5 | Attendance | `Y` when the teacher worked with the student today; the teacher confirms |
| 6 | `total_eval` for the StudyReport | no proposal: the teacher chooses every time |

An answer in free text can hold several fields and corrections to another student: sort them, and show how each was used. A proposal is not an answer: a code or grade the teacher did not confirm stays out of the notes file.

## 3. After the answers

1. Write the notes file, run `edu-ops dailyrecord check --notes <file>` offline, draft again, show the diff in the form of `SKILL.md` section 3 and ask for the save.
2. A later change ("3번이 아니라 4번") changes that one point; show only the changed field.
3. Everything left for another day (wrong items, a paper not taken, a check not done) gets a reminder in the same turn: `edu-academy-memory remind open` with the student, the next open lesson as `--lesson-date` and what is needed to do it (paper code, item numbers). Say which ones were opened. The teacher's word that it is for next time is enough; do not ask again.

## 4. "발송까지" (teacher, 2026-12-22)

When the teacher says in this session that the work may go through to the sending ("발송까지 해", "계획 미리 승인할테니 발송까지 해"), that one word approves, for the students it names and this lesson date only, the StudyReport save and the Alimtalk send. Without it each has its own approval. A pre-approval that does not name the sending is not this word, nor is "스터디리포트 생성까지": each plan is then shown and approved. No time named means sending at once. The word does not cover the DailyRecord save itself: that needs the approval of its shown draft, which may be given in the same message once the draft was shown.

Under that word, run each step with its own plan and its own `planSha256`, read each back, and report once at the end. Stop, show and ask before the next write when:
- `total_eval` or any field needs the teacher;
- the text of a plan differs from the DailyRecord the teacher approved;
- a plan carries a warning (the commands call some of them non-blocking; under this word they stop the run), or any command refuses (one refusal is expected: `alimtalk plan` answers `study_report_not_created` before the StudyReport exists; go on with `studyreport plan`), `alimtalk_already_sent` and `alimtalk_other_notice_unexplained` included (neither a resend nor an `--other-notice` is ever covered: each needs the teacher's word for the row the refusal names; `edu-ops alimtalk list <student>` shows what was sent);
- a save or send answers `unverified`: reconcile or read back first, never repeat;
- the student, date or time of sending is not the one the teacher named.

One student stopping does not stop the others, except when the cause is shared (login, lock, LMS down): then stop them all. Record the teacher's word with `ap request` (`op: record`; form: `ap request --help`) before the first write.
