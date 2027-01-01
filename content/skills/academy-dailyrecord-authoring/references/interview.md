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

## 4. Nothing goes out before the teacher has seen its final words (teacher, 2027-01-01)

The StudyReport save and the Alimtalk send each have an approval of their own, given after the plan was shown in this session in its final words: the texts as they will stand, the student, the date and the time of sending. An approval names that plan (its `planSha256`) and covers nothing else. When a plan is made again, for whatever reason, it is shown again and needs a new approval. The DailyRecord save needs the approval of its shown draft as before.

An `alimtalk plan` holds no text: it names the report, the student and the time, and what the parent reads is the StudyReport behind it. So show beside it the texts and the assessments of that report: from the saved `studyreport plan` when the report was made from it in this session and nobody changed it since. When the report was made or changed by hand in the LMS, or you cannot tell, ask the teacher to open it there, and send only after he says that he has read it. Without the words, an approval of the plan is not an approval of the message.

His earlier rule of 2026-12-22, that one word ("발송까지 해", "계획 미리 승인할테니 발송까지 해") covers the save and the send, has ended. When he says it now, it means: go on without a pause between the steps, show each plan as soon as it stands, and wait there for its approval. Never take it as the approval of a text that he has not seen, and never send on it.

A text message to a parent is not sent by an agent at all: prepare the wording and the number, and he presses send himself.

Run each step with its own plan and its own `planSha256` and read each back. Stop, show and ask before the next write also when:
- `total_eval` or any field needs the teacher;
- the text of a plan differs from the DailyRecord the teacher approved;
- a plan carries a warning, or any command refuses (one refusal is expected: `alimtalk plan` answers `study_report_not_created` before the StudyReport exists; go on with `studyreport plan`), `alimtalk_already_sent` and `alimtalk_other_notice_unexplained` included (a resend and an `--other-notice` each need the teacher's word for the row the refusal names; `edu-ops alimtalk list <student>` shows what was sent);
- a save or send answers `unverified`: reconcile or read back first, never repeat;
- the student, date or time of sending is not the one the teacher named.

One student stopping does not stop the others, except when the cause is shared (login, lock, LMS down): then stop them all. Record the teacher's word with `ap request` (`op: record`; form: `ap request --help`) before the first write.
