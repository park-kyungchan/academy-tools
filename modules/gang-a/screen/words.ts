/**
 * Words of the frame that the table of the contract (`contract/words.ts`) does not have, each in English and Korean, and the one place
 * where the page looks a word up. A job brings its own in its face (`Face.words`). tests/words.test.ts finds a word that stands twice.
 */
import { say, WORDS, type Line } from "../contract/words.ts";

export type { Line } from "../contract/words.ts";
import { ROOM_WORDS } from "./kit/words.ts";
export const SCREEN_WORDS: Readonly<Record<string, Line>> = {
  // ---- The run in the foot of a drawer: its five stations, and what stands beside it ----
  "run.start": ["Pressed", "누름"], "run.kept": ["Kept", "저장소"], "run.turn": ["Its turn", "순서"], "run.way": ["On its way", "처리"], "run.back": ["Read back", "확인"],
  marks_differ: ["Marked otherwise on the LMS", "LMS 채점과 다름"], look_not_kept: ["These settings hold only while the page is open", "이 설정은 페이지가 열려 있는 동안만 유지됩니다"], asks_sheets: ["How many came out?", "몇 장 나왔나요?"], asks_happened: ["Did it happen?", "실제로 됐나요?"], asks_still_yes: ["Still send it?", "그대로 보낼까요?"], nothing_pressed: ["Nothing pressed yet", "아직 누르지 않음"], pressed_now: ["Pressed, being kept", "누름, 저장하는 중"], kept: ["Kept", "저장됨"], ahead_n: ["{n} before it", "앞에 {n}개"], since_day: ["since {day}", "{day}부터"],
  looks_on: ["It is being looked up. Nothing is sent again by itself.", "계속 확인하는 중입니다. 저절로 다시 보내지 않습니다."], taken_back_n: ["Take back {n}", "취소 {n}"], go_on: ["Go on: {what}", "다음: {what}"],
  going_out: ["About to go out", "곧 나갑니다"], not_out: ["Not sent", "안 보냄"], seconds_n: ["{n}s", "{n}초"],
  mine_was: ["Mine", "내 것"], stands_there: ["What is there", "지금 있는 것"], number_there: ["Number that stands there", "거기 보이는 번호"], no_number_there: ["It shows no number", "번호가 안 보임"],
  not_what_you_saw: ["The first part is kept. The rest is not what you saw any more: look and press again.", "앞부분은 저장됐습니다. 나머지는 보신 것과 달라졌으니, 보고 다시 눌러 주세요."],
  rest_not_sent: ["The first part is kept. The rest did not go out: the line or an answer was missing meanwhile. Look and press again.", "앞부분은 저장됐습니다. 그사이 연결이 끊겼거나 답이 늦어 나머지는 보내지 않았습니다. 보고 다시 눌러 주세요."],
  // His "Save" ended before the text went out: why, where the text is, and what he presses. They stand one behind the other in the foot; the head is `not_saved`.
  line_broke: ["The line broke meanwhile.", "그사이 연결이 끊겼습니다."], not_as_seen: ["It is not what you saw any more.", "보신 것과 달라졌습니다."], other_press_first: ["Another press was still being kept.", "다른 누름을 먼저 저장하고 있었습니다."],
  text_in_store: ["The text is kept.", "쓰신 내용은 남아 있습니다."], text_on_device: ["The text is kept on this device.", "쓰신 내용은 이 기기에 남아 있습니다."],
  again_key: ["{what} again", "다시 {what}"], press_again: ["Press \u201c{key}\u201d.", "\u2018{key}\u2019 버튼을 눌러 주세요."], press_again_seen: ["Look, then press \u201c{key}\u201d.", "보고 \u2018{key}\u2019 버튼을 눌러 주세요."],
  press_again_line: ["Once the line is back, press \u201c{key}\u201d.", "연결되면 \u2018{key}\u2019 버튼을 눌러 주세요."], press_again_read: ["Press \u201c{first}\u201d, then \u201c{key}\u201d.", "먼저 \u2018{first}\u2019, 그다음 \u2018{key}\u2019."],
  earlier_save: ["Your earlier save: {state}.", "앞서 누르신 저장: {state}."], press_again_after: ["Once that has ended, press \u201c{key}\u201d.", "그것이 끝나면 \u2018{key}\u2019 버튼을 눌러 주세요."], open_it: ["Open it", "열기"],
  stop_printer: ["The printer may still print. Switch it off or clear its queue.", "프린터가 더 뽑을 수 있습니다. 끄거나 대기 목록을 비워 주세요."], sheet_1: ["1 sheet", "1장"], sheets_n: ["{n} sheets", "{n}장"],
  sheets_missing_1: ["1 sheet missing", "1장 안 나옴"], sheets_missing_n: ["{n} sheets missing", "{n}장 안 나옴"],
  // ---- Reading and looking ----
  reading_lms: ["Reading the LMS", "LMS 읽는 중"], read_whole: ["All of it is read", "모두 읽었습니다"], not_read: ["Could not be read now", "지금은 읽지 못했습니다"], page_of: ["Page {n} of {of}", "{of}쪽 중 {n}쪽"], more_below: ["More below", "아래에 더 있음"],
  room_left: ["Room", "글자 수"], full_of_n: ["{n} % of one save", "한 번에 저장할 양의 {n} %"],
  // ---- A proposal, a reason, a correction ----
  proposed_n: ["Proposed", "제안"], rule_said: ["The rule said: {what}. {reason}", "규칙의 제안: {what}. {reason}"],
  why_other: ["The rule said {was}. Why {now}?", "규칙의 제안은 {was}. {now}인 이유는?"], why_changed: ["It was {was}, now {now}. Why?", "{was} \u2192 {now}. 바꾼 이유는?"], why_changed_now: ["{now}. Why?", "{now}. 바꾼 이유는?"], was_before: ["was {what}", "전에는 {what}"], no_reasons: ["No reasons today", "오늘은 이유 묻지 않기"],
  never_mind: ["Never mind", "그만두기"], nothing_changed_back: ["Nothing was changed.", "바뀐 것은 없습니다."], nothing_to_take_back: ["Nothing to take back here", "여기에는 되돌릴 것이 없습니다"],
  not_kept_no_reason: ["The change was not kept: no reason given", "이유를 고르지 않아 바꾸지 않았습니다"],
  not_kept_no_reason_tool: ["{tool}: The change was not kept: no reason given", "{tool}: 이유를 고르지 않아 바꾸지 않았습니다"],
  page_went_before: ["{what}: the page closed first. See whether it is done.", "{what}: 창이 먼저 닫혔습니다. 됐는지 확인하세요."],
  say_why_first: ["Say why, then it is kept", "이유를 고르면 저장합니다"],
  reason_open_first: ["Say why first", "먼저 이유를 고르세요"],
  marked_moment: ["Marked, goes out in a moment", "적었습니다. 곧 저장합니다"],
  not_read_again_yet: ["Not read again yet", "아직 다시 읽지 못했습니다"], read_again: ["Read again", "다시 읽기"],
  being_kept: ["Being kept, one moment", "저장하는 중입니다"], kept_offline_wait: ["Kept on this device; it can be changed once the line is back", "이 기기에 저장해 두었습니다. 연결되면 바꿀 수 있습니다"],
  stopped_nothing_sent: ["Stopped, nothing was sent", "멈췄습니다. 보낸 것이 없습니다"],
  // ---- The pad of numbers, and cards of items ----
  pad_how: ["Tap a wrong number or type it. Hold it, or press B, when it is blank.", "틀린 번호를 누르거나 치세요. 안 푼 것은 길게 누르거나 B."], none_wrong: ["None wrong so far", "아직 틀린 것 없음"], no_such_number: ["There is no number {n}", "{n}번은 없습니다"], how_many_items: ["How many items?", "몇 문항인가요?"],
  take_it: ["Take", "넣기"], taken_n: ["{n} of {of} taken", "{of}개 중 {n}개 선택"], met_on: ["Met on {day}", "{day}에 풀었음"],
  // ---- After a restore ----
  lost_n: ["{n} presses are missing here", "여기 빠진 누름 {n}개"], lost_none: ["No press is known to be missing.", "빠진 것으로 알려진 누름은 없습니다."], lost_more: ["and {n} older ones", "더 오래된 것 {n}개"], not_pressed_again: ["Looking does not press any of them again.", "확인해도 다시 눌러지지 않습니다."],
  rule_stopped: ["This rule stopped", "멈춘 규칙"], to_look_at: ["To look at", "확인할 것"],
  // ---- Every bench ----
  day_earlier: ["One day earlier", "하루 앞으로"], day_later: ["One day later", "하루 뒤로"],
  from_day: ["From", "시작 날"], until_day: ["Until", "마지막 날"], mend_reminder: ["Mend", "고치기"],
  pupil_left_part: ["This pupil left this lesson part. Choose another pupil.", "이 학생이 이 반에서 나갔습니다. 다른 학생을 골라 주세요."],
  moved_press_again: ["The page moved under your finger. Press once more.", "누르는 순간 화면이 움직였습니다. 한 번 더 눌러 주세요."],
  // ---- The class ----
  // The day without a lesson, a part without pupils, a board that does not come.
  no_lesson_today: ["No lesson today", "오늘은 수업이 없습니다"],
  no_lesson_in_part: ["No lesson in part {n} today.", "오늘 {n}부는 수업이 없습니다."],
  // The board that this device kept, while the server is away.
  kept_board: ["The board as it was then", "그때의 판입니다"], kept_board_why: ["The server does not answer. Look only; the live board returns by itself.", "서버가 응답하지 않아 보기만 됩니다. 다시 연결되면 지금 판으로 바뀝니다."],
  kept_board_off: ["No line to the server: nothing can be pressed now.", "연결이 없어 지금은 누를 수 없습니다."],
  next_lesson: ["Next lesson", "다음 수업"],
  next_unknown: ["When the next lesson is could not be read.", "다음 수업일을 읽지 못했습니다."],
  none_ahead: ["No lesson in the next four weeks", "앞으로 4주 동안 수업이 없습니다"],
  tomorrow: ["Tomorrow", "내일"],
  in_days_n: ["In {n} days", "{n}일 뒤"],
  without_class: ["Without a class", "수업 없이 하는 일"],
  no_answer_yet: ["The service has not answered.", "서비스에서 응답이 없습니다."],
  no_board_there: ["The service answers, but its store gives no board.", "서비스는 응답하지만 저장소에서 판을 주지 않습니다."],
  // The days of the class.
  month_exam: ["Month exam", "월말평가"],
  class_days: ["Days of the class", "반 일정"], days_choose: ["Press a day, or a first and a last one.", "날짜를 누르세요. 여러 날이면 첫날과 마지막 날을 누릅니다."], days_what: ["What is on it", "무슨 날인지"],
  days_come_n: ["lesson for {n}", "수업 {n}명"], days_lessons: ["A lesson stands on it:", "이날 수업이 있습니다:"], days_reason: ["Reason, as parents read it", "사유 (학부모가 읽는 말)"],
  days_told: ["Parents read in the record:", "수업일지 메모에 이렇게 나갑니다:"], days_not_told: ["The record says nothing of it.", "수업일지에는 아무 말도 나가지 않습니다."],
  days_set_one: ["Set this day", "이날로 정하기"], days_set_n: ["Set {n} days", "{n}일 정하기"], days_stand: ["It stands so", "이미 이렇게 되어 있습니다"], days_waiting: ["On its way", "저장하는 중"],
  the_class: ["The class", "반 전체"], for_the_teacher: ["For the teacher", "선생님용"],
  ...ROOM_WORDS,
};

let brought: Readonly<Record<string, Line>> = {};
/** The words of the faces that hang in this page. Called once, where they are hung up. */
export function bringWords(faces: readonly { words?: Readonly<Record<string, Line>> | undefined }[]): void { brought = Object.assign({}, ...faces.map((f) => f.words ?? {})); }
export const knows = (code: string): boolean => Object.hasOwn(brought, code) || Object.hasOwn(SCREEN_WORDS, code) || Object.hasOwn(WORDS, code);
export function wordOf(code: string, language: "en" | "ko"): string {
  const own = Object.hasOwn(brought, code) ? brought[code] : Object.hasOwn(SCREEN_WORDS, code) ? SCREEN_WORDS[code] : undefined;
  return own ? own[language === "en" ? 0 : 1] : say(code, language);
}
