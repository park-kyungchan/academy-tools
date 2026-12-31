/**
 * The stair of lesson_steps in a real browser (proof/jobs.mjs). The invented class keeps a press but never changes its draft, so a small store stands in
 * for this tool: it keeps the presses as the real one does (a take-back brings back what stood before) and the next draft shows them.
 */
export const kind = "lesson_steps";
export const subject = "p-invented-3";
export const input = { student: subject, day: "2027-01-11" };
export const main = null;

const unit = (n, title, page) => ({ key: `ZZ01|1${n}`, parent: "ZZ01|10", level: "small", title, printed_no: String(n), position: n + 1, page, paper_no: "" });
/** 1.1 and 1.2 are finished, 1.3 wants one paper, 1.4 is today's, 1.5 comes; two concepts are to be asked again. */
const lesson = () => ({
  units: [{ key: "ZZ01|10", parent: "", level: "large", title: "수와 연산", printed_no: "1", position: 1, page: 1, paper_no: "" }, unit(1, "소인수분해", 8), unit(2, "최대공약수와 최소공배수", 20), unit(3, "정수와 유리수", 36), unit(4, "정수와 유리수의 덧셈과 뺄셈", 48), unit(5, "정수와 유리수의 곱셈과 나눗셈", 62)],
  books: [{ key: `${subject}|ZZ01`, revision: "r1", edition: "ZZ01", title: "오르골 1-1", label: "오르골 1-1", course_key: "900000001001", role: "main", state: "in_use", from_on: "2026-09-07", until_on: "", at_unit: "ZZ01|14", sections: 6, done: 1 }],
  steps: [1, 2, 3].flatMap((n) => ["preview", "blank_test"].map((step) => ({ unit: `ZZ01|1${n}`, step, on_day: `2026-12-1${n}`, done: 1 }))),
  daily_tests: [
    ...[1, 2, 3, 4].flatMap((n) => ["basic", "advanced"].map((level, i) => ({ what: "number", unit: `ZZ01|1${n}`, level, number: `99900${n}${i}`, key: "", state: "" }))),
    ...[1, 2].flatMap((n) => ["basic", "advanced"].map((level, i) => ({ what: "sitting", unit: `ZZ01|1${n}`, level, number: `99900${n}${i}`, key: `s${n}${i}`, state: "marked" }))),
    { what: "paper", unit: "ZZ01|13", level: "basic", number: "99930", key: "older", state: "chosen" },
  ],
  stuck: [
    { key: "k1", revision: "r1", concept: "음수를 빼면 왜 더하는지", level: "spoken_only", unit: "ZZ01|13", ask_unit: "", found_on: "2027-01-04", ask_on: "2027-01-11", open: 1, ended_how: "", ended_on: "", end_reason: "" },
    { key: "k2", revision: "r1", concept: "서로소의 뜻", level: "nothing", unit: "ZZ01|11", ask_unit: "ZZ01|14", found_on: "2026-12-07", ask_on: "2026-12-14", open: 1, ended_how: "", ended_on: "", end_reason: "" },
  ],
  days: [{ day: "2027-01-14", what: "lesson" }], board: [],
});

/** Lays the lesson, with what a state changes in it, and opens the tool anew. */
async function lay(t, facts = lesson()) {
  await t.p.evaluate(({ facts, who, input }) => {
    const s = gangA.service, d = gangA.page.desk, answer = s.answer.bind(s), draw = s.jobs.draw.bind(s.jobs), log = facts.steps.map((x, i) => ({ ...x, key: `old${i}` }));
    let n = 1; globalThis.SENT = [];
    s.answer = (x) => {
      const mine = ["keep_step", "take_test", "note_stuck", "ask_stuck", "close_stuck"].includes(x.do) || (x.do === "leave_out" && x.what === "paper");
      if (!mine) return answer(x);
      SENT.push(x);
      if (globalThis.REFUSE) return { is: "refused", tap: x.tap, code: "any_other" };
      const revisions = {}, k = facts.stuck.find((q) => q.key === x.stuck_point), turn = () => { k.revision = revisions[`stuck_point:${k.key}`] = `r${++n}`; };
      if (x.do === "keep_step") {
        if (x.takes_back) { const i = log.findIndex((q) => q.key === x.takes_back); if (i < 0) return { is: "refused", tap: x.tap, code: "taken_back_already" }; log.splice(i, 1); }
        else log.push({ unit: x.unit, step: x.step, on_day: x.on, done: x.done ? 1 : 0, key: `s-${x.tap}` });
        facts.steps = [...new Map(log.map(({ key, ...q }) => [q.unit + q.step, q])).values()];
      }
      if (x.do === "take_test") facts.daily_tests = [...facts.daily_tests.filter((q) => !(q.what === "number" && q.unit === x.unit && q.level === x.level)), { what: "number", unit: x.unit, level: x.level, number: x.number, key: "", state: "" }, { what: "paper", unit: x.unit, level: x.level, number: x.number, key: `c-${x.tap}`, state: "chosen" }];
      if (x.do === "leave_out") facts.daily_tests = facts.daily_tests.filter((q) => q.key !== x.object);
      if (x.do === "note_stuck") facts.stuck.push({ key: `k-${x.tap}`, revision: "r1", concept: x.concept, level: x.level, unit: x.unit || "", ask_unit: x.ask_unit || "", found_on: x.on, ask_on: x.ask_on, open: 1, ended_how: "", ended_on: "", end_reason: "" });
      if (x.do === "ask_stuck") { k.level = x.level; k.ask_on = x.ask_on; turn(); }
      if (x.do === "close_stuck") { k.open = 0; k.ended_how = x.end; k.ended_on = x.on; k.end_reason = x.reason || ""; turn(); }
      return { is: "kept", tap: x.tap, again: false, seq: 0, revisions };
    };
    s.jobs.draw = (k, a, e) => draw(k, a, k === "lesson_steps" ? { ...e, facts: structuredClone(facts) } : e);
    d.show(null); void d.openJob("lesson_steps", who, input);
  }, { facts, who: subject, input });
  await t.p.waitForFunction((k) => document.querySelector(`.tool-drawer ${k}`), facts.units.length ? '[data-press^="stair:"]' : ".ls");
  await rest(t);
}
/** Longer than a key rests that has just come up under his finger. */
const rest = (t) => t.p.waitForTimeout(680);
const kept = async (t) => { await t.p.evaluate(() => gangA.page.desk.flushMoments()); await t.p.waitForFunction(() => gangA.page.desk.outbox.count === 0 && gangA.page.desk.sheet.job.ready); await rest(t); };
const must = (is, what) => { if (!is) throw new Error(what); };
const words = (t, sel) => t.p.evaluate((x) => (document.querySelector(x)?.innerText ?? "nothing there").replace(/\s+/g, " "), sel);
const cell = (id) => `.ls-cell:has([data-press^="${id}"])`;
const lies = (t, id) => t.p.evaluate((x) => { const c = document.querySelector(x)?.className ?? ""; return ["up", "chosen", "printed", "sat", "down", "half"].find((k) => c.split(" ").includes(k)) + (/ given/.test(c) ? " given" : ""); }, cell(id));
const says = async (t, sel, ...any) => { const now = await words(t, sel); must(any.some((x) => now.includes(x)), `${sel} says "${now}", none of ${any.join(" / ")}`); };
const sent = (t) => t.p.evaluate(() => SENT.map((x) => x.do));
const TODAY = "ZZ01|14", SEEN = `step:${TODAY}:preview`, BLANK = `step:${TODAY}:blank_test`;
/** What he needs on opening is in sight without a scroll: today's four steps and the key for a stuck concept. */
const inSight = async (t, ids) => {
  const out = await t.p.evaluate((ids) => { const foot = document.querySelector(".foot").getBoundingClientRect().top, top = document.querySelector(".tool-drawer .inside").getBoundingClientRect().top; return ids.filter((id) => { const r = document.querySelector(`[data-press="${id}"]`)?.getBoundingClientRect(); return !r || r.top < top - 1 || r.bottom > foot + 1; }); }, ids);
  must(out.length === 0, `not in sight: ${out.join(", ")}`);
};
const FOLD = "stuck:all", HERE = "stuck:new";
/** Five concepts to ask again, one of them long: the four plates and the key for a new one keep their place. */
const five = (first) => {
  const f = lesson(), long = "두 음수의 뺄셈을 덧셈으로 고칠 때 괄호 앞의 부호가 왜 바뀌는지 수직선 위에서 말로는 설명하지만 식으로 옮겨 쓰면 부호를 하나만 바꾸고 나머지는 그대로 두어서 답이 달라지는 까닭을 아직 스스로 찾지 못함";
  const more = [["k3", "분모가 0이면 안 되는 까닭"], ["k4", long], ["k5", "절댓값의 뜻"]].map(([key, concept]) => ({ ...f.stuck[1], key, concept, level: "partly", unit: "ZZ01|12", ask_unit: "" }));
  f.stuck = first ? [more[1], ...f.stuck, more[0], more[2]] : [...f.stuck, ...more];
  return f;
};
const foot = (t, ...any) => says(t, ".tool-drawer .foot .state", ...any);
const back = async (t) => { await t.p.evaluate(() => gangA.page.desk.takeBack()); await kept(t); };
const note = async (t, line) => { await t.press(HERE); await rest(t); await t.p.locator('[data-field="stuck_concept"]').fill(line); await t.press("stuck:level:partly"); await kept(t); };
const FOUR = [`${SEEN}:done`, `${BLANK}:done`, `daily:${TODAY}:basic`, `daily:${TODAY}:advanced`];

export const states = [
  { name: "open", go: async (t) => { await lay(t); await inSight(t, FOUR); must((await t.p.locator('[data-press^="print:"]').count()) === 0, "an old paper is offered for print"); } },
  { name: "seen", go: async (t) => { await lay(t); await t.press(`${SEEN}:done`); await kept(t); must((await lies(t, SEEN)) === "down", await lies(t, SEEN)); await inSight(t, FOUR.slice(1)); await foot(t, "Seen · Kept", "봤음 · 저장됨"); } },
  { name: "on-its-way", go: async (t) => { await lay(t); await t.service(() => gangA.service.setLine({ slow: 4000 })); await t.press(`${SEEN}:done`); await t.p.waitForTimeout(120); must((await lies(t, SEEN)) === "down given", await lies(t, SEEN)); } },
  // Fault 1: one press brings back what stood before, "not done" as well as "open".
  { name: "taken-back", go: async (t) => { await lay(t); await t.press(`${SEEN}:not_done`); await kept(t); await t.press(`${SEEN}:done`); await kept(t); await t.press(`${SEEN}:done`); await kept(t); must((await lies(t, SEEN)) === "half", await lies(t, SEEN)); await t.press(`${SEEN}:not_done`); await kept(t); must((await lies(t, SEEN)) === "up", await lies(t, SEEN)); } },
  { name: "old-mark-asks", go: async (t) => { await lay(t); await t.press("stair:ZZ01|11"); await rest(t); await t.press("step:ZZ01|11:preview:done"); await t.p.waitForTimeout(80); await says(t, cell("step:ZZ01|11:preview"), "Again: not done", "한 번 더 누르면 안 함으로"); must((await sent(t)).length === 0, "sent without the second press"); } },
  // Faults 2 to 4: chosen is not printed, and print is offered for these two only.
  { name: "chosen", go: async (t) => { await lay(t); await t.press(`daily:${TODAY}:both`); await kept(t); await kept(t); await says(t, cell(`put_back:${TODAY}:basic`), "Chosen", "골랐음"); await says(t, `[data-press="print:${TODAY}"]`, "Print both", "둘 다 인쇄"); must((await lies(t, `put_back:${TODAY}:basic`)) === "chosen", "a paper only chosen lies there as done"); const label = await t.p.locator(`[data-press="stair:${TODAY}"]`).getAttribute("aria-label"); must(/4 left|4개 남음/.test(label), label); } },
  // Four depths beside each other: chosen and printed on today's step, sat and marked on the one before.
  { name: "four-depths", go: async (t) => { const f = lesson(), paper = (n, level, state) => ({ what: "paper", unit: `ZZ01|1${n}`, level, number: `99900${n}${level === "basic" ? 0 : 1}`, key: `d${n}${level}`, state }); f.daily_tests = [...f.daily_tests.filter((x) => x.key !== "older"), paper(4, "basic", "chosen"), paper(4, "advanced", "printed"), { ...paper(3, "basic", "ungraded"), what: "sitting" }, { ...paper(3, "advanced", "marked"), what: "sitting" }]; await lay(t, f); const now = await t.p.evaluate(() => [...document.querySelectorAll(".ls-papers .ls-cell")].map((x) => x.className.split(" ")[2])); must(now.join() === "chosen,printed", now.join()); await t.press("stair:ZZ01|13"); await rest(t); const old = await t.p.evaluate(() => [...document.querySelectorAll(".ls-papers .ls-cell")].map((x) => x.className.split(" ")[2])); must(old.join() === "sat,down", old.join()); } },
  { name: "put-back", go: async (t) => { await lay(t); await t.press(`daily:${TODAY}:basic`); await kept(t); await t.press(`put_back:${TODAY}:basic`); await kept(t); must((await lies(t, `daily:${TODAY}:basic`)) === "up", "the paper is not back"); } },
  { name: "finished", go: async (t) => { await lay(t); await t.press("stair:ZZ01|11"); await rest(t); must((await t.p.locator('[data-press*="ZZ01|11:basic"], [data-press="numbers:ZZ01|11"]').count()) === 0, "a finished unit still asks for a paper"); } },
  // Fault 7: what he answers stands at once as today's word, and a concept once asked leaves the list.
  { name: "asked", go: async (t) => { await lay(t); await t.press("stuck:ask:k1:partly"); await t.p.waitForTimeout(80); await says(t, ".ls-today", "Today: Partly", "오늘: 일부만 씀"); await kept(t); must((await t.p.locator('[data-press="stuck:wrote:k1"]').count()) === 0, "asked again on the same day"); } },
  { name: "mended", go: async (t) => { await lay(t); await t.press("stuck:wrote:k1"); await kept(t); must((await t.p.locator(".ls-today .ls-crack.mended").count()) === 1, "no seam"); } },
  { name: "reason", go: async (t) => { await lay(t); await t.press("stuck:close:k1"); await rest(t); } },
  // Fault 8: the line and the three levels in one view, and the concept seen at once.
  { name: "stuck-slip", go: async (t) => { await lay(t); await t.press("stuck:new"); await rest(t); await t.p.locator('[data-field="stuck_concept"]').fill("뺄셈을 덧셈으로 고치는 까닭"); await t.p.waitForTimeout(80); await inSight(t, ["spoken_only", "partly", "nothing"].map((l) => `stuck:level:${l}`)); } },
  { name: "stuck-noted", go: async (t) => { await lay(t); await t.press("stuck:new"); await rest(t); await t.p.locator('[data-field="stuck_concept"]').fill("뺄셈을 덧셈으로 고치는 까닭"); await t.press("stuck:level:nothing"); await kept(t); await says(t, ".ls-tread", "뺄셈을 덧셈으로 고치는 까닭"); } },
  // Round 2: with five concepts due, and after a new one, the plates and the key keep their place.
  { name: "five-due", go: async (t) => { await lay(t, five(false)); await inSight(t, [...FOUR, HERE]); await says(t, `[data-press="${FOLD}"]`, "more", "외 "); } },
  { name: "five-long-first", go: async (t) => { await lay(t, five(true)); await inSight(t, [...FOUR, HERE]); } },
  { name: "five-answered", go: async (t) => { await lay(t, five(false)); await t.press("stuck:wrote:k1"); await rest(t); must((await t.p.locator('[data-press="stuck:back:k1"]').count()) === 1, "his answer has no way back"); await inSight(t, FOUR); } },
  { name: "five-unfolded", go: async (t) => { await lay(t, five(false)); await t.press(FOLD); await rest(t); must((await t.p.locator(".ls-today .ls-broken").count()) === 5, "not all five"); } },
  { name: "noted-long", go: async (t) => { await lay(t); await note(t, five(true).stuck[0].concept); await inSight(t, [...FOUR, HERE]); await foot(t, "Noted · Kept", "적음 · 저장됨"); } },
  { name: "mend", go: async (t) => { await lay(t); await note(t, "뺄샘을 덧셈으로"); await t.p.locator('[data-press^="stuck:mend:"]').click(); await rest(t); must((await t.p.locator('[data-field="stuck_concept"]').inputValue()) === "뺄샘을 덧셈으로", "the line is not in its field"); } },
  { name: "mended-line", go: async (t) => { await lay(t); await note(t, "뺄샘을 덧셈으로"); await t.p.locator('[data-press^="stuck:mend:"]').click(); await rest(t); await t.p.locator('[data-field="stuck_concept"]').fill("뺄셈을 덧셈으로"); await t.press("stuck:level:partly"); await kept(t); await kept(t); must((await sent(t)).join() === "note_stuck,note_stuck,close_stuck", (await sent(t)).join()); must(!(await words(t, ".ls")).includes("뺄샘"), "the wrong line still stands"); await foot(t, "Mended · Kept", "고쳐 적음 · 저장됨"); } },
  { name: "still-stuck", go: async (t) => { await lay(t); await t.press("stuck:wrote:k1"); await kept(t); await t.press("stuck:reopen:k1"); await kept(t); must((await t.p.locator('[data-press^="stuck:reopen:"]').count()) === 0, "the key stands there still"); await says(t, ".ls-today", "Still stuck", "아직 막힘"); must((await words(t, ".ls")).split("음수를 빼면").length === 2, "the concept stands there twice"); } },
  { name: "newest-back", go: async (t) => { await lay(t); await t.press(`${SEEN}:done`); await kept(t); await t.press("stuck:wrote:k1"); await kept(t); await back(t); must((await lies(t, SEEN)) === "down", "an older press went back"); must((await sent(t)).join() === "keep_step,close_stuck,note_stuck", (await sent(t)).join()); await foot(t, "Taken back · Kept", "되돌림 · 저장됨"); } },
  { name: "opened-again", go: async (t) => { await lay(t); await t.press("stair:ZZ01|12"); await rest(t); await t.p.evaluate(({ who, input }) => { const d = gangA.page.desk; d.show(null); void d.openJob("lesson_steps", who, input); }, { who: subject, input }); await t.p.waitForFunction(() => document.querySelector(".ls-tread")); await rest(t); await says(t, ".ls-tread", "덧셈과 뺄셈"); await says(t, '[data-press="stair:ZZ01|12"]', "last", "아까"); } },
  { name: "ahead", go: async (t) => { await lay(t); await t.press("stair:ZZ01|15"); await rest(t); await says(t, ".ls-tread", "곱셈과 나눗셈"); } },
  { name: "numbers", go: async (t) => { await lay(t); await t.press("stair:ZZ01|15"); await rest(t); await t.press("number:ZZ01|15:basic"); await rest(t); for (const l of ["basic", "advanced"]) await t.p.locator(`[data-field="paper:ZZ01|15:${l}"]`).fill("99950"); await t.p.waitForTimeout(80); must((await t.p.locator('[data-press="find_twin:ZZ01|15:basic"]').count()) === 1, "no lookup for a typed number"); must((await t.p.locator('[data-press^="daily:"]:not([aria-disabled])').count()) === 0, "one number for both can be kept"); } },
  // Fault 9: without a line the press stands on the plate, and says that nobody has it yet.
  { name: "no-line", go: async (t) => { await lay(t); await t.service(() => gangA.service.setLine({ away: true })); await t.press(`${BLANK}:done`); await rest(t); must((await lies(t, BLANK)) === "down given", await lies(t, BLANK)); await says(t, cell(BLANK), "Not sent yet", "아직 안 보냄"); } },
  { name: "refused", go: async (t) => { await lay(t); await t.p.evaluate(() => { globalThis.REFUSE = true; }); await t.press(`${SEEN}:done`); await rest(t); must((await lies(t, SEEN)) === "up", "a refused press lies there as done"); await says(t, cell(SEEN), "Not saved", "저장 안 됨"); } },
  { name: "long-chapter", go: async (t) => { const f = lesson(); f.units = [f.units[0], ...Array.from({ length: 14 }, (_, i) => ({ ...unit(1, f.units[1 + (i % 5)].title, 8 + i), key: `ZZ01|n${i}`, printed_no: String(i + 1), position: i + 2 }))]; f.books[0].at_unit = "ZZ01|n8"; await lay(t, f); must((await t.p.locator(".ls-pawn").count()) === 1, "nobody stands on the stair"); } },
  { name: "no-book", go: async (t) => { const f = lesson(); f.books = []; f.units = []; await lay(t, f); } },
  { name: "no-lesson-day", go: async (t) => { const f = lesson(); f.days = []; await lay(t, f); must((await t.p.locator('[data-press="stuck:ask:k1:partly"]').getAttribute("aria-disabled")) === "true", "a day is made up"); } },
];

export const count = [
  { name: "preview seen", most: 1, go: async (t) => { await lay(t); await t.press(`${SEEN}:done`); await kept(t); must((await sent(t)).join() === "keep_step", (await sent(t)).join()); } },
  { name: "both DailyTests", most: 1, go: async (t) => { await lay(t); await t.press(`daily:${TODAY}:both`); await kept(t); await kept(t); must((await sent(t)).join() === "take_test,take_test", (await sent(t)).join()); } },
  { name: "a stuck concept", most: 2, go: async (t) => { await lay(t); await t.press("stuck:new"); await rest(t); await t.p.locator('[data-field="stuck_concept"]').fill("Why both sides stay equal"); await t.press("stuck:level:partly"); await kept(t); must((await sent(t)).join() === "note_stuck", (await sent(t)).join()); } },
  { name: "a wrong press taken back", most: 2, go: async (t) => { await lay(t); await t.press(`${SEEN}:done`); await kept(t); await t.press(`${SEEN}:done`); await kept(t); must((await lies(t, SEEN)) === "up", await lies(t, SEEN)); } },
  { name: "asked again, and he wrote it", most: 1, go: async (t) => { await lay(t); await t.press("stuck:wrote:k1"); await kept(t); must((await sent(t)).join() === "close_stuck", (await sent(t)).join()); } },
];
