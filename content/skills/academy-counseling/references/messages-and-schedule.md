# Message drafts and schedule changes

Read when the teacher asks for a message to a parent, the office manager (`실장님`) or the vice-principal, or when a lesson day, a special class (`특강`) or a vacation changes a student's schedule.

## 1. Who sends

The agent never sends to a third party. It writes the draft; the teacher checks it and sends it (teacher, 2026-12-22). A request to send it to someone else ("실장님께 보내") changes nothing in that rule: say in one line that the teacher forwards it. Only when the teacher asks for the draft in LINE, put it in the teacher's own chat with `line-ctl` (skill `line-gateway`); the channel is named in `/root/workspace/work/edu-lessons/STATE.md`, section "LINE messages". No other channel is ever used. Alimtalk is not covered here: it has its own gate (`academy-dailyrecord-authoring`).

Show a revision in the terminal and put a version in LINE only when the teacher asks for that, so that the chat does not fill with old drafts.

## 2. Before writing

List for yourself, each with its source: who reads it, what the reader already knows, what was agreed and by whom, what is still open, what the reader is asked to do, what happens next. A missing fact is a question to the teacher or an open point in the draft, never an assumption: a start date, an attendance or a fee nobody has confirmed is not written as settled. Write the draft at once and put the open questions under it, outside the text to copy; ask first only when the answer changes the whole message.

## 3. A message to a colleague

1. Subject in the first sentence: the student (grade) and the matter.
2. Context, enough to understand it without a call: the decision, the dates, the present lesson days and what collides.
3. What the teacher proposed and whether the parent agreed. Keep the two apart: "제안드렸고", "동의하셨습니다".
4. The ask, as a request, with the options that are still open (one, when only one is left). Name what has to be decided, not how the reader does their own work.
5. What the teacher does after the answer. What happens if it is not possible goes in when the teacher said it; otherwise it is one of the questions under the draft.

Tone: polite `합니다체`, soft but direct; one or two softeners in the whole message. No list of steps for the reader, no headings, no internal codes or tool names.

## 4. A message to a parent

- The body only: no introduction of the teacher, no notes, no appendix (teacher, 2026-12-21).
- Schedule notice: what was decided, first date, days and times, dates without a lesson, what the parent has to do. Write the final notice only when every fact in it is confirmed. Asked for earlier, name what is still open and offer a short interim message ("확인되는 대로 안내드리겠습니다") instead of a final text with blanks.
- Test analysis: the result; what is secure; two or three points to work on, each with its item numbers and what the student did; the plan with dates. Read the item results first, and use the score of record. Describe the work, not the child. No comparison with other students. This form is a pilot: keep what the teacher changes as a lesson note.
- A file goes to Drive only when the teacher asks (`02-상담기록`).

When the teacher corrects the tone, change the tone only; facts and order stay unless named. "직전쪽으로" means closer to the version before.

## 5. A schedule change

1. Write down the present state: regular days and class, the new event (days, times, first and last date, closed days), the student's vacation, closures (the standing calendar in `/root/workspace/work/edu-lessons/STATE.md`), and whether the change is for a period or for good (ask when the teacher did not say).
2. Check the collision by date and time: same day, overlap, too short a gap between the two. Count the sessions that are left from each possible first date.
3. Give the options with what each one costs: which lessons move, who else is in that class, which weeks stay as they are. Mark what only the office can answer (seats, fee, room).
4. Order of agreement: teacher, then parent on the proposal, then the office, then the final notice to the parent. When the teacher reports an agreement, record it in the same turn: `edu-academy-memory counsel result` when that counseling was prepared (`counseling_missing` says it was not), else `edu-academy-memory note`; and, while a point is still open, keep one `follow_up` reminder that names it (commands: `SKILL.md` section 2, skill `academy-lesson-day` section 2 step 6).
5. Nothing changes in the memory's class slot, the homework deadlines or the standing calendar until it is confirmed. Then show the teacher the changes to these three, make them at the teacher's word, and check every open reminder and homework deadline that used the old days.
