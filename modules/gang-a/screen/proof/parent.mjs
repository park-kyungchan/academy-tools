/** What the invented LMS says of the day of a report, for the proofs of study_report and alimtalk: `lay(t, {codes, two, created, record})`. */
export const lay = async (t, how) => {
  await t.service(async (how) => {
    const J = gangA.service.jobs, was = J.draw.bind(J), saved = { progress: "- 중1-1 대단원1. 소인수분해 · 1.2 최대공약수 · Step 2 완료\n- 서술형 5문항 중 4문항 정답", homework: "- 2027-01-18까지\n- 1.3 최소공배수 · Step 1, Step 2", lessonMemo: "- 공약수를 찾는 순서를 스스로 설명했습니다.", attendance: "Y", dailyTestAssessment: "9", previousHomeworkAssessment: "3" };
    J.draw = (kind, a, e) => {
      if (kind !== "study_report" && kind !== "alimtalk") return was(kind, a, e);
      const now = { ...saved, ...how.codes }, words = a.edits.words ?? {}, day = a.input.day;
      const record = { lessonDate: day, recordStatus: "observed", reportState: how.created ? "created" : "not_created", ...(how.created ? { reportSeq: "930000000001" } : {}), teacherKey: "900000009001", recordKey: "900000005001", membershipKey: "900000006001", fields: Object.entries(now).map(([field, value]) => ({ field, value })) };
      const form = { reqCmd: "SetDailyReportData", tutor_pri_no: "900000009001", the_date: day, report_seq: "0", stu_pri_no: "900000001001", record_seq: "900000005001", cm_seq: "900000006001", clg_name_out: "보기 학원", progress_class: now.progress, homework_rate: words.homework_rate ?? "B+", daily_test: words.daily_test ?? "90점", today_homework: now.homework, word_delivere: now.lessonMemo, total_eval: "2" };
      const facts = { row: { records: how.two ? [record, { ...record, recordKey: "900000005002", reportState: "not_created", reportSeq: null }] : [record] } };
      if (kind === "study_report") facts.plan = !a.edits.total ? null : words.homework_rate && words.daily_test ? { form, warnings: how.warnings ?? [] } : { refused: "report_field_needs_teacher" };
      return was(kind, a, { ...e, facts: { ...facts, ...(e?.facts ?? {}) } });
    };
    await gangA.page.desk.sheet.job.ask();
  }, how);
  await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready);
  await t.p.waitForTimeout(80);
};
/** Whose record has no report yet, or whose report has no message, as the store would tell it: [[what, pupil], ...]. */
export const open = async (t, all) => { await t.service((all) => { const s = gangA.service.jobs, day = gangA.page.desk.board.day; s.beside.unfinished = all.map(([what, student]) => ({ what, object: `${student}|${day}`, student, day })); s.tellBeside(); }, all); await t.p.waitForFunction((n) => gangA.page.desk.board.unfinished.length === n, all.length); await t.p.waitForTimeout(60); };
/** What must stand on the drawer, and what must not: a proof that only takes pictures sees no false sentence. */
export const says = async (t, there, not) => {
  const text = await t.p.locator(".tool-drawer").innerText(), ko = (await t.service(() => gangA.page.desk.settings.language)) === "ko";
  if (there && !text.includes(there[ko ? 1 : 0])) throw new Error(`does not say: ${there[0]}`);
  if (not && text.includes(not[ko ? 1 : 0])) throw new Error(`says: ${not[0]}`);
};
