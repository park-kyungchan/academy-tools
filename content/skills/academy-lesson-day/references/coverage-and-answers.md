# Coverage per unit, and answers for marking

## 1. Coverage table (`소단원별`, `누락`, `빠진 것`)

Make it when the teacher asks which clinics, DTs or unit tests are missing, before a finished book goes to the vice-principal, and before a book report.

1. **Rows.** Every 소단원 of the book in book order, from the pinned structure (`/opt/edu-ops/current/data/textbook-structure.json`) or, for a book it lacks, the table of contents (`field-lessons.md`, "Books outside the textbook structure"). Each 대단원 ends with two rows of its own: the unit total in the book and the server unit total print. They are different papers (`paper-kinds.md`).
2. **Columns** (teacher, 2026-12-23). `소단원` (number **and name**), 교재 섹션 (필수/유형/실력 score), 클리닉 and the teacher's completion judgment, DT 기본, DT 발전. Every cell says whether it was done, not only its score: a score alone means "attempted, no judgment recorded"; append `완료 M-D` when a record of that date says so. The two unit totals (in the book, server print) each show score, date and completion, on their own lines.
   - **Where the judgment is.** Read the whole `progress` and `homework` of the DailyRecords of the book's period and the lesson notes. Do not search for the word `클리닉` only: `3-2 기본문제·실력쌓기 오답풀이 완료` is a completion too (2026-12-23: that search reported gaps that the record had closed).
   - A record that closes homework without naming the unit ("숙제 오답클리닉 완료") is `추정(M-D)`, never `완료`. A printed clinic without a completion record is `출력함·완료 기록 없음`.
3. **Reads.** `edu-ops textbook-results <student> --book-no <n> --course-key <k> --out <f>`; `edu-ops assessments <student> --since <first lesson of the book> --items --out <f>` (the default window hides older attempts); `edu-ops paper search --unit <u> --kind server_dt_zt` for the codes; the memory (`brief`, notes, reminders) for what the teacher closed; the paper ledgers for what was printed. No command lists a student's clinics: take them from the ledgers, the memory's `clinic` observations and the clinic attempts in `assessments`; a clinic found in none of them is `미확인`, not missing.
4. **One state per cell**, never blank:

| State | When |
| --- | --- |
| `완료 <score> (<date>)` | an attempt on the server without 서술형 items, or one with a final score in the memory (`grades`) |
| `서술형 채점 대기 (<date>)` | an attempt with 서술형 items and no final score yet |
| `완료(교사)` | the teacher said so, with or without a server row |
| `제외(교사)` | the teacher waived it |
| `출력함·미응시` | printed in a ledger, no attempt |
| `미응시` | the paper exists, no attempt |
| `시험지 못 찾음` | no code found; not the same as none exists |
| `미확인` | not read, or the read was partial or refused |

5. The teacher's word wins over the server for completion. No server row does not prove the work was not done: papers solved on paper are often not entered. Put those under "입력 누락 가능", apart from the real gaps.
6. **Form.** One markdown table per 대단원 in the reply, headed with the unit name and its two totals:

   ```text
   **<n>단원 <이름>** — 교재 내 총괄 <점수> (M-D) · <판정> / 서버 프린트 총괄 <점수> (M-D) · <판정>

   | 소단원 | 교재 필수/유형/실력 | 클리닉(교사 판정) | DT 기본 | DT 발전 |
   |---|---|---|---|---|
   | <n-m> <이름> | 100† / 91 / 못 찾음 | 완료 M-D | 100 · 완료 M-D | 인쇄 M-D · 미응시 |
   ```

   `†` marks a section with 서술형 items (upper bound). Show the whole table by 대단원, then the gaps as a short numbered list with paper codes, ready for "전부 출력해". Propose no clinic from a DT/ZT attempt.
7. **The full answer has all of these, asked or not** (teacher, 2026-12-23). A request for the table (`소단원별`, `누락`, `full 출력`) gets, in this order:
   - per 대단원, the table with **both** totals in its heading: `교재 내 총괄` and `서버 프린트 총괄` (with the code). Neither is left out: a total with no attempt reads `미응시`, `출력함·미응시`, `대체(교사)`, `제외(교사)` or `시험지 못 찾음`; a retake shows every sitting with its date;
   - a `학력인증평가` line for the grade and term, one of: `<score> (<date>)` or `서술형 채점 대기` or `응시 중단`; `봐야 합니다` with the 학기용 code when the last series volume of the term is finished and there is no attempt ([book-close.md](book-close.md) section 3); `아직 아님`, naming the volume still to be done;
   - a `교재 리포트·제출` line: report filed or not and why, submission proposed `제출` or `보류` with its condition (book-close.md sections 2 and 3);
   - the open reminders about this book or these tests;
   - the gaps as a numbered list (`없음` when there is none), kept apart from "입력 누락 가능".
8. **A waiver lasts.** When the teacher closes a gap ("기본만으로 마무리", "두 번 본 것으로 처리"), write it at once as a lesson note (`edu-academy-memory note`, `teacher_confirmed`) with book, unit, what is waived and why, and never list it as a gap again. It changes no server record; say so when a book report will still show the gap.

## 2. Answers for marking (`답안 출력`)

The answers go to the terminal, not to the printer. They are written to no file, ledger, memory or Drive, unless the teacher asks for an answer PDF.

1. **Find the item labels** (`lectureKey`), in the paper's order:

| The teacher names | Labels from |
| --- | --- |
| a paper code | `edu-ops paper <code>` -> `data.examList[].lecture_key` |
| a clinic made earlier | the ledger row or manifest of the day it was made (none: the reprint cache, `field-lessons.md` "Merging clinics") -> `edu-ops pdf merge --clinic <attemptId> --dry-run`; merged clinics keep the merged numbering |
| a section or total inside the book | `edu-ops textbook-results <student> --book-no <n> --course-key <k> --unit <u>`, or `edu-ops assessments <student> --testing-no <n>`, once the student has entered it; else `edu-ops paper search --unit <u> --kind book_linked`; nothing found there: ask for the code on the page |
| label numbers | as given |

2. **Official answers:** `edu-ops items <label> <label> ...`, about 10 labels a call -> `data.answers[].answerLiteral`, joined by label, never by position. For a choice item the last number is the choice: check one such item against its card before showing the table (`curl -fsS -o <scratch file> <cardUrl>`, then look at it; this is not an LMS call). Name every label in `notFoundLabels`.
3. **Worked solutions, always, unasked** (teacher, 2026-12-29): `edu-ops item-bank text <labels>` gives `stem`, `choices`, `answer`, `explanation`. It is a transcription by a vision model: solve every item yourself and compare with the official answer. If they differ, look at the card, then show both answers and say so at that item; never smooth it over.
4. **Form:** one block per item, in the paper's order, titled with the paper's name and code: `**<번호>번** (<유형>) 정답: ③ 24` (choice and value when known), then `풀이` with every step from the condition to the answer. Never shorten it or offer the long one for later; a paper too long for one reply goes on in the next at the next item. Mark 서술형 items: the answer is given, the marking is the teacher's.
5. When the teacher then reports the wrong numbers, repeat them back.
6. **No answer found:** say which source was read and what is missing. 개념예제 of a book have no server attempt; a stored index of the book may exist under `/var/lib/academy-read/edu-ops/files/index-*.json` (labels only; answers come from step 2). Never fill a gap with your own solution unless it is marked as yours.
