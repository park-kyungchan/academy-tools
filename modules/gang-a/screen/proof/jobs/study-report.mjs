/** Browser proof states and press counts for study_report (R45 to R48). */
import { lay, says } from "../parent.mjs";
export const kind = "study_report";
export const subject = "p-invented-1";
export const input = { student: subject, day: "2027-01-11" };
// Send report starts off with total_missing until a grade is chosen, so states and counts drive it directly.
export const main = null;
/** Sent from the PC only; the phone reads it. */
export const pcOnly = true;

const ready = (t) => t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready);
/** On the phone it is read, never sent: no grade lies there, and the state says where it is sent from. */
const phone = async (t) => {
  if (!t.narrow) return false;
  if (await t.p.locator('[data-press^="sr:grade:"], .foot [data-press="does:send_report"]:visible').count()) throw new Error("the phone offers to send a report");
  return true;
};
const grade = async (t) => { await t.press("sr:grade:A"); await ready(t); await t.see(); };
const words = async (t) => { await t.press("sr:word:homework_rate"); await ready(t); await t.press("sr:word:daily_test"); await ready(t); };
const send = async (t) => { await t.press("does:send_report"); await t.stands("queued"); };
const open = (t) => t.service(() => { gangA.service.jobs.open("study_report", "open"); });

export const states = [
  { name: "no-grade", go: async (t) => { await phone(t); if (await t.p.locator('.rp-grade[aria-pressed="true"]').count()) throw new Error("a grade is lit before he chose"); } },
  { name: "grade-chosen", go: async (t) => { if (!(await phone(t))) await grade(t); } },
  {
    name: "grade-out",
    go: async (t) => {
      if (await phone(t)) return;
      await grade(t); await t.press("sr:grade-out"); await ready(t);
      if (await t.service(() => gangA.page.desk.sheet.job.edits.total)) throw new Error("the grade is still in");
    },
  },
  { name: "words-lit", go: async (t) => { await lay(t, {}); } },
  { name: "words-own", go: async (t) => { await lay(t, {}); if (!(await phone(t))) { await t.press("sr:own:daily_test"); await t.type("sr_word_daily_test", "85점"); } } },
  { name: "words-own-long", go: async (t) => { await lay(t, {}); if (await phone(t)) return; await t.press("sr:own:daily_test"); await t.type("sr_word_daily_test", "85점, 단원평가 대신 봄. 다음 주에 다시 봅니다"); const cut = await t.p.locator('[data-field="sr_word_daily_test"]').evaluate((e) => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1); if (cut) throw new Error("his own word is cut"); } },
  { name: "warned", go: async (t) => { await lay(t, { warnings: ["today_homework: homework_line_end (T2, warning, line 2)"] }); if (!(await phone(t))) { await words(t); await grade(t); await says(t, ["Please check", "확인할 점"], ["homework_line_end", "homework_line_end"]); } } },
  { name: "record-changed", go: async (t) => { await lay(t, {}); if (await phone(t)) return; await words(t); await grade(t); await lay(t, { codes: { dailyTestAssessment: "7" } }); await says(t, ["The record says otherwise by now", "지금 일지와 다릅니다"]); } },
  { name: "absent", go: async (t) => { await lay(t, { codes: { attendance: "N" } }); await says(t, ["Absent that day, says the record", "일지에 결석으로 적힌 날입니다"], ["Put in 90점", "90점 넣기"]); } },
  { name: "two-records", go: async (t) => { await lay(t, { two: true }); await says(t, null, ["What the parent will read", "학부모가 읽을 글"]); } },
  { name: "there-already", go: async (t) => { await lay(t, { created: true }); await says(t, null, ["What the parent will read", "학부모가 읽을 글"]); } },
  { name: "locked", go: async (t) => { await t.service(() => { gangA.service.jobs.open("study_report", "locked"); }); await t.stands("locked"); } },
  { name: "queued", go: async (t) => { await open(t); if (await phone(t)) return; await grade(t); await send(t); } },
  {
    // Up, the message comes by itself: before it no key lies in the foot, and when it comes nothing takes a press at once.
    name: "comes", go: async (t) => { await open(t); if (await phone(t)) return; await t.service(() => { gangA.service.jobs.open("alimtalk", "open"); }); await grade(t); await send(t); await t.step({ state: "confirmed" }); await t.stands("confirmed"); if (await t.p.locator(".foot [data-press]").count()) throw new Error("a key lies where the message comes"); },
  },
  { name: "left-out", go: async (t) => { await open(t); await t.press("rp:leave"); await t.p.waitForSelector('[data-press="rp:leave-back"]'); if (await t.p.locator('[data-press="does:send_report"], .rp-grade').count()) throw new Error("left out, and still a key that sends"); } },
  { name: "uncertain", go: async (t) => { await open(t); if (await phone(t)) return; await grade(t); await send(t); await t.step({ state: "uncertain", code: "look_failed" }); await t.stands("uncertain"); } },
];

export const count = [
  { name: "grade and send report", most: 2, go: async (t) => { await open(t); if (await phone(t)) return; await grade(t); await send(t); } },
  { name: "both words, grade and send report", most: 4, go: async (t) => { await open(t); await lay(t, {}); if (await phone(t)) return; await words(t); await grade(t); await send(t); } },
];
