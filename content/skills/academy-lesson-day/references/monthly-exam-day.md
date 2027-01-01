# Monthly exam week (`월말평가`): roster, exam, marking, record

Read when the teacher asks for the exam roster (`명단`), prepares an exam lesson, marks a monthly exam or asks for the points (`배점`). Making and saving the paper: [commands.md](commands.md) "Monthly exam paper" and [paper-writes.md](paper-writes.md) section 3. Choosing items: skill `academy-item-selection`.

## 1. Roster and timetable

1. Start from the exam days the teacher names and the open reminders of those days ([inquiries.md](inquiries.md)).
2. For each active student of the roster collect: school grade, class (`1부`, `2부`), the regular lessons on the exam days, known absences and closures (the lesson directory's standing calendar). The school grade is not the grade of the book the student studies. Take it from the memory or an earlier monthly exam line of a DailyRecord; when no source holds it, leave the student out of the text, list them as not placed and ask.
3. Exam length (teacher, 2026-12-21): 초3 is 80 minutes, 초4 and 초5 are 100 minutes. Ask for any other grade. Check that the exam ends before the class does.
4. One regular lesson in the exam days: propose that day. Several: propose the first and name the others. None: list the student as not placed and ask; never move a student to another day alone.
5. Give the text in the teacher's own form, ready to copy, and beside it (not in it) why each student is placed or left out:

```text
<M>월 월말평가 시간표

<M/D>(<요일>) - <학년>학년 <n>명/<학년>학년 <n>명

1부

(<학년>학년)
<이름>

2부

(<학년>학년)
<이름>
```

One grade block per grade, lowest first; a class with nobody is left out, a day with nobody reads `<M/D>(<요일>) - 없음`. The counts in the day line equal the names under it. The teacher sends it. Keep the draft in the day directory and one reminder with the placement; when the placement changes, change both.

## 2. Before the exam lesson

- One line per student in the checklist: grade, start and end time, the paper (code, title, student version), what is done in the time left, and the homework check that still has to happen.
- The paper: teacher-made papers are found through the reminder or the paper ledger of the day they were made. For a grade whose paper another teacher made, ask for its code; never pick one by title.
- The student version carries no QR code, no difficulty and no answer. The teacher version carries the item labels. Look at the first page as an image before printing to confirm which one it is.
- **Time signals, unasked** (teacher, three times on 2026-12-29 and 12-30). When the teacher says that the exam starts, set a signal in the session for 50, 40, 30, 20 and 10 minutes left and one for the end, and give their clock times in one line. Each signal says who sits which paper and how many minutes are left.
- Printing is a gated step (G2) like any other.
- A student who will not sit the exam: ask whether there is a makeup date. The `lessonMemo` then says so in the teacher's words.

## 3. Marking

1. **Student, paper, points: show them first, without being asked.** Name the student and the paper being marked; ask when either is not clear. The printed paper does not show difficulty or points. Read them from the exam-points reminder or the points file it names, and print a table: item numbers, answer type as the source gives it, points each, subtotal. The total must be 100; if it is not, say so and stop.
2. Two sources that disagree (an older reminder says "ask at marking", a newer one holds a table): show both with their dates, say which is newer, ask which one holds, and close the other.
3. No points stored: propose a split that totals 100 and wait for the teacher. The same difficulty need not get the same points.
4. The teacher marks. Take the wrong item numbers and the points given for the `서술형` items they name. A `서술형` item they do not mention is fully correct (teacher, 2026-12-29 and twice on 12-30: `미언급 서술형은 만점`): give it full points and do not ask. This holds only for the paper exam the teacher marks by hand and reports here; an attempt on the server with written items stays `서술형 채점 대기` until the teacher's final score. Never judge a written answer.
5. Show the sum (100 minus each loss) and name in it the `서술형` items counted as full because they were not mentioned. Repeat the wrong numbers back in the same message.

## 4. After marking

- **Memory.** If the exam is an attempt on the server, record it with `edu-academy-memory grade` as [scores.md](scores.md) says. If there is no attempt, there is no `ass_no` or `testing_no`: write a lesson note with the score, the wrong numbers and the points table used. Never invent an identifier.
- **LMS.** No command enters a paper exam's result yet. Say so; the teacher enters it in the client.
- **Selection journal.** When every pupil of the paper is marked, append one `result` line a slot from the teacher's marking (`academy-item-selection` section 4, source `marking <YYYYMMDD>`, `request` the key of the message in which the teacher gave the marking), so that the next selection can cite it. Find the slot of a printed number by the item that stands there in the paper; write no line when that is not known. A `서술형` item without full marks counts as wrong. An exam sat on several days gets one line a slot and day. Until then the result stands in the lesson note.
- **DailyRecord.** The exam is written as `월말평가`, apart from every other test (writing rule M9). The score goes in only when the teacher says so, and it is the final score.
- **Wrong items.** Ask when they are gone over: today, homework or the next lesson; the last two get a reminder in the same turn.
- Close the roster, points and marking reminders that are done, and any older one they replaced.
