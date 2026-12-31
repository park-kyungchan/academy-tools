/** Words that the views of next_time need and no other file has. Only its own part writes here. */
import type { Line } from "../words.ts";

const words: Readonly<Record<string, Line>> = {
  // Why this homework is proposed (Q5 of loop.md).
  hw_undone: ["First, what came back undone", "덜 해 온 것부터"],
  // A section that he had called done, open again since its homework came back weak: it goes first.
  hw_reopened: ["Open again first: its homework came back weak", "숙제가 약해서 다시 연 단원부터"],
  hw_rest_of_unit: ["The rest of this small unit", "하던 소단원 마저"],
  hw_next_units: ["On to the next small unit", "이어서 다음 소단원"],
  hw_chapter_test: ["The chapter is finished: its unit test", "단원을 마쳤으니 대단원총괄평가"],
  hw_same_again: ["The same again: it was excused", "지난번에 못 한 숙제 그대로"],
  // True of much left undone and of a grade below A alone (his line, question 10-1).
  hw_less_after_undone: ["Less this time: the last homework fell short", "지난 숙제가 아쉬워서 이번엔 조금만"],
  "next_time.left_out_last": ["You left this out last time", "지난번에 빼셨습니다"],
  "next_time.why_facts": ["{days} days · {n} small units", "{days}일 · 소단원 {n}개"],
  "next_time.why_done": ["last time {percent} % done", "지난번 {percent}% 완료"],
  "next_time.next_lesson": ["Next lesson", "다음 수업"],
  "next_time.book_order": ["Book order", "교재 순서"],
  "next_time.proposed": ["Proposed homework", "제안 숙제"],
  "next_time.text": ["Homework text", "숙제 문구"],
  "next_time.start": ["Next lesson begins at", "다음 시간 시작할 곳"],
  "next_time.last_three": ["Last three homeworks", "지난 숙제 세 번"],
  // One line on each pupil: what became of the last homework, and the day it was read from.
  "next_time.last_hw": ["Last homework", "지난 숙제"],
  "next_time.last_checked": ["checked on {day}", "{day} 검사"],
  "next_time.last_from_record": ["from the record of {day}", "{day} 수업일지"],
  "next_time.last_unknown": ["Not known", "결과 모름"],
  "next_time.last_no_lesson": ["not checked, and no lesson record since", "검사 전, 그 뒤 수업일지도 아직 없음"],
  "next_time.last_absent": ["absent on {day}", "{day} 결석"],
  "next_time.last_no_grade": ["no grade in the record of {day}", "{day} 수업일지에 숙제 평가 없음"],
  "next_time.windows": ["Days until the next lesson", "다음 수업까지의 날"],
  "next_time.current_hw": ["Homework already given today", "오늘 이미 낸 숙제"],
  "next_time.items_n": ["{n} items", "{n}문항"],
  "next_time.at_least_n": ["at least {n} items", "{n}문항 이상"],
  "next_time.items_unknown": ["Items unknown", "문항 수 모름"],
  "next_time.nothing_chosen": ["Choose at least one line or write homework", "숙제 항목을 고르거나 직접 적어 주세요"],
  "next_time.homework_unread": ["Today's homework could not be read whole yet", "오늘 낸 숙제를 아직 다 못 읽었습니다"],
  "next_time.ordinary_day": ["Ordinary day", "수업 없는 날"],
  "next_time.no_free_day": ["No free day before this", "그전에 빈 날 없음"],
};
export default words;
