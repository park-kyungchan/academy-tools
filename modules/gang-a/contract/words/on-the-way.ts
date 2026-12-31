/** Words that the views of `on_the_way` need and no other file has (R72 to R74 of jobs.md). */
import type { Line } from "../words.ts";

const words: Readonly<Record<string, Line>> = {
  // The blank slip.
  otw_hint: ["Write or speak, then press what it is", "적거나 말한 뒤, 무엇인지 누르면 저장됩니다"],
  otw_blank: ["What was said, what to remember", "나눈 말, 떠오른 생각"],
  otw_keep_talk: ["Keep as talk", "대화 저장"],
  otw_keep_thought: ["Keep as thought", "생각 저장"],
  otw_too_long: ["Too long for one slip.", "한 장에 담기에는 너무 깁니다."],
  otw_too_long_by: ["Too long: {n} letters must go", "너무 깁니다. {n}자를 줄여 주세요"],
  otw_pupil_label: ["Pupil", "학생"],
  otw_no_pupil: ["No pupil", "학생 없음"],
  otw_goes_here: ["Present unit: {unit}", "지금 단원: {unit}"],
  otw_goes_in_front: ["No unit known: it goes in at the front", "단원을 몰라 맨 앞에 끼웁니다"],
  otw_goes_nowhere: ["Kept without a pupil", "학생 이름 없이 남깁니다"],
  otw_inside_cover: ["No unit", "단원 없음"],
  otw_present_unit: ["The present unit", "지금 단원"],
  otw_summary: ["Summary", "요약"],
  otw_at_unit: ["Slip position", "끼울 단원"],
  // Speaking.
  otw_speak: ["Speak", "말로"],
  otw_speak_stop: ["Stop", "그만"],
  otw_voice_listening: ["Listening. No recording is kept", "듣는 중입니다. 녹음은 남기지 않습니다"],
  otw_voice_notice: [
    "The browser may send the sound to its maker to turn it into text. No recording is kept.",
    "글로 바꾸기 위해 브라우저가 음성을 제조사에 보낼 수 있습니다. 녹음은 저장하지 않습니다.",
  ],
  otw_voice_start: ["Start speaking", "말하기 시작"],
  otw_voice_rested: ["Nothing was heard, so it stopped. Speak again?", "말소리가 없어 멈췄습니다. 다시 누르면 이어집니다."],
  otw_voice_not_here: [
    "Speech input is not available on this device. You can keep typing.",
    "이 기기에서는 음성 입력을 쓸 수 없습니다. 글로 입력해 주세요.",
  ],
  otw_voice_not_allowed: [
    "Microphone permission was refused. You can keep typing.",
    "마이크 권한이 거부되었습니다. 글로 입력해 주세요.",
  ],
  otw_voice_failed: [
    "Speech input stopped. What you typed stays.",
    "음성 입력이 멈췄습니다. 입력한 내용은 남아 있습니다.",
  ],
  // The photo.
  otw_photo_asks: ["What is it? The press keeps it", "무슨 사진인지 누르면 저장됩니다"],
  otw_photo_kind: ["Photo kind", "사진 종류"],
  otw_other_photo: ["Other", "그 밖"],
  otw_without_pupil: ["without a name", "이름 없이"],
  otw_choose_book: ["Book", "교재"],
  otw_book_unknown: ["Unknown book", "모르는 교재"],
  otw_retake_photo: ["Take another photo", "다시 찍기"],
  otw_put_away: ["Done with it", "치우기"],
  otw_throw_away: ["Do not keep it", "버리기"],
  otw_larger: ["Larger", "크게"],
  otw_smaller: ["Smaller", "작게"],
  otw_wrong_numbers: ["Wrong numbers", "틀린 번호"],
  otw_only_marks_refused: ["Only the wrong numbers were not kept", "틀린 번호만 저장 안 됨"],
  otw_numbers_first: ["Keep the numbers first", "번호부터 저장해 주세요"],
  otw_numbers_not_kept: ["The numbers are not kept yet", "틀린 번호는 아직 저장 안 됨"],
  otw_throw_numbers: ["Put away without the numbers", "번호는 버리고 치우기"],
  otw_prick: ["Tap the wrong numbers", "틀린 번호를 눌러 주세요"],
  otw_which_paper: ["Which paper is it?", "어느 시험지인가요?"],
  otw_no_open_paper: ["No paper of this pupil waits for marks.", "채점을 기다리는 시험지가 없습니다."],
  otw_read_numbers: ["Read numbers from picture", "사진에서 번호 읽기"],
  otw_photo_not_here: [
    "Camera is not available on this device. You can keep typing.",
    "이 기기에서는 카메라를 쓸 수 없습니다. 글로 입력해 주세요.",
  ],
  otw_photo_not_allowed: [
    "Camera permission was refused. You can keep typing.",
    "카메라 권한이 거부되었습니다. 글로 입력해 주세요.",
  ],
  otw_photo_failed: [
    "Could not take a photo. You can keep typing.",
    "사진을 찍지 못했습니다. 글로 입력해 주세요.",
  ],
  // What became of it.
  otw_in_a_moment: ["Goes in a moment", "곧 저장합니다"],
  otw_being_kept: ["Being kept", "저장하는 중"],
  otw_on_device: ["On this device. Not sent yet", "이 기기에 있습니다. 아직 안 보냄"],
  otw_only_open: ["Not kept yet. Leave this page open", "아직 저장 안 됨. 화면을 닫지 마세요"],
  otw_take_back: ["Take back", "되돌리기"],
  otw_open_again: ["Open it again", "다시 열기"],
  otw_bring: ["Bring here what was begun for {name}", "{name}에게 적던 말 여기로 옮기기"],
  otw_bring_nameless: ["Bring here what was begun without a name", "이름 없이 적던 말 여기로 옮기기"],
  otw_begun: ["words begun", "적던 말 있음"],
  otw_write_again: ["Back to the slip", "다시 쓰기"],
  // What lies in the book.
  otw_unread: ["Waiting to be read", "읽을 기록"],
  otw_others_n: ["{n} of others", "다른 기록 {n}개"],
  otw_empty_unread: ["Nothing to read here.", "읽을 기록이 없습니다."],
  otw_mark_read: ["Read", "읽음"],
  otw_yesterday: ["Yesterday", "어제"],
  otw_days_ago: ["{n} days ago", "{n}일 전"],
};

export default words;
