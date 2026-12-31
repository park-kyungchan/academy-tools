/** Words that the views of this job need and no other file has. Only its own part writes here. */
import type { Line } from "../words.ts";

const words: Readonly<Record<string, Line>> = {
  "cism.meta": ["Week overview", "주간 요약"],
  "cism.narratives": ["Weekly texts", "주간 글"],
  "cism.numbers": ["Scores and mood", "점수와 수업 분위기"],
  "cism.layers": ["Days of the week", "요일별 수업 기록"],
  "cism.lines": ["Lines from records", "일지에서 가져온 문장"],
  "cism.missing": ["Missing records", "없는 일지"],
};
export default words;
