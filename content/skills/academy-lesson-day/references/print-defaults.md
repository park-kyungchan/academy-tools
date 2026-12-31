# Print, file and layout defaults

The teacher's standing choices (2026-12-22). They fill the plan so that the teacher names only exceptions; they approve nothing. Every print and every LMS save still waits for the approval of its plan.

## 1. "저장하고 프린트까지"

| Point | Default |
| --- | --- |
| DT | 기본 and 발전 both, unless the memory holds a waiver for that student |
| Printed | student version, 1 copy, color, two-sided long edge |
| Answer version | rendered and filed when the paper is a clinic; printed only when asked |
| Drive | the student's folder of the day the paper is **used** |
| Title | book, 대단원 or 소단원 name in Korean, `기본` or `발전`; a paper filed by code with `academy-paper-file` keeps the name that tool builds, and the list shown says 기본 or 발전 beside it; no server identifier (`testingNo`, `attemptId`, `paperNo`); unit numbers and paper codes are fine |
| Old file | a remade paper replaces it: the new file is read back first, then the old one goes to the trash |

**"출력" has two meanings.** Lists, tables, results, answers and solutions go to the terminal. A PDF or a paper goes to the printer ("새 PDF 출력해줘", "프린트", "인쇄"). "Drive에 저장해" files and does not print.

**Filing.** File student papers to Drive only on the use date, never on an earlier prep day. The teacher's request that names the papers ("Drive에 저장해") is the approval to file them; a request to remake or replace ("다시 만들어", "교체해") is also the approval to trash the one file each replaces, unless that paper was already used in class: then the old file stays as its record until the teacher says to remove it (`paper-kinds.md` rule 10). Papers the agent proposes itself are filed after the teacher accepts the list. Filing has no `planSha256`; the ledger row and the readback are its record.

**The teacher can open a PDF only on Drive** (teacher, 2026-12-30). So never ask for the approval of a paper that is not there: say in the same message that it can be looked at once it is filed, and ask for that first. The yes is the approval to file; on a prep day it is also the explicit request that `--allow-early-filing` needs. Then give the link and ask about the paper itself.

Only some sections asked for: show those of the G1 plan and apply them with `lesson apply --only <testingNo,...>`.

One plan shows everything together: per paper one line with name, code, paperNo, kind, items, pages, versions, taken before (date, score) or none, folder, replaces; then sheets in total. Order: clinic saves (G1), render, look at page 1 (every page when the layout was changed), file, print (G2). When G1 and G2 are asked for in one message, show both plans as far as they can be known, and make the print plan after the render.

## 2. Layout

| Paper | Layout |
| --- | --- |
| Clinic, DT, practice set | `--dispose d4`: 4 items a page |
| Items with a long stem or a tall figure | fewer on that page; never shrink or drop an item for it |
| 서술형 items of an exam | 2 a page (`d2`) |
| Answer version | `line`, the default of `--answer-dispose`; `--dispose` sets the student version only |
| Monthly exam, student version | `edu-ops pdf merge --exam-preset student`: locks display flags to `0` (no QR code, no difficulty, no answers, no labels), enforces `obj -> sbj -> des` OMR order, splits non-`des` (`d4`) + `des` (`d2`) with contiguous `exam_no`, and joins with `pdfunite` |
| Monthly exam, teacher version | `edu-ops pdf merge --exam-preset teacher`: locks display flags to `1` (item labels, difficulty, code, answers and explanations), enforces OMR order, and splits `d4` + `d2` joined with `pdfunite` |

For a monthly exam, use `--exam-preset student` or `--exam-preset teacher` (refuses conflicting flags, `--variant`, `--create-answer 1`, or non-OMR order unless `--allow-non-omr-order` is explicitly passed). For any other mixed layout, render the parts apart and join them with `pdfunite` so the numbers of the second part run on (`exam_no` in the JSON of `--out-json`, rendered with `--input`); if they do not, do not file it. Look at every page as an image before filing a paper with a changed layout. The teacher judges the look: say what changed, not that it is good.

## 3. Redo and replace

- "다시 만들어", "교체해": change only what was named. Same student, items, order and folder. A new title on a clinic or a paper is `edu-ops pdf merge ... --title <text> --sub-title <text>`; wording that follows from the book structure is used as it is; any other new text is shown to the teacher first. The Drive file name follows the new title: upload with `academy-gdrive-upload --kind student_paper`, read it back, then `--remove` the old one by exact name and ID (`academy-paper-file` builds its name from the server header and cannot carry a new title); keep the paper code in `--title`. Check the kind yourself first, since this path skips the book-linked check; ledger rows as in `paper-kinds.md` rule 8, flags in `reports-drive.md`.
- Replace on Drive; print again only when asked. Say in one line that the printed copy is the old one.
- A wish about a title or badge holds for the other papers made today: list them and ask once whether to redo them too.
- Several items added one after another ("16번도", "19번도 추가"): collect them and render once at the end.
- Trash only the files of this paper, by exact name and ID, one ledger row each. "나머지 지워" about more files: when the set is clear from the conversation, trash it and list every name (restorable for 30 days); when any file is in doubt, show the names and ask first.
