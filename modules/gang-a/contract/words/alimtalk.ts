/** Words that the views of this job need and no other file has. Only its own part writes here. */
import type { Line } from "../words.ts";

const words: Readonly<Record<string, Line>> = {
  "alimtalk.read_back": ["As it stands on the LMS", "LMS에 올라간 글"],
  "alimtalk.reads_back": ["Being read back from the LMS", "LMS에서 다시 읽는 중"],
  "alimtalk.taken_back": ["Taken back. Nothing went out.", "취소했습니다. 나가지 않았습니다."],
  "alimtalk.counts": ["It goes to the parent in a moment.", "곧 학부모께 나갑니다."],
  "alimtalk.counts_of": ["It goes to {pupil}'s parent in a moment.", "곧 {pupil} 학부모께 나갑니다."],
  "alimtalk.left": ["No message is sent this time.", "알림톡은 이번에 안 보냅니다."],
  "alimtalk.left_of": ["No message about {pupil} this time.", "{pupil} 알림톡은 이번에 안 보냅니다."],
  "alimtalk.leave": ["No message this time", "이번엔 안 보내기"],
  "alimtalk.door_left": ["Bolted this time", "이번에는 안 보냅니다"],
  "alimtalk.sent_now": ["Sent", "보냈습니다"],
  "alimtalk.record_differs": ["The record says otherwise by now", "지금 일지는 다릅니다"],
  "alimtalk.record_now": ["{field} in the record: {text}", "일지의 {field}: {text}"],
  "alimtalk.door_open": ["Once its turn comes, 60 seconds to take it back", "차례가 오면 60초 동안 취소할 수 있습니다"],
  "alimtalk.door_waits": ["Not out yet", "아직 안 나갔습니다"],
  "alimtalk.door_counts": ["seconds, then it is gone", "초 뒤에 나갑니다"],
  "alimtalk.door_late": ["It goes out now", "이제 나갑니다"],
  "alimtalk.door_gone": ["Out. It cannot be taken back.", "나갔습니다. 되돌릴 수 없습니다."],
  "alimtalk.door_unsure": ["Nobody knows yet whether it went out", "나갔는지 아직 모릅니다"],
  "alimtalk.door_elsewhere": ["Look on the LMS", "LMS에서 확인해 주세요"],
  "alimtalk.door_first": ["The report comes first", "리포트가 먼저입니다"],
  "alimtalk.door_blocked": ["Cannot go out yet", "아직 보낼 수 없습니다"],
  "alimtalk.unmarked_unknown": ["A test of this day", "이날 본 시험"],
  "alimtalk.no_report_number": ["A report exists on the LMS without its number.", "LMS에 번호 없는 리포트가 있어 읽지 못했습니다."],
  "alimtalk.uncertain_note": [
    "Not offered again until the send log says not found. A list that does not show it proves nothing.",
    "발송 기록에서 없다고 확인되기 전에는 다시 보내지 않습니다. 목록에 안 보여도 증명되지 않습니다.",
  ],
  "alimtalk.phone_read_only": ["You can read it here; sending is on the PC.", "여기서는 읽기만 되고, 보내기는 PC에서 합니다."],
  "alimtalk.open_report": ["Open StudyReport", "학습리포트 열기"],
  "alimtalk.already_sent_end": ["No further message is needed.", "더 보낼 필요가 없습니다."],
};
export default words;
