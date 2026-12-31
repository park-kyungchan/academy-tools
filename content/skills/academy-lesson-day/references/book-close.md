# Closing a book: gaps, submission, reports

Run this at every class preparation of a student whose book or term is ending, without being asked (teacher, 2026-12-23). At preparation the table goes to the day's checklist file and each open gap or proposal is one decision line of the reply.

## 1. Gap judgment, per 소단원

The table of [coverage-and-answers.md](coverage-and-answers.md) section 1: book sections, clinic, DailyTest 기본, DailyTest 발전, and per 대단원 the total in the book and the **server** unit total print (never the book one).

- Two volumes can number a 대단원 the same (term 1 and term 2 both have 4-5). Match a section by the volume's own paper block, never by the number alone.
- An `assessments` `taken_date` of null (`day not known`; `lesson plan` `takenDate` copies it) is a day the LMS did not give: take it from `textbook-results` `applyDate` (book sections only), else check the DailyRecord, the paper ledger or the memory observations.
- A DailyTest that already has a server score is not sat or printed again, whatever an earlier `lessonMemo` planned; its wrong items are still told in class, and a 서술형 score stays `서술형 채점 대기` until the teacher's final score is in the memory grades.

## 2. Submission to the vice-principal (부원장)

Propose `제출` or `보류` from records, with the missing items as the condition. Never decide it. A volume is ready when every 대단원 has its total in the book and its server unit total, and no section, clinic or DailyTest gap stays open or unwaived. A 학력인증평가 counts only when the server has the attempt; say when there is none.

## 3. Reports

The teacher fixed this on 2026-12-23. Do not ask which reports to make or when a book is submitted.

| When | Reports |
| --- | --- |
| A volume (교재 한 권) is finished | the book report of that volume ([reports-drive.md](reports-drive.md) section 1); the volume is proposed for submission then |
| The term ends (volume 2 is finished; volume 1 was submitted when it ended) | the book report of volume 2 **and** the report of the 학력인증평가 attempt |

There is no combined term report: never build one. The 학력인증평가 report is `edu-ops report formative <studentKey> --testing-no <n> --out <json>` then `edu-ops pdf report` (the report type the LMS names). Find the attempt by its title in `assessments`; when the server has none, say that the report waits for the test.

**Say that the test is due, unasked** (teacher, 2026-12-23). When the last series volume of a term (`한 학기의 마지막 시리즈 교재`, e.g. `5학년 1학기(시리즈 2)`) is finished, or will finish at today's lesson, and `assessments` holds no 학력인증평가 attempt of that grade and term, say `학력인증평가를 봐야 합니다` as the first decision line of every preparation, check and report about that student, with the grade, the term and the 학기용 paper code (`edu-ops paper search --query 학력인증`; a `재시험용` paper is not the first sitting). Read the recent DailyRecord `lessonMemo` lines too and say whether one names the test. Open a reminder that stays open until the server has the attempt. The notice does not wait for a question; filing and printing still wait for the teacher's word.

## 4. Gates: stop at each

The teacher's 2026-12-23 instruction is the ask for the judgement, the proposal and the local draft. It is not an approval to file or print: for these reports this order replaces the rule that a request naming a paper approves its filing ([print-defaults.md](print-defaults.md)) and the run-through of [reports-drive.md](reports-drive.md) section 1.

1. Render the draft locally, add its ledger row, show it, **stop**.
2. Gate 1: on approval, upload to the student's own folder (`04-학생별/<학생>/<date>`: `academy-gdrive-upload --kind student_paper --file <pdf> --student <name> --date <d> --title '<교재 학습 리포트 <book> | 학력인증평가 리포트>' --version <label>`, where `<d>` is the lesson date the report is handed out; on an earlier day wait, never file early), read it back, **stop**. This destination, not `01-리포트/01-교재 학습`, is the teacher's word for a report made at a book or term end.
3. Gate 2: `edu-ops print plan`, show the plan and its sha, **stop**.
4. Only after the teacher approves that plan: `edu-ops print apply --plan <f> --approve <planSha256>`.

An approval covers only its own gate.

## 5. A new book is handed out

The office (`행정`) has to hear of it every time a student takes a new book (teacher, 2026-12-29). In the same turn write the draft for the office (student, book and volume, day), show it, and open a reminder of kind `follow_up` that closes when the teacher says it was sent. Sending waits for the teacher's word.

## 6. A later look on the same day

When the teacher asks for what is new since the last read, read again with `--fresh` (a cached read repeats the old snapshot) and report only new attempts (by `testing_no`), changed scores or wrong items, new pre-study uploads and changed DailyRecord fields. Never decide "new" by `taken_date`. Keep the first read's `--out` files as the base.
