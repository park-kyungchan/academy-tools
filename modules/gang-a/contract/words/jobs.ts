/** Words of the jobs that part 1 names (jobs.md) and of the lists that version 7 brings. */
type Line = readonly [en: string, ko: string];
export const JOB_WORDS: Readonly<Record<string, Line>> = {
  // ---- The new kinds of work ----
  next_time: ["Next time", "다음 시간"], lesson_steps: ["Lesson steps", "수업 단계"], marks: ["Marks", "채점"], week_list: ["What came of it", "판단 결과"], on_the_way: ["On the way", "이동 중 기록"], pupil_card: ["Pupil", "학생 카드"],
  // ---- How far a kind is opened, and the states of a job ----
  kind_locked: ["Opens with the first real use", "첫 실사용 때 열립니다"], "gate.locked": ["Opens with the first real use", "첫 실사용 때 열립니다"], "gate.first": ["Open for {pupil}, once", "{pupil}에게 한 번만 열림"], "gate.open": ["Open for all", "모두에게 열림"], goes: ["May go out", "보낼 수 있음"], first_of_n: ["Make 1 of {n} first", "{n}개 중 1개 먼저"],
  being_made_ready: ["Being made ready", "준비 중"], not_saved: ["Not saved", "저장 안 됨"], not_sent: ["Not sent", "보내지 않음"], details: ["Details", "자세히"], yes: ["Yes", "네"], no: ["No", "아니요"], look_all_first: ["Look at all of it first", "끝까지 보면 눌립니다"], older_than_ten: ["More than ten minutes ago. Still this text?", "10분이 지났습니다. 이 내용 그대로 보낼까요?"],
  restored_press_again: ["The store was restored, and this did not go out. Press again.", "복구했고, 이것은 나가지 않았습니다. 다시 눌러 주세요."], lost_presses: ["The store lost these presses", "복구하면서 빠진 누름"], store_restored: ["The store was restored and is being compared.", "저장소를 복구해서 비교하는 중입니다."], waits_for_runner: ["Waits for the runner since {at}", "{at}부터 실행기를 기다리는 중"],
  beside_too_long: ["The extra details are too long to show.", "함께 보여 줄 정보가 너무 깁니다."],
  // ---- What a press was ----
  name_first: ["Open for one pupil", "한 학생에게 먼저 열기"], open_kind: ["Open for all", "모두에게 열기"], see_restore: ["I have looked", "확인했습니다"], start_rule: ["Start again", "다시 시작"], record_outcome: ["What came of it", "판단 결과"], keep_step: ["Lesson step", "수업 단계"], take_test: ["DailyTest", "데일리테스트"], ask_stuck: ["Asked again", "다시 물어봄"],
  take_out: ["Take out", "빼기"], leave_out: ["Not this time", "이번에는 안 함"], remind: ["For next time", "다음에 기억할 것"], reminded: ["Done", "했음"], end_book: ["The book is finished", "이 책 끝났어요"], check_book_report: ["Gaps of the book", "교재의 빈칸"], begin_exam: ["Exam begun", "시험 만들기"], set_exam_slot: ["Item of an exam", "시험 문항"],
  begin_book: ["Begin", "시작"], unbegin_book: ["Take back book", "교재 시작 취소"], set_book_role: ["Change book role", "교재 역할 변경"], "press.not_here": ["Not here", "결석"], keep_there: ["Keep what is there", "지금 것 유지"], take_in: ["Take in", "반에 넣기"], join_class: ["Class and days", "반과 요일"], end_class: ["Leaves the class", "반에서 나감"], stay_in_class: ["Stay in class", "반 유지"], set_exception: ["Exception", "예외"], end_exception: ["Exception ended", "예외 끝"], set_day: ["Day changed", "날짜 바꾸기"],
  // ---- The new lists ----
  preview: ["Preview", "예습영상"], blank_test: ["Blank test", "백지테스트"], basic: ["Basic", "기본"], advanced: ["Advanced", "발전"], message: ["Message", "알림톡"], hand_in: ["Handing in", "제출"], week: ["Week", "주간보고"], exam_marks: ["Marks of the exam", "시험 채점"], follow_up: ["For me", "내가 볼 것"], parent_notice: ["For the parent", "학부모께"],
  daily_test_advanced: ["No advanced DailyTest", "발전 생략"], clinic_hardest: ["Without the hardest level", "최고 난도 제외"], lesson_record: ["Record", "수업일지"], cism_week: ["Weekly report", "주간보고"], as_usual: ["As usual", "평소대로"], lesson_day: ["Lesson", "수업"],
  all_done_a: ["Homework all done: A", "숙제를 모두 해 오면 A"], homework_amount: ["Amount of homework", "숙제 분량"], done_all_solved: ["Done when all is solved", "모두 풀면 완료"], clinic_from_wrong: ["Clinic from wrong items", "오답으로 클리닉"], blind_cases: ["Stopped by a measure of before; it can start again", "예전 기준으로 멈춘 규칙이니 다시 시작해도 됩니다"], wrong_done: ["A done it proposed did not hold", "제안한 완료가 빗나감"],
  // ---- Marked without a result here ----
  call_marked: ["Marked, no result here", "채점함 (결과 없음)"], old_record: ["An older record says so", "이전 기록에 끝낸 것으로 적힘"], test_on_lms: ["Its result is on the LMS", "결과가 LMS에 있음"], not_entered: ["Marked on paper, not entered", "종이로 채점, 입력 안 함"],
  // ---- A kind that is open for one pupil, once: what is in the way ----
  first_waits: ["What you pressed for {pupil}, {day}, is in the way: {state}. Take it back if it has not gone out, or open this for all once it is read back.", "{pupil} {day} 건이 먼저입니다: {state}. 아직 나가지 않았으면 취소하고, 확인된 뒤에는 모두에게 열어 주세요."],
  first_done: ["The one for {pupil} was read back. Open this for all now.", "{pupil} 건은 확인됐습니다. 이제 모두에게 열어 주세요."],
  // ---- Proposals ----
  choose_first: ["Choose first, my proposal comes after", "먼저 고르시면 제안을 보여 드립니다"], fill: ["Fill", "채우기"], on_paper_first: ["On paper first", "종이로 먼저"], no_reasons_today: ["No reasons today", "오늘은 이유 묻지 않기"], left_out: ["Left out", "안 하기로 한 것"], there_already_so: ["It is there already", "이미 되어 있음"], will_not_be_done: ["Will not be done", "안 하기로 함"],
  // ---- Results, books, the class ----
  results_as_of: ["Results as of {at}", "{at} 기준"], read_today: ["Read today", "오늘 것 읽기"],
  // How a reading of a pupil's results goes, and what came of it (contract R94). Short sentences, each in one line of the narrow sheet beside the board (207 px). What failed says `read_failed` and its code.
  "reading.waits": ["Waiting its turn", "순서 기다리는 중"], "reading.since": ["Since {at}", "{at}부터"],
  "reading.now": ["Being read", "읽는 중"], "reading.up_to": ["Up to 2 minutes.", "길면 2분 걸립니다."], "reading.go_on": ["Go on working meanwhile.", "다른 일을 하셔도 됩니다."], "reading.long": ["Longer than usual, still reading.", "평소보다 오래 걸립니다."],
  "reading.then_again": ["Read once more after this.", "끝나면 한 번 더 읽습니다."], "reading.shown": ["Results still as of {at}", "결과는 {at} 기준"],
  "reading.new_1": ["1 new result", "새 결과 1개"], "reading.new_n": ["{n} new results", "새 결과 {n}개"], "reading.nothing_new": ["Nothing new", "새 결과 없음"],
  "reading.part": ["Read. Some results did not come", "읽음. 일부 결과는 오지 않음"], "reading.part_too": ["Some results did not come.", "일부 결과는 오지 않음"],
  "reading.copy": ["Some of it was fetched earlier.", "일부는 전에 받아 둔 결과입니다."], "reading.copy_anew": ["Press to read all of it anew.", "누르면 모두 새로 읽습니다."],
  "reading.tried": ["Tried at {at}.", "마지막 시도 {at}"], "reading.nobody": ["No answer from the reading side.", "읽는 쪽에서 답이 없습니다."], "reading.tries_itself": ["It is tried again by itself.", "저절로 다시 읽어 봅니다."],
  "reading.once_line": ["Read once the line is back.", "다시 연결되면 읽습니다."], "reading.not_told": ["Not known whether it is read.", "다 읽었는지 아직 모릅니다."], "reading.not_through": ["Your press did not get through.", "누르신 것이 전해지지 않음"], "reading.press_again": ["Press again.", "다시 눌러 주세요."],
  "reading.once_more": ["Once more after this", "끝나면 한 번 더"], "reading.pressed": ["Pressed", "눌렀습니다"],
  new_book: ["New book: {title}", "새 교재: {title}"], also_next_book: ["Also for the next book?", "다음 교재에도 적용할까요?"], same_pupil: ["The same pupil?", "같은 학생인가요?"], here: ["Here", "출석"], ill: ["Ill", "아픔"], said_today: ["Said today", "당일 연락"],
  // ---- Homework and next time ----
  all_done_a_key: ["All done · A", "모두 해 옴 · A"], next: ["Next", "다음"], give_homework: ["Give this homework", "이 숙제로"], no_homework: ["No homework", "숙제 없음"], grade_none: ["Not done", "미숙제"],
  uncheck_homework: ["Take back check", "숙제 확인 취소"], in_record_today: ["It stands in the record of today", "오늘 일지에 이미 적혀 있습니다"],
  // ---- Clinic, search, steps, marks ----
  weak_concept_key: ["Weak concept", "부족한 개념"], take_these_n: ["Take these {n}", "이 {n}문항으로"], lms_picks: ["The LMS picks: {n} for each type", "문항은 LMS가 고릅니다: 유형마다 {n}개"], make_n_on_lms: ["Make {n} on the LMS", "LMS에 {n}개 만들기"], print_as_is: ["Print them as they are", "그대로 인쇄"], fetch_n: ["Fetch {n}", "{n}개 받아 오기"],
  not_met: ["Not met", "안 푼 문항"], not_met_yesterday: ["Not met up to yesterday", "어제까지 안 푼 문항"], not_known_days: ["Not known: {n} days not read", "모름: {n}일 안 읽음"], not_known_tests: ["Not known: {n} tests without their items", "모름: 문항을 못 읽은 시험 {n}개"],
  preview_seen: ["Preview seen", "예습 봤음"], blank_test_done: ["Blank test done", "백지 했음"], step_not_done: ["Not done", "안 함"], stuck_concept: ["Stuck", "막힌 개념"], stop_asking: ["Close it", "그만 묻기"], both_tests: ["Both", "기본·발전"], which_paper: ["Which paper? Type its number", "학습지 번호를 적어 주세요"],
  to_be_marked: ["To be marked", "채점 대기"], keep: ["Keep", "저장"], all_right: ["All right", "모두 맞음"], answers: ["Answers", "정답"], no_answer_there: ["No answer on the LMS", "LMS에 정답 없음"], next_pupil_row: ["Next pupil", "다음 학생"], did_not_sit: ["Did not sit it", "안 봄"],
  // ---- What an approval names: where it goes, and what is in it (J6) ----
  to_record: ["To the record of the day on the LMS", "LMS 수업일지로"], to_report: ["To the study report on the LMS", "LMS 리포트로"], to_parent_of_report: ["To the parent of this report", "이 리포트의 학부모께"], to_clinic: ["To the clinics of this pupil on the LMS", "LMS 클리닉으로"], to_exam: ["To the exam papers on the LMS", "LMS 시험지로"], to_assign: ["To these pupils on the LMS", "LMS에서 이 학생들에게"], to_weekly: ["To the weekly report on the LMS", "LMS 주간보고로"], to_drive_papers: ["To the folder of the pupil on Drive", "드라이브 학생 폴더로"], to_drive_reports: ["To the folder of book reports on Drive", "드라이브 교재 리포트 폴더로"],
  attendance: ["Attendance", "출결"], dailyTestAssessment: ["Score of the DailyTest", "DailyTest 점수"], previousHomeworkAssessment: ["Grade of the homework", "숙제 평가"], record_codes: ["Attendance / DailyTest / homework", "출결 / DailyTest / 숙제"], print_way: ["Sides / color / copies", "면 / 색 / 부수"], make_as: ["Made as", "만드는 방식"], minutes: ["Minutes", "시간(분)"], day: ["Day", "날짜"],
  // ---- Print ----
  print_came_out_invalid: ["The count of the sheets does not fit this print.", "나온 장수가 이 인쇄와 맞지 않습니다."], print_printer_not_found: ["No such printer answers.", "그 프린터를 찾을 수 없습니다."], clinic_reprint_not_found: ["The file of this clinic is not kept here.", "이 클리닉 파일이 남아 있지 않습니다."], paper_merge_source_invalid: ["A file of the paper cannot be read.", "시험지 파일을 읽을 수 없습니다."],
  printer_name: ["Name of the printer", "프린터 이름"], came_out_before: ["Came out of the earlier print", "앞선 인쇄에서 나온 장수"], print_n_sheets: ["Print {n} sheets", "{n}장 인쇄"], print_1_sheet: ["Print 1 sheet", "1장 인쇄"], print_once_more: ["One more set", "한 벌 더"], none_came_out: ["None came out", "한 장도 안 나옴"], i_did_that: ["I did that", "그렇게 했습니다"], print_the_rest: ["Print the rest", "나머지 인쇄"], black_and_white: ["Black and white instead", "흑백으로 나옵니다"], print_has_begun: ["This print has begun: count the sheets first", "이미 인쇄가 시작됐습니다. 나온 장수를 먼저 세어 주세요"],
  // ---- Report, message, week, talk ----
  memory_due_invalid: ["The reminders of the day cannot be read.", "오늘 알림을 읽을 수 없습니다."],
  total_missing: ["Choose the grade", "종합평가를 골라 주세요"], to_the_parent: ["To the parent of this report. The LMS chooses who receives it.", "이 리포트의 학부모께 갑니다. 받는 번호는 LMS가 정합니다."], sent_already: ["Sent already", "이미 보냈습니다"], not_placed: ["Not placed", "자리 못 정함"], no_record_here: ["No record here: {n}", "기록 없음: {n}"], save_n_fields: ["Save {n} fields", "{n}칸 저장"],
  copy: ["Copy", "복사"], copy_by_hand: ["Copy it by hand", "직접 복사해 주세요"], counselling_entered: ["Entered in the counselling app", "상담 앱에 입력함"], counselling_close: ["Counselling finished", "상담 끝"], section_again: ["Open the section again", "섹션 다시 열기"], that_screen: ["That screen back then", "그때 그 화면"],
  // ---- Exam, book report, on the way ----
  monthly_exam: ["Monthly exam", "월말평가"], other_items: ["Others", "다른 문항"], these_n: ["These {n}", "이 {n}문항으로"], make_pool: ["Make the pool", "문항 풀 만들기"], make_paper: ["Make the paper", "시험지 만들기"], points_for_lms: ["Only for the LMS; yours come when you mark", "LMS용입니다. 배점은 채점할 때 정합니다"], choose_again: ["Choose again", "다시 고르기"], printed_not_right: ["The printed one is no longer right", "이미 인쇄한 것은 이제 맞지 않습니다"],
  go_on_with_gaps: ["Go on with {n} gaps", "빈칸 {n}개로 진행"], handed_in: ["Handed in", "냈다"], for_me: ["For me", "내가 볼 것"], done_reminder: ["Done", "했음"],
};
