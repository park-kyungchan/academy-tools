/** Why not, for the codes that version 7 brings: criteria of the store, refusals of the service, reasons of the runner. */
import type { NewCode } from "../vocabulary.ts";

type Line = readonly [en: string, ko: string];
export const CODES: Readonly<Record<NewCode, Line>> = {
  // ---- The store ----
  kind_first_only: ["Open for one pupil, once: take back the one that waits, or open it for all when that one is read back.", "아직 한 학생에게 한 건만 열려 있습니다. 기다리는 것을 취소하거나, 확인된 뒤 모두에게 열어 주세요."], first_effect_open: ["The first one is still on its way.", "처음 보낸 것이 아직 진행 중입니다."], first_not_confirmed: ["The first one must be read back before.", "처음 보낸 것이 확인된 뒤에 열 수 있습니다."],
  restore_unseen: ["The store was restored. First look at what is missing.", "저장소를 복구했습니다. 빠진 것이 있는지 먼저 봐 주세요."], is_a_pool: ["This is a pool, not a paper. It cannot be assigned.", "시험지가 아니라 문항 풀이라 배정할 수 없습니다."], paper_has_no_number: ["This paper has no number on the LMS yet.", "아직 LMS 번호가 없는 시험지입니다."],
  not_chosen_yet: ["Choose the items again first.", "문항을 먼저 다시 골라 주세요."], number_of_other_kind: ["This number belongs to another kind of paper.", "다른 종류의 번호입니다."], not_from_lms: ["This test was not read from the LMS.", "LMS에서 읽은 시험이 아닙니다."], marked_already: ["This paper is marked. Correct the marks instead.", "이미 채점한 시험지입니다. 채점을 고쳐 주세요."],
  points_missing: ["The final points must be given again.", "최종 점수를 다시 적어 주세요."],
  points_of_daily_test_only: ["Points can be typed for one DailyTest only.", "점수는 데일리테스트 한 장에만 적을 수 있습니다."], points_over_100: ["Above 100 points.", "100점을 넘습니다."], who_missing: ["It is not known who pressed this.", "누가 눌렀는지 알 수 없습니다."], homework_replaced: ["This homework was replaced by another one.", "다른 숙제로 바뀐 숙제입니다."], homework_given_already: ["He has homework for that day", "그날 숙제가 이미 있습니다"], not_made_yet: ["This paper is not made yet.", "아직 만들지 않은 시험지입니다."],
  printed_already: ["It is printed: its numbers must stay.", "이미 인쇄해서 번호를 바꿀 수 없습니다."], exam_for_whom: ["For a grade, or for one pupil?", "학년 시험인지 한 학생의 시험인지 골라 주세요."], handed_in_already: ["This report was handed in.", "이미 제출한 리포트입니다."],
  ledger_decides: ["Only the list of sends can say this.", "발송 기록으로만 확인할 수 있습니다."], not_marked_yet: ["No graded test rests on this paper.", "이 시험지에는 채점한 결과가 없습니다."], notice_not_told: ["No saved record told this notice.", "이 전달 사항을 담은 일지가 저장되지 않았습니다."],
  same_version: ["This rule has this version already.", "이미 같은 버전의 규칙입니다."], rule_not_in_use: ["This rule is stopped.", "멈춘 규칙입니다."], rule_holds: ["This rule has not failed.", "틀린 적이 없는 규칙입니다."], rule_in_use: ["This rule is in use already.", "이미 사용 중인 규칙입니다."],
  printer_may_still_print: ["The printer may still print. Switch it off or clear its queue first, then count.", "프린터가 더 뽑을 수 있습니다. 끄거나 대기 목록을 비운 뒤에 세어 주세요."],
  not_checked_yet: ["This homework waits for its check.", "아직 확인하지 않은 숙제입니다."],
  copied_unclear: ["It is not clear whether this was pressed or comes from the old records.", "직접 누른 것인지 옛 기록에서 온 것인지 분명하지 않습니다."],
  clinic_chosen_already: ["A clinic of this test is chosen and not finished; go on with it or change it.", "이 시험의 클리닉이 이미 선택되어 아직 끝나지 않았습니다. 이어서 하거나 바꿔 주세요."],
  clinic_made_already: ["A clinic of this test is on the LMS, or may be.", "이 시험의 클리닉이 이미 LMS에 있거나 만들어지는 중입니다."],
  paper_in_use: ["This paper cannot be replaced because it is in use or not of this pupil and kind.", "이 시험지는 이미 사용 중이거나 이 학생·종류의 것이 아니라 바꿀 수 없습니다."],
  other_unit: ["That step is of another unit.", "다른 단원의 수업 단계입니다."],
  other_step: ["That step is of another kind.", "다른 종류의 수업 단계입니다."],
  taken_back_already: ["This step was taken back already.", "이미 취소한 수업 단계입니다."],
  is_a_take_back: ["A step that takes another back cannot be taken back.", "취소 기록 자체는 다시 취소할 수 없습니다."],
  book_has_work: ["Work already hangs on this book. It cannot be taken back.", "이 교재에 이미 남은 기록이 있어 시작을 취소할 수 없습니다."],
  not_ended: ["This pupil has not left the class.", "반에서 나간 기록이 없습니다."],
  not_his_book: ["This unit does not belong to a book of this pupil that is in use or finished within 30 days.", "이 단원은 이 학생이 사용 중이거나 최근 30일 안에 끝낸 교재에 속하지 않습니다."],
  paper_no_differs: ["Another paper number already stands for this unit and level. Confirm to replace it.", "이 단원·단계에 이미 다른 시험지 번호가 있습니다. 바꾸려면 확인해 주세요."],
  paper_no_twice: ["This paper number already stands for another level or unit.", "이 시험지 번호는 이미 다른 단계나 단원에 등록되어 있습니다."],
  not_handed_in: ["Not handed in yet", "아직 안 냄"],
  until_before_due: ["The last day comes before the first.", "마지막 날이 시작 날보다 앞설 수 없습니다."],
  paper_waived: ["This paper was left out and cannot be marked.", "안 하기로 한 시험지는 채점할 수 없습니다."],
  not_an_exam: ["Only an exam reopens when an absence is taken back.", "미응시 취소로 다시 열리는 것은 시험지뿐입니다."],
  exam_done: ["Every pupil of this exam has marks or an active absence.", "이 시험의 모든 학생이 채점되었거나 미응시 처리되었습니다."],
  // ---- The service ----
  sittings_not_named: ["A test behind this text is not named.", "글의 근거 시험이 빠졌습니다."], page_not_shown: ["Look at all of it first.", "끝까지 보면 눌립니다."], number_missing: ["Which number stands there on the LMS?", "LMS에 보이는 번호를 적어 주세요."], content_too_long: ["This is too much for one save. Save a part first.", "한 번에 저장하기에 너무 깁니다. 일부를 먼저 저장해 주세요."],
  seen_reserved: ["This page is older than the service. Load it again.", "화면이 오래됐습니다. 새로고침해 주세요."],
  too_early: ["For the first four weeks the rules stay as they are. Until then your choices are only collected.", "처음 4주 동안은 규칙을 바꾸지 않습니다. 그동안은 선생님의 선택만 모읍니다."],
  offer_moved: ["Your newest choices changed this offer. Look at it once more.", "최근 선택이 더해져 제안이 달라졌습니다. 한 번 더 봐 주세요."],
  clinic_too_large: ["One clinic takes at most 200 items. Take out some of the tests.", "한 클리닉은 200문항까지입니다. 시험을 몇 개 빼 주세요."],
  sheet_incomplete: ["Printed together, so only together again.", "함께 인쇄한 것은 함께만 다시 인쇄합니다."], student_known_already: ["This pupil is here already.", "이미 있는 학생입니다."], in_class_already: ["This pupil is in a class already. Name the one that ends.", "이미 반에 있는 학생입니다. 어느 반을 끝낼지 골라 주세요."], class_begins_later: ["A class that begins later is in the way. End that one first with a day before the new one begins, then change.", "나중에 시작할 반이 이미 있습니다. 새 반이 시작하기 전 날짜로 그 반을 먼저 끝낸 다음 바꿔 주세요."], test_open_already: ["This DailyTest is out or has a score already.", "이미 나갔거나 점수가 있는 데일리테스트입니다."], item_row_missing: ["The LMS gives no print form of this item.", "이 문항은 인쇄 형식을 받지 못했습니다."], item_form_unknown: ["The form of this item is not known.", "이 문항의 형식을 알 수 없습니다."], pool_choice_item: ["A pool takes written answers only (short answer or written), not multiple-choice items.", "문항 풀에는 단답형·서술형만 넣을 수 있습니다. 객관식은 안 됩니다."], target_unknown: ["The LMS gives no class number for this pupil, who is left out.", "LMS에 반 번호가 없는 학생은 빼고 배정합니다."],
  book_no_missing: ["This book has no LMS number yet, so its report file cannot be read.", "이 교재는 아직 LMS 교재 번호가 없어 리포트 파일을 읽을 수 없습니다."],
  // ---- The runner ----
  not_there_in_ledger: ["The LMS tool looked: it is not there.", "LMS 도구로 확인했고 없습니다."], earlier_clinic_found: ["An earlier clinic of this test was found. Nothing went out; look at it, then press again.", "같은 시험의 이전 클리닉이 있습니다. 나간 것은 없으니 확인하고 다시 눌러 주세요."],
  other_clinic_found: ["Another clinic of this test stands there. Is it this one?", "같은 시험의 다른 클리닉이 있습니다. 이것이 맞는지 봐 주세요."], still_printing: ["Still printing", "아직 인쇄 중"], printer_not_reachable: ["The printer does not answer", "프린터에 연결되지 않음"],
  print_earlier_unclear: ["An earlier print of this paper is not settled. Count its sheets first.", "앞선 인쇄가 정리되지 않았습니다. 나온 장수를 먼저 세어 주세요."], reading: ["Being read", "읽는 중"],
};
